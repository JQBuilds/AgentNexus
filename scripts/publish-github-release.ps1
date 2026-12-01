param(
  [string]$Version = '',
  [string]$Repo = 'JQBuilds/AgentNexus'
)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root

$gh = 'C:\Program Files\GitHub CLI\gh.exe'
if (-not (Test-Path $gh)) { throw "GitHub CLI not found at $gh" }

if (-not $Version) {
  $pkg = Get-Content -Raw -Path (Join-Path $root 'package.json') | ConvertFrom-Json
  $Version = $pkg.version
}
$tag = if ($Version.StartsWith('v')) { $Version } else { "v$Version" }
$verNum = $tag.TrimStart('v')
$relDir = "D:\AgentNexus\releases\$tag"

if (-not (Test-Path $relDir)) {
  throw "Release directory not found: $relDir. Run scripts/build-release.ps1 first."
}

Write-Host "=== 1. Pre-Upload Security & Secret Scan ==="
$py = if (Test-Path 'D:\Program Files\Python\python.exe') { 'D:\Program Files\Python\python.exe' } else { 'D:\Anaconda3\python.exe' }
& $py -c '
import re, subprocess, sys
from pathlib import Path

repo = Path("D:/AgentNexus/source/AgentNexus")
files = subprocess.check_output(["git", "-C", str(repo), "ls-files"], text=True, encoding="utf-8").splitlines()
bad_ext = {".sqlite", ".sqlite3", ".dpapi", ".jsonl", ".log", ".bak", ".key", ".pem", ".pfx"}
bad = [f for f in files if any(f.lower().endswith(e) for e in bad_ext) or ".env" in f.lower()]
if bad:
    print("BLOCKED: sensitive files tracked in git:", bad)
    sys.exit(1)
pats = [
    re.compile(r"\bsk-[A-Za-z0-9_-]{16,}\b"),
    re.compile(r"\bgh[pousr]_[A-Za-z0-9_]{16,}\b"),
    re.compile(r"\bAIza[A-Za-z0-9_-]{25,}\b"),
    re.compile(r"\bsk-ant-[A-Za-z0-9_-]{16,}\b"),
    re.compile(r"(?i)c:[\\/]users[\\/][a-z0-9._-]+"),
]
for rel in files:
    p = repo / rel
    if p.suffix.lower() in {".png", ".ico"}:
        continue
    txt = p.read_text(encoding="utf-8", errors="ignore")
    for pat in pats:
        m = pat.search(txt)
        if m:
            print(f"BLOCKED: secret/user-path pattern in {rel}: {m.group(0)[:12]}...")
            sys.exit(1)
print(f"Security scan OK across {len(files)} tracked files.")
'
if ($LASTEXITCODE -ne 0) { throw "Pre-upload security scan failed!" }

Write-Host "=== 2. Push Git Branch & Tag ($tag) ==="
git -c credential.helper= -c 'credential.helper=!"C:/Program Files/GitHub CLI/gh.exe" auth git-credential' push origin main
if ($LASTEXITCODE -ne 0) { throw "git push main failed" }

$existingTag = git tag -l $tag
if (-not $existingTag) {
  git tag -a $tag -m "Agent Nexus $tag"
}
git -c credential.helper= -c 'credential.helper=!"C:/Program Files/GitHub CLI/gh.exe" auth git-credential' push origin $tag
if ($LASTEXITCODE -ne 0) { throw "git push tag $tag failed" }

Write-Host "=== 3. Publish GitHub Release ($Repo @ $tag) ==="
$assets = @(
  (Join-Path $relDir "AgentNexus-Setup-$verNum-x64.exe"),
  (Join-Path $relDir 'latest.yml'),
  (Join-Path $relDir 'SHA256SUMS.txt'),
  (Join-Path $relDir 'RELEASE_NOTES.md'),
  (Join-Path $relDir 'INSTALL.md'),
  (Join-Path $relDir 'KNOWN_ISSUES.md')
)
foreach ($a in $assets) {
  if (-not (Test-Path $a)) { throw "Missing required release asset: $a" }
}

& $gh release create $tag @assets --repo $Repo --title "Agent Nexus $tag" --notes-file (Join-Path $relDir 'RELEASE_NOTES.md')
if ($LASTEXITCODE -ne 0) { throw "gh release create failed" }

& $gh release view $tag --repo $Repo --json tagName,url,assets
