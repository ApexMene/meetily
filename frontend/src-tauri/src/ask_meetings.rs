//! Fork: Ask Your Meetings — local cross-meeting Q&A using the user's configured AI provider
//! (Claude Code, Claude API, Ollama, OpenAI, Groq, OpenRouter, BuiltInAI, CustomOpenAI).
//! Searches local SQLite transcripts and grounds the answer with clickable timestamped citations.

use crate::database::repositories::setting::SettingsRepository;
use crate::state::AppState;
use crate::summary::llm_client::{generate_summary, LLMProvider};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager, Runtime, State};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AskCitation {
    pub meeting_id: String,
    pub meeting_title: String,
    pub timestamp_secs: f64,
    pub timestamp_label: String,
    pub speaker: Option<String>,
    pub snippet: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct AskMeetingsResponse {
    pub answer: String,
    pub citations: Vec<AskCitation>,
    pub provider: String,
    pub model: String,
}

const STOP_WORDS: &[&str] = &[
    "the", "and", "for", "with", "that", "this", "from", "have", "what", "when", "where", "who",
    "about", "into", "your", "our", "are", "was", "were", "did", "does", "can", "could", "would",
    "cosa", "come", "quando", "dove", "chi", "con", "per", "che", "una", "uno", "del", "della",
    "delle", "degli", "dei", "sul", "sulla", "sulle", "nel", "nella", "nelle", "avevamo", "abbiamo",
    "fatto", "detto", "parlato", "deciso", "su", "in", "di", "da", "al", "alla", "alle", "gli",
];

pub fn extract_keywords(question: &str) -> Vec<String> {
    let mut words: Vec<String> = question
        .split(|c: char| !c.is_alphanumeric() && c != '_' && c != '-')
        .map(|w| w.trim().to_lowercase())
        .filter(|w| w.chars().count() >= 3 && !STOP_WORDS.contains(&w.as_str()))
        .collect();
    words.sort();
    words.dedup();
    words.truncate(6);
    words
}

pub fn format_mm_ss(secs: f64) -> String {
    let total = secs.max(0.0).floor() as u64;
    let mins = total / 60;
    let rem = total % 60;
    format!("{:02}:{:02}", mins, rem)
}

#[tauri::command]
pub async fn api_ask_meetings<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    question: String,
) -> Result<AskMeetingsResponse, String> {
    let trimmed = question.trim();
    if trimmed.is_empty() {
        return Err("Please enter a question.".to_string());
    }

    let pool = state.db_manager.pool();
    let keywords = extract_keywords(trimmed);

    // Fetch recent meetings & segments (bounded for speed) and score locally in Rust
    let rows: Vec<(String, String, String, Option<f64>, Option<String>)> = sqlx::query_as(
        "SELECT m.id, m.title, t.transcript, t.audio_start_time, t.speaker \
         FROM transcripts t \
         JOIN meetings m ON m.id = t.meeting_id \
         WHERE length(trim(t.transcript)) > 0 \
         ORDER BY m.created_at DESC, COALESCE(t.audio_start_time, 0) ASC \
         LIMIT 4000",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Failed to read local transcripts: {}", e))?;

    if rows.is_empty() {
        return Err("No recorded meetings found in your local database yet.".to_string());
    }

    let mut scored: Vec<(usize, usize, &(String, String, String, Option<f64>, Option<String>))> = rows
        .iter()
        .enumerate()
        .filter_map(|(idx, row)| {
            if keywords.is_empty() {
                return Some((1, idx, row));
            }
            let hay_text = row.2.to_lowercase();
            let hay_title = row.1.to_lowercase();
            let mut hits = 0usize;
            for kw in &keywords {
                if hay_text.contains(kw) {
                    hits += 2;
                }
                if hay_title.contains(kw) {
                    hits += 1;
                }
            }
            if hits > 0 {
                Some((hits, idx, row))
            } else {
                None
            }
        })
        .collect();

    // Sort by highest keyword match score, then most recent
    scored.sort_by(|a, b| b.0.cmp(&a.0).then_with(|| a.1.cmp(&b.1)));

    let selected: Vec<&(String, String, String, Option<f64>, Option<String>)> = if scored.is_empty() {
        rows.iter().take(20).collect()
    } else {
        scored.into_iter().take(24).map(|(_, _, r)| r).collect()
    };

    let mut citations = Vec::new();
    let mut context_lines = Vec::new();
    for (i, (meeting_id, title, text, start_time, speaker)) in selected.iter().enumerate() {
        let secs = start_time.unwrap_or(0.0);
        let ts_label = format_mm_ss(secs);
        let spk_prefix = match speaker.as_deref() {
            Some("mic") => "You: ",
            Some("system") => "Others: ",
            Some("both") => "You and others: ",
            Some(other) if !other.is_empty() => other,
            _ => "",
        };
        context_lines.push(format!(
            "[{}] Meeting: \"{}\" | Time: [{}] | {}{}",
            i + 1,
            title,
            ts_label,
            spk_prefix,
            text.trim()
        ));
        if citations.len() < 8 {
            let snippet: String = text.trim().chars().take(160).collect();
            citations.push(AskCitation {
                meeting_id: meeting_id.clone(),
                meeting_title: title.clone(),
                timestamp_secs: secs,
                timestamp_label: ts_label,
                speaker: speaker.clone(),
                snippet,
            });
        }
    }

    // Load the user's configured summary/AI provider & model
    let setting = SettingsRepository::get_model_config(pool)
        .await
        .map_err(|e| format!("Failed to read model settings: {}", e))?
        .ok_or_else(|| "No AI model configured. Set one in Settings -> Summary.".to_string())?;

    let provider_str = setting.provider.clone();
    let model_name = setting.model.clone();
    let provider = LLMProvider::from_str(&provider_str)?;

    let api_key = SettingsRepository::get_api_key(pool, &provider_str)
        .await
        .ok()
        .flatten()
        .unwrap_or_default();

    let custom_openai = if provider == LLMProvider::CustomOpenAI {
        SettingsRepository::get_custom_openai_config(pool)
            .await
            .ok()
            .flatten()
    } else {
        None
    };

    let system_prompt = "You are Meetily's local meeting assistant. Answer the user's question concisely and accurately using ONLY the provided local meeting transcript excerpts. Respond in the same language as the user's question. When referencing facts or decisions, mention the meeting title and [MM:SS] timestamp. If the excerpts do not contain the answer, say so clearly.";

    let user_prompt = format!(
        "Question:\n{}\n\nRelevant local meeting excerpts:\n{}\n\nAnswer concisely with meeting names and [MM:SS] references:",
        trimmed,
        context_lines.join("\n")
    );

    let client = Client::new();
    let app_data_dir = app.path().app_data_dir().ok();
    let effective_model = custom_openai
        .as_ref()
        .map(|c| c.model.as_str())
        .unwrap_or(model_name.as_str());

    let completion = generate_summary(
        &client,
        &provider,
        effective_model,
        &api_key,
        system_prompt,
        &user_prompt,
        setting.ollama_endpoint.as_deref(),
        custom_openai.as_ref().map(|c| c.endpoint.as_str()),
        custom_openai.as_ref().and_then(|c| c.max_tokens.map(|v| v as u32)),
        custom_openai.as_ref().and_then(|c| c.temperature),
        custom_openai.as_ref().and_then(|c| c.top_p),
        app_data_dir.as_ref(),
        None,
    )
    .await?;

    Ok(AskMeetingsResponse {
        answer: completion.content.trim().to_string(),
        citations,
        provider: provider_str,
        model: effective_model.to_string(),
    })
}

/// Fork: Ask AI directly against the current transcript (live recording OR post-call)
/// without requiring the meeting to be persisted yet. Also powers 1-click "Catch-up last N min".
#[tauri::command]
pub async fn api_ask_transcript<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    question: String,
    transcript_context: String,
) -> Result<AskMeetingsResponse, String> {
    let trimmed = question.trim();
    if trimmed.is_empty() {
        return Err("Please enter a question.".to_string());
    }
    let ctx = transcript_context.trim();
    if ctx.is_empty() {
        return Err("No transcript lines available yet.".to_string());
    }

    let pool = state.db_manager.pool();
    let setting = SettingsRepository::get_model_config(pool)
        .await
        .map_err(|e| format!("Failed to read model settings: {}", e))?
        .ok_or_else(|| "No AI model configured. Set one in Settings -> Summary.".to_string())?;

    let provider_str = setting.provider.clone();
    let model_name = setting.model.clone();
    let provider = LLMProvider::from_str(&provider_str)?;
    let api_key = SettingsRepository::get_api_key(pool, &provider_str)
        .await
        .ok()
        .flatten()
        .unwrap_or_default();
    let custom_openai = if provider == LLMProvider::CustomOpenAI {
        SettingsRepository::get_custom_openai_config(pool).await.ok().flatten()
    } else {
        None
    };

    let system_prompt = "You are Meetily's live meeting assistant. Answer concisely and accurately using ONLY the provided transcript lines. Reply in the same language as the question and cite [MM:SS] timestamps when relevant.";
    let bounded_ctx: String = ctx.chars().take(24_000).collect();
    let user_prompt = format!("Question:\n{}\n\nTranscript:\n{}\n\nConcise answer:", trimmed, bounded_ctx);

    let client = Client::new();
    let app_data_dir = app.path().app_data_dir().ok();
    let effective_model = custom_openai.as_ref().map(|c| c.model.as_str()).unwrap_or(model_name.as_str());

    let completion = generate_summary(
        &client,
        &provider,
        effective_model,
        &api_key,
        system_prompt,
        &user_prompt,
        setting.ollama_endpoint.as_deref(),
        custom_openai.as_ref().map(|c| c.endpoint.as_str()),
        custom_openai.as_ref().and_then(|c| c.max_tokens.map(|v| v as u32)),
        custom_openai.as_ref().and_then(|c| c.temperature),
        custom_openai.as_ref().and_then(|c| c.top_p),
        app_data_dir.as_ref(),
        None,
    )
    .await?;

    Ok(AskMeetingsResponse {
        answer: completion.content.trim().to_string(),
        citations: Vec::new(),
        provider: provider_str,
        model: effective_model.to_string(),
    })
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ActionItem {
    pub id: String,
    pub meeting_id: String,
    pub meeting_title: String,
    pub meeting_date: String,
    pub text: String,
    pub completed: bool,
    pub owner: Option<String>,
}

/// Extracts checkbox tasks (`- [ ]` / `- [x]`) and bullets under Action Items / Tasks / Next Steps sections.
pub fn extract_action_items_from_markdown(
    meeting_id: &str,
    meeting_title: &str,
    meeting_date: &str,
    markdown: &str,
) -> Vec<ActionItem> {
    let mut items = Vec::new();
    let mut in_action_section = false;

    for (idx, raw_line) in markdown.lines().enumerate() {
        let line = raw_line.trim();
        if line.starts_with('#') {
            let heading = line.trim_start_matches('#').trim().to_lowercase();
            in_action_section = heading.contains("action")
                || heading.contains("task")
                || heading.contains("next step")
                || heading.contains("to-do")
                || heading.contains("todo")
                || heading.contains("azioni")
                || heading.contains("prossimi passi");
            continue;
        }

        let parsed: Option<(bool, &str)> = if let Some(rest) = line.strip_prefix("- [ ] ").or_else(|| line.strip_prefix("* [ ] ")) {
            Some((false, rest.trim()))
        } else if let Some(rest) = line
            .strip_prefix("- [x] ")
            .or_else(|| line.strip_prefix("- [X] "))
            .or_else(|| line.strip_prefix("* [x] "))
            .or_else(|| line.strip_prefix("* [X] "))
        {
            Some((true, rest.trim()))
        } else if in_action_section {
            line.strip_prefix("- ")
                .or_else(|| line.strip_prefix("* "))
                .map(|rest| (false, rest.trim()))
        } else {
            None
        };

        if let Some((completed, text)) = parsed {
            if text.len() < 4 {
                continue;
            }
            // Optional lightweight owner detection: "@Name" or "(Owner: Name)"
            let owner = text
                .split_whitespace()
                .find(|tok| tok.starts_with('@') && tok.len() > 2)
                .map(|tok| tok.trim_end_matches(|c: char| !c.is_alphanumeric() && c != '_' && c != '-').to_string());

            items.push(ActionItem {
                id: format!("{}:{}", meeting_id, idx),
                meeting_id: meeting_id.to_string(),
                meeting_title: meeting_title.to_string(),
                meeting_date: meeting_date.to_string(),
                text: text.to_string(),
                completed,
                owner,
            });
        }
    }

    items
}

#[tauri::command]
pub async fn api_list_action_items(
    state: State<'_, AppState>,
) -> Result<Vec<ActionItem>, String> {
    let pool = state.db_manager.pool();
    let rows: Vec<(String, String, String, Option<String>)> = sqlx::query_as(
        "SELECT m.id, m.title, m.created_at, sp.result \
         FROM meetings m \
         JOIN summary_processes sp ON sp.meeting_id = m.id \
         WHERE sp.status = 'completed' AND sp.result IS NOT NULL \
         ORDER BY m.created_at DESC \
         LIMIT 100",
    )
    .fetch_all(pool)
    .await
    .map_err(|e| format!("Failed to load summaries for action items: {}", e))?;

    let mut all_items = Vec::new();
    for (meeting_id, title, created_at, result_opt) in rows {
        let Some(raw) = result_opt else { continue };
        let markdown = if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
            if let Some(md) = val.get("markdown").and_then(|v| v.as_str()) {
                md.to_string()
            } else {
                // Legacy JSON sections fallback
                let mut buf = String::new();
                if let Some(obj) = val.as_object() {
                    for (k, v) in obj {
                        if matches!(k.as_str(), "markdown" | "summary_json" | "_section_order" | "MeetingName") {
                            continue;
                        }
                        if let Some(section_title) = v.get("title").and_then(|t| t.as_str()) {
                            buf.push_str(&format!("## {}\n", section_title));
                        }
                        if let Some(blocks) = v.get("blocks").and_then(|b| b.as_array()) {
                            for block in blocks {
                                if let Some(content) = block.get("content").and_then(|c| c.as_str()) {
                                    buf.push_str(&format!("- {}\n", content));
                                }
                            }
                        }
                    }
                }
                buf
            }
        } else {
            raw
        };

        all_items.extend(extract_action_items_from_markdown(
            &meeting_id,
            &title,
            &created_at,
            &markdown,
        ));
    }

    Ok(all_items)
}

#[tauri::command]
pub async fn api_sync_meeting_to_notion<R: Runtime>(
    app: AppHandle<R>,
    state: State<'_, AppState>,
    meeting_id: String,
) -> Result<crate::notion_agent::Outcome, String> {
    let pool = state.db_manager.pool();
    crate::notion_agent::write_recap(&app, pool, &meeting_id).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn extracts_meaningful_keywords() {
        let kws = extract_keywords("Cosa avevamo deciso su vitale2 con Alessandro?");
        assert!(kws.contains(&"vitale2".to_string()));
        assert!(kws.contains(&"alessandro".to_string()));
        assert!(!kws.contains(&"cosa".to_string()));
    }

    #[test]
    fn formats_timestamps() {
        assert_eq!(format_mm_ss(0.0), "00:00");
        assert_eq!(format_mm_ss(125.7), "02:05");
    }
}
