# Product

<!-- impeccable:product-schema 1 -->

## Platform

web (the product site); the product itself is a Tauri desktop app.

## Stack

Product site: static HTML/CSS/JS with no build step, in `site/`, deployed by GitHub Actions to GitHub Pages at `https://apexmene.github.io/meetily/`. Constraints from the user: static only (no backend, database or server-side API), free GitHub Pages hosting, public repo.

## Users

- Visitors the maintainer sends to the site: people who might install the app on Windows and want to see what it does first.
- Portfolio readers: people evaluating the maintainer's work, who land on the site from the maintainer's portfolio.

## Product Purpose

Meetily records meetings (microphone + system audio), transcribes them on the user's PC, recognises who spoke, and writes summaries and action items to Notion, an Obsidian vault or Markdown. The product site exists to show what the fork does (promotion) and to serve as the portfolio link, then let a visitor download and install it.

## Positioning

Nothing joins the call: Meetily records system audio and the microphone locally, and speech-to-text and voice recognition run on the PC. Cloud meeting bots join every call and upload the audio.

## Operating Context

Windows desktop, in Teams, Zoom, Meet or meeting-room calls. Notes land in Notion, Obsidian or `.md` files; a local read-only MCP server exposes the meetings to AI tools (Claude Code, Antigravity, Cursor).

## Capabilities and Constraints

Confirmed in README.md and docs/fork/*.md:
- Local transcription: Parakeet v3 Ultra, Parakeet v3, Whisper, custom Hugging Face/ONNX models.
- Live `You` / `Others` speaker labels; Teams active-speaker names; voiceprints (pyannote + WeSpeaker, ~32 MB models, on device).
- Bookmarks (`Ctrl+M`), important tags, corrections glossary, dictation in any app (`Ctrl+Alt+R`).
- Continue recording, merge meetings, cut parts from transcript and audio, click-to-play timestamps.
- Ask across all meetings with the configured AI provider (Claude Code, Claude, Ollama, OpenAI, Groq, OpenRouter).
- Automatic meetings, recording guard with checkpoints, hide windows from screen sharing.
- Calendar feeds (iCalendar, Notion meeting cards).
- Releases: Windows NSIS installer published on GitHub Releases with a built-in updater. Linux AppImage/deb are built by the workflow but not yet in a published release; the site must show only assets that exist.
- Summaries use the configured provider, which may be cloud: do not claim everything runs offline.

## Brand Commitments

- Name "Meetily"; this is a fork of Zackriya-Solutions/meetily (MIT). The site must state that it is an independent fork and credit upstream; it must not read as the official meetily.ai site.
- Maintainer as already public in README: Gianluca Meneghetti (@ApexMene). Thanks to @LeoRock-13 and @AlessandroKuz.
- The site must use the same visual style as the app (the user's binding constraint). The app's look is in `frontend/src/app/globals.css`.
- Site language: English.

## Evidence on Hand

- Screenshots in `docs/screenshots/` (overview light/dark, calendar dark, tasks dark, settings light/dark; meeting data is synthetic demo content). Settings shots show a local Windows path; prefer the others.
- App icon `docs/screenshots/meetily-icon.png`, `frontend/public/logo.png`.
- No testimonials, user counts, benchmarks or press exist. Do not invent any.

## Product Principles

1. Show the app doing its job; real screenshots over claims.
2. Be exact about what is local and what depends on a chosen provider.
3. Honest about the fork: credit upstream, link source and license.
4. Download must always work: fall back to the Releases page.
