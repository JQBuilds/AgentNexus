const {
  app, BrowserWindow, Menu, Tray, clipboard, dialog, ipcMain, nativeImage, safeStorage, screen, session, shell,
} = require('electron');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const readline = require('node:readline');
const { pathToFileURL, fileURLToPath } = require('node:url');

const { loadPaths, savePathOverrides, validateDirectoryPath, PATH_KEYS } = require('./paths.cjs');
const { DEFAULT_NOTIFICATIONS, mergeNotificationPrefs, NotificationManager } = require('./notifications.cjs');
const { scanLocalReleases, verifyLocalInstaller } = require('./updater.cjs');
const { buildExportDocument, validateAndDiffImport, backupBeforeImport } = require('./config-io.cjs');

const root = path.resolve(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
const appVersion = pkg.version || '0.1.0';

let buildInfo = { version: appVersion, buildDate: '', gitCommit: 'unknown', signed: false, channel: 'local' };
try {
  const rawBuild = JSON.parse(fs.readFileSync(path.join(__dirname, 'build-info.json'), 'utf8'));
  buildInfo = { ...buildInfo, ...rawBuild, version: appVersion };
} catch {}

const phase2Smoke = process.argv.includes('--phase2-smoke');
const observeSmoke = process.argv.includes('--observation-smoke');
const phase5Smoke = process.argv.includes('--phase5-smoke');
const smoke = phase5Smoke || observeSmoke || phase2Smoke || process.argv.includes('--smoke');
const testRootArg = process.env.NEXUS_TEST_ROOT || '';
const paths = loadPaths({ smoke, testRootOverride: testRootArg });

const data = paths.data;
const temp = paths.temp;
const workspace = paths.workspace;
const output = paths.output;
const logs = paths.logs;
const backups = paths.backups;
const releases = paths.releases;
const skills = paths.skills;

for (const folder of [data, temp, workspace, output, logs, backups, releases, path.join(data, 'session')]) {
  fs.mkdirSync(folder, { recursive: true });
}

app.setPath('userData', data);
app.setPath('sessionData', path.join(data, 'session'));
app.setPath('temp', temp);
app.setName('Agent Nexus');
app.setAppUserModelId('local.agentnexus.desktop');

function resolveAsset(relPath) {
  const candidates = [];
  if (app.isPackaged) {
    candidates.push(path.join(process.resourcesPath, relPath));
    candidates.push(path.join(process.resourcesPath, 'build', path.basename(relPath)));
  }
  candidates.push(path.join(root, relPath));
  candidates.push(path.join(root, 'build', path.basename(relPath)));
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate;
  }
  return '';
}

const entryFile = path.resolve(root, 'dist/index.html');
function isMainEntry(url) {
  if (typeof url !== 'string' || !url.startsWith('file:')) return false;
  try {
    const resolved = path.resolve(fileURLToPath(url));
    return process.platform === 'win32'
      ? resolved.toLowerCase() === entryFile.toLowerCase()
      : resolved === entryFile;
  } catch {
    return false;
  }
}

const token = randomBytes(32).toString('hex');
let child = null;
let port = 0;
let socket = null;
let mainWindow = null;
let tray = null;
let retry = null;
let bgPollTimer = null;
let quitting = false;
let forceQuit = false;
let launchError = '';
let exitCode = 0;
let childExit = Promise.resolve();
let backendOnline = false;
let lastObservedSeq = null;
let lastObservationSummary = null;
let latestSessionId = '';

const DEFAULT_PREFS = {
  theme: 'system',
  sidebar: true,
  sidebarWidth: 280,
  language: 'zh-CN',
  startupBehavior: 'open',
  defaultHome: 'observe',
  closeAction: 'exit',
  trayEnabled: true,
  launchAtLogin: false,
  fontSize: 'default',
  density: 'comfortable',
  rememberBounds: true,
  bounds: { width: 1330, height: 870 },
  maximized: false,
  notifications: DEFAULT_NOTIFICATIONS,
};

const preferencesFile = path.join(data, 'desktop.json');
function loadPrefs() {
  try {
    const raw = JSON.parse(fs.readFileSync(preferencesFile, 'utf8'));
    return {
      ...DEFAULT_PREFS,
      ...raw,
      bounds: { ...DEFAULT_PREFS.bounds, ...(raw.bounds || {}) },
      notifications: mergeNotificationPrefs(raw.notifications),
    };
  } catch {
    return { ...DEFAULT_PREFS, notifications: mergeNotificationPrefs(DEFAULT_NOTIFICATIONS) };
  }
}

let prefs = loadPrefs();
function savePreferences() {
  const pending = preferencesFile + '.tmp';
  fs.writeFileSync(pending, JSON.stringify(prefs, null, 2), { encoding: 'utf8' });
  fs.renameSync(pending, preferencesFile);
}

function publicPreferences() {
  return {
    theme: prefs.theme,
    sidebar: prefs.sidebar,
    sidebarWidth: prefs.sidebarWidth,
    language: prefs.language,
    startupBehavior: prefs.startupBehavior,
    defaultHome: prefs.defaultHome,
    closeAction: prefs.closeAction,
    trayEnabled: prefs.trayEnabled,
    launchAtLogin: prefs.launchAtLogin,
    fontSize: prefs.fontSize,
    density: prefs.density,
    rememberBounds: prefs.rememberBounds,
    notifications: mergeNotificationPrefs(prefs.notifications),
  };
}

function applyLoginItem(enabled) {
  if (smoke || !app.isPackaged) return;
  try {
    app.setLoginItemSettings({
      openAtLogin: Boolean(enabled),
      path: process.execPath,
      args: prefs.startupBehavior === 'minimized' ? ['--start-minimized'] : [],
    });
  } catch {}
}

function resolveBackendCommand() {
  if (process.env.NEXUS_BACKEND_EXE && fs.existsSync(process.env.NEXUS_BACKEND_EXE)) {
    return { exe: process.env.NEXUS_BACKEND_EXE, args: [], cwd: data, bundled: true };
  }
  const bundledCandidates = [];
  if (app.isPackaged) {
    bundledCandidates.push(path.join(process.resourcesPath, 'backend', 'agent-nexus-backend.exe'));
  }
  bundledCandidates.push(path.join(root, 'build', 'backend', 'agent-nexus-backend.exe'));
  for (const exe of bundledCandidates) {
    if (app.isPackaged && fs.existsSync(exe)) {
      return { exe, args: [], cwd: data, bundled: true };
    }
  }
  const pythonCandidates = [
    process.env.NEXUS_PYTHON,
    'D:\\Program Files\\Python\\python.exe',
    'D:\\Anaconda3\\python.exe',
    'python',
  ].filter(Boolean);
  const python = pythonCandidates.find((p) => p === 'python' || fs.existsSync(p)) || 'python';
  return { exe: python, args: ['-B', path.join(root, 'backend', 'server.py')], cwd: root, bundled: false };
}

function killOwnBackend(targetChild) {
  if (!targetChild || targetChild.exitCode !== null || !targetChild.pid) return;
  if (process.platform === 'win32') {
    try {
      const killer = spawn(path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'taskkill.exe'),
        ['/PID', String(targetChild.pid), '/T', '/F'],
        { windowsHide: true, stdio: 'ignore' });
      killer.unref();
    } catch {
      try { targetChild.kill(); } catch {}
    }
  } else {
    try { targetChild.kill(); } catch {}
  }
}

function broadcastBackendStatus() {
  mainWindow?.webContents.send('nexus:backend-status', {
    online: backendOnline,
    error: launchError,
    pid: child?.pid || null,
  });
  refreshTrayMenu();
}

function startBackendProcess() {
  const cmd = resolveBackendCommand();
  launchError = '';
  port = 0;
  backendOnline = false;

  const env = {
    ...process.env,
    PYTHONDONTWRITEBYTECODE: '1',
    PYTHONUTF8: '1',
    NEXUS_LOCAL_TOKEN: token,
    NEXUS_APP_VERSION: appVersion,
    NEXUS_ROOT: paths.root,
    NEXUS_DATA: data,
    NEXUS_TEMP: temp,
    NEXUS_WORKSPACE: workspace,
    NEXUS_OUTPUT: output,
    NEXUS_LOGS: logs,
    NEXUS_BACKUPS: backups,
    NEXUS_RELEASES: releases,
    NEXUS_SKILLS: skills,
    NEXUS_MOCK: smoke ? '1' : '0',
    CODEX_ALLOW_API_KEY: '0',
    CODEX_TELEMETRY_FILE: path.join(logs, 'codex-mcp-telemetry.jsonl'),
    TEMP: temp,
    TMP: temp,
    TMPDIR: temp,
  };
  for (const name of Object.keys(env)) {
    if (/^(openai_api_key|codex_api_key)$/i.test(name)) delete env[name];
  }

  let stderrTail = '';
  const spawned = spawn(cmd.exe, cmd.args, {
    cwd: cmd.cwd,
    env,
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  child = spawned;
  spawned.stderr.on('data', (chunk) => {
    stderrTail = (stderrTail + chunk.toString('utf8')).slice(-1200);
  });

  childExit = new Promise((resolve) => {
    spawned.once('exit', (code, signal) => {
      if (child === spawned) {
        const wasOnline = backendOnline;
        backendOnline = false;
        port = 0;
        if (!quitting && wasOnline) {
          launchError = `本地后端意外退出（code=${code ?? 'null'}, signal=${signal ?? 'none'}），请点击重启后端恢复。`;
          broadcastBackendStatus();
        }
      }
      resolve({ code, signal });
    });
    spawned.once('error', (err) => {
      if (child === spawned) {
        backendOnline = false;
        port = 0;
        launchError = `无法启动本地后端：${err.message}`;
        broadcastBackendStatus();
      }
      resolve({ error: err });
    });
  });

  return new Promise((resolve, reject) => {
    const lines = readline.createInterface({ input: spawned.stdout });
    const timeout = setTimeout(() => {
      lines.close();
      reject(new Error('本地后端启动超时（20 秒）。'));
    }, 20000);
    childExit.then(() => {
      clearTimeout(timeout);
      lines.close();
      if (!port) {
        const hint = stderrTail.trim() ? `（${stderrTail.trim().split(/\r?\n/).slice(-1)[0].slice(0, 140)}）` : '';
        reject(new Error(`无法启动本地后端，请检查运行时环境${hint}。`));
      }
    });
    lines.on('line', (line) => {
      try {
        const message = JSON.parse(line);
        if (!port && Number.isInteger(message.port) && message.port > 1024) {
          port = message.port;
          backendOnline = true;
          clearTimeout(timeout);
          lines.close();
          broadcastBackendStatus();
          resolve();
        }
      } catch {}
    });
  });
}

const ready = app.requestSingleInstanceLock() || smoke;
if (!ready) app.quit();
let backendReady = ready
  ? startBackendProcess().catch((error) => {
      launchError = error.message;
      backendOnline = false;
    })
  : Promise.resolve();

async function request(method, route, body) {
  await backendReady;
  if (launchError || !port) throw new Error(launchError || '本地后端不可用。');
  const response = await fetch('http://127.0.0.1:' + port + route, {
    method,
    headers: { 'x-nexus-token': token, 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(45000),
  });
  const json = await response.json();
  if (!response.ok) {
    const detail = json.detail;
    throw new Error(typeof detail === 'string' ? detail : '输入内容或工作流参数无效。');
  }
  return json;
}

const vaultFile = path.join(data, 'agent-credentials.dpapi');
function readVault() {
  if (!fs.existsSync(vaultFile)) return {};
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows 加密存储不可用。');
  return JSON.parse(safeStorage.decryptString(fs.readFileSync(vaultFile)));
}
function persistVault(values) {
  if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows 加密存储不可用。');
  const pending = vaultFile + '.tmp';
  fs.writeFileSync(pending, safeStorage.encryptString(JSON.stringify(values)), { mode: 0o600 });
  fs.renameSync(pending, vaultFile);
}
let vaultReady = Promise.resolve();
let vaultWrites = Promise.resolve();
const profileId = /^[a-z][a-z0-9-]{0,39}$/;
async function restoreVault() {
  for (const [id, key] of Object.entries(readVault())) {
    if (profileId.test(id) && typeof key === 'string') {
      await request('PUT', '/agents/' + id + '/credential', { key });
    }
  }
}

function focusMainWindow(navTarget) {
  if (!mainWindow) return;
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
  if (navTarget) {
    mainWindow.webContents.send('nexus:navigate', navTarget);
  }
}

const notifications = new NotificationManager({
  getPrefs: () => prefs.notifications,
  isWindowFocused: () => Boolean(mainWindow && mainWindow.isVisible() && mainWindow.isFocused()),
  onActivate: (target) => focusMainWindow(target),
  iconPath: resolveAsset('build/icon.png'),
  smoke,
});

function formatTrayStatusText(status) {
  if (!backendOnline) return '状态：本地后端未连接';
  if (!status) return '状态：观察监听中';
  if (status.active_task) {
    const agent = status.active_task.source_agent || 'Codex';
    return `状态：${agent} 执行中`;
  }
  const hasSource = Array.isArray(status.sources) && status.sources.some((s) => s.exists);
  if (status.last_event_at) {
    const dt = new Date(status.last_event_at);
    const label = Number.isNaN(dt.getTime()) ? '' : ` · 最近活动 ${dt.toLocaleTimeString('zh-CN', { hour: '2-digit', minute: '2-digit' })}`;
    return `状态：${hasSource ? '观察监听中' : '等待事件'}${label}`;
  }
  return hasSource ? '状态：观察监听中（暂无活动记录）' : '状态：等待协作事件（Agent 状态未知）';
}

function refreshTrayMenu() {
  if (!tray) return;
  const statusLine = formatTrayStatusText(lastObservationSummary);
  tray.setToolTip(`Agent Nexus · ${statusLine.replace(/^状态：/, '')}`);
  const activeSid = lastObservationSummary?.active_task?.session_id || latestSessionId || '';
  const menu = Menu.buildFromTemplate([
    { label: statusLine, enabled: false },
    { type: 'separator' },
    { label: '打开主窗口', click: () => focusMainWindow() },
    {
      label: activeSid ? `打开协作会话（${activeSid.slice(0, 28)}）` : '打开协作工作台',
      click: () => focusMainWindow(activeSid ? { page: 'observe', sessionId: activeSid } : { page: 'observe' }),
    },
    { label: '打开工作区目录', click: () => { void shell.openPath(paths.workspace); } },
    { type: 'separator' },
    { label: '设置', click: () => focusMainWindow({ page: 'settings', tab: 'general' }) },
    { label: '检查更新', click: () => focusMainWindow({ page: 'settings', tab: 'about' }) },
    { type: 'separator' },
    {
      label: '退出 Agent Nexus',
      click: () => {
        forceQuit = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function ensureTray() {
  if (smoke) return;
  if (!prefs.trayEnabled) {
    if (tray) {
      tray.destroy();
      tray = null;
    }
    return;
  }
  if (tray) {
    refreshTrayMenu();
    return;
  }
  const iconFile = resolveAsset('build/tray.ico') || resolveAsset('build/tray.png') || resolveAsset('build/icon.ico');
  const icon = iconFile ? nativeImage.createFromPath(iconFile) : nativeImage.createEmpty();
  tray = new Tray(icon);
  tray.on('double-click', () => focusMainWindow());
  refreshTrayMenu();
}

async function pollObservationInMain() {
  if (quitting || !backendOnline || !port) return;
  try {
    const [status, recent, sessions] = await Promise.all([
      request('GET', '/observation/status'),
      request('GET', '/collaboration/recent?after=' + (lastObservedSeq ?? 0) + '&limit=50'),
      request('GET', '/collaboration?limit=1'),
    ]);
    lastObservationSummary = status;
    if (Array.isArray(sessions) && sessions.length > 0 && Array.isArray(sessions[0])) {
      latestSessionId = String(sessions[0][0] || '');
    }
    if (lastObservedSeq === null) {
      // Seed watermark on startup so historical events do not flood notifications
      lastObservedSeq = Number(recent.max_seq || 0);
    } else if (Array.isArray(recent.events) && recent.events.length > 0) {
      for (const ev of recent.events) {
        if (typeof ev.seq === 'number' && ev.seq > lastObservedSeq) {
          lastObservedSeq = ev.seq;
        }
        notifications.handleCollaborationEvent(ev);
      }
    }
    refreshTrayMenu();
  } catch {
    // Silent: status reflected by backendOnline & renderer polling
  }
}

function startEvents() {
  if (quitting || !port) return;
  try { socket?.close(); } catch {}
  socket = new WebSocket('ws://127.0.0.1:' + port + '/events', 'nexus.' + token);
  socket.onopen = () => {
    request('GET', '/state').then((state) => state.runs.forEach((run) => {
      mainWindow?.webContents.send('nexus:run', run);
    })).catch(() => {});
  };
  socket.onmessage = ({ data: payload }) => {
    try {
      const run = JSON.parse(payload);
      mainWindow?.webContents.send('nexus:run', run);
      notifications.handleRunUpdate(run);
    } catch {}
  };
  socket.onclose = () => { if (!quitting && backendOnline) retry = setTimeout(startEvents, 1200); };
}

function handle(channel, action) {
  ipcMain.handle('nexus:' + channel, (event, ...args) => {
    if (!mainWindow || event.sender !== mainWindow.webContents || !isMainEntry(event.senderFrame?.url)) {
      throw new Error('请求不来自 Agent Nexus 主窗口。');
    }
    return action(...args);
  });
}

const routes = {
  health: ['GET', '/health'],
  state: ['GET', '/state'],
  observationStatus: ['GET', '/observation/status'],
  agents: ['GET', '/agents'],
  refreshAgents: ['GET', '/agents?refresh=true'],
  saveAgent: ['PUT', '/agents'],
  usage: ['GET', '/usage'],
  workflow: ['GET', '/workflow'],
  saveWorkflow: ['PUT', '/workflow'],
  runs: ['POST', '/runs'],
  saveArtifact: ['POST', '/artifacts'],
  skills: ['GET', '/skills'],
  artifacts: ['GET', '/artifacts'],
  systemSummary: ['GET', '/system/summary'],
  systemBackup: ['POST', '/system/backup'],
  historyExport: ['GET', '/system/history-export'],
  tempItems: ['GET', '/system/temp-items'],
  cleanTemp: ['POST', '/system/clean-temp'],
  configExport: ['GET', '/config/export'],
};

handle('api', async (action, payload) => {
  await vaultReady;
  if (action === 'collaboration') {
    const q = new URLSearchParams();
    for (const key of ['session', 'after', 'before', 'limit']) {
      const value = payload?.[key];
      if (typeof value === 'string' || Number.isSafeInteger(value)) q.set(key, String(value).slice(0, 160));
    }
    return request('GET', '/collaboration?' + q.toString());
  }
  if (action === 'agentUsage' && typeof payload === 'string' && profileId.test(payload)) {
    return request('GET', '/usage?agent=' + encodeURIComponent(payload));
  }
  if (Object.hasOwn(routes, action)) return request(...routes[action], payload);
  if (action === 'preview' && typeof payload === 'string' && payload.length <= 260) {
    return request('GET', '/artifacts/preview?name=' + encodeURIComponent(payload));
  }
  if (['cancel', 'approval'].includes(action) && typeof payload?.runId === 'string' && /^[a-f0-9]{32}$/.test(payload.runId)) {
    return request('POST', '/runs/' + payload.runId + '/' + action, action === 'approval' ? {
      step: payload.step, approval_id: payload.approval_id, allow: payload.allow,
    } : undefined);
  }
  throw new Error('不支持此操作。');
});

handle('restart-backend', async () => {
  if (child && child.exitCode === null) {
    if (port) {
      await fetch('http://127.0.0.1:' + port + '/shutdown', {
        method: 'POST', headers: { 'x-nexus-token': token }, signal: AbortSignal.timeout(2000),
      }).catch(() => {});
    }
    await Promise.race([childExit, new Promise((r) => setTimeout(r, 3000))]);
    killOwnBackend(child);
  }
  backendReady = startBackendProcess().catch((error) => {
    launchError = error.message;
    backendOnline = false;
  });
  await backendReady;
  if (backendOnline && !smoke) {
    await restoreVault().catch(() => {});
    startEvents();
  }
  return { online: backendOnline, error: launchError, pid: child?.pid || null };
});

handle('app-info', () => {
  let releaseNotes = '';
  const notesCandidates = [
    path.join(root, 'CHANGELOG.md'),
    ...(app.isPackaged ? [path.join(process.resourcesPath, 'CHANGELOG.md')] : []),
  ];
  for (const p of notesCandidates) {
    if (fs.existsSync(p)) {
      try { releaseNotes = fs.readFileSync(p, 'utf8').slice(0, 12000); break; } catch {}
    }
  }
  return {
    name: 'Agent Nexus',
    version: appVersion,
    buildDate: buildInfo.buildDate || '',
    gitCommit: buildInfo.gitCommit || 'unknown',
    isPackaged: app.isPackaged,
    installPath: app.isPackaged ? path.dirname(process.execPath) : root,
    dataPath: paths.data,
    platform: process.platform,
    arch: process.arch,
    electronVersion: process.versions.electron,
    signed: Boolean(buildInfo.signed),
    signatureNote: buildInfo.signed ? '已附加代码签名' : '未签名（本地构建版本）',
    license: 'MIT License（保留原项目 antigravity-codex-mcp 版权声明）',
    thirdPartyComponents: [
      { name: 'Electron', license: 'MIT', role: 'Windows 桌面容器与安全隔离进程' },
      { name: 'React & React DOM', license: 'MIT', role: '桌面界面渲染框架' },
      { name: 'React Flow (@xyflow/react)', license: 'MIT', role: '实时协作与 DAG 工作流画布' },
      { name: 'Zustand', license: 'MIT', role: '前端轻量状态管理' },
      { name: 'Lucide React', license: 'ISC', role: '线性桌面图标库' },
      { name: 'FastAPI / Starlette / Uvicorn', license: 'MIT / BSD', role: '本地回环 HTTP 与 WebSocket 后端' },
      { name: 'Pydantic', license: 'MIT', role: '严格配置与数据模型校验' },
      { name: 'antigravity-codex-mcp', license: 'MIT', role: '上游官方 Codex App Server 协议基线' },
    ],
    releaseNotes,
    backendOnline,
    backendPid: child?.pid || null,
    launchError,
  };
});

handle('paths-get', () => ({
  root: paths.root,
  data: paths.data,
  workspace: paths.workspace,
  output: paths.output,
  logs: paths.logs,
  backups: paths.backups,
  temp: paths.temp,
  releases: paths.releases,
  skills: paths.skills,
  isTest: paths.isTest,
}));

handle('paths-open', async (key) => {
  if (!PATH_KEYS.includes(key) && key !== 'root') throw new Error('不支持打开此目录键。');
  const target = paths[key];
  if (!target || !fs.existsSync(target)) throw new Error('目标目录不存在。');
  const err = await shell.openPath(target);
  if (err) throw new Error(err);
  return { opened: target };
});

handle('paths-pick', async (key) => {
  if (!PATH_KEYS.includes(key)) throw new Error('不支持修改此路径。');
  const picked = await dialog.showOpenDialog(mainWindow, {
    defaultPath: fs.existsSync(paths[key]) ? paths[key] : paths.root,
    properties: ['openDirectory', 'createDirectory'],
  });
  if (picked.canceled || !picked.filePaths[0]) return null;
  const check = validateDirectoryPath(picked.filePaths[0], { checkWritable: key !== 'skills' });
  if (!check.ok) throw new Error(check.error);
  return check.path;
});

handle('paths-update', async ({ key, value, confirmed } = {}) => {
  if (!PATH_KEYS.includes(key)) throw new Error('不支持修改此路径。');
  const check = validateDirectoryPath(value, { checkWritable: key !== 'skills' });
  if (!check.ok) throw new Error(check.error);
  let backupInfo = null;
  if (key === 'data') {
    if (!confirmed) {
      throw new Error('更改应用数据路径前需要明确确认并先执行自动备份。');
    }
    backupInfo = await request('POST', '/system/backup', { label: 'before-data-path-change' });
  }
  savePathOverrides(paths.configFile, { [key]: check.path });
  paths[key] = check.path;
  if (key === 'workspace') {
    await request('POST', '/workspace/grant', { path: check.path }).catch(() => {});
  }
  return {
    updated: true,
    key,
    path: check.path,
    restartRequired: ['data', 'logs', 'output', 'temp', 'skills'].includes(key),
    backup: backupInfo,
  };
});

handle('mcp-diagnostics', () => {
  const mcpConfigPath = path.join(os.homedir(), '.gemini', 'config', 'mcp_config.json');
  let configured = false;
  let servers = [];
  let error = '';
  if (fs.existsSync(mcpConfigPath)) {
    try {
      const parsed = JSON.parse(fs.readFileSync(mcpConfigPath, 'utf8'));
      const map = parsed?.mcpServers && typeof parsed.mcpServers === 'object' ? parsed.mcpServers : {};
      configured = Object.keys(map).length > 0;
      servers = Object.entries(map).map(([name, cfg]) => {
        const script = Array.isArray(cfg?.args) ? cfg.args[0] : '';
        const env = cfg?.env && typeof cfg.env === 'object' ? cfg.env : {};
        return {
          name,
          scriptPath: typeof script === 'string' ? script : '',
          scriptExists: typeof script === 'string' && script ? fs.existsSync(script) : false,
          collaborationFile: typeof env.NEXUS_COLLABORATION_FILE === 'string' ? env.NEXUS_COLLABORATION_FILE : path.join(paths.logs, 'collaboration.jsonl'),
          telemetryFile: typeof env.CODEX_TELEMETRY_FILE === 'string' ? env.CODEX_TELEMETRY_FILE : '',
        };
      });
    } catch (e) {
      error = e.message;
    }
  }
  return {
    configPath: mcpConfigPath,
    configExists: fs.existsSync(mcpConfigPath),
    configured,
    servers,
    error,
    expectedCollaborationFile: path.join(paths.logs, 'collaboration.jsonl'),
  };
});

handle('notifications-test', () => {
  const shown = notifications.notify({
    category: 'codexCompleted',
    title: 'Agent Nexus 本地通知测试',
    safeBody: '系统桌面通知已启用，点击此通知可聚焦 Agent Nexus 窗口（零模型调用）。',
    body: '系统桌面通知已启用，点击此通知可聚焦 Agent Nexus 窗口（零模型调用）。',
    target: { page: 'settings', tab: 'notifications' },
    force: true,
  });
  return { supported: true, shown };
});

handle('config-export', async (options = {}) => {
  const backendConfig = await request('GET', '/config/export');
  const doc = buildExportDocument({ appVersion, prefs, paths, backendConfig });
  if (options?.dryRun) return { document: doc };
  const selected = await dialog.showSaveDialog(mainWindow, {
    defaultPath: path.join(paths.backups, `agent-nexus-config-v${appVersion}.json`),
    filters: [{ name: 'Agent Nexus Config JSON', extensions: ['json'] }],
  });
  if (selected.canceled || !selected.filePath) return null;
  if (path.extname(selected.filePath).toLowerCase() !== '.json') throw new Error('请使用 .json 扩展名。');
  fs.writeFileSync(selected.filePath, JSON.stringify(doc, null, 2), 'utf8');
  return { path: selected.filePath, schema_version: doc.schema_version };
});

async function validateImportDocument(rawDoc) {
  const backendCheck = await request('POST', '/config/validate-import', rawDoc);
  return validateAndDiffImport({
    rawDoc,
    currentPrefs: prefs,
    currentPaths: paths,
    backendDiffs: backendCheck.diffs || [],
  });
}

handle('config-pick-import', async () => {
  const selected = await dialog.showOpenDialog(mainWindow, {
    defaultPath: paths.backups,
    properties: ['openFile'],
    filters: [{ name: 'Agent Nexus Config JSON', extensions: ['json'] }],
  });
  if (selected.canceled || !selected.filePaths[0]) return null;
  const filename = selected.filePaths[0];
  if ((await fs.promises.stat(filename)).size > 512000) {
    throw new Error('配置文件不得超过 512 KB。');
  }
  let rawDoc;
  try {
    rawDoc = JSON.parse(await fs.promises.readFile(filename, 'utf8'));
  } catch {
    throw new Error('所选文件不是有效的 JSON 格式。');
  }
  const validation = await validateImportDocument(rawDoc);
  return {
    filePath: filename,
    valid: validation.valid,
    diffs: validation.diffs,
    appVersion: rawDoc.app_version || '未知',
    exportedAt: rawDoc.exported_at || '',
    document: rawDoc,
  };
});

handle('config-validate-import', async (rawDoc) => validateImportDocument(rawDoc));

handle('config-apply-import', async (rawDoc) => {
  const validation = await validateImportDocument(rawDoc);
  const currentBackend = await request('GET', '/config/export');
  const currentExport = buildExportDocument({ appVersion, prefs, paths, backendConfig: currentBackend });
  const backupPath = backupBeforeImport(paths.backups, currentExport);

  if (Object.keys(validation.patch.ui).length > 0) {
    prefs = { ...prefs, ...validation.patch.ui };
  }
  if (validation.patch.notifications) {
    prefs = { ...prefs, notifications: validation.patch.notifications };
  }
  savePreferences();
  ensureTray();

  if (Object.keys(validation.patch.paths).length > 0) {
    savePathOverrides(paths.configFile, validation.patch.paths);
    Object.assign(paths, validation.patch.paths);
  }
  await request('POST', '/config/apply-import', rawDoc);
  return {
    applied: true,
    backupPath,
    changes: validation.diffs.length,
    preferences: publicPreferences(),
  };
});

handle('updates-check', () => scanLocalReleases(paths.releases, appVersion));

handle('updates-pick-verify', async (directPath) => {
  let filePath = directPath;
  if (!filePath) {
    const selected = await dialog.showOpenDialog(mainWindow, {
      defaultPath: fs.existsSync(paths.releases) ? paths.releases : paths.root,
      properties: ['openFile'],
      filters: [{ name: 'Windows 安装程序', extensions: ['exe'] }],
    });
    if (selected.canceled || !selected.filePaths[0]) return null;
    filePath = selected.filePaths[0];
  }
  return verifyLocalInstaller(filePath);
});

handle('updates-launch-installer', async (filePath) => {
  const info = await verifyLocalInstaller(filePath);
  if (info.checksumFileFound && info.checksumMatched === false) {
    throw new Error('安装包 SHA-256 校验失败，已阻止启动。');
  }
  const err = await shell.openPath(info.path);
  if (err) throw new Error(err);
  return { launched: true, path: info.path };
});

handle('history-save-export', async () => {
  const summary = await request('GET', '/system/history-export');
  const selected = await dialog.showSaveDialog(mainWindow, {
    defaultPath: path.join(paths.output, `collaboration-summary-${new Date().toISOString().slice(0, 10)}.json`),
    filters: [{ name: 'JSON', extensions: ['json'] }],
  });
  if (selected.canceled || !selected.filePath) return null;
  fs.writeFileSync(selected.filePath, JSON.stringify(summary, null, 2), 'utf8');
  return { path: selected.filePath, session_count: summary.session_count };
});

handle('credentials', (id, key) => {
  if (smoke || typeof id !== 'string' || !profileId.test(id) || typeof key !== 'string' ||
      key.length > 1024 || (key && !/^[!-~]+$/.test(key))) throw new Error('无效的本机授权。');
  const update = vaultWrites.then(async () => {
    await vaultReady;
    if (!safeStorage.isEncryptionAvailable()) throw new Error('Windows 加密存储不可用。');
    const existing = readVault();
    const next = { ...existing };
    if (key) next[id] = key;
    else delete next[id];
    await request('PUT', '/agents/' + id + '/credential', { key });
    try {
      persistVault(next);
    } catch (_error) {
      await request('PUT', '/agents/' + id + '/credential', { key: existing[id] || '' }).catch(() => {});
      throw new Error('无法写入 Windows 加密存储。');
    }
    return { configured: !!key };
  });
  vaultWrites = update.catch(() => {});
  return update;
});

handle('agent-executable', async (provider) => {
  if (!['codex', 'deepseek', 'antigravity'].includes(provider)) return null;
  const picked = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile'],
    filters: [{ name: '官方可执行文件', extensions: provider === 'deepseek' ? ['exe', 'js'] : ['exe'] }],
  });
  return picked.canceled ? null : picked.filePaths[0];
});

handle('preferences', (next) => {
  if (next && typeof next === 'object') {
    if (['light', 'dark', 'system'].includes(next.theme)) prefs.theme = next.theme;
    if (typeof next.sidebar === 'boolean') prefs.sidebar = next.sidebar;
    if (Number.isFinite(next.sidebarWidth)) prefs.sidebarWidth = Math.min(380, Math.max(220, Math.round(next.sidebarWidth)));
    if (['zh-CN', 'en-US'].includes(next.language)) prefs.language = next.language;
    if (['open', 'minimized'].includes(next.startupBehavior)) prefs.startupBehavior = next.startupBehavior;
    if (['observe', 'live', 'projects'].includes(next.defaultHome)) prefs.defaultHome = next.defaultHome;
    if (['exit', 'tray'].includes(next.closeAction)) prefs.closeAction = next.closeAction;
    if (typeof next.trayEnabled === 'boolean') prefs.trayEnabled = next.trayEnabled;
    if (typeof next.launchAtLogin === 'boolean') {
      prefs.launchAtLogin = next.launchAtLogin;
      applyLoginItem(prefs.launchAtLogin);
    }
    if (['compact', 'default', 'comfortable'].includes(next.fontSize)) prefs.fontSize = next.fontSize;
    if (['compact', 'comfortable'].includes(next.density)) prefs.density = next.density;
    if (typeof next.rememberBounds === 'boolean') prefs.rememberBounds = next.rememberBounds;
    if (next.notifications && typeof next.notifications === 'object') {
      prefs.notifications = mergeNotificationPrefs({
        ...prefs.notifications,
        ...next.notifications,
        categories: {
          ...(prefs.notifications?.categories || {}),
          ...(next.notifications.categories || {}),
        },
      });
    }
    if (next.resetBounds) {
      prefs.bounds = { width: 1330, height: 870 };
      prefs.maximized = false;
      if (mainWindow && !mainWindow.isDestroyed()) {
        if (mainWindow.isMaximized()) mainWindow.unmaximize();
        mainWindow.setSize(1330, 870);
        mainWindow.center();
      }
    }
    savePreferences();
    ensureTray();
  }
  return publicPreferences();
});

handle('window', (action) => {
  if (action === 'minimize') mainWindow.minimize();
  if (action === 'maximize') mainWindow.isMaximized() ? mainWindow.unmaximize() : mainWindow.maximize();
  if (action === 'close') mainWindow.close();
  if (action === 'quit') {
    forceQuit = true;
    app.quit();
  }
});

handle('copy', (text) => {
  if (typeof text === 'string' && text.length <= 524288) clipboard.writeText(text);
});

handle('workspace', async () => {
  const selected = await dialog.showOpenDialog(mainWindow, { defaultPath: paths.workspace, properties: ['openDirectory'] });
  return selected.canceled ? null : (await request('POST', '/workspace/grant', { path: selected.filePaths[0] })).workspace;
});

const textExtensions = ['txt', 'md', 'csv', 'json', 'yaml', 'yml', 'toml', 'xml', 'html', 'css', 'ts', 'tsx', 'js', 'py', 'rs', 'go', 'java', 'sql', 'log'];
handle('attachments', async () => {
  const selected = await dialog.showOpenDialog(mainWindow, {
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'UTF-8 文本', extensions: textExtensions }],
  });
  if (selected.canceled) return [];
  if (selected.filePaths.length > 4) throw new Error('每条任务最多添加 4 个附件。');
  return Promise.all(selected.filePaths.map(async (filename) => {
    if (!textExtensions.includes(path.extname(filename).slice(1).toLowerCase())) throw new Error('此附件类型暂不支持。');
    const fh = await fs.promises.open(filename, 'r');
    try {
      const bytes = Buffer.alloc(24001);
      if (!(await fh.stat()).isFile()) throw new Error('请选择普通文本文件。');
      const { bytesRead } = await fh.read(bytes);
      if (bytesRead > 24000) throw new Error('每个文本附件最多 24 KB。');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, bytesRead));
      if (text.includes('\0')) throw new Error('附件须为 UTF-8 文本。');
      return { name: path.basename(filename), text };
    } finally {
      await fh.close();
    }
  }));
});

handle('workflow-file', async (action, document) => {
  const filters = [{ name: 'Workflow JSON', extensions: ['json'] }];
  if (action === 'import') {
    const selected = await dialog.showOpenDialog(mainWindow, { filters, properties: ['openFile'] });
    if (selected.canceled) return null;
    const filename = selected.filePaths[0];
    if (path.extname(filename).toLowerCase() !== '.json' || (await fs.promises.stat(filename)).size > 200000) {
      throw new Error('请选择 200 KB 以内的工作流 JSON。');
    }
    const parsed = JSON.parse(await fs.promises.readFile(filename, 'utf8'));
    return (await request('PUT', '/workflow', parsed)).workflow;
  }
  if (action === 'export') {
    const checked = (await request('PUT', '/workflow', document)).workflow;
    const selected = await dialog.showSaveDialog(mainWindow, { defaultPath: path.join(paths.output, 'workflow.json'), filters });
    if (selected.canceled) return null;
    if (path.extname(selected.filePath).toLowerCase() !== '.json') throw new Error('请使用 .json 扩展名。');
    await fs.promises.writeFile(selected.filePath, JSON.stringify(checked, null, 2), 'utf8');
    return selected.filePath;
  }
  throw new Error('无法识别的工作流文件操作。');
});

function createWindow() {
  const { width = 1330, height = 870, x, y } = prefs.rememberBounds ? (prefs.bounds || {}) : { width: 1330, height: 870 };
  const inView = prefs.rememberBounds && typeof x === 'number' && typeof y === 'number' &&
    screen.getAllDisplays().some(({ workArea: a }) => x >= a.x && x < a.x + a.width - 100 && y >= a.y && y < a.y + a.height - 50);
  const windowIcon = resolveAsset('build/icon.ico') || resolveAsset('build/icon.png') || undefined;

  mainWindow = new BrowserWindow({
    width: Math.max(820, Math.min(Number(width) || 1330, 2400)),
    height: Math.max(600, Math.min(Number(height) || 870, 1600)),
    ...(inView ? { x, y } : {}),
    minWidth: 820,
    minHeight: 600,
    icon: windowIcon,
    frame: false,
    show: false,
    backgroundColor: prefs.theme === 'dark' ? '#222220' : '#FFFFFF',
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
    },
  });
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, reply) => reply(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event) => event.preventDefault());
  mainWindow.webContents.on('will-attach-webview', (event) => event.preventDefault());

  const startMinimized = !smoke && (process.argv.includes('--start-minimized') || (prefs.startupBehavior === 'minimized' && prefs.trayEnabled));
  mainWindow.once('ready-to-show', () => {
    if (!startMinimized) {
      if (prefs.rememberBounds && prefs.maximized) mainWindow.maximize();
      mainWindow.show();
    }
  });
  mainWindow.on('close', (event) => {
    if (prefs.rememberBounds && !mainWindow.isDestroyed()) {
      prefs.bounds = mainWindow.getNormalBounds();
      prefs.maximized = mainWindow.isMaximized();
      savePreferences();
    }
    if (!forceQuit && !quitting && !smoke && prefs.trayEnabled && prefs.closeAction === 'tray') {
      event.preventDefault();
      mainWindow.hide();
      return;
    }
  });
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    if (input.control && !input.alt && !input.shift) {
      const key = input.key.toLowerCase();
      if (key === 'n' || key === 'b' || key === ',') {
        event.preventDefault();
        mainWindow.webContents.send('nexus:action', key === 'n' ? 'new' : key === 'b' ? 'sidebar' : 'settings');
      }
    } else if (input.alt && !input.control && (input.key === 'ArrowLeft' || input.key === 'ArrowRight')) {
      event.preventDefault();
      mainWindow.webContents.send('nexus:action', input.key === 'ArrowLeft' ? 'back' : 'forward');
    }
  });
  Menu.setApplicationMenu(null);
  return mainWindow.loadFile(entryFile);
}

app.on('second-instance', () => focusMainWindow());
app.on('window-all-closed', () => {
  if (!prefs.trayEnabled || forceQuit || smoke || prefs.closeAction !== 'tray') {
    app.quit();
  }
});

app.on('before-quit', (event) => {
  if (quitting) return;
  event.preventDefault();
  quitting = true;
  clearTimeout(retry);
  clearInterval(bgPollTimer);
  try { socket?.close(); } catch {}
  try { tray?.destroy(); tray = null; } catch {}
  (async () => {
    if (port) {
      await fetch('http://127.0.0.1:' + port + '/shutdown', {
        method: 'POST', headers: { 'x-nexus-token': token }, signal: AbortSignal.timeout(2000),
      }).catch(() => {});
    }
    let deadline;
    await Promise.race([childExit, new Promise((done) => { deadline = setTimeout(done, 5000); })]);
    clearTimeout(deadline);
    killOwnBackend(child);
    if (exitCode) app.exit(exitCode);
    else app.quit();
  })();
});

if (ready) app.whenReady().then(async () => {
  if (!smoke) {
    vaultReady = backendReady.then(() => restoreVault()).catch(() => {});
  }
  await createWindow();
  ensureTray();
  await backendReady;
  if (backendOnline) {
    startEvents();
    if (!smoke) {
      void pollObservationInMain();
      bgPollTimer = setInterval(() => { void pollObservationInMain(); }, 4500);
    }
  } else {
    broadcastBackendStatus();
  }
  if (smoke) {
    const smokeFile = phase5Smoke
      ? './smoke-phase5.cjs'
      : observeSmoke
        ? './smoke-observation.cjs'
        : phase2Smoke
          ? './smoke-phase2.cjs'
          : './smoke.cjs';
    const { runSmoke } = require(smokeFile);
    try {
      await runSmoke(mainWindow, request, paths.testRoot);
      console.log('SMOKE OK ' + paths.testRoot);
    } catch (error) {
      exitCode = 1;
      console.error('SMOKE FAILED ' + paths.testRoot + ' ' + error.message);
    }
    forceQuit = true;
    app.quit();
  }
}).catch((error) => {
  exitCode = 1;
  console.error(error.message);
  forceQuit = true;
  app.quit();
});
