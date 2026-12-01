//! Appends a continuation recording (transcript segments, audio, and speaker timeline) to an
//! existing meeting.
//!
//! When the user stops a recording by mistake and clicks "Continue recording" on that meeting,
//! Meetily records a new session and calls [`meeting_edit_append`] on stop:
//! - If both the existing meeting and the continuation have audio, FFmpeg concatenates them into a
//!   single continuous recording (keeping `audio.original.<ext>` on the first edit, matching
//!   [`super::trim`]).
//! - New transcript segments are shifted onto the continuous timeline after the existing meeting,
//!   preceded by a `--- Continued ---` marker, and tagged with their microphone/system speaker
//!   source from the continuation's `speakers.json`.
//! - If audio was concatenated, the speaker timeline (`speakers.json`) is merged too so future
//!   re-transcriptions or trims stay in sync.
//! - The temporary continuation folder is removed after the database transaction commits.

use crate::api::TranscriptSegment;
use crate::speakers::{self, Run};
use crate::state::AppState;
use chrono::Utc;
use serde::Serialize;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use tauri::{AppHandle, Runtime};

/// Room left for the `--- Continued ---` marker when no exact audio duration is available (seconds).
const GAP: f64 = 1.0;
/// Fallback slot for segments saved without audio timestamps.
const UNTIMED: f64 = 1.0;

#[derive(Debug, Serialize)]
pub struct AppendResult {
    pub meeting_id: String,
    pub appended_segments: usize,
    pub audio_merged: bool,
    pub offset_seconds: f64,
}

/// Parses `Duration: HH:MM:SS.cc` from FFmpeg's stderr output.
fn parse_ffmpeg_duration(stderr: &str) -> Option<f64> {
    let idx = stderr.find("Duration:")?;
    let rest = stderr[idx + "Duration:".len()..].trim_start();
    let token = rest.split([',', ' ', '\r', '\n']).next()?;
    let mut parts = token.split(':');
    let hours: f64 = parts.next()?.parse().ok()?;
    let minutes: f64 = parts.next()?.parse().ok()?;
    let seconds: f64 = parts.next()?.parse().ok()?;
    if hours < 0.0 || minutes < 0.0 || seconds < 0.0 {
        return None;
    }
    let total = hours * 3600.0 + minutes * 60.0 + seconds;
    total.is_finite().then_some(total)
}

/// Probes an audio file's duration (seconds) via `ffmpeg -i <path>`.
fn probe_audio_duration(ffmpeg: &Path, audio: &Path) -> Option<f64> {
    let mut command = Command::new(ffmpeg);
    command
        .args(["-hide_banner", "-i"])
        .arg(audio)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let output = command.output().ok()?;
    let stderr = String::from_utf8_lossy(&output.stderr);
    parse_ffmpeg_duration(&stderr)
}

/// Computes where the appended recording starts on the meeting's timeline.
/// Prefers the real duration of the existing audio when audio is being concatenated;
/// otherwise falls back to the end of the existing transcript plus a small gap.
fn compute_offset(audio_duration: Option<f64>, existing_times: &[(Option<f64>, Option<f64>)]) -> f64 {
    if let Some(duration) = audio_duration.filter(|d| d.is_finite() && *d > 0.0) {
        return duration;
    }
    let mut max_end = 0.0_f64;
    let mut untimed_cursor = 0.0_f64;
    for &(start, end) in existing_times {
        match start {
            Some(s) => {
                let e = end.unwrap_or(s).max(s);
                max_end = max_end.max(e);
                untimed_cursor = untimed_cursor.max(e);
            }
            None => {
                untimed_cursor += UNTIMED;
                max_end = max_end.max(untimed_cursor);
            }
        }
    }
    if existing_times.is_empty() {
        0.0
    } else {
        max_end + GAP
    }
}

/// Places continuation segments on the meeting's timeline starting at `offset`.
fn place_segments(times: &[(Option<f64>, Option<f64>)], offset: f64) -> Vec<(f64, f64)> {
    let mut cursor = offset;
    times
        .iter()
        .map(|&(start, end)| {
            let (s, e) = match start {
                Some(s) => (offset + s, offset + end.unwrap_or(s).max(s)),
                None => (cursor, cursor + UNTIMED),
            };
            cursor = cursor.max(e);
            (s, e)
        })
        .collect()
}

/// Appends shifted speaker runs from the continuation to the existing timeline,
/// coalescing touching runs with the same source.
fn merge_speaker_runs(existing: &[Run], appended: &[Run], offset: f64) -> Vec<Run> {
    let mut out: Vec<Run> = existing.to_vec();
    for run in appended {
        let start = run.start + offset;
        let end = run.end + offset;
        if end <= start {
            continue;
        }
        match out.last_mut() {
            Some(last) if last.source == run.source && (last.end - start).abs() < 1e-6 => {
                last.end = end;
            }
            _ => out.push(Run { start, end, source: run.source }),
        }
    }
    out
}

/// Concatenates `existing` and `appended` audio into a temporary file next to `existing`.
/// Keeps `audio.original.<ext>` on the first edit, matching [`super::trim`].
fn concat_audio(ffmpeg: &Path, existing: &Path, appended: &Path) -> Result<PathBuf, String> {
    let extension = existing
        .extension()
        .and_then(|ext| ext.to_str())
        .unwrap_or("mp4")
        .to_ascii_lowercase();
    let backup = existing.with_file_name(format!("{}{}", super::trim::BACKUP_PREFIX, extension));
    if !backup.exists() {
        std::fs::copy(existing, &backup)
            .map_err(|error| format!("Cannot keep a copy of the audio: {}", error))?;
    }
    let output = existing.with_file_name(format!("audio.append-tmp.{}", extension));
    let mut command = Command::new(ffmpeg);
    command
        .args(["-y", "-i"])
        .arg(existing)
        .arg("-i")
        .arg(appended)
        .args([
            "-vn",
            "-filter_complex",
            "[0:a][1:a]concat=n=2:v=0:a=1[a]",
            "-map",
            "[a]",
        ])
        .args(super::trim::encoder_args(&extension))
        .arg(&output)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::piped());
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x0800_0000;
        command.creation_flags(CREATE_NO_WINDOW);
    }
    let result = command
        .output()
        .map_err(|error| format!("FFmpeg failed to start: {}", error))?;
    if !result.status.success() {
        let _ = std::fs::remove_file(&output);
        let stderr = String::from_utf8_lossy(&result.stderr);
        return Err(format!(
            "FFmpeg concat error: {}",
            stderr.lines().last().unwrap_or("unknown")
        ));
    }
    Ok(output)
}

/// Pre-check before starting a continuation recording so the UI can fail fast if the meeting
/// is currently being processed by the after-meeting pipeline.
#[tauri::command]
pub async fn meeting_edit_can_continue<R: Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, AppState>,
    meeting_id: String,
) -> Result<(), String> {
    if crate::post_meeting::is_queued(&app, &meeting_id) {
        return Err(
            "The meeting is still being processed after the recording: try again when it is done."
                .into(),
        );
    }
    let exists: Option<(String,)> = sqlx::query_as("SELECT id FROM meetings WHERE id = ?")
        .bind(&meeting_id)
        .fetch_optional(state.db_manager.pool())
        .await
        .map_err(|error| error.to_string())?;
    if exists.is_none() {
        return Err("Meeting not found".into());
    }
    Ok(())
}

/// Appends new transcript segments (and audio + speaker timeline when present) to an existing meeting.
#[tauri::command]
pub async fn meeting_edit_append<R: Runtime>(
    app: AppHandle<R>,
    state: tauri::State<'_, AppState>,
    meeting_id: String,
    transcripts: Vec<serde_json::Value>,
    folder_path: Option<String>,
) -> Result<AppendResult, String> {
    if crate::post_meeting::is_queued(&app, &meeting_id) {
        return Err(
            "The meeting is still being processed after the recording: try again when it is done."
                .into(),
        );
    }

    let segments: Vec<TranscriptSegment> = transcripts
        .into_iter()
        .map(serde_json::from_value)
        .collect::<Result<Vec<_>, _>>()
        .map_err(|error| format!("Invalid transcript data format: {}", error))?;

    let pool = state.db_manager.pool();
    let meeting_row: Option<(String, Option<String>)> =
        sqlx::query_as("SELECT id, folder_path FROM meetings WHERE id = ?")
            .bind(&meeting_id)
            .fetch_optional(pool)
            .await
            .map_err(|error| error.to_string())?;
    let (_, existing_folder_str) = meeting_row.ok_or("Target meeting no longer exists")?;

    let existing_times: Vec<(Option<f64>, Option<f64>)> = sqlx::query_as(
        "SELECT audio_start_time, audio_end_time FROM transcripts WHERE meeting_id = ? \
         ORDER BY audio_start_time, timestamp",
    )
    .bind(&meeting_id)
    .fetch_all(pool)
    .await
    .map_err(|error| error.to_string())?;

    let existing_folder = existing_folder_str
        .map(PathBuf::from)
        .filter(|path| path.is_dir());
    let new_folder = folder_path
        .map(PathBuf::from)
        .filter(|path| path.is_dir());

    let existing_audio = existing_folder
        .as_deref()
        .and_then(super::trim::audio_file);
    let new_audio = new_folder.as_deref().and_then(super::trim::audio_file);

    // Concatenate audio on a blocking thread before opening the DB transaction.
    let (concat_tmp, audio_duration) = match (&existing_audio, &new_audio) {
        (Some(existing), Some(appended)) if existing != appended => {
            if let Some(ffmpeg) = crate::audio::ffmpeg::find_ffmpeg_path() {
                let (ffmpeg_c, existing_c, appended_c) =
                    (ffmpeg.clone(), existing.clone(), appended.clone());
                let (duration, tmp) = tokio::task::spawn_blocking(move || -> Result<(Option<f64>, PathBuf), String> {
                    let duration = probe_audio_duration(&ffmpeg_c, &existing_c);
                    let tmp = concat_audio(&ffmpeg_c, &existing_c, &appended_c)?;
                    Ok((duration, tmp))
                })
                .await
                .map_err(|error| error.to_string())??;
                (Some(tmp), duration)
            } else {
                log::warn!("meeting-edit: FFmpeg not found; appending transcript without concatenating audio");
                (None, None)
            }
        }
        _ => (None, None),
    };

    let offset = compute_offset(audio_duration, &existing_times);
    let seg_times: Vec<(Option<f64>, Option<f64>)> = segments
        .iter()
        .map(|seg| (seg.audio_start_time, seg.audio_end_time))
        .collect();
    let placed = place_segments(&seg_times, offset);

    // Load speaker timeline from the continuation folder so new segments get [mic]/[system] tags.
    let new_runs = new_folder
        .as_deref()
        .map(speakers::load)
        .unwrap_or_default();
    let shifted_new_runs = merge_speaker_runs(&[], &new_runs, offset);

    let now = Utc::now();
    let result = async {
        let mut tx = pool.begin().await.map_err(|error| error.to_string())?;

        // Insert a subtle continuation marker when appending to a non-empty transcript.
        if !existing_times.is_empty() && !segments.is_empty() {
            sqlx::query(
                "INSERT INTO transcripts (id, meeting_id, transcript, timestamp, speaker, audio_start_time, audio_end_time, duration) \
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(format!("transcript-{}", uuid::Uuid::new_v4()))
            .bind(&meeting_id)
            .bind("--- Continued ---")
            .bind(now.to_rfc3339())
            .bind(None::<String>)
            .bind(offset)
            .bind(offset)
            .bind(0.0_f64)
            .execute(&mut *tx)
            .await
            .map_err(|error| error.to_string())?;
        }

        for (seg, (start, end)) in segments.iter().zip(&placed) {
            let speaker = speakers::dominant(&shifted_new_runs, *start, *end).map(speakers::Source::as_str);
            sqlx::query(
                "INSERT INTO transcripts (id, meeting_id, transcript, timestamp, speaker, audio_start_time, audio_end_time, duration) \
                 VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            )
            .bind(format!("transcript-{}", uuid::Uuid::new_v4()))
            .bind(&meeting_id)
            .bind(&seg.text)
            .bind(&seg.timestamp)
            .bind(speaker)
            .bind(*start)
            .bind(*end)
            .bind((end - start).max(0.0))
            .execute(&mut *tx)
            .await
            .map_err(|error| error.to_string())?;
        }

        sqlx::query("UPDATE meetings SET updated_at = ? WHERE id = ?")
            .bind(now)
            .bind(&meeting_id)
            .execute(&mut *tx)
            .await
            .map_err(|error| error.to_string())?;

        // Replace the audio last, right before commit, so a failure leaves both audio and DB untouched.
        if let (Some(existing), Some(tmp)) = (&existing_audio, &concat_tmp) {
            std::fs::rename(tmp, existing)
                .map_err(|error| format!("Cannot replace the audio: {}", error))?;
        }

        tx.commit().await.map_err(|error| error.to_string())
    }
    .await;

    if let Err(error) = result {
        if let Some(tmp) = &concat_tmp {
            let _ = std::fs::remove_file(tmp);
        }
        return Err(error);
    }

    let audio_merged = concat_tmp.is_some();

    // Update speakers.json in the existing folder when audio was concatenated.
    if audio_merged {
        if let Some(folder) = &existing_folder {
            if !new_runs.is_empty() {
                let existing_runs = speakers::load(folder);
                let combined = merge_speaker_runs(&existing_runs, &new_runs, offset);
                speakers::write(folder, &combined);
            }
        }
        // Clean up the temporary continuation folder now that its audio and transcript are merged.
        if let (Some(old_dir), Some(new_dir)) = (&existing_folder, &new_folder) {
            if old_dir != new_dir {
                if let Err(error) = std::fs::remove_dir_all(new_dir) {
                    log::warn!(
                        "meeting-edit: could not remove temporary continuation folder {}: {}",
                        new_dir.display(),
                        error
                    );
                }
            }
        }
    }

    log::info!(
        "meeting-edit: appended {} segments to {} (offset={:.1}s, audio_merged={})",
        segments.len(),
        meeting_id,
        offset,
        audio_merged
    );

    Ok(AppendResult {
        meeting_id,
        appended_segments: segments.len(),
        audio_merged,
        offset_seconds: offset,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::speakers::Source;

    #[test]
    fn parses_ffmpeg_duration_from_stderr() {
        let stderr = "Input #0, mov,mp4,m4a, from 'audio.mp4':\n  Duration: 00:12:34.56, start: 0.000000, bitrate: 192 kb/s\n";
        let d = parse_ffmpeg_duration(stderr).unwrap();
        assert!((d - (12.0 * 60.0 + 34.56)).abs() < 1e-6);

        let long = "  Duration: 01:02:03.50, bitrate: 128 kb/s";
        let d2 = parse_ffmpeg_duration(long).unwrap();
        assert!((d2 - (3600.0 + 120.0 + 3.5)).abs() < 1e-6);

        assert_eq!(parse_ffmpeg_duration("Duration: N/A, bitrate: N/A"), None);
        assert_eq!(parse_ffmpeg_duration("no duration here"), None);
    }

    #[test]
    fn computes_offset_from_audio_or_transcripts() {
        // Prefers real audio duration when available.
        assert_eq!(compute_offset(Some(42.5), &[(Some(0.0), Some(30.0))]), 42.5);
        // Falls back to max transcript end + GAP without audio.
        assert_eq!(compute_offset(None, &[(Some(0.0), Some(10.0)), (Some(12.0), Some(20.0))]), 21.0);
        // Untimed transcripts advance by UNTIMED each, then + GAP.
        assert_eq!(compute_offset(None, &[(None, None), (None, None)]), 3.0);
        // Empty meeting starts at 0.
        assert_eq!(compute_offset(None, &[]), 0.0);
    }

    #[test]
    fn places_appended_segments_on_timeline() {
        let placed = place_segments(&[(Some(0.5), Some(2.5)), (Some(4.0), None), (None, None)], 100.0);
        assert_eq!(placed, vec![(100.5, 102.5), (104.0, 104.0), (104.0, 105.0)]);
    }

    #[test]
    fn merges_and_coalesces_speaker_runs() {
        let run = |start, end, source| Run { start, end, source };
        let existing = vec![run(0.0, 10.0, Source::Mic)];
        let appended = vec![run(0.0, 5.0, Source::Mic), run(5.0, 8.0, Source::System)];
        let merged = merge_speaker_runs(&existing, &appended, 10.0);
        assert_eq!(
            merged,
            vec![run(0.0, 15.0, Source::Mic), run(15.0, 18.0, Source::System)]
        );
    }
}
