"""Turn-bound local MCP tools for the official Harness ACP connection."""
from __future__ import annotations

import asyncio
import hashlib
import os
from pathlib import Path, PureWindowsPath
import secrets
import shutil
from tempfile import NamedTemporaryFile

from adapters import provider_environment
from handoff import scoped_path

ACTIVE: dict[str, WorkspaceTools] = {}


class WorkspaceTools:
    def __init__(self, task, emit):
        self.task, self.emit = task, emit
        self.root = Path(task.cwd).resolve()
        self.token = secrets.token_urlsafe(32)

    def __enter__(self):
        ACTIVE[self.token] = self
        return self

    def __exit__(self, *_):
        ACTIVE.pop(self.token, None)

    def server(self):
        return {"name": "nexus-workspace", "type": "http",
                "url": "http://127.0.0.1:" + os.environ["NEXUS_LOOPBACK_PORT"] + "/internal/workspace-tools",
                "headers": [{"name": "Authorization", "value": "Bearer " + self.token}]}

    def locate(self, value):
        if not isinstance(value, str) or not 1 <= len(value) <= 320 or PureWindowsPath(value).is_reserved():
            raise ValueError("路径无效。")
        relative = scoped_path(self.root, value)
        denied = {".git", ".codex", ".gemini", ".dsh", ".aws", ".ssh", ".credentials.yaml", "auth.json", "credentials.json"}
        if any(part.casefold() in denied or part.casefold().startswith(".env") for part in Path(relative).parts):
            raise ValueError("此文件不在本次工具授权范围。")
        if Path(relative).suffix.casefold() in {".pem", ".key", ".pfx", ".dpapi"}:
            raise ValueError("此文件不在本次工具授权范围。")
        if self.task.allowed_files and relative.casefold() not in {name.casefold() for name in self.task.allowed_files}:
            raise ValueError("此路径未列在任务的文件范围。")
        return relative, self.root / relative

    def tools(self):
        def description(name, meaning, fields, required):
            return {"name": name, "description": meaning, "inputSchema": {
                "type": "object", "properties": {field: {"type": "string"} for field in fields},
                "required": required, "additionalProperties": False,
            }}

        exposed = [
            description("workspace_read", "Read a UTF-8 project file, returning bounded text and revision SHA-256.", ["path"], ["path"]),
            description("workspace_git_status", "Run the fixed, read-only Git status command in the authorized workspace.", [], []),
        ]
        if self.task.permission == "workspace-write":
            exposed.append(description("workspace_write",
                "Request approval to create or replace UTF-8 project text. For an existing file use the SHA-256 returned by workspace_read.",
                ["path", "text", "expected_sha256"], ["path", "text"]))
        return exposed

    @staticmethod
    def snapshot(path):
        with path.open("rb") as stream:
            content = stream.read(128001)
        if len(content) > 128000 or b"\0" in content:
            raise ValueError("只支持 128 KB 以内的 UTF-8 文本。")
        return content

    async def approval(self, reason, details):
        if self.token not in ACTIVE or not self.task.approval or not await self.task.approval(reason, details):
            raise ValueError("操作未获授权。")
        if self.token not in ACTIVE:
            raise ValueError("任务授权已结束。")

    async def invoke(self, name, args):
        if name == "workspace_git_status":
            await self.approval("Harness 请求运行固定的只读 Git status 命令", [str(self.root)])
            executable = shutil.which("git.exe") or shutil.which("git")
            if not executable:
                raise ValueError("本机未安装 Git。")
            scope = [self.locate(path)[0] for path in self.task.allowed_files] or ["."]
            child = await asyncio.create_subprocess_exec(
                executable, "--no-optional-locks", "--literal-pathspecs", "-c", "core.fsmonitor=false", "-C", str(self.root),
                "status", "--porcelain", "--untracked-files=normal", "--", *scope,
                env=provider_environment(), stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
            )
            try:
                data, _ = await asyncio.wait_for(child.communicate(), 8)
            finally:
                if child.returncode is None:
                    child.kill()
                    await child.wait()
            if child.returncode != 0:
                raise ValueError("Git 状态不可用。")
            self.emit("tool", {"label": "Harness · Git status"})
            return data[:12000].decode("utf-8", errors="replace")
        if name not in {"workspace_read", "workspace_write"}:
            raise ValueError("未知工作区工具。")
        relative, target = self.locate(args.get("path"))
        if name == "workspace_read":
            content = self.snapshot(target)
            self.emit("tool", {"label": "Harness · 读取工作区文件"})
            return "sha256: " + hashlib.sha256(content).hexdigest() + "\n" + content.decode("utf-8-sig")[:12000]

        text = args.get("text")
        if self.task.permission != "workspace-write" or not isinstance(text, str) or len(text.encode("utf-8")) > 48000:
            raise ValueError("当前授权或文件内容不满足写入规则。")
        expected = args.get("expected_sha256")
        await self.approval("Harness 请求写入工作区文件", [relative])
        if self.locate(args.get("path")) != (relative, target):
            raise ValueError("授权后路径发生变化。")
        if target.exists():
            if not expected or hashlib.sha256(self.snapshot(target)).hexdigest() != expected:
                raise ValueError("文件版本已变化，请先读取。")
            stage = None
            try:
                with NamedTemporaryFile("wb", dir=target.parent, prefix=".agent-nexus-", delete=False) as pending:
                    stage = Path(pending.name)
                    pending.write(text.encode("utf-8"))
                os.replace(stage, target)
            finally:
                if stage is not None:
                    stage.unlink(missing_ok=True)
        else:
            if expected:
                raise ValueError("文件版本已变化，请先读取。")
            with target.open("xb") as stream:
                stream.write(text.encode("utf-8"))
        self.emit("files", {"paths": [relative]})
        return "Saved " + relative
