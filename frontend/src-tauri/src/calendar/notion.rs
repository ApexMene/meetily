//! Fork: meeting cards of a Notion database as calendar events (Notion REST API).
//!
//! Reads the pages of a data source whose select property (default `Type`) equals a value
//! (default `MEETING`) and whose date property (default `Notion Calendar`) falls in the window.
//! The token is an internal integration secret in `NOTION_TOKEN` of `notion-agent/.env`; the
//! database must be shared with that integration (Notion › ... › Connections).

use super::{Config, Event};
use chrono::{DateTime, NaiveDate, Utc};
use serde_json::{json, Value};
use std::time::Duration;

const API: &str = "https://api.notion.com/v1";
const VERSION: &str = "2025-09-03";

/// `collection://175a...`, a bare id or a notion.so URL -> the 32-hex id with dashes.
pub fn normalize_id(value: &str) -> Option<String> {
    let hex: String = value
        .trim()
        .trim_start_matches("collection://")
        .rsplit('/')
        .next()
        .unwrap_or("")
        .split('?')
        .next()
        .unwrap_or("")
        .chars()
        .filter(|c| c.is_ascii_hexdigit())
        .collect();
    let hex = if hex.len() > 32 { hex[hex.len() - 32..].to_string() } else { hex };
    (hex.len() == 32).then(|| format!("{}-{}-{}-{}-{}", &hex[0..8], &hex[8..12], &hex[12..16], &hex[16..20], &hex[20..32]))
}

pub async fn fetch(config: &Config, token: &str, data_source: &str, from: DateTime<Utc>, to: DateTime<Utc>) -> Result<Vec<Event>, String> {
    let mut id = normalize_id(data_source).ok_or("the Notion database id is not valid")?;
    let client = reqwest::Client::builder().timeout(Duration::from_secs(30)).build().map_err(|e| e.to_string())?;
    let mut resolved = false;
    let mut events = Vec::new();
    let mut cursor: Option<String> = None;
    for _ in 0..11 {
        let mut body = json!({
            "page_size": 100,
            "filter": {"and": [
                {"property": config.notion_type_property, "select": {"equals": config.notion_type_value}},
                {"property": config.notion_date_property, "date": {"on_or_after": from.to_rfc3339()}},
                {"property": config.notion_date_property, "date": {"on_or_before": to.to_rfc3339()}},
            ]},
        });
        if let Some(next) = &cursor {
            body["start_cursor"] = json!(next);
        }
        let response = client
            .post(format!("{}/data_sources/{}/query", API, id))
            .bearer_auth(token)
            .header("Notion-Version", VERSION)
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("Notion is not reachable: {}", e))?;
        let status = response.status();
        let value: Value = response.json().await.map_err(|e| e.to_string())?;
        // A database id (not a data source id): use the database's first data source.
        if status.as_u16() == 404 && !resolved && cursor.is_none() {
            resolved = true;
            if let Some(source) = first_data_source(&client, token, &id).await {
                id = source;
                continue;
            }
        }
        if !status.is_success() {
            let message = value["message"].as_str().unwrap_or("unknown error");
            return Err(format!("Notion answered {}: {}", status.as_u16(), message));
        }
        for page in value["results"].as_array().into_iter().flatten() {
            if let Some(event) = page_to_event(config, page) {
                events.push(event);
            }
        }
        match value["next_cursor"].as_str() {
            Some(next) if value["has_more"].as_bool() == Some(true) => cursor = Some(next.to_string()),
            _ => break,
        }
    }
    Ok(events)
}

async fn first_data_source(client: &reqwest::Client, token: &str, database: &str) -> Option<String> {
    let value: Value = client
        .get(format!("{}/databases/{}", API, database))
        .bearer_auth(token)
        .header("Notion-Version", VERSION)
        .send()
        .await
        .ok()?
        .json()
        .await
        .ok()?;
    value["data_sources"].as_array()?.first()?["id"].as_str().map(str::to_string)
}

fn plain_text(items: &Value) -> String {
    items.as_array().into_iter().flatten().filter_map(|item| item["plain_text"].as_str()).collect::<String>()
}

fn parse_date(value: &str) -> Option<DateTime<Utc>> {
    DateTime::parse_from_rfc3339(value)
        .map(|time| time.with_timezone(&Utc))
        .ok()
        .or_else(|| NaiveDate::parse_from_str(value, "%Y-%m-%d").ok().map(|_| DateTime::<Utc>::MIN_UTC))
}

pub(super) fn page_to_event(config: &Config, page: &Value) -> Option<Event> {
    let properties = &page["properties"];
    let date = &properties[&config.notion_date_property]["date"];
    let start_text = date["start"].as_str()?;
    // Date-only cards have no time to match a recording against.
    if !start_text.contains('T') {
        return None;
    }
    let start = parse_date(start_text)?;
    let end = date["end"].as_str().and_then(parse_date).filter(|end| *end > start).unwrap_or(start + chrono::Duration::hours(1));
    let title = properties
        .as_object()?
        .values()
        .find(|property| property["type"] == "title")
        .map(|property| plain_text(&property["title"]))
        .unwrap_or_default();
    let title = title.trim().trim_start_matches("[MEETING]").trim().to_string();
    let page_id = page["id"].as_str().unwrap_or_default().to_string();
    Some(Event {
        id: format!("notion:{}", page_id),
        title,
        start,
        end,
        description: String::new(),
        location: String::new(),
        organizer: String::new(),
        attendees: Vec::new(),
        source: "notion".into(),
        url: page["url"].as_str().map(str::to_string),
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ids_are_normalized() {
        let want = Some("175a03c2-d804-811a-8f59-000b2911b9c5".to_string());
        assert_eq!(normalize_id("collection://175a03c2-d804-811a-8f59-000b2911b9c5"), want);
        assert_eq!(normalize_id("175a03c2d804811a8f59000b2911b9c5"), want);
        assert_eq!(normalize_id("https://www.notion.so/ws/Tasks-175a03c2d804811a8f59000b2911b9c5?v=1"), want);
        assert_eq!(normalize_id("nope"), None);
    }

    #[test]
    fn page_becomes_event() {
        let config = Config::default();
        let page = json!({
            "id": "p1", "url": "https://www.notion.so/p1",
            "properties": {
                "Name": {"type": "title", "title": [{"plain_text": "[MEETING] ML Avanzamento attività"}]},
                "Notion Calendar": {"type": "date", "date": {"start": "2026-12-07T15:00:00.000+01:00", "end": "2026-12-07T16:00:00.000+01:00"}}
            }
        });
        let event = page_to_event(&config, &page).unwrap();
        assert_eq!(event.title, "ML Avanzamento attività");
        assert_eq!(event.start.to_rfc3339(), "2026-12-07T14:00:00+00:00");
        assert_eq!(event.url.as_deref(), Some("https://www.notion.so/p1"));
        let all_day = json!({"id": "p2", "properties": {"Notion Calendar": {"date": {"start": "2026-12-07"}}}});
        assert!(page_to_event(&config, &all_day).is_none());
    }
}
