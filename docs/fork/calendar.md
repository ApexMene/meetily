# Calendar (fork)

Status: **implemented** · Scope: all platforms · **Off by default** (Settings › General › Calendar).

Meetily reads your meetings from an iCalendar feed and/or from the meeting cards of a Notion database.
It never writes to the calendar. It uses the events in three places:

| Where | What changes |
|---|---|
| Starting a recording without a name (button, tray, shortcut, automatic start) | The recording takes the title of the meeting happening now (± `matchMinutes`, default 15). Without a match it keeps the usual `Meeting dd_mm_yy_hh_mm_ss` |
| Notion agent after the meeting | META gets `calendar_event`: title, start/end, attendees, organizer, location, agenda (description, max 2000 characters) and `notion_card_url`. With a card URL the agent fills **that** card instead of searching ±45 minutes; attendees help resolve names and owners; the recap says which agenda points were not discussed |
| Settings › General › Calendar | The next 3 meetings, the last refresh and the errors of each source |

## Sources

- **iCalendar feeds**: one per line, `https://`, `webcal://` or a file path. For Google Calendar use
  the "Secret address in iCal format"; for Outlook "Publish calendar › ICS". The address is a secret:
  it stays in `calendar/settings.json` in the app data folder.
- **Notion meeting cards**: pages of a data source whose select `Type` = `MEETING` and whose date
  `Notion Calendar` falls in the window (property names and value can be changed in the JSON). The
  token is `NOTION_TOKEN` in `notion-agent/.env` (an internal integration secret); share the database
  with that integration. The database is the setting or, if empty, `NOTION_TASKS_DB` of the same `.env`;
  a data source id, a database id (its first data source is used) or a notion.so link all work.
  Cards with a date but no time are ignored (nothing to match a recording against).

The same meeting found in a feed and in Notion (start within 5 minutes, similar title) is kept once,
with the Notion card URL and the feed's attendees and agenda.

## Refresh and offline

Window: yesterday to 14 days ahead, refreshed every 10 minutes while the feature is on, and on
"Refresh" or when a setting is saved. The last good list is in `calendar/events.json` and is used when
a source cannot be reached (that source's events from the previous read are kept).

## iCalendar support

VEVENT with SUMMARY, DESCRIPTION, LOCATION, ORGANIZER, ATTENDEE (CN or address), DTSTART, DTEND or
DURATION, STATUS (cancelled events are skipped), RRULE (DAILY, WEEKLY with BYDAY, MONTHLY on the same
day, YEARLY; INTERVAL, COUNT, UNTIL), EXDATE and RECURRENCE-ID (moved or changed occurrences).
Times: UTC, a TZID described by a VTIMEZONE in the same file (yearly STANDARD/DAYLIGHT rules, as Google
and Outlook write them), or floating. Recurrences keep their wall time across daylight saving changes.

Known limits:
- A TZID without a VTIMEZONE in the file is read as the computer's time zone.
- Not supported: MONTHLY/YEARLY by weekday (`BYDAY=2TU`), BYSETPOS, BYMONTHDAY lists, RDATE. Such
  events show their first occurrence only.
- All-day events are ignored.

## Code

| Path | Role |
|---|---|
| `src-tauri/src/calendar/mod.rs` | Settings (`calendar/settings.json`), cache, refresh loop, matching, merge, commands `calendar_settings_get/set`, `calendar_upcoming`, `calendar_refresh`, `calendar_name_now` |
| `src-tauri/src/calendar/ics.rs` | iCalendar reader (no extra crate) |
| `src-tauri/src/calendar/notion.rs` | Notion REST query of the meeting cards |
| `src-tauri/src/notion_agent/mod.rs` | `Fork:` hook adding `calendar_event` to META; `env_values` for the token |
| `src-tauri/src/notion_agent/prompt.md` | Step 3 uses `notion_card_url`; step 4 uses attendees and agenda |
| `src-tauri/src/audio/recording_commands.rs` | `Fork:` hook: name of a recording started without one |
| `src/hooks/useRecordingStart.ts` | `generateMeetingTitle` asks `calendar_name_now` first |
| `src/components/ForkSettings.tsx` | `CalendarSettings` |

## Tests

`cargo test --lib calendar`: iCalendar parsing (escapes, folding, attendees), VTIMEZONE offsets in
summer and winter, weekly recurrence across the October DST change with EXDATE and a moved
occurrence, UTC recurrence, DAILY with INTERVAL/UNTIL, cancelled and all-day events, Notion id
normalisation and page conversion, matching by overlap, feed/Notion merge.
