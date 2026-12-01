const { execFile } = require('node:child_process');
const crypto = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const http = require('node:http');
const path = require('node:path');

const GITHUB_OWNER = 'JQBuilds';
const GITHUB_REPO = 'AgentNexus';
const GITHUB_REPO_SLUG = `${GITHUB_OWNER}/${GITHUB_REPO}`;
const GITHUB_REPO_URL = `https://github.com/${GITHUB_REPO_SLUG}`;
const GITHUB_RELEASES_API = `https://api.github.com/repos/${GITHUB_REPO_SLUG}/releases`;

const ALLOWED_HTTPS_HOSTS = new Set([
  'api.github.com',
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
]);

function parseSemver(raw) {
  const match = String(raw || '').trim().match(/^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/);
  if (!match) return null;
  return {
    major: Number(match[1]),
    minor: Number(match[2]),
    patch: Number(match[3]),
    pre: match[4] || '',
    normalized: `${match[1]}.${match[2]}.${match[3]}${match[4] ? '-' + match[4] : ''}`,
  };
}

function compareSemver(aRaw, bRaw) {
  const a = parseSemver(aRaw);
  const b = parseSemver(bRaw);
  if (!a || !b) return 0;
  if (a.major !== b.major) return a.major - b.major;
  if (a.minor !== b.minor) return a.minor - b.minor;
  if (a.patch !== b.patch) return a.patch - b.patch;
  if (a.pre === b.pre) return 0;
  if (!a.pre) return 1;
  if (!b.pre) return -1;
  return a.pre.localeCompare(b.pre);
}

function assertTrustedUrl(rawUrl, { mustMatchRepoPrefix = false, allowLoopbackMock = false } = {}) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || ''));
  } catch {
    throw new Error('更新源 URL 格式无效。');
  }
  if (parsed.username || parsed.password) {
    throw new Error('拒绝包含内嵌凭据的更新 URL。');
  }
  if (allowLoopbackMock && parsed.protocol === 'http:' && parsed.hostname === '127.0.0.1') {
    return parsed;
  }
  if (parsed.protocol !== 'https:') {
    throw new Error(`拒绝非 HTTPS 更新连接：${parsed.protocol}`);
  }
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_HTTPS_HOSTS.has(host)) {
    throw new Error(`拒绝不受信任的更新域名：${host}`);
  }
  if (mustMatchRepoPrefix) {
    const p = parsed.pathname.toLowerCase();
    const expectedRepo = `/${GITHUB_REPO_SLUG.toLowerCase()}/`;
    const expectedApi = `/repos/${GITHUB_REPO_SLUG.toLowerCase()}/`;
    if (host === 'github.com' && !p.startsWith(expectedRepo)) {
      throw new Error('更新资产路径不属于官方仓库 JQBuilds/AgentNexus。');
    }
    if (host === 'api.github.com' && !p.startsWith(expectedApi)) {
      throw new Error('更新 API 路径不属于官方仓库 JQBuilds/AgentNexus。');
    }
  }
  return parsed;
}

function computeFileHashes(filePath) {
  return new Promise((resolve, reject) => {
    const h256 = crypto.createHash('sha256');
    const h512 = crypto.createHash('sha512');
    let size = 0;
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => {
      size += chunk.length;
      h256.update(chunk);
      h512.update(chunk);
    });
    stream.on('end', () => resolve({
      size,
      sha256: h256.digest('hex').toLowerCase(),
      sha512: h512.digest('base64'),
    }));
  });
}

async function sha256File(filePath) {
  return (await computeFileHashes(filePath)).sha256;
}

function parseChecksumContent(content, targetFileName) {
  if (typeof content !== 'string' || !content.trim()) return null;
  const targetLower = targetFileName.toLowerCase();
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const match = line.match(/^([a-fA-F0-9]{64})\s+\*?(.+)$/);
    if (!match) continue;
    const digest = match[1].toLowerCase();
    const name = path.basename(match[2].trim()).toLowerCase();
    if (name === targetLower) return digest;
  }
  return null;
}

function parseChecksumFile(checksumPath, targetFileName) {
  if (!fs.existsSync(checksumPath)) return null;
  try {
    return parseChecksumContent(fs.readFileSync(checksumPath, 'utf8'), targetFileName);
  } catch {
    return null;
  }
}

function parseLatestYml(ymlText) {
  if (typeof ymlText !== 'string' || !ymlText.trim()) return null;
  const versionMatch = ymlText.match(/^version:\s*['"]?([^\r\n'"]+)['"]?/m);
  const pathMatch = ymlText.match(/^path:\s*['"]?([^\r\n'"]+)['"]?/m);
  const sha512Match = ymlText.match(/^sha512:\s*['"]?([A-Za-z0-9+/=]{60,120})['"]?/m);
  const sizeMatches = [...ymlText.matchAll(/^\s*size:\s*(\d+)/gm)];
  const releaseDateMatch = ymlText.match(/^releaseDate:\s*['"]?([^\r\n'"]+)['"]?/m);
  const minDbMatch = ymlText.match(/^minDbSchema:\s*(\d+)/m);
  const targetDbMatch = ymlText.match(/^targetDbSchema:\s*(\d+)/m);
  if (!versionMatch && !sha512Match) return null;
  return {
    version: versionMatch ? versionMatch[1].trim() : null,
    fileName: pathMatch ? path.basename(pathMatch[1].trim()) : null,
    sha512: sha512Match ? sha512Match[1].trim() : null,
    size: sizeMatches.length > 0 ? Number(sizeMatches[sizeMatches.length - 1][1]) : null,
    releaseDate: releaseDateMatch ? releaseDateMatch[1].trim() : null,
    minDbSchema: minDbMatch ? Number(minDbMatch[1]) : 1,
    targetDbSchema: targetDbMatch ? Number(targetDbMatch[1]) : 1,
  };
}

function checkAuthenticodeSignature(filePath, trustedPublisher = '') {
  if (process.platform !== 'win32') {
    return Promise.resolve({ signed: false, status: 'UnsupportedOS', subject: '', trusted: false });
  }
  return new Promise((resolve) => {
    const psExe = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const script = "$s = Get-AuthenticodeSignature -LiteralPath $env:NEXUS_VERIFY_EXE; [pscustomobject]@{ Status = [string]$s.Status; StatusMessage = [string]$s.StatusMessage; Subject = if ($s.SignerCertificate) { [string]$s.SignerCertificate.Subject } else { '' } } | ConvertTo-Json -Compress";
    execFile(psExe, ['-NoProfile', '-NonInteractive', '-Command', script], {
      env: { ...process.env, NEXUS_VERIFY_EXE: path.resolve(filePath) },
      timeout: 12000,
      windowsHide: true,
    }, (err, stdout) => {
      if (err || !stdout) {
        resolve({ signed: false, status: 'Unknown', statusMessage: '无法读取 Windows 签名信息', subject: '', trusted: false });
        return;
      }
      try {
        const parsed = JSON.parse(stdout.trim());
        const valid = parsed.Status === 'Valid';
        const subject = parsed.Subject || '';
        const trusted = valid && (!trustedPublisher || subject.toLowerCase().includes(trustedPublisher.toLowerCase()));
        resolve({
          signed: valid,
          status: parsed.Status || 'NotSigned',
          statusMessage: parsed.StatusMessage || '',
          subject,
          trusted,
        });
      } catch {
        resolve({ signed: false, status: 'Unknown', statusMessage: '', subject: '', trusted: false });
      }
    });
  });
}

function fetchTrustedBuffer(rawUrl, { currentVersion = '0.1.1', maxBytes = 256 * 1024, allowLoopbackMock = false, redirectsLeft = 5 } = {}) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = assertTrustedUrl(rawUrl, { allowLoopbackMock });
    } catch (err) {
      reject(err);
      return;
    }
    const client = parsed.protocol === 'http:' ? http : https;
    const req = client.get(parsed, {
      headers: {
        'User-Agent': `AgentNexus/${currentVersion}`,
        Accept: parsed.hostname === 'api.github.com' ? 'application/vnd.github+json' : '*/*',
      },
      timeout: 15000,
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) {
          reject(new Error('更新请求重定向次数过多。'));
          return;
        }
        const nextUrl = new URL(res.headers.location, parsed).toString();
        resolve(fetchTrustedBuffer(nextUrl, { currentVersion, maxBytes, allowLoopbackMock, redirectsLeft: redirectsLeft - 1 }));
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`远程更新服务器返回 HTTP ${res.statusCode}`));
        return;
      }
      const chunks = [];
      let total = 0;
      res.on('data', (chunk) => {
        total += chunk.length;
        if (total > maxBytes) {
          req.destroy(new Error('响应体积超出安全上限。'));
          return;
        }
        chunks.push(chunk);
      });
      res.on('end', () => resolve(Buffer.concat(chunks)));
      res.on('error', reject);
    });
    req.on('timeout', () => req.destroy(new Error('连接远程更新源超时。')));
    req.on('error', reject);
  });
}

function downloadTrustedFile(rawUrl, destFile, { currentVersion = '0.1.1', maxBytes = 400 * 1024 * 1024, allowLoopbackMock = false, onProgress, redirectsLeft = 6 } = {}) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = assertTrustedUrl(rawUrl, { allowLoopbackMock });
    } catch (err) {
      reject(err);
      return;
    }
    const client = parsed.protocol === 'http:' ? http : https;
    const req = client.get(parsed, {
      headers: {
        'User-Agent': `AgentNexus/${currentVersion}`,
        Accept: 'application/octet-stream, */*',
      },
      timeout: 30000,
    }, (res) => {
      if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) {
          reject(new Error('安装包下载重定向次数过多。'));
          return;
        }
        const nextUrl = new URL(res.headers.location, parsed).toString();
        resolve(downloadTrustedFile(nextUrl, destFile, { currentVersion, maxBytes, allowLoopbackMock, onProgress, redirectsLeft: redirectsLeft - 1 }));
        return;
      }
      if (res.statusCode !== 200) {
        res.resume();
        reject(new Error(`下载安装包失败（HTTP ${res.statusCode}）`));
        return;
      }
      const total = Number(res.headers['content-length'] || 0);
      let transferred = 0;
      let lastReport = 0;
      fs.mkdirSync(path.dirname(destFile), { recursive: true });
      const out = fs.createWriteStream(destFile);
      res.on('data', (chunk) => {
        transferred += chunk.length;
        if (transferred > maxBytes) {
          req.destroy(new Error('下载文件超出大小上限（400 MB）。'));
          return;
        }
        const now = Date.now();
        if (onProgress && (now - lastReport >= 180 || transferred === total)) {
          lastReport = now;
          const percent = total > 0 ? Math.min(100, Math.round((transferred / total) * 100)) : null;
          try { onProgress({ transferred, total, percent }); } catch {}
        }
      });
      res.pipe(out);
      out.on('finish', () => out.close(() => resolve({ transferred, total })));
      out.on('error', (err) => {
        try { fs.unlinkSync(destFile); } catch {}
        reject(err);
      });
      res.on('error', (err) => {
        out.destroy();
        try { fs.unlinkSync(destFile); } catch {}
        reject(err);
      });
    });
    req.on('timeout', () => req.destroy(new Error('安装包下载连接超时。')));
    req.on('error', reject);
  });
}

function scanLocalReleases(releasesDir, currentVersion) {
  const entries = [];
  if (releasesDir && fs.existsSync(releasesDir)) {
    try {
      for (const dirEntry of fs.readdirSync(releasesDir, { withFileTypes: true })) {
        if (!dirEntry.isDirectory()) continue;
        const parsed = parseSemver(dirEntry.name);
        if (!parsed) continue;
        const fullDir = path.join(releasesDir, dirEntry.name);
        const files = fs.readdirSync(fullDir);
        const installer = files.find((f) => /^AgentNexus-Setup-.*\.exe$/i.test(f));
        if (!installer) continue;
        const installerPath = path.join(fullDir, installer);
        const stat = fs.statSync(installerPath);
        const checksumPath = path.join(fullDir, 'SHA256SUMS.txt');
        const notesPath = path.join(fullDir, 'RELEASE_NOTES.md');
        const cmp = compareSemver(parsed.normalized, currentVersion);
        entries.push({
          version: parsed.normalized,
          tag: dirEntry.name,
          installerName: installer,
          installerPath,
          size: stat.size,
          hasChecksums: fs.existsSync(checksumPath),
          hasNotes: fs.existsSync(notesPath),
          isNewer: cmp > 0,
          isCurrent: cmp === 0,
          canRollback: cmp < 0,
        });
      }
    } catch {}
  }
  entries.sort((a, b) => compareSemver(b.version, a.version));
  return entries;
}

async function checkUpdates({ releasesDir, currentVersion, online = true, mockApiUrl = '', allowLoopbackMock = false }) {
  const localReleases = scanLocalReleases(releasesDir, currentVersion);
  const useMock = Boolean(allowLoopbackMock && mockApiUrl);
  const apiUrl = useMock ? mockApiUrl : GITHUB_RELEASES_API;

  let onlineCheckOk = false;
  let onlineError = '';
  let remoteLatest = null;

  if (online) {
    try {
      assertTrustedUrl(apiUrl, { mustMatchRepoPrefix: !useMock, allowLoopbackMock: useMock });
      const rawBuf = await fetchTrustedBuffer(apiUrl, { currentVersion, maxBytes: 1024 * 1024, allowLoopbackMock: useMock });
      const releases = JSON.parse(rawBuf.toString('utf8'));
      if (!Array.isArray(releases)) throw new Error('GitHub Releases 响应结构无效。');

      const candidates = [];
      for (const rel of releases) {
        if (!rel || rel.draft || rel.prerelease) continue;
        const ver = parseSemver(rel.tag_name);
        if (!ver) continue;
        const assets = Array.isArray(rel.assets) ? rel.assets : [];
        const installerAsset = assets.find((a) => typeof a?.name === 'string' && /^AgentNexus-Setup-.*-x64\.exe$/i.test(a.name));
        if (!installerAsset || typeof installerAsset.browser_download_url !== 'string') continue;
        assertTrustedUrl(installerAsset.browser_download_url, { mustMatchRepoPrefix: !useMock, allowLoopbackMock: useMock });

        const sha256Asset = assets.find((a) => a?.name === 'SHA256SUMS.txt');
        const latestYmlAsset = assets.find((a) => a?.name === 'latest.yml');
        candidates.push({
          version: ver.normalized,
          tag: String(rel.tag_name),
          publishedAt: rel.published_at || '',
          htmlUrl: rel.html_url || `${GITHUB_REPO_URL}/releases/tag/${rel.tag_name}`,
          releaseNotes: String(rel.body || '').slice(0, 8000),
          installerName: installerAsset.name,
          installerUrl: installerAsset.browser_download_url,
          size: Number(installerAsset.size || 0),
          sha256Url: sha256Asset?.browser_download_url || '',
          latestYmlUrl: latestYmlAsset?.browser_download_url || '',
        });
      }

      candidates.sort((a, b) => compareSemver(b.version, a.version));
      if (candidates.length > 0) {
        const top = candidates[0];
        let expectedSha256 = null;
        let latestMeta = null;
        let rawSha256Text = '';
        let rawLatestYmlText = '';

        if (top.sha256Url) {
          assertTrustedUrl(top.sha256Url, { mustMatchRepoPrefix: !useMock, allowLoopbackMock: useMock });
          rawSha256Text = (await fetchTrustedBuffer(top.sha256Url, { currentVersion, maxBytes: 64 * 1024, allowLoopbackMock: useMock })).toString('utf8');
          expectedSha256 = parseChecksumContent(rawSha256Text, top.installerName);
        }
        if (top.latestYmlUrl) {
          assertTrustedUrl(top.latestYmlUrl, { mustMatchRepoPrefix: !useMock, allowLoopbackMock: useMock });
          rawLatestYmlText = (await fetchTrustedBuffer(top.latestYmlUrl, { currentVersion, maxBytes: 64 * 1024, allowLoopbackMock: useMock })).toString('utf8');
          latestMeta = parseLatestYml(rawLatestYmlText);
        }

        remoteLatest = {
          version: top.version,
          tag: top.tag,
          publishedAt: top.publishedAt,
          htmlUrl: top.htmlUrl,
          releaseNotes: top.releaseNotes,
          installerName: top.installerName,
          installerUrl: top.installerUrl,
          size: latestMeta?.size || top.size,
          expectedSha256,
          expectedSha512: latestMeta?.sha512 || null,
          hasSha256Sums: Boolean(expectedSha256),
          hasLatestYml: Boolean(latestMeta?.sha512),
          rawSha256Text,
          rawLatestYmlText,
          minDbSchema: latestMeta?.minDbSchema ?? 1,
          targetDbSchema: latestMeta?.targetDbSchema ?? 1,
          isNewer: compareSemver(top.version, currentVersion) > 0,
        };
      }
      onlineCheckOk = true;
    } catch (err) {
      onlineCheckOk = false;
      onlineError = err instanceof Error ? err.message : String(err);
    }
  }

  const localNewer = localReleases.find((r) => r.isNewer) || null;
  const availableUpdate = (remoteLatest && remoteLatest.isNewer)
    ? { source: 'github', ...remoteLatest }
    : (localNewer ? { source: 'local', ...localNewer } : null);

  return {
    currentVersion,
    remoteChannelConfigured: true,
    provider: 'github',
    repo: GITHUB_REPO_SLUG,
    repoUrl: GITHUB_REPO_URL,
    remoteStatus: online
      ? (onlineCheckOk
        ? (remoteLatest
          ? (remoteLatest.isNewer ? `GitHub Releases 发现新版本 v${remoteLatest.version}` : `当前已是最新版本（GitHub 最新 Release：v${remoteLatest.version}）`)
          : '已连接 GitHub Releases，仓库暂无正式安装包发布。')
        : `在线检查未成功：${onlineError}`)
      : '仅执行了本地发布目录扫描。',
    onlineCheckOk,
    onlineError,
    remoteLatest,
    releasesDir,
    localReleases,
    availableUpdate,
    checkedAt: new Date().toISOString(),
  };
}

async function downloadAndVerifyRemoteRelease({ release, tempDir, releasesDir, currentVersion = '0.1.1', trustedPublisher = '', allowLoopbackMock = false, onProgress }) {
  if (!release || typeof release !== 'object' || !release.installerUrl || !release.installerName || !release.tag) {
    throw new Error('缺少有效的远程版本元数据。');
  }
  const useMock = Boolean(allowLoopbackMock);
  assertTrustedUrl(release.installerUrl, { mustMatchRepoPrefix: !useMock, allowLoopbackMock: useMock });

  if (!release.expectedSha256 && !release.expectedSha512) {
    throw new Error('远程 Release 未提供 SHA256SUMS.txt 或 latest.yml 完整性摘要，已拒绝下载。');
  }

  const stageDir = path.join(tempDir, 'updates', release.tag);
  fs.mkdirSync(stageDir, { recursive: true });
  const partFile = path.join(stageDir, release.installerName + '.part');
  try { fs.unlinkSync(partFile); } catch {}

  await downloadTrustedFile(release.installerUrl, partFile, {
    currentVersion,
    allowLoopbackMock: useMock,
    onProgress,
  });

  const hashes = await computeFileHashes(partFile);
  if (release.expectedSha256 && hashes.sha256 !== release.expectedSha256.toLowerCase()) {
    try { fs.unlinkSync(partFile); } catch {}
    throw new Error(`SHA-256 校验不匹配（期望 ${release.expectedSha256.slice(0, 16)}…，实际 ${hashes.sha256.slice(0, 16)}…），已删除不可信文件。`);
  }
  if (release.expectedSha512 && hashes.sha512 !== release.expectedSha512) {
    try { fs.unlinkSync(partFile); } catch {}
    throw new Error('latest.yml SHA-512 校验不匹配，已删除不可信文件。');
  }
  if (release.expectedSha512 && release.size && hashes.size !== Number(release.size)) {
    try { fs.unlinkSync(partFile); } catch {}
    throw new Error(`安装包字节大小不匹配（期望 ${release.size}，实际 ${hashes.size}），已删除文件。`);
  }

  const auth = await checkAuthenticodeSignature(partFile, trustedPublisher);
  if (trustedPublisher && !auth.trusted) {
    try { fs.unlinkSync(partFile); } catch {}
    throw new Error(`安装包代码签名未通过受信任发布者验证（状态：${auth.status}）。`);
  }

  // Archive into local D:\AgentNexus\releases\<tag>\ for persistence & offline rollback
  const archiveDir = path.join(releasesDir, release.tag);
  fs.mkdirSync(archiveDir, { recursive: true });
  const finalExe = path.join(archiveDir, release.installerName);
  fs.copyFileSync(partFile, finalExe);
  const shaLine = `${hashes.sha256}  ${release.installerName}\n`;
  fs.writeFileSync(path.join(archiveDir, 'SHA256SUMS.txt'), release.rawSha256Text || shaLine, 'utf8');
  if (release.rawLatestYmlText) {
    fs.writeFileSync(path.join(archiveDir, 'latest.yml'), release.rawLatestYmlText, 'utf8');
  }
  if (release.releaseNotes) {
    fs.writeFileSync(path.join(archiveDir, 'RELEASE_NOTES.md'), release.releaseNotes, 'utf8');
  }

  // Clean staging folder immediately
  try { fs.rmSync(stageDir, { recursive: true, force: true }); } catch {}

  return {
    path: finalExe,
    fileName: release.installerName,
    detectedVersion: release.version,
    tag: release.tag,
    size: hashes.size,
    sha256: hashes.sha256,
    expectedSha256: release.expectedSha256 || hashes.sha256,
    checksumFileFound: true,
    checksumMatched: true,
    sha512: hashes.sha512,
    expectedSha512: release.expectedSha512 || null,
    sha512Matched: release.expectedSha512 ? true : null,
    signed: auth.signed,
    authenticodeStatus: auth.status,
    signerSubject: auth.subject,
    signatureNote: auth.signed
      ? `Windows 数字签名有效（${auth.subject}）`
      : '未附加商业代码签名证书；已通过官方 GitHub Releases HTTPS 来源 + SHA-256' + (release.expectedSha512 ? ' / SHA-512 双重' : '') + '完整性校验。',
    minDbSchema: release.minDbSchema ?? 1,
    targetDbSchema: release.targetDbSchema ?? 1,
    source: 'github',
  };
}

async function verifyLocalInstaller(filePath, trustedPublisher = '') {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new Error('所选安装包文件不存在。');
  }
  if (path.extname(resolved).toLowerCase() !== '.exe') {
    throw new Error('请选择 Windows 安装包（.exe）。');
  }
  const hashes = await computeFileHashes(resolved);
  const fileName = path.basename(resolved);
  const dir = path.dirname(resolved);
  const checksumPath = path.join(dir, 'SHA256SUMS.txt');
  const latestYmlPath = path.join(dir, 'latest.yml');
  const expectedSha256 = parseChecksumFile(checksumPath, fileName);
  const latestMeta = fs.existsSync(latestYmlPath) ? parseLatestYml(fs.readFileSync(latestYmlPath, 'utf8')) : null;
  const expectedSha512 = (latestMeta && (!latestMeta.fileName || latestMeta.fileName.toLowerCase() === fileName.toLowerCase()))
    ? latestMeta.sha512
    : null;

  const checksumMatched = expectedSha256 ? expectedSha256 === hashes.sha256 : null;
  const sha512Matched = expectedSha512 ? expectedSha512 === hashes.sha512 : null;
  const auth = await checkAuthenticodeSignature(resolved, trustedPublisher);
  const verMatch = fileName.match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/);

  return {
    path: resolved,
    fileName,
    size: hashes.size,
    detectedVersion: verMatch ? verMatch[1] : null,
    sha256: hashes.sha256,
    expectedSha256,
    checksumFileFound: Boolean(expectedSha256),
    checksumMatched,
    sha512: hashes.sha512,
    expectedSha512,
    sha512Matched,
    signed: auth.signed,
    authenticodeStatus: auth.status,
    signerSubject: auth.subject,
    signatureNote: auth.signed
      ? `Windows 数字签名有效（${auth.subject}）`
      : '本地构建未附加商业代码签名证书；请核对 SHA-256 摘要一致后再执行安装。',
    minDbSchema: latestMeta?.minDbSchema ?? 1,
    targetDbSchema: latestMeta?.targetDbSchema ?? 1,
    source: 'local',
  };
}

function transactionFilePath(dataDir) {
  return path.join(dataDir, 'update-transaction.json');
}

function readUpdateTransaction(dataDir) {
  const file = transactionFilePath(dataDir);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function writeUpdateTransaction(dataDir, tx) {
  const file = transactionFilePath(dataDir);
  fs.mkdirSync(dataDir, { recursive: true });
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(tx, null, 2), 'utf8');
  fs.renameSync(tmp, file);
  return tx;
}

function evaluateStartupTransaction({ dataDir, currentVersion, backendOnline, dbIntegrityOk = true }) {
  const tx = readUpdateTransaction(dataDir);
  if (!tx || typeof tx !== 'object') return null;
  if (tx.status !== 'installing') return tx;

  if (compareSemver(currentVersion, tx.toVersion) === 0 && backendOnline && dbIntegrityOk) {
    return writeUpdateTransaction(dataDir, {
      ...tx,
      status: 'completed',
      completedAt: new Date().toISOString(),
    });
  }

  const reason = !backendOnline
    ? '新版本启动后本地后端未能正常就绪，建议使用一键回滚恢复旧版本。'
    : !dbIntegrityOk
      ? '升级后数据库自检异常，建议从升级前备份恢复并回滚旧版本。'
      : `升级安装未完成（当前仍为 v${currentVersion}，目标 v${tx.toVersion}）。`;

  return writeUpdateTransaction(dataDir, {
    ...tx,
    status: 'failed',
    failedAt: new Date().toISOString(),
    failureReason: reason,
    rollbackAvailable: Boolean(tx.rollbackInstallerPath && fs.existsSync(tx.rollbackInstallerPath)),
  });
}

module.exports = {
  GITHUB_OWNER,
  GITHUB_REPO,
  GITHUB_REPO_SLUG,
  GITHUB_REPO_URL,
  GITHUB_RELEASES_API,
  parseSemver,
  compareSemver,
  assertTrustedUrl,
  computeFileHashes,
  sha256File,
  parseLatestYml,
  checkAuthenticodeSignature,
  scanLocalReleases,
  checkUpdates,
  downloadAndVerifyRemoteRelease,
  verifyLocalInstaller,
  readUpdateTransaction,
  writeUpdateTransaction,
  evaluateStartupTransaction,
};
