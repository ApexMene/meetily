//! Fork: small edits of a saved meeting from Meeting details: the text of one line (typo fixes,
//! [IMPORTANT] tags) and who said it (a name that overrides the automatic speaker).

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, Runtime};

const OVERRIDES_FILE: &str = "speaker_overrides.json";

/// transcript id -> name chosen by the user.
pub fn load_overrides(folder: &Path) -> HashMap<String, String> {
    std::fs::read(folder.join(OVERRIDES_FILE)).ok().and_then(|b| serde_json::from_slice(&b).ok()).unwrap_or_default()
}

async fn pool<R: Runtime>(app: &AppHandle<R>) -> Result<sqlx::SqlitePool, String> {
    let state = app.try_state::<crate::state::AppState>().ok_or("Meetily is still starting")?;
    Ok(state.db_manager.pool().clone())
}

async fn folder(pool: &sqlx::SqlitePool, meeting_id: &str) -> Result<PathBuf, String> {
    let row: Option<(Option<String>,)> = sqlx::query_as("SELECT folder_path FROM meetings WHERE id = ?")
        .bind(meeting_id)
        .fetch_optional(pool)
        .await
        .map_err(|e| e.to_string())?;
    row.and_then(|(f,)| f).filter(|f| !f.trim().is_empty()).map(PathBuf::from).ok_or_else(|| "meeting folder not found".into())
}

/// Replaces the text of one line of a saved meeting.
#[tauri::command]
pub async fn meeting_edit_transcript_text<R: Runtime>(app: AppHandle<R>, meeting_id: String, id: String, text: String) -> Result<(), String> {
    let text = text.trim();
    if text.is_empty() {
        return Err("The line cannot be empty".into());
    }
    let pool = pool(&app).await?;
    let done = sqlx::query("UPDATE transcripts SET transcript = ? WHERE id = ? AND meeting_id = ?")
        .bind(text)
        .bind(&id)
        .bind(&meeting_id)
        .execute(&pool)
        .await
        .map_err(|e| e.to_string())?;
    if done.rows_affected() == 0 {
        return Err("Line not found".into());
    }
    Ok(())
}

/// Sets (or with an empty name clears) who said one line of a saved meeting.
#[tauri::command]
pub async fn meeting_edit_speaker<R: Runtime>(app: AppHandle<R>, meeting_id: String, id: String, name: String) -> Result<(), String> {
    let pool = pool(&app).await?;
    let folder = folder(&pool, &meeting_id).await?;
    let mut overrides = load_overrides(&folder);
    let name: String = name.chars().filter(|c| !c.is_control() && *c != '[' && *c != ']').collect::<String>().trim().chars().take(60).collect();
    if name.is_empty() {
        overrides.remove(&id);
    } else {
        overrides.insert(id, name);
    }
    crate::fork_store::write_json(&folder.join(OVERRIDES_FILE), &overrides).map_err(|e| e.to_string())
}
