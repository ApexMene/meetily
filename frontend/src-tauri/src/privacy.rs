//! Fork: keep Meetily's windows out of screen sharing and screenshots (Teams, Zoom, Snipping
//! Tool see a black area). Windows 10 2004+ (WDA_EXCLUDEFROMCAPTURE) and macOS.

use crate::fork_store::Store;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime, WebviewWindow};

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub hide_from_capture: bool,
}

static STORE: Store<Settings> = Store::new("privacy.json");

/// Applies the setting to one window (call for windows created later, like the recording bar).
pub fn apply_to<R: Runtime>(app: &AppHandle<R>, window: &WebviewWindow<R>) {
    let hidden = STORE.get(app).hide_from_capture;
    if let Err(error) = window.set_content_protected(hidden) {
        log::warn!("privacy: cannot set capture protection on {}: {}", window.label(), error);
    }
}

/// Applies the setting to every open window; call once at startup.
pub fn init<R: Runtime>(app: &AppHandle<R>) {
    for window in app.webview_windows().values() {
        apply_to(app, window);
    }
}

#[tauri::command]
pub async fn privacy_settings_get<R: Runtime>(app: AppHandle<R>) -> Settings {
    STORE.get(&app)
}

#[tauri::command]
pub async fn privacy_settings_set<R: Runtime>(app: AppHandle<R>, settings: Settings) -> Result<(), String> {
    STORE.set(&app, settings)?;
    init(&app);
    Ok(())
}
