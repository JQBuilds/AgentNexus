const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(read, valid, label) {
  const end = Date.now() + 8000;
  while (Date.now() < end) {
    const value = await read();
    if (valid(value)) return value;
    await delay(55);
  }
  throw new Error('Timed out: ' + label);
}

async function runSmoke(window, api, root) {
  const evaluate = (code) => window.webContents.executeJavaScript(code, true);
  const find = (query) => evaluate('!!document.querySelector(' + JSON.stringify(query) + ')');
  const click = (query) => evaluate('document.querySelector(' + JSON.stringify(query) + ').click()');
  const button = (text) => evaluate('Array.from(document.querySelectorAll("button")).find((item) => item.textContent.trim() === ' +
    JSON.stringify(text) + ').click()');
  await until(() => find('.local-state.ready'), Boolean, 'backend ready in workspace');
  assert.equal(await evaluate('typeof require'), 'undefined');
  assert.equal(await evaluate('document.querySelector("h1")?.textContent'), '今天，要推进什么？');
  assert.match(await evaluate('document.body.innerText'), /Mock 测试模式/);
  await until(() => find('select[aria-label="Agent 选择"] option[value="mock"]'), Boolean, 'Mock Agent selected');

  if (await evaluate('document.documentElement.dataset.theme') === 'dark') {
    await click('[title="切换为浅色主题"]');
    await until(() => evaluate('document.documentElement.dataset.theme'), (value) => value === 'light', 'light theme');
  }
  assert.equal(await evaluate('getComputedStyle(document.body).backgroundColor'), 'rgb(245, 244, 237)');
  fs.writeFileSync(path.join(root, 'chat-light.png'), (await window.webContents.capturePage()).toPNG());

  await click('[title="切换为深色主题"]');
  await until(() => evaluate('document.documentElement.dataset.theme'), (value) => value === 'dark', 'dark theme');
  assert.equal(await evaluate('getComputedStyle(document.body).backgroundColor'), 'rgb(38, 38, 36)');
  await click('[title="折叠侧边栏 (Ctrl+B)"]');
  await until(() => find('.sidebar'), (result) => !result, 'collapse sidebar');
  await click('[title="展开侧边栏 (Ctrl+B)"]');
  await until(() => find('.sidebar'), Boolean, 'expand sidebar');

  await button('工作流');
  await until(() => evaluate('document.querySelectorAll(".react-flow__node").length'), (count) => count === 3, 'initial React Flow nodes');
  await button('简洁');
  assert.equal(await evaluate('document.querySelectorAll(".summary-steps .tag").length'), 3);
  await button('执行');
  await until(() => find('.canvas'), Boolean, 'execution canvas');
  await button('设计');
  await until(() => evaluate('document.querySelectorAll(".react-flow__node").length'), (count) => count === 3, 'design canvas');
  fs.writeFileSync(path.join(root, 'workflow-dark.png'), (await window.webContents.capturePage()).toPNG());
  await button('保存工作流');
  await until(() => api('GET', '/workflow'), ({ workflow }) => workflow?.nodes.length === 3, 'SQLite-workflow reload');

  await button('工作台');
  const prompt = 'Agent Nexus 桌面 Mock 验证';
  await evaluate('(() => { const field = document.querySelector("textarea"); Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, "value").set.call(field, ' +
    JSON.stringify(prompt) + '); field.dispatchEvent(new Event("input", { bubbles: true })); })()');
  await until(() => evaluate('!document.querySelector("[aria-label=发送任务]").disabled'), Boolean, 'task composer');
  await click('[aria-label="发送任务"]');
  await until(() => evaluate('document.querySelector(".markdown")?.textContent || ""'), (text) => text.includes('节点已完成。'), 'WebSocket text in desktop');
  const direct = await until(() => api('GET', '/state'), ({ runs }) => runs.some((run) => run.text === prompt && run.status === 'completed'), 'direct run');
  assert.equal(direct.runs[0].mock, true);
  await until(() => evaluate('document.querySelector(".markdown strong")?.textContent'), (text) => text === 'Mock 测试', 'rendered strong emphasis');

  const graph = { name: 'Mock 串行审批与分支', nodes: [
    ['start', 'start'], ['approval', 'approval'], ['agent', 'executor'], ['condition', 'condition'], ['yes', 'output'], ['no', 'output'],
  ].map(([id, kind], x) => ({ id, kind, label: id, x: 100 * x, y: 100, agent: 'mock',
    ...(kind === 'condition' ? { prompt: 'Mock' } : {}) })), edges: [
    ['start', 'approval', null], ['approval', 'agent', null], ['agent', 'condition', null],
    ['condition', 'yes', 'yes'], ['condition', 'no', 'no'],
  ].map(([source, target, branch]) => ({ id: source + '-' + target, source, target, branch })) };
  const workflow = await api('POST', '/runs', {
    conversation: direct.runs[0].conversation, text: 'Mock workflow', workspace: direct.workspace, agent: 'mock',
    mode: 'workflow', workflow: graph,
  });
  await until(() => find('[aria-label="人工权限审批"]'), Boolean, 'workflow waiting for human approval');
  await button('允许本步骤');
  const read = async (id) => (await api('GET', '/state')).runs.find((run) => run.id === id);
  const completed = await until(() => read(workflow.id), (run) => run?.status === 'completed', 'serial mock workflow');
  assert.equal(completed.steps.find(({ id }) => id === 'no').skipped, true);
  assert.equal(completed.steps.find(({ id }) => id === 'yes').status, 'completed');
  assert.equal(completed.steps.find(({ id }) => id === 'approval').approval_note, '已允许');

  const saved = await api('POST', '/artifacts', { run_id: completed.id });
  await button('工作产物');
  await until(() => evaluate('document.querySelector(".surface-row")?.innerText || ""'), (text) => text.includes(saved.name), 'artifact list');
  await click('.surface-row');
  await until(() => find('[aria-label="产物预览"] .markdown strong'), Boolean, 'safe Markdown artifact preview');
  await click('[aria-label="关闭预览"]');

  await button('工作台');
  const pending = await api('POST', '/runs', {
    conversation: direct.runs[0].conversation, text: 'Mock cancel', workspace: direct.workspace,
    agent: 'mock', permission: 'workspace-write',
  });
  await until(() => find('[aria-label="停止生成"]'), Boolean, 'stop button');
  await click('[aria-label="停止生成"]');
  await until(() => read(pending.id), (run) => run?.status === 'cancelled', 'cancel while waiting for approval');
  console.log('Verified mock desktop, local events, Markdown, themes, sidebar, DAG views, SQLite, approval, branch, artifact preview and cancellation.');
}

module.exports = { runSmoke };
