"""Provider profiles are SQLite preferences. Keys arrive separately from the OS vault."""
from dataclasses import dataclass
import asyncio
from pathlib import Path
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from adapters import CodexAdapter, MockAdapter, Unconfigured
from deepseek_adapter import DeepSeekHarnessAdapter
from text_adapters import AntigravityAdapter, ClaudeAdapter

AgentId = Annotated[str, StringConstraints(pattern=r"^[a-z][a-z0-9-]{0,39}$")]
Provider = Literal["codex", "deepseek", "claude", "antigravity"]
PROTOCOLS = {"codex": "app-server", "deepseek": "acp", "claude": "messages-api", "antigravity": "python-sdk"}
ROLES = {"planner": "规划者", "executor": "执行者", "reviewer": "审查者"}


class Profile(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    id: AgentId
    name: str = Field(min_length=1, max_length=60)
    provider: Provider
    protocol: Literal["app-server", "acp", "messages-api", "python-sdk"]
    default_role: Literal["planner", "executor", "reviewer"] = "executor"
    enabled: bool = True
    executable: str = Field(default="", max_length=1024)
    model: str | None = Field(default=None, max_length=120)
    effort: Literal["low", "medium", "high", "xhigh"] = "low"
    permission: Literal["read-only", "workspace-write"] = "read-only"


DEFAULTS = (
    Profile(id="codex", name="Codex", provider="codex", protocol="app-server"),
    Profile(id="deepseek", name="DeepSeek Harness", provider="deepseek", protocol="acp"),
    Profile(id="claude", name="Claude", provider="claude", protocol="messages-api", default_role="planner"),
    Profile(id="antigravity", name="Antigravity", provider="antigravity", protocol="python-sdk", default_role="reviewer"),
)


@dataclass
class Entry:
    profile: Profile
    adapter: object
    has_credential: bool
    version: int = 1
    last_status: str | None = None


class Registry:
    def __init__(self, db, data: Path, mock: bool):
        self.db, self.data, self.mock = db, data, mock
        self.entries: dict[str, Entry] = {}
        self.credentials: dict[str, str] = {}
        self.lock = asyncio.Lock()
        profiles = {profile.id: profile for profile in DEFAULTS}
        for _, value in db.execute("SELECT name,value FROM preferences WHERE name LIKE 'agent:%'"):
            profile = Profile.model_validate_json(value)
            profiles[profile.id] = profile
        for profile in profiles.values():
            self.entries[profile.id] = Entry(profile, self.make(profile), False)
        if mock:
            for agent_id, role in (("mock", "executor"), ("mock-planner", "planner"), ("mock-reviewer", "reviewer"), ("mock-paid", "executor")):
                profile = Profile(id=agent_id, name="Mock " + role, provider="codex", protocol="app-server", default_role=role)
                adapter = MockAdapter()
                adapter.paid = agent_id == "mock-paid"
                self.entries[agent_id] = Entry(profile, adapter, adapter.paid)

    def recall(self, agent_id, session):
        if not session:
            return None
        row = self.db.execute("SELECT value FROM preferences WHERE name=?", (f"memo:{agent_id}:{session}",)).fetchone()
        return row[0] if row else None

    def memo(self, agent_id, session, text):
        if session and self.entries[agent_id].profile.provider == "claude":
            self.db.execute("INSERT OR REPLACE INTO preferences VALUES (?,?)", (f"memo:{agent_id}:{session}", text[:900]))
            self.db.commit()

    def make(self, profile):
        if self.mock or not profile.enabled:
            return Unconfigured()
        key = self.credentials.get(profile.id, "")
        state = self.data / "agent-state" / profile.id
        dependencies = self.data / "providers"
        if profile.provider == "codex":
            return CodexAdapter(profile.executable or None)
        if profile.provider == "deepseek":
            return DeepSeekHarnessAdapter(key, profile.executable, dependencies / "deepseek", state)
        if profile.provider == "claude":
            return ClaudeAdapter(key, lambda session: self.recall(profile.id, session))
        return AntigravityAdapter(key, dependencies / "antigravity", state, profile.executable)

    async def replace(self, profile):
        existing = self.entries.get(profile.id)
        revision = (existing.version + 1) if existing else 1
        if existing:
            await existing.adapter.close()
        self.entries[profile.id] = Entry(profile, self.make(profile), bool(self.credentials.get(profile.id)), revision)

    def validate_profile(self, profile):
        if profile.id == "mock" or profile.id.startswith("mock-") or self.mock:
            raise ValueError("测试连接只能由测试环境管理。")
        if not self.entries.get(profile.id) and len(self.entries) >= 24:
            raise ValueError("本机 Agent 配置已达上限。")
        if PROTOCOLS[profile.provider] != profile.protocol:
            raise ValueError("此提供商不支持所选接入协议。")
        existing = self.entries.get(profile.id)
        if existing and existing.profile.provider != profile.provider:
            raise ValueError("要切换提供商，请新建连接。")
        if profile.permission == "workspace-write" and profile.provider not in {"codex", "deepseek"}:
            raise ValueError("此接入方式只支持只读。")
        if profile.executable:
            path = Path(profile.executable)
            allowed = {".exe", ".js"} if profile.provider == "deepseek" else {".exe"}
            if profile.provider == "claude" or not path.is_absolute() or path.suffix.lower() not in allowed or not path.is_file():
                raise ValueError("请选择此协议支持的绝对可执行文件路径。")

    async def save(self, profile):
        async with self.lock:
            self.validate_profile(profile)
            await self.replace(profile)
            self.db.execute("INSERT OR REPLACE INTO preferences VALUES (?,?)", ("agent:" + profile.id, profile.model_dump_json()))
            self.db.commit()

    async def credential(self, agent_id, value):
        async with self.lock:
            current = self.entries.get(agent_id)
            if not current or current.profile.provider == "codex" or self.mock:
                raise ValueError("此连接不使用 Agent Nexus 保存的 API Key。")
            if value:
                self.credentials[agent_id] = value
            else:
                self.credentials.pop(agent_id, None)
            await self.replace(current.profile)

    def cached_codex_runtime(self):
        if self.mock:
            return "mock"
        codex_entries = [entry for entry in self.entries.values() if entry.profile.provider == "codex"]
        if not codex_entries:
            return "unavailable"
        statuses = [entry.last_status for entry in codex_entries if entry.last_status is not None]
        if not statuses:
            return "unknown"
        if "connected" in statuses:
            return "available"
        return "unavailable"

    async def describe(self, entry, refresh=False):
        profile, adapter, has_credential = entry.profile, entry.adapter, entry.has_credential
        if refresh and hasattr(adapter, "models"):
            adapter.models = None if adapter.paid else []
        if not profile.enabled:
            status = "disabled"
        else:
            try:
                status = await asyncio.wait_for(adapter.health(), timeout=12.0)
            except (asyncio.TimeoutError, RuntimeError, OSError, ValueError):
                status = "unavailable"
        models = []
        if status in {"connected", "mock", "needs_auth"}:
            try:
                models = await asyncio.wait_for(adapter.list_models(), timeout=12.0)
            except (asyncio.TimeoutError, RuntimeError, OSError, ValueError):
                status = "unavailable"
        entry.last_status = status
        return {
            **profile.model_dump(), "role": ROLES[profile.default_role], "status": status,
            "models": models, "capabilities": adapter.capabilities(), "has_credential": has_credential,
            "protocol_label": {"app-server": "官方 App Server · stdio", "acp": "DeepSeek Harness · ACP stdio",
                               "messages-api": "Claude Messages API", "python-sdk": "Google Antigravity Python SDK"}[profile.protocol],
            "billed": adapter.paid, "problem": getattr(adapter, "problem", ""),
        }
