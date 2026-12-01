"""Select graph participants and carry only validated work between roles."""
from __future__ import annotations

from models import Link, Step, Workflow, plan


def effective_step(step, registry, *, defaults=False):
    entry = registry.entries.get(step.agent)
    if not entry or not defaults:
        return step
    profile = entry.profile
    return step.model_copy(update={"model": step.model or profile.model})


async def build_graph(request, registry):
    direct = Step(id="direct", label="执行任务", kind="executor", agent=request.agent, x=0, y=0,
                  model=request.model, effort=request.effort, permission=request.permission)
    if request.mode == "direct":
        return [effective_step(direct, registry, defaults=True)], [], None
    if request.mode == "workflow":
        if not request.workflow:
            raise ValueError("请先配置工作流。")
        return [effective_step(step, registry, defaults=True) for step in plan(request.workflow)], request.workflow.edges, request.workflow

    text = request.text.strip()
    complex_request = request.planner_agent is not None or request.reviewer_agent is not None or len(text) >= 280 or any(
        term in text.casefold() for term in ("重构", "架构", "跨模块", "多阶段", "验收", "refactor", "architecture", "multi-step")
    )
    if not complex_request:
        return [effective_step(direct, registry, defaults=True)], [], None

    async def select(role, explicit, excluded):
        if explicit:
            return explicit
        for key, entry in registry.entries.items():
            profile = entry.profile
            if key in excluded or not profile.enabled or profile.default_role != role or entry.adapter.paid:
                continue
            if await entry.adapter.health() in {"connected", "mock"}:
                return key
        return None

    planner = await select("planner", request.planner_agent, {request.agent})
    # Without a separate eligible planner, the explicitly chosen Agent may assume both roles.
    planner = planner or request.agent
    needs_review = request.reviewer_agent is not None or any(word in text.casefold() for word in ("审查", "验收", "review"))
    reviewer = await select("reviewer", request.reviewer_agent, {request.agent, planner}) if needs_review else None
    if reviewer == request.agent:
        raise ValueError("独立验收需选择与执行节点不同的 Agent。")
    definition = [
        ("start", "start", "开始", request.agent),
        ("planner", "planner", "制定计划", planner),
        ("executor", "executor", "执行任务", request.agent),
    ]
    if reviewer:
        definition.append(("reviewer", "reviewer", "独立验收", reviewer))
    definition.append(("output", "output", "汇总输出", request.agent))
    nodes = []
    for offset, (key, kind, label, agent) in enumerate(definition):
        entry = registry.entries.get(agent)
        profile = entry.profile if entry else None
        nodes.append(Step(id=key, label=label, kind=kind, x=50+offset*230, y=150, agent=agent,
                          model=(request.model if agent == request.agent else None) or (profile.model if profile else None),
                          effort=request.effort if agent == request.agent else profile.effort if profile else "low",
                          permission=request.permission if kind == "executor" else "read-only"))
    edges = [Link(id=a.id+"-"+b.id, source=a.id, target=b.id) for a, b in zip(nodes, nodes[1:])]
    flow = Workflow(name="自动编排", nodes=nodes, edges=edges)
    return plan(flow), edges, flow
