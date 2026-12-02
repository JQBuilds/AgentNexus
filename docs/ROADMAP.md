# Agent Nexus 路线

## Collaboration Observability MVP

当前阶段专注于真实多 Agent 协作观察（Antigravity-led, Codex-executed, Agent Nexus-observed）、结构化报告、因果关系图、轻量通信时序图与分层真实连接状态。已完成首轮全面审计、Windows 盘符大小写 IPC 修复、Claude Desktop 参考风格 UI 升级、自然阅读消息流与时序图视图。

后续规划（P2 及中长期）：
- 后端跨会话 SQLite FTS 全文检索与筛选增强。
- 经过安全白名单验证的官方 Antigravity 桌面入口联动。
- 科研工作流专用事件类型、多 Agent（含科研 Agent）时序与成果管理。
- 经过鉴权的受控远程控制与多模型调度扩展。

| 阶段 | 状态与范围 |
| --- | --- |
| Phase 1 | 已建立独立 Electron 桌面应用、聊天、DAG 画布、审批及 SQLite 基础持久化 |
| Phase 2 | 已实现四条官方适配路径、受控授权、连接管理、结构化串行交接、自动编排、预算及最多一次定向返工。API 接入的真实推理和跨厂商联调须在提供授权后验收 |
| Phase 3 | 多工作流库、预设、计划预览与经过验证的 Worktree 并行隔离 |
| Phase 4 | 更细的产物与 Git 记录、各 Agent 原生 Skills/MCP 配置及本地化 |
| Phase 5 | **v0.2.0 已发布**：统一 `D:\AgentNexus` 目录体系、自包含 PyInstaller 后端 + NSIS Windows x64 安装包（默认 `D:\Program Files\Agent Nexus`）、A·N Monogram 品牌图标、系统托盘、Windows 原生通知、7 分类设置页、版本化配置导入导出、官方 GitHub Releases（`JQBuilds/AgentNexus`）5 层安全更新与回滚机制，以及 **Remote SSH 远端只读增量采集与多主机协作观察**；商业代码签名证书待后续按需接入 |

当前范围保持串行。不自动重放含文件写入的中断任务。未知费用或用量由界面如实显示。
