const assert = require('node:assert/strict');

const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function until(read, verify, label) {
  const end = Date.now() + 11000;
  while (Date.now() < end) {
    const value = await read();
    if (verify(value)) return value;
    await delay(45);
  }
  throw new Error('Timed out: ' + label);
}

async function runSmoke(window, api) {
  const page = (code) => window.webContents.executeJavaScript(code, true);
  const find = (selector) => page('Boolean(document.querySelector(' + JSON.stringify(selector) + '))');
  await until(() => find('.local-state.ready'), Boolean, 'isolated desktop ready');
  const catalog = await api('GET', '/agents');
  assert.ok(catalog.some((agent) => agent.id === 'mock-planner' && agent.status === 'mock'));
  assert.ok(catalog.some((agent) => agent.id === 'mock-reviewer' && agent.status === 'mock'));
  assert.deepEqual(await page('Array.from(document.querySelector("[aria-label=任务模式]").options).map((option) => option.value)'), ['direct','auto','workflow']);

  const state = await api('GET', '/state');
  const basic = { conversation: 'phase2-one', text: '架构 Mock 交接与独立审查', workspace: state.workspace,
                  agent: 'mock', mode: 'auto', planner_agent: 'mock-planner', reviewer_agent: 'mock-reviewer' };
  const create = (patch) => api('POST', '/runs', { ...basic, ...patch });
  const lookup = async (id) => (await api('GET', '/state')).runs.find((run) => run.id === id);
  const finish = (id) => until(() => lookup(id), (value) => ['completed','failed','cancelled'].includes(value?.status), 'terminal run');

  const item = await create({});
  const done = await finish(item.id);
  assert.equal(done.status, 'completed', done.error || '');
  const planner = done.steps.find((step) => step.role === 'planner');
  const executor = done.steps.find((step) => step.role === 'executor');
  const reviewer = done.steps.find((step) => step.role === 'reviewer');
  assert.equal(planner.plan[0].task_id, executor.handoff.task_id);
  assert.equal(executor.result.task_id, executor.handoff.task_id);
  assert.equal(reviewer.review.passed, true);
  assert.equal(new Set([planner.agent, executor.agent, reviewer.agent]).size, 3);
  assert.equal(done.budget.calls, 3);
  assert.equal(done.budget.tokens, 600);

  const visible = await page('Array.from(document.querySelectorAll(".recent-item")).find((button) => button.textContent.includes("架构 Mock"))?.click(); true');
  assert.equal(visible, true);
  await until(() => find('.run-steps .disclosure'), Boolean, 'executor cards from the same WebSocket run');
  await page('Array.from(document.querySelectorAll("button")).find((button) => button.textContent.includes("打开执行画布"))?.click(); true');
  await until(() => page('document.querySelectorAll(".flow-node .state-completed").length'), (count) => count >= 3, 'execution statuses in React Flow');

  const retried = await create({ conversation: 'phase2-two', text: '架构验收 [MOCK_REWORK]', max_reworks: 1, max_calls: 5 });
  const rework = await finish(retried.id);
  assert.equal(rework.status, 'completed', rework.error || '');
  assert.equal(rework.budget.reworks, 1);
  assert.equal(rework.budget.calls, 5);
  assert.equal(rework.steps.find((step) => step.role === 'executor').attempt, 2);

  const constrained = await create({ conversation: 'phase2-cap', max_tokens: 256 });
  const stopped = await finish(constrained.id);
  assert.equal(stopped.status, 'failed');
  assert.match(stopped.error, /预算/);
  assert.equal(stopped.budget.calls, 2);

  const billed = await create({ conversation: 'phase2-billing', text: 'Mock billing gate',
    agent: 'mock-paid', mode: 'direct', planner_agent: null, reviewer_agent: null });
  const blocked = await until(() => lookup(billed.id), (value) => value?.approval?.kind === 'billing', 'billing awaits user');
  assert.equal(blocked.budget.calls, 0);
  await assert.rejects(api('POST', '/runs/' + billed.id + '/approval', { step: blocked.approval.step_id, allow: true }));
  await api('POST', '/runs/' + billed.id + '/approval', {
    step: blocked.approval.step_id, approval_id: blocked.approval.approval_id, allow: false,
  });
  assert.equal((await finish(billed.id)).status, 'cancelled');

  const toCancel = await create({ conversation: 'phase2-cancel', mode: 'direct', permission: 'workspace-write' });
  await until(() => lookup(toCancel.id), (value) => value?.status === 'waiting_approval', 'write approval');
  await api('POST', '/runs/' + toCancel.id + '/cancel');
  assert.equal((await finish(toCancel.id)).status, 'cancelled');

  console.log('Phase 2 Mock: separate agents, structured handoff, budget, bounded rework, billing approval, cancellation and live canvas passed.');
}
module.exports = { runSmoke };
