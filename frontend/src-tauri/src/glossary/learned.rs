//! Fork: corrections the user teaches from the transcript ("scelto" -> "shift").
//!
//! A correction keeps the words around the place where it was taught (its context). On new
//! text it is applied only when at least one of those words is in the same line, so a normal
//! "scelto" stays "scelto". `always` applies it everywhere.

use serde::{Deserialize, Serialize};

const MAX_CONTEXT: usize = 24;
const STOPWORDS: &[&str] = &[
    "allora", "anche", "ancora", "avere", "come", "con", "cosa", "così", "della", "delle", "dello", "dentro", "dopo", "era", "essere",
    "fare", "fatto", "loro", "molto", "nella", "nelle", "nello", "noi", "non", "ogni", "per", "perché", "poi", "però", "più", "proprio",
    "quando", "quella", "quelle", "quello", "questa", "queste", "questo", "quindi", "sono", "sopra", "sotto", "stato", "tipo", "tutti",
    "tutto", "una", "uno", "vero", "about", "also", "and", "because", "but", "for", "from", "have", "just", "like", "not", "that", "the",
    "then", "there", "they", "this", "what", "when", "with", "would", "your",
];

#[derive(Clone, Debug, Default, Serialize, Deserialize, PartialEq)]
#[serde(default, rename_all = "camelCase")]
pub struct Correction {
    pub wrong: String,
    pub right: String,
    /// Words seen near the correction (lowercase).
    pub context: Vec<String>,
    pub always: bool,
    /// Times the user taught it.
    pub taught: u32,
}

fn words(text: &str) -> Vec<String> {
    text.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).map(|w| w.to_lowercase()).collect()
}

/// Words of `line` that tell its topic (no short or common words, not the corrected words).
pub fn context_of(line: &str, wrong: &str, right: &str) -> Vec<String> {
    let skip: Vec<String> = words(wrong).into_iter().chain(words(right)).collect();
    let mut out: Vec<String> = Vec::new();
    for w in words(line) {
        if w.chars().count() >= 4 && !w.chars().all(|c| c.is_ascii_digit()) && !STOPWORDS.contains(&w.as_str()) && !skip.contains(&w) && !out.contains(&w) {
            out.push(w);
        }
    }
    out
}

/// Adds or reinforces a correction taught on `line`.
pub fn learn(list: &mut Vec<Correction>, wrong: &str, right: &str, line: &str) -> Option<()> {
    let (wrong, right) = (wrong.trim(), right.trim());
    if wrong.is_empty() || right.is_empty() || wrong.eq_ignore_ascii_case(right) || wrong.chars().count() > 60 || right.chars().count() > 60 {
        return None;
    }
    let context = context_of(line, wrong, right);
    match list.iter_mut().find(|c| c.wrong.eq_ignore_ascii_case(wrong) && c.right == right) {
        Some(existing) => {
            existing.taught += 1;
            for w in context {
                if !existing.context.contains(&w) {
                    existing.context.push(w);
                }
            }
            let extra = existing.context.len().saturating_sub(MAX_CONTEXT);
            existing.context.drain(..extra); // keep the newest
        }
        None => list.push(Correction { wrong: wrong.into(), right: right.into(), context: context.into_iter().take(MAX_CONTEXT).collect(), always: false, taught: 1 }),
    }
    Some(())
}

/// Byte ranges of whole-word, case-insensitive matches of `needle` in `text`.
pub fn find_whole(text: &str, needle: &str) -> Vec<(usize, usize)> {
    let lower = text.to_lowercase();
    let needle = needle.to_lowercase();
    if needle.is_empty() || lower.len() != text.len() {
        return Vec::new(); // lowercase changed the byte length: stay safe
    }
    let mut out = Vec::new();
    let mut from = 0;
    while let Some(pos) = lower[from..].find(&needle) {
        let start = from + pos;
        let end = start + needle.len();
        let before = lower[..start].chars().next_back().map_or(true, |c| !c.is_alphanumeric());
        let after = lower[end..].chars().next().map_or(true, |c| !c.is_alphanumeric());
        if before && after {
            out.push((start, end));
        }
        from = end;
    }
    out
}

/// Applies the corrections whose context fits `text`.
pub fn apply(text: &str, list: &[Correction]) -> String {
    let mut text = text.to_string();
    for c in list {
        let hits = find_whole(&text, &c.wrong);
        if hits.is_empty() {
            continue;
        }
        if !c.always {
            let line = words(&text);
            if !c.context.iter().any(|w| line.contains(w)) {
                continue;
            }
        }
        for (start, end) in hits.into_iter().rev() {
            text.replace_range(start..end, &c.right);
        }
    }
    text
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn applies_only_in_the_taught_context() {
        let mut list = Vec::new();
        learn(&mut list, "scelto", "shift", "facciamo uno scelto left sulla pipeline di test").unwrap();
        assert_eq!(apply("serve uno scelto left anche qui", &list), "serve uno shift left anche qui");
        assert_eq!(apply("ho scelto il ristorante", &list), "ho scelto il ristorante");
        assert_eq!(apply("la pipeline usa lo Scelto", &list), "la pipeline usa lo shift");
    }

    #[test]
    fn always_applies_everywhere_and_only_whole_words() {
        let list = vec![Correction { wrong: "grafana".into(), right: "Grafana".into(), always: true, ..Default::default() }];
        assert_eq!(apply("apri grafana ora", &list), "apri Grafana ora");
        assert_eq!(apply("grafanas", &list), "grafanas");
    }

    #[test]
    fn learning_twice_merges_the_context() {
        let mut list = Vec::new();
        learn(&mut list, "scelto", "shift", "turno della notte").unwrap();
        learn(&mut list, "Scelto", "shift", "orario della mattina").unwrap();
        assert_eq!(list.len(), 1);
        assert_eq!(list[0].taught, 2);
        assert!(list[0].context.contains(&"turno".to_string()) && list[0].context.contains(&"orario".to_string()));
        assert!(!list[0].context.contains(&"della".to_string()));
        assert!(learn(&mut list, "x", "x", "a").is_none());
    }
}
