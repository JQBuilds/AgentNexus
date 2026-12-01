from typing import Literal
from pydantic import BaseModel, Field

Kind = Literal["start", "planner", "executor", "reviewer", "condition", "approval", "output"]
from agent_registry import AgentId

Agent = AgentId
Permission = Literal["read-only", "workspace-write"]
Effort = Literal["low", "medium", "high", "xhigh"]


class Step(BaseModel):
    id: str = Field(min_length=1, max_length=80)
    label: str = Field(min_length=1, max_length=70)
    kind: Kind
    x: float = Field(ge=-10000, le=10000)
    y: float = Field(ge=-10000, le=10000)
    agent: Agent = "codex"
    model: str | None = Field(default=None, max_length=120)
    effort: Effort = "low"
    permission: Permission = "read-only"
    prompt: str = Field(default="", max_length=2400)


class Link(BaseModel):
    id: str = Field(min_length=1, max_length=160)
    source: str
    target: str
    branch: Literal["yes", "no"] | None = None


class Workflow(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    nodes: list[Step] = Field(max_length=32)
    edges: list[Link] = Field(max_length=100)


class Attachment(BaseModel):
    name: str = Field(max_length=260)
    text: str = Field(max_length=24000)


class Request(BaseModel):
    conversation: str = Field(min_length=1, max_length=80)
    text: str = Field(min_length=1, max_length=12000)
    workspace: str = Field(max_length=1024)
    agent: Agent = "codex"
    model: str | None = Field(default=None, max_length=120)
    effort: Effort = "low"
    permission: Permission = "read-only"
    mode: Literal["direct", "auto", "workflow"] = "direct"
    attachments: list[Attachment] = Field(default_factory=list, max_length=4)
    max_calls: int = Field(default=3, ge=1, le=10)
    max_seconds: int = Field(default=600, ge=15, le=1800)
    max_tokens: int = Field(default=12000, ge=256, le=100000)
    context_chars: int = Field(default=5000, ge=500, le=12000)
    workflow: Workflow | None = None
    planner_agent: Agent | None = None
    reviewer_agent: Agent | None = None
    max_reworks: int = Field(default=0, ge=0, le=1)
    skill_paths: list[str] = Field(default_factory=list, max_length=3)
    allowed_files: list[str] = Field(default_factory=list, max_length=12)


def plan(workflow: Workflow) -> list[Step]:
    by_id = {node.id: node for node in workflow.nodes}
    if len(by_id) != len(workflow.nodes) or not by_id:
        raise ValueError("工作流须包含节点且节点标识唯一。")
    if len({edge.id for edge in workflow.edges}) != len(workflow.edges):
        raise ValueError("连线标识必须唯一。")
    incoming = {key: set() for key in by_id}
    outgoing = {key: set() for key in by_id}
    for edge in workflow.edges:
        if edge.source not in by_id or edge.target not in by_id or edge.source == edge.target:
            raise ValueError("连线必须连接两个存在且不同的节点。")
        if (by_id[edge.source].kind == "condition") != bool(edge.branch):
            raise ValueError("条件节点的连线必须选择「满足」或「不满足」。")
        incoming[edge.target].add(edge.source)
        outgoing[edge.source].add(edge.target)
    starters = [node for node in workflow.nodes if not incoming[node.id]]
    if len(starters) != 1 or starters[0].kind != "start":
        raise ValueError("工作流必须从唯一的开始节点出发。")
    if any(n.kind == "start" and incoming[n.id] for n in workflow.nodes):
        raise ValueError("开始节点不能有上游。")
    ready = starters[:]
    ordered = []
    while ready:
        node = ready.pop(0)
        ordered.append(node)
        for target in sorted(outgoing[node.id]):
            incoming[target].remove(node.id)
            if not incoming[target]:
                ready.append(by_id[target])
    if len(ordered) != len(by_id):
        raise ValueError("工作流不能包含循环或不可达节点。")
    return ordered
