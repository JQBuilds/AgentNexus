# Changelog

All notable changes to Agent Nexus are documented in this file.
Versioning follows [Semantic Versioning](https://semver.org/).

## [0.2.0] - 2026-12-02

### Added
- Read-only SSH observation of Linux collaboration logs with persistent byte cursors, rotation handling, and isolated Mock diagnostics.
- SSH source management in Agent & MCP settings, including local SSH alias discovery, connection testing, and configuration import and export.
- Host filtering and source badges across collaboration sessions, live workflows, desktop status, and notifications.

## [0.1.2] - 2026-12-01

### Changed
- Integrated the approved A·N Monogram across application and desktop brand icons.

## [0.1.1] - 2026-12-01

### Added
- **Official GitHub Releases Remote Update Channel (`JQBuilds/AgentNexus`)**: Configured `electron-builder` GitHub Releases metadata (`latest.yml` SHA-512) alongside `SHA256SUMS.txt` and added controlled publishing script (`scripts/publish-github-release.ps1`) with pre-upload secret scanning.
- **5-Layer Verified Update & Rollback Architecture**:
  1. Strict HTTPS host & repository prefix allowlisting (`api.github.com` / `github.com/JQBuilds/AgentNexus`).
  2. Dual cryptographic integrity verification (SHA-256 `SHA256SUMS.txt` + SHA-512 & byte size `latest.yml`) plus real Windows `Get-AuthenticodeSignature` inspection before allowing user-confirmed install.
  3. Three-step user-authorized workflow (Check -> Download & Verify -> Backup & Launch Installer; zero silent background installs).
  4. SQLite `PRAGMA user_version` database compatibility gate (`/system/db-compatibility`) verifying integrity and schema range before upgrade.
  5. Automatic pre-update SQLite online backup (`D:\AgentNexus\backups\pre-update-*`), `update-transaction.json` startup health guard, and one-click historical version rollback from `D:\AgentNexus\releases`.

## [0.1.0] - 2026-12-01

### Added
- **Windows Desktop Installer (NSIS x64)**: Self-contained Electron + PyInstaller backend installer (`AgentNexus-Setup-0.1.0-x64.exe`), defaulting to `D:\Program Files\Agent Nexus`, supporting custom install directory, Start Menu & Desktop shortcuts, upgrade-in-place, and standard Windows uninstaller that preserves user data.
- **Unified D:\AgentNexus Storage Layout**: Centralized path configuration (`desktop/paths.cjs`, `backend/paths.py`) separating source, releases, data, workspace, output, logs, backups, and temp from the official installation directory while preserving `D:\Codex_skills` untouched.
- **Official Brand Icon Set**: Independent desaturated terracotta orange multi-agent orbital emblem (`icon.ico`, `icon.png`, `tray.ico`, `tray.png`, and renderer SVG).
- **Standalone Process Lifecycle**: Single-instance lock with tray restore, automatic local loopback FastAPI backend management, crash detection with manual restart, and clean teardown that only terminates Agent Nexus's own child process without affecting Antigravity, Codex, or the external MCP bridge.
- **Windows System Tray**: Live status tooltip & menu driven by real collaboration events, double-click restore, quick workspace & session shortcuts, and configurable close-to-tray behavior without triggering background model inference.
- **Windows Native Notifications**: Per-category desktop alerts (Codex completed/failed, Antigravity review submitted, approval required, session completed, local update found) with deduplication, throttling, click-to-navigate, and privacy mode enabled by default.
- **Claude Desktop-Style Settings Page**: 7 categories (General, Appearance, Storage, Agent & MCP, Notifications, Data & Backup, About & Updates), including font size & density controls, path validation & backup-before-data-migration, SQLite safe online backup, and temp test cleanup.
- **Versioned Config Export & Import**: `schema_version: 1` structured config export stripping all credentials/tokens/executables, plus schema-validated import with diff preview and automatic pre-import backup.
- **Local Release & Update Manager**: Honest local version scanning under `D:\AgentNexus\releases` with SHA-256 checksum verification against `SHA256SUMS.txt` (explicitly reporting that remote auto-update channels are not yet configured).
- **Keyboard Shortcuts**: `Ctrl+N` (Home), `Ctrl+B` (Toggle sidebar), `Ctrl+,` (Settings), `Alt+Left`/`Alt+Right` (Back/Forward), `Ctrl+Enter` (Send advanced run), `Escape` (Close sheets/menus).

### Security & Notes
- Preserves Electron `contextIsolation`, `sandbox`, `nodeIntegration: false`, loopback-only backend with per-launch random token, and Windows DPAPI credential storage.
- Local build is unsigned (no commercial code-signing certificate attached); SHA-256 verification is provided in `SHA256SUMS.txt`.
