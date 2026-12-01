#!/usr/bin/env python3
"""
Meetily Local MCP Server (Model Context Protocol over stdio, JSON-RPC 2.0).
Zero external dependencies — uses Python 3 standard library + sqlite3.

Gives Claude Code, Antigravity, Cursor, and any MCP client read-only access
to your local Meetily SQLite database (`meeting_minutes.sqlite`):
  - list_meetings
  - get_meeting
  - search_transcripts
  - get_meeting_stats
  - export_meeting_markdown
"""

from __future__ import annotations

import datetime as dt
import json
import os
import sqlite3
import sys
from pathlib import Path
from typing import Any

PROTOCOL_VERSION = "2024-11-05"
SERVER_INFO = {"name": "meetily-mcp", "version": "0.1.0"}


def resolve_db_path() -> Path:
    env_path = os.environ.get("MEETILY_DB_PATH")
    if env_path:
        return Path(env_path).expanduser()

    candidates: list[Path] = []
    home = Path.home()

    # Windows native
    appdata = os.environ.get("APPDATA")
    if appdata:
        candidates.append(Path(appdata) / "com.meetily.ai" / "meeting_minutes.sqlite")
        candidates.append(Path(appdata) / "meetily" / "meeting_minutes.sqlite")

    # WSL -> Windows Roaming AppData
    mnt_users = Path("/mnt/c/Users")
    if mnt_users.is_dir():
        for user_dir in mnt_users.iterdir():
            for app_dir in ("com.meetily.ai", "meetily"):
                p = user_dir / "AppData" / "Roaming" / app_dir / "meeting_minutes.sqlite"
                if p.is_file():
                    candidates.append(p)

    # macOS & Linux
    candidates.extend([
        home / "Library" / "Application Support" / "com.meetily.ai" / "meeting_minutes.sqlite",
        home / ".local" / "share" / "com.meetily.ai" / "meeting_minutes.sqlite",
        home / ".config" / "com.meetily.ai" / "meeting_minutes.sqlite",
    ])

    for path in candidates:
        if path.is_file():
            return path
    return candidates[0] if candidates else Path("meeting_minutes.sqlite")


def connect_db() -> sqlite3.Connection:
    db_path = resolve_db_path()
    if not db_path.is_file():
        raise FileNotFoundError(
            f"Meetily database not found at {db_path}. Set MEETILY_DB_PATH to your meeting_minutes.sqlite."
        )
    # Try standard read-only first; fall back to immutable=1 for WSL /mnt/c/ (9p/DrvFs) WAL compatibility.
    for uri in (f"file:{db_path}?mode=ro", f"file:{db_path}?mode=ro&immutable=1"):
        conn = sqlite3.connect(uri, uri=True)
        conn.row_factory = sqlite3.Row
        try:
            conn.execute("SELECT 1 FROM sqlite_master LIMIT 1").fetchone()
            return conn
        except sqlite3.OperationalError:
            conn.close()
    raise sqlite3.OperationalError(f"Could not open Meetily database at {db_path}")


def fmt_clock(seconds: float | None) -> str:
    if seconds is None:
        return "--:--"
    total = max(0, int(seconds))
    m, s = divmod(total, 60)
    h, m = divmod(m, 60)
    return f"{h:02d}:{m:02d}:{s:02d}" if h else f"{m:02d}:{s:02d}"


def tool_list_meetings(args: dict[str, Any]) -> dict[str, Any]:
    limit = max(1, min(int(args.get("limit", 25)), 200))
    query = (args.get("query") or "").strip().lower()
    with connect_db() as conn:
        if query:
            rows = conn.execute(
                """
                SELECT m.id, m.title, m.created_at, m.updated_at,
                       (SELECT COUNT(*) FROM transcripts t WHERE t.meeting_id = m.id) AS segment_count,
                       EXISTS(SELECT 1 FROM summary_processes sp WHERE sp.meeting_id = m.id AND sp.result IS NOT NULL) AS has_summary
                FROM meetings m
                WHERE LOWER(m.title) LIKE ?
                ORDER BY m.created_at DESC
                LIMIT ?
                """,
                (f"%{query}%", limit),
            ).fetchall()
        else:
            rows = conn.execute(
                """
                SELECT m.id, m.title, m.created_at, m.updated_at,
                       (SELECT COUNT(*) FROM transcripts t WHERE t.meeting_id = m.id) AS segment_count,
                       EXISTS(SELECT 1 FROM summary_processes sp WHERE sp.meeting_id = m.id AND sp.result IS NOT NULL) AS has_summary
                FROM meetings m
                ORDER BY m.created_at DESC
                LIMIT ?
                """,
                (limit,),
            ).fetchall()
    return {"meetings": [dict(r) for r in rows], "count": len(rows)}


def tool_get_meeting(args: dict[str, Any]) -> dict[str, Any]:
    meeting_id = str(args.get("meeting_id") or "").strip()
    if not meeting_id:
        raise ValueError("meeting_id is required")
    include_transcript = bool(args.get("include_transcript", True))
    with connect_db() as conn:
        meeting = conn.execute(
            "SELECT id, title, created_at, updated_at, folder_path FROM meetings WHERE id = ?",
            (meeting_id,),
        ).fetchone()
        if not meeting:
            raise ValueError(f"Meeting not found: {meeting_id}")

        summary_row = conn.execute(
            "SELECT status, result, updated_at FROM summary_processes WHERE meeting_id = ? ORDER BY updated_at DESC LIMIT 1",
            (meeting_id,),
        ).fetchone()

        result: dict[str, Any] = {
            "meeting": dict(meeting),
            "summary": dict(summary_row) if summary_row else None,
        }

        if include_transcript:
            cols = {r[1] for r in conn.execute("PRAGMA table_info(transcripts)").fetchall()}
            speaker_col = "speaker" if "speaker" in cols else "NULL AS speaker"
            segs = conn.execute(
                f"""
                SELECT id, transcript, timestamp, {speaker_col}, audio_start_time, audio_end_time
                FROM transcripts
                WHERE meeting_id = ?
                ORDER BY audio_start_time, timestamp
                """,
                (meeting_id,),
            ).fetchall()
            result["transcript"] = [
                {
                    "id": s["id"],
                    "time": fmt_clock(s["audio_start_time"]),
                    "speaker": s["speaker"],
                    "text": s["transcript"],
                }
                for s in segs
            ]
    return result


def tool_search_transcripts(args: dict[str, Any]) -> dict[str, Any]:
    query = str(args.get("query") or "").strip()
    if not query:
        raise ValueError("query is required")
    limit = max(1, min(int(args.get("limit", 30)), 100))
    with connect_db() as conn:
        rows = conn.execute(
            """
            SELECT m.id AS meeting_id, m.title AS meeting_title, m.created_at,
                   t.transcript, t.audio_start_time
            FROM transcripts t
            JOIN meetings m ON m.id = t.meeting_id
            WHERE LOWER(t.transcript) LIKE ?
            ORDER BY m.created_at DESC, t.audio_start_time ASC
            LIMIT ?
            """,
            (f"%{query.lower()}%", limit),
        ).fetchall()
    return {
        "query": query,
        "matches": [
            {
                "meeting_id": r["meeting_id"],
                "meeting_title": r["meeting_title"],
                "created_at": r["created_at"],
                "time": fmt_clock(r["audio_start_time"]),
                "text": r["transcript"],
            }
            for r in rows
        ],
    }


def tool_get_meeting_stats(_: dict[str, Any]) -> dict[str, Any]:
    now = dt.datetime.now(dt.timezone.utc)
    week_ago = (now - dt.timedelta(days=7)).isoformat()
    month_ago = (now - dt.timedelta(days=30)).isoformat()
    with connect_db() as conn:
        total = conn.execute("SELECT COUNT(*) FROM meetings").fetchone()[0]
        this_week = conn.execute("SELECT COUNT(*) FROM meetings WHERE created_at >= ?", (week_ago,)).fetchone()[0]
        this_month = conn.execute("SELECT COUNT(*) FROM meetings WHERE created_at >= ?", (month_ago,)).fetchone()[0]
        total_segments = conn.execute("SELECT COUNT(*) FROM transcripts").fetchone()[0]
    return {
        "db_path": str(resolve_db_path()),
        "total_meetings": total,
        "meetings_last_7_days": this_week,
        "meetings_last_30_days": this_month,
        "total_transcript_segments": total_segments,
    }


def tool_export_meeting_markdown(args: dict[str, Any]) -> dict[str, Any]:
    data = tool_get_meeting({"meeting_id": args.get("meeting_id"), "include_transcript": True})
    m = data["meeting"]
    lines = [f"# {m['title']}", "", f"- **Date**: {m['created_at']}", f"- **ID**: `{m['id']}`", ""]
    if data.get("summary") and data["summary"].get("result"):
        lines.extend(["## Summary", "", str(data["summary"]["result"]), ""])
    lines.extend(["## Transcript", ""])
    for seg in data.get("transcript", []):
        who = f" **[{seg['speaker']}]**" if seg.get("speaker") else ""
        lines.append(f"- `{seg['time']}`{who} {seg['text']}")
    return {"markdown": "\n".join(lines)}


TOOLS = [
    {
        "name": "list_meetings",
        "description": "List saved Meetily meetings ordered by most recent, with optional title search.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "limit": {"type": "integer", "description": "Maximum meetings to return (default 25)."},
                "query": {"type": "string", "description": "Optional substring filter on meeting title."},
            },
        },
    },
    {
        "name": "get_meeting",
        "description": "Fetch full metadata, summary, and timestamped transcript (with speaker tags) for a Meetily meeting.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "meeting_id": {"type": "string", "description": "The meeting ID (from list_meetings)."},
                "include_transcript": {"type": "boolean", "description": "Include transcript segments (default true)."},
            },
            "required": ["meeting_id"],
        },
    },
    {
        "name": "search_transcripts",
        "description": "Search across all Meetily meeting transcripts for a keyword or phrase.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "Keyword or phrase to search for."},
                "limit": {"type": "integer", "description": "Maximum matching segments (default 30)."},
            },
            "required": ["query"],
        },
    },
    {
        "name": "get_meeting_stats",
        "description": "Return meeting counts (last 7 days, last 30 days, total) and transcript segment count.",
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "export_meeting_markdown",
        "description": "Export a Meetily meeting (summary + timestamped transcript) as clean Markdown.",
        "inputSchema": {
            "type": "object",
            "properties": {
                "meeting_id": {"type": "string", "description": "The meeting ID to export."},
            },
            "required": ["meeting_id"],
        },
    },
]

HANDLERS = {
    "list_meetings": tool_list_meetings,
    "get_meeting": tool_get_meeting,
    "search_transcripts": tool_search_transcripts,
    "get_meeting_stats": tool_get_meeting_stats,
    "export_meeting_markdown": tool_export_meeting_markdown,
}


def send(msg: dict[str, Any]) -> None:
    sys.stdout.write(json.dumps(msg, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def handle_request(req: dict[str, Any]) -> None:
    req_id = req.get("id")
    method = req.get("method")
    params = req.get("params") or {}

    if method == "initialize":
        send({
            "jsonrpc": "2.0",
            "id": req_id,
            "result": {
                "protocolVersion": PROTOCOL_VERSION,
                "capabilities": {"tools": {}},
                "serverInfo": SERVER_INFO,
            },
        })
    elif method == "notifications/initialized":
        return
    elif method == "tools/list":
        send({"jsonrpc": "2.0", "id": req_id, "result": {"tools": TOOLS}})
    elif method == "tools/call":
        name = params.get("name")
        args = params.get("arguments") or {}
        handler = HANDLERS.get(name)
        if not handler:
            send({
                "jsonrpc": "2.0",
                "id": req_id,
                "error": {"code": -32601, "message": f"Unknown tool: {name}"},
            })
            return
        try:
            payload = handler(args)
            send({
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": json.dumps(payload, ensure_ascii=False, indent=2)}],
                    "isError": False,
                },
            })
        except Exception as exc:
            send({
                "jsonrpc": "2.0",
                "id": req_id,
                "result": {
                    "content": [{"type": "text", "text": f"Error: {exc}"}],
                    "isError": True,
                },
            })
    elif req_id is not None:
        send({
            "jsonrpc": "2.0",
            "id": req_id,
            "error": {"code": -32601, "message": f"Method not found: {method}"},
        })


def main() -> None:
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except json.JSONDecodeError:
            continue
        handle_request(req)


if __name__ == "__main__":
    main()
