//! Fork: calendar awareness (off by default; Settings › General › Calendar).
//!
//! Meetily reads the user's meetings from one or more iCalendar feeds (a secret `.ics` address of
//! Google/Outlook, or a file) and/or from the meeting cards of a Notion database (e.g. the Tasks
//! pages with Type = MEETING). Then:
//! - a recording started without a name takes the title of the meeting happening now;
//! - the after-meeting agent gets the matched event (title, attendees, agenda, Notion card URL)
//!   and fills that exact card instead of guessing it from the time;
//! - the Overview shows the next meetings.
//!
//! Events are kept in memory and in `<app data>/calendar/events.json` (last good copy, used
//! offline), refreshed every 10 minutes while the feature is on. Settings:
//! `<app data>/calendar/settings.json`. The Notion token is `NOTION_TOKEN` in `notion-agent/.env`.

mod ics;
pub mod notion;

use crate::fork_store::{write_json, Store};
use chrono::{DateTime, Duration, Utc};
use serde::{Deserialize, Serialize};
use std::sync::RwLock;
use std::time::Duration as StdDuration;
use tauri::{AppHandle, Manager, Runtime};

const REFRESH_EVERY: StdDuration = StdDuration::from_secs(10 * 60);
/// Window of events kept: from yesterday to two weeks ahead.
const PAST_DAYS: i64 = 1;
const FUTURE_DAYS: i64 = 14;

#[derive(Clone, Debug, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct Event {
    pub id: String,
    pub title: String,
    pub start: DateTime<Utc>,
    pub end: DateTime<Utc>,
    #[serde(default)]
    pub description: String,
    #[serde(default)]
    pub location: String,
    #[serde(default)]
    pub organizer: String,
    #[serde(default)]
    pub attendees: Vec<String>,
    /// "ics" or "notion".
    pub source: String,
    /// The Notion card, for events read from Notion.
    #[serde(default)]
    pub url: Option<String>,
}

#[derive(Clone, Debug, Serialize, Deserialize)]
#[serde(default, rename_all = "camelCase")]
pub struct Config {
    pub enabled: bool,
    /// iCalendar feeds: https/webcal addresses or paths of `.ics` files.
    pub ics: Vec<String>,
    /// Read the meeting cards of a Notion database.
    pub notion: bool,
    /// Data source (`collection://...`), database id or URL. Empty = `NOTION_TASKS_DB` of the
    /// Notion agent's `.env`.
    pub notion_database: String,
    pub notion_type_property: String,
    pub notion_type_value: String,
    pub notion_date_property: String,
    /// Name recordings started without a name after the meeting happening now.
    pub name_recordings: bool,
    /// How far (minutes) a recording may start before or end after an event and still match it.
    pub match_minutes: i64,
}

impl Default for Config {
    fn default() -> Self {
        Self {
            enabled: false,
            ics: Vec::new(),
            notion: false,
            notion_database: String::new(),
            notion_type_property: "Type".into(),
            notion_type_value: "MEETING".into(),
            notion_date_property: "Notion Calendar".into(),
            name_recordings: true,
            match_minutes: 15,
        }
    }
}

static CONFIG: Store<Config> = Store::new("calendar/settings.json");
static EVENTS: RwLock<Vec<Event>> = RwLock::new(Vec::new());
static STATUS: RwLock<Status> = RwLock::new(Status { refreshed: None, errors: Vec::new() });

#[derive(Clone, Debug, Default, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Status {
    pub refreshed: Option<DateTime<Utc>>,
    pub errors: Vec<String>,
}

pub fn settings<R: Runtime>(app: &AppHandle<R>) -> Config {
    CONFIG.get(app)
}

fn cache_path<R: Runtime>(app: &AppHandle<R>) -> Option<std::path::PathBuf> {
    app.path().app_data_dir().ok().map(|dir| dir.join("calendar").join("events.json"))
}

/// Loads the last good copy and refreshes every 10 minutes while the feature is on.
pub fn start<R: Runtime>(app: AppHandle<R>) {
    if let Some(path) = cache_path(&app) {
        if let Ok(bytes) = std::fs::read(&path) {
            if let Ok(events) = serde_json::from_slice::<Vec<Event>>(&bytes) {
                *EVENTS.write().unwrap() = events;
            }
        }
    }
    tauri::async_runtime::spawn(async move {
        loop {
            if settings(&app).enabled {
                refresh(&app).await;
            }
            tokio::time::sleep(REFRESH_EVERY).await;
        }
    });
}

/// Reads every source. A failing source keeps its events from the last good copy.
pub async fn refresh<R: Runtime>(app: &AppHandle<R>) -> Status {
    let config = settings(app);
    let now = Utc::now();
    let (from, to) = (now - Duration::days(PAST_DAYS), now + Duration::days(FUTURE_DAYS));
    let previous = EVENTS.read().map(|events| events.clone()).unwrap_or_default();
    let mut events = Vec::new();
    let mut errors = Vec::new();

    for (index, source) in config.ics.iter().map(|s| s.trim()).filter(|s| !s.is_empty()).enumerate() {
        match read_ics(source).await {
            Ok(text) => events.extend(ics::parse(&text, from, to)),
            Err(error) => {
                errors.push(format!("Calendar feed {}: {}", index + 1, error));
                events.extend(previous.iter().filter(|e| e.source == "ics").cloned());
            }
        }
    }
    if config.notion {
        let env = crate::notion_agent::env_values(app);
        let token = env.get("NOTION_TOKEN").map(|t| t.trim().to_string()).unwrap_or_default();
        let database = Some(config.notion_database.trim().to_string())
            .filter(|d| !d.is_empty())
            .or_else(|| env.get("NOTION_TASKS_DB").map(|d| d.trim().to_string()))
            .unwrap_or_default();
        let result = if token.is_empty() {
            Err("NOTION_TOKEN is missing in notion-agent/.env".to_string())
        } else if database.is_empty() {
            Err("no Notion database set".to_string())
        } else {
            notion::fetch(&config, &token, &database, from, to).await
        };
        match result {
            Ok(found) => events.extend(found),
            Err(error) => {
                errors.push(format!("Notion: {}", error));
                events.extend(previous.iter().filter(|e| e.source == "notion").cloned());
            }
        }
    }
    let events = merge(events);
    if let Some(path) = cache_path(app) {
        if let Err(error) = write_json(&path, &events) {
            log::warn!("calendar: cannot save the events: {}", error);
        }
    }
    for error in &errors {
        log::warn!("calendar: {}", error);
    }
    *EVENTS.write().unwrap() = events;
    let status = Status { refreshed: Some(now), errors };
    *STATUS.write().unwrap() = status.clone();
    status
}

/// Sorted by start. The same meeting in a feed and in Notion (same start, similar title) is kept
/// once, with the Notion card URL and the feed's attendees and agenda.
fn merge(mut events: Vec<Event>) -> Vec<Event> {
    events.sort_by(|a, b| a.start.cmp(&b.start).then(a.source.cmp(&b.source)));
    let mut out: Vec<Event> = Vec::new();
    for event in events {
        let same = out.iter_mut().find(|kept| {
            kept.source != event.source
                && (kept.start - event.start).num_minutes().abs() <= 5
                && (similar(&kept.title, &event.title) || kept.title.is_empty() || event.title.is_empty())
        });
        match same {
            Some(kept) => {
                if kept.url.is_none() {
                    kept.url = event.url.clone();
                }
                if kept.attendees.is_empty() {
                    kept.attendees = event.attendees.clone();
                }
                if kept.description.is_empty() {
                    kept.description = event.description.clone();
                }
                if kept.location.is_empty() {
                    kept.location = event.location.clone();
                }
            }
            None => {
                if !out.iter().any(|kept| kept.id == event.id) {
                    out.push(event);
                }
            }
        }
    }
    out
}

fn words(text: &str) -> Vec<String> {
    text.to_lowercase()
        .split(|c: char| !c.is_alphanumeric())
        .filter(|word| word.len() > 2)
        .map(str::to_string)
        .collect()
}

/// At least half of the words of the shorter title appear in the other.
fn similar(a: &str, b: &str) -> bool {
    let (a, b) = (words(a), words(b));
    let (short, long) = if a.len() <= b.len() { (&a, &b) } else { (&b, &a) };
    !short.is_empty() && short.iter().filter(|word| long.contains(word)).count() * 2 >= short.len()
}

async fn read_ics(source: &str) -> Result<String, String> {
    let lower = source.to_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("webcal://") {
        let url = if lower.starts_with("webcal://") { format!("https://{}", &source[9..]) } else { source.to_string() };
        let response = reqwest::Client::builder()
            .timeout(StdDuration::from_secs(30))
            .build()
            .map_err(|e| e.to_string())?
            .get(url)
            .send()
            .await
            .map_err(|_| "not reachable".to_string())?;
        if !response.status().is_success() {
            return Err(format!("the server answered {}", response.status().as_u16()));
        }
        let text = response.text().await.map_err(|e| e.to_string())?;
        if !text.contains("BEGIN:VCALENDAR") {
            return Err("the address does not return an iCalendar file".into());
        }
        Ok(text)
    } else {
        tokio::fs::read_to_string(source).await.map_err(|e| format!("cannot read the file ({})", e))
    }
}

pub fn events() -> Vec<Event> {
    EVENTS.read().map(|events| events.clone()).unwrap_or_default()
}

/// The event a recording from `start` to `end` belongs to: the one it overlaps most, allowing
/// `slack` before and after. Ties go to the event whose start is closest.
pub fn best_match(events: &[Event], start: DateTime<Utc>, end: DateTime<Utc>, slack: Duration) -> Option<Event> {
    let end = end.max(start);
    events
        .iter()
        .filter(|event| event.start - slack <= end && event.end + slack >= start)
        .max_by_key(|event| {
            let overlap = (event.end.min(end) - event.start.max(start)).num_seconds().max(0);
            (overlap, -(event.start - start).num_seconds().abs())
        })
        .cloned()
}

/// The event a recording between these times belongs to (feature on, events loaded).
pub fn event_for<R: Runtime>(app: &AppHandle<R>, start: DateTime<Utc>, end: DateTime<Utc>) -> Option<Event> {
    let config = settings(app);
    if !config.enabled {
        return None;
    }
    best_match(&events(), start, end, Duration::minutes(config.match_minutes.max(0)))
}

/// Name for a recording that starts now without one: the title of the meeting happening now.
pub fn name_for_new_recording<R: Runtime>(app: &AppHandle<R>) -> Option<String> {
    let config = settings(app);
    if !config.enabled || !config.name_recordings {
        return None;
    }
    let now = Utc::now();
    best_match(&events(), now, now, Duration::minutes(config.match_minutes.max(0)))
        .map(|event| event.title)
        .filter(|title| !title.trim().is_empty())
}

/// The META block for the after-meeting agent.
pub fn meta(event: &Event) -> serde_json::Value {
    let description: String = event.description.chars().take(2000).collect();
    serde_json::json!({
        "title": event.title,
        "start_utc": event.start.format("%Y-%m-%dT%H:%M:%SZ").to_string(),
        "end_utc": event.end.format("%Y-%m-%dT%H:%M:%SZ").to_string(),
        "attendees": event.attendees,
        "organizer": event.organizer,
        "location": event.location,
        "agenda": description,
        "notion_card_url": event.url,
        "source": event.source,
    })
}

// ---------------------------------------------------------------- commands

#[tauri::command]
pub fn calendar_settings_get<R: Runtime>(app: AppHandle<R>) -> Config {
    settings(&app)
}

#[tauri::command]
pub async fn calendar_settings_set<R: Runtime>(app: AppHandle<R>, settings: Config) -> Result<Status, String> {
    CONFIG.set(&app, settings.clone())?;
    if settings.enabled {
        Ok(refresh(&app).await)
    } else {
        Ok(Status::default())
    }
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Upcoming {
    pub enabled: bool,
    pub events: Vec<Event>,
    pub status: Status,
}

/// Meetings from now on (the one in progress included), at most `limit`.
#[tauri::command]
pub fn calendar_upcoming<R: Runtime>(app: AppHandle<R>, limit: Option<usize>) -> Upcoming {
    let enabled = settings(&app).enabled;
    let now = Utc::now();
    let events = if enabled {
        events().into_iter().filter(|event| event.end > now).take(limit.unwrap_or(5)).collect()
    } else {
        Vec::new()
    };
    Upcoming { enabled, events, status: STATUS.read().map(|s| s.clone()).unwrap_or_default() }
}

/// Title of the meeting happening now, for a recording about to start (None = use the default).
#[tauri::command]
pub fn calendar_name_now<R: Runtime>(app: AppHandle<R>) -> Option<String> {
    name_for_new_recording(&app)
}

#[tauri::command]
pub async fn calendar_refresh<R: Runtime>(app: AppHandle<R>) -> Status {
    refresh(&app).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn event(id: &str, source: &str, title: &str, start: &str, minutes: i64) -> Event {
        let start = DateTime::parse_from_rfc3339(start).unwrap().with_timezone(&Utc);
        Event {
            id: id.into(),
            title: title.into(),
            start,
            end: start + Duration::minutes(minutes),
            description: String::new(),
            location: String::new(),
            organizer: String::new(),
            attendees: Vec::new(),
            source: source.into(),
            url: None,
        }
    }

    fn at(text: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(text).unwrap().with_timezone(&Utc)
    }

    #[test]
    fn match_prefers_largest_overlap() {
        let events = vec![
            event("a", "ics", "Daily", "2026-12-07T09:00:00Z", 15),
            event("b", "ics", "Review", "2026-12-07T09:15:00Z", 60),
        ];
        let slack = Duration::minutes(15);
        // recording 09:12-10:05 -> Review
        assert_eq!(best_match(&events, at("2026-12-07T09:12:00Z"), at("2026-12-07T10:05:00Z"), slack).unwrap().id, "b");
        // starting now at 08:50 (before the daily, within slack) -> Daily
        assert_eq!(best_match(&events, at("2026-12-07T08:50:00Z"), at("2026-12-07T08:50:00Z"), slack).unwrap().id, "a");
        // far away -> nothing
        assert!(best_match(&events, at("2026-12-07T14:00:00Z"), at("2026-12-07T15:00:00Z"), slack).is_none());
    }

    #[test]
    fn same_meeting_from_feed_and_notion_is_merged() {
        let mut feed = event("ics:1", "ics", "ML Avanzamento attività", "2026-12-07T14:00:00Z", 60);
        feed.attendees = vec!["Anna Rossi".into()];
        let mut card = event("notion:1", "notion", "ML avanzamento attivita", "2026-12-07T14:00:00Z", 60);
        card.url = Some("https://notion.so/1".into());
        let other = event("ics:2", "ics", "Pranzo", "2026-12-07T14:00:00Z", 60);
        let merged = merge(vec![card, feed, other]);
        assert_eq!(merged.len(), 2);
        let ml = merged.iter().find(|e| e.title.starts_with("ML")).unwrap();
        assert_eq!(ml.url.as_deref(), Some("https://notion.so/1"));
        assert_eq!(ml.attendees, vec!["Anna Rossi"]);
    }
}
