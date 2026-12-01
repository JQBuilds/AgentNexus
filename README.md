# Agent Nexus

Agent Nexus 是 Windows 上独立运行的聊天优先 Agent 桌面工作台。默认通过本机官方 Codex App Server 和已登录的 ChatGPT 运行，首次执行使用只读。DeepSeek Harness、Claude 和 Antigravity 可在 Agent 管理录入对应的官方 API Key。密钥由 Windows DPAPI 加密，付费接口在每次运行首次调用前要求确认。

在 PowerShell 运行：

```powershell
& "D:\AI_Tools\AgentNexus\Start-AgentNexus.ps1"
```

项目机器使用 D 盘现有 Python 3.12 和 Node.js。切换 Python 可在当前 PowerShell 设置 `NEXUS_PYTHON`；新 Python 环境需要按 `backend/requirements.txt` 安装依赖。修改前端源码后给脚本加 `-Build`。本地构建和依赖均在项目目录或 D 盘运行数据目录。

Ctrl+N 新建会话，Ctrl+B 切换侧栏，Ctrl+Enter 发送。工作流页面可编辑、保存、导入和导出当前画布，随后在聊天底部选择「自定义工作流」执行，也可使用「自动编排」。写入指定目录时每次需要批准。Codex 运行时需要额外权限的请求由桥接器拒绝，打开本机 Codex 客户端可单独处理这些请求。

本机已安装的可选运行时位于 `D:/AI_Data/AgentNexus/providers`。迁移或重装时，DeepSeek Harness 使用 `@deepseek-ai/dsh@0.2.2-rc.5` 安装到 `providers/deepseek` 前缀，Google Antigravity 使用 `pip --target .../providers/antigravity` 安装 `google-antigravity==0.1.24`。Claude 使用 HTTPS 连接，无独立 CLI 要求。Codex 使用支持命名权限档案的官方 CLI。

`node .\node_modules\electron\cli.js . --phase2-smoke` 使用隔离的 Mock Agent 验证串行交接、审批、取消和实时画布。Codex 无推理握手检查见 `backend/tests/probe_codex.py`。

[产品需求](docs/PRD.md) · [界面规范](docs/UI_DESIGN.md) · [架构](docs/ARCHITECTURE.md) · [路线](docs/ROADMAP.md)

上游 `antigravity-codex-mcp` 为 MIT 项目，版权与授权见 [LICENSE](LICENSE)。
