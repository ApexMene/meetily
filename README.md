<div align="center">
  <img src="docs/screenshots/meetily-icon.png" width="96" height="96" alt="Meetily" />
  <h1>Meetily</h1>
  <p>Local-first meeting recorder, live transcription, and structured notes — redesigned with a Linear-inspired interface.</p>
  <p>
    <a href="https://github.com/ApexMene/meetily/releases"><strong>Releases</strong></a> ·
    <a href="DESIGN.md"><strong>Design System</strong></a> ·
    <a href="FORK.md"><strong>Fork Guide</strong></a> ·
    <a href="docs/fork/meeting-edit.md"><strong>Meeting Edit Docs</strong></a>
  </p>
</div>

---

## Interface

<p align="center">
  <img src="docs/screenshots/overview-dark.png" alt="Meetily Overview — Linear Dark" width="100%" />
</p>

<p align="center">
  <img src="docs/screenshots/settings-dark.png" alt="Meetily Settings — Linear Dark" width="100%" />
</p>

---

## Highlights (ApexMene Fork)

- **Linear-inspired UI/UX (Dark & Light)** — Monochrome graphite dark mode (`#151618` / `#1a1b1d` / `#1f2023`) and crisp neutral light mode, `Instrument Sans` + `JetBrains Mono` (`tabular-nums`) for timecodes and metrics, collapsible sidebar with hover-morph app mark, and an Overview dashboard with weekly/monthly stats and quick capture.
- **Continue Recording, Merge & Trim** — Resume recording directly into an existing meeting (concatenating audio via FFmpeg and merging `speakers.json`), Ctrl+click multiple meetings in the sidebar to merge them on a continuous timeline, or remove off-topic segments from both transcript and audio.
- **100% Local Audio & Live Transcription** — Captures microphone and system audio locally with Whisper, Parakeet, or custom Hugging Face / local models.
- **Speaker Attribution & Diarization** — Automatic `[mic]` / `[system]` tags stored in SQLite, optional Teams active-speaker reader on Windows, and ONNX voiceprint clustering.
- **Glossary & Uncertain Values** — Custom domain terms fed to the transcription engine; post-meeting second-opinion cross-check marks disputed numbers, versions, IPs, and dates with `(?)`.
- **Recording Guard** — Silent-channel alerts, hardware swap gap markers, and crash-safe atomic audio checkpoints with automatic recovery.
- **Built-in Local MCP Server** ([`mcp-server/meetily_mcp.py`](mcp-server/meetily_mcp.py)) — Zero-dependency Python 3 MCP server (`stdio`, JSON-RPC 2.0) that gives Claude Code, Antigravity, Cursor, or any MCP client read-only access to your local SQLite database (`list_meetings`, `get_meeting`, `search_transcripts`, `get_meeting_stats`, `export_meeting_markdown`). No cloud, no hosting required.
- **Post-Meeting Automation & Notion** — Optional automatic meeting detection, post-meeting re-transcription, Claude Code cleanup & summary provider (with task owners, deadlines, and quote evidence), and direct Notion sync.

---

## Local MCP Server

Connect Claude Code, Antigravity, or Cursor directly to your local Meetily meetings (zero hosting, zero external dependencies):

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

See [`mcp-server/README.md`](mcp-server/README.md) for all tools and `MEETILY_DB_PATH` configuration.

---

## Installation (Windows)

Download the latest signed NSIS installer (`meetily_<version>_x64-setup.exe`) from [GitHub Releases](https://github.com/ApexMene/meetily/releases). Subsequent updates are delivered automatically via the fork updater.

For local builds, release workflows, and upstream sync rules, see [FORK.md](FORK.md).

---

## Contributors

- **[Gianluca Meneghetti (@ApexMene)](https://github.com/ApexMene)** — Fork maintainer, UI/UX Linear redesign, Continue recording, local MCP server, Notion & post-meeting workflow
- **[Leonardo Rocca (@LeoRock-13)](https://github.com/LeoRock-13/meetily)** — Core fork architecture, custom models, Claude Code provider, meeting automation, merge/trim, recording guard & Windows release pipeline
- **[Alessandro Kuz (@AlessandroKuz)](https://github.com/AlessandroKuz)** — Product ideas, testing & feature design (Continue recording, transcript aggregation)

## Credits

Forked from [Zackriya-Solutions/meetily](https://github.com/Zackriya-Solutions/meetily) and [LeoRock-13/meetily](https://github.com/LeoRock-13/meetily). Licensed under MIT.
