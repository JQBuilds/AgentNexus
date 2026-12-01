"""DeepSeek's pinned official Harness over ACP stdio."""
from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
import re
import shutil
from tempfile import TemporaryDirectory

import httpx

from adapters import Unconfigured, provider_environment, stop_process
from workspace_tools import WorkspaceTools

VERSION = "0.2.2-rc.5"


def options(response, category):
    for row in response.get("configOptions") or []:
        if row.get("category") != category and row.get("id") != category:
            continue
        flat = []
        for item in row.get("options") or []:
            flat.extend(item["options"] if isinstance(item.get("options"), list) else [item])
        return row, [item for item in flat if isinstance(item.get("value"), str)]
    return {}, []


class Channel:
    def __init__(self, process, update, approval):
        self.process, self.update, self.approval = process, update, approval
        self.sequence = 0

    async def send(self, frame):
        self.process.stdin.write(json.dumps({"jsonrpc": "2.0", **frame}, ensure_ascii=True).encode() + b"\n")
        await self.process.stdin.drain()

    async def exchange(self, method, params, timeout=20):
        self.sequence += 1
        expected = self.sequence
        async with asyncio.timeout(timeout):
            await self.send({"id": expected, "method": method, "params": params})
            while line := await self.process.stdout.readline():
                frame = json.loads(line)
                if "method" in frame:
                    await self.event(frame)
                elif frame.get("id") == expected:
                    if "error" in frame:
                        error = frame["error"]
                        raise RuntimeError(f"Harness ACP 拒绝 {method}（{error.get('code', 'error')}）。")
                    return frame.get("result") or {}
        raise RuntimeError("Harness ACP 连接在收到回复前关闭。")

    async def event(self, frame):
        method, params = frame["method"], frame.get("params") or {}
        if method == "session/update":
            self.update(params.get("update") or {})
        if "id" not in frame:
            return
        if method == "session/request_permission":
            outcome = await self.approval(params)
            await self.send({"id": frame["id"], "result": {"outcome": outcome}})
        else:
            await self.send({"id": frame["id"], "error": {"code": -32601, "message": "Unsupported ACP client method"}})


class DeepSeekHarnessAdapter(Unconfigured):
    paid = True

    def __init__(self, key, executable, package_dir, state_dir):
        self.key, self.executable = key, executable
        self.package_dir, self.state_dir = Path(package_dir), Path(state_dir)
        self.models = None
        self.channel = None
        self.session = None
        self.operation = None
        self.problem = ""
        self.version = None
        self.cancelled = False
        self.authenticated = False

    def command(self):
        entry = Path(self.executable) if self.executable else self.package_dir / "node_modules/@deepseek-ai/dsh/lib/bin.js"
        if not entry.is_file():
            bundled = shutil.which("dsh.exe")
            entry = Path(bundled) if bundled and not self.executable else entry
        if not entry.is_file():
            return None
        if entry.suffix.lower() == ".js":
            node = shutil.which("node.exe") or shutil.which("node")
            return [node, str(entry)] if node else None
        return [str(entry)] if entry.suffix.lower() == ".exe" else None

    def capabilities(self):
        return ["stream", "session", "models", "read-only", "workspace-write", "files", "fixed-commands", "approval", "cancel", "context-tokens", "quota"]

    async def check_version(self, command):
        if self.version:
            return self.version
        process = await asyncio.create_subprocess_exec(
            *command, "--version", env=provider_environment(), stdin=asyncio.subprocess.DEVNULL,
            stdout=asyncio.subprocess.PIPE, stderr=asyncio.subprocess.DEVNULL,
        )
        try:
            output, _ = await asyncio.wait_for(process.communicate(), 14)
        finally:
            if process.returncode is None:
                await stop_process(process)
        if process.returncode or not re.search(r"(?<![\w.])" + re.escape(VERSION) + r"(?![\w.-])", output.decode(errors="replace")):
            raise RuntimeError("此连接需要经过锁定的 DeepSeek Harness " + VERSION + "。")
        self.version = VERSION
        return self.version

    async def launch(self, cwd, permission, update, approval, *, probe=False):
        command = self.command()
        if not command:
            raise RuntimeError("未发现官方 DeepSeek Harness 可执行文件。")
        await self.check_version(command)
        home = Path(cwd) / "runtime" if probe else self.state_dir / permission
        home.mkdir(parents=True, exist_ok=True)
        env = provider_environment()
        scratch = home / "scratch"
        scratch.mkdir(parents=True, exist_ok=True)
        env.update(DSH_HOME=str(home), DSH_PERMISSION_MODE=permission,
                   TMP=str(scratch), TEMP=str(scratch), TMPDIR=str(scratch))
        if not probe and self.key:
            env["DEEPSEEK_API_KEY"] = self.key
        from paths import app_resource_root
        patch = app_resource_root() / "deepseek-acp.yml"
        proc = await asyncio.create_subprocess_exec(
            *command, "acp", "--patch", str(patch), cwd=str(cwd), env=env,
            stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL, limit=1024*1024,
        )
        channel = Channel(proc, update, approval)
        try:
            info = await channel.exchange("initialize", {"protocolVersion": 1, "clientCapabilities": {},
                                                          "clientInfo": {"name": "agent-nexus", "version": "0.2.0"}}, 30)
            if info.get("protocolVersion") != 1:
                raise RuntimeError("Harness ACP 版本不兼容。")
            return channel
        except BaseException:
            await stop_process(proc)
            raise

    async def health(self):
        if not self.command():
            self.problem = "未找到已锁定的官方 Harness。"
            return "unconfigured"
        try:
            if self.models is None:
                await self.probe()
                self.authenticated = False
            if self.key and not self.authenticated:
                async with httpx.AsyncClient(timeout=12, trust_env=False) as client:
                    response = await client.get("https://api.deepseek.com/models", headers={"Authorization": "Bearer " + self.key})
                if not response.is_success:
                    raise RuntimeError(f"DeepSeek 官方模型目录拒绝了当前授权（HTTP {response.status_code}）。")
                self.authenticated = True
            self.problem = ""
            return "connected" if self.authenticated else "needs_auth"
        except (RuntimeError, OSError, ValueError, TimeoutError, httpx.HTTPError) as exc:
            self.problem = str(exc) if isinstance(exc, RuntimeError) else "Harness ACP 本地握手失败。"
            return "unavailable"

    async def probe(self):
        base = Path(os.environ["NEXUS_TEMP"]).resolve()
        with TemporaryDirectory(prefix="harness-probe-", dir=base) as temporary:
            cwd = Path(temporary).resolve()
            if cwd.parent != base:
                raise RuntimeError("无法创建隔离的 Harness 验证目录。")
            await self.probe_session(cwd)

    async def probe_session(self, cwd):

        async def deny(_params):
            return {"outcome": "cancelled"}

        channel = await self.launch(cwd, "read-only", lambda _: None, deny, probe=True)
        try:
            info = await channel.exchange("session/new", {"cwd": str(cwd), "mcpServers": []})
            model, models = options(info, "model")
            _, efforts = options(info, "reasoning_effort")
            self.models = [{"id": item["value"], "display_name": item.get("name", item["value"]),
                            "supported_reasoning_efforts": [e["value"] for e in efforts] if item["value"] == model.get("currentValue") else [],
                            "is_default": item["value"] == model.get("currentValue")}
                           for item in models]
            await channel.exchange("session/close", {"sessionId": info["sessionId"]})
        finally:
            await stop_process(channel.process, graceful=True)

    async def list_models(self):
        return self.models or []

    async def create_session(self, previous):
        return previous

    async def execute(self, task, session, emit):
        if not self.key:
            raise RuntimeError("请先为 DeepSeek Harness 配置官方 API Key。")
        self.cancelled = False
        self.operation = asyncio.create_task(self.run(task, session, emit))
        try:
            return await self.operation
        except asyncio.CancelledError:
            raise RuntimeError("Harness 任务已取消。") from None
        except (OSError, TimeoutError, ValueError):
            raise RuntimeError("Harness 执行连接失败或超时。") from None
        finally:
            self.operation = None

    async def run(self, task, session, emit):
        with WorkspaceTools(task, emit) as tools:
            return await self.run_session(task, session, emit, tools.server())

    async def run_session(self, task, session, emit, workspace_server):
        messages = []
        root = Path(task.cwd).resolve()

        def update(event):
            kind = event.get("sessionUpdate")
            if kind == "agent_message_chunk":
                content = event.get("content") or {}
                text = content.get("text")
                if content.get("type") == "text" and isinstance(text, str):
                    messages.append(text)
                    emit("delta", {"text": text})
            elif kind == "usage_update" and type(event.get("used")) is int:
                emit("metadata", {"context_tokens": event["used"]})
            elif kind in {"tool_call", "tool_call_update"}:
                label = {"read": "读取", "edit": "修改", "search": "搜索", "execute": "执行"}.get(event.get("kind"), "工具")
                emit("tool", {"label": "Harness · " + label})
                if event.get("kind") == "edit" and event.get("status") == "completed":
                    paths = []
                    for place in event.get("locations") or []:
                        value = place.get("path")
                        if isinstance(value, str):
                            target = (root / value).resolve()
                            if target.is_relative_to(root):
                                paths.append(target.relative_to(root).as_posix())
                    emit("files", {"paths": paths})

        async def approve(params):
            tool = params.get("toolCall") or {}
            allow = False
            if task.permission == "workspace-write" and tool.get("kind") == "edit" and task.approval:
                locations = tool.get("locations") or []
                paths = [place.get("path") for place in locations]
                if paths and all(isinstance(path, str) and (root / path).resolve().is_relative_to(root) for path in paths):
                    allow = await task.approval("Harness 请求写入工作区内文件", [str(path) for path in paths][:5])
            target = "allow_once" if allow else "reject_once"
            choice = next((item for item in params.get("options", []) if item.get("kind") == target), None)
            return {"outcome": "selected", "optionId": choice["optionId"]} if choice else {"outcome": "cancelled"}

        channel = await self.launch(root, task.permission, update, approve)
        self.channel = channel
        try:
            method = "session/resume" if session else "session/new"
            payload = {"cwd": task.cwd, "mcpServers": [workspace_server]}
            if session:
                payload["sessionId"] = session
            info = await channel.exchange(method, payload, 25)
            self.session = info.get("sessionId") or session
            if not self.session:
                raise RuntimeError("Harness 未返回可用会话。")
            model_row, models = options(info, "model")
            model = task.model or model_row.get("currentValue")
            if model and model != model_row.get("currentValue"):
                if model not in {item["value"] for item in models}:
                    raise RuntimeError("指定模型未出现在 Harness 官方列表中。")
                info = await channel.exchange("session/set_config_option", {
                    "sessionId": self.session, "configId": model_row["id"], "value": model,
                })
                model_row, _ = options(info, "model")
            effort_row, levels = options(info, "reasoning_effort")
            values = {item["value"] for item in levels}
            effort = task.effort if task.effort in values else next((e for e in ("low", "medium") if e in values), None)
            if effort and effort != effort_row.get("currentValue"):
                info = await channel.exchange("session/set_config_option", {
                    "sessionId": self.session, "configId": effort_row["id"], "value": effort,
                })
                effort_row, _ = options(info, "reasoning_effort")
            emit("metadata", {"model": model_row.get("currentValue"), "effort": effort_row.get("currentValue")})
            result = await channel.exchange("session/prompt", {
                "sessionId": self.session, "prompt": [{"type": "text", "text": task.prompt}],
            }, task.timeout)
            if result.get("stopReason") != "end_turn" or not messages:
                raise RuntimeError("Harness 未返回完整结果（" + str(result.get("stopReason", "unknown")) + "）。")
            usage = result.get("usage") or {}
            total = usage.get("totalTokens")
            return {"text": "".join(messages), "model": model_row.get("currentValue"),
                    "reasoning_effort": effort_row.get("currentValue"), "thread_id": self.session,
                    "token_usage": {"total_tokens": total} if type(total) is int else None}
        finally:
            if self.session and channel.process.returncode is None and not self.cancelled:
                try:
                    await channel.exchange("session/close", {"sessionId": self.session}, 5)
                except (RuntimeError, TimeoutError, OSError, ValueError):
                    pass
            await stop_process(channel.process, graceful=True)
            self.channel = self.session = None

    async def cancel(self):
        self.cancelled = True
        if self.channel and self.session:
            try:
                await self.channel.send({"method": "session/cancel", "params": {"sessionId": self.session}})
            except OSError:
                pass
        if self.operation:
            self.operation.cancel()

    async def usage(self):
        if not self.key:
            return None
        try:
            async with httpx.AsyncClient(timeout=12, trust_env=False) as client:
                response = await client.get("https://api.deepseek.com/user/balance",
                                            headers={"Authorization": "Bearer " + self.key})
            if response.is_success:
                items = response.json().get("balance_infos") or []
                return {"balance": [{key: item.get(key) for key in ("currency", "total_balance")}
                                    for item in items if item.get("currency") and item.get("total_balance") is not None]}
        except (httpx.HTTPError, ValueError):
            pass
        return None

    async def close(self):
        await self.cancel()
