//! Smart ASR hallucination filter tuned for Italian/English technical meetings.
//!
//! Designed specifically so real English technical terms and acronyms (MCP, ACK,
//! deploy, CI/CD, Docker, Kubernetes, PR, API, etc.) are NEVER blocked, while common
//! Parakeet/Whisper silence hallucinations, non-Latin script drifts (e.g. Cyrillic
//! gibberish on mic hiss), and token-loop stutters are cleanly suppressed.

const SUBTITLE_HALLUCINATIONS: &[&str] = &[
    "thank you for watching",
    "thanks for watching",
    "subscribe to the channel",
    "please subscribe",
    "like and subscribe",
    "subtitles by",
    "amara.org",
    "captioned by",
    "translated by",
    "music playing",
    "applause",
];

const LOW_ENERGY_FILLER_HALLUCINATIONS: &[&str] = &[
    "thank you",
    "thanks",
    "you",
    "bye",
    "bye bye",
    "goodbye",
    "okay",
    "yeah",
    "uh",
    "um",
    "hmm",
];

/// Returns true if the character belongs to a non-Latin alphabetic script
/// (Cyrillic, Greek, CJK, Arabic, Hebrew, Hangul, Devanagari, etc.).
fn is_non_latin_alpha(c: char) -> bool {
    if !c.is_alphabetic() {
        return false;
    }
    let cp = c as u32;
    // Basic Latin, Latin-1 Supplement, Latin Extended-A/B/Additional
    let is_latin = (0x0041..=0x007A).contains(&cp)
        || (0x00C0..=0x024F).contains(&cp)
        || (0x1E00..=0x1EFF).contains(&cp);
    !is_latin
}

fn normalize_for_match(text: &str) -> String {
    text.chars()
        .map(|c| {
            if c.is_alphanumeric() || c.is_whitespace() {
                c.to_ascii_lowercase()
            } else {
                ' '
            }
        })
        .collect::<String>()
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

/// Detects repetitive token-loop hallucinations such as "yes yes yes yes" or "uh uh uh uh".
fn is_repetitive_stutter(normalized: &str) -> bool {
    let words: Vec<&str> = normalized.split_whitespace().collect();
    if words.len() < 4 {
        return false;
    }
    let mut streak = 1usize;
    for pair in words.windows(2) {
        if pair[0] == pair[1] {
            streak += 1;
            if streak >= 4 {
                return true;
            }
        } else {
            streak = 1;
        }
    }
    false
}

/// Returns `true` if the transcript segment is likely an ASR hallucination and should be dropped.
///
/// - `rms`: optional RMS energy of the audio chunk (0.0..1.0)
/// - `confidence`: optional ASR confidence score (0.0..1.0)
pub fn is_likely_hallucination(text: &str, rms: Option<f32>, confidence: Option<f32>) -> bool {
    let trimmed = text.trim();
    if trimmed.is_empty() {
        return true;
    }

    // 1. Non-Latin script drift (e.g. Cyrillic/CJK emitted by Parakeet fp32 on white noise).
    //    If >= 30% of alphabetic characters are non-Latin, suppress the segment.
    let alpha_count = trimmed.chars().filter(|c| c.is_alphabetic()).count();
    if alpha_count > 0 {
        let non_latin = trimmed.chars().filter(|&c| is_non_latin_alpha(c)).count();
        if non_latin * 10 >= alpha_count * 3 {
            return true;
        }
    }

    let normalized = normalize_for_match(trimmed);
    if normalized.is_empty() {
        return true;
    }

    // 2. Classic web-subtitle hallucination boilerplate (always bogus in live meetings).
    if SUBTITLE_HALLUCINATIONS
        .iter()
        .any(|phrase| normalized == *phrase || normalized.contains(phrase))
    {
        return true;
    }

    // 3. Token-loop stutter ("yes yes yes yes", "the the the the").
    if is_repetitive_stutter(&normalized) {
        return true;
    }

    // 4. Short generic English fillers emitted ONLY on very low audio energy or low confidence.
    //    Real spoken technical acronyms ("MCP", "ACK", "CI/CD", "deploy") are never in this list
    //    and normal-energy speech always passes through untouched.
    let low_energy = rms.map(|r| r < 0.015).unwrap_or(false);
    let low_conf = confidence.map(|c| c < 0.65).unwrap_or(false);
    if (low_energy || low_conf)
        && LOW_ENERGY_FILLER_HALLUCINATIONS
            .iter()
            .any(|&f| normalized == f)
    {
        return true;
    }

    false
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn preserves_italian_with_english_technical_terms_and_acronyms() {
        assert!(!is_likely_hallucination(
            "L'MCP server fa ACK su staging dopo il deploy su CI/CD.",
            Some(0.05),
            Some(0.88),
        ));
        assert!(!is_likely_hallucination("MCP", Some(0.01), Some(0.50)));
        assert!(!is_likely_hallucination("ACK", Some(0.01), Some(0.50)));
        assert!(!is_likely_hallucination("deploy Kubernetes pod", Some(0.01), Some(0.50)));
    }

    #[test]
    fn drops_cyrillic_and_non_latin_drift() {
        assert!(is_likely_hallucination("И кретичева.", Some(0.04), Some(0.80)));
        assert!(is_likely_hallucination("стипендия в 1000.", Some(0.03), Some(0.75)));
    }

    #[test]
    fn drops_subtitle_boilerplate_and_stutters() {
        assert!(is_likely_hallucination("Thank you for watching!", Some(0.05), Some(0.90)));
        assert!(is_likely_hallucination("Please subscribe to the channel.", None, None));
        assert!(is_likely_hallucination("yes yes yes yes yes", Some(0.04), Some(0.70)));
    }

    #[test]
    fn gates_generic_filler_only_on_low_energy_or_confidence() {
        assert!(is_likely_hallucination("Thank you.", Some(0.005), Some(0.85)));
        assert!(is_likely_hallucination("you", Some(0.05), Some(0.40)));
        // Normal speech energy + high confidence is preserved
        assert!(!is_likely_hallucination("Thank you.", Some(0.08), Some(0.92)));
    }
}
