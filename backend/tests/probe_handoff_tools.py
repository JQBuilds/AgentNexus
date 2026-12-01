"""Targeted contract, local tool, and real ACP-to-MCP discovery checks. No inference."""
from __future__ import annotations

import asyncio
import json
import os
from pathlib import Path
import socket
import sys
from tempfile import TemporaryDirectory

import httpx
import uvicorn

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from adapters import RunSpec
from deepseek_adapter import DeepSeekHarnessAdapter
from handoff import validated_plan
from workspace_tools import WorkspaceTools


class TraceTools(WorkspaceTools):
    discoveries = 0

    def tools(self):
        self.discoveries += 1
        return super().tools()


async def check(root):
    workspace = root / "workspace"
    workspace.mkdir()
    token = "fixture-local-test-token"
    for name in ("DATA", "TEMP", "OUTPUT", "WORKSPACE"):
        os.environ["NEXUS_" + name] = str(workspace if name == "WORKSPACE" else root / name.lower())
    os.environ["NEXUS_LOCAL_TOKEN"] = token
    os.environ["NEXUS_MOCK"] = "1"
    from server import app

    sock = socket.socket()
    sock.bind(("127.0.0.1", 0))
    sock.listen()
    port = sock.getsockname()[1]
    os.environ["NEXUS_LOOPBACK_PORT"] = str(port)
    host = uvicorn.Server(uvicorn.Config(app, access_log=False, log_level="error"))
    serving = asyncio.create_task(host.serve(sockets=[sock]))

    slot = {"task_id": "a", "assigned_agent": "mock", "assigned_role": "executor",
            "workspace": str(workspace), "dependencies": []}
    bounds = {"max_calls": 1, "max_tokens": 1500, "max_seconds": 60}
    entry = {**slot, "objective": "fixtures", "allowed_files": ["ok.txt"], "constraints": [],
             "acceptance_criteria": ["check output"], "expected_outputs": ["text"], "budget": bounds}
    def validate(item):
        return validated_plan(json.dumps({"tasks": [item]}), {"a": slot}, str(workspace), ["ok.txt"], bounds)

    assert validate(entry)["a"].objective == "fixtures"
    for bad in ({"assigned_agent": "paid-profile"}, {"allowed_files": ["../outside"]},
                {"budget": {**bounds, "max_calls": 2}}):
        try:
            validate({**entry, **bad})
        except ValueError:
            pass
        else:
            raise AssertionError("invalid contract was accepted")
    events = []
    allow = False

    async def approval(_reason, _details):
        return allow

    async def reject(_params):
        return {"outcome": "cancelled"}

    spec = RunSpec("fixture", str(workspace), "executor", None, "low", "workspace-write", 20,
                   approval=approval, allowed_files=("ok.txt",))
    try:
        while not host.started:
            await asyncio.sleep(.025)
        async with httpx.AsyncClient(timeout=10, trust_env=False) as client:
            with TraceTools(spec, lambda event, body: events.append((event, body))) as bridge:
                details = bridge.server()
                url = details["url"]
                headers = {"Authorization": "Bearer " + bridge.token}

                async def rpc(method, params, auth=headers):
                    return await client.post(url, headers=auth, json={"id": 1, "jsonrpc": "2.0",
                                                                      "method": method, "params": params})

                assert (await rpc("tools/list", {}, {})).status_code == 401
                assert "workspace_write" in str((await rpc("tools/list", {})).json()["result"])
                write = {"name": "workspace_write", "arguments": {"path": "ok.txt", "text": "OK"}}
                assert (await rpc("tools/call", write)).json()["result"]["isError"] is True
                assert not (workspace / "ok.txt").exists()
                allow = True
                assert not (await rpc("tools/call", write)).json()["result"].get("isError")
                assert (workspace / "ok.txt").read_text() == "OK"
                read = {"name": "workspace_read", "arguments": {"path": "../outside.txt"}}
                assert (await rpc("tools/call", read)).json()["result"]["isError"] is True
                read["arguments"]["path"] = "ok.txt"
                assert "sha256:" in (await rpc("tools/call", read)).json()["result"]["content"][0]["text"]
                assert any(event == "files" for event, _ in events)

                adapter = DeepSeekHarnessAdapter("", "", Path("D:/AI_Data/AgentNexus/providers/deepseek"), root / "dsh")
                channel = await adapter.launch(workspace, "read-only", lambda _: None, reject, probe=True)
                try:
                    before = bridge.discoveries
                    result = await channel.exchange("session/new", {"cwd": str(workspace), "mcpServers": [details]})
                    async with asyncio.timeout(6):
                        while bridge.discoveries == before:
                            await asyncio.sleep(.05)
                    await channel.exchange("session/close", {"sessionId": result["sessionId"]})
                finally:
                    from adapters import stop_process
                    await stop_process(channel.process, graceful=True)
            assert (await client.post(url, headers=headers, json={})).status_code == 401
        print("Contract rejects scope/agent/budget inflation. Workspace tools require authorization and revoke per turn.")
        print("Official DeepSeek ACP opened a no-inference session and discovered the scoped MCP tools.")
    finally:
        host.should_exit = True
        await serving


if __name__ == "__main__":
    root = Path("D:/AI_Temp/AgentNexus").resolve()
    root.mkdir(exist_ok=True)
    with TemporaryDirectory(prefix="p2-tools-", dir=root) as tmp:
        assert Path(tmp).resolve().parent == root
        asyncio.run(check(Path(tmp)))
