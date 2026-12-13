//! Re-transcription. The live transcript is cut into short chunks, on which Parakeet sometimes
//! drifts into other languages. After the meeting the whole recording (speech-detected segments)
//! is transcribed again with the best local model, optionally with a second model, and in "full"
//! mode Claude cleans the result (`cleanup`).
//!
//! The live transcript is first saved to `transcripts.live.json` in the meeting folder; on any
//! failure the current transcript is kept.

use super::{cleanup, Retranscribe};
use chrono::{DateTime, Utc};
use serde::{Deserialize, Serialize};
use sqlx::Row;
use std::path::Path;
use std::time::Instant;
use tauri::{AppHandle, Runtime};

const META_FILE: &str = "transcript-meta.json";

/// Fork: provenance of a meeting's current transcript (stage + models that produced it).
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TranscriptMeta {
    /// "live" | "retranscribed" | "cleaned"
    pub stage: String,
    pub main_model: Option<String>,
    pub second_model: Option<String>,
    pub clean_model: Option<String>,
    pub updated_at: Option<String>,
}

impl Default for TranscriptMeta {
    fn default() -> Self {
        Self {
            stage: "live".into(),
            main_model: None,
            second_model: None,
            clean_model: None,
            updated_at: None,
        }
    }
}

fn read_meta(folder: &Path) -> TranscriptMeta {
    if let Ok(bytes) = std::fs::read(folder.join(META_FILE)) {
        if let Ok(meta) = serde_json::from_slice::<TranscriptMeta>(&bytes) {
            return meta;
        }
    }
    // Fallback for older meetings recorded before transcript-meta.json existed.
    if folder.join("transcripts.alt.json").is_file() {
        return TranscriptMeta {
            stage: "cleaned".into(),
            main_model: Some("Parakeet".into()),
            second_model: Some("second-opinion".into()),
            clean_model: Some("claude".into()),
            updated_at: None,
        };
    }
    if folder.join("transcripts.live.json").is_file() {
        return TranscriptMeta {
            stage: "retranscribed".into(),
            main_model: Some("Parakeet".into()),
            second_model: None,
            clean_model: None,
            updated_at: None,
        };
    }
    TranscriptMeta::default()
}

fn write_meta(folder: &Path, meta: &TranscriptMeta) {
    if let Err(error) = crate::fork_store::write_json(&folder.join(META_FILE), meta) {
        log::warn!("post-meeting: cannot write {}: {}", META_FILE, error);
    }
}

#[tauri::command]
pub async fn post_meeting_transcript_meta(folder_path: Option<String>) -> TranscriptMeta {
    match folder_path.as_deref().map(str::trim).filter(|s| !s.is_empty()) {
        Some(folder) => read_meta(Path::new(folder)),
        None => TranscriptMeta::default(),
    }
}

/// Returns false only when a new recording interrupted the work, which must then be redone.
pub async fn run<R: Runtime>(app: &AppHandle<R>, pool: &sqlx::SqlitePool, meeting_id: &str) -> bool {
    let settings = super::settings(app);
    if settings.retranscribe == Retranscribe::Off {
        return true;
    }
    let meeting = sqlx::query("SELECT created_at, folder_path FROM meetings WHERE id = ?")
        .bind(meeting_id)
        .fetch_optional(pool)
        .await
        .ok()
        .flatten();
    let Some(meeting) = meeting else { return true };
    let created = meeting
        .try_get::<String, _>("created_at")
        .ok()
        .and_then(|created| DateTime::parse_from_rfc3339(&created).ok())
        .map(|created| created.with_timezone(&Utc));
    if let (Some(since), Some(created)) = (settings.since, created) {
        if created < since {
            return true; // recorded before the re-transcription was turned on
        }
    }
    let folder = meeting.try_get::<Option<String>, _>("folder_path").ok().flatten();
    let Some(folder) = folder.filter(|folder| !folder.trim().is_empty()) else {
        log::info!("post-meeting: no recording folder for {}, transcript kept", meeting_id);
        return true;
    };
    backup_live_transcript(pool, meeting_id, Path::new(&folder)).await;
    let _ = super::progress::take_skip_to_cleanup();

    let model = chosen_model(&settings.model).await;
    // The second model is only useful when Claude merges the two readings.
    let alt_model = match settings.retranscribe {
        Retranscribe::Full => crate::custom_models::second_opinion::alt_model(app, &settings.second_opinion, model.as_deref()),
        _ => None,
    };
    let main_model_label = model.clone();
    let second_model_label = match &alt_model {
        Some(crate::audio::retranscription::AltModel::Cohere(dir))
        | Some(crate::audio::retranscription::AltModel::Ctc(dir)) => dir.file_name().map(|n| n.to_string_lossy().to_string()),
        Some(crate::audio::retranscription::AltModel::Parakeet(name)) => Some(name.clone()),
        None => None,
    };
    let started = Instant::now();
    log::info!("post-meeting: re-transcribing {} ({:?})", meeting_id, model);
    let work = crate::audio::retranscription::start_retranscription_with_alt(
        app.clone(),
        meeting_id.to_string(),
        folder.clone(),
        None,
        model,
        Some("parakeet".to_string()),
        alt_model,
    );
    tokio::pin!(work);
    // Time budget: when the precise pass takes too long it is cancelled and the live transcript
    // (first pass) stays, so the recap is never held up indefinitely. The database is only
    // written at the very end of the pass, so a cancelled pass changes nothing.
    let budget = crate::glossary::second_pass_budget();
    let mut out_of_time = false;
    let result = tokio::select! {
        result = &mut work => result,
        _ = tokio::time::sleep(budget) => {
            out_of_time = true;
            log::warn!("post-meeting: re-transcription of {} over its time budget ({} min), cancelling", meeting_id, budget.as_secs() / 60);
            crate::audio::retranscription::cancel_retranscription();
            work.await
        }
    };
    match result {
        Ok(result) => {
            log::info!(
                "post-meeting: {} re-transcribed, {} segments in {:.0}s",
                meeting_id,
                result.segments_count,
                started.elapsed().as_secs_f64()
            );
            write_meta(
                Path::new(&folder),
                &TranscriptMeta {
                    stage: "retranscribed".into(),
                    main_model: main_model_label.clone(),
                    second_model: second_model_label.clone(),
                    clean_model: None,
                    updated_at: Some(Utc::now().to_rfc3339()),
                },
            );
            // Fork: mark the values the live and the precise reading disagree on
            match crate::glossary::second_pass::mark_uncertain(pool, meeting_id, Path::new(&folder)).await {
                Ok(0) => {}
                Ok(count) => log::info!("post-meeting: {} segments of {} have uncertain values marked (?)", count, meeting_id),
                Err(error) => log::warn!("post-meeting: uncertain-value check of {} skipped: {}", meeting_id, error),
            }
        }
        Err(error) if out_of_time => {
            log::warn!("post-meeting: re-transcription of {} stopped at the time budget, live transcript kept ({})", meeting_id, error);
            return true;
        }
        Err(error) => {
            if super::progress::take_skip_to_cleanup() {
                log::info!(
                    "post-meeting: re-transcription of {} skipped by user, proceeding directly to Haiku cleanup & Notion recap",
                    meeting_id
                );
            } else {
                let error = error.to_string();
                // A recording cancels the work, a manual re-transcription blocks it: redo it later.
                if crate::audio::recording_commands::is_recording().await || error.contains("already in progress") {
                    log::info!("post-meeting: re-transcription of {} postponed ({}), will retry", meeting_id, error);
                    return false;
                }
                // Cancelled by the user, or failed: the live transcript stays.
                log::warn!("post-meeting: re-transcription of {} not done, live transcript kept: {}", meeting_id, error);
                return true;
            }
        }
    }
    if settings.retranscribe == Retranscribe::Full {
        let started = Instant::now();
        match cleanup::run(app, pool, &settings.clean_model, meeting_id, Path::new(&folder)).await {
            Ok((kept, dropped)) => {
                log::info!(
                    "post-meeting: transcript of {} cleaned, {} segments kept, {} noise dropped in {:.0}s",
                    meeting_id,
                    kept,
                    dropped,
                    started.elapsed().as_secs_f64()
                );
                let mut meta = read_meta(Path::new(&folder));
                meta.stage = "cleaned".into();
                if meta.main_model.is_none() {
                    meta.main_model = main_model_label;
                }
                if meta.second_model.is_none() {
                    meta.second_model = second_model_label;
                }
                meta.clean_model = Some(settings.clean_model.clone());
                meta.updated_at = Some(Utc::now().to_rfc3339());
                write_meta(Path::new(&folder), &meta);
            }
            Err(error) => log::warn!("post-meeting: clean-up of {} skipped: {}", meeting_id, error),
        }
    }
    true
}

/// The model chosen in the settings; when automatic, an installed custom Parakeet model with
/// "ultra" in its name (a fine-tuned v3, clearly better at the same speed), otherwise None (the
/// live model).
async fn chosen_model(chosen: &str) -> Option<String> {
    if !chosen.is_empty() {
        return Some(chosen.to_string());
    }
    use crate::parakeet_engine::parakeet_engine::ModelStatus;
    crate::custom_models::engine_hooks::parakeet_models()
        .await
        .into_iter()
        .filter(|model| matches!(model.status, ModelStatus::Available))
        .find(|model| model.name.to_lowercase().contains("ultra"))
        .map(|model| model.name)
}

async fn backup_live_transcript(pool: &sqlx::SqlitePool, meeting_id: &str, folder: &Path) {
    let target = folder.join("transcripts.live.json");
    if target.exists() {
        return; // keep the first (really live) copy when the work is retried
    }
    let rows = sqlx::query("SELECT transcript, audio_start_time, audio_end_time FROM transcripts WHERE meeting_id = ? ORDER BY audio_start_time")
        .bind(meeting_id)
        .fetch_all(pool)
        .await
        .unwrap_or_default();
    let segments: Vec<serde_json::Value> = rows
        .iter()
        .map(|row| {
            serde_json::json!({
                "text": row.try_get::<String, _>("transcript").unwrap_or_default(),
                "start": row.try_get::<Option<f64>, _>("audio_start_time").ok().flatten(),
                "end": row.try_get::<Option<f64>, _>("audio_end_time").ok().flatten(),
            })
        })
        .collect();
    let backup = serde_json::json!({ "meeting_id": meeting_id, "segments": segments });
    if let Err(error) = crate::fork_store::write_json(&target, &backup) {
        log::warn!("post-meeting: cannot save the live transcript backup: {}", error);
    }
}
