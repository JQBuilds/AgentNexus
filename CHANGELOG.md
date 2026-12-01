# Changelog

All notable changes to Agent Nexus are documented in this file.
Versioning follows [Semantic Versioning](https://semver.org/).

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
