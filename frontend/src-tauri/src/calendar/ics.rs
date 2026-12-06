//! Fork: a small iCalendar (RFC 5545) reader for the calendar feed.
//!
//! Only what a meeting calendar needs: VEVENT with SUMMARY, DESCRIPTION, LOCATION, ORGANIZER,
//! ATTENDEE, DTSTART/DTEND/DURATION, STATUS, RRULE (DAILY, WEEKLY with BYDAY, MONTHLY by month
//! day, YEARLY; INTERVAL, COUNT, UNTIL), EXDATE and RECURRENCE-ID overrides. Times in UTC (`Z`),
//! with a TZID described by a VTIMEZONE of the same file (the yearly STANDARD/DAYLIGHT rules
//! Google and Outlook write), or floating (the computer's time zone). An unknown TZID is read as
//! the computer's time zone.

use super::Event;
use chrono::{DateTime, Datelike, Duration, Local, NaiveDate, NaiveDateTime, NaiveTime, TimeZone, Utc, Weekday};
use std::collections::HashMap;

/// Events of `text` that overlap `from..to`, recurrences expanded.
pub fn parse(text: &str, from: DateTime<Utc>, to: DateTime<Utc>) -> Vec<Event> {
    let lines = unfold(text);
    let zones = parse_zones(&lines);
    let mut masters = Vec::new();
    let mut overrides: HashMap<(String, i64), Raw> = HashMap::new();
    let mut current: Option<Raw> = None;
    let mut depth_other = 0usize;
    for line in &lines {
        let (name, params, value) = split_line(line);
        match (name.as_str(), value.as_str()) {
            ("BEGIN", "VEVENT") => current = Some(Raw::default()),
            ("END", "VEVENT") => {
                if let Some(raw) = current.take() {
                    match raw.recurrence_id {
                        Some(id) => {
                            overrides.insert((raw.uid.clone(), id.timestamp()), raw);
                        }
                        None => masters.push(raw),
                    }
                }
            }
            ("BEGIN", _) if current.is_some() => depth_other += 1, // VALARM inside the event
            ("END", _) if current.is_some() && depth_other > 0 => depth_other -= 1,
            _ => {
                if depth_other > 0 {
                    continue;
                }
                if let Some(raw) = current.as_mut() {
                    raw.set(&name, &params, &value, &zones);
                }
            }
        }
    }

    let mut events = Vec::new();
    for raw in &masters {
        let Some(start) = raw.start else { continue };
        let length = raw.end.map(|end| end - start).or(raw.duration).unwrap_or_else(|| Duration::hours(1));
        let starts = match &raw.rrule {
            Some(rule) => expand(rule, raw, to),
            None => vec![start],
        };
        for occurrence in starts {
            if raw.exdates.contains(&occurrence.timestamp()) {
                continue;
            }
            let event = match overrides.get(&(raw.uid.clone(), occurrence.timestamp())) {
                Some(changed) => changed.to_event(occurrence, length),
                None => raw.to_event(occurrence, length),
            };
            if let Some(event) = event.filter(|event| event.end > from && event.start < to) {
                events.push(event);
            }
        }
    }
    // An override can move an occurrence into the window from outside it.
    for raw in overrides.values() {
        if let Some(event) = raw.to_event(raw.start.unwrap_or_default(), Duration::hours(1)) {
            if event.end > from && event.start < to && !events.iter().any(|e| e.id == event.id) {
                events.push(event);
            }
        }
    }
    events.sort_by_key(|event| event.start);
    events
}

/// Joins folded lines (RFC 5545 3.1).
fn unfold(text: &str) -> Vec<String> {
    let mut lines: Vec<String> = Vec::new();
    for line in text.split('\n') {
        let line = line.strip_suffix('\r').unwrap_or(line);
        if (line.starts_with(' ') || line.starts_with('\t')) && !lines.is_empty() {
            lines.last_mut().unwrap().push_str(&line[1..]);
        } else if !line.is_empty() {
            lines.push(line.to_string());
        }
    }
    lines
}

/// `NAME;P1=a;P2="b:c":value` -> (NAME, {P1: a, P2: b:c}, value).
fn split_line(line: &str) -> (String, HashMap<String, String>, String) {
    let mut in_quotes = false;
    let mut colon = line.len();
    for (index, c) in line.char_indices() {
        match c {
            '"' => in_quotes = !in_quotes,
            ':' if !in_quotes => {
                colon = index;
                break;
            }
            _ => {}
        }
    }
    let head = &line[..colon];
    let value = line.get(colon + 1..).unwrap_or("").to_string();
    let mut parts = head.split(';');
    let name = parts.next().unwrap_or("").to_ascii_uppercase();
    let params = parts
        .filter_map(|part| part.split_once('='))
        .map(|(key, value)| (key.to_ascii_uppercase(), value.trim_matches('"').to_string()))
        .collect();
    (name, params, value)
}

fn unescape(value: &str) -> String {
    let mut out = String::with_capacity(value.len());
    let mut chars = value.chars();
    while let Some(c) = chars.next() {
        if c == '\\' {
            match chars.next() {
                Some('n') | Some('N') => out.push('\n'),
                Some(other) => out.push(other),
                None => {}
            }
        } else {
            out.push(c);
        }
    }
    out
}

// ---------------------------------------------------------------- time zones

/// A yearly offset change: from `month`, `week`-th `weekday` (negative = from the end) at `time`.
#[derive(Clone, Debug)]
struct Change {
    month: u32,
    week: i32,
    weekday: Weekday,
    time: NaiveTime,
    offset_from: i32,
    offset_to: i32,
}

#[derive(Clone, Debug, Default)]
struct Zone {
    /// Fixed offset (seconds) when the zone has no yearly rules.
    fixed: Option<i32>,
    changes: Vec<Change>,
}

impl Zone {
    /// Offset in seconds east of UTC for a local wall time.
    fn offset_at(&self, local: NaiveDateTime) -> Option<i32> {
        if self.changes.is_empty() {
            return self.fixed;
        }
        // The change that happened most recently before `local` (this year or last year).
        let mut best: Option<(NaiveDateTime, i32)> = None;
        for change in &self.changes {
            for year in [local.year() - 1, local.year()] {
                if let Some(day) = nth_weekday(year, change.month, change.weekday, change.week) {
                    let at = day.and_time(change.time);
                    if at <= local && best.is_none_or(|(when, _)| at > when) {
                        best = Some((at, change.offset_to));
                    }
                }
            }
        }
        best.map(|(_, offset)| offset).or_else(|| self.changes.first().map(|change| change.offset_from))
    }
}

fn parse_offset(value: &str) -> Option<i32> {
    let sign = if value.starts_with('-') { -1 } else { 1 };
    let digits: String = value.chars().filter(char::is_ascii_digit).collect();
    if digits.len() < 4 {
        return None;
    }
    let hours: i32 = digits[0..2].parse().ok()?;
    let minutes: i32 = digits[2..4].parse().ok()?;
    let seconds: i32 = digits.get(4..6).and_then(|s| s.parse().ok()).unwrap_or(0);
    Some(sign * (hours * 3600 + minutes * 60 + seconds))
}

fn parse_zones(lines: &[String]) -> HashMap<String, Zone> {
    let mut zones = HashMap::new();
    let mut tzid: Option<String> = None;
    let mut zone = Zone::default();
    let mut part: Option<HashMap<String, String>> = None;
    for line in lines {
        let (name, _, value) = split_line(line);
        match (name.as_str(), value.as_str()) {
            ("BEGIN", "VTIMEZONE") => {
                tzid = None;
                zone = Zone::default();
            }
            ("TZID", _) if part.is_none() => tzid = Some(value.clone()),
            ("BEGIN", "STANDARD") | ("BEGIN", "DAYLIGHT") => part = Some(HashMap::new()),
            ("END", "STANDARD") | ("END", "DAYLIGHT") => {
                if let Some(fields) = part.take() {
                    add_change(&mut zone, &fields);
                }
            }
            ("END", "VTIMEZONE") => {
                if let Some(id) = tzid.take() {
                    zones.insert(id, std::mem::take(&mut zone));
                }
            }
            _ => {
                if let Some(fields) = part.as_mut() {
                    fields.insert(name, value);
                }
            }
        }
    }
    zones
}

fn add_change(zone: &mut Zone, fields: &HashMap<String, String>) {
    let Some(offset_to) = fields.get("TZOFFSETTO").and_then(|v| parse_offset(v)) else { return };
    let offset_from = fields.get("TZOFFSETFROM").and_then(|v| parse_offset(v)).unwrap_or(offset_to);
    let start = fields.get("DTSTART").and_then(|v| parse_naive(v));
    let rule = fields.get("RRULE").map(|v| parse_rule_parts(v));
    let (Some(start), Some(rule)) = (start, rule) else {
        zone.fixed = Some(offset_to);
        return;
    };
    let month = rule.get("BYMONTH").and_then(|v| v.parse().ok()).unwrap_or(start.month());
    let (week, weekday) = rule
        .get("BYDAY")
        .and_then(|v| parse_byday(v.split(',').next().unwrap_or("")))
        .map(|(week, day)| (week.unwrap_or(1), day))
        .unwrap_or((1, start.weekday()));
    zone.changes.push(Change { month, week, weekday, time: start.time(), offset_from, offset_to });
}

/// The `week`-th `weekday` of a month; negative counts from the end (-1 = last).
fn nth_weekday(year: i32, month: u32, weekday: Weekday, week: i32) -> Option<NaiveDate> {
    if week > 0 {
        let first = NaiveDate::from_ymd_opt(year, month, 1)?;
        let shift = (7 + weekday.num_days_from_monday() as i64 - first.weekday().num_days_from_monday() as i64) % 7;
        let day = first + Duration::days(shift + 7 * (week as i64 - 1));
        (day.month() == month).then_some(day)
    } else {
        let next = if month == 12 { NaiveDate::from_ymd_opt(year + 1, 1, 1)? } else { NaiveDate::from_ymd_opt(year, month + 1, 1)? };
        let last = next - Duration::days(1);
        let shift = (7 + last.weekday().num_days_from_monday() as i64 - weekday.num_days_from_monday() as i64) % 7;
        let day = last - Duration::days(shift + 7 * ((-week) as i64 - 1));
        (day.month() == month).then_some(day)
    }
}

fn parse_naive(value: &str) -> Option<NaiveDateTime> {
    let value = value.trim().trim_end_matches('Z');
    NaiveDateTime::parse_from_str(value, "%Y%m%dT%H%M%S")
        .ok()
        .or_else(|| NaiveDate::parse_from_str(value, "%Y%m%d").ok().map(|day| day.and_time(NaiveTime::MIN)))
}

/// A DATE-TIME (or DATE) value with its TZID parameter, as UTC.
fn parse_time(value: &str, params: &HashMap<String, String>, zones: &HashMap<String, Zone>) -> Option<(DateTime<Utc>, Option<String>)> {
    let value = value.trim();
    let naive = parse_naive(value)?;
    if value.ends_with('Z') {
        return Some((Utc.from_utc_datetime(&naive), None));
    }
    let tzid = params.get("TZID").cloned();
    Some((to_utc(naive, tzid.as_deref(), zones), tzid))
}

fn to_utc(naive: NaiveDateTime, tzid: Option<&str>, zones: &HashMap<String, Zone>) -> DateTime<Utc> {
    if let Some(offset) = tzid.and_then(|id| zones.get(id)).and_then(|zone| zone.offset_at(naive)) {
        return Utc.from_utc_datetime(&(naive - Duration::seconds(offset as i64)));
    }
    Local
        .from_local_datetime(&naive)
        .earliest()
        .map(|time| time.with_timezone(&Utc))
        .unwrap_or_else(|| Utc.from_utc_datetime(&naive))
}

fn parse_duration(value: &str) -> Option<Duration> {
    let mut total = 0i64;
    let mut number = String::new();
    let sign = if value.starts_with('-') { -1 } else { 1 };
    for c in value.chars() {
        match c {
            '0'..='9' => number.push(c),
            'W' | 'D' | 'H' | 'M' | 'S' => {
                let n: i64 = number.parse().ok()?;
                number.clear();
                total += n * match c {
                    'W' => 7 * 86400,
                    'D' => 86400,
                    'H' => 3600,
                    'M' => 60,
                    _ => 1,
                };
            }
            _ => {}
        }
    }
    Some(Duration::seconds(sign * total))
}

// ---------------------------------------------------------------- events

#[derive(Clone, Debug, Default)]
struct Raw {
    uid: String,
    summary: String,
    description: String,
    location: String,
    organizer: String,
    attendees: Vec<String>,
    start: Option<DateTime<Utc>>,
    start_tzid: Option<String>,
    /// DTSTART written in UTC (`Z`): recurrences repeat in UTC, not in a wall time.
    start_utc: bool,
    all_day: bool,
    end: Option<DateTime<Utc>>,
    duration: Option<Duration>,
    rrule: Option<HashMap<String, String>>,
    exdates: Vec<i64>,
    recurrence_id: Option<DateTime<Utc>>,
    cancelled: bool,
    zones: HashMap<String, Zone>,
}

impl Raw {
    fn set(&mut self, name: &str, params: &HashMap<String, String>, value: &str, zones: &HashMap<String, Zone>) {
        match name {
            "UID" => self.uid = value.to_string(),
            "SUMMARY" => self.summary = unescape(value),
            "DESCRIPTION" => self.description = unescape(value),
            "LOCATION" => self.location = unescape(value),
            "STATUS" => self.cancelled = value.eq_ignore_ascii_case("CANCELLED"),
            "ORGANIZER" => self.organizer = person(params, value),
            "ATTENDEE" => {
                let who = person(params, value);
                if !who.is_empty() && !self.attendees.contains(&who) {
                    self.attendees.push(who);
                }
            }
            "DTSTART" => {
                self.all_day = params.get("VALUE").is_some_and(|v| v == "DATE") || value.trim().len() == 8;
                if let Some((time, tzid)) = parse_time(value, params, zones) {
                    self.start = Some(time);
                    self.start_tzid = tzid;
                    self.start_utc = value.trim().ends_with('Z');
                    self.zones = zones.clone();
                }
            }
            "DTEND" => self.end = parse_time(value, params, zones).map(|(time, _)| time),
            "DURATION" => self.duration = parse_duration(value),
            "RRULE" => self.rrule = Some(parse_rule_parts(value)),
            "EXDATE" => {
                for part in value.split(',') {
                    if let Some((time, _)) = parse_time(part, params, zones) {
                        self.exdates.push(time.timestamp());
                    }
                }
            }
            "RECURRENCE-ID" => self.recurrence_id = parse_time(value, params, zones).map(|(time, _)| time),
            _ => {}
        }
    }

    /// The event for one occurrence starting at `start` (this override's own times win).
    fn to_event(&self, start: DateTime<Utc>, length: Duration) -> Option<Event> {
        if self.cancelled || self.all_day {
            return None;
        }
        let (start, end) = match (self.recurrence_id, self.start) {
            (Some(_), Some(own)) => (own, self.end.or(self.duration.map(|d| own + d)).unwrap_or(own + length)),
            _ => (start, start + length),
        };
        Some(Event {
            id: format!("ics:{}:{}", self.uid, self.recurrence_id.unwrap_or(start).timestamp()),
            title: self.summary.trim().to_string(),
            start,
            end,
            description: self.description.trim().to_string(),
            location: self.location.trim().to_string(),
            organizer: self.organizer.clone(),
            attendees: self.attendees.clone(),
            source: "ics".into(),
            url: None,
        })
    }
}

/// `CN=Anna Rossi:mailto:anna@x` -> "Anna Rossi"; without CN, the address.
fn person(params: &HashMap<String, String>, value: &str) -> String {
    params
        .get("CN")
        .map(|name| name.trim().to_string())
        .filter(|name| !name.is_empty())
        .unwrap_or_else(|| value.trim().trim_start_matches("mailto:").trim_start_matches("MAILTO:").to_string())
}

fn parse_rule_parts(value: &str) -> HashMap<String, String> {
    value
        .split(';')
        .filter_map(|part| part.split_once('='))
        .map(|(key, value)| (key.to_ascii_uppercase(), value.to_string()))
        .collect()
}

/// `2MO` -> (Some(2), Monday); `-1SU` -> (Some(-1), Sunday); `TU` -> (None, Tuesday).
fn parse_byday(value: &str) -> Option<(Option<i32>, Weekday)> {
    let value = value.trim();
    if value.len() < 2 {
        return None;
    }
    let (number, day) = value.split_at(value.len() - 2);
    let weekday = match day {
        "MO" => Weekday::Mon,
        "TU" => Weekday::Tue,
        "WE" => Weekday::Wed,
        "TH" => Weekday::Thu,
        "FR" => Weekday::Fri,
        "SA" => Weekday::Sat,
        "SU" => Weekday::Sun,
        _ => return None,
    };
    Some((number.parse().ok(), weekday))
}

/// Occurrence starts of a recurring event up to `to`, at most 1000. Expansion happens in the
/// event's wall time so a weekly 10:00 stays 10:00 across daylight saving changes.
fn expand(rule: &HashMap<String, String>, raw: &Raw, to: DateTime<Utc>) -> Vec<DateTime<Utc>> {
    let Some(first) = raw.start else { return Vec::new() };
    let tzid = raw.start_tzid.as_deref();
    let wall = |time: DateTime<Utc>| -> NaiveDateTime {
        match tzid.and_then(|id| raw.zones.get(id)) {
            Some(zone) => {
                let guess = time.naive_utc();
                let offset = zone.offset_at(guess).unwrap_or(0);
                let local = guess + Duration::seconds(offset as i64);
                // second pass: the offset at the local time itself
                let offset = zone.offset_at(local).unwrap_or(offset);
                time.naive_utc() + Duration::seconds(offset as i64)
            }
            None if raw.start_utc => time.naive_utc(),
            None => time.with_timezone(&Local).naive_local(),
        }
    };
    let first_wall = wall(first);
    let interval: i64 = rule.get("INTERVAL").and_then(|v| v.parse().ok()).filter(|n: &i64| *n > 0).unwrap_or(1);
    let count: Option<usize> = rule.get("COUNT").and_then(|v| v.parse().ok());
    let until = rule.get("UNTIL").and_then(|v| {
        let params = HashMap::new();
        parse_time(v, &params, &raw.zones).map(|(time, _)| time)
    });
    let limit = until.map_or(to, |until| until.min(to));
    let byday: Vec<Weekday> = rule
        .get("BYDAY")
        .map(|v| v.split(',').filter_map(parse_byday).map(|(_, day)| day).collect())
        .unwrap_or_default();

    let mut out = Vec::new();
    let mut emitted = 0usize;
    let push = |naive: NaiveDateTime, out: &mut Vec<DateTime<Utc>>, emitted: &mut usize| -> bool {
        let time = if raw.start_utc { Utc.from_utc_datetime(&naive) } else { to_utc(naive, tzid, &raw.zones) };
        if time < first {
            return true;
        }
        if time > limit || count.is_some_and(|count| *emitted >= count) || *emitted >= 1000 {
            return false;
        }
        *emitted += 1;
        out.push(time);
        true
    };
    match rule.get("FREQ").map(String::as_str) {
        Some("DAILY") => {
            let mut day = first_wall;
            while push(day, &mut out, &mut emitted) {
                day += Duration::days(interval);
            }
        }
        Some("WEEKLY") => {
            let days = if byday.is_empty() { vec![first_wall.weekday()] } else { byday };
            let week_start = first_wall.date() - Duration::days(first_wall.weekday().num_days_from_monday() as i64);
            let mut week = 0i64;
            'weeks: loop {
                let monday = week_start + Duration::weeks(week * interval);
                let mut in_week: Vec<NaiveDate> =
                    days.iter().map(|day| monday + Duration::days(day.num_days_from_monday() as i64)).collect();
                in_week.sort();
                for day in in_week {
                    if !push(day.and_time(first_wall.time()), &mut out, &mut emitted) {
                        break 'weeks;
                    }
                }
                week += 1;
            }
        }
        Some("MONTHLY") => {
            let mut index = 0i64;
            loop {
                let months = first_wall.month0() as i64 + index * interval;
                let year = first_wall.year() + (months / 12) as i32;
                let month = (months % 12) as u32 + 1;
                index += 1;
                if let Some(day) = NaiveDate::from_ymd_opt(year, month, first_wall.day()) {
                    if !push(day.and_time(first_wall.time()), &mut out, &mut emitted) {
                        break;
                    }
                } else if index > 2000 {
                    break;
                }
            }
        }
        Some("YEARLY") => {
            let mut index = 0i32;
            loop {
                let year = first_wall.year() + index * interval as i32;
                index += 1;
                if let Some(day) = NaiveDate::from_ymd_opt(year, first_wall.month(), first_wall.day()) {
                    if !push(day.and_time(first_wall.time()), &mut out, &mut emitted) {
                        break;
                    }
                } else if index > 200 {
                    break;
                }
            }
        }
        _ => out.push(first),
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const ROME: &str = "BEGIN:VTIMEZONE\r\nTZID:Europe/Rome\r\nBEGIN:DAYLIGHT\r\nTZOFFSETFROM:+0100\r\nTZOFFSETTO:+0200\r\nDTSTART:19700329T020000\r\nRRULE:FREQ=YEARLY;BYMONTH=3;BYDAY=-1SU\r\nEND:DAYLIGHT\r\nBEGIN:STANDARD\r\nTZOFFSETFROM:+0200\r\nTZOFFSETTO:+0100\r\nDTSTART:19701025T030000\r\nRRULE:FREQ=YEARLY;BYMONTH=10;BYDAY=-1SU\r\nEND:STANDARD\r\nEND:VTIMEZONE\r\n";

    fn utc(text: &str) -> DateTime<Utc> {
        DateTime::parse_from_rfc3339(text).unwrap().with_timezone(&Utc)
    }

    fn calendar(body: &str) -> String {
        format!("BEGIN:VCALENDAR\r\nVERSION:2.0\r\n{}{}END:VCALENDAR\r\n", ROME, body)
    }

    #[test]
    fn single_event_in_utc_with_attendees() {
        let text = calendar("BEGIN:VEVENT\r\nUID:a1\r\nSUMMARY:Sprint review\\, Q4\r\nDTSTART:20261207T140000Z\r\nDTEND:20261207T150000Z\r\nATTENDEE;CN=\"Anna Rossi\";ROLE=REQ-PARTICIPANT:mailto:anna@x.it\r\nATTENDEE:mailto:marco@x.it\r\nDESCRIPTION:Agenda:\\n- demo\r\n lungo\r\nEND:VEVENT\r\n");
        let events = parse(&text, utc("2026-12-07T00:00:00Z"), utc("2026-12-08T00:00:00Z"));
        assert_eq!(events.len(), 1);
        let event = &events[0];
        assert_eq!(event.title, "Sprint review, Q4");
        assert_eq!(event.start, utc("2026-12-07T14:00:00Z"));
        assert_eq!(event.attendees, vec!["Anna Rossi", "marco@x.it"]);
        assert_eq!(event.description, "Agenda:\n- demolungo");
    }

    #[test]
    fn tzid_uses_the_vtimezone_rules() {
        let text = calendar("BEGIN:VEVENT\r\nUID:w\r\nSUMMARY:Winter\r\nDTSTART;TZID=Europe/Rome:20261207T100000\r\nDTEND;TZID=Europe/Rome:20261207T110000\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:s\r\nSUMMARY:Summer\r\nDTSTART;TZID=Europe/Rome:20260707T100000\r\nDURATION:PT30M\r\nEND:VEVENT\r\n");
        let events = parse(&text, utc("2026-01-01T00:00:00Z"), utc("2027-01-01T00:00:00Z"));
        assert_eq!(events[0].start, utc("2026-07-07T08:00:00Z"));
        assert_eq!(events[0].end, utc("2026-07-07T08:30:00Z"));
        assert_eq!(events[1].start, utc("2026-12-07T09:00:00Z"));
    }

    #[test]
    fn weekly_rule_keeps_wall_time_across_dst_with_exdate_and_override() {
        let text = calendar(
            "BEGIN:VEVENT\r\nUID:r\r\nSUMMARY:ML weekly\r\nDTSTART;TZID=Europe/Rome:20261019T150000\r\nDTEND;TZID=Europe/Rome:20261019T160000\r\nRRULE:FREQ=WEEKLY;BYDAY=MO;COUNT=6\r\nEXDATE;TZID=Europe/Rome:20261102T150000\r\nBEGIN:VALARM\r\nTRIGGER:-PT10M\r\nSUMMARY:not this\r\nEND:VALARM\r\nEND:VEVENT\r\n\
             BEGIN:VEVENT\r\nUID:r\r\nRECURRENCE-ID;TZID=Europe/Rome:20261109T150000\r\nSUMMARY:ML weekly (moved)\r\nDTSTART;TZID=Europe/Rome:20261110T090000\r\nDTEND;TZID=Europe/Rome:20261110T100000\r\nEND:VEVENT\r\n",
        );
        let events = parse(&text, utc("2026-10-01T00:00:00Z"), utc("2027-01-01T00:00:00Z"));
        let starts: Vec<_> = events.iter().map(|e| (e.start, e.title.as_str())).collect();
        assert_eq!(
            starts,
            vec![
                (utc("2026-10-19T13:00:00Z"), "ML weekly"),  // CEST
                (utc("2026-10-26T14:00:00Z"), "ML weekly"),  // CET, still 15:00 local
                (utc("2026-11-10T08:00:00Z"), "ML weekly (moved)"),
                (utc("2026-11-16T14:00:00Z"), "ML weekly"),
                (utc("2026-11-23T14:00:00Z"), "ML weekly"),
            ]
        );
    }

    #[test]
    fn cancelled_and_all_day_events_are_skipped() {
        let text = calendar("BEGIN:VEVENT\r\nUID:c\r\nSUMMARY:x\r\nSTATUS:CANCELLED\r\nDTSTART:20261207T140000Z\r\nEND:VEVENT\r\nBEGIN:VEVENT\r\nUID:d\r\nSUMMARY:Holiday\r\nDTSTART;VALUE=DATE:20261208\r\nEND:VEVENT\r\n");
        assert!(parse(&text, utc("2026-12-01T00:00:00Z"), utc("2026-12-31T00:00:00Z")).is_empty());
    }

    #[test]
    fn daily_until_and_interval() {
        let text = calendar("BEGIN:VEVENT\r\nUID:d\r\nSUMMARY:Daily\r\nDTSTART:20261201T080000Z\r\nDTEND:20261201T081500Z\r\nRRULE:FREQ=DAILY;INTERVAL=2;UNTIL=20261207T235959Z\r\nEND:VEVENT\r\n");
        let events = parse(&text, utc("2026-11-01T00:00:00Z"), utc("2027-01-01T00:00:00Z"));
        let days: Vec<u32> = events.iter().map(|e| e.start.day()).collect();
        assert_eq!(days, vec![1, 3, 5, 7]);
    }

    #[test]
    fn utc_weekly_stays_in_utc_across_dst() {
        let text = calendar("BEGIN:VEVENT\r\nUID:u\r\nSUMMARY:UTC weekly\r\nDTSTART:20261019T130000Z\r\nDTEND:20261019T140000Z\r\nRRULE:FREQ=WEEKLY;COUNT=2\r\nEND:VEVENT\r\n");
        let events = parse(&text, utc("2026-10-01T00:00:00Z"), utc("2027-01-01T00:00:00Z"));
        let starts: Vec<_> = events.iter().map(|e| e.start).collect();
        assert_eq!(starts, vec![utc("2026-10-19T13:00:00Z"), utc("2026-10-26T13:00:00Z")]);
    }

    #[test]
    fn nth_weekday_from_start_and_end() {
        assert_eq!(nth_weekday(2026, 3, Weekday::Sun, -1), NaiveDate::from_ymd_opt(2026, 3, 29));
        assert_eq!(nth_weekday(2026, 10, Weekday::Sun, -1), NaiveDate::from_ymd_opt(2026, 10, 25));
        assert_eq!(nth_weekday(2026, 12, Weekday::Mon, 2), NaiveDate::from_ymd_opt(2026, 12, 14));
    }
}
