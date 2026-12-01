const { app, BrowserWindow, Menu, clipboard, dialog, ipcMain, safeStorage, screen, session } = require('electron');
const { spawn } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const readline = require('node:readline');
const { pathToFileURL, fileURLToPath } = require('node:url');

const root = path.resolve(__dirname, '..');
const phase2Smoke = process.argv.includes('--phase2-smoke');
const observeSmoke = process.argv.includes('--observation-smoke');
const smoke = observeSmoke || phase2Smoke || process.argv.includes('--smoke');
const testRoot = smoke ? fs.mkdtempSync('D:/AI_Temp/AgentNexus/smoke-') : null;
const data = testRoot ? path.join(testRoot, 'data') : 'D:/AI_Data/AgentNexus';
const temp = testRoot || 'D:/AI_Temp/AgentNexus';
const workspace = testRoot ? path.join(testRoot, 'workspace') : 'D:/AI_Workspace';
const output = testRoot ? path.join(testRoot, 'output') : 'D:/AI_Output';
const logs = testRoot ? path.join(testRoot, 'logs') : 'D:/AI_Logs/AgentNexus';
for (const folder of [data, temp, workspace, output, logs, path.join(data, 'session')]) {
  fs.mkdirSync(folder, { recursive: true });
}
app.setPath('userData', data);
app.setPath('sessionData', path.join(data, 'session'));
app.setPath('temp', temp);
app.setName('Agent Nexus');
app.setAppUserModelId('local.agentnexus.desktop');

const entryFile = path.resolve(root, 'dist/index.html');
const entry = pathToFileURL(entryFile).href;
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
let child, port, socket, window, retry, quitting = false;
let launchError = '';
let exitCode = 0;
let childExit;
const preferencesFile = path.join(data, 'desktop.json');
let prefs = { theme: 'system', sidebar: true, bounds: { width: 1330, height: 870 } };
try {
  const raw = JSON.parse(fs.readFileSync(preferencesFile, 'utf8'));
  prefs = { ...prefs, ...raw };
} catch {}

function savePreferences() {
  const pending = preferencesFile + '.tmp';
  fs.writeFileSync(pending, JSON.stringify(prefs, null, 2), { encoding: 'utf8' });
  fs.renameSync(pending, preferencesFile);
}

function backend() {
  const localPython = 'D:/Anaconda3/python.exe';
  const python = process.env.NEXUS_PYTHON || (fs.existsSync(localPython) ? localPython : 'python');
  const env = {
    ...process.env, PYTHONDONTWRITEBYTECODE: '1', PYTHONUTF8: '1',
    NEXUS_LOCAL_TOKEN: token, NEXUS_DATA: data, NEXUS_TEMP: temp, NEXUS_MOCK: smoke ? '1' : '0',
    NEXUS_WORKSPACE: workspace, NEXUS_OUTPUT: output, CODEX_ALLOW_API_KEY: '0',
    CODEX_TELEMETRY_FILE: path.join(logs, 'codex-telemetry.jsonl'),
    TEMP: temp, TMP: temp, TMPDIR: temp,
  };
  for (const name of Object.keys(env)) {
    if (/^(openai_api_key|codex_api_key)$/i.test(name)) delete env[name];
  }
  child = spawn(python, ['-B', path.join(root, 'backend/server.py')], {
    cwd: root, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'],
  });
  childExit = new Promise((resolve) => {
    child.once('exit', resolve);
    child.once('error', resolve);
  });
  child.stderr.resume();
  return new Promise((resolve, reject) => {
    const lines = readline.createInterface({ input: child.stdout });
    const timeout = setTimeout(() => reject(new Error('本地后端启动超时。')), 15000);
    childExit.then(() => {
      clearTimeout(timeout);
      reject(new Error('无法启动本地后端，请检查 Python 及后端依赖。'));
    });
    lines.on('line', (line) => {
      try {
        const message = JSON.parse(line);
        if (!port && Number.isInteger(message.port) && message.port > 1024) {
          port = message.port;
          clearTimeout(timeout);
          resolve();
        }
      } catch {}
    });
  });
}
const ready = app.requestSingleInstanceLock() || smoke;
if (!ready) app.quit();
const backendReady = ready ? backend().catch((error) => { launchError = error.message; }) : Promise.resolve();

async function request(method, route, body) {
  await backendReady;
  if (launchError || !port) throw new Error(launchError || '本地后端不可用。');
  const response = await fetch('http://127.0.0.1:' + port + route, {
    method, headers: { 'x-nexus-token': token, 'Content-Type': 'application/json' },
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

function startEvents() {
  if (quitting || !port) return;
  socket = new WebSocket('ws://127.0.0.1:' + port + '/events', 'nexus.' + token);
  socket.onopen = () => {
    request('GET', '/state').then((state) => state.runs.forEach((run) => {
      window?.webContents.send('nexus:run', run);
    })).catch(() => {});
  };
  socket.onmessage = ({ data: payload }) => {
    try { window?.webContents.send('nexus:run', JSON.parse(payload)); } catch {}
  };
  socket.onclose = () => { if (!quitting) retry = setTimeout(startEvents, 900); };
}

function handle(channel, action) {
  ipcMain.handle('nexus:' + channel, (event, ...args) => {
    if (!window || event.sender !== window.webContents || !isMainEntry(event.senderFrame?.url)) {
      throw new Error('请求不来自 Agent Nexus 主窗口。');
    }
    return action(...args);
  });
}

const routes = {
  state: ['GET', '/state'], observationStatus: ['GET', '/observation/status'],
  agents: ['GET', '/agents'], refreshAgents: ['GET', '/agents?refresh=true'],
  saveAgent: ['PUT', '/agents'], usage: ['GET', '/usage'],
  workflow: ['GET', '/workflow'], saveWorkflow: ['PUT', '/workflow'],
  runs: ['POST', '/runs'], saveArtifact: ['POST', '/artifacts'], skills: ['GET', '/skills'], artifacts: ['GET', '/artifacts'],
};
handle('api', async (action, payload) => {
  await vaultReady;
  if (action === 'collaboration') {
    const q = new URLSearchParams();
    for (const key of ['session','after','before','limit']) {
      const value = payload?.[key];
      if (typeof value === 'string' || Number.isSafeInteger(value)) q.set(key, String(value).slice(0,160));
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
  const picked = await dialog.showOpenDialog(window, {
    properties: ['openFile'], filters: [{ name: '官方可执行文件', extensions: provider === 'deepseek' ? ['exe', 'js'] : ['exe'] }],
  });
  return picked.canceled ? null : picked.filePaths[0];
});
handle('preferences', (next) => {
  if (next && ['light', 'dark', 'system'].includes(next.theme) && typeof next.sidebar === 'boolean') {
    prefs = { ...prefs, theme: next.theme, sidebar: next.sidebar };
    savePreferences();
  }
  return { theme: prefs.theme, sidebar: prefs.sidebar };
});
handle('window', (action) => {
  if (action === 'minimize') window.minimize();
  if (action === 'maximize') window.isMaximized() ? window.unmaximize() : window.maximize();
  if (action === 'close') window.close();
});
handle('copy', (text) => {
  if (typeof text === 'string' && text.length <= 524288) clipboard.writeText(text);
});
handle('workspace', async () => {
  const selected = await dialog.showOpenDialog(window, { defaultPath: workspace, properties: ['openDirectory'] });
  return selected.canceled ? null : (await request('POST', '/workspace/grant', { path: selected.filePaths[0] })).workspace;
});
const textExtensions = ['txt', 'md', 'csv', 'json', 'yaml', 'yml', 'toml', 'xml', 'html', 'css', 'ts', 'tsx', 'js', 'py', 'rs', 'go', 'java', 'sql', 'log'];
handle('attachments', async () => {
  const selected = await dialog.showOpenDialog(window, {
    properties: ['openFile', 'multiSelections'], filters: [{ name: 'UTF-8 文本', extensions: textExtensions }],
  });
  if (selected.canceled) return [];
  if (selected.filePaths.length > 4) throw new Error('每条任务最多添加 4 个附件。');
  return Promise.all(selected.filePaths.map(async (filename) => {
    if (!textExtensions.includes(path.extname(filename).slice(1).toLowerCase())) throw new Error('此附件类型暂不支持。');
    const handle = await fs.promises.open(filename, 'r');
    try {
      const bytes = Buffer.alloc(24001);
      if (!(await handle.stat()).isFile()) throw new Error('请选择普通文本文件。');
      const { bytesRead } = await handle.read(bytes);
      if (bytesRead > 24000) throw new Error('每个文本附件最多 24 KB。');
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, bytesRead));
      if (text.includes('\0')) throw new Error('附件须为 UTF-8 文本。');
      return { name: path.basename(filename), text };
    } finally {
      await handle.close();
    }
  }));
});

handle('workflow-file', async (action, document) => {
  const filters = [{ name: 'Workflow JSON', extensions: ['json'] }];
  if (action === 'import') {
    const selected = await dialog.showOpenDialog(window, { filters, properties: ['openFile'] });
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
    const selected = await dialog.showSaveDialog(window, { defaultPath: path.join(output, 'workflow.json'), filters });
    if (selected.canceled) return null;
    if (path.extname(selected.filePath).toLowerCase() !== '.json') throw new Error('请使用 .json 扩展名。');
    await fs.promises.writeFile(selected.filePath, JSON.stringify(checked, null, 2), 'utf8');
    return selected.filePath;
  }
  throw new Error('无法识别的工作流文件操作。');
});

function createWindow() {
  const { width = 1330, height = 870, x, y } = prefs.bounds || {};
  const inView = typeof x === 'number' && typeof y === 'number' &&
    screen.getAllDisplays().some(({ workArea: a }) => x >= a.x && x < a.x + a.width - 100 && y >= a.y && y < a.y + a.height - 50);
  window = new BrowserWindow({
    width: Math.max(740, Math.min(Number(width) || 1330, 2400)),
    height: Math.max(560, Math.min(Number(height) || 870, 1600)),
    ...(inView ? { x, y } : {}), minWidth: 740, minHeight: 560,
    frame: false, show: false, backgroundColor: prefs.theme === 'dark' ? '#242424' : '#FFFFFF',
    webPreferences: { preload: path.join(__dirname, 'preload.cjs'), contextIsolation: true,
      nodeIntegration: false, sandbox: true, webSecurity: true },
  });
  session.defaultSession.setPermissionRequestHandler((_contents, _permission, reply) => reply(false));
  session.defaultSession.setPermissionCheckHandler(() => false);
  window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  window.webContents.on('will-navigate', (event) => event.preventDefault());
  window.webContents.on('will-attach-webview', (event) => event.preventDefault());
  window.once('ready-to-show', () => { if (prefs.maximized) window.maximize(); window.show(); });
  window.on('close', () => {
    prefs.bounds = window.getNormalBounds();
    prefs.maximized = window.isMaximized();
    savePreferences();
  });
  window.on('closed', () => { window = null; });
  window.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown' || !input.control || input.alt) return;
    const key = input.key.toLowerCase();
    if (key !== 'n' && key !== 'b') return;
    event.preventDefault();
    window.webContents.send('nexus:action', key === 'n' ? 'new' : 'sidebar');
  });
  Menu.setApplicationMenu(null);
  return window.loadFile(path.join(root, 'dist/index.html'));
}

app.on('second-instance', () => {
  if (window) {
    if (window.isMinimized()) window.restore();
    window.focus();
  }
});
app.on('window-all-closed', () => app.quit());
app.on('before-quit', (event) => {
  if (quitting) return;
  event.preventDefault();
  quitting = true;
  clearTimeout(retry);
  socket?.close();
  (async () => {
    if (port) {
      await fetch('http://127.0.0.1:' + port + '/shutdown', {
        method: 'POST', headers: { 'x-nexus-token': token }, signal: AbortSignal.timeout(2000),
      }).catch(() => {});
    }
    let deadline;
    await Promise.race([childExit, new Promise((done) => { deadline = setTimeout(done, 9000); })]);
    clearTimeout(deadline);
    if (child?.exitCode === null) child.kill();
    if (exitCode) app.exit(exitCode);
    else app.quit();
  })();
});

if (ready) app.whenReady().then(async () => {
  if (!smoke) {
    vaultReady = backendReady.then(() => restoreVault()).catch(() => {
      // Configured credentials remain encrypted. Profiles surface missing auth.
    });
  }
  await createWindow();
  await backendReady;
  startEvents();
  if (smoke) {
    const { runSmoke } = require(observeSmoke ? './smoke-observation.cjs' : phase2Smoke ? './smoke-phase2.cjs' : './smoke.cjs');
    try {
      await runSmoke(window, request, testRoot);
      console.log('SMOKE OK ' + testRoot);
    } catch (error) {
      exitCode = 1;
      console.error('SMOKE FAILED ' + testRoot + ' ' + error.message);
    }
    app.quit();
  }
}).catch((error) => {
  exitCode = 1;
  console.error(error.message);
  app.quit();
});
