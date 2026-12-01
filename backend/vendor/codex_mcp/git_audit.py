"""Git workspace fingerprinting and changed-file delta audit."""

from __future__ import annotations

import hashlib
from pathlib import Path
import stat
import subprocess
from typing import Any


_MAX_HASH_BYTES = 2 * 1024 * 1024
_FileFingerprint = tuple[int, int, str | None]
_GitStatusMap = dict[str, tuple[str, _FileFingerprint | None]]


def _run_git(cwd: str, args: list[str], timeout_sec: float = 10.0) -> subprocess.CompletedProcess[str] | None:
    try:
        return subprocess.run(
            ["git", "--no-optional-locks", "-c", "core.fsmonitor=false", "-C", cwd, *args],
            capture_output=True,
            text=True,
            encoding="utf-8",
            errors="replace",
            timeout=timeout_sec,
            check=False,
        )
    except (OSError, subprocess.SubprocessError):
        return None


def _file_fingerprint(path: Path) -> _FileFingerprint | None:
    try:
        info = path.lstat()
    except OSError:
        return None
    if stat.S_ISDIR(info.st_mode):
        return None

    digest = None
    if stat.S_ISREG(info.st_mode) and info.st_size <= _MAX_HASH_BYTES:
        try:
            with path.open("rb") as stream:
                content = stream.read(_MAX_HASH_BYTES + 1)
            if len(content) <= _MAX_HASH_BYTES:
                digest = hashlib.sha1(content, usedforsecurity=False).hexdigest()
        except OSError:
            pass
    return info.st_mtime_ns, info.st_size, digest


def _git_root(cwd: str) -> str | None:
    probe = _run_git(cwd, ["rev-parse", "--show-toplevel"])
    return probe.stdout.rstrip("\n") if probe and probe.returncode == 0 else None


def get_git_status_map(cwd: str) -> _GitStatusMap | None:
    """Snapshot repo-relative dirty paths with their status and file fingerprint."""
    root = _git_root(cwd)
    if root is None:
        return None
    base, scope = Path(root).resolve(), Path(cwd).resolve()
    if not scope.is_relative_to(base):
        return None
    args = ["--literal-pathspecs", "status", "--porcelain", "-uall", "-z"]
    if scope != base:
        args.extend(["--", scope.relative_to(base).as_posix()])
    status_proc = _run_git(root, args)
    if status_proc is None or status_proc.returncode != 0:
        return None

    result: _GitStatusMap = {}
    entries = iter(status_proc.stdout.split("\0"))
    for line in entries:
        if len(line) < 4:
            continue
        code = line[:2]
        path = line[3:]
        if "R" in code or "C" in code:
            next(entries, None)
        entry = base / path
        try:
            if not entry.parent.resolve().is_relative_to(scope):
                continue
        except OSError:
            continue
        result[path] = (code, _file_fingerprint(entry))
    return result


def compute_git_delta(
    cwd: str,
    before_map: _GitStatusMap | dict[str, str] | None,
) -> dict[str, Any]:
    """Compare git status before and after a task to report changed files and diff stats."""
    if before_map is None:
        return {"is_git_repo": False, "changed_files": [], "diff_stat": ""}

    after_map = get_git_status_map(cwd)
    if after_map is None:
        return {"is_git_repo": False, "changed_files": [], "diff_stat": ""}

    changed_files: list[dict[str, str]] = []
    for path, after_status in sorted(after_map.items()):
        after_code, _ = after_status
        previous = before_map.get(path)
        if previous != (after_code if isinstance(previous, str) else after_status):
            changed_files.append({"path": path, "status": after_code.strip() or after_code})

    for path in sorted(before_map):
        if path not in after_map:
            changed_files.append({"path": path, "status": "reverted_or_committed"})

    changed_paths = [item["path"] for item in changed_files if item["status"] != "??"]
    root = _git_root(cwd) if changed_files else None
    diff_stat, diff = "", ""
    if root and changed_paths:
        args = ["--literal-pathspecs", "diff", "--no-ext-diff", "--no-textconv"]
        safe = [path for path in changed_paths if not any(
            part.startswith(".env") or part.lower() in {"auth.json", "credentials.json", ".credentials.yaml"}
            or Path(part).suffix.lower() in {".pem", ".pfx", ".key"}
            for part in Path(path).parts
        )][:40]
        stat_proc = _run_git(root, [*args, "--stat", "--", *changed_paths[:60]])
        if stat_proc and stat_proc.returncode == 0:
            diff_stat = stat_proc.stdout.strip()
        if safe:
            diff_proc = _run_git(root, [*args, "--no-color", "--", *safe])
            if diff_proc and diff_proc.returncode == 0:
                diff = diff_proc.stdout[:45000]
    if root:
        for item in changed_files:
            item["path"] = (Path(root).resolve() / item["path"]).relative_to(Path(cwd).resolve()).as_posix()
    return {"is_git_repo": True, "changed_files": changed_files, "diff_stat": diff_stat, "diff": diff}
