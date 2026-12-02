import asyncio
from io import BytesIO
import json
import os
from pathlib import Path
import shlex
import sqlite3
import sys
from tempfile import TemporaryDirectory
from unittest import TestCase, main
from unittest.mock import MagicMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from collaboration import Collaboration
from remote_collector import (
    DEFAULT_REMOTE_PATH, MAX_BYTES, RemoteChunk, discover_ssh_hosts, fetch_remote_chunk,
    test_ssh_source as probe_source, validate_ssh_source, validate_ssh_sources,
)


def event(event_id, **fields):
    return dict(event_id=event_id, collaboration_session_id="shared", event_type="message.sent",
                timestamp="2026-12-02T00:00:00+00:00", summary="协作消息", **fields)


def line(row):
    return json.dumps(row, ensure_ascii=False).encode() + b"\n"


class RemoteCollectorTests(TestCase):
    def test_discovery_reads_aliases_and_local_includes(self):
        with TemporaryDirectory() as root, patch.object(Path, "home", return_value=Path(root)):
            ssh = Path(root) / ".ssh"
            nested = ssh / "more configs"
            nested.mkdir(parents=True)
            (ssh / "config").write_text(
                'Host local-work *.invalid !skip -flag first\n'
                'Include "more configs/*.conf"\n'
                'IdentityFile private.conf\nHost=last # comment\n',
                encoding="utf-8",
            )
            (nested / "02.conf").write_text("Host second FIRST\nInclude config\n", encoding="utf-8")
            (nested / "01.conf").write_text("Host one\n", encoding="utf-8")
            (ssh / "private.conf").write_text("Host never-follow\n", encoding="utf-8")
            self.assertEqual(discover_ssh_hosts(), ["local-work", "first", "one", "second", "last"])

    def test_configuration_is_strict(self):
        source = dict(host="mjq-server")
        self.assertEqual(validate_ssh_source(source)["remote_path"], DEFAULT_REMOTE_PATH)
        for fields in (
            {"host": "-flag"}, {"host": "server\n"}, {"host": "host | command"},
            {"remote_path": "/etc/passwd"}, {"remote_path": "/tmp/../log.jsonl"},
            {"remote_path": "/tmp/foo.jsonl\n"}, {"remote_path": "/tmp/$log.jsonl"},
            {"enabled": 1}, {"label": "a" * 41}, {"command": "anything"},
        ):
            with self.subTest(fields=fields), self.assertRaises(ValueError):
                validate_ssh_source({**source, **fields})
        with self.assertRaises(ValueError):
            validate_ssh_sources([source, dict(host="MJQ-SERVER")])
        with self.assertRaises(ValueError):
            validate_ssh_sources([dict(host=f"host-{i}") for i in range(13)])

    @patch("remote_collector.subprocess.Popen")
    def test_framed_response_and_read_only_command(self, popen):
        child = MagicMock()
        popen.return_value.__enter__.return_value = child
        child.wait.return_value = 0
        data = line(event("rotated"))
        child.stdout = BytesIO(
            b'NEXUS-JSONL-1 ' + json.dumps(dict(exists=True, size=len(data), mtime=0,
                                               signature="2:9", offset=0, line_start=True)).encode() + b"\n" + data
        )
        result = fetch_remote_chunk("mjq-server", "/var/log/collaboration.jsonl", 500, "1:9")
        self.assertEqual((result.signature, result.offset, result.data), ("2:9", 0, data))
        args = popen.call_args.args[0]
        self.assertEqual(args[:-1], [
            "ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "-o", "ServerAliveInterval=5",
            "-o", "StrictHostKeyChecking=accept-new", "--", "mjq-server",
        ])
        self.assertEqual(shlex.split(args[-1])[3:], ["/var/log/collaboration.jsonl", "500", "1:9", str(MAX_BYTES)])
        self.assertFalse(popen.call_args.kwargs.get("shell", False))
        child.stdout = BytesIO(b"invalid response")
        self.assertIsNotNone(fetch_remote_chunk("mjq-server", DEFAULT_REMOTE_PATH, 0, None).error)
        child.stdout = BytesIO(b'NEXUS-JSONL-1 {"exists":false}\n')
        self.assertEqual(probe_source("mjq-server")["reachable"], True)
        self.assertEqual(shlex.split(popen.call_args.args[0][-1])[-1], "0")

    def test_incremental_cursor_partial_line_restart_and_rotation(self):
        with TemporaryDirectory() as root, patch.dict(os.environ, {"NEXUS_TEMP": root}), sqlite3.connect(":memory:") as db:
            reader = Collaboration(db, True)
            key = "ssh://mjq-server/log.jsonl"
            first = line(event("first"))
            second = line(event("second", workspace_name="远端工作区"))
            partial = second.index("协".encode()) + 1
            reader._ingest_remote(key, "mjq-server", RemoteChunk(signature="1:9", data=first + second[:partial]))
            self.assertEqual(db.execute("SELECT offset FROM collaboration_cursor").fetchone(), (len(first),))
            reader = Collaboration(db, True)
            reader._ingest_remote(key, "mjq-server", RemoteChunk(signature="1:9", offset=len(first), data=second))
            reader._ingest_remote(key, "mjq-server", RemoteChunk(signature="2:9", data=first + second))
            self.assertEqual(reader.query("", 0, 0, 100), [("shared", event("x")["timestamp"], 2, "mjq-server", "远端工作区")])
            self.assertEqual([row["host"] for row in reader.recent()["events"]], ["mjq-server", "mjq-server"])
            reader._ingest_remote(key, "mjq-server", RemoteChunk(signature="2:9", data=b"x" * MAX_BYTES))
            self.assertEqual(db.execute("SELECT offset FROM collaboration_cursor").fetchone(), (MAX_BYTES,))
            reader._ingest_remote(key, "mjq-server", RemoteChunk(
                signature="2:9", offset=MAX_BYTES, line_start=False, data=line(event("discarded")) + line(event("recovered")),
            ))
            self.assertEqual([row["event_id"] for row in reader.recent()["events"]], ["first", "second", "recovered"])

    @patch("collaboration.fetch_remote_chunk", side_effect=AssertionError("Mock started SSH"))
    def test_mock_watch_and_probe_never_start_ssh(self, _mock_fetch):
        async def observe(reader):
            watcher = asyncio.create_task(reader.watch())
            try:
                for _ in range(10):
                    await asyncio.sleep(0)
                    status = reader.status_summary()["remote_sources"][0]
                    if status["exists"]:
                        break
                self.assertEqual((status["status"], status["exists"]), ("waiting", True))
            finally:
                watcher.cancel()
                await asyncio.gather(watcher, return_exceptions=True)

        with TemporaryDirectory() as root, patch.dict(os.environ, {"NEXUS_TEMP": root}), sqlite3.connect(":memory:") as db:
            reader = Collaboration(db, True)
            reader.save_ssh_sources([{"host": "mjq-server"}])
            asyncio.run(observe(reader))
        with patch("remote_collector.subprocess.Popen", side_effect=AssertionError("Mock started SSH")):
            self.assertTrue(probe_source("mjq-server", mock=True)["ok"])


if __name__ == "__main__":
    main()
