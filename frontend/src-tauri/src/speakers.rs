//! Fork: who is speaking, microphone or system audio.
//!
//! Transcription only sees the mixed audio, so the source of the speech is lost there. The
//! pipeline reports every mixing window (microphone and system samples, before mixing) to
//! [`record`]; each window is labelled by its loudest source, and runs of equal labels form a
//! timeline saved to `speakers.json` in the meeting folder when the recording stops. Its time is
//! the mixed audio's, so it matches both the live and the re-transcribed segments.
//!
//! The labels are hints: "mic" is the user or anyone in the same room, "system" the remote
//! participants. Without a headset the microphone also picks up the speakers, which is why system
//! audio wins unless the microphone is clearly louder.

use serde::{Deserialize, Serialize};
use std::path::Path;
use std::sync::Mutex;

pub const FILE: &str = "speakers.json";
/// RMS below this (about -42 dBFS) is silence.
const SILENCE_RMS: f32 = 0.008;
/// The microphone wins over active system audio only when this much louder (about 6 dB).
const MIC_DOMINANCE: f32 = 2.0;
/// A segment gets a label only when one source covers this share of its labelled time.
const DOMINANT_SHARE: f64 = 0.7;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Source {
    Mic,
    System,
    /// Fork: a segment where the microphone and the system audio both take a real part (the user
    /// and a remote participant talking over each other, or one right after the other). Only
    /// segments get it; mixing windows are always one source.
    Both,
}

impl Source {
    /// Value stored in `transcripts.speaker`.
    pub fn as_str(self) -> &'static str {
        match self {
            Source::Mic => "mic",
            Source::System => "system",
            Source::Both => "both",
        }
    }

    pub fn tag(self) -> &'static str {
        match self {
            Source::Mic => "[mic]",
            Source::System => "[system]",
            Source::Both => "[mic + system]",
        }
    }
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Run {
    pub start: f64,
    pub end: f64,
    pub source: Source,
}

struct Recorder {
    sample_rate: f64,
    /// Samples of mixed audio so far.
    position: u64,
    runs: Vec<Run>,
}

static RECORDER: Mutex<Option<Recorder>> = Mutex::new(None);

/// A new recording: forgets the previous timeline.
pub fn start(sample_rate: u32) {
    if let Ok(mut recorder) = RECORDER.lock() {
        *recorder = Some(Recorder { sample_rate: f64::from(sample_rate.max(1)), position: 0, runs: Vec::new() });
    }
}

/// One mixing window. Cheap: two RMS and a short lock, once per window (600 ms).
pub fn record(mic: &[f32], system: &[f32]) {
    let source = classify(rms(mic), rms(system));
    let Ok(mut guard) = RECORDER.lock() else { return };
    let Some(recorder) = guard.as_mut() else { return };
    let start = recorder.position as f64 / recorder.sample_rate;
    recorder.position += mic.len().max(system.len()) as u64;
    let end = recorder.position as f64 / recorder.sample_rate;
    let Some(source) = source else { return };
    match recorder.runs.last_mut() {
        Some(last) if last.source == source && (last.end - start).abs() < 1e-6 => last.end = end,
        _ => recorder.runs.push(Run { start, end, source }),
    }
}

/// Writes the timeline of the recording that just stopped into its folder.
pub fn save(folder: &Path) {
    let runs = match RECORDER.lock() {
        Ok(mut recorder) => recorder.take().map(|recorder| recorder.runs).unwrap_or_default(),
        Err(_) => return,
    };
    if !runs.is_empty() {
        write(folder, &runs);
    }
}

/// Replaces the timeline of a meeting (after its audio was cut).
pub fn write(folder: &Path, runs: &[Run]) {
    if let Err(error) = crate::fork_store::write_json(&folder.join(FILE), &runs) {
        log::warn!("speakers: cannot save the timeline: {}", error);
    }
}

/// The timeline saved with a meeting; empty for meetings recorded before this feature or imported.
pub fn load(folder: &Path) -> Vec<Run> {
    std::fs::read(folder.join(FILE))
        .ok()
        .and_then(|bytes| serde_json::from_slice(&bytes).ok())
        .unwrap_or_default()
}

/// The source that clearly dominates `start..end` (seconds) in the current live recording, if any.
pub fn live_dominant(start: f64, end: f64) -> Option<Source> {
    let guard = RECORDER.lock().ok()?;
    let recorder = guard.as_ref()?;
    dominant(&recorder.runs, start, end)
}

/// The source that clearly dominates `start..end` (seconds); `Both` when neither does, so a line
/// where the user and a remote participant both speak is not left without a label.
pub fn dominant(runs: &[Run], start: f64, end: f64) -> Option<Source> {
    let (mut mic, mut system) = (0.0, 0.0);
    for run in runs.iter().filter(|run| run.end > start && run.start < end) {
        let overlap = run.end.min(end) - run.start.max(start);
        match run.source {
            Source::Mic => mic += overlap,
            Source::System => system += overlap,
            Source::Both => {
                mic += overlap / 2.0;
                system += overlap / 2.0;
            }
        }
    }
    let total = mic + system;
    if total <= 0.0 {
        None
    } else if mic >= DOMINANT_SHARE * total {
        Some(Source::Mic)
    } else if system >= DOMINANT_SHARE * total {
        Some(Source::System)
    } else {
        Some(Source::Both)
    }
}

/// Stores the dominant source of every segment of a meeting in `transcripts.speaker`
/// ("mic"/"system"/"both", NULL without audio). Idempotent; does nothing without a timeline, so it can
/// run after the save, the re-transcription and the clean-up alike. Returns the segments tagged.
pub async fn tag_meeting(pool: &sqlx::SqlitePool, meeting_id: &str, folder: &Path) -> usize {
    let runs = load(folder);
    if runs.is_empty() {
        return 0;
    }
    let rows: Vec<(String, Option<f64>, Option<f64>)> =
        match sqlx::query_as("SELECT id, audio_start_time, audio_end_time FROM transcripts WHERE meeting_id = ?")
            .bind(meeting_id)
            .fetch_all(pool)
            .await
        {
            Ok(rows) => rows,
            Err(error) => {
                log::warn!("speakers: cannot read the segments of {}: {}", meeting_id, error);
                return 0;
            }
        };
    let mut tagged = 0;
    for (id, start, end) in rows {
        let source = start.zip(end).and_then(|(start, end)| dominant(&runs, start, end));
        let result = sqlx::query("UPDATE transcripts SET speaker = ? WHERE id = ?")
            .bind(source.map(Source::as_str))
            .bind(&id)
            .execute(pool)
            .await;
        match result {
            Ok(_) => tagged += usize::from(source.is_some()),
            Err(error) => log::warn!("speakers: cannot tag segment {}: {}", id, error),
        }
    }
    tagged
}

/// Explanation of the tags for Claude, given with the transcript.
pub const TAGS_HELP: &str = "[mic] = captured by the microphone (the user, or people in the same room); \
[system] = computer audio (remote participants); [mic + system] = both in the same line (the user and a remote participant \
talking over each other or one right after the other). Tags are automatic hints: they can be wrong when people talk over each other.";

/// Fork: marks the user adds by hand during or after the meeting; they are part of the text.
pub const MARKS_HELP: &str = "[IMPORTANT] = the user marked this line as important, [IMPORTANT: words] = only those words, \
[BOOKMARK] = the user marked this moment. Give marked points priority.";

fn rms(samples: &[f32]) -> f32 {
    if samples.is_empty() {
        return 0.0;
    }
    (samples.iter().map(|s| s * s).sum::<f32>() / samples.len() as f32).sqrt()
}

fn classify(mic: f32, system: f32) -> Option<Source> {
    match (mic >= SILENCE_RMS, system >= SILENCE_RMS) {
        (false, false) => None,
        (true, false) => Some(Source::Mic),
        (false, true) => Some(Source::System),
        (true, true) if mic >= MIC_DOMINANCE * system => Some(Source::Mic),
        (true, true) => Some(Source::System),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn classifies_windows() {
        assert_eq!(classify(0.0, 0.0), None);
        assert_eq!(classify(0.1, 0.0), Some(Source::Mic));
        assert_eq!(classify(0.0, 0.1), Some(Source::System));
        // Echo of the speakers in the microphone: the system audio wins.
        assert_eq!(classify(0.1, 0.08), Some(Source::System));
        assert_eq!(classify(0.3, 0.05), Some(Source::Mic));
    }

    #[test]
    fn builds_runs_and_finds_the_dominant_source() {
        start(10);
        let (loud, quiet) = (vec![0.5; 10], vec![0.0; 10]);
        record(&loud, &quiet); // 0-1 mic
        record(&loud, &quiet); // 1-2 mic
        record(&quiet, &quiet); // 2-3 silence
        record(&quiet, &loud); // 3-4 system
        let runs = RECORDER.lock().unwrap().take().unwrap().runs;
        assert_eq!(
            runs,
            vec![Run { start: 0.0, end: 2.0, source: Source::Mic }, Run { start: 3.0, end: 4.0, source: Source::System }]
        );
        assert_eq!(dominant(&runs, 0.0, 2.5), Some(Source::Mic));
        assert_eq!(dominant(&runs, 3.0, 4.0), Some(Source::System));
        assert_eq!(dominant(&runs, 1.0, 4.0), Some(Source::Both)); // half and half
        assert_eq!(dominant(&runs, 5.0, 6.0), None);
    }
}
