# Agent Nexus 开发约束

当前阶段为 Collaboration Observability MVP。长期坚持 **Antigravity-led, Codex-executed, Agent Nexus-observed** 协作模式：Antigravity 负责需求分析、规划、任务分派、独立审查与验收决策；Codex 负责代码实现、测试与执行报告；Agent Nexus 负责真实协作可视化、通信追踪、迭代历史与成果观察。独立调度保留在高级功能；关键节点通过 `report_collaboration_event` 记录公开事件与来源，未经独立审查证据不得标记验收。

- 桌面产品以协作观察为默认入口，以 Claude Desktop 的克制留白、单层轻量标题栏、中性背景与低饱和陶土橙强调为长期视觉参考（不复制其专有品牌与未授权字体）。所有新增 UI 遵循 [UI_DESIGN.md](docs/UI_DESIGN.md)，复用 `renderer/ui.tsx`、颜色和排版令牌，遵循 Windows 高 DPI 下的中文 400/500 字重收敛、本地字体回退、键盘可达、明暗主题与分层真实状态展示。
- 源码和构建位于 `D:/AI_Tools/AgentNexus`，数据库在 `D:/AI_Data/AgentNexus`，新工作区在 `D:/AI_Workspace`，交付文件在 `D:/AI_Output`。日志、备份与测试使用对应 `D:/AI_Logs/AgentNexus`、`D:/AI_Backups/AgentNexus`、`D:/AI_Temp/AgentNexus`。保留已有工作区与 `D:/Codex_skills` 的原有加载和内容，禁止清空真实协作记录。
- 模型、Agent、角色、工作流分离。简单任务单 Agent，复杂节点仅传递必要上下文，优先复用同任务线程，优先使用 `codex_list_models` 已验证的模型及 `low` / `medium` 推理。预算与并行限制必须在调度器落实。串行执行，返工默认关闭且最多一次，经独立验收明确给出修订要求后才允许。禁止递归调度。
- 仅使用官方接入。明确分层区分桌面应用运行、后端正常、MCP 采集、Codex 运行时可用性、Antigravity 最近活动与当前执行状态；未接入、连接失败、未知额度和 Mock 均须如实显示。用户授权前不得开通新付费 API。仅使用本地回环 API、每次启动的会话密钥、隔离 preload、Windows 路径规范化的入口校验、命令白名单与真实权限审批。安全权限不可由模型输出或工作流数据提升。
- UI 验证优先用确定性 Mock 与无推理实机截图/样式核验，真实验收优先利用真实协作事件链与无推理握手，默认额外模型测试调用为 0 次。完成后清理本轮创建的临时脚本、截图、测试目录与无用进程，保留正式源码、依赖、构建产物、测试代码与真实协作历史。
