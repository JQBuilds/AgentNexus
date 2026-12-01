const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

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

function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('error', reject);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
  });
}

function parseChecksumFile(checksumPath, targetFileName) {
  if (!fs.existsSync(checksumPath)) return null;
  try {
    const content = fs.readFileSync(checksumPath, 'utf8');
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
  } catch {}
  return null;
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
        entries.push({
          version: parsed.normalized,
          tag: dirEntry.name,
          installerName: installer,
          installerPath,
          size: stat.size,
          hasChecksums: fs.existsSync(checksumPath),
          hasNotes: fs.existsSync(notesPath),
          isNewer: compareSemver(parsed.normalized, currentVersion) > 0,
        });
      }
    } catch {}
  }
  entries.sort((a, b) => compareSemver(b.version, a.version));
  const newer = entries.find((item) => item.isNewer) || null;
  return {
    currentVersion,
    remoteChannelConfigured: false,
    remoteStatus: '尚未配置可信远程自动更新渠道，当前仅提供本地发布目录检查与手动安装包校验升级。',
    releasesDir,
    localReleases: entries,
    availableUpdate: newer,
    checkedAt: new Date().toISOString(),
  };
}

async function verifyLocalInstaller(filePath) {
  const resolved = path.resolve(filePath);
  if (!fs.existsSync(resolved) || !fs.statSync(resolved).isFile()) {
    throw new Error('所选安装包文件不存在。');
  }
  if (path.extname(resolved).toLowerCase() !== '.exe') {
    throw new Error('请选择 Windows 安装包（.exe）。');
  }
  const stat = fs.statSync(resolved);
  const sha256 = await sha256File(resolved);
  const fileName = path.basename(resolved);
  const checksumPath = path.join(path.dirname(resolved), 'SHA256SUMS.txt');
  const expectedSha256 = parseChecksumFile(checksumPath, fileName);
  const checksumMatched = expectedSha256 ? expectedSha256 === sha256.toLowerCase() : null;
  const verMatch = fileName.match(/(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)/);
  return {
    path: resolved,
    fileName,
    size: stat.size,
    detectedVersion: verMatch ? verMatch[1] : null,
    sha256,
    expectedSha256,
    checksumFileFound: Boolean(expectedSha256),
    checksumMatched,
    signed: false,
    signatureNote: '本地构建版本未附加商业代码签名证书；请仅运行来自可信本地发布目录且 SHA-256 校验一致的安装包。',
  };
}

module.exports = {
  parseSemver,
  compareSemver,
  sha256File,
  scanLocalReleases,
  verifyLocalInstaller,
};
