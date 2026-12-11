//! Fork: what the after-meeting work is doing right now, for the "After the meeting" window.
//!
//! The steps run one after the other (never in parallel): main model, second model, clean-up,
//! recap. Each step reports how far it got in the recording, so the window can show the minute
//! reached and an estimate of the time left. Kept in memory only: nothing to restore on restart.

use chrono::{DateTime, Utc};
use serde::Serialize;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Step {
    /// Decoding the audio and detecting speech.
    Preparing,
    /// Main local model.
    Transcribing,
    /// Second local model, on the same segments.
    SecondOpinion,
    /// Claude cleans the transcript.
    Cleanup,
    /// Claude writes the recap and the tasks in Notion.
    Recap,
}

#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub meeting_id: String,
    pub step: Step,
    pub model: Option<String>,
    /// Units done in this step (segments, or clean-up chunks) out of `total` (0 = unknown).
    pub done: u32,
    pub total: u32,
    /// Position reached in the recording and its length, in seconds.
    pub audio_seconds: Option<f64>,
    pub audio_total_seconds: Option<f64>,
    pub step_started: DateTime<Utc>,
    pub job_started: DateTime<Utc>,
}

static CURRENT: Mutex<Option<Progress>> = Mutex::new(None);
static SKIP_TO_CLEANUP: AtomicBool = AtomicBool::new(false);

/// User requested to skip the current local re-transcription pass and jump straight to Haiku cleanup + Notion recap.
pub fn request_skip_to_cleanup() {
    SKIP_TO_CLEANUP.store(true, Ordering::SeqCst);
    crate::audio::retranscription::cancel_retranscription();
}

pub fn take_skip_to_cleanup() -> bool {
    SKIP_TO_CLEANUP.swap(false, Ordering::SeqCst)
}

#[tauri::command]
pub async fn post_meeting_skip_to_cleanup() -> Result<(), String> {
    request_skip_to_cleanup();
    Ok(())
}

fn with<T>(f: impl FnOnce(&mut Option<Progress>) -> T) -> T {
    let mut guard = CURRENT.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
    f(&mut guard)
}

/// A new step starts. The recording length is kept from the previous step of the same meeting
/// when not given.
pub fn step(meeting_id: &str, step: Step, model: Option<String>, total: u32, audio_total_seconds: Option<f64>) {
    let now = Utc::now();
    with(|current| {
        let same = current.as_ref().filter(|p| p.meeting_id == meeting_id);
        let job_started = same.map_or(now, |p| p.job_started);
        let audio_total_seconds = audio_total_seconds.or_else(|| same.and_then(|p| p.audio_total_seconds));
        *current = Some(Progress {
            meeting_id: meeting_id.to_string(),
            step,
            model: model.filter(|m| !m.trim().is_empty()),
            done: 0,
            total,
            audio_seconds: None,
            audio_total_seconds,
            step_started: now,
            job_started,
        });
    });
}

/// The current step went further.
pub fn advance(meeting_id: &str, done: u32, audio_seconds: Option<f64>) {
    with(|current| {
        if let Some(p) = current.as_mut().filter(|p| p.meeting_id == meeting_id) {
            p.done = done;
            if audio_seconds.is_some() {
                p.audio_seconds = audio_seconds;
            }
        }
    });
}

/// The meeting's work ended (done, failed or postponed).
pub fn end(meeting_id: &str) {
    with(|current| {
        if current.as_ref().is_some_and(|p| p.meeting_id == meeting_id) {
            *current = None;
        }
    });
}

pub fn current() -> Option<Progress> {
    with(|current| current.clone())
}

/// A manual re-transcription ended: clear its progress unless the queue is working on that
/// meeting (the job clears it when all its steps are done).
pub fn end_unless_job(meeting_id: &str) {
    if super::queue::running().as_deref() != Some(meeting_id) {
        end(meeting_id);
    }
}

/// What the sidebar shows: the step running now, the steps that are on, how many meetings wait.
#[derive(Clone, Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub current: Option<Progress>,
    /// Steps that run after every meeting, in order.
    pub steps: Vec<Step>,
    pub queued: usize,
    /// Jobs wait while a recording is in progress.
    pub recording: bool,
}

#[tauri::command]
pub async fn post_meeting_progress<R: tauri::Runtime>(app: tauri::AppHandle<R>) -> Status {
    let settings = super::settings(&app);
    let mut steps = Vec::new();
    if settings.retranscribe != super::Retranscribe::Off {
        steps.push(Step::Transcribing);
        if !settings.second_opinion.trim().is_empty() {
            steps.push(Step::SecondOpinion);
        }
        if settings.retranscribe == super::Retranscribe::Full {
            steps.push(Step::Cleanup);
        }
    }
    if crate::notion_agent::is_enabled(&app) {
        steps.push(Step::Recap);
    }
    Status {
        current: current(),
        steps,
        queued: super::queue::queued_count(&app),
        recording: crate::audio::recording_commands::is_recording().await,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn steps_keep_the_job_start_and_the_recording_length() {
        step("m-test", Step::Transcribing, Some("parakeet".into()), 10, Some(600.0));
        advance("m-test", 4, Some(250.0));
        advance("other", 9, Some(1.0)); // another meeting: ignored
        let first = current().unwrap();
        assert_eq!((first.done, first.audio_seconds), (4, Some(250.0)));
        step("m-test", Step::Cleanup, Some(" ".into()), 3, None);
        let second = current().unwrap();
        assert_eq!(second.job_started, first.job_started);
        assert_eq!(second.audio_total_seconds, Some(600.0));
        assert_eq!((second.done, second.audio_seconds, second.model), (0, None, None));
        end("other");
        assert!(current().is_some());
        end("m-test");
        assert!(current().is_none());
    }
}
