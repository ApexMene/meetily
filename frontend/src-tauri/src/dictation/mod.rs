//! Fork: dictation in any app, like Wispr Flow, but local with the meeting model (Parakeet).
//!
//! Ctrl+Alt+R (editable): tap to start, tap again to paste the text where the cursor is.
//! Hold it to talk and let go to paste. A second tap right after the start cancels.
//! The text goes through the glossary and the learned corrections, "a capo" becomes a new
//! line, snippets expand, fillers ("ehm") go away. Nothing leaves the PC.

pub mod capture;
pub mod paste;
pub mod text;

use crate::audio::transcription::engine::{get_or_init_transcription_engine, TranscriptionEngine};
use crate::fork_store::Store;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager, Runtime};
use tauri_plugin_global_shortcut::{GlobalShortcutExt, Shortcut, ShortcutState};

const PILL: &str = "dictation-pill";
/// Released after this long = it was held (push to talk), not tapped.
const HOLD: Duration = Duration::from_millis(650);
/// A second tap before this cancels.
const CANCEL: Duration = Duration::from_millis(500);

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Settings {
    pub enabled: bool,
    pub shortcut: String,
    /// Give the previous clipboard text back after pasting.
    pub restore_clipboard: bool,
    pub remove_fillers: bool,
    pub snippets: Vec<text::Snippet>,
}

impl Default for Settings {
    fn default() -> Self {
        Self { enabled: true, shortcut: "Ctrl+Alt+R".into(), restore_clipboard: true, remove_fillers: true, snippets: Vec::new() }
    }
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Entry {
    pub at: String,
    pub text: String,
    pub seconds: f64,
}

#[derive(Clone, Debug, Default, Serialize, Deserialize)]
#[serde(default)]
struct History {
    entries: Vec<Entry>,
}

static STORE: Store<Settings> = Store::new("dictation.json");
static HISTORY: Store<History> = Store::new("dictation-history.json");

enum State {
    Idle,
    Recording { capture: capture::Capture, started: Instant, held: bool },
    Busy,
}

static STATE: Mutex<State> = Mutex::new(State::Idle);

fn notify<R: Runtime>(app: &AppHandle<R>, title: &str, body: &str) {
    use tauri_plugin_notification::NotificationExt;
    let _ = app.notification().builder().title(title).body(body).show();
}

// ---- the little pill at the bottom of the screen ---------------------------------------------

fn pill_show<R: Runtime>(app: &AppHandle<R>) {
    if let Some(window) = app.get_webview_window(PILL) {
        let _ = window.eval("window.setState && setState('listening', 0)");
        let _ = window.show();
        return;
    }
    let (w, h) = (212.0, 52.0);
    let (x, y) = app
        .primary_monitor()
        .ok()
        .flatten()
        .map(|m| {
            let scale = m.scale_factor();
            let (mw, mh) = (m.size().width as f64 / scale, m.size().height as f64 / scale);
            let (mx, my) = (m.position().x as f64 / scale, m.position().y as f64 / scale);
            (mx + (mw - w) / 2.0, my + mh - h - 72.0)
        })
        .unwrap_or((600.0, 600.0));
    match tauri::WebviewWindowBuilder::new(app, PILL, tauri::WebviewUrl::App("dictation-pill.html".into()))
        .title("Meetily · Dictation")
        .inner_size(w, h)
        .position(x, y)
        .decorations(false)
        .transparent(true)
        .shadow(false)
        .always_on_top(true)
        .skip_taskbar(true)
        .resizable(false)
        .focused(false)
        .focusable(false) // the cursor stays in the app you are writing in
        .build()
    {
        Ok(window) => crate::privacy::apply_to(app, &window),
        Err(error) => log::warn!("dictation: cannot show the pill: {}", error),
    }
}

fn pill_state<R: Runtime>(app: &AppHandle<R>, state: &str, level: f32) {
    if let Some(window) = app.get_webview_window(PILL) {
        let _ = window.eval(&format!("window.setState && setState({:?}, {:.3})", state, level));
    }
}

fn pill_hide_later<R: Runtime>(app: &AppHandle<R>, after: Duration) {
    let app = app.clone();
    std::thread::spawn(move || {
        std::thread::sleep(after);
        if matches!(*STATE.lock().unwrap(), State::Idle) {
            if let Some(window) = app.get_webview_window(PILL) {
                let _ = window.hide();
            }
        }
    });
}

// ---- start / stop -----------------------------------------------------------------------------

fn start<R: Runtime>(app: &AppHandle<R>) {
    let capture = match capture::Capture::start() {
        Ok(c) => c,
        Err(error) => {
            notify(app, "Meetily: dictation", &error);
            return;
        }
    };
    *STATE.lock().unwrap() = State::Recording { capture, started: Instant::now(), held: true };
    log::info!("dictation: listening");
    pill_show(app);
    let app = app.clone();
    std::thread::spawn(move || loop {
        std::thread::sleep(Duration::from_millis(70));
        let (level, ended) = match &*STATE.lock().unwrap() {
            State::Recording { capture, .. } => (capture.level(), capture.ended()),
            _ => return,
        };
        if ended {
            stop(&app, true); // time limit reached
            return;
        }
        pill_state(&app, "listening", (level * 6.0).min(1.0));
    });
}

fn stop<R: Runtime>(app: &AppHandle<R>, keep: bool) {
    let capture = {
        let mut state = STATE.lock().unwrap();
        match std::mem::replace(&mut *state, State::Busy) {
            State::Recording { capture, .. } => capture,
            other => {
                *state = other;
                return;
            }
        }
    };
    if !keep {
        drop(capture);
        *STATE.lock().unwrap() = State::Idle;
        log::info!("dictation: cancelled");
        pill_state(app, "cancelled", 0.0);
        pill_hide_later(app, Duration::from_millis(700));
        return;
    }
    pill_state(app, "working", 0.0);
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let result = finish(&app, capture).await;
        *STATE.lock().unwrap() = State::Idle;
        match result {
            Ok(Some(text)) => {
                pill_state(&app, "done", 0.0);
                log::info!("dictation: pasted {} characters", text.chars().count());
            }
            Ok(None) => pill_state(&app, "empty", 0.0),
            Err(error) => {
                log::warn!("dictation: {}", error);
                pill_state(&app, "error", 0.0);
                notify(&app, "Meetily: dictation failed", &error);
            }
        }
        pill_hide_later(&app, Duration::from_millis(900));
    });
}

async fn transcribe(engine: &TranscriptionEngine, samples: Vec<f32>) -> Result<String, String> {
    let language = crate::get_language_preference_internal();
    match engine {
        TranscriptionEngine::Whisper(e) => e.transcribe_audio_with_confidence(samples, language).await.map(|r| r.0).map_err(|e| e.to_string()),
        TranscriptionEngine::Parakeet(e) => e.transcribe_audio(samples).await.map_err(|e| e.to_string()),
        TranscriptionEngine::Provider(p) => p.transcribe(samples, language).await.map(|r| r.text).map_err(|e| format!("{:?}", e)),
    }
}

async fn finish<R: Runtime>(app: &AppHandle<R>, capture: capture::Capture) -> Result<Option<String>, String> {
    let (samples, rate) = tauri::async_runtime::spawn_blocking(move || capture.finish()).await.map_err(|e| e.to_string())?;
    let seconds = samples.len() as f64 / rate.max(1) as f64;
    if seconds < 0.4 {
        return Ok(None);
    }
    let audio = crate::audio::audio_processing::resample(&samples, rate, 16_000).map_err(|e| e.to_string())?;
    let peak = audio.iter().fold(0.0f32, |m, s| m.max(s.abs()));
    if peak < 0.01 {
        return Ok(None); // silence: the microphone is muted or far
    }
    let engine = get_or_init_transcription_engine(app)
        .await
        .map_err(|e| format!("The transcription model is not ready ({}). Open Meetily and load it in Settings.", e))?;
    let mut raw = String::new();
    for (from, to) in text::pieces(&audio, 16_000, 12.0, 24.0) {
        let piece = transcribe(&engine, audio[from..to].to_vec()).await?;
        if !piece.trim().is_empty() {
            if !raw.is_empty() {
                raw.push(' ');
            }
            raw.push_str(piece.trim());
        }
    }
    let settings = STORE.get(app);
    let text = text::clean(&crate::glossary::apply(&raw), &settings.snippets, settings.remove_fillers);
    if text.is_empty() {
        return Ok(None);
    }
    let (to_paste, restore) = (text.clone(), settings.restore_clipboard);
    tauri::async_runtime::spawn_blocking(move || paste::paste(&to_paste, restore)).await.map_err(|e| e.to_string())??;
    let mut history = HISTORY.get(app);
    history.entries.insert(0, Entry { at: chrono::Local::now().to_rfc3339(), text: text.clone(), seconds });
    history.entries.truncate(50);
    let _ = HISTORY.set(app, history);
    Ok(Some(text))
}

/// Shortcut pressed or released.
fn on_key<R: Runtime>(app: &AppHandle<R>, state: ShortcutState) {
    enum Next {
        Start,
        Stop,
        Cancel,
        Nothing,
    }
    let next = {
        let mut guard = STATE.lock().unwrap();
        match (&mut *guard, state) {
            (State::Idle, ShortcutState::Pressed) => Next::Start,
            (State::Recording { started, .. }, ShortcutState::Pressed) if started.elapsed() < CANCEL => Next::Cancel,
            (State::Recording { .. }, ShortcutState::Pressed) => Next::Stop,
            (State::Recording { started, held, .. }, ShortcutState::Released) if *held => {
                *held = false;
                if started.elapsed() >= HOLD { Next::Stop } else { Next::Nothing } // short tap: hands-free
            }
            _ => Next::Nothing,
        }
    };
    match next {
        Next::Start => start(app),
        Next::Stop => stop(app, true),
        Next::Cancel => stop(app, false),
        Next::Nothing => {}
    }
}

fn register<R: Runtime>(app: &AppHandle<R>, old: &str, settings: &Settings) -> Result<(), String> {
    if let Ok(old) = old.trim().parse::<Shortcut>() {
        let _ = app.global_shortcut().unregister(old);
    }
    if !settings.enabled || settings.shortcut.trim().is_empty() {
        return Ok(());
    }
    let shortcut = settings.shortcut.trim().parse::<Shortcut>().map_err(|e| format!("Invalid shortcut \"{}\": {}", settings.shortcut.trim(), e))?;
    app.global_shortcut()
        .on_shortcut(shortcut, |app, _, event| on_key(app, event.state))
        .map_err(|e| format!("{} is already used by another app ({}).", settings.shortcut.trim(), e))?;
    log::info!("dictation: shortcut {} registered", settings.shortcut.trim());
    Ok(())
}

pub fn init<R: Runtime>(app: &AppHandle<R>) {
    let settings = STORE.get(app);
    if let Err(error) = register(app, "", &settings) {
        log::warn!("dictation: {}", error);
        notify(app, "Meetily: dictation shortcut not available", &format!("{} Choose another one in Settings › General.", error));
    }
}

#[tauri::command]
pub async fn dictation_settings_get<R: Runtime>(app: AppHandle<R>) -> Settings {
    STORE.get(&app)
}

#[tauri::command]
pub async fn dictation_settings_set<R: Runtime>(app: AppHandle<R>, mut settings: Settings) -> Result<(), String> {
    settings.snippets.retain(|s| !s.trigger.trim().is_empty() && !s.text.is_empty());
    settings.snippets.truncate(100);
    let old = STORE.get(&app);
    if let Err(error) = register(&app, &old.shortcut, &settings) {
        let _ = register(&app, "", &old); // keep the one that worked
        return Err(error);
    }
    STORE.set(&app, settings)
}

#[tauri::command]
pub async fn dictation_history<R: Runtime>(app: AppHandle<R>) -> Vec<Entry> {
    HISTORY.get(&app).entries
}

#[tauri::command]
pub async fn dictation_history_clear<R: Runtime>(app: AppHandle<R>) -> Result<(), String> {
    HISTORY.set(&app, History::default())
}
