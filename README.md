<div align="center">
  <img src="docs/screenshots/meetily-icon.png" width="92" height="92" alt="Meetily" />
  <h1>Meetily</h1>
  <p><strong>Local-first meeting recorder, live transcription, and structured notes.</strong><br/>100% offline audio &amp; speech-to-text, Notion &amp; Obsidian native workflows, built-in local MCP server, and a Linear-inspired interface.</p>
  <p>
    <a href="https://github.com/ApexMene/meetily/releases"><img src="https://img.shields.io/github/v/release/ApexMene/meetily?include_prereleases&style=flat-square&color=1f2023&labelColor=151618&label=release" alt="Release" /></a>
    <img src="https://img.shields.io/badge/platform-Windows%20(NSIS)-1f2023?style=flat-square&labelColor=151618" alt="Windows" />
    <img src="https://img.shields.io/badge/processing-100%25%20Local-1f2023?style=flat-square&labelColor=151618" alt="100% Local" />
    <img src="https://img.shields.io/badge/integrations-Notion%20%7C%20Obsidian%20%7C%20MCP-1f2023?style=flat-square&labelColor=151618" alt="Integrations" />
    <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-1f2023?style=flat-square&labelColor=151618" alt="MIT License" /></a>
  </p>
  <p>
    <a href="https://github.com/ApexMene/meetily/releases"><strong>Download</strong></a> |
    <a href="#interface"><strong>Interface</strong></a> |
    <a href="#capabilities"><strong>Capabilities</strong></a> |
    <a href="#knowledge-integrations-notion--obsidian--mcp"><strong>Notion &amp; Obsidian</strong></a> |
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

### Visual Tour

<table>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/overview-dark.png" alt="Meetily Overview - Linear Dark" width="100%" />
      <p align="center"><sub><strong>Overview (Linear Dark)</strong> | Weekly stats, 14-day cadence &amp; inline Capture Desk</sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/overview-light.png" alt="Meetily Overview - Neutral Light" width="100%" />
      <p align="center"><sub><strong>Overview (Neutral Light)</strong> | High-contrast monochrome light mode</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/settings-dark.png" alt="Meetily Settings - Linear Dark" width="100%" />
      <p align="center"><sub><strong>Settings &amp; Obsidian Vault (Dark)</strong> | Notifications, recordings folder &amp; Obsidian vault</sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/settings-light.png" alt="Meetily Settings - Neutral Light" width="100%" />
      <p align="center"><sub><strong>Settings &amp; Obsidian Vault (Light)</strong> | Typographic tabs &amp; instant theme toggle</sub></p>
    </td>
  </tr>
  <tr>
    <td width="50%">
      <img src="docs/screenshots/calendar-dark.png" alt="Meetily Calendar - Linear Dark" width="100%" />
      <p align="center"><sub><strong>Calendar View (Linear Dark)</strong> | Notion-style Week &amp; Month meeting timeline</sub></p>
    </td>
    <td width="50%">
      <img src="docs/screenshots/tasks-dark.png" alt="Meetily Tasks - Linear Dark" width="100%" />
      <p align="center"><sub><strong>Action Items Hub (Linear Dark)</strong> | Cross-meeting tasks with Notion &amp; Obsidian sync</sub></p>
    </td>
  </tr>
</table>

---

## Why This Edition

| Capability | Meetily (ApexMene) | Cloud Meeting Bots |
| :--- | :--- | :--- |
| **Audio & Speech-to-Text** | 100% local (Parakeet v3 Ultra / Whisper / Custom ONNX) | Uploaded to third-party servers |
| **Bot in the Call** | None (captures OS audio + mic directly) | Visible bot joins every call |
| **Speaker Attribution** | Live `You` / `Others` + Teams active speaker; local voiceprints name each remote voice, also when two overlap | Cloud diarization after call |
| **Post-Meeting Editing** | Continue recording, Merge meetings, Trim segments, Edit lines & speakers in place | Limited or unavailable |
| **Global Dictation** | Local `Ctrl+Alt+R` dictation in any app (glossary, snippets, history) | Not included |
| **Privacy** | 100% offline + optional hide from screen sharing / screenshots | Cloud audio upload |
| **Knowledge Sync** | Your choice: **Notion**, **Obsidian Vault**, or `.md` | Locked to proprietary workspace |
| **AI Agent Access** | Built-in zero-dependency **Local MCP Server** | Paid API / cloud webhooks |
| **Interface** | Linear-inspired Dark & Light UI, `Ctrl+K` palette | Web dashboard |

---

## Capabilities

### 1. Capture & Live Transcription
- **Local ASR Engines**: Runs Parakeet v3 Ultra (`parakeet-tdt-0.6b-v3-ultra-onnx`) and Parakeet v3 for real-time low-latency transcription, with full support for local Whisper and custom Hugging Face / ONNX models.
- **Live Speaker Attribution & Voiceprint Diarization**: Displays `You` (microphone) and `Others` (system audio) live as segments appear, surfaces the specific colleague's name via the Windows Teams active-speaker reader, and identifies known voices in real time on Meet, Zoom, or room audio using local WeSpeaker ONNX voiceprints.
- **Live Bookmarks (`Ctrl+M`)**: Press `Ctrl+M` (or click `Bookmark` during a call) to mark key decisions and critical numbers directly in the live transcript and prioritize them in the AI summary.
- **Tag as Important (right click)**: Right-click a live line to tag it, or select a few words to tag only those. Tags are stored in the text as `[IMPORTANT]` / `[IMPORTANT: words]`, highlighted in the transcript, and given priority by the clean-up, the summary and the Notion agent.
- **Voice Recognition with Names (local)**: Turn it on in `Settings -> Transcription -> Voice recognition`. After the meeting, pyannote segmentation-3.0 splits the computer audio into turns of one voice, also when people talk over each other, and WeSpeaker voiceprints group them. Name a voice once in `Meeting details -> Speakers…` (`Other 2` → `Anna Rossi`) and Meetily recognises that person in the next meetings, live and after the call. A line with two voices shows both (`Anna Rossi + Marco Bianchi`). The transcript, Obsidian export, copy and the AI prompts use those names. Models: about 32 MB in total, downloaded on first use, everything runs on this PC.
- **Corrections that Learn**: Select a misheard word in a transcript line, right-click `Correct…` and type the right one (`scelto` → `shift`). The line is fixed and Meetily keeps the words around it: on new lines the correction is applied only when the topic matches, so an ordinary `scelto` stays `scelto` (or set it to `Always`). Manage them in `Settings -> Transcription -> Glossary`.
- **Fix Saved Meetings in Place**: In Meeting details, right-click a line to tag it as important, correct a word, or `Change speaker…` (any name, also for your own microphone lines).
- **Hidden from Screen Sharing**: `Settings -> General -> Privacy` keeps Meetily's windows out of Teams/Zoom screen sharing, screenshots and recordings.
- **Automatic Meetings & Retention**: `Settings -> General -> Automatic Meetings` auto-starts recording when Teams, Zoom, or a browser call uses the microphone, shows a floating timer/stop bar, supports a global start/stop shortcut, and can auto-prune old audio while keeping transcripts and summaries.
- **Local Dictation (`Ctrl+Alt+R`)**: Press `Ctrl+Alt+R` in any app (hold to talk or tap to toggle, tap again immediately to cancel) to transcribe locally with your meeting model, apply your glossary and learned corrections, expand snippets, and paste at the cursor. Configure shortcut, snippets, and history in `Settings -> General -> Dictation`.
- **Inline Capture Desk**: Switch microphone and system audio devices directly from the Overview dashboard before starting a session.
- **Recording Guard**: Silent-channel alerts, hardware-swap gap markers, and crash-safe atomic audio checkpoints with automatic recovery.

### 2. Meeting Organization, Editing & Playback
- **Date-Grouped Sidebar & Notion-Style Calendar**: Sidebar automatically groups meetings by `Today`, `Yesterday`, `Previous 7 days`, `Previous 30 days`, and month so renaming a call never loses its date; toggle `List | Calendar` in Overview for full **Week** and **Month** calendar views.
- **Ask Your Meetings (Cross-Meeting Local Q&A)**: Ask questions across your entire local meeting history directly from the Overview using your configured AI provider (Claude Code, Claude, Ollama, OpenAI, Groq, OpenRouter) with clickable `[MM:SS]` citations that jump straight to that moment.
- **Continue Recording, Merge & Trim**: Resume recording directly into an existing saved meeting (FFmpeg concat + `speakers.json` merge), Ctrl+click meetings in the sidebar to merge multi-part sessions, or remove off-topic segments from both transcript and audio.
- **Synced Audio Playback & Fast Review**: Click any `[MM:SS]` transcript timestamp to jump and play local meeting audio (`1x` - `2x`), search inline inside transcripts with match highlighting, and click-to-rename titles directly in the top breadcrumb bar.

### 3. Knowledge Integrations (Notion | Obsidian | MCP)
Choose the workflow that fits your stack, or combine them:

- **Action Items Hub (`/tasks`)**: Linear-inspired *My Issues* view aggregating action items across all meeting summaries, with completion checkboxes, 1-click **Sync to Notion** / **Open in Notion**, and 1-click **Export Obsidian Tasks**.
- **Obsidian Vault (1-Click + Auto-Save)**: Configure your local vault path in `Settings -> General` to export any meeting as `YYYY-MM-DD <Title>.md` with YAML frontmatter, or enable **Auto-Save** to write notes automatically whenever a summary completes.
- **Notion Sync**: Push structured summaries and action items directly to your Notion workspace.
- **Built-in Local MCP Server**: Give Claude Code, Antigravity, Cursor, or any MCP client read-only access to your local SQLite database with zero cloud hosting and zero external dependencies.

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
  E --> F["Linear Desktop UI (Tauri + Next.js)"]:::surface
  E --> G["Local MCP Server (stdio JSON-RPC)"]:::surface
  F --> H["Obsidian Vault | Notion | Markdown"]:::surface
  G --> I["Claude Code | Antigravity | Cursor"]:::surface
```

---

## Local MCP Server

Connect any MCP-compatible AI assistant directly to your local Meetily SQLite database (Python 3 stdlib only, zero external packages, zero server hosting):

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

Exposed read-only tools: `list_meetings` | `get_meeting` | `search_transcripts` | `get_meeting_stats` | `export_meeting_markdown`.
See [`mcp-server/README.md`](mcp-server/README.md) for `MEETILY_DB_PATH` and WSL/Windows configuration.

---

## Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| `Ctrl + K` / `Cmd + K` | Open Command Palette (jump to meetings, start recording, switch theme) |
| `Ctrl + Click` (Sidebar) | Select multiple meetings to merge |
| `Ctrl + M` / `Cmd + M` | Bookmark the current moment while recording |
| `Ctrl + Alt + R` | Dictate in any app using your local model (tap to toggle, hold to talk, quick second tap to cancel; customizable in `Settings -> General -> Dictation`) |
| *Custom global shortcut* | Start or stop meeting recording from any app (configured in `Settings -> General -> Automatic Meetings`) |
| Right click (live line) | Tag the line, or the selected words, as important |
| Right click (saved line) | Tag as important, teach a glossary correction (`Correct…`), or change speaker |
| `Enter` / `Esc` (Title) | Save or cancel inline title rename in Meeting Details |

---

## Installation (Windows)

1. Download the latest NSIS installer (`meetily_<version>_x64-setup.exe`) from **[GitHub Releases](https://github.com/ApexMene/meetily/releases)**.
2. Run the installer and select your audio devices on the Overview Capture Desk.
3. Future updates are delivered automatically via the built-in updater.

For local builds, release workflows, and fork internals, see [`FORK.md`](FORK.md) and [`docs/fork/meeting-edit.md`](docs/fork/meeting-edit.md).

---

## Maintainer & Credits

- **Maintainer**: [Gianluca Meneghetti (@ApexMene)](https://github.com/ApexMene)
- **Thanks & Contributions**: [@LeoRock-13](https://github.com/LeoRock-13) | [@AlessandroKuz](https://github.com/AlessandroKuz)
- **Upstream**: Originally forked from [Zackriya-Solutions/meetily](https://github.com/Zackriya-Solutions/meetily) | Licensed under [MIT](LICENSE).
