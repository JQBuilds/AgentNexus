"""Centralized path resolution for Agent Nexus backend."""
from __future__ import annotations

from dataclasses import dataclass
import os
from pathlib import Path
import sys

DEFAULT_ROOT = Path("D:/AgentNexus")
DEFAULT_SKILLS = Path("D:/Codex_skills")


def app_resource_root() -> Path:
    """Return the runtime bundle directory for both source and PyInstaller frozen modes."""
    if getattr(sys, "frozen", False) and hasattr(sys, "_MEIPASS"):
        return Path(sys._MEIPASS).resolve()
    return Path(__file__).resolve().parent


@dataclass(frozen=True)
class AppPaths:
    root: Path
    data: Path
    workspace: Path
    output: Path
    logs: Path
    backups: Path
    temp: Path
    releases: Path
    skills: Path

    @classmethod
    def from_env(cls) -> "AppPaths":
        root = Path(os.environ.get("NEXUS_ROOT", str(DEFAULT_ROOT))).resolve()
        data = Path(os.environ.get("NEXUS_DATA", str(root / "data"))).resolve()
        workspace = Path(os.environ.get("NEXUS_WORKSPACE", str(root / "workspace"))).resolve()
        output = Path(os.environ.get("NEXUS_OUTPUT", str(root / "output"))).resolve()
        logs = Path(os.environ.get("NEXUS_LOGS", str(root / "logs"))).resolve()
        backups = Path(os.environ.get("NEXUS_BACKUPS", str(root / "backups"))).resolve()
        temp = Path(os.environ.get("NEXUS_TEMP", str(root / "temp"))).resolve()
        releases = Path(os.environ.get("NEXUS_RELEASES", str(root / "releases"))).resolve()
        skills = Path(os.environ.get("NEXUS_SKILLS", str(DEFAULT_SKILLS))).resolve()
        for folder in (data, workspace, output, logs, backups, temp, releases):
            folder.mkdir(parents=True, exist_ok=True)
        return cls(
            root=root,
            data=data,
            workspace=workspace,
            output=output,
            logs=logs,
            backups=backups,
            temp=temp,
            releases=releases,
            skills=skills,
        )

    def as_dict(self) -> dict[str, str]:
        return {
            "root": str(self.root),
            "data": str(self.data),
            "workspace": str(self.workspace),
            "output": str(self.output),
            "logs": str(self.logs),
            "backups": str(self.backups),
            "temp": str(self.temp),
            "releases": str(self.releases),
            "skills": str(self.skills),
        }
