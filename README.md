# Agent Nexus

Agent Nexus 是 Windows 上独立运行的本地多 Agent 协作观察与桌面工作台，长期坚持 **Antigravity-led, Codex-executed, Agent Nexus-observed** 协作模式。

## 正式版安装、在线更新与卸载（Windows x64）

- **官方 GitHub 仓库与更新源**：https://github.com/JQBuilds/AgentNexus/releases
- **本地正式安装包归档**：`D:\AgentNexus\releases\v0.2.0\AgentNexus-Setup-0.2.0-x64.exe`（附 `latest.yml`、`SHA256SUMS.txt`、`RELEASE_NOTES.md`、`INSTALL.md`、`KNOWN_ISSUES.md`，同时保留历史版本用于随时回滚）
- **Remote SSH 远端协作观察**：支持在远程 Linux 服务器通过 `antigravity-codex-mcp/scripts/install-remote-mcp.sh` 部署跨平台 MCP 桥接，在 Agent Nexus「设置 → Agent 与 MCP」启用本机 `~/.ssh/config` 主机只读增量采集，统一在 Windows 桌面端查看多主机协作会话与通知。
- **默认正式安装位置**：`D:\Program Files\Agent Nexus`（支持安装向导自定义路径，自包含 Electron 前端与 PyInstaller Python 后端，安装后无需手动运行 `npm` / `pip` / PowerShell）
- **启动方式**：桌面快捷方式、开始菜单「Agent Nexus」，或直接双击 `D:\Program Files\Agent Nexus\AgentNexus.exe`
- **在线更新与回滚**：在「设置 → 关于与更新」点击「检查在线更新」，通过 HTTPS 白名单拉取 GitHub Releases 新版本，经 SHA-256 + SHA-512 双哈希校验、数据库兼容性预检与自动 SQLite 备份后由用户确认启动升级；支持一键回滚至 `D:\AgentNexus\releases` 中的历史版本。
- **卸载**：通过 Windows「设置 → 应用」或安装目录卸载程序移除，仅删除应用程序文件、快捷方式及自身注册项，**默认完整保留** `D:\AgentNexus` 与 `D:\Codex_skills`。

## 统一 D 盘目录结构

| 用途 | 路径 |
| --- | --- |
| 项目总目录 | `D:\AgentNexus` |
| 开发源码 | `D:\AgentNexus\source\AgentNexus` |
| 原 Antigravity-Codex MCP | `D:\AgentNexus\source\antigravity-codex-mcp` |
| 正式安装包与版本管理 | `D:\AgentNexus\releases` |
| 应用数据库与配置 | `D:\AgentNexus\data` |
| 开发与科研工作区 | `D:\AgentNexus\workspace` |
| 工作产物与报告 | `D:\AgentNexus\output` |
| 日志、遥测与协作事件 | `D:\AgentNexus\logs` |
| 配置与数据备份 | `D:\AgentNexus\backups` |
| 临时文件与测试产物 | `D:\AgentNexus\temp` |
| 正式软件安装目录 | `D:\Program Files\Agent Nexus` |
| 既有 Codex Skills（保持不变） | `D:\Codex_skills` |

## 开发环境运行与打包构建

在 PowerShell 运行开发版：

```powershell
& "D:\AgentNexus\source\AgentNexus\Start-AgentNexus.ps1"
```

构建正式 Windows x64 安装包（自包含 PyInstaller 后端 + NSIS 安装包 + 发布清单）：

```powershell
& "D:\AgentNexus\source\AgentNexus\scripts\build-release.ps1"
```

隔离冒烟测试（零模型调用，隔离在 `D:\AgentNexus\temp\smoke-*`）：

```powershell
.\node_modules\electron\dist\electron.exe . --observation-smoke
.\node_modules\electron\dist\electron.exe . --phase5-smoke
```

## 快捷键与安全说明

- `Ctrl+N` 回到协作首页，`Ctrl+B` 折叠侧栏，`Ctrl+,` 打开设置，`Alt+←/→` 后退/前进，`Ctrl+Enter` 发送高级任务。
- 外部 Agent（Antigravity、Codex CLI、DeepSeek Harness、Claude API）保持独立官方安装与认证，不打包进安装程序；付费 API Key 使用 Windows DPAPI 加密存储在 `D:\AgentNexus\data\agent-credentials.dpapi`。
- 本机可选运行时位于 `D:\AgentNexus\data\providers`。

[产品需求](docs/PRD.md) · [界面规范](docs/UI_DESIGN.md) · [架构](docs/ARCHITECTURE.md) · [路线](docs/ROADMAP.md) · [变更日志](CHANGELOG.md)

上游 `antigravity-codex-mcp` 为 MIT 项目，版权与授权见 [LICENSE](LICENSE)。
