const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { NotificationManager } = require('./notifications.cjs');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runSmoke(window, api, root) {
  const page = (code) => window.webContents.executeJavaScript(code, true);
  const wait = async (fn, label = 'timeout') => {
    for (let i = 0; i < 120; i++) {
      if (await fn()) return;
      await delay(100);
    }
    throw new Error('Phase 5 smoke timed out: ' + label);
  };

  // 1. Verify health & DB schema compatibility gate
  const health = await api('GET', '/health');
  assert.equal(health.ok, true);
  assert.equal(health.db_schema, 1);
  assert.equal(health.version, '0.2.0');

  const compatOk = await api('GET', '/system/db-compatibility?min_schema=1&target_schema=1');
  assert.equal(compatOk.compatible, true);
  assert.equal(compatOk.integrity_ok, true);

  const compatBlocked = await api('GET', '/system/db-compatibility?min_schema=99&target_schema=99');
  assert.equal(compatBlocked.compatible, false);

  const sshSource = {
    host: 'mjq-server', remote_path: '~/.agentnexus/logs/collaboration.jsonl', enabled: true, label: 'Mock SSH',
  };
  const putSources = (sources) => api('PUT', '/observation/ssh-sources', { sources });
  await assert.rejects(putSources([{ ...sshSource, host: 'bad;rm -rf /' }]), /SSH 主机别名/);
  for (const remote_path of ['/tmp/a;id', '/etc/passwd', '/tmp/../example.jsonl']) {
    await assert.rejects(putSources([{ ...sshSource, remote_path }]), /远端路径/);
  }
  await assert.rejects(putSources([{ ...sshSource, enabled: 'true' }]), /布尔值/);
  assert.deepEqual(await putSources([sshSource]), { sources: [sshSource] });
  assert.deepEqual(await api('GET', '/observation/ssh-sources'), { sources: [sshSource] });
  assert.ok(Array.isArray((await api('GET', '/observation/ssh-hosts')).hosts));
  await wait(async () => {
    const { mock, remote_sources } = await api('GET', '/observation/status');
    return mock && remote_sources.some((source) =>
      source.host === sshSource.host && source.enabled && source.status === 'waiting' && source.exists);
  }, 'mock SSH polling');
  assert.deepEqual(await api('POST', '/observation/ssh-test', {
    host: sshSource.host, remote_path: sshSource.remote_path,
  }), {
    ok: true, reachable: true, exists: true, size: 0, updated_at: '2026-12-02T00:00:00+00:00',
    host: sshSource.host, remote_path: sshSource.remote_path, error: null,
  });
  const localEvent = {
    event_id: 'ssh-smoke-local', collaboration_session_id: 'local-smoke-session',
    timestamp: '2026-12-02T00:00:00Z', event_type: 'task.completed', source_agent: 'Codex',
    summary: 'Mock local report', source: 'mock',
  };
  const remoteEvent = {
    ...localEvent, event_id: 'ssh-smoke-remote', collaboration_session_id: 'remote-smoke-session',
    host: sshSource.host, workspace_name: 'Mock workspace', summary: 'Mock remote report',
  };
  fs.writeFileSync(path.join(root, 'collaboration-fixture.jsonl'), [localEvent, remoteEvent].map((row) => JSON.stringify(row)).join('\n') + '\n');
  const notifications = new NotificationManager({ smoke: true });
  notifications.notify = (message) => message;
  const notice = notifications.handleCollaborationEvent(remoteEvent);
  assert.equal(notice.title, '[mjq-server] Codex 任务已完成');
  assert.ok(!notice.safeBody.includes(remoteEvent.summary));

  await wait(() => page('document.querySelector(".recent-item .host-badge")?.textContent === "mjq-server"'), 'sidebar host badge');
  await page('document.querySelector(".local-state").click()');
  await wait(() => page('document.querySelector(".status-source-list")?.innerText.includes("SSH · mjq-server")'), 'SSH status popover');
  await page('document.querySelector(".status-popover button[title*=关闭]").click()');
  await page(`(() => {
    const select = document.querySelector('[aria-label="主机筛选"]');
    select.value = 'mjq-server';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  })()`);
  await wait(() => page('document.querySelectorAll(".session-links button").length === 1 && document.querySelector(".session-links button").textContent.includes("remote-smoke-session")'), 'host filtering');
  await page('document.querySelector(".session-links button").click()');
  await wait(() => page('document.querySelector(".event-header .host-badge")?.textContent.includes("SSH · mjq-server · Mock workspace")'), 'event source badge');
  await page('Array.from(document.querySelectorAll(".nav-item")).find(b => b.textContent.includes("实时工作流")).click()');
  await wait(() => page('document.querySelector(".observed-node .host-badge")?.textContent.includes("mjq-server")'), 'live workflow source badge');

  // 2. Open Settings via menu & verify all 7 tabs render cleanly
  await wait(() => page('!!document.querySelector(".workspace-menu")'), 'workspace-menu');
  await page('document.querySelector(".workspace-menu").click()');
  await wait(() => page('Array.from(document.querySelectorAll("[role=menuitem]")).some(b=>b.textContent.includes("设置"))'), 'settings-menuitem');
  await page('Array.from(document.querySelectorAll("[role=menuitem]")).find(b=>b.textContent.includes("设置")).click()');
  await wait(() => page('document.querySelectorAll("[data-settings-tab]").length === 7'), '7-settings-tabs');

  for (const tab of ['general', 'appearance', 'storage', 'agents-mcp', 'notifications', 'data-backup', 'about']) {
    await page(`document.querySelector('[data-settings-tab="${tab}"]').click()`);
    await wait(() => page(`!!document.querySelector('[data-section="${tab}"]')`), `section-${tab}`);
    if (tab === 'agents-mcp') {
      await wait(() => page(`(() => {
        const group = document.querySelector('[data-ssh-sources]');
        return group?.innerText.includes('远程 SSH 观察源') && group.innerText.includes('mjq-server') &&
          !!group.querySelector('select') && !!group.querySelector('input[value="~/.agentnexus/logs/collaboration.jsonl"]');
      })()`), 'SSH settings');
    }
  }

  // 3. Verify Appearance font-size & theme updates via real UI controls
  await page(`document.querySelector('[data-settings-tab="appearance"]').click()`);
  await wait(() => page('!!document.querySelector(\'[data-section="appearance"]\')'), 'appearance');
  await page(`Array.from(document.querySelectorAll('.theme-grid button')).find(b => b.textContent.includes('深色')).click()`);
  await page(`(() => { const sel = document.querySelector('select[aria-label="字体大小"]'); sel.value = 'compact'; sel.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await wait(() => page('document.documentElement.dataset.theme === "dark" && document.documentElement.dataset.fontSize === "compact"'), 'theme-applied');

  // 4. Verify structured Config Export & Import security
  const exported = await page('window.nexus.configExport({ dryRun: true })');
  assert.equal(exported.document.schema_version, 1);
  assert.equal(exported.document.app, 'Agent Nexus');
  assert.deepEqual(exported.document.ssh_sources, [sshSource]);
  const exportStr = JSON.stringify(exported.document).toLowerCase();
  assert.ok(!exportStr.includes('api_key'));
  assert.ok(!exportStr.includes('oauth_token'));

  let rejectedSecret = false;
  try {
    await page('window.nexus.configValidateImport({ schema_version: 1, ui: { theme: "light" }, api_key: "sk-secret" })');
  } catch {
    rejectedSecret = true;
  }
  assert.equal(rejectedSecret, true, 'Config import must reject sensitive fields');
  for (const route of ['/config/validate-import', '/config/apply-import']) {
    await assert.rejects(api('POST', route, { schema_version: 1, ssh_sources: [{ ...sshSource, remote_path: '/etc/passwd' }] }), /远端路径/);
  }

  const modifiedDoc = {
    ...exported.document,
    ui: { ...exported.document.ui, theme: 'light', fontSize: 'default', closeAction: 'exit' },
    ssh_sources: [{ ...sshSource, enabled: false }],
  };
  const applyRes = await page(`window.nexus.configApplyImport(${JSON.stringify(modifiedDoc)})`);
  assert.equal(applyRes.applied, true);
  assert.ok(fs.existsSync(applyRes.backupPath), 'Pre-import backup must exist');
  assert.deepEqual(await api('GET', '/observation/ssh-sources'), { sources: modifiedDoc.ssh_sources });

  // 5. Verify 5-Layer Remote Updater Security, Dual-Hash Check, Pre-Update Backup & Rollback
  // 5a. Reject untrusted external URL
  let rejectedUntrusted = false;
  try {
    await page('window.nexus.openExternalRelease("https://evil.example.com/JQBuilds/AgentNexus/releases")');
  } catch {
    rejectedUntrusted = true;
  }
  assert.equal(rejectedUntrusted, true, 'Must block untrusted release domains');

  // 5b. Seed a local v0.1.0 release archive for rollback testing
  const localV010Dir = path.join(root, 'releases', 'v0.1.0');
  fs.mkdirSync(localV010Dir, { recursive: true });
  const v010Payload = Buffer.from('MOCK-NSIS-INSTALLER-V0.1.0');
  const v010Exe = path.join(localV010Dir, 'AgentNexus-Setup-0.1.0-x64.exe');
  fs.writeFileSync(v010Exe, v010Payload);
  const v010Sha256 = crypto.createHash('sha256').update(v010Payload).digest('hex');
  fs.writeFileSync(path.join(localV010Dir, 'SHA256SUMS.txt'), `${v010Sha256}  AgentNexus-Setup-0.1.0-x64.exe\n`);

  // 5c. Spin up deterministic loopback mock GitHub Releases server
  const goodPayload = Buffer.from('MOCK-NSIS-INSTALLER-V9.9.9-SIGNED-PAYLOAD');
  const goodSha256 = crypto.createHash('sha256').update(goodPayload).digest('hex');
  const goodSha512 = crypto.createHash('sha512').update(goodPayload).digest('base64');
  let tamperNextDownload = true;

  const mockSrv = http.createServer((req, res) => {
    const base = `http://127.0.0.1:${mockSrv.address().port}`;
    if (req.url === '/repos/JQBuilds/AgentNexus/releases') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify([{
        tag_name: 'v9.9.9',
        draft: false,
        prerelease: false,
        published_at: '2026-12-01T20:00:00Z',
        html_url: 'https://github.com/JQBuilds/AgentNexus/releases/tag/v9.9.9',
        body: 'Mock v9.9.9 release notes',
        assets: [
          { name: 'AgentNexus-Setup-9.9.9-x64.exe', size: goodPayload.length, browser_download_url: `${base}/download/AgentNexus-Setup-9.9.9-x64.exe` },
          { name: 'SHA256SUMS.txt', size: 96, browser_download_url: `${base}/download/SHA256SUMS.txt` },
          { name: 'latest.yml', size: 180, browser_download_url: `${base}/download/latest.yml` },
        ],
      }]));
      return;
    }
    if (req.url === '/download/SHA256SUMS.txt') {
      res.writeHead(200, { 'Content-Type': 'text/plain' });
      res.end(`${goodSha256}  AgentNexus-Setup-9.9.9-x64.exe\n`);
      return;
    }
    if (req.url === '/download/latest.yml') {
      res.writeHead(200, { 'Content-Type': 'text/yaml' });
      res.end(`version: 9.9.9\npath: AgentNexus-Setup-9.9.9-x64.exe\nsha512: ${goodSha512}\nsize: ${goodPayload.length}\nminDbSchema: 1\ntargetDbSchema: 1\n`);
      return;
    }
    if (req.url === '/download/AgentNexus-Setup-9.9.9-x64.exe') {
      const body = tamperNextDownload ? Buffer.from('TAMPERED-CORRUPT-BINARY') : goodPayload;
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': String(body.length) });
      res.end(body);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise((resolve) => mockSrv.listen(0, '127.0.0.1', resolve));
  try {
    const mockApiUrl = `http://127.0.0.1:${mockSrv.address().port}/repos/JQBuilds/AgentNexus/releases`;
    const checkRes = await page(`window.nexus.updatesCheck({ online: true, mockApiUrl: ${JSON.stringify(mockApiUrl)} })`);
    assert.equal(checkRes.remoteChannelConfigured, true);
    assert.equal(checkRes.onlineCheckOk, true);
    assert.equal(checkRes.remoteLatest.version, '9.9.9');
    assert.equal(checkRes.remoteLatest.hasSha256Sums, true);
    assert.equal(checkRes.remoteLatest.hasLatestYml, true);

    // Tampered payload MUST be rejected and deleted
    let tamperBlocked = false;
    try {
      await page(`window.nexus.updatesDownload(${JSON.stringify(checkRes.remoteLatest)})`);
    } catch {
      tamperBlocked = true;
    }
    assert.equal(tamperBlocked, true, 'Tampered installer must fail hash verification');

    // Valid payload MUST pass SHA-256 + SHA-512 + DB compatibility check
    tamperNextDownload = false;
    const dlRes = await page(`window.nexus.updatesDownload(${JSON.stringify(checkRes.remoteLatest)})`);
    assert.equal(dlRes.checksumMatched, true);
    assert.equal(dlRes.sha512Matched, true);
    assert.equal(dlRes.dbCompatibility.compatible, true);
    assert.ok(fs.existsSync(dlRes.path), 'Verified installer archived in releases dir');

    // Authorized upgrade dryRun MUST create pre-update SQLite backup + transaction record
    const upgRes = await page(`window.nexus.updatesApply({ filePath: ${JSON.stringify(dlRes.path)}, targetVersion: '9.9.9', dryRun: true })`);
    assert.ok(fs.existsSync(path.join(upgRes.backupPath, 'nexus.sqlite3')), 'Pre-update SQLite snapshot must exist');
    assert.equal(upgRes.transaction.status, 'installing');

    // Rollback dryRun with restoreDataBackup MUST verify v0.1.0 SHA-256 & restore DB cleanly
    const rbRes = await page(`window.nexus.updatesRollback({ installerPath: ${JSON.stringify(v010Exe)}, restoreDataBackup: true, dryRun: true })`);
    assert.equal(rbRes.transaction.status, 'rolled_back');
    assert.equal(rbRes.restoredDataFrom, upgRes.backupPath);
  } finally {
    mockSrv.close();
  }

  // 6. Verify About metadata reflects v0.2.0
  const appInfo = await page('window.nexus.appInfo()');
  assert.equal(appInfo.name, 'Agent Nexus');
  assert.equal(appInfo.version, '0.2.0');

  console.log('Phase 5+Updater smoke: 7 settings tabs, SSH validation and Mock probe, config I/O, URL allowlist, dual SHA-256/SHA-512, tamper rejection, DB gate, pre-update backup & rollback OK.');
}

module.exports = { runSmoke };
