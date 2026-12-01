const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const DEFAULT_ROOT = 'D:\\AgentNexus';
const DEFAULT_SKILLS = 'D:\\Codex_skills';
const PATH_KEYS = ['workspace', 'output', 'data', 'logs', 'backups', 'temp', 'skills', 'releases'];

function normalizePath(value) {
  return path.resolve(String(value || '').trim());
}

function defaultDerived(rootDir) {
  const root = normalizePath(rootDir || DEFAULT_ROOT);
  return {
    root,
    data: path.join(root, 'data'),
    workspace: path.join(root, 'workspace'),
    output: path.join(root, 'output'),
    logs: path.join(root, 'logs'),
    backups: path.join(root, 'backups'),
    temp: path.join(root, 'temp'),
    releases: path.join(root, 'releases'),
    skills: normalizePath(DEFAULT_SKILLS),
  };
}

function isProtectedSystemPath(targetPath) {
  const resolved = normalizePath(targetPath);
  const parsed = path.parse(resolved);
  if (resolved.toLowerCase() === parsed.root.toLowerCase()) return true;
  const sysRoot = process.env.SystemRoot ? normalizePath(process.env.SystemRoot).toLowerCase() : 'c:\\windows';
  const progFiles = process.env.ProgramFiles ? normalizePath(process.env.ProgramFiles).toLowerCase() : 'c:\\program files';
  const low = resolved.toLowerCase();
  if (low === sysRoot || low.startsWith(sysRoot + '\\')) return true;
  if (low === progFiles) return true;
  return false;
}

function validateDirectoryPath(rawPath, { checkWritable = true } = {}) {
  if (typeof rawPath !== 'string' || !rawPath.trim() || rawPath.length > 512) {
    return { ok: false, error: '路径不能为空且长度不得超过 512 个字符。' };
  }
  const trimmed = rawPath.trim();
  if (!path.isAbsolute(trimmed)) {
    return { ok: false, error: '请提供绝对目录路径。' };
  }
  const resolved = normalizePath(trimmed);
  if (isProtectedSystemPath(resolved)) {
    return { ok: false, error: '禁止选择系统关键目录或磁盘根目录。' };
  }
  try {
    if (fs.existsSync(resolved)) {
      const stat = fs.statSync(resolved);
      if (!stat.isDirectory()) return { ok: false, error: '所选路径不是目录。' };
    } else if (checkWritable) {
      // Check nearest existing parent is writable
      let cursor = resolved;
      while (!fs.existsSync(cursor)) {
        const parent = path.dirname(cursor);
        if (parent === cursor) return { ok: false, error: '目标盘符不存在。' };
        cursor = parent;
      }
      fs.accessSync(cursor, fs.constants.W_OK);
    }
    if (checkWritable && fs.existsSync(resolved)) {
      fs.accessSync(resolved, fs.constants.R_OK | fs.constants.W_OK);
    }
    return { ok: true, path: resolved, exists: fs.existsSync(resolved) };
  } catch {
    return { ok: false, error: '当前用户对该路径没有读写权限或路径不可访问。' };
  }
}

function readOverrides(configFile) {
  try {
    if (!fs.existsSync(configFile)) return {};
    const parsed = JSON.parse(fs.readFileSync(configFile, 'utf8'));
    if (!parsed || typeof parsed !== 'object') return {};
    const cleaned = {};
    for (const key of PATH_KEYS) {
      const val = parsed[key];
      if (typeof val === 'string' && val.trim() && path.isAbsolute(val.trim()) && !isProtectedSystemPath(val.trim())) {
        cleaned[key] = normalizePath(val.trim());
      }
    }
    return cleaned;
  } catch {
    return {};
  }
}

function loadPaths({ smoke = false, testRootOverride = '' } = {}) {
  const baseRoot = normalizePath(process.env.NEXUS_ROOT || DEFAULT_ROOT);
  const defaults = defaultDerived(baseRoot);
  const bootstrapConfigFile = path.join(defaults.data, 'paths.json');

  if (smoke || testRootOverride) {
    const tempBase = normalizePath(process.env.NEXUS_TEMP || defaults.temp);
    fs.mkdirSync(tempBase, { recursive: true });
    const testRoot = testRootOverride
      ? normalizePath(testRootOverride)
      : fs.mkdtempSync(path.join(tempBase, 'smoke-'));
    fs.mkdirSync(testRoot, { recursive: true });
    const isolated = {
      root: testRoot,
      data: path.join(testRoot, 'data'),
      workspace: path.join(testRoot, 'workspace'),
      output: path.join(testRoot, 'output'),
      logs: path.join(testRoot, 'logs'),
      backups: path.join(testRoot, 'backups'),
      temp: path.join(testRoot, 'temp'),
      releases: path.join(testRoot, 'releases'),
      skills: fs.existsSync(DEFAULT_SKILLS) ? normalizePath(DEFAULT_SKILLS) : path.join(testRoot, 'skills'),
      isTest: true,
      testRoot,
      configFile: path.join(testRoot, 'data', 'paths.json'),
    };
    for (const k of ['data', 'workspace', 'output', 'logs', 'backups', 'temp', 'releases']) {
      fs.mkdirSync(isolated[k], { recursive: true });
    }
    return isolated;
  }

  const overrides = readOverrides(bootstrapConfigFile);
  const resolved = {
    root: baseRoot,
    data: normalizePath(process.env.NEXUS_DATA || overrides.data || defaults.data),
    workspace: normalizePath(process.env.NEXUS_WORKSPACE || overrides.workspace || defaults.workspace),
    output: normalizePath(process.env.NEXUS_OUTPUT || overrides.output || defaults.output),
    logs: normalizePath(process.env.NEXUS_LOGS || overrides.logs || defaults.logs),
    backups: normalizePath(process.env.NEXUS_BACKUPS || overrides.backups || defaults.backups),
    temp: normalizePath(process.env.NEXUS_TEMP || overrides.temp || defaults.temp),
    releases: normalizePath(process.env.NEXUS_RELEASES || overrides.releases || defaults.releases),
    skills: normalizePath(process.env.NEXUS_SKILLS || overrides.skills || defaults.skills),
    isTest: false,
    testRoot: null,
    configFile: bootstrapConfigFile,
  };

  for (const k of ['data', 'workspace', 'output', 'logs', 'backups', 'temp', 'releases']) {
    try {
      fs.mkdirSync(resolved[k], { recursive: true });
    } catch {
      // Fallback to OS local appdata temp only if D: is completely unavailable
      if (k === 'temp') resolved.temp = os.tmpdir();
    }
  }
  return resolved;
}

function savePathOverrides(configFile, nextOverrides) {
  const existing = readOverrides(configFile);
  const merged = { ...existing };
  for (const key of PATH_KEYS) {
    if (Object.hasOwn(nextOverrides, key)) {
      const value = nextOverrides[key];
      if (!value) {
        delete merged[key];
      } else {
        const check = validateDirectoryPath(value, { checkWritable: key !== 'skills' });
        if (!check.ok) throw new Error(`${key}: ${check.error}`);
        merged[key] = check.path;
      }
    }
  }
  fs.mkdirSync(path.dirname(configFile), { recursive: true });
  const pending = configFile + '.tmp';
  fs.writeFileSync(pending, JSON.stringify(merged, null, 2), 'utf8');
  fs.renameSync(pending, configFile);
  return merged;
}

module.exports = {
  DEFAULT_ROOT,
  DEFAULT_SKILLS,
  PATH_KEYS,
  defaultDerived,
  isProtectedSystemPath,
  validateDirectoryPath,
  loadPaths,
  savePathOverrides,
};
