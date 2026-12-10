//! Fork: platform independent part of Smart audio: what the Teams microphone button says, the
//! shared "is the user muted" state and the reading loop with its circuit breaker. Std only, so it
//! is fully unit tested. The recording only ever asks `Gate::mic_excluded`.

use std::sync::atomic::{AtomicBool, AtomicU64, AtomicU8, Ordering};
use std::time::Duration;

/// Longest wait for the next reading. Finding the button can take a few seconds in a big
/// Teams window; once found, readings come every 250 ms.
pub const READ_TIMEOUT: Duration = Duration::from_secs(10);
/// Consecutive failures (errors or timeouts) that switch the reader off for the recording.
pub const MAX_FAILURES: u32 = 3;
/// A "muted" reading older than this no longer counts: the microphone is included again.
pub const FRESH_MS: u64 = 2_000;

/// The Teams microphone, as its button says.
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum Mic {
    Muted,
    Open,
    /// No call, no Teams, a button we cannot read, or a failure: the microphone is recorded.
    Unknown,
}

/// The button names the action it would take: "Unmute" / "Riattiva audio" means the user is
/// muted now, "Mute" / "Disattiva audio" means the microphone is open. Prefix match on purpose:
/// "Disattiva audio" contains "attiva audio". Anything else is Unknown.
pub fn classify(name: &str) -> Mic {
    let n = name.trim().to_lowercase();
    let starts = |prefixes: &[&str]| prefixes.iter().any(|p| n.starts_with(p));
    if n.contains(" all") || n.contains("tutti") {
        return Mic::Unknown; // "Mute all" / "Disattiva audio di tutti" in the participants panel
    }
    if starts(&["unmute", "riattiva audio", "riattiva l'audio", "riattiva il microfono", "attiva audio", "attiva il microfono", "attiva microfono"]) {
        Mic::Muted
    } else if starts(&["mute", "disattiva audio", "disattiva l'audio", "disattiva il microfono", "disattiva microfono"]) {
        Mic::Open
    } else {
        Mic::Unknown
    }
}

/// One line of the reader: `B<TAB>name` (button found), `N` (Teams open, no call button),
/// `X` (no Teams), `E` (UI Automation error). Returns the state, or Err for errors.
pub fn parse_line(line: &str) -> Result<(Mic, Option<String>), String> {
    let line = line.trim_end_matches(['\r', '\n']);
    match line {
        "N" | "X" => Ok((Mic::Unknown, None)),
        "E" => Err("UI Automation error".into()),
        _ => match line.strip_prefix("B\t") {
            Some(name) => Ok((classify(name), Some(name.chars().take(80).collect()))),
            None => Err("unexpected output".into()),
        },
    }
}

/// Where the readings come from.
pub trait Reader {
    /// Next line of the reader; `Err` = failed or timed out.
    fn next_line(&mut self, timeout: Duration) -> Result<String, String>;
}

/// The shared state read by the audio pipeline on every microphone chunk.
pub struct Gate {
    enabled: AtomicBool,
    state: AtomicU8,   // 0 unknown, 1 muted, 2 open
    updated: AtomicU64, // ms on the gate's clock
}

impl Gate {
    pub const fn new() -> Self {
        Self { enabled: AtomicBool::new(false), state: AtomicU8::new(0), updated: AtomicU64::new(0) }
    }
    pub fn set_enabled(&self, on: bool) {
        self.enabled.store(on, Ordering::Relaxed);
    }
    pub fn enabled(&self) -> bool {
        self.enabled.load(Ordering::Relaxed)
    }
    pub fn set(&self, mic: Mic, now_ms: u64) {
        let v = match mic { Mic::Unknown => 0, Mic::Muted => 1, Mic::Open => 2 };
        self.updated.store(now_ms, Ordering::Relaxed);
        self.state.store(v, Ordering::Relaxed);
    }
    /// True only when on, and Teams said "muted" less than `FRESH_MS` ago.
    pub fn mic_excluded(&self, now_ms: u64) -> bool {
        self.enabled()
            && self.state.load(Ordering::Relaxed) == 1
            && now_ms.saturating_sub(self.updated.load(Ordering::Relaxed)) <= FRESH_MS
    }
}

pub struct Outcome {
    /// Milliseconds during which the microphone was excluded.
    pub muted_ms: u64,
    /// Why the reader switched itself off, if it did.
    pub disabled: Option<String>,
    /// Button names that could not be classified (for tuning), at most a few.
    pub unknown_names: Vec<String>,
}

/// Reads until `stop` is set or the breaker opens; keeps `gate` up to date. Always leaves the
/// gate on Unknown (microphone recorded) when it returns. `now` = ms on the gate's clock.
pub fn run(reader: &mut dyn Reader, gate: &Gate, stop: &AtomicBool, now: &dyn Fn() -> u64) -> Outcome {
    let mut out = Outcome { muted_ms: 0, disabled: None, unknown_names: Vec::new() };
    let mut failures = 0u32;
    let mut last: (Mic, u64) = (Mic::Unknown, now());
    while !stop.load(Ordering::Relaxed) {
        let reading = reader.next_line(READ_TIMEOUT).and_then(|l| parse_line(&l));
        let t = now();
        let mic = match reading {
            Ok((mic, name)) => {
                failures = 0;
                if mic == Mic::Unknown {
                    if let Some(name) = name {
                        if out.unknown_names.len() < 5 && !out.unknown_names.contains(&name) {
                            log::warn!("smart audio: Teams microphone button not understood: {:?}", name);
                            out.unknown_names.push(name);
                        }
                    }
                }
                mic
            }
            Err(error) => {
                failures += 1;
                if failures >= MAX_FAILURES {
                    out.disabled = Some(error);
                    break;
                }
                Mic::Unknown
            }
        };
        if last.0 == Mic::Muted {
            out.muted_ms += t.saturating_sub(last.1);
        }
        if mic != last.0 {
            log::info!("smart audio: Teams microphone {:?} -> {:?}", last.0, mic);
        }
        gate.set(mic, t);
        last = (mic, t);
    }
    let t = now();
    if last.0 == Mic::Muted {
        out.muted_ms += t.saturating_sub(last.1);
    }
    gate.set(Mic::Unknown, t);
    out
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;
    use std::collections::VecDeque;

    #[test]
    fn classify_english_and_italian_buttons() {
        assert_eq!(classify("Unmute (Ctrl+Shift+M)"), Mic::Muted);
        assert_eq!(classify("Mute (Ctrl+Shift+M)"), Mic::Open);
        assert_eq!(classify("Riattiva audio (CTRL+MAIUSC+M)"), Mic::Muted);
        assert_eq!(classify("Disattiva audio (CTRL+MAIUSC+M)"), Mic::Open);
        assert_eq!(classify("  disattiva il microfono"), Mic::Open);
        assert_eq!(classify("Attiva il microfono"), Mic::Muted);
    }

    #[test]
    fn classify_ignores_other_buttons() {
        assert_eq!(classify("Mute all"), Mic::Unknown);
        assert_eq!(classify("Disattiva audio di tutti"), Mic::Unknown);
        assert_eq!(classify("Microphone"), Mic::Unknown);
        assert_eq!(classify(""), Mic::Unknown);
        assert_eq!(classify("Camera"), Mic::Unknown);
    }

    #[test]
    fn parse_lines() {
        assert_eq!(parse_line("B\tUnmute (Ctrl+Shift+M)\r\n").unwrap().0, Mic::Muted);
        assert_eq!(parse_line("N").unwrap(), (Mic::Unknown, None));
        assert_eq!(parse_line("X").unwrap(), (Mic::Unknown, None));
        assert!(parse_line("E").is_err());
        assert!(parse_line("garbage").is_err());
    }

    #[test]
    fn gate_excludes_only_when_on_muted_and_fresh() {
        let g = Gate::new();
        g.set(Mic::Muted, 1_000);
        assert!(!g.mic_excluded(1_100), "off by default");
        g.set_enabled(true);
        assert!(g.mic_excluded(1_100));
        assert!(g.mic_excluded(1_000 + FRESH_MS));
        assert!(!g.mic_excluded(1_001 + FRESH_MS), "stale reading");
        g.set(Mic::Open, 5_000);
        assert!(!g.mic_excluded(5_001));
        g.set(Mic::Unknown, 6_000);
        assert!(!g.mic_excluded(6_001));
    }

    struct Script {
        lines: VecDeque<Result<String, String>>,
        clock: std::rc::Rc<Cell<u64>>,
        stop: std::sync::Arc<AtomicBool>,
    }
    impl Reader for Script {
        fn next_line(&mut self, _: Duration) -> Result<String, String> {
            self.clock.set(self.clock.get() + 250);
            match self.lines.pop_front() {
                Some(line) => line,
                None => {
                    self.stop.store(true, Ordering::Relaxed);
                    Ok("N".into())
                }
            }
        }
    }

    fn script(lines: &[&str]) -> (Script, std::rc::Rc<Cell<u64>>, std::sync::Arc<AtomicBool>) {
        let clock = std::rc::Rc::new(Cell::new(0));
        let stop = std::sync::Arc::new(AtomicBool::new(false));
        let lines = lines.iter().map(|l| if *l == "ERR" { Err("timeout".to_string()) } else { Ok(l.to_string()) }).collect();
        (Script { lines, clock: clock.clone(), stop: stop.clone() }, clock, stop)
    }

    #[test]
    fn run_counts_muted_time_and_ends_unknown() {
        let (mut r, clock, stop) = script(&["B\tMute", "B\tUnmute", "B\tUnmute", "B\tUnmute", "B\tMute"]);
        let g = Gate::new();
        g.set_enabled(true);
        let c = clock.clone();
        let out = run(&mut r, &g, &stop, &move || c.get());
        assert_eq!(out.muted_ms, 750);
        assert!(out.disabled.is_none());
        assert!(!g.mic_excluded(clock.get()), "back to recording the microphone");
    }

    #[test]
    fn breaker_opens_after_three_failures_and_includes_mic() {
        let (mut r, clock, stop) = script(&["B\tUnmute", "ERR", "ERR", "ERR", "B\tUnmute"]);
        let g = Gate::new();
        g.set_enabled(true);
        let c = clock.clone();
        let out = run(&mut r, &g, &stop, &move || c.get());
        assert_eq!(out.disabled.as_deref(), Some("timeout"));
        assert!(!g.mic_excluded(clock.get()));
    }

    #[test]
    fn one_failure_is_not_muted() {
        let (mut r, clock, stop) = script(&["B\tUnmute", "ERR"]);
        let g = Gate::new();
        g.set_enabled(true);
        // Check the gate right after the failed reading: the next read ends the script.
        let c = clock.clone();
        let _ = run(&mut r, &g, &stop, &move || c.get());
        assert!(!g.mic_excluded(clock.get()));
    }

    #[test]
    fn unknown_names_are_kept_for_tuning() {
        let (mut r, clock, stop) = script(&["B\tMicrofono spento", "B\tMicrofono spento"]);
        let g = Gate::new();
        let c = clock.clone();
        let out = run(&mut r, &g, &stop, &move || c.get());
        assert_eq!(out.unknown_names, vec!["Microfono spento".to_string()]);
    }
}
