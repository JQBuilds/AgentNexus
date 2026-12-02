"""Read-only SSH observation of remote JSONL files."""

from dataclasses import asdict, dataclass
from datetime import datetime, timezone
import glob
import json
import os
from pathlib import Path
import re
import shlex
import subprocess
from threading import Timer


HOST = re.compile(r"[A-Za-z0-9][A-Za-z0-9._-]{0,63}")
REMOTE_PATH = re.compile(r"(?:~/.agentnexus/logs/|/)[A-Za-z0-9._/-]+\.jsonl")
DEFAULT_REMOTE_PATH = "~/.agentnexus/logs/collaboration.jsonl"
MAX_BYTES = 262144


def discover_ssh_hosts():
    ssh_dir = Path.home() / ".ssh"
    hosts = {}
    seen = set()

    def read_config(path, depth):
        if depth > 16 or len(seen) >= 256:
            return
        try:
            resolved = path.resolve(strict=True)
            if (resolved in seen or resolved.drive.startswith("\\\\") or not resolved.is_file()
                    or (resolved.name.lower().startswith("id_") and resolved.suffix in {"", ".pub"})
                    or resolved.suffix.lower() in {".key", ".pem", ".ppk"}):
                return
            seen.add(resolved)
            with resolved.open(encoding="utf-8-sig", errors="replace") as stream:
                for line in stream:
                    if line.lstrip().startswith("-----BEGIN "):
                        break
                    match = re.match(r"^\s*(Host|Include)(?:\s*=\s*|\s+)(.*)$", line, re.I)
                    if not match:
                        continue
                    lexer = shlex.shlex(match[2], posix=True)
                    lexer.whitespace_split = True
                    lexer.escape = ""  # Keep Windows path separators.
                    try:
                        values = list(lexer)
                    except ValueError:
                        continue
                    if match[1].lower() == "host":
                        for alias in values:
                            if HOST.fullmatch(alias):
                                hosts.setdefault(alias.lower(), alias)
                    else:
                        for pattern in values:
                            include = ssh_dir / Path(pattern).expanduser()
                            if include.drive.startswith("\\\\"):
                                continue
                            for name in sorted(glob.iglob(str(include))):
                                read_config(Path(name), depth + 1)
        except (OSError, RuntimeError, ValueError):
            return

    read_config(ssh_dir / "config", 0)
    return list(hosts.values())


@dataclass(frozen=True)
class SshSourceConfig:
    host: str
    remote_path: str = DEFAULT_REMOTE_PATH
    enabled: bool = True
    label: str | None = None

    def __post_init__(self):
        if not isinstance(self.host, str) or not HOST.fullmatch(self.host):
            raise ValueError("SSH 主机别名须为 1–64 个字母、数字、点、下划线或连字符，并以字母或数字开头。")
        path = self.remote_path
        if (not isinstance(path, str) or len(path) > 240 or not REMOTE_PATH.fullmatch(path)
                or ".." in path or "//" in path or "." in path.split("/")):
            raise ValueError("远端路径须为安全的绝对 .jsonl 路径，或位于 ~/.agentnexus/logs/ 下，且不超过 240 个字符。")
        if type(self.enabled) is not bool:
            raise ValueError("SSH 观察源的启用状态必须为布尔值。")
        if self.label is not None and (
            not isinstance(self.label, str) or len(self.label) > 40
            or (self.label and not self.label.isprintable())
        ):
            raise ValueError("SSH 观察源名称须为最多 40 个可显示字符。")


def validate_ssh_source(value):
    if not isinstance(value, dict) or "host" not in value or set(value) - SshSourceConfig.__dataclass_fields__.keys():
        raise ValueError("SSH 观察源只接受 host、remote_path、enabled 和 label 字段。")
    return asdict(SshSourceConfig(**value))


def validate_ssh_sources(value):
    if not isinstance(value, list) or len(value) > 12:
        raise ValueError("SSH 观察源须为列表，最多支持 12 项。")
    sources = [validate_ssh_source(item) for item in value]
    if len({(item["host"].lower(), item["remote_path"]) for item in sources}) != len(sources):
        raise ValueError("SSH 观察源的主机与文件路径不能重复。")
    return sources


# stdout is a versioned JSON header followed by raw bytes. Path and offsets are argv only.
_READ_REMOTE = """import json, os, stat, sys
path, offset, previous, limit = sys.argv[1:]
offset, limit = int(offset), int(limit)
result, data = {"exists": False}, b""
try:
    fd = os.open(os.path.expanduser(path), os.O_RDONLY | os.O_NONBLOCK | os.O_NOFOLLOW)
    with os.fdopen(fd, "rb") as stream:
        info = os.fstat(stream.fileno())
        if not stat.S_ISREG(info.st_mode):
            raise OSError()
        signature = f"{info.st_ino}:{info.st_dev}"
        start = offset if signature == previous and offset <= info.st_size else 0
        line_start = not start or os.pread(stream.fileno(), 1, start - 1) == b"\\n"
        data = os.pread(stream.fileno(), min(limit, info.st_size - start), start)
        result = dict(exists=True, size=info.st_size, mtime=info.st_mtime,
                      signature=signature, offset=start, line_start=line_start)
except FileNotFoundError:
    pass
except OSError:
    result["error"] = True
sys.stdout.buffer.write(b"NEXUS-JSONL-1 " + json.dumps(result).encode() + b"\\n" + data)
"""
_FRAME = b"NEXUS-JSONL-1 "


@dataclass
class RemoteChunk:
    reachable: bool = True
    exists: bool = False
    size: int = 0
    updated_at: str | None = None
    error: str | None = None
    signature: str = ""
    offset: int = 0
    line_start: bool = True
    data: bytes = b""


def fetch_remote_chunk(host, remote_path, offset, prev_sig, max_bytes=MAX_BYTES):
    SshSourceConfig(host, remote_path)
    if (type(offset) is not int or not 0 <= offset < 2**63
            or type(max_bytes) is not int or not 0 <= max_bytes <= MAX_BYTES
            or (prev_sig is not None and (not isinstance(prev_sig, str) or not re.fullmatch(r"[0-9]{1,20}:[0-9]{1,20}", prev_sig)))):
        raise ValueError("无效的 SSH 读取游标。")
    command = shlex.join(["python3", "-c", _READ_REMOTE, remote_path, str(offset), prev_sig or "", str(max_bytes)])
    args = ["ssh", "-o", "BatchMode=yes", "-o", "ConnectTimeout=5", "-o", "ServerAliveInterval=5",
            "-o", "StrictHostKeyChecking=accept-new", "--", host, command]
    try:
        with subprocess.Popen(args, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                              creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0)) as child:
            timeout = Timer(12, child.kill)
            timeout.daemon = True
            timeout.start()
            try:
                output = child.stdout.read(max_bytes + 1025)
                if len(output) > max_bytes + 1024:
                    child.kill()
                    return RemoteChunk(error="SSH 返回的事件数据超出预期大小。")
                code = child.wait()
            finally:
                timeout.cancel()
    except FileNotFoundError:
        return RemoteChunk(reachable=False, error="本机找不到 OpenSSH 客户端。")
    except OSError:
        return RemoteChunk(reachable=False, error="无法启动本机 SSH 客户端。")
    if code != 0:
        if code in (126, 127):
            return RemoteChunk(error="远端无法运行只读采集所需的 Python 3。")
        return RemoteChunk(reachable=False, error="SSH 连接、免密认证或读取超时，请检查本机 SSH 配置。")
    header, newline, data = output.partition(b"\n")
    try:
        if not newline or not header.startswith(_FRAME) or len(header) > 1023 or len(data) > max_bytes:
            raise ValueError()
        meta = json.loads(header[len(_FRAME):])
        if meta.get("error"):
            return RemoteChunk(error="远端日志无法只读打开，请检查文件类型及读取权限。")
        if meta.get("exists") is False and not data:
            return RemoteChunk()
        size, start, signature, line_start = (meta[key] for key in ("size", "offset", "signature", "line_start"))
        if (meta["exists"] is not True or type(size) is not int or type(start) is not int
                or not 0 <= start <= size < 2**63 or len(data) > size - start
                or not re.fullmatch(r"[0-9]{1,20}:[0-9]{1,20}", signature)
                or start != (offset if signature == prev_sig and offset <= size else 0)
                or type(line_start) is not bool):
            raise ValueError()
        updated_at = datetime.fromtimestamp(meta["mtime"], timezone.utc).isoformat()
        return RemoteChunk(exists=True, size=size, updated_at=updated_at, signature=signature,
                           offset=start, line_start=line_start, data=data)
    except (AttributeError, KeyError, TypeError, ValueError, OverflowError, OSError):
        return RemoteChunk(error="远端返回的日志状态格式无效。")


def mock_remote_chunk():
    return RemoteChunk(exists=True, updated_at="2026-12-02T00:00:00+00:00")


def test_ssh_source(host, remote_path=DEFAULT_REMOTE_PATH, *, mock=False):
    SshSourceConfig(host, remote_path)
    chunk = mock_remote_chunk() if mock else fetch_remote_chunk(host, remote_path, 0, None, max_bytes=0)
    return dict(ok=chunk.reachable and chunk.exists and not chunk.error, reachable=chunk.reachable,
                exists=chunk.exists, size=chunk.size, updated_at=chunk.updated_at,
                host=host, remote_path=remote_path, error=chunk.error)
