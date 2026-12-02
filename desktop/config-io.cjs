const fs = require('node:fs');
const path = require('node:path');
const { PATH_KEYS, validateDirectoryPath } = require('./paths.cjs');
const { mergeNotificationPrefs } = require('./notifications.cjs');

const SCHEMA_VERSION = 1;
const FORBIDDEN_KEYS = new Set([
  'api_key', 'apikey', 'token', 'oauth_token', 'access_token', 'refresh_token',
  'cookie', 'cookies', 'password', 'secret', 'credentials', 'credential',
  'executable', 'command', 'args', 'script', 'shell', 'env',
]);

function scanForbidden(obj, trail = '', depth = 0) {
  if (depth > 8 || obj == null) return;
  if (Array.isArray(obj)) {
    obj.forEach((item, idx) => scanForbidden(item, `${trail}[${idx}]`, depth + 1));
    return;
  }
  if (typeof obj === 'object') {
    for (const [k, v] of Object.entries(obj)) {
      const low = String(k).toLowerCase();
      if (FORBIDDEN_KEYS.has(low)) {
        throw new Error(`配置包含受限的敏感或可执行字段：${trail ? trail + '.' : ''}${k}`);
      }
      scanForbidden(v, trail ? `${trail}.${k}` : k, depth + 1);
    }
  }
}

function buildExportDocument({ appVersion, prefs, paths, backendConfig }) {
  return {
    schema_version: SCHEMA_VERSION,
    app: 'Agent Nexus',
    app_version: appVersion,
    exported_at: new Date().toISOString(),
    ui: {
      theme: prefs.theme,
      language: prefs.language,
      startupBehavior: prefs.startupBehavior,
      defaultHome: prefs.defaultHome,
      closeAction: prefs.closeAction,
      trayEnabled: prefs.trayEnabled,
      autoCheckUpdates: Boolean(prefs.autoCheckUpdates),
      fontSize: prefs.fontSize,
      sidebarWidth: prefs.sidebarWidth,
      density: prefs.density,
      rememberBounds: prefs.rememberBounds,
    },
    notifications: mergeNotificationPrefs(prefs.notifications),
    paths: {
      workspace: paths.workspace,
      output: paths.output,
      logs: paths.logs,
      backups: paths.backups,
      temp: paths.temp,
      skills: paths.skills,
      releases: paths.releases,
    },
    agents: Array.isArray(backendConfig?.agents) ? backendConfig.agents : [],
    workflow: backendConfig?.workflow || null,
    ssh_sources: backendConfig?.ssh_sources ?? [],
    observation: backendConfig?.observation || { mode: 'readonly_jsonl' },
  };
}

function validateAndDiffImport({ rawDoc, currentPrefs, currentPaths, backendDiffs }) {
  if (!rawDoc || typeof rawDoc !== 'object' || Array.isArray(rawDoc)) {
    throw new Error('配置文件必须是 JSON 对象。');
  }
  if (rawDoc.schema_version !== SCHEMA_VERSION) {
    throw new Error(`不支持的配置版本（仅支持 schema_version: ${SCHEMA_VERSION}）。`);
  }
  scanForbidden(rawDoc);

  const diffs = [];
  const nextPrefs = {};

  if (rawDoc.ui !== undefined) {
    if (!rawDoc.ui || typeof rawDoc.ui !== 'object') throw new Error('ui 字段格式无效。');
    const validators = {
      theme: (v) => ['light', 'dark', 'system'].includes(v),
      language: (v) => ['zh-CN', 'en-US'].includes(v),
      startupBehavior: (v) => ['open', 'minimized'].includes(v),
      defaultHome: (v) => ['observe', 'live', 'projects'].includes(v),
      closeAction: (v) => ['exit', 'tray'].includes(v),
      trayEnabled: (v) => typeof v === 'boolean',
      autoCheckUpdates: (v) => typeof v === 'boolean',
      fontSize: (v) => ['compact', 'default', 'comfortable'].includes(v),
      sidebarWidth: (v) => Number.isFinite(v) && v >= 220 && v <= 380,
      density: (v) => ['compact', 'comfortable'].includes(v),
      rememberBounds: (v) => typeof v === 'boolean',
    };
    for (const [key, check] of Object.entries(validators)) {
      if (rawDoc.ui[key] === undefined) continue;
      if (!check(rawDoc.ui[key])) throw new Error(`ui.${key} 的取值无效。`);
      nextPrefs[key] = rawDoc.ui[key];
      if (currentPrefs[key] !== rawDoc.ui[key]) {
        diffs.push({ section: '界面与通用偏好', key, current: currentPrefs[key], next: rawDoc.ui[key] });
      }
    }
  }

  let nextNotifications = null;
  if (rawDoc.notifications !== undefined) {
    if (!rawDoc.notifications || typeof rawDoc.notifications !== 'object') {
      throw new Error('notifications 字段格式无效。');
    }
    nextNotifications = mergeNotificationPrefs(rawDoc.notifications);
    const curN = mergeNotificationPrefs(currentPrefs.notifications);
    for (const key of ['enabled', 'backgroundOnly', 'privacyMode']) {
      if (curN[key] !== nextNotifications[key]) {
        diffs.push({ section: '通知偏好', key, current: curN[key], next: nextNotifications[key] });
      }
    }
    for (const [k, v] of Object.entries(nextNotifications.categories)) {
      if (curN.categories[k] !== v) {
        diffs.push({ section: '通知类别', key: k, current: curN.categories[k], next: v });
      }
    }
  }

  const nextPaths = {};
  if (rawDoc.paths !== undefined) {
    if (!rawDoc.paths || typeof rawDoc.paths !== 'object') throw new Error('paths 字段格式无效。');
    // Note: data directory is intentionally NOT overwritten by config import to protect SQLite DB
    const importablePathKeys = PATH_KEYS.filter((k) => k !== 'data');
    for (const key of importablePathKeys) {
      if (rawDoc.paths[key] === undefined) continue;
      const checked = validateDirectoryPath(rawDoc.paths[key], { checkWritable: key !== 'skills' });
      if (!checked.ok) throw new Error(`paths.${key}: ${checked.error}`);
      nextPaths[key] = checked.path;
      if (String(currentPaths[key] || '').toLowerCase() !== checked.path.toLowerCase()) {
        diffs.push({ section: '存储路径', key, current: currentPaths[key], next: checked.path });
      }
    }
  }

  if (Array.isArray(backendDiffs)) {
    diffs.push(...backendDiffs);
  }

  return {
    valid: true,
    diffs,
    patch: {
      ui: nextPrefs,
      notifications: nextNotifications,
      paths: nextPaths,
    },
  };
}

function backupBeforeImport(backupsDir, currentExportDoc) {
  fs.mkdirSync(backupsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const dest = path.join(backupsDir, `config-before-import-${stamp}.json`);
  fs.writeFileSync(dest, JSON.stringify(currentExportDoc, null, 2), 'utf8');
  return dest;
}

module.exports = {
  SCHEMA_VERSION,
  buildExportDocument,
  validateAndDiffImport,
  backupBeforeImport,
};
