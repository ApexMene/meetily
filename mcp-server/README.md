# Meetily Local MCP Server

Zero-dependency Python 3 MCP server (`stdio`, JSON-RPC 2.0) that exposes your local Meetily SQLite database (`meeting_minutes.sqlite`) in read-only mode to Claude Code, Antigravity, Cursor, or any MCP client.

## Tools

| Tool | Description |
|---|---|
| `list_meetings` | List meetings ordered by most recent (with optional title filter and segment/summary counts) |
| `get_meeting` | Get full meeting metadata, latest summary, and timestamped transcript with `[mic]`/`[system]` speaker tags |
| `search_transcripts` | Full-text search across all saved meeting transcripts |
| `get_meeting_stats` | Counts for last 7 days, last 30 days, total meetings, and total transcript segments |
| `export_meeting_markdown` | Export a meeting (summary + formatted transcript) as clean Markdown |

## Setup

### Claude Code / Cursor / Antigravity (`mcpServers`)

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

The server auto-discovers `meeting_minutes.sqlite` on Windows, WSL (`/mnt/c/Users/*/AppData/Roaming/com.meetily.ai/`), macOS, and Linux. To override the path explicitly, set `MEETILY_DB_PATH`.
