from __future__ import annotations

import asyncio
from dataclasses import dataclass
import os
import json
from pathlib import Path
import shutil
import sys
import threading
from typing import Awaitable, Callable, Protocol

from paths import app_resource_root

sys.path.insert(0, str(app_resource_root() / "vendor"))
from codex_mcp import CodexAppServerClient

Emit = Callable[[str, dict], None]
Approval = Callable[[str, list[str]], Awaitable[bool]]


def provider_environment():
    keep = {"APPDATA", "LOCALAPPDATA", "USERPROFILE", "HOME", "SYSTEMROOT", "WINDIR",
            "PATH", "PATHEXT", "COMSPEC", "TEMP", "TMP", "TMPDIR", "PROGRAMFILES",
            "PROGRAMFILES(X86)", "PROGRAMDATA", "SYSTEMDRIVE", "USERNAME", "HOMEDRIVE",
            "HOMEPATH", "NUMBER_OF_PROCESSORS"}
    return {**{key: value for key, value in os.environ.items() if key.upper() in keep},
            "PYTHONDONTWRITEBYTECODE": "1", "PYTHONUTF8": "1", "NODE_DISABLE_COMPILE_CACHE": "1"}


async def stop_process(process, *, graceful=False):
    if process.returncode is not None:
        return
    if process.stdin and not process.stdin.is_closing():
        process.stdin.close()
    if graceful:
        try:
            await asyncio.wait_for(process.wait(), 4)
            return
        except TimeoutError:
            pass
    if os.name == "nt":
        executable = Path(os.environ["SystemRoot"]) / "System32/taskkill.exe"
        killer = await asyncio.create_subprocess_exec(
            str(executable), "/PID", str(process.pid), "/T", "/F",
            stdout=asyncio.subprocess.DEVNULL, stderr=asyncio.subprocess.DEVNULL,
        )
        await killer.wait()
    if process.returncode is None:
        try:
            process.kill()
        except ProcessLookupError:
            pass
    await process.wait()


@dataclass
class RunSpec:
    prompt: str
    cwd: str
    role: str
    model: str | None
    effort: str
    permission: str
    timeout: int
    max_output_tokens: int = 1200
    approval: Approval | None = None
    contract: dict | None = None
    allowed_files: tuple[str, ...] = ()


class AgentAdapter(Protocol):
    async def health(self) -> str: ...
    def capabilities(self) -> list[str]: ...
    async def list_models(self) -> list[dict]: ...
    async def create_session(self, previous: str | None) -> str | None: ...
    async def execute(self, task: RunSpec, session: str | None, emit: Emit) -> dict: ...
    def stream_events(self, kind: str, payload: dict, emit: Emit) -> None: ...
    async def cancel(self) -> None: ...
    async def usage(self) -> dict | None: ...
    async def close(self) -> None: ...


class Unconfigured:
    paid = False

    async def health(self):
        return "unconfigured"

    def capabilities(self):
        return []

    async def list_models(self):
        return []

    async def create_session(self, previous):
        raise RuntimeError("此 Agent 尚未接入。")

    async def execute(self, task, session, emit):
        raise RuntimeError("此 Agent 尚未接入。")

    def stream_events(self, kind, payload, emit):
        emit(kind, payload)

    async def cancel(self):
        pass

    async def usage(self):
        return None

    async def close(self):
        pass


class CodexAdapter(Unconfigured):
    def __init__(self, executable=None):
        # Prefer the official npm executable without invoking a shell or reading auth files.
        wrapper = shutil.which("codex.cmd")
        npm = Path(wrapper).parent if wrapper else Path.home() / "AppData/Roaming/npm"
        vendor = npm / "node_modules/@openai/codex/node_modules"
        binary = next(vendor.glob("@openai/codex-win32-*/vendor/*/bin/codex.exe"), None)
        explicit = executable or os.environ.get("NEXUS_CODEX_BIN")
        self.client = CodexAppServerClient(str(explicit or binary) if explicit or binary else None)
        self.models: list[dict] = []
        self.cancelled = threading.Event()
        self.turn: tuple[str, str] | None = None

    def capabilities(self):
        return ["stream", "session", "models", "read-only", "workspace-write", "files", "commands", "approval", "cancel", "tokens", "quota", "git-diff", "skills"]

    async def health(self):
        try:
            await asyncio.to_thread(self.client.ensure_started)
            await self.list_models()
            return "connected"
        except (RuntimeError, OSError):
            return "unavailable"

    async def list_models(self):
        if not self.models:
            response = await asyncio.to_thread(self.client.list_models)
            self.models = response["models"]
        return self.models

    async def create_session(self, previous):
        return previous

    async def execute(self, task, session, emit):
        self.cancelled.clear()
        self.turn = None
        models = await self.list_models()
        model = next((m for m in models if m["id"] == task.model), None)
        if task.model and model is None:
            raise RuntimeError("模型不在本机 Codex 返回的可用列表中。")
        model = model or next((m for m in models if m["is_configured_default"]), None)
        model = model or next((m for m in models if m["is_cli_default"]), None)
        if model is None:
            raise RuntimeError("无法核对本机默认模型，请在高级选项中选择已发现的模型。")
        supported = model["supported_reasoning_efforts"]
        effort = task.effort if task.effort in supported else next(
            (item for item in ("low", "medium") if item in supported), None
        )
        if effort is None:
            raise RuntimeError("此模型没有可用的所选推理等级，请选择已发现的等级。")
        self.stream_events("metadata", {"model": model["id"], "effort": effort}, emit)

        def progress(thread_id, turn_id, _model, _effort, _state, _note):
            if turn_id and self.turn is None:
                self.turn = (thread_id, turn_id)
                if self.cancelled.is_set():
                    self.client._try_interrupt(thread_id, turn_id)

        allowed_events = {"commandExecution": "命令", "fileChange": "文件变更",
                          "mcpToolCall": "MCP 工具", "webSearch": "网页搜索"}

        def milestone(kind, text):
            if kind == "nexusTextDelta":
                self.stream_events("delta", {"text": text}, emit)
            elif kind == "nexusTests":
                self.stream_events("tests", {"label": text}, emit)
            elif kind == "nexusFiles":
                base = Path(task.cwd)
                files = []
                for name in json.loads(text):
                    try:
                        resolved = (base / name).resolve()
                        if resolved.is_relative_to(base):
                            files.append(str(resolved.relative_to(base)))
                    except (OSError, ValueError):
                        continue
                self.stream_events("files", {"paths": files}, emit)
            elif kind in allowed_events:
                action = "已完成" if text.startswith("Completed") else "已开始"
                self.stream_events("tool", {"label": action + " · " + allowed_events[kind]}, emit)

        if self.cancelled.is_set():
            raise RuntimeError("已取消")
        try:
            return await asyncio.to_thread(
                self.client.run_task, prompt=task.prompt, cwd=task.cwd, thread_id=session,
                model=model["id"], reasoning_effort=effort, sandbox=task.permission,
                timeout_sec=task.timeout, progress_cb=progress, milestone_cb=milestone,
            )
        finally:
            self.turn = None

    async def cancel(self):
        self.cancelled.set()
        if self.turn:
            await asyncio.to_thread(self.client._try_interrupt, *self.turn)

    async def usage(self):
        try:
            result = await asyncio.to_thread(self.client.get_rate_limits)
        except (RuntimeError, OSError):
            return None
        return {key: result[key] for key in ("primary", "secondary")} if result.get("available") else None

    async def close(self):
        await asyncio.to_thread(self.client.shutdown)


class MockAdapter(Unconfigured):
    async def health(self):
        return "mock"

    def capabilities(self):
        return ["stream", "cancel", "read-only", "workspace-write", "skills"]

    async def list_models(self):
        return [{"id": "mock-fixture", "display_name": "Mock fixture", "supported_reasoning_efforts": ["low"]}]

    async def create_session(self, previous):
        return previous or "mock-session"

    async def execute(self, task, session, emit):
        if task.contract and task.contract["kind"] == "plan":
            targets = task.contract["targets"]
            text = json.dumps({"tasks": [{**target, "objective": "完成 Mock 夹具任务",
                        "allowed_files": [], "constraints": [], "acceptance_criteria": ["检查 Mock 输出"],
                        "expected_outputs": ["Mock 摘要"], "budget": task.contract["budget"]}
                        for target in targets]}, ensure_ascii=False)
        elif task.contract and task.contract["kind"] == "review":
            rejected = "[MOCK_REWORK]" in task.prompt and task.contract.get("attempt", 0) == 0
            text = json.dumps({"passed": not rejected, "summary": "Mock 验收", "rework": ["修订测试夹具"] if rejected else []}, ensure_ascii=False)
        else:
            text = "这是一条 **Mock 测试**结果。\n\n" + task.role + " 节点已完成。"
        emit("metadata", {"model": "mock-fixture", "effort": "low"})
        for part in (text[:10], text[10:]):
            await asyncio.sleep(.12)
            emit("delta", {"text": part})
        emit("tool", {"label": "Mock · 固定测试事件"})
        return {"text": text, "thread_id": session, "model": "mock-fixture", "reasoning_effort": "low",
                "token_usage": {"total_tokens": 200}}

    async def cancel(self):
        pass
