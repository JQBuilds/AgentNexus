# Agent Nexus 架构

## 协作观察链路

原 MCP 以追加 JSONL 记录公开任务与遥测（Windows 默认 `D:/AgentNexus/logs/collaboration.jsonl` 与 `D:/AgentNexus/logs/codex-mcp-telemetry.jsonl`，Linux/macOS 默认 `~/.agentnexus/logs/collaboration.jsonl`，并附带 `host` 与脱敏项目短名 `workspace_name`）。Antigravity 通过 `report_collaboration_event` 主动提交规划、任务分派、审查与迭代事件。FastAPI 增量导入 SQLite（`D:/AgentNexus/data/nexus.sqlite3`），按 `event_id` 去重与游标查询；除本地日志文件外，`backend/remote_collector.py` 支持复用本机 `~/.ssh/config` 免密配置（兼容软链接与本地 `Include`），通过固定只读 Python 帧协议（`ssh -o BatchMode=yes` + `os.pread` 字节偏移，严禁自定义远程 Shell 命令）增量拉取远端 Linux 服务器上的 `collaboration.jsonl`。`GET /observation/status` 分层汇总本地与各已启用 SSH 远端采集源状态、活跃任务、Antigravity/Codex 最近活动及已缓存的 Codex 运行时可用性（观察层不主动启动 Codex 进程，不消耗模型）。前端通过 Zustand 单一共享轮询更新会话与状态，避免侧栏与工作台重复轮询。桥接可独立运行，观察文件写入失败不会改变原工具响应。

## 桌面产品化、路径隔离与打包运行时

- **集中式路径管理**：`desktop/paths.cjs` 与 `backend/paths.py` 统一管理默认根目录 `D:\AgentNexus` 及其派生子目录（`data`、`workspace`、`output`、`logs`、`backups`、`temp`、`releases`）与只读 `D:\Codex_skills`。正式安装目录固定默认为 `D:\Program Files\Agent Nexus`，与开发源码（`D:\AgentNexus\source\AgentNexus`）和运行数据彻底分离。隔离冒烟测试通过 `--smoke`/`--observation-smoke`/`--phase5-smoke` 或 `NEXUS_TEST_ROOT` 将全部路径隔离至 `D:\AgentNexus\temp`。
- **双模式后端与独立进程生命周期**：正式安装包使用 PyInstaller（`backend/agent-nexus-backend.spec`）将 FastAPI/Uvicorn/Pydantic/WebSockets 后端打包为自包含 `resources/backend/agent-nexus-backend.exe`，安装后无需系统 Python 或 Node.js；开发态自动回退至本机 Python 运行 `backend/server.py`。Electron 主进程使用单实例锁、随机本地回环端口（`127.0.0.1:0`）与每次启动生成的随机令牌启动后端，监测异常退出并提供手动重启；退出时先调用 `POST /shutdown`，超时仅按自身 `child.pid` 清理子进程树，绝不影响外部 Antigravity、Codex 或原 MCP 进程。
- **系统托盘与原生通知**：`desktop/main.cjs` 与 `desktop/notifications.cjs` 基于真实 `/observation/status` 和新增事件维护托盘状态菜单与 6 类可开关 Windows 桌面通知（按 `event_id` 去重、同类 3 秒节流、默认隐私保护模式、点击跳转对应会话），后台驻留托盘时不触发任何模型推理。
- **配置导入导出与远程更新回滚机制**：`desktop/config-io.cjs` 与后端 `/config/*` 提供带 `schema_version: 1` 的结构化配置导出与校验导入（严格过滤 API Key、Token、Cookie、凭证与可执行路径，导入前展示差异并自动备份至 `D:\AgentNexus\backups`）。`desktop/updater.cjs` 绑定官方 GitHub Releases 渠道（`JQBuilds/AgentNexus`），实施 5 层保护：HTTPS 域名与仓库前缀白名单、`SHA256SUMS.txt` (SHA-256) + `latest.yml` (SHA-512 与文件大小) 双重完整性校验、Windows `Get-AuthenticodeSignature` 实测、后端 `/system/db-compatibility`（SQLite `PRAGMA user_version`）预检、以及升级前自动在线备份与 `update-transaction.json` 启动自检一键回滚。

Electron 主进程启动 FastAPI。后端只监听随机本地回环端口，HTTP 与 WebSocket 使用每次启动生成的会话令牌。渲染进程使用 `contextIsolation`、`sandbox`、禁用 Node、禁用外部连接，只能调用 preload 中列出的操作；主进程 IPC 校验对 Windows `file://` 入口路径进行 `fileURLToPath` + `path.resolve` 大小写无关规范化，兼容不同盘符大小写启动。Markdown 及产物按数据渲染。布局偏好和 SQLite 保留在 `D:\AgentNexus\data`。
`backend/agent_registry.py` 的 `describe()` 对各 Agent 健康检查采用并发探测与超时保护，避免单一适配器阻塞整个页面。

## 连接和权限

- `backend/agent_registry.py` 注册提供商工厂和 Agent 连接配置。连接 ID 和角色分离。公开配置写入 SQLite，API Key 由 Electron 主进程通过 Windows DPAPI 加密到 `D:/AgentNexus/data/agent-credentials.dpapi`，恢复时通过认证本地连接送入内存。渲染层可提交和清除 Key，无法读回。子进程只接收自身需要的凭证。
- Codex 复用上游 MIT 客户端，通过官方 App Server 的 `account/read`、`model/list`、`thread/*` 和 `turn/*` 执行真实会话。使用官方 ChatGPT 登录，进程强制屏蔽 API Key，分别选择 Nexus 只读及工作区写入权限配置。写入先经桌面审批，超出已授予权限的上游请求由桥接端拒绝。Git 检查约束在选定目录，文本 Diff 限长，过滤已知凭证文件类型。Diff 显示该文件的当前未暂存差异，可能包含同一文件此前已有的改动；交接仅发送摘要。
- DeepSeek Harness 锁定 `@deepseek-ai/dsh@0.2.2-rc.5`，通过官方 ACP 创建或恢复会话、读取模型和推理选项、调用及取消。此集成关闭 Harness 原生文件及 PowerShell 执行工具，通过单次运行有效的本地 MCP 提供被授权的文本读写和固定 Git status 命令。路径限制在当前工作区和任务文件约定内，写入和 Git 命令要求单次审批。其余任意命令、联网工具、工作目录切换和下级 Agent 均未开放。ACP 提供已提交文本块和上下文占用；若未回报单次消耗则显示未知。API Key 用于官方 DeepSeek，余额来自官方余额接口。
- Claude 使用官方 Claude Messages API 与模型目录。每次只传当前任务和该连接同角色的短摘要。流输出过滤私有思考事件。此连接只处理文本，预期用于规划、设计与审阅，无本地工具。
- Antigravity 锁定 `google-antigravity==0.1.24`，官方 Windows SDK 在隔离子进程和数据目录中运行，使用用户提供的 Gemini API Key。该连接禁用本地工具、网络搜索、MCP 和子 Agent；SDK 会话可复用。Gemini 官方目录提供可选模型。SDK 没有回报实际型号时界面只显示请求型号。
- 三类 API 连接在每次运行首次调用前分别要求人工确认。没有凭证或连接不可用时会停止，编排不会自行选择付费连接。Claude 和 Antigravity 的桌面登录与此应用授权相互独立。
- 适配器按能力键暴露模型、会话、取消、用量及工具。未来 SDK、CLI、ACP 或 MCP 提供商需要实现 `AgentAdapter` 并在注册表登记，调度器不依赖厂商接口。

## 串行交接

`backend/orchestration.py` 构建单 Agent、自动或自定义 DAG。`backend/handoff.py` 校验 Planner 的任务合同与 Reviewer 的验收结果。合同中的 Agent、工作区、依赖和预算由宿主核对，路径按授权根解析，文件清单是任务约定，不会授予额外文件权限。Executor 运行结果由真实适配器事件构造，交接只发送必要摘要、文件和检查项。可按任务选用最多 3 项 Codex Skill，应用只读取已选内容并按字符预算截取。

调度器串行锁定执行，限制 Agent 调用次数、时间、可回报的 Token 消耗以及最多一次、默认关闭的定向返工。模型内部生成次数和实时计费由各提供商控制，API 费用没有单次回报时显示未知。各节点和 UI 收到同一套运行事件。SQLite 保存历史与配置；中断的任务标明取消，应用重启后不会自动重放。

上游 Codex MCP 基线为 `229884560dd6ea7171d310f2a2924803a35134bc`，版权见根 [LICENSE](../LICENSE)。

官方接口：[Codex App Server](https://learn.chatgpt.com/docs/app-server) · [DeepSeek Harness ACP](https://github.com/deepseek-ai/deepseek-harness/tree/master/packages/acp/acp) · [Claude Messages](https://platform.claude.com/docs/en/api/messages) · [Antigravity SDK](https://antigravity.google/docs/sdk/overview/)
