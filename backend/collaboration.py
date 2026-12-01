import asyncio
from datetime import datetime, timezone
import json
import os
from pathlib import Path
import re

FIELDS = "event_id event_type timestamp project_id collaboration_session_id iteration_id task_id parent_task_id source_agent target_agent role model reasoning_effort status summary payload correlation_id source observed_at".split()
EVENTS = set("session.started session.completed iteration.started iteration.completed plan.created task.delegated task.started task.progress task.completed task.failed task.cancelled message.sent tool.started tool.completed file.changed test.completed report.submitted review.started review.completed revision.requested approval.requested approval.resolved artifact.created usage.updated agent.connected agent.disconnected".split())

def sanitize(value, depth=0):
    if depth > 6:
        return None
    if isinstance(value, str):
        value = re.sub(r'(?i)(bearer\s+|(?:api[_ -]?key|password|token|authorization|secret)\s*[:=]\s*)[^\s,\x22]+', r'\1[已脱敏]', value)
        value = re.sub(r'\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9_]{12,}|AIza[A-Za-z0-9_-]{25,})\b', '[已脱敏]', value)
        return re.sub(r'(?i)[a-z]:[\\/](?:users[\\/][^\\/\s]+|windows|programdata)(?:[\\/][^\r\n\s,;"]*)?', '[敏感路径]', value)[:16000]
    if isinstance(value, list):
        return [sanitize(item, depth+1) for item in value[:100]]
    if isinstance(value, dict):
        return {str(k)[:120]: sanitize(v, depth+1) for k,v in list(value.items())[:100]
                if not re.search(r'(?i)^(?:api[_-]?key|password|secret|authorization|credentials?|thinking|reasoning|chain_of_thought|private_reasoning|access_token)$', str(k))}
    return value

class Collaboration:
    def __init__(self, db, mock, logs_dir: Path | None = None):
        self.db = db
        self.mock = bool(mock)
        if mock:
            self.inputs = [
                Path(os.environ["NEXUS_TEMP"]) / "collaboration-fixture.jsonl",
                Path(os.environ.get("NEXUS_ROOT", os.environ["NEXUS_TEMP"])) / "collaboration-fixture.jsonl",
            ]
        else:
            primary_logs = logs_dir or Path(os.environ.get("NEXUS_LOGS", "D:/AgentNexus/logs"))
            candidates = [
                primary_logs / "collaboration.jsonl",
                primary_logs / "codex-mcp-telemetry.jsonl",
                Path.home() / ".gemini" / "config" / "codex-mcp-telemetry.jsonl",
            ]
            # Read-only legacy compatibility ONLY when legacy files already exist on disk
            for legacy in (
                Path("D:/AI_Logs/AgentNexus/collaboration.jsonl"),
                Path("D:/AI_Logs/antigravity-codex-mcp/codex-mcp-telemetry.jsonl"),
            ):
                if legacy.is_file():
                    candidates.append(legacy)
            seen = set()
            self.inputs = []
            for candidate in candidates:
                key = str(candidate.resolve()).lower() if os.name == "nt" else str(candidate.resolve())
                if key not in seen:
                    seen.add(key)
                    self.inputs.append(candidate)
        db.execute("CREATE TABLE IF NOT EXISTS collaboration_events (seq INTEGER PRIMARY KEY, id TEXT UNIQUE, session TEXT, stamp TEXT, data TEXT)")
        db.execute("CREATE INDEX IF NOT EXISTS collab_session ON collaboration_events(session,stamp,seq)")
        db.execute("CREATE TABLE IF NOT EXISTS collaboration_cursor (path TEXT PRIMARY KEY, signature TEXT, offset INTEGER)")
        db.commit()

    def store(self, row):
        if not isinstance(row, dict):
            return
        if "call_id" in row and "event_type" not in row:
            if row.get("observation_stream"):
                return
            status = row.get("status")
            event = {"completed":"task.completed","failed":"task.failed","cancelled":"task.cancelled"}.get(status)
            if not event:
                return
            key = str(row["call_id"])
            row = dict(event_id="legacy-"+key, event_type=event, timestamp=row.get("timestamp"),
                       source="legacy_telemetry", source_agent="Codex", target_agent="Antigravity", role="executor",
                       collaboration_session_id="legacy-"+str(row.get("thread_id") or key),
                       task_id=key, status=status, model=row.get("model"), reasoning_effort=row.get("reasoning_effort"),
                       summary=row.get("summary_preview") or "历史执行记录",
                       payload={k: row.get(k) for k in ("prompt_preview","duration_ms","token_usage","changed_files","diff_stat","error")})
        if row.get("event_type") not in EVENTS or not all(isinstance(row.get(k), str) and row[k] for k in ("event_id","collaboration_session_id")):
            return
        clean = sanitize({key: row.get(key) for key in FIELDS})
        now = datetime.now(timezone.utc).isoformat()
        try:
            stamp = datetime.fromisoformat(clean["timestamp"])
            if stamp.tzinfo is None:
                raise ValueError()
            clean["timestamp"] = stamp.astimezone(timezone.utc).isoformat()
        except (ValueError, TypeError):
            clean["timestamp"] = now
        clean["observed_at"] = now
        self.db.execute("INSERT OR IGNORE INTO collaboration_events(id,session,stamp,data) VALUES(?,?,?,?)",
                        (clean["event_id"],clean["collaboration_session_id"],clean["timestamp"],json.dumps(clean,ensure_ascii=False)))

    def ingest(self):
        for path in self.inputs:
            try:
                with path.open("rb") as stream:
                    stat = os.fstat(stream.fileno())
                    sig = f"{stat.st_ino}:{getattr(stat,'st_birthtime',0)}"
                    state = self.db.execute("SELECT signature,offset FROM collaboration_cursor WHERE path=?",(str(path),)).fetchone()
                    if state and state[0] == sig and state[1] <= stat.st_size:
                        stream.seek(state[1])
                    for _ in range(400):
                        start = stream.tell()
                        line = stream.readline()
                        if not line.endswith(b"\n"):
                            stream.seek(start)
                            break
                        try:
                            self.store(json.loads(line))
                        except (ValueError, TypeError, UnicodeError):
                            continue
                    self.db.execute("INSERT OR REPLACE INTO collaboration_cursor VALUES(?,?,?)",(str(path),sig,stream.tell()))
                self.db.commit()
            except OSError:
                continue

    async def watch(self):
        while True:
            self.ingest()
            await asyncio.sleep(1)

    def query(self, session, after, before, limit):
        if not session:
            return self.db.execute("SELECT session,max(stamp),count(*) FROM collaboration_events GROUP BY session ORDER BY max(stamp) DESC LIMIT 100").fetchall()
        if after:
            rows = self.db.execute("SELECT seq,data FROM collaboration_events WHERE session=? AND seq>? ORDER BY seq LIMIT ?",(session,after,limit)).fetchall()
        else:
            rows = self.db.execute("SELECT seq,data FROM collaboration_events WHERE session=? AND seq<? ORDER BY seq DESC LIMIT ?",(session,before or 2**62,limit)).fetchall()[::-1]
        return [{"seq": seq, **json.loads(data)} for seq,data in rows]

    def status_summary(self, codex_runtime="unknown"):
        sources = []
        for path in self.inputs:
            try:
                stat = path.stat()
                updated = datetime.fromtimestamp(stat.st_mtime, tz=timezone.utc).isoformat()
                sources.append({"path": sanitize(str(path)), "exists": True, "size": stat.st_size, "updated_at": updated})
            except OSError:
                sources.append({"path": sanitize(str(path)), "exists": False, "size": 0, "updated_at": None})

        session_count, event_count, last_event_at = self.db.execute(
            "SELECT count(DISTINCT session), count(*), max(stamp) FROM collaboration_events"
        ).fetchone()

        recent_rows = self.db.execute(
            "SELECT seq, data FROM collaboration_events ORDER BY seq DESC LIMIT 120"
        ).fetchall()
        antigravity_last_at = None
        codex_last_at = None
        task_latest = {}
        for _seq, raw in reversed(recent_rows):
            try:
                ev = json.loads(raw)
            except ValueError:
                continue
            ts = ev.get("timestamp")
            agent = (ev.get("source_agent") or "").lower()
            src = ev.get("source") or ""
            if agent == "antigravity" or src == "agent_report":
                antigravity_last_at = ts
            if agent == "codex" or src in {"codex_protocol", "legacy_telemetry"}:
                codex_last_at = ts
            tid = ev.get("task_id")
            et = ev.get("event_type") or ""
            if tid and et in {"task.started", "task.completed", "task.failed", "task.cancelled"}:
                task_latest[tid] = ev

        active_task = None
        for ev in reversed(list(task_latest.values())):
            if ev.get("event_type") == "task.started":
                active_task = {
                    "session_id": ev.get("collaboration_session_id"),
                    "task_id": ev.get("task_id"),
                    "iteration_id": ev.get("iteration_id"),
                    "source_agent": ev.get("source_agent") or "Codex",
                    "model": ev.get("model"),
                    "reasoning_effort": ev.get("reasoning_effort"),
                    "started_at": ev.get("timestamp"),
                    "summary": (ev.get("summary") or "")[:180],
                }
                break

        return {
            "backend_ok": True,
            "mock": self.mock,
            "sources": sources,
            "session_count": int(session_count or 0),
            "event_count": int(event_count or 0),
            "last_event_at": last_event_at,
            "antigravity_last_at": antigravity_last_at,
            "codex_last_at": codex_last_at,
            "active_task": active_task,
            "codex_runtime": codex_runtime,
        }

    def recent(self, after_seq: int = 0, limit: int = 50):
        rows = self.db.execute(
            "SELECT seq, data FROM collaboration_events WHERE seq > ? ORDER BY seq ASC LIMIT ?",
            (max(0, after_seq), min(200, max(1, limit))),
        ).fetchall()
        max_seq = self.db.execute("SELECT coalesce(max(seq), 0) FROM collaboration_events").fetchone()[0]
        return {"max_seq": int(max_seq or 0), "events": [{"seq": seq, **json.loads(data)} for seq, data in rows]}

    def export_summary(self):
        sessions = self.db.execute(
            "SELECT session, min(stamp), max(stamp), count(*) FROM collaboration_events GROUP BY session ORDER BY max(stamp) DESC LIMIT 200"
        ).fetchall()
        return {
            "exported_at": datetime.now(timezone.utc).isoformat(),
            "session_count": len(sessions),
            "sessions": [
                {"session_id": s, "first_event_at": first, "last_event_at": last, "event_count": int(cnt)}
                for s, first, last, cnt in sessions
            ],
        }
