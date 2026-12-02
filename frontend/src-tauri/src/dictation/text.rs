//! Fork: dictated text clean-up (pure functions, tested) and where to cut long audio.

use serde::{Deserialize, Serialize};

/// "firma" -> "Gianluca, ..." : a phrase said while dictating becomes a saved text.
#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Snippet {
    pub trigger: String,
    pub text: String,
}

const FILLERS: &[&str] = &["ehm", "ehmm", "uhm", "uh", "um", "umm", "mmm", "hmm", "mh"];
const NEW_LINE: &[&str] = &["a capo", "nuova riga", "new line"];
const NEW_PARAGRAPH: &[&str] = &["nuovo paragrafo", "new paragraph"];

fn replace_phrase(text: &str, phrase: &str, with: &str) -> String {
    let mut out = text.to_string();
    for (start, end) in crate::glossary::learned::find_whole(text, phrase).into_iter().rev() {
        out.replace_range(start..end, with);
    }
    out
}

/// Snippets, "a capo" commands, fillers (when asked), tidy spaces and new lines.
pub fn clean(text: &str, snippets: &[Snippet], remove_fillers: bool) -> String {
    let mut text = text.trim().to_string();
    for s in snippets {
        if !s.trigger.trim().is_empty() && !s.text.is_empty() {
            text = replace_phrase(&text, s.trigger.trim(), &s.text);
        }
    }
    for p in NEW_PARAGRAPH {
        text = replace_phrase(&text, p, "\n\n");
    }
    for p in NEW_LINE {
        text = replace_phrase(&text, p, "\n");
    }
    if remove_fillers {
        for f in FILLERS {
            text = replace_phrase(&text, f, "\u{0}");
        }
    }
    tidy(&text)
}

/// Removes filler marks with their comma, spaces around new lines; capitalises after a new line.
fn tidy(text: &str) -> String {
    let mut out = String::with_capacity(text.len());
    let mut chars = text.chars().peekable();
    let mut capitalise = false;
    while let Some(c) = chars.next() {
        match c {
            '\u{0}' => {
                while matches!(chars.peek(), Some(',') | Some(' ')) {
                    chars.next();
                }
            }
            '\n' => {
                while out.ends_with(' ') {
                    out.pop();
                }
                out.push('\n');
                while matches!(chars.peek(), Some(' ') | Some(',') | Some('.') | Some(';') | Some(':')) {
                    chars.next();
                }
                capitalise = true;
            }
            ' ' if out.ends_with(' ') || out.ends_with('\n') || out.is_empty() => {}
            _ => {
                if capitalise && c.is_alphabetic() {
                    out.extend(c.to_uppercase());
                    capitalise = false;
                } else {
                    out.push(c);
                    capitalise &= !c.is_alphanumeric();
                }
            }
        }
    }
    let out = out.replace(" ,", ",").replace(" .", ".");
    out.trim().to_string()
}

/// Pieces of at most `max` seconds, cut at the quietest moment after `min` seconds.
pub fn pieces(samples: &[f32], rate: usize, min: f64, max: f64) -> Vec<(usize, usize)> {
    let (min, max) = ((min * rate as f64) as usize, (max * rate as f64) as usize);
    let window = rate * 2 / 5; // 0.4 s
    let mut out = Vec::new();
    let mut start = 0;
    while samples.len() - start > max {
        let mut best = (f32::MAX, start + max);
        let mut at = start + min;
        while at + window <= start + max {
            let energy: f32 = samples[at..at + window].iter().map(|s| s * s).sum();
            if energy < best.0 {
                best = (energy, at + window / 2);
            }
            at += window / 4;
        }
        out.push((start, best.1));
        start = best.1;
    }
    if start < samples.len() {
        out.push((start, samples.len()));
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn new_lines_fillers_and_snippets() {
        let snippets = vec![Snippet { trigger: "mia firma".into(), text: "Grazie, GM".into() }];
        assert_eq!(clean("Ciao Marco, a capo. ehm, ti scrivo per il test. mia firma", &snippets, true), "Ciao Marco,\nTi scrivo per il test. Grazie, GM");
        assert_eq!(clean("uno nuovo paragrafo due", &[], false), "uno\n\nDue");
        assert_eq!(clean("ehm sì", &[], false), "ehm sì");
        assert_eq!(clean("  capolavoro  ", &[], true), "capolavoro");
    }

    #[test]
    fn cuts_long_audio_at_a_quiet_point() {
        let rate = 100;
        let mut audio = vec![0.5f32; rate * 40];
        for s in &mut audio[rate * 20..rate * 21] {
            *s = 0.0;
        }
        let p = pieces(&audio, rate, 12.0, 24.0);
        assert_eq!(p.len(), 2);
        assert!(p[0].1 >= rate * 20 && p[0].1 <= rate * 21);
        assert_eq!(p[1].1, audio.len());
        assert_eq!(pieces(&audio[..rate * 10], rate, 12.0, 24.0), vec![(0, rate * 10)]);
    }
}
