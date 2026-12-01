# Meetily — Design System (`DESIGN.md`)

## Direction (Unslop + Impeccable)
- **Product**: Local-first meeting recorder with live transcription and structured notes for people in calls all day.
- **Character**: Calm, exact, editorial.
- **World**: Studio notebook & broadcast desk — warm editorial paper in Light mode, graphite studio console in Dark mode.
- **Moments**:
  1. The **Recording Dock** — compact tactile transport bar with tabular mono timecode, live vermilion tally dot, and restrained acoustic level bars.
  2. The **Meeting Workspace** — two-pane split with aligned mono timestamps + subtle `[mic]`/`[system]` speaker tags on the left and a calm editorial notes canvas on the right.
- **Signature**: Tabular mono timecodes (`JetBrains Mono`) and the crisp vermilion studio tally dot for active recording.

## Surface Modes
- **Operate**: Sidebar, Recording Dock, Settings, Toolbars — scanability, 4px rhythm, quiet chrome, zero decoration.
- **Read**: Live Transcript & Meeting Notes — generous measure (65–75ch), calm contrast, zero competing borders.

## Neutral Ramps

### Light — Warm Editorial Paper
| Token | Value | Role |
|---|---|---|
| `--surface-sidebar` | `#f2efe9` | Deepest chrome (sidebar) |
| `--background` | `#f7f4ee` | Page canvas |
| `--card` | `#fdfbf7` | Raised workspace / editor / popover |
| `--surface-raised` | `#ebe6dc` | Active row, hover surface, inputs |
| `--border` | `rgba(31, 27, 22, 0.09)` | Quiet hairlines |
| `--foreground` | `#1f1b16` | Primary ink |
| `--text-secondary` | `#5e554a` | Secondary copy |
| `--muted-foreground` | `#7b7266` | Meta, timestamps, muted icons |
| `--rec` | `#c93b2b` | Studio tally / recording accent |

### Dark — Graphite Studio Desk
| Token | Value | Role |
|---|---|---|
| `--surface-sidebar` | `#0f0f10` | Deepest chrome (sidebar) |
| `--background` | `#141415` | Page canvas |
| `--card` | `#19191b` | Raised workspace / editor / popover |
| `--surface-raised` | `#232325` | Active row, hover surface, inputs |
| `--border` | `rgba(237, 237, 237, 0.09)` | Quiet hairlines |
| `--foreground` | `#ededed` | Primary ink |
| `--text-secondary` | `#a1a1a6` | Secondary copy |
| `--muted-foreground` | `#85858b` | Meta, timestamps, muted icons |
| `--rec` | `#e5484d` | Studio tally / recording accent |

## Typography
- **Interface**: `Instrument Sans` (400, 500, 600) — sentence case everywhere, zero uppercase tracked kickers.
- **Mono**: `JetBrains Mono` (400, 500) — strictly for timecodes, durations, counts, and keyboard shortcuts (`tabular-nums`).

## Spacing, Radius & Motion
- **Grid**: 4px scale (`4, 8, 12, 16, 20, 24, 32`). Sidebar 256px (64px collapsed), nav rows 34px, gap 2px.
- **Radius**: Small controls `6px`, rows/inputs/buttons `8px`, cards `12px`, panels/dock `16px`. Nested radius = outer - padding.
- **Motion**: Single curve `cubic-bezier(0.22, 1, 0.36, 1)`, 150ms feedback / 220ms menus. Named properties only (`transition-colors`, `transition-[transform,opacity]`). Zero decorative pulse/glow.
