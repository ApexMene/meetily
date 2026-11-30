# Automatic meetings and after-meeting work (fork)

Status: **implemented** · Scope: Windows (automation), all platforms (after-meeting work).
Contributed in LeoRock-13/meetily#1, reorganised during the merge.

Every feature here is **off by default** and turned on in Settings. Nothing changes for a user who
does not open these settings.

## 1. Features

| Setting | Where | What it does |
|---|---|---|
| Record meetings automatically | General › Automatic Meetings | Starts recording when a meeting app (Teams, Zoom, browser calls…) holds the microphone, stops when it lets go |
| Start/stop shortcut | General › Automatic Meetings | Global shortcut, usable from any app |
| Delete recording audio after N days | General › Automatic Meetings | Deletes only the audio files Meetily wrote (`audio.<ext>`, `recording.mp4`, the trim backup `audio.original.<ext>`); transcripts are kept, and meetings still queued for re-transcription keep their audio. Asks before deleting more |
| Start with Windows | General › Automatic Meetings | `HKCU\…\Run` entry with `--autostart`: Meetily starts hidden in the tray |
| Latin script only (Parakeet) | Transcription | The decoder only emits Latin-script tokens, so the multilingual model cannot drift into Cyrillic or Greek |
| Re-transcribe when the meeting ends | Transcription › After the Meeting | Transcribes the whole recording again with the best local model, optionally a second model, then optionally Claude cleans it |
| Write recap and tasks in Notion | Transcription › After the Meeting | Claude Code writes the recap and the tasks through the user's claude.ai Notion connector |

While a meeting is recorded (automatically, by shortcut or from the tray) a small always-on-top bar
shows a timer, "Open transcript" and "Stop". It can be shrunk to a dot with the timer; its position
and size are remembered.

## 2. Code

| Path | Role |
|---|---|
| `src-tauri/src/meeting_automation/` | `detector` (registry polling of microphone use), `bar`, `shortcut`, `retention`, `autostart`; settings in `meeting-automation.json` |
| `src-tauri/src/post_meeting/` | `queue` (persistent jobs, worker, scan), `retranscribe`, `cleanup` (Claude), `jobs` (status window); settings in `post-meeting/settings.json` |
| `src-tauri/src/notion_agent/` | Recap in Notion: config, `.env`, prompt (`prompt.md` is an example to adapt) |
| `src-tauri/src/health.rs` | Hourly health check while the Notion agent is on (microphone, proxy, Claude Code login, Notion connector, failing jobs) |
| `src-tauri/src/custom_models/second_opinion.rs`, `parakeet_engine/ctc_model.rs` | Optional second model (NeMo CTC, e.g. Italian FastConformer) |
| `src-tauri/src/custom_models/latin_filter.rs` | Latin-only switch (`transcription-fork.json`) |
| `src-tauri/src/speakers.rs` | Microphone/system timeline of a recording (`speakers.json` in the meeting folder), used as hints by the clean-up and the recap |
| `src-tauri/src/fork_store.rs` | Small JSON settings files: read once, written atomically |
| `src/components/ForkSettings.tsx` | The settings cards |
| `public/meeting-bar.*`, `public/post-meeting-jobs.html` | The bar and the status window (plain HTML; their window capabilities are registered at runtime, `tauri.conf.json` is untouched) |

Hooks in upstream files (search `Fork:`): `lib.rs` (modules, setup, commands, single-instance),
`tray.rs` (start/stop helpers, status menu entry), `summary/service.rs` (queue a meeting when its
summary is saved), `audio/recording_commands.rs` (a new recording cancels a re-transcription),
`audio/retranscription.rs` (second model), `audio/pipeline.rs` and `audio/recording_saver.rs` (speaker timeline), `parakeet_engine/model.rs` (Latin filter, thread count).

Claude Code runs go through `claude_code::run` (`Tools::None` for the clean-up,
`Tools::Connectors` with only the Notion tools for the recap; built-in tools are denied, user
settings and sessions are not loaded).

## 3. Who is speaking

Transcription only receives the mixed audio. Before mixing, every 600 ms window is labelled by its
louder source: microphone (the user or people in the room) or system audio (remote participants);
system audio wins unless the microphone is about 6 dB louder, because without a headset the
microphone also picks up the speakers. Runs of labels are saved to `speakers.json` when the
recording stops. A transcript segment gets `[mic]` or `[system]` when one source covers 70% of
its time; the tags are shown to Claude in the clean-up and in the recap. The same tag is stored
in `transcripts.speaker` (`mic`/`system`, NULL when unclear) by `speakers::tag_meeting`, called
after the transcript is saved, after a re-transcription and at the start of the clean-up, and the
transcript view shows a You/Others badge. The tags are a heuristic on the mixed audio, not a
guarantee: overlapping speech and speaker echo can mislabel a segment. Meetings recorded earlier
or imported have no timeline and no tags.

### 3.2 Teams active speaker (optional, off by default, Windows only)

When turned on (`teams_speaker_set_enabled`, effective from the next recording), a reader watches
which participant Teams shows as speaking and saves `active_speakers.json` next to the recording
(`[{"start","end","name"}]`, seconds from the start; a span only when exactly one person shows as
speaking). It is data for after-meeting steps that name the voices of "the others".

- The reader is a hidden PowerShell child (UI Automation, one reading per second) on its own
  thread. A hung or crashing UI Automation call cannot touch Meetily: no answer in 5 s or an error
  counts as a failure, 3 in a row switch the reader off for that recording (circuit breaker) and
  kill the child; with no Teams window for 60 s at the start it stops by itself; a panic is caught;
  stopping the recording never waits for it.
- Not verified against a live Teams meeting: the speaking indicator is matched by name pattern
  ("<name> is speaking" / "<name> sta parlando"), which depends on the Teams version and language.
  There is no Settings toggle yet: set `{"enabled": true}` in `<app data>/teams-speaker/settings.json`
  and restart Meetily (or call `teams_speaker_set_enabled`). Check `active_speakers.json` after a test meeting before relying on it.

### 3.1 Voiceprints of the remote voices (optional, off by default)

An after-meeting step (`voiceprint/`) tells the remote voices apart and recognises people met
before. It only reads the saved audio, so recording and transcription are never affected; any
failure (no model, no network, short or broken audio) skips the step and is logged.

- Segments dominated by system audio and at least 1.2 s long are embedded with WeSpeaker ResNet34
  (ONNX, 25 MB, CC-BY-4.0), downloaded on first use from a pinned Hugging Face commit with a
  sha256 check into `<app data>/models/speaker-embedding/`. The model is never in the repository.
- Embeddings are grouped by cosine similarity into "Other 1", "Other 2"... and each group is
  compared with the stored voiceprints (`voiceprints/voiceprints.json`, embeddings only, no audio).
  The result is `speaker_ids.json` in the meeting folder; the recap shows `[system: Anna]`.
- `voiceprint_name_cluster` names a group and stores its voiceprint; a voice recognised with a clear
  margin also refines the stored print (at most 20 samples averaged). If
  `active_speakers.json` (`[{"start","end","name"}]`, seconds from the start) is present, names are
  assigned by time overlap (at least 3 s and 60% agreement per group).
- Commands: `voiceprint_set_enabled`, `voiceprint_list`, `voiceprint_delete`,
  `voiceprint_meeting_speakers`, `voiceprint_name_cluster`. The microphone is never embedded.
- No Settings toggle yet: set `{"enabled": true}` in `<app data>/voiceprints/settings.json` and restart
  Meetily (or call `voiceprint_set_enabled`). The step runs inside the after-meeting queue, so it only
  happens for meetings queued by the re-transcription or Notion steps; on its own it queues nothing.
- Thresholds (0.55) are starting values; the mic/system split and voice matching are heuristics.

## 4. After-meeting queue

- A meeting becomes a job in `<app data>/post-meeting/queue/` when its summary is saved, and a
  periodic scan queues any recent meeting that was missed. Only meetings saved after a step was
  turned on are processed (at most 7 days back).
- One worker processes jobs in order and never while recording; a recording that starts cancels a
  running re-transcription, which is redone afterwards.
- Failures are retried with exponential backoff (1 min … 1 h); the user is notified after three
  failures. Finished jobs move to `done/`.
- The live transcript is saved to `transcripts.live.json` in the meeting folder before it is
  replaced; if re-transcription fails, is cancelled or finds no speech, the live transcript stays.
- "Retry" in the status window redoes only the steps not finished: a transcript already
  re-transcribed is not replaced again.
- Notion pages carry `{"meetily_id": …}` and the prompt updates instead of duplicating, so a retry
  never writes twice.

### 4.1 Tasks: owner, deadline, duplicates, evidence

The recap agent prompt (`notion_agent/prompt.md`, the default used when the user has no own prompt
file; an existing `<app data>/notion-agent/prompt.md` is never overwritten, copy the new sections
into it) follows these rules. No Notion property is added: everything uses the existing ones.

- Owner: `[mic]` or a named alias is the user (normal task). A named other person who delivers
  something to the user becomes a Blocked task `Wait for <what> from <person>`. When the owner is not
  clear nothing is created and the line goes to "Open points" as "owner unclear".
- Deadline: resolved against the meeting date (`meeting_date_local`), never the processing time.
  The date is filled only when the deadline is explicit; vague wording leaves it empty.
- Duplicates: before creating, open tasks of the Tasks database (Type=TASK, any age; meeting pages
  excluded) are compared by meaning. On a match nothing is created: a "Mentioned again" line with
  date and quote is appended to the page and the due date changes only if the new one is explicit.
  The agent has no comment tool, so the note goes in the page body.
- Evidence: every created or updated task starts with `Quote [HH:MM:SS]: "<exact words>"`; without
  a supporting quote no task is created.
- Limits: this is a prompt, so the matching is the model's judgement; check the first recaps.

## 5. Files the user edits

In `<app data>` (`com.meetily.ai`):

- `post-meeting/transcript-cleanup.md`: clean-up instructions;
- `notion-agent/meeting-to-notion.md`: recap instructions (created from the example when the
  agent is turned on);
- `notion-agent/.env`: personal values for the prompt (`{{KEY}}`), `PROXY`/`NO_PROXY`,
  `TIMEZONE`, `PROMPT_FILE`, `REPAIR_TASK`;
- `notion-agent/settings.json`: `proxy`, `no_proxy`, `test_mode`, `min_seconds` (read at start; edits
  apply after a restart).

The first version (from the pull request) kept its settings in `auto-meeting.json` and
`notion-agent/config.json`, with every feature turned on. Those files are ignored, so everything
starts off; its queue and clean-up prompt in `notion-agent/` are moved to `post-meeting/` once.

## 6. Known limits

- The summary shown in Meetily is generated from the live transcript when the meeting ends, before
  the re-transcription. Regenerate it to use the improved text.
- Automatic recording, the shortcut-driven bar, retention scheduling and start with Windows are
  Windows only; the settings card is hidden elsewhere.
- A recording started in the instant a re-transcription is saving its result may not cancel it;
  the re-transcription then finishes while recording (it only competes for CPU).
- Speaker tags tell the microphone from the system audio, not individual people; with several
  people in one room, or people talking over each other, they are approximate.
- Parakeet sessions use at most 4 intra-op threads (as fast as all cores on hybrid laptop CPUs in
  the contributor's benchmark, and the machine stays responsive).

## 7. Tests

Unit tests: `cargo test -p meetily --lib -- meeting_automation post_meeting notion_agent health claude_code custom_models parakeet_engine::model speakers`.
The flows themselves (detection, bar, Claude and Notion runs) need the app and a real meeting.
