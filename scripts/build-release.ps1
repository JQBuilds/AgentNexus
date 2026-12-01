param(
  [switch]$SkipBackend,
  [switch]$SkipInstallDeps
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root

$env:NEXUS_ROOT = 'D:\AgentNexus'
$env:npm_config_cache = 'D:\AgentNexus\data\npm-cache'
$env:ELECTRON_CACHE = 'D:\AgentNexus\data\electron-cache'
$env:electron_config_cache = $env:ELECTRON_CACHE
$env:ELECTRON_BUILDER_CACHE = 'D:\AgentNexus\data\electron-builder-cache'
$env:PIP_CACHE_DIR = 'D:\AgentNexus\data\pip-cache'
$env:TEMP = 'D:\AgentNexus\temp'
$env:TMP = $env:TEMP
New-Item -ItemType Directory -Path $env:TEMP, $env:ELECTRON_BUILDER_CACHE, $env:PIP_CACHE_DIR -Force | Out-Null

$pkg = Get-Content -Raw -Path (Join-Path $root 'package.json') | ConvertFrom-Json
$version = $pkg.version
$commit = (git -C $root rev-parse --short HEAD 2>$null)
if (-not $commit) { $commit = 'unknown' }
$buildDate = (Get-Date).ToUniversalTime().ToString('yyyy-MM-ddTHH:mm:ssZ')

Write-Host "=== Agent Nexus Release Build v$version ($commit) ==="

# 1. Stamp build-info.json
$buildInfo = [ordered]@{
  version = $version
  buildDate = $buildDate
  gitCommit = $commit
  signed = $false
  channel = 'local'
}
$buildInfo | ConvertTo-Json -Depth 4 | Set-Content -Path (Join-Path $root 'desktop\build-info.json') -Encoding UTF8

# 2. Typecheck & Vite build
Write-Host "--- Typecheck & Vite build ---"
npm.cmd run typecheck
if ($LASTEXITCODE -ne 0) { throw "typecheck failed" }
npm.cmd run build
if ($LASTEXITCODE -ne 0) { throw "vite build failed" }

# 3. Build self-contained PyInstaller backend
if (-not $SkipBackend) {
  Write-Host "--- Building PyInstaller backend ---"
  $venv = 'D:\AgentNexus\temp\pyinstaller-venv'
  $pyBase = if (Test-Path 'D:\Program Files\Python\python.exe') { 'D:\Program Files\Python\python.exe' } else { 'D:\Anaconda3\python.exe' }
  if (-not (Test-Path (Join-Path $venv 'Scripts\python.exe'))) {
    & $pyBase -m venv $venv
    if ($LASTEXITCODE -ne 0) { throw "venv creation failed" }
  }
  $venvPy = Join-Path $venv 'Scripts\python.exe'
  if (-not $SkipInstallDeps) {
    & $venvPy -m pip install --upgrade --quiet -r (Join-Path $root 'backend\requirements.txt') pyinstaller
    if ($LASTEXITCODE -ne 0) { throw "pip install failed" }
  }
  $pyWork = 'D:\AgentNexus\temp\pyinstaller-work'
  $pyDist = Join-Path $root 'build'
  if (Test-Path (Join-Path $pyDist 'backend')) {
    Remove-Item -Recurse -Force (Join-Path $pyDist 'backend')
  }
  & $venvPy -m PyInstaller --noconfirm --clean --distpath $pyDist --workpath $pyWork (Join-Path $root 'backend\agent-nexus-backend.spec')
  if ($LASTEXITCODE -ne 0) { throw "PyInstaller build failed" }
  $backendExe = Join-Path $root 'build\backend\agent-nexus-backend.exe'
  if (-not (Test-Path $backendExe)) { throw "Backend exe missing: $backendExe" }
  Write-Host "Backend bundle ready: $backendExe"
}

# 4. Package Electron NSIS x64 installer
Write-Host "--- Packaging Electron NSIS x64 installer ---"
if (Test-Path (Join-Path $root 'release-dist')) {
  Remove-Item -Recurse -Force (Join-Path $root 'release-dist')
}
npx.cmd electron-builder --win nsis --x64 --publish never
if ($LASTEXITCODE -ne 0) { throw "electron-builder failed" }

$installerName = "AgentNexus-Setup-$version-x64.exe"
$builtInstaller = Join-Path $root "release-dist\$installerName"
if (-not (Test-Path $builtInstaller)) { throw "Installer not found: $builtInstaller" }

# 5. Assemble release folder in D:\AgentNexus\releases\v<version>\
$releaseDir = "D:\AgentNexus\releases\v$version"
New-Item -ItemType Directory -Path $releaseDir -Force | Out-Null
$destInstaller = Join-Path $releaseDir $installerName
Copy-Item -LiteralPath $builtInstaller -Destination $destInstaller -Force

$hash = (Get-FileHash -Algorithm SHA256 -LiteralPath $destInstaller).Hash.ToLower()
$bytes = [System.IO.File]::ReadAllBytes($destInstaller)
$sha512 = [Convert]::ToBase64String([System.Security.Cryptography.SHA512]::HashData($bytes))
$sizeBytes = $bytes.Length

$builtLatestYml = Join-Path $root 'release-dist\latest.yml'
$destLatestYml = Join-Path $releaseDir 'latest.yml'
if (Test-Path $builtLatestYml) {
  $ymlContent = (Get-Content -Raw -LiteralPath $builtLatestYml).TrimEnd()
  if ($ymlContent -notmatch 'minDbSchema:') {
    $ymlContent += "`r`nminDbSchema: 1`r`ntargetDbSchema: 1`r`n"
  }
  Set-Content -Path $destLatestYml -Value $ymlContent -Encoding UTF8 -NoNewline
} else {
  @"
version: $version
files:
  - url: $installerName
    sha512: $sha512
    size: $sizeBytes
path: $installerName
sha512: $sha512
releaseDate: '$buildDate'
minDbSchema: 1
targetDbSchema: 1
"@ | Set-Content -Path $destLatestYml -Encoding UTF8
}

$ymlSha256 = (Get-FileHash -Algorithm SHA256 -LiteralPath $destLatestYml).Hash.ToLower()
@(
  "$hash  $installerName",
  "$ymlSha256  latest.yml"
) | Set-Content -Path (Join-Path $releaseDir 'SHA256SUMS.txt') -Encoding UTF8

@"
# Agent Nexus v$version Release Notes

- **Version**: v$version
- **Git Commit**: $commit
- **Build Date (UTC)**: $buildDate
- **Platform**: Windows x64 (NSIS Installer)
- **Official Update Channel**: https://github.com/JQBuilds/AgentNexus/releases
- **Installer**: ``$installerName`` ($sizeBytes bytes)
- **SHA-256**: ``$hash``
- **SHA-512 (Base64)**: ``$sha512``
- **DB Schema Compatibility**: ``minDbSchema: 1`` / ``targetDbSchema: 1``
- **Signature**: Unsigned (local build; verified via HTTPS GitHub Releases + ``SHA256SUMS.txt`` & ``latest.yml``)

## Highlights
- Configured official GitHub Releases remote update channel (``JQBuilds/AgentNexus``) with 5-layer update security:
  1. Strict HTTPS host & repository allowlist.
  2. Dual cryptographic verification (``SHA256SUMS.txt`` SHA-256 + ``latest.yml`` SHA-512 & byte size) plus Windows Authenticode inspection.
  3. Three-step user-authorized upgrade (Check -> Download & Verify -> Auto-Backup & Launch Installer; zero silent background installs).
  4. SQLite ``user_version`` database compatibility pre-check before upgrade.
  5. Automatic pre-update SQLite online backup, transaction tracking, and one-click historical version rollback.
- Preserves unified ``D:\AgentNexus`` data layout separated from ``D:\Program Files\Agent Nexus`` and keeps ``D:\Codex_skills`` untouched.
"@ | Set-Content -Path (Join-Path $releaseDir 'RELEASE_NOTES.md') -Encoding UTF8

@"
# Agent Nexus v$version 安装、升级与卸载说明

## 系统要求
- Windows 10 / 11 (x64)
- 无需手动安装 Python 或 Node.js 运行环境（前端与后端均已自包含打包）。
- 外部 Agent（Antigravity、Codex CLI 等）仍通过各自官方渠道独立安装与登录。

## 安装步骤
1. 校验安装包完整性：
   ````powershell
   Get-FileHash -Algorithm SHA256 ".\$installerName"
   ````
   核对结果与 ``SHA256SUMS.txt`` 一致。
2. 双击运行 ``$installerName``：
   - 默认安装目录：``D:\Program Files\Agent Nexus``（可在向导中自由修改）。
   - 若选择 ``D:\Program Files\Agent Nexus``，Windows UAC 将依法请求管理员写入授权；如选择当前用户可写目录，则无需管理员权限。
   - 向导支持创建桌面快捷方式与开始菜单快捷方式。
3. 安装完成后，通过桌面快捷方式、开始菜单或 ``D:\Program Files\Agent Nexus\AgentNexus.exe`` 直接启动。

## 目录与数据隔离
- 程序安装目录：``D:\Program Files\Agent Nexus``
- 应用数据（SQLite 与配置）：``D:\AgentNexus\data``
- 工作区 / 产物 / 日志 / 备份 / 临时目录：``D:\AgentNexus\{workspace,output,logs,backups,temp}``
- 既有 Codex Skills：``D:\Codex_skills``（保持原位不改动）

## 覆盖升级
- 直接运行新版本 ``AgentNexus-Setup-<version>-x64.exe`` 覆盖安装至原目录即可，默认保留 ``D:\AgentNexus`` 全部用户数据与协作历史。

## 卸载
- 通过 Windows「设置 → 应用」或安装目录中的卸载程序卸载。
- 卸载仅移除应用程序文件、快捷方式及自身注册信息，**默认完整保留** ``D:\AgentNexus``、``D:\Codex_skills`` 与外部 Agent 配置。
"@ | Set-Content -Path (Join-Path $releaseDir 'INSTALL.md') -Encoding UTF8

@"
# Agent Nexus v$version Known Issues

1. **Unsigned Installer**: No commercial Windows code-signing certificate is configured for this local build. Windows SmartScreen may display an unknown publisher prompt; always verify ``SHA256SUMS.txt`` and ``latest.yml`` before launching.
2. **User-Authorized Upgrade Flow**: Remote updates via GitHub Releases (``JQBuilds/AgentNexus``) require explicit user confirmation after dual SHA-256 / SHA-512 verification and automatic SQLite backup; background silent installation is intentionally disabled until commercial code signing is configured.
3. **Language Selection Scope**: Switching language to English in Settings persists the preference, while primary desktop UI copy remains Simplified Chinese in v$version.
4. **External Agent Dependencies**: Antigravity, Codex CLI, DeepSeek Harness, and optional paid API providers are external dependencies and are not bundled into this installer.
"@ | Set-Content -Path (Join-Path $releaseDir 'KNOWN_ISSUES.md') -Encoding UTF8

Write-Host "=== RELEASE READY: $releaseDir ==="
Write-Host "Installer: $destInstaller ($sizeBytes bytes)"
Write-Host "SHA256:    $hash"
