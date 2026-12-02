//! Fork: who speaks when inside the computer audio, also when two voices overlap.
//!
//! pyannote segmentation-3.0 (ONNX, MIT, `crate::custom_models::segmentation_model`) looks at
//! 10 s windows and says, every ~17 ms, which of up to 3 local voices are active (at most 2 at
//! once, "powerset" output). We cut each transcript span into turns of one voice alone, so
//! each turn gets its own voiceprint, and we remember where two voices overlap.
//! Idea and decoding from TylerBuza/Meetily-ActuallyFree (MIT).

use ndarray::Array3;
use ort::execution_providers::CPUExecutionProvider;
use ort::inputs;
use ort::session::builder::GraphOptimizationLevel;
use ort::session::Session;
use ort::value::TensorRef;
use std::path::Path;

const RATE: f64 = 16_000.0;
const WINDOW_SAMPLES: usize = 160_000; // 10 s, the length the model was trained on
const LOCAL: usize = 3;
/// Powerset class -> active local voices.
const POWERSET: [&[usize]; 7] = [&[], &[0], &[1], &[2], &[0, 1], &[0, 2], &[1, 2]];
/// A pause shorter than this does not end a turn.
const BRIDGE_SECONDS: f64 = 0.3;
/// Overlaps shorter than this are ignored (breaths, back-channel "sì").
const MIN_OVERLAP_SECONDS: f64 = 0.4;

pub struct Segmenter {
    session: Session,
}

impl Segmenter {
    pub fn load(path: &Path) -> Result<Self, String> {
        crate::ensure_onnx_runtime_available().map_err(|e| e.to_string())?;
        let threads = std::thread::available_parallelism().map(|n| n.get()).unwrap_or(4).min(4);
        let session = Session::builder()
            .and_then(|b| b.with_optimization_level(GraphOptimizationLevel::Level3))
            .and_then(|b| b.with_execution_providers(vec![CPUExecutionProvider::default().build()]))
            .and_then(|b| b.with_intra_threads(threads))
            .and_then(|b| b.with_inter_threads(1))
            .and_then(|b| b.commit_from_file(path))
            .map_err(|e| e.to_string())?;
        Ok(Self { session })
    }

    /// Active local voices per frame for one window (padded to 10 s), and the frame length.
    fn window(&mut self, samples: &[f32]) -> Result<(Vec<[bool; LOCAL]>, f64), String> {
        let mut padded = samples.to_vec();
        padded.resize(WINDOW_SAMPLES, 0.0);
        let input = Array3::from_shape_vec((1, 1, WINDOW_SAMPLES), padded).map_err(|e| e.to_string())?;
        let outputs = self
            .session
            .run(inputs!["input_values" => TensorRef::from_array_view(input.view()).map_err(|e| e.to_string())?])
            .map_err(|e| e.to_string())?;
        let logits = outputs.get("logits").ok_or("no logits output")?.try_extract_array::<f32>().map_err(|e| e.to_string())?;
        let shape = logits.shape().to_vec();
        if shape.len() != 3 || shape[2] != POWERSET.len() || shape[1] == 0 {
            return Err(format!("unexpected segmentation shape {:?}", shape));
        }
        let classes: Vec<f32> = logits.iter().copied().collect();
        let frame = WINDOW_SAMPLES as f64 / RATE / shape[1] as f64;
        let keep = ((samples.len() as f64 / RATE) / frame).ceil() as usize;
        Ok((decode(&classes, shape[1]).into_iter().take(keep).collect(), frame))
    }

    /// Turns of one voice alone and overlap ranges inside `start..end` (seconds) of `audio`.
    pub fn split(&mut self, audio: &[f32], start: f64, end: f64) -> Result<Split, String> {
        let from = ((start * RATE) as usize).min(audio.len());
        let to = ((end * RATE) as usize).min(audio.len());
        let mut split = Split::default();
        let mut at = from;
        while at < to {
            let stop = (at + WINDOW_SAMPLES).min(to);
            let (frames, frame) = self.window(&audio[at..stop])?;
            let offset = at as f64 / RATE;
            let part = turns(&frames, frame, offset);
            split.turns.extend(part.turns);
            split.overlaps.extend(part.overlaps);
            at = stop;
        }
        Ok(split)
    }
}

#[derive(Debug, Default, Clone, PartialEq)]
pub struct Split {
    /// (start, end) where a single voice speaks.
    pub turns: Vec<(f64, f64)>,
    /// (start, end) where two voices speak together.
    pub overlaps: Vec<(f64, f64)>,
}

/// Argmax over the 7 classes of every frame.
fn decode(classes: &[f32], frames: usize) -> Vec<[bool; LOCAL]> {
    (0..frames)
        .map(|f| {
            let row = &classes[f * POWERSET.len()..(f + 1) * POWERSET.len()];
            let best = row.iter().enumerate().fold(0, |best, (i, v)| if *v > row[best] { i } else { best });
            let mut active = [false; LOCAL];
            for &voice in POWERSET[best] {
                active[voice] = true;
            }
            active
        })
        .collect()
}

/// Groups frames into single-voice turns (short pauses bridged) and overlap ranges.
fn turns(frames: &[[bool; LOCAL]], frame: f64, offset: f64) -> Split {
    let bridge = (BRIDGE_SECONDS / frame).round() as usize;
    let mut split = Split::default();
    for voice in 0..LOCAL {
        let mut open: Option<(usize, usize)> = None; // first, last frame alone
        for (i, active) in frames.iter().enumerate() {
            let alone = active[voice] && active.iter().filter(|a| **a).count() == 1;
            if !alone {
                continue;
            }
            open = match open {
                Some((first, last)) if i - last <= bridge + 1 && !other_between(frames, voice, last, i) => Some((first, i)),
                Some((first, last)) => {
                    split.turns.push(span(first, last, frame, offset));
                    Some((i, i))
                }
                None => Some((i, i)),
            };
        }
        if let Some((first, last)) = open {
            split.turns.push(span(first, last, frame, offset));
        }
    }
    split.turns.sort_by(|a, b| a.0.total_cmp(&b.0));

    let mut open: Option<usize> = None;
    for i in 0..=frames.len() {
        let both = frames.get(i).is_some_and(|a| a.iter().filter(|x| **x).count() >= 2);
        match (both, open) {
            (true, None) => open = Some(i),
            (false, Some(first)) => {
                let (s, e) = span(first, i - 1, frame, offset);
                if e - s >= MIN_OVERLAP_SECONDS {
                    split.overlaps.push((s, e));
                }
                open = None;
            }
            _ => {}
        }
    }
    split
}

/// True when another voice speaks between two frames of `voice` (then the turn really ended).
fn other_between(frames: &[[bool; LOCAL]], voice: usize, last: usize, next: usize) -> bool {
    frames[last + 1..next].iter().any(|a| a.iter().enumerate().any(|(v, on)| *on && v != voice))
}

fn span(first: usize, last: usize, frame: f64, offset: f64) -> (f64, f64) {
    (offset + first as f64 * frame, offset + (last + 1) as f64 * frame)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn frames(pattern: &str) -> Vec<[bool; LOCAL]> {
        // one char per frame: '.' silence, 'a'/'b' one voice, 'x' a and b together
        pattern
            .chars()
            .map(|c| match c {
                'a' => [true, false, false],
                'b' => [false, true, false],
                'x' => [true, true, false],
                _ => [false; LOCAL],
            })
            .collect()
    }

    #[test]
    fn decodes_the_powerset() {
        let mut classes = vec![0.0f32; 14];
        classes[1] = 1.0; // frame 0: voice 0
        classes[7 + 4] = 1.0; // frame 1: voices 0 and 1
        assert_eq!(decode(&classes, 2), vec![[true, false, false], [true, true, false]]);
    }

    #[test]
    fn splits_two_voices_and_finds_the_overlap() {
        // 0.1 s frames: a speaks 1 s, both 0.5 s, b speaks 1 s
        let split = turns(&frames("aaaaaaaaaaxxxxxbbbbbbbbbb"), 0.1, 10.0);
        assert_eq!(split.turns.len(), 2);
        assert!((split.turns[0].0 - 10.0).abs() < 1e-9 && (split.turns[0].1 - 11.0).abs() < 1e-9);
        assert!((split.turns[1].0 - 11.5).abs() < 1e-9 && (split.turns[1].1 - 12.5).abs() < 1e-9);
        assert_eq!(split.overlaps.len(), 1);
        assert!((split.overlaps[0].0 - 11.0).abs() < 1e-9 && (split.overlaps[0].1 - 11.5).abs() < 1e-9);
    }

    #[test]
    fn bridges_short_pauses_but_not_other_voices() {
        let split = turns(&frames("aaaa..aaaa"), 0.1, 0.0);
        assert_eq!(split.turns, vec![(0.0, 1.0)]);
        let split = turns(&frames("aaaabbaaaa"), 0.1, 0.0);
        assert_eq!(split.turns.len(), 3);
    }

    #[test]
    fn ignores_short_overlaps() {
        let split = turns(&frames("aaaaxxbbbb"), 0.1, 0.0);
        assert!(split.overlaps.is_empty());
    }
}
