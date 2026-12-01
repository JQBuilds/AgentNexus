# Agent Nexus：多 Agent 可视化桌面编排平台开发任务

## 当前产品定位

Collaboration Observability MVP。Antigravity-led, Codex-executed, Agent Nexus-observed。默认观察 Antigravity → Codex 的真实通信、任务与结果。下文是历史规格，独立调度保留为高级功能。

你是本项目的主要软件架构师与开发执行者。请直接在本机进行项目开发，而不是仅提供设计方案。

## 1. 项目来源与目标

基于以下开源项目进行二次开发：

https://github.com/poliucode/antigravity-codex-mcp

原项目是 Google Antigravity 调度本机 OpenAI Codex 的 MCP 桥接服务。

新项目暂定名为 Agent Nexus。

目标是将其扩展为独立运行的 Windows 多 Agent 可视化桌面软件，不再依赖 Antigravity 作为唯一主控端。

产品体验参考：

- Claude Desktop 的聊天交互体验。
- n8n 的可视化工作流编辑。
- AI Coding Agent 的任务执行与文件操作。
- 原项目的实时任务监控和订阅额度监控。

不得仅在原 MCP 面板中增加几个模型按钮。需要建立真正独立的桌面客户端和通用工作流引擎。

## 2. 固定路径

- 原项目：D:\AI_Tools\antigravity-codex-mcp
- 新项目：D:\AI_Tools\AgentNexus
- 用户已有 Skills：D:\Codex_skills
- 工作区：D:\AI_Workspace
- 工作产物：D:\AI_Output
- 数据库与应用数据：D:\AI_Data\AgentNexus
- 日志：D:\AI_Logs\AgentNexus
- 备份：D:\AI_Backups\AgentNexus
- 临时文件：D:\AI_Temp\AgentNexus

所有可自定义的源码、依赖缓存、编译产物、运行数据、测试文件及安装包优先放在 D 盘。

不得破坏已有项目、已有 Skills、登录状态和软件配置。

原项目保留不动，在新目录中进行二次开发，保留原项目 MIT 许可证和版权声明。

## 3. 产品核心架构

实现以下解耦：

- Model：具体模型。
- Agent：具有工具、会话和执行能力的运行时。
- Role：Planner、Executor、Reviewer 等角色。
- Workflow：负责组织 Agent 的执行顺序和任务依赖。

角色不得与具体厂商硬绑定。

默认决策者：

- Claude
- Google Antigravity

默认执行者：

- OpenAI Codex
- DeepSeek Harness

所有 Agent 均可以根据工作流需要切换角色。

## 4. Agent 接入要求

建立统一 AgentAdapter 接口，至少包含：

- health
- capabilities
- list_models
- create_session
- execute
- stream_events
- cancel
- usage
- close

Codex：

优先复用原项目官方 codex app-server --stdio JSON-RPC 客户端、模型发现、Git 审计和遥测模块。

DeepSeek Harness：

官方仓库：https://github.com/deepseek-ai/deepseek-harness

优先使用官方支持的 SDK、JSON-RPC、ACP 或 headless 模式。不要用普通聊天 API 冒充完整 Harness。检查实际版本和接口，并锁定兼容版本。

Antigravity：

优先使用官方 Python SDK 或受支持的 CLI 接口。

Claude：

使用官方 Claude API 或 Claude Agent SDK，遵循实际认证和使用政策，不擅自复用个人订阅凭证。

所有接口必须依据当前官方文档及本机实际版本实现。

不得逆向网页、提取 Cookie、伪造 OAuth、使用不明第三方中转或绕过官方配额。

未经用户授权，不启用新的付费 API 调用。

暂未接入的 Agent 应明确标记为未配置或未实现，不得伪造连接状态、模型列表、额度或运行结果。

## 5. 技术栈

默认采用：

- Electron
- React
- TypeScript
- Tailwind CSS
- shadcn/ui
- React Flow
- Zustand
- Python 3.11+
- FastAPI
- WebSocket
- asyncio
- SQLite
- Pydantic
- Git

优先复用原项目中可复用的代码。

如发现必须调整技术栈，应记录原因，避免无关的架构复杂化。

不引入 Docker、Redis、Kubernetes、云数据库或不必要的微服务。

## 6. 桌面客户端设计

采用现代、简洁、专业的 Claude Desktop 风格，而不是直接复制品牌视觉资产。

默认深色主题，预留浅色主题和中英文切换能力。

左侧导航：

- 新建任务
- 工作台
- 工作流
- Agent 管理
- Skills & MCP
- 工作产物
- 运行记录
- 额度与用量
- 设置

中央区域：

支持聊天工作台与可视化工作流编辑器切换。

右侧属性栏：

- Agent 选择
- 模型选择
- 推理等级
- 任务提示词
- 工作目录
- 权限
- 输入与输出
- 超时及重试配置
- 实时运行状态

底部或独立面板：

- 运行日志
- Agent 调用事件
- Token 使用量
- 修改文件列表
- Git Diff
- 测试结果

支持流式输出、取消任务和明确的错误状态。

## 7. 工作流引擎

采用可序列化的 DAG 工作流定义。

规划支持以下节点：

- Start
- Planner
- Executor
- Reviewer
- Condition
- Parallel
- Merge
- HumanApproval
- Tool
- Output

支持工作流保存、加载、复制、JSON 导入导出和运行状态恢复。

统一运行状态：

pending、queued、running、waiting_approval、completed、failed、cancelled。

同一工作区禁止多个 Agent 同时写入。

并行任务必须使用独立工作区、Git Worktree 或经过验证的文件范围隔离。

禁止无界循环及递归 Agent 自我调用。

第一阶段优先实现简单串行 DAG，复杂节点可后续实现，但不要伪造功能。

## 8. 预设工作流

长期支持：

1. 标准开发：Planner → Codex → DeepSeek Reviewer → Output。
2. 低成本开发：Planner → DeepSeek Harness → 按需 Codex → Output。
3. 高质量开发：Claude → Antigravity Review → HumanApproval → Codex → Reviewer。
4. 并行开发：Planner → Codex 与 DeepSeek 并行 → Merge → Reviewer。
5. 只读代码审查。
6. 单 Agent 直接执行。

用户可以修改每个节点使用的 Agent、模型、推理等级及工作权限。

## 9. Skills 与 MCP

用户已有 Skills 目录：

D:\Codex_skills

保留并正确识别该目录。

实现 Skills 发现和管理时，优先只读扫描 SKILL.md 元数据，不将整个 Skills 库注入模型上下文。

按任务需要加载相应 Skill。

不同 Agent 的 Skills 格式及加载机制通过适配器处理，不假设所有 Agent 能直接使用 Codex Skills。

禁止覆盖或删除已有 Skills。

原项目的 MCP 接口可以继续作为兼容层，但新项目不能依赖 Antigravity 才能运行。

## 10. Token 和预算控制

将以下规则作为实际调度约束，而不只是提示词：

- 简单任务优先单 Agent。
- 不重复分析同一问题。
- 不传递完整聊天历史。
- 仅向执行者传递结构化任务及必要上下文。
- 优先复用同一任务的会话。
- 优先使用 low 或 medium 推理。
- 不硬编码未经验证的模型名称。
- 自动返工默认最多一次。
- 默认最多两个独立并行任务。
- 设置最大调用次数、运行时间和预算。
- 达到预算限制时暂停后续调度。
- 不伪造无法获取的额度数据。
- 不进行不必要的多模型互审。

## 11. 安全要求

- Electron 启用 contextIsolation，禁用 renderer 的 Node.js 全局访问。
- 使用安全、有限的 preload IPC 接口。
- 后端仅绑定本机回环地址，使用本地会话鉴权。
- 不将任意 shell 命令执行接口直接暴露给前端。
- 工作区路径经过校验，防止越界文件访问。
- 默认最小权限，危险操作需要审批。
- 保留每个 Agent 官方沙箱和审批机制。
- 凭证不写入普通 JSON、日志、SQLite 明文记录或 Git 仓库。
- 不自动执行来源不明的 Skill、MCP 或模型生成脚本。
- Agent 输出只能作为数据或经过验证的任务输入，不能直接获得系统控制权限。

## 12. 分阶段开发

将完整需求保存为项目文档：

- docs/PRD.md
- docs/ARCHITECTURE.md
- docs/ROADMAP.md

在项目根目录建立 AGENTS.md，记录长期开发约束，包括 D 盘路径、低 Token 策略、安全要求及测试残留清理要求。

本轮只完成 Phase 1：

1. 检查原项目环境及可复用模块。
2. 初始化独立 AgentNexus Git 项目。
3. 创建真实可启动的 Electron 桌面窗口。
4. 实现基础聊天界面和可视化工作流画布。
5. 实现 Python 后端及安全本地通信。
6. 实现统一 AgentAdapter 接口。
7. 真实接入 Codex 官方 App Server。
8. 实现基础串行工作流调度。
9. 实现任务状态、流式事件及取消功能。
10. 实现 SQLite 基础存储。
11. 实现其他三个 Agent 的适配器注册结构和明确的未接入状态。
12. 提供 Windows 启动脚本。
13. 保存后续 Phase 2 至 Phase 5 的实现计划。

Phase 1 完成后停止，不擅自扩展到后续阶段。

## 13. 最小化测试

尽量减少真实模型调用。

优先使用确定性的 Mock Adapter、协议握手、配置检查和针对性测试验证：

- 后端是否启动。
- Electron 是否成功打开。
- 前后端是否正常通信。
- 串行工作流是否可以正确执行。
- 取消任务是否正常。
- Codex 是否可以完成协议握手及读取模型列表。
- SQLite 是否能够保存工作流。
- 文件是否存放在指定 D 盘目录。

Mock 测试必须明确标记，不得当作真实模型执行结果。

额外真实模型推理测试默认零次。

仅当握手不能确认核心能力时，且确实有必要，才执行一次低推理、只读、最短回答测试。

禁止完整回归测试、压力测试、重复构建、重复模型调用及生成无关测试项目。

执行必要的增量编译、类型检查及关键路径测试。

## 14. 测试残留清理

所有临时测试文件尽量放在：

D:\AI_Temp\AgentNexus

为每次测试记录实际创建的文件、目录和进程。

测试成功或失败后均执行清理：

- 删除本次生成的临时测试脚本。
- 删除临时测试项目、日志及数据库。
- 删除无用的截图和临时输出。
- 删除本次测试创建且不再需要的缓存。
- 关闭测试启动且不再需要的进程。
- 仅在能够安全识别的情况下删除本次测试遥测记录。

保留正式源码、正式测试代码、构建所需依赖、正式运行数据、正式交付产物及配置备份。

禁止无差别删除、git clean -fdx、删除已有 Skills 或用户文件。

## 15. 本轮交付

最终提供：

- 实际项目路径。
- 可运行的 Windows 桌面 MVP。
- 启动方式。
- 项目需求、架构及开发路线文档。
- 已完成的功能。
- 尚未实现的功能。
- 实际 Agent 接入状态。
- 最小化测试结果。
- 额外模型调用次数。
- 测试残留清理结果。
- 下一阶段开发建议。

保持汇报简洁，不输出大量无关日志。

现在检查本地环境并开始 Phase 1 实际开发。