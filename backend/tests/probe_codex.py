"""Targeted explicit Codex probe against a disposable workspace. --turn submits one real turn."""
from __future__ import annotations

import argparse
import asyncio
import os
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from adapters import CodexAdapter, RunSpec


async def main(turn):
    root = Path("D:/AI_Temp/AgentNexus").resolve()
    with TemporaryDirectory(prefix="phase2-codex-", dir=root) as value:
        cwd = Path(value).resolve()
        assert cwd.parent == root
        os.environ.update(CODEX_ALLOW_API_KEY="0", NEXUS_EPHEMERAL_CODEX="1",
                          CODEX_TELEMETRY_FILE=str(cwd / "telemetry.jsonl"),
                          TEMP=str(cwd), TMP=str(cwd), TMPDIR=str(cwd))
        adapter = CodexAdapter()
        try:
            assert await adapter.health() == "connected"
            models = await adapter.list_models()
            print("Official App Server:", len(models), "models", flush=True)
            if turn:
                available = [model for model in models if "low" in model["supported_reasoning_efforts"]]
                model = next((model for model in available if model["is_cli_default"]), None) or available[0]
                counts = {}

                def collect(kind, _payload):
                    counts[kind] = counts.get(kind, 0) + 1

                request = RunSpec("仅回复 OK。不要读取或修改文件，不要执行命令。", str(cwd), "executor",
                                  model["id"], "low", "read-only", 45)
                result = await adapter.execute(request, None, collect)
                assert result["text"].strip() == "OK", "unexpected response"
                assert result["model"] and result["sandbox"] == "read-only"
                assert counts.get("delta", 0) > 0 and not counts.get("tool")
                print("Real read-only turn: OK;", result["model"], result["reasoning_effort"],
                      "; streamed deltas:", counts["delta"], flush=True)
            else:
                for permission in ("read-only", "workspace-write"):
                    profile = adapter.client._permission_profile(permission)
                    result = await asyncio.to_thread(adapter.client._request, "thread/start", {
                        "cwd": str(cwd), "runtimeWorkspaceRoots": [str(cwd)], "permissions": profile,
                        "approvalPolicy": "on-request", "ephemeral": True, "allowProviderModelFallback": False,
                    })
                    actual = result.get("activePermissionProfile") or {}
                    assert profile in actual.values(), "requested profile was not activated"
                    assert result.get("approvalPolicy") == "on-request"
                    print("Thread profile active:", profile, flush=True)
        finally:
            await adapter.close()


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--turn", action="store_true", help="explicitly submit one real inference")
    arguments = parser.parse_args()
    asyncio.run(main(arguments.turn))
