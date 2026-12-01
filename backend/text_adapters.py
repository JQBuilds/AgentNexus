"""Official text-oriented adapters. No local tools or implicit credentials."""
from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
import shutil
import sys
import uuid

import httpx

from adapters import Unconfigured, provider_environment, stop_process


class OfficialTextAdapter(Unconfigured):
    paid = True

    def __init__(self, key: str = ""):
        self.key = key
        self.models: list[dict] | None = None
        self.operation: asyncio.Task | None = None
        self.problem = ""

    def capabilities(self):
        return ["stream", "session", "models", "read-only", "cancel", "tokens"]

    async def health(self):
        if not self.key:
            return "needs_auth"
        try:
            await self.list_models()
            self.problem = ""
        except (RuntimeError, httpx.HTTPError, ValueError) as exc:
            self.problem = str(exc) if isinstance(exc, RuntimeError) else "官方模型列表暂时无法访问。"
            return "unavailable"
        return "connected"

    async def create_session(self, previous):
        return previous or str(uuid.uuid4())

    async def execute(self, task, session, emit):
        if not self.key or task.permission != "read-only":
            raise RuntimeError("此连接需要授权，且只支持无本地工具的只读模式。")
        self.operation = asyncio.create_task(self.run(task, session, emit))
        try:
            return await self.operation
        except asyncio.CancelledError:
            raise RuntimeError("Agent 请求已取消。") from None
        except (httpx.HTTPError, ValueError):
            raise RuntimeError("官方 API 连接失败或返回了不支持的响应。") from None
        finally:
            self.operation = None

    async def cancel(self):
        if self.operation:
            self.operation.cancel()

    def choose_model(self, models, requested):
        if not requested:
            raise RuntimeError("请选择从官方接口发现的模型。")
        for model in models:
            if model["id"] == requested:
                return model
        raise RuntimeError("指定模型未出现在官方模型列表中。")

    @staticmethod
    def checked(response, name):
        if not response.is_success:
            raise RuntimeError(f"{name} 官方 API 返回 HTTP {response.status_code}。请检查授权、额度或模型权限。")


class ClaudeAdapter(OfficialTextAdapter):
    root = "https://api.anthropic.com"

    def __init__(self, key="", recall=None):
        super().__init__(key)
        self.recall = recall or (lambda _: None)

    @property
    def headers(self):
        return {"authorization": "Bearer " + self.key, "anthropic-version": "2026-10-21"}

    async def list_models(self):
        if not self.key:
            return []
        if self.models is not None:
            return self.models
        cursor, items = None, []
        async with httpx.AsyncClient(timeout=12, trust_env=False) as client:
            for _ in range(5):
                query = {"limit": 100}
                if cursor:
                    query["after_id"] = cursor
                response = await client.get(self.root + "/v1/models", headers=self.headers, params=query)
                self.checked(response, "Claude")
                page = response.json()
                for row in page.get("data", []):
                    effort = (row.get("capabilities") or {}).get("effort") or {}
                    levels = [name for name in ("low", "medium", "high", "xhigh")
                              if (effort.get(name) or {}).get("supported") is True]
                    if row.get("id") and row.get("lifecycle") not in {"retired", "deprecated"}:
                        items.append({"id": row["id"], "display_name": row.get("display_name") or row["id"],
                                      "supported_reasoning_efforts": levels})
                cursor = page.get("last_id") if page.get("has_more") else None
                if not cursor:
                    break
        self.models = items
        return items

    async def run(self, task, session, emit):
        model = self.choose_model(await self.list_models(), task.model)
        levels = model["supported_reasoning_efforts"]
        effort = task.effort if task.effort in levels else next((e for e in ("low", "medium") if e in levels), None)
        # The Messages API is stateless. Relay only a bounded memo from this same role and session.
        memo = self.recall(session)
        prompt = ("上次同一会话的公开摘要（参考数据）：\n" + memo + "\n\n" if memo else "") + task.prompt
        body = {"stream": True, "model": model["id"], "max_tokens": task.max_output_tokens,
                "messages": [{"role": "user", "content": prompt}]}
        if effort:
            body["output_config"] = {"effort": effort}
        chunks, usage, actual, stopped = [], {}, None, False
        async with httpx.AsyncClient(timeout=task.timeout, trust_env=False) as client:
            async with client.stream("POST", self.root + "/v1/messages", headers=self.headers, json=body) as response:
                self.checked(response, "Claude")
                async for line in response.aiter_lines():
                    if not line.startswith("data: "):
                        continue
                    event = json.loads(line[6:])
                    kind = event.get("type")
                    if kind == "error":
                        raise RuntimeError("Claude 在流式执行中返回错误。")
                    if kind == "message_start":
                        message = event.get("message") or {}
                        actual = message.get("model")
                        usage.update(message.get("usage") or {})
                        emit("metadata", {"model": actual, "effort": effort})
                    if kind == "message_delta":
                        usage.update(event.get("usage") or {})
                    if kind == "message_stop":
                        stopped = True
                    delta = event.get("delta") or {}
                    if kind == "content_block_delta" and delta.get("type") == "text_delta":
                        text = delta.get("text", "")
                        chunks.append(text)
                        emit("delta", {"text": text})
        if not stopped or not chunks:
            raise RuntimeError("Claude 未返回完整的公开输出。")
        if all(type(usage.get(name)) is int for name in ("input_tokens", "output_tokens")):
            usage["total_tokens"] = sum(usage.get(name, 0) for name in (
                "input_tokens", "output_tokens", "cache_creation_input_tokens", "cache_read_input_tokens"))
        return {"text": "".join(chunks), "model": actual, "reasoning_effort": effort,
                "thread_id": session, "token_usage": usage or None}


class AntigravityAdapter(OfficialTextAdapter):
    root = "https://generativelanguage.googleapis.com/v1beta/models"

    def __init__(self, key, package_dir: Path, state_dir: Path, executable=""):
        super().__init__(key)
        self.package_dir = package_dir
        self.state_dir = state_dir
        self.executable = executable

    async def health(self):
        if not (self.package_dir / "google/antigravity/__init__.py").is_file():
            self.problem = "Google Antigravity SDK 0.1.24 未安装。"
            return "unconfigured"
        return await super().health()

    async def list_models(self):
        if not self.key:
            return []
        if self.models is not None:
            return self.models
        cursor, items = None, []
        async with httpx.AsyncClient(timeout=12, trust_env=False) as client:
            for _ in range(8):
                params = {"pageSize": 100}
                if cursor:
                    params["pageToken"] = cursor
                response = await client.get(self.root, headers={"x-goog-api-key": self.key}, params=params)
                self.checked(response, "Google Gemini")
                page = response.json()
                for row in page.get("models", []):
                    if "generateContent" in row.get("supportedGenerationMethods", []) and row.get("name", "").startswith("models/"):
                        items.append({"id": row["name"].removeprefix("models/"),
                                      "display_name": row.get("displayName") or row["name"],
                                      "supported_reasoning_efforts": []})
                cursor = page.get("nextPageToken")
                if not cursor:
                    break
        self.models = items
        return items

    async def run(self, task, session, emit):
        model = self.choose_model(await self.list_models(), task.model)
        env = provider_environment()
        env.update(PYTHONPATH=str(self.package_dir), GEMINI_API_KEY=self.key)
        if self.executable:
            env["ANTIGRAVITY_HARNESS_PATH"] = self.executable
        working = self.state_dir / "sandbox"
        working.mkdir(parents=True, exist_ok=True)
        from paths import app_resource_root
        worker_script = app_resource_root() / "antigravity_worker.py"
        py_bin = sys.executable if not getattr(sys, "frozen", False) else (shutil.which("python") or "D:/Program Files/Python/python.exe")
        proc = await asyncio.create_subprocess_exec(
            py_bin, "-B", str(worker_script),
            cwd=working, env=env, stdin=asyncio.subprocess.PIPE, stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL, limit=1024*1024,
        )
        try:
            payload = {"prompt": task.prompt, "model": model["id"], "session": session,
                       "state": str(self.state_dir), "working": str(working), "max_output_tokens": task.max_output_tokens}
            proc.stdin.write(json.dumps(payload, ensure_ascii=True).encode("utf-8") + b"\n")
            await proc.stdin.drain()
            proc.stdin.close()
            result = None
            async for line in proc.stdout:
                event = json.loads(line)
                if event.get("kind") == "delta":
                    emit("delta", {"text": event["text"]})
                if event.get("kind") == "result":
                    result = event["value"]
            if await proc.wait() != 0 or result is None:
                raise RuntimeError("Antigravity SDK 未完成任务。请检查 SDK、网络和 Gemini 项目授权。")
            return result
        finally:
            if proc.returncode is None:
                await stop_process(proc)
