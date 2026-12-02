# Agent Nexus 开发约束

当前阶段为 Windows 桌面产品化与正式版本发布（v0.2.0，Collaboration Observability + Remote SSH Multi-Host Support）。长期坚持 **Antigravity-led, Codex-executed, Agent Nexus-observed** 协作模式：Antigravity 负责需求分析、规划、任务分派、独立审查与验收决策；Codex 负责代码实现、测试与执行报告；Agent Nexus 负责真实协作可视化、通信追踪、迭代历史与成果观察。独立调度保留在高级功能；关键节点通过 `report_collaboration_event` 记录公开事件与来源，未经独立审查证据不得标记验收。

- **视觉与 UI 规范**：桌面产品以协作观察为默认入口，以 Claude Desktop 的克制留白、单层轻量标题栏、中性背景与低饱和陶土橙强调为长期视觉参考（保持 Agent Nexus 独立轨道品牌标识，不复制第三方专有品牌与未授权字体）。所有新增 UI 遵循 [UI_DESIGN.md](docs/UI_DESIGN.md)，复用 `renderer/ui.tsx`、颜色和排版令牌，遵循 Windows 高 DPI 下的中文 400/500 字重收敛、本地字体回退、键盘可达、明暗主题、字体大小/密度调节与分层真实状态展示。
- **统一 D 盘目录与正式安装隔离规范（长期约束）**：
  - 项目总目录：`D:\AgentNexus`
  - 开发源码：`D:\AgentNexus\source\AgentNexus`
  - 原 Antigravity-Codex MCP 项目：`D:\AgentNexus\source\antigravity-codex-mcp`
  - 正式安装包与版本管理：`D:\AgentNexus\releases\<version>`
  - 应用数据库与配置：`D:\AgentNexus\data`
  - 开发与科研工作区：`D:\AgentNexus\workspace`
  - 工作产物与报告：`D:\AgentNexus\output`
  - 运行日志、遥测与协作事件：`D:\AgentNexus\logs`
  - 配置与数据备份：`D:\AgentNexus\backups`
  - 临时文件与测试产物：`D:\AgentNexus\temp`
  - 正式软件安装目录：`D:\Program Files\Agent Nexus`（与开发源码及用户数据彻底分离）
  - 用户既有 Codex Skills：`D:\Codex_skills`（保持原位，禁止移动、删除或覆盖）
  - 禁止在 D 盘根目录继续创建零散的 `AI_*` 独立分类文件夹；禁止清空真实协作记录。所有路径通过 `desktop/paths.cjs` 与 `backend/paths.py` 集中派生，禁止在多处源码重复硬编码。
- **打包、远程更新、升级与卸载安全**：正式版通过 PyInstaller + electron-builder (NSIS x64) 自包含打包，不依赖开发源码目录。官方远程更新渠道锁定为 `https://github.com/JQBuilds/AgentNexus/releases`（HTTPS 白名单 + `SHA256SUMS.txt` 与 `latest.yml` 双哈希校验 + Windows 数字签名实测 + SQLite `user_version` 兼容性预检 + 升级前自动在线备份 + 失败一键回滚旧版本；未经用户明确确认严禁静默安装，未经授权严禁自动上传源码或用户数据）。安装/覆盖升级/卸载严格保留 `D:\AgentNexus` 全部用户数据与 `D:\Codex_skills`，禁止卸载程序删除用户数据或影响外部 Antigravity/Codex/原 MCP 进程。
- **多 Agent 与预算控制**：模型、Agent、角色、工作流分离。简单任务单 Agent，复杂节点仅传递必要上下文，优先复用同任务线程，优先使用 `codex_list_models` 已验证的模型及 `low` / `medium` 推理。预算与并行限制必须在调度器落实。串行执行，返工默认关闭且最多一次，经独立验收明确给出修订要求后才允许。禁止递归调度。
- **官方接入与安全基线**：仅使用官方接入。明确分层区分桌面应用运行、后端正常、MCP 采集、Codex 运行时可用性、Antigravity 最近活动与当前执行状态；未接入、连接失败、未知额度、未配置远程更新渠道、未签名构建与 Mock 均须如实显示。用户授权前不得开通新付费 API。仅使用本地回环 API、每次启动的会话密钥、隔离 preload、Windows 路径规范化的入口校验、命令白名单与真实权限审批。安全权限不可由模型输出或工作流数据提升。
- **最小化验证与残留清理**：UI 验证优先用确定性 Mock 与隔离冒烟，真实验收优先利用真实协作事件链与无推理握手，默认额外模型测试调用为 0 次。完成后清理本轮在 `D:\AgentNexus\temp` 创建的临时脚本、截图、测试目录与无用进程，保留正式源码、依赖、正式安装包、发布记录、测试代码与真实协作历史。
