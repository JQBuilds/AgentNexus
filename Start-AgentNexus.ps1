param([switch]$Build)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
$env:NEXUS_ROOT = 'D:\AgentNexus'
$env:npm_config_cache = 'D:\AgentNexus\data\npm-cache'
$env:ELECTRON_CACHE = 'D:\AgentNexus\data\electron-cache'
$env:electron_config_cache = $env:ELECTRON_CACHE
$env:NODE_DISABLE_COMPILE_CACHE = "1"
$env:TEMP = 'D:\AgentNexus\temp'
$env:TMP = $env:TEMP
New-Item -ItemType Directory -Path $env:TEMP -Force | Out-Null
if (!(Test-Path -LiteralPath 'node_modules/electron/dist/electron.exe')) {
    npm.cmd ci --no-fund --no-audit
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
}
if ($Build -or !(Test-Path -LiteralPath 'dist/index.html')) {
    npm.cmd run build
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
}
npm.cmd start
exit $LASTEXITCODE
