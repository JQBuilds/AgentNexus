const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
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

  // 1. Verify health & system summary API
  const health = await api('GET', '/health');
  assert.equal(health.ok, true);
  assert.ok(health.version);

  // 2. Open Settings via menu & verify all 7 tabs render cleanly
  await wait(() => page('!!document.querySelector(".workspace-menu")'), 'workspace-menu');
  await page('document.querySelector(".workspace-menu").click()');
  await wait(() => page('Array.from(document.querySelectorAll("[role=menuitem]")).some(b=>b.textContent.includes("设置"))'), 'settings-menuitem');
  await page('Array.from(document.querySelectorAll("[role=menuitem]")).find(b=>b.textContent.includes("设置")).click()');
  await wait(() => page('document.querySelectorAll("[data-settings-tab]").length === 7'), '7-settings-tabs');

  for (const tab of ['general', 'appearance', 'storage', 'agents-mcp', 'notifications', 'data-backup', 'about']) {
    await page(`document.querySelector('[data-settings-tab="${tab}"]').click()`);
    await wait(() => page(`!!document.querySelector('[data-section="${tab}"]')`), `section-${tab}`);
  }

  // 3. Verify Appearance font-size & theme updates via real UI controls and persist
  await page(`document.querySelector('[data-settings-tab="appearance"]').click()`);
  await wait(() => page('!!document.querySelector(\'[data-section="appearance"]\')'), 'appearance');
  await page(`Array.from(document.querySelectorAll('.theme-grid button')).find(b => b.textContent.includes('深色')).click()`);
  await page(`(() => { const sel = document.querySelector('select[aria-label="字体大小"]'); sel.value = 'compact'; sel.dispatchEvent(new Event('change', { bubbles: true })); })()`);
  await wait(() => page('document.documentElement.dataset.theme === "dark" && document.documentElement.dataset.fontSize === "compact"'), 'theme-applied');
  const prefRes = await page('window.nexus.preferences()');
  assert.equal(prefRes.theme, 'dark');
  assert.equal(prefRes.fontSize, 'compact');

  // 4. Verify structured Config Export omits secrets & Import rejects forbidden keys and accepts valid config with auto-backup
  const exported = await page('window.nexus.configExport({ dryRun: true })');
  assert.equal(exported.document.schema_version, 1);
  assert.equal(exported.document.app, 'Agent Nexus');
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

  let rejectedBadVer = false;
  try {
    await page('window.nexus.configValidateImport({ schema_version: 99, ui: { theme: "light" } })');
  } catch {
    rejectedBadVer = true;
  }
  assert.equal(rejectedBadVer, true, 'Config import must reject unknown schema_version');

  const modifiedDoc = {
    ...exported.document,
    ui: { ...exported.document.ui, theme: 'light', fontSize: 'default', closeAction: 'exit' },
  };
  const applyRes = await page(`window.nexus.configApplyImport(${JSON.stringify(modifiedDoc)})`);
  assert.equal(applyRes.applied, true);
  assert.ok(fs.existsSync(applyRes.backupPath), 'Pre-import backup must exist');

  // 5. Verify SQLite safe backup API
  const backupRes = await api('POST', '/system/backup', { label: 'smoke' });
  assert.equal(backupRes.ok, true);
  assert.ok(fs.existsSync(path.join(backupRes.path, 'nexus.sqlite3')));

  // 6. Verify honest local update checker (no fake remote success)
  const updateRes = await page('window.nexus.updatesCheck()');
  assert.equal(updateRes.remoteChannelConfigured, false);
  assert.ok(updateRes.remoteStatus.includes('尚未配置'));

  // 7. Verify About metadata
  const appInfo = await page('window.nexus.appInfo()');
  assert.equal(appInfo.name, 'Agent Nexus');
  assert.equal(appInfo.version, '0.1.0');
  assert.equal(appInfo.signed, false);

  console.log('Phase 5 desktop smoke: 7 settings tabs, prefs, config export/import validation & backup, SQLite backup, honest updater, about info OK.');
}

module.exports = { runSmoke };
