"""Isolate Google SDK and dependencies from the FastAPI runtime."""
import asyncio
import json
from pathlib import Path
import sys

from google.antigravity import Agent, CapabilitiesConfig, LocalAgentConfig, types


def emit(kind, **payload):
    print(json.dumps({"kind": kind, **payload}, ensure_ascii=True), flush=True)


async def main():
    params = json.loads(sys.stdin.readline())
    data = Path(params["state"])
    config = LocalAgentConfig(
        model=params["model"], workspaces=[params["working"]],
        app_data_dir=str(data / "runtime"), save_dir=str(data / "sessions"),
        conversation_id=params["session"],
        capabilities=CapabilitiesConfig(enabled_tools=[]), tools=[], skills_paths=[],
        budget_config=types.BudgetConfig(max_model_calls=1, max_output_tokens=params["max_output_tokens"],
                                         scope=types.BudgetScope.FORWARD_LOOKING),
        retry_config=types.RetryConfig(api_retry=types.ModelAPIRetryConfig(max_retries=0)),
    )
    async with Agent(config) as agent:
        response = await agent.chat(params["prompt"])
        chunks = []
        async for token in response:
            chunks.append(token)
            emit("delta", text=token)
        text = "".join(chunks) or await response.text()
        usage = response.usage_metadata
        total = getattr(usage, "total_token_count", None) if usage else None
        emit("result", value={"text": text, "model": getattr(response, "model_version", None), "requested_model": params["model"],
                              "thread_id": params["session"],
                              "token_usage": {"total_tokens": total} if total is not None else None})


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except Exception:
        # The remote error may contain request details. Keep them off the bridge.
        sys.exit(1)
