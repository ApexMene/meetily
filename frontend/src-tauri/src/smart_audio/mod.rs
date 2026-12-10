//! Fork: Smart audio. While a recording runs, Meetily follows the microphone button of the Teams
//! call: when you are muted in Teams, your microphone is replaced by silence in the recording and
//! the transcript (the others are still recorded). When you unmute, it is recorded again. Nothing
//! changes in Windows or in Teams. On by default; Settings › Recording › "Don't record me when muted in Teams".
//!
//! Fail safe: if the state is not known (no Teams call, button not found, reader slow or failed),
//! the microphone is recorded. The reader runs on its own thread and process, a circuit breaker
//! switches it off after 3 failures in a row, a panic is caught, the stop path never blocks.

mod logic;
mod reader;

use crate::fork_store::Store;
use logic::Gate;
use serde::{Deserialize, Serialize};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock};
use std::time::Instant;
use tauri::{AppHandle, Runtime};

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub enabled: bool,
}

impl Default for Settings {
    fn default() -> Self {
        Self { enabled: true }
    }
}

static SETTINGS: Store<Settings> = Store::new("smart-audio.json");
static GATE: Gate = Gate::new();
static SESSION: Mutex<Option<Arc<AtomicBool>>> = Mutex::new(None);

fn now_ms() -> u64 {
    static START: OnceLock<Instant> = OnceLock::new();
    START.get_or_init(Instant::now).elapsed().as_millis() as u64
}

/// Loads the setting at startup.
pub fn init<R: Runtime>(app: &AppHandle<R>) {
    GATE.set_enabled(SETTINGS.get(app).enabled);
}

/// Asked for every microphone chunk: true = replace it with silence.
pub fn mic_excluded() -> bool {
    GATE.mic_excluded(now_ms())
}

/// A recording starts. Returns immediately.
pub fn start() {
    if !GATE.enabled() {
        return;
    }
    let Ok(mut session) = SESSION.lock() else { return };
    if let Some(old) = session.take() {
        old.store(true, Ordering::Relaxed);
    }
    let stop = Arc::new(AtomicBool::new(false));
    let flag = stop.clone();
    let spawned = std::thread::Builder::new().name("smart-audio".into()).spawn(move || {
        let result = std::panic::catch_unwind(std::panic::AssertUnwindSafe(|| {
            let mut reader = match reader::open() {
                Ok(reader) => reader,
                Err(error) => {
                    log::warn!("smart audio: not started: {}", error);
                    return;
                }
            };
            log::info!("smart audio: following the Teams microphone button");
            let out = logic::run(reader.as_mut(), &GATE, &flag, &now_ms);
            if let Some(reason) = &out.disabled {
                log::warn!("smart audio: switched off for this recording, microphone recorded ({})", reason);
            }
            log::info!("smart audio: microphone excluded for {} s in this recording", out.muted_ms / 1000);
        }));
        if result.is_err() {
            GATE.set(logic::Mic::Unknown, now_ms());
            log::warn!("smart audio: reader panicked, microphone recorded");
        }
    });
    match spawned {
        Ok(_) => *session = Some(stop),
        Err(error) => log::warn!("smart audio: cannot start the reader thread: {}", error),
    }
}

/// The recording stopped. Never blocks.
pub fn stop() {
    if let Some(stop) = SESSION.lock().ok().and_then(|mut s| s.take()) {
        stop.store(true, Ordering::Relaxed);
    }
    GATE.set(logic::Mic::Unknown, now_ms());
}

#[tauri::command]
pub async fn smart_audio_get<R: Runtime>(app: AppHandle<R>) -> Settings {
    SETTINGS.get(&app)
}

/// Switching off takes effect at once; switching on, with the next recording.
#[tauri::command]
pub async fn smart_audio_set<R: Runtime>(app: AppHandle<R>, settings: Settings) -> Result<(), String> {
    SETTINGS.set(&app, settings.clone())?;
    GATE.set_enabled(settings.enabled);
    log::info!("smart audio {}", if settings.enabled { "on" } else { "off" });
    Ok(())
}
