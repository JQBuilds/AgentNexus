"""Validate the planning boundary and normalize execution facts before handoff."""
from __future__ import annotations

import json
from pathlib import Path, PureWindowsPath
import re
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

Short = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=320)]


class Budget(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    max_calls: int = Field(ge=1, le=10)
    max_seconds: int = Field(ge=1, le=1800)
    max_tokens: int = Field(ge=1, le=100000)


class DelegatedTask(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    task_id: Short
    objective: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=1200)]
    assigned_role: Literal["executor"]
    assigned_agent: Short
    workspace: Annotated[str, StringConstraints(min_length=1, max_length=1024)]
    allowed_files: list[Short] = Field(max_length=12)
    constraints: list[Short] = Field(max_length=8)
    dependencies: list[Short] = Field(max_length=12)
    acceptance_criteria: list[Short] = Field(min_length=1, max_length=8)
    expected_outputs: list[Short] = Field(max_length=8)
    budget: Budget


class TaskPlan(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    tasks: list[DelegatedTask] = Field(min_length=1, max_length=10)


class Review(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    passed: bool
    summary: Short
    rework: list[Short] = Field(default_factory=list, max_length=6)


class ExecutionResult(BaseModel):
    model_config = ConfigDict(extra="forbid")
    task_id: str
    status: Literal["completed", "failed", "cancelled"]
    summary: str
    changed_files: list[str]
    diff_stat: str
    test_results: list[str]
    artifacts: list[str]
    errors: list[str]
    usage: dict | None
    session_id: str | None


def public_json(text, schema):
    text = text.strip()
    wrapped = re.fullmatch(r"(?is)\s*```(?:json)?\s*(.*?)\s*```\s*", text)
    if wrapped:
        text = wrapped[1]
    if len(text) > 48000:
        raise ValueError("结构化交接超过支持的长度。")
    try:
        return schema.model_validate_json(text)
    except ValueError:
        raise ValueError("上游返回的公开 JSON 不符合交接 Schema，后续 Agent 未调度。") from None


def scoped_path(workspace, source):
    path = PureWindowsPath(source)
    if path.is_absolute() or path.drive or not path.parts or any(
        part in {".", ".."} or ":" in part for part in path.parts
    ):
        raise ValueError("计划包含未授权或不安全的文件路径。")
    base = Path(workspace).resolve()
    resolved = base.joinpath(*path.parts).resolve()
    if resolved == base or not resolved.is_relative_to(base):
        raise ValueError("计划包含超出工作区的文件路径。")
    return resolved.relative_to(base).as_posix()


def validated_plan(text, expected, workspace, allowed, budget):
    plan = public_json(text, TaskPlan)
    all_ids = [item.task_id for item in plan.tasks]
    if len(set(all_ids)) != len(all_ids) or set(all_ids) != set(expected):
        raise ValueError("计划中的任务标识与本次工作流不一致。")
    for item in plan.tasks:
        target = expected[item.task_id]
        if item.assigned_agent != target["assigned_agent"] or item.workspace != workspace:
            raise ValueError("规划结果不能更改 Agent 或工作区。")
        if set(item.dependencies) != set(target["dependencies"]):
            raise ValueError("计划不能擅自更改工作流依赖。")
        item.allowed_files = list(dict.fromkeys(scoped_path(workspace, path) for path in item.allowed_files))
        if allowed and not set(item.allowed_files) <= set(allowed):
            raise ValueError("计划文件超出了用户声明的文件范围。")
        if any(getattr(item.budget, key) > limit for key, limit in budget.items()):
            raise ValueError("计划预算超过当前任务的剩余额度。")
    return {item.task_id: item for item in plan.tasks}


def compact_context(items, limit):
    """Fit complete JSON objects. Trim summaries/details and omit whole older entries."""
    selected = []
    for item in items:
        candidate = item.copy()
        for key in ("summary", "objective", "diff_stat"):
            if isinstance(candidate.get(key), str):
                candidate[key] = candidate[key][: min(420, limit // 4)]
        for key in ("changed_files", "test_results", "artifacts", "errors", "constraints",
                    "acceptance_criteria", "expected_outputs"):
            if isinstance(candidate.get(key), list):
                candidate[key] = [value[:180] for value in candidate[key][:4] if isinstance(value, str)]
        if len(json.dumps([*selected, candidate], ensure_ascii=False)) <= limit:
            selected.append(candidate)
    return json.dumps(selected, ensure_ascii=False)


def downstream_executors(step, by_id, links):
    seen = {step.id}
    queue = [edge.target for edge in links if edge.source == step.id]
    targets = []
    while queue:
        node_id = queue.pop(0)
        if node_id in seen:
            continue
        seen.add(node_id)
        node = by_id[node_id]
        if node.kind == "executor":
            targets.append(node)
        elif node.kind in {"approval", "condition", "start"}:
            queue.extend(edge.target for edge in links if edge.source == node_id)
    return targets
