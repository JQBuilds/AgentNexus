const fs = require('node:fs');
const path = require('node:path');
const assert = require('node:assert/strict');
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function runSmoke(window, api, root) {
  const page = (code) => window.webContents.executeJavaScript(code, true);
  const wait = async (fn) => {
    for (let i = 0; i < 120; i++) {
      if (await fn()) return;
      await delay(100);
    }
    throw Error('Observation timed out');
  };
  const stamp = new Date().toISOString();
  const make = (id, event_type, iteration_id, task_id, summary, extra = {}) => ({
    event_id: id, event_type, timestamp: stamp, collaboration_session_id: 'mock-observation', iteration_id, task_id,
    summary, source: 'mock', source_agent: 'Antigravity', target_agent: 'Codex', ...extra,
  });
  const rows = [
    make('1', 'plan.created', 'r1', 't1', 'Mock 方案'),
    make('2', 'task.delegated', 'r1', 't1', 'Mock 指令', { payload: { instruction: '完成模块重构' } }),
    make('3', 'task.started', 'r1', 't1', 'Mock 开始', { source_agent: 'Codex', target_agent: 'Antigravity', status: 'running' }),
    make('4', 'report.submitted', 'r1', 't1', 'Mock 执行报告', {
      source_agent: 'Codex', target_agent: 'Antigravity',
      payload: { changed_files: ['renderer/app.tsx'], duration: 2400, usage: { total_tokens: 1200 } },
    }),
    make('5', 'review.completed', 'r1', 't1', 'Mock 审查', { status: 'revision_required', payload: { decision: 'revision_required', issues_found: ['边界条件待补充'] } }),
    make('6', 'task.delegated', 'r2', 't2', 'Mock 返工', { parent_task_id: 't1' }),
  ];
  const fixture = path.join(root, 'collaboration-fixture.jsonl');
  fs.writeFileSync(fixture, [...rows, rows[0]].map((row) => JSON.stringify(row)).join('\n') + '\n');

  await wait(() => page('document.body.innerText.includes("开启一次协作")'));
  await wait(() => page('Array.from(document.querySelectorAll(".session-links button")).some(b=>b.textContent.includes("mock-observation"))'));
  await delay(180);

  // Verify layered status popover
  await page('document.querySelector(".local-state").click()');
  await wait(() => page('!!document.querySelector(".status-popover") && document.querySelector(".status-popover").innerText.includes("MCP 事件采集")'));
  await page('document.querySelector(".status-popover button[title*=关闭]").click()');

  fs.writeFileSync(path.join(root, 'home.png'), (await window.webContents.capturePage()).toPNG());
  await page('document.querySelector(".session-links button").click()');
  await wait(() => page('document.querySelectorAll(".observe-event").length===6'));

  fs.appendFileSync(fixture, JSON.stringify(make('7', 'review.completed', 'r2', 't2', 'Mock 验收', { status: 'accepted', payload: { decision: 'accepted' } })) + '\n');
  await wait(() => page('document.querySelectorAll(".observe-event").length===7'));
  await delay(180);
  fs.writeFileSync(path.join(root, 'session.png'), (await window.webContents.capturePage()).toPNG());

  // Verify Live Workflow graph + Sequence Diagram switcher
  await page('Array.from(document.querySelectorAll(".nav-item")).find(b=>b.textContent.includes("实时工作流")).click()');
  await wait(() => page('document.querySelectorAll(".observed-node").length===7'));
  assert.ok(await page('document.querySelectorAll(".react-flow__edge").length>=5'));

  await page('Array.from(document.querySelectorAll(".observe-view-switch button")).find(b=>b.textContent.includes("时序图")).click()');
  await wait(() => page('document.querySelectorAll(".sequence-row").length===7'));

  console.log('Observation desktop: live append, dedupe, status popover, review, iteration graph, sequence view.');
}
module.exports = { runSmoke };
