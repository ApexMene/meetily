<div align="center">
  <img src="docs/screenshots/meetily-icon.png" width="92" height="92" alt="Meetily" />
  <h1>Meetily</h1>
  <p><strong>Records your meetings, transcribes them on your PC and writes the notes.</strong><br/>Audio and speech-to-text never leave the computer, and with the quantized Parakeet v3 Ultra int8 model live transcription runs on the CPU: no GPU needed. Notes go to Notion, Obsidian or plain Markdown, and a small MCP server lets your AI tools read them.</p>
  <p>
    <a href="https://github.com/ApexMene/meetily/releases"><img src="https://img.shields.io/github/v/release/ApexMene/meetily?include_prereleases&style=flat-square&color=1f2023&labelColor=151618&label=release" alt="Release" /></a>
    <img src="https://img.shields.io/badge/platform-Windows%20(NSIS)-1f2023?style=flat-square&labelColor=151618" alt="Windows" />
    <img src="https://img.shields.io/badge/processing-local-1f2023?style=flat-square&labelColor=151618" alt="Local processing" />
    <img src="https://img.shields.io/badge/GPU-not%20required%20(Parakeet%20int8)-1f2023?style=flat-square&labelColor=151618" alt="No GPU required" />
    <img src="https://img.shields.io/badge/integrations-Notion%20%7C%20Obsidian%20%7C%20MCP-1f2023?style=flat-square&labelColor=151618" alt="Integrations" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-1f2023?style=flat-square&labelColor=151618" alt="MIT License" /></a>
  </p>
  <p>
    <a href="https://github.com/ApexMene/meetily/releases"><strong>Download</strong></a> |
    <a href="#interface"><strong>Interface</strong></a> |
    <a href="#capabilities"><strong>Capabilities</strong></a> |
    <a href="#3-notion-obsidian-and-mcp"><strong>Notion &amp; Obsidian</strong></a> |
    <a href="mcp-server/README.md"><strong>Local MCP</strong></a> |
    <a href="DESIGN.md"><strong>Design System</strong></a>
  </p>
</div>

---

## Interface

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/screenshots/overview-dark.png" />
    <source media="(prefers-color-scheme: light)" srcset="docs/screenshots/overview-light.png" />
    <img src="docs/screenshots/overview-dark.png" alt="Meetily Overview" width="100%" />
  </picture>
</p>

### Screenshots

| Linear Dark | Neutral Light |
| :---: | :---: |
| ![Meetily Overview - Linear Dark](docs/screenshots/overview-dark.png)<br/>**Overview (Linear Dark)** · Weekly stats, last 14 days and audio devices | ![Meetily Overview - Neutral Light](docs/screenshots/overview-light.png)<br/>**Overview (Neutral Light)** · Light theme |
| ![Meetily Settings - Linear Dark](docs/screenshots/settings-dark.png)<br/>**Settings & Obsidian Vault (Dark)** · Notifications, recordings folder, Obsidian vault | ![Meetily Settings - Neutral Light](docs/screenshots/settings-light.png)<br/>**Settings & Obsidian Vault (Light)** · Settings tabs and theme switch |
| ![Meetily Calendar - Linear Dark](docs/screenshots/calendar-dark.png)<br/>**Calendar View (Linear Dark)** · Meetings by week or month | ![Meetily Tasks - Linear Dark](docs/screenshots/tasks-dark.png)<br/>**Action Items Hub (Linear Dark)** · Action items from every meeting, synced to Notion or Obsidian |

> [!NOTE]
> Recording, transcription, voice recognition, learned corrections and `Ctrl+Alt+R` dictation all run on your PC. No bot joins the call.

---

## How it differs from a meeting bot

| | Meetily | Cloud meeting bots |
| :--- | :--- | :--- |
| Speech-to-text | On your PC (Parakeet v3 Ultra, Whisper or your own ONNX model) | On the vendor's servers |
| In the call | Nothing joins: it records the system audio and your microphone | A bot joins every call |
| Who spoke | `You` / `Others` live, the Teams active speaker, and voices you named once | Diarization after the call, in the cloud |
| After the meeting | Continue recording, merge meetings, cut parts, fix lines and speakers | Usually not possible |
| Dictation | `Ctrl+Alt+R` in any app, with your glossary and snippets | Not included |
| Privacy | Offline; can hide its windows from screen sharing and screenshots | Audio uploaded |
| Notes | Notion, an Obsidian vault or `.md` files | The vendor's workspace |
| AI tools | Local read-only MCP server | Paid API or webhooks |

---

## Capabilities

### 1. Recording and live transcription

Transcription runs locally with Parakeet v3 Ultra (`parakeet-tdt-0.6b-v3-ultra-onnx`) or Parakeet v3. The quantized int8 build of Parakeet v3 Ultra (`parakeet-tdt-0.6b-v3-ultra-onnx-int8`) keeps up live on the CPU, so no GPU is needed.

Model lineage: [NVIDIA parakeet-tdt-0.6b-v3](https://huggingface.co/nvidia/parakeet-tdt-0.6b-v3) → [moondream/parakeet-ultra](https://huggingface.co/moondream/parakeet-ultra) (post-trained, same architecture) → [Olicorne/parakeet-tdt-0.6b-v3-ultra-onnx](https://huggingface.co/Olicorne/parakeet-tdt-0.6b-v3-ultra-onnx) (ONNX, `int8/` variant). All three are CC BY 4.0. Local Whisper and custom Hugging Face or ONNX models work too.

While you talk, each line shows `You` (microphone) or `Others` (computer audio). On Teams for Windows the name of the colleague who is speaking comes from the active-speaker indicator. On Meet, Zoom or a meeting room, voices you have already named are recognised by their voiceprint.

Press `Ctrl+M`, or click `Bookmark`, to mark a decision or a number in the live transcript; the summary gives it priority. Right-click a line to tag it as important, or select a few words to tag only those. Tags are saved in the text as `[IMPORTANT]` or `[IMPORTANT: words]` and the clean-up, the summary and the Notion agent all read them.

#### Voice recognition

Turn it on in `Settings -> Transcription -> Voice recognition`. After the meeting, pyannote segmentation-3.0 cuts the computer audio into turns of one voice, also where people overlap, and WeSpeaker voiceprints group the turns by person. Short turns (down to 0.3 s) go to the closest voice, so quick replies are attributed too, but they never create a new person.

Name a voice once in `Meeting details -> Speakers…` (`Other 2` becomes `Anna Rossi`) and Meetily recognises that person in later meetings, live and after the call. A line with two voices shows both (`Anna Rossi + Marco Bianchi`), and a line where you and a remote participant both speak shows `You + Anna Rossi` (or `You + Others`). The transcript, the Obsidian export, copy and the AI prompts use the names.

Click a voice in `Speakers…` to jump to its first line; click a name in the transcript to jump to the next line by the same speaker. When you give a voice a name that is already taken, by another voice of the same meeting or by a voice from earlier meetings that sounds different, Meetily asks whether it is the same person. `Same person` merges the two voices; `Different person` asks you to add a detail (`Marco Rossi`, `Marco (Sales)`), so two people with the same first name never share a voiceprint.

The same settings card has four optional values: how alike two parts of speech must be to count as one person (default 0.35), the minimum speech per voice (10 s; less joins the closest voice), the most voices in a meeting (empty means automatic), and the path of a different ONNX speaker model. Named voices are kept per model. The models are about 32 MB, download on first use and run on this PC.

#### Corrections and fixes

Select a misheard word, right-click `Correct…` and type the right one (`scelto` → `shift`). Meetily fixes the line and remembers the words around it, so on new lines the correction only applies when the topic matches and an ordinary `scelto` stays `scelto`. You can also set a correction to `Always`. The list is in `Settings -> Transcription -> Glossary`.

In Meeting details you can right-click a saved line to tag it, correct a word or `Change speaker…`, including on your own microphone lines.

#### Around the recording

- `Settings -> General -> Privacy` keeps Meetily's windows out of Teams and Zoom screen sharing, screenshots and recordings.
- `Settings -> General -> Automatic Meetings` starts recording when Teams, Zoom or a browser call opens the microphone, shows a small timer with a stop button, adds a global start/stop shortcut, and can delete old audio while keeping transcripts and summaries.
- The Overview lets you pick the microphone and the system audio device before you start.
- A guard warns when a channel goes silent, marks gaps when a device changes, and saves the audio in checkpoints so a crash does not lose the meeting.

#### Dictation

Press `Ctrl+Alt+R` in any app to dictate with your meeting model. The text goes through your glossary, corrections and snippets and is pasted at the cursor. Tap to start and tap again to paste, hold to talk and release to paste, or tap twice quickly to cancel; your clipboard is put back afterwards. Shortcut, snippets and history are in `Settings -> General -> Dictation`.

### 2. Finding, editing and replaying meetings

The sidebar groups meetings by `Today`, `Yesterday`, `Previous 7 days`, `Previous 30 days` and month, so a renamed call keeps its date. `List | Calendar` in the Overview switches to a week or month calendar.

From the Overview you can ask a question across all your meetings with the AI provider you set up (Claude Code, Claude, Ollama, OpenAI, Groq or OpenRouter). Answers cite `[MM:SS]` moments you can click.

You can continue recording into a saved meeting, Ctrl+click meetings in the sidebar to merge the parts of one session, or cut an off-topic part from both transcript and audio.

Click a `[MM:SS]` timestamp to play the audio from there (`1x` to `2x`). Search inside a transcript highlights the matches, and the title can be renamed from the bar at the top.

### 3. Notion, Obsidian and MCP

Use one, or several:

- `/tasks` collects the action items of every summary in one list, with checkboxes, `Sync to Notion` / `Open in Notion` and `Export Obsidian Tasks`.
- Set your vault path in `Settings -> General` to export a meeting as `YYYY-MM-DD <Title>.md` with YAML frontmatter, or turn on auto-save to write the note each time a summary finishes.
- Notion sync sends summaries and action items to your workspace.
- The local MCP server gives Claude Code, Antigravity, Cursor or any MCP client read-only access to the meetings database.

### 4. Architecture

```mermaid
%%{init: {
  'theme': 'base',
  'themeVariables': {
    'background': '#151618',
    'primaryColor': '#1a1b1d',
    'primaryTextColor': '#e6e7eb',
    'primaryBorderColor': '#28292d',
    'lineColor': '#52525b',
    'secondaryColor': '#1f2023',
    'tertiaryColor': '#151618',
    'fontFamily': 'Inter, Segoe UI, system-ui, sans-serif'
  }
}}%%
flowchart LR
  classDef capture fill:#1f2023,stroke:#e5484d,stroke-width:1.5px,color:#e6e7eb
  classDef engine fill:#1a1b1d,stroke:#28292d,stroke-width:1px,color:#e6e7eb
  classDef store fill:#151618,stroke:#3f3f46,stroke-width:1.5px,color:#f4f4f6
  classDef surface fill:#1a1b1d,stroke:#28292d,stroke-width:1px,color:#e6e7eb

  A["Mic + System Audio"]:::capture --> B["Rust Audio Pipeline + Guard"]:::engine
  B --> C["Local ASR (Parakeet v3 Ultra / Whisper)"]:::engine
  B --> D["Speaker Attribution + Voiceprint"]:::engine
  C --> E[("Local SQLite + Audio Folder")]:::store
  D --> E
  E --> F["Desktop UI (Tauri + Next.js)"]:::surface
  E --> G["Local MCP Server (stdio JSON-RPC)"]:::surface
  F --> H["Obsidian Vault | Notion | Markdown"]:::surface
  G --> I["Claude Code | Antigravity | Cursor"]:::surface
```


---

## Local MCP server

The server is a single Python 3 file that uses only the standard library and reads your local Meetily database:

```json
{
  "mcpServers": {
    "meetily": {
      "command": "python3",
      "args": ["/path/to/meetily/mcp-server/meetily_mcp.py"]
    }
  }
}
```

Read-only tools: `list_meetings`, `get_meeting`, `search_transcripts`, `get_meeting_stats`, `export_meeting_markdown`.
[`mcp-server/README.md`](mcp-server/README.md) explains `MEETILY_DB_PATH` and the WSL/Windows setup.

---

## Keyboard shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl + K` / `Cmd + K` | Command palette: open a meeting, start recording, switch theme |
| `Ctrl + Click` (sidebar) | Select meetings to merge |
| `Ctrl + M` / `Cmd + M` | Bookmark the current moment while recording |
| `Ctrl + Alt + R` | Dictate in any app (tap to toggle, hold to talk, quick second tap to cancel; change it in `Settings -> General -> Dictation`) |
| Your own shortcut | Start or stop a meeting recording from any app (`Settings -> General -> Automatic Meetings`) |
| Right click (live line) | Tag the line, or the selected words, as important |
| Right click (saved line) | Tag as important, add a correction (`Correct…`) or change speaker |
| `Enter` / `Esc` (title) | Save or cancel the new title in Meeting details |

---

## Installation (Windows)

1. Download the latest installer (`meetily_<version>_x64-setup.exe`) from [GitHub Releases](https://github.com/ApexMene/meetily/releases).
2. Run it, then pick your audio devices in the Overview.
3. Updates arrive through the built-in updater.

Local builds, release workflows and fork details are in [`FORK.md`](FORK.md) and [`docs/fork/meeting-edit.md`](docs/fork/meeting-edit.md).

---

## Maintainer and credits

- Maintainer: [Gianluca Meneghetti (@ApexMene)](https://github.com/ApexMene)
- Thanks to [@LeoRock-13](https://github.com/LeoRock-13) and [@AlessandroKuz](https://github.com/AlessandroKuz)
- Forked from [Zackriya-Solutions/meetily](https://github.com/Zackriya-Solutions/meetily), MIT [license](LICENSE)
