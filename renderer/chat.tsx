import { useEffect, useRef, useState } from 'react';
import { ArrowUp, Braces, Check, ChevronDown, CornerDownLeft, FileText, FolderOpen, GitBranch, Paperclip, ScanSearch, SlidersHorizontal, Square, X } from 'lucide-react';
import { notify, useApp, useConfiguration } from './state';
import { Brand, Disclosure, IconButton, Markdown, SelectionFields, StateBadge, connectionLabel } from './ui';
import type { AgentId, Attachment, Configuration, Mode, Run, StepRun } from './types';

const activeStates = new Set(['pending', 'queued', 'running', 'waiting_approval']);
const shortcuts = [
  { icon: GitBranch, label: '规划一个项目', note: '拆解目标与执行顺序', prompt: '帮我梳理一个项目的目标、关键步骤和验收条件：' },
  { icon: ScanSearch, label: '审查现有代码', note: '定位问题和风险', prompt: '请对当前工作区进行只读代码审查，按影响列出需要处理的问题。' },
  { icon: FileText, label: '起草一份文档', note: '整理想法与结构', prompt: '帮我起草一份文档，主题是：' },
];

export function runTitle(run: Run) {
  return run.text.replace(/\s+/g, ' ').slice(0, 38);
}

export async function chooseWorkspace() {
  try {
    const selected = await window.nexus.pickWorkspace();
    if (selected) useApp.setState({ workspace: selected });
  } catch (error) { notify(error); }
}

export function ConfigForm({ config, patch }: { config: Configuration; patch: (value: Partial<Configuration>) => void }) {
  const agents = useApp((s) => s.agents);
  const limits = [
    ['max_calls', '最大调用次数', 1, 10],
    ['max_seconds', '运行时限（秒）', 15, 1800],
    ['max_tokens', '调度 Token 预算', 256, 100000],
    ['context_chars', '参考资料字符数', 500, 12000],
    ['max_reworks', '最多自动返工次数', 0, 1],
  ] as const;
  return <div className="form-grid">
    <SelectionFields value={config} agents={agents} onChange={patch}/>
    {limits.map(([key, name, min, max]) => <label key={key}>{name}
      <input aria-label={name} type="number" min={min} max={max} key={config[key]}
        defaultValue={config[key]} onBlur={(event) => {
          const number = event.currentTarget.valueAsNumber;
          if (Number.isFinite(number)) patch({ [key]: Math.min(max, Math.max(min, Math.floor(number))) });
        }}/>
    </label>)}
    {(['planner_agent', 'reviewer_agent'] as const).map((field) => <label key={field}>
      {field === 'planner_agent' ? '自动编排 · 规划者' : '自动编排 · 独立审查者'}
      <select value={config[field] ?? ''} onChange={(event) => patch({ [field]: event.target.value || null })}>
        <option value="">按已连接角色选择</option>
        {agents.filter((agent) => agent.enabled).map((agent) => <option key={agent.id} value={agent.id}>
          {agent.name} · {connectionLabel[agent.status]}
        </option>)}
      </select>
    </label>)}
    <p className="field-help wide">Token 预算在节点之间按实际回报检查。附件与上游输出合计受参考资料字符数限制。</p>
  </div>;
}

export function Chat() {
  const { conversation, runs, agents, agentProblem, workspace, mock, online, workflow, updateRun, navigate } = useApp();
  const { config, patch } = useConfiguration();
  const [draft, setDraft] = useState('');
  const [mode, setMode] = useState<Mode>('direct');
  const [skills, setSkills] = useState<{ name: string; path: string }[]>([]);
  const [chosenSkills, setChosenSkills] = useState<string[]>([]);
  const [allowedFiles, setAllowedFiles] = useState('');
  const [attachments, setAttachments] = useState<Attachment[]>([]);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [sending, setSending] = useState(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const log = useRef<HTMLDivElement>(null);
  const conversationRuns = runs.filter((run) => run.conversation === conversation).reverse();
  const current = conversationRuns.at(-1);
  const running = current && activeStates.has(current.status) ? current : null;
  const available = agents.filter(({ status }) => status === 'connected' || status === 'mock');
  const selected = available.find(({ id }) => id === config.agent);
  const agent = agents.find(({ id }) => id === config.agent);
  const permitsSkills = mode !== 'direct' || agent?.capabilities.includes('skills') || mock;

  useEffect(() => {
    if (showAdvanced && permitsSkills) window.nexus.api<typeof skills>('skills').then(setSkills).catch(notify);
  }, [showAdvanced, permitsSkills]);

  useEffect(() => {
    if (log.current) {
      const end = log.current.scrollHeight - log.current.scrollTop - log.current.clientHeight;
      if (end < 220 || !current?.answer) log.current.scrollTop = log.current.scrollHeight;
    }
  }, [current?.id, current?.answer, current?.status]);

  async function submit() {
    if (!draft.trim() || running || sending || !online) return;
    setSending(true);
    try {
      const result = await window.nexus.api<Run>('runs', {
        ...config, conversation, text: draft.trim(), workspace, mode,
        ...(mode === 'workflow' ? { workflow } : {}), attachments,
        skill_paths: permitsSkills ? chosenSkills : [],
        allowed_files: allowedFiles.split(/[,，\n]/).map((entry) => entry.trim()).filter(Boolean),
      });
      updateRun(result);
      setDraft('');
      setAttachments([]);
      setShowAdvanced(false);
    } catch (error) { notify(error); }
    finally { setSending(false); }
  }

  const composer = <div className="composer-shell">
    {showAdvanced && <section className="advanced-popover" aria-label="任务高级选项">
      <div className="sheet-heading"><h2>高级选项</h2><IconButton title="关闭高级选项" onClick={() => setShowAdvanced(false)}><X size={16}/></IconButton></div>
      <ConfigForm config={config} patch={patch}/>
      <div className="form-grid single task-scopes">
        <label>约定的相对文件路径（逗号分隔）<input value={allowedFiles} onChange={(e) => setAllowedFiles(e.target.value)} placeholder="例如 src/app.ts"/></label>
        {permitsSkills && <label>Codex Skills（最多 3 项）
          <select multiple aria-label="为任务选用 Codex Skills" value={chosenSkills}
            onChange={(e) => setChosenSkills(Array.from(e.target.selectedOptions, (option) => option.value).slice(0, 3))}>
            {skills.map((skill) => <option key={skill.path} value={skill.path}>{skill.name}</option>)}
          </select>
        </label>}
      </div>
    </section>}
    <form className="composer" onSubmit={(e) => { e.preventDefault(); void submit(); }}>
      {attachments.length > 0 && <div className="attachment-list">{attachments.map((file, index) => <span className="attachment" key={file.name + index}>
        <FileText size={13}/><span title={file.name}>{file.name}</span><button type="button" title="移除附件" aria-label={'移除 ' + file.name}
          onClick={() => setAttachments((items) => items.filter((_, i) => i !== index))}><X size={13}/></button>
      </span>)}</div>}
      <textarea ref={editor} value={draft} maxLength={12000} placeholder="描述你的任务，或从一个问题开始……" aria-label="任务内容"
        onChange={(e) => setDraft(e.target.value)} onKeyDown={(e) => {
          if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); void submit(); }
        }}/>
      <div className="composer-actions">
        <IconButton title="添加文本附件" onClick={async () => {
          try {
            const files = await window.nexus.pickAttachments();
            if (files.length + attachments.length > 4) throw new Error('每条任务最多添加 4 个附件。');
            setAttachments((existing) => [...existing, ...files]);
          } catch (error) { notify(error); }
        }}><Paperclip size={18}/></IconButton>
        <span className="action-divider"/>
        <label className="select-control"><GitBranch size={15}/><span className="sr-only">任务模式</span>
          <select aria-label="任务模式" value={mode} onChange={(e) => setMode(e.target.value as typeof mode)}>
            <option value="direct">单 Agent</option><option value="auto">自动编排</option><option value="workflow">自定义工作流</option>
          </select><ChevronDown size={13}/>
        </label>
        <label className="select-control model-control"><span className="sr-only">Agent 选择</span>
          <select aria-label="Agent 选择" value={config.agent} disabled={mode === 'workflow'}
            onChange={(e) => {
              const next = available.find((item) => item.id === e.target.value);
              if (next) patch({ agent: next.id, model: next.model, effort: next.effort, permission: next.permission });
            }}>
            {!available.some(({ id }) => id === config.agent) && <option value={config.agent}>{agent?.name || 'Codex'}</option>}
            {available.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
          </select><ChevronDown size={13}/>
        </label>
        <IconButton title="任务高级选项" aria-expanded={showAdvanced} onClick={() => setShowAdvanced(!showAdvanced)}><SlidersHorizontal size={16}/></IconButton>
        <span className="composer-spacer"/>
        {running ? <button className="send-button" type="button" title="停止生成" aria-label="停止生成" onClick={() => {
          window.nexus.api('cancel', { runId: running.id }).catch(notify);
        }}><Square size={15} fill="currentColor"/></button> :
          <button className="send-button" type="submit" disabled={!draft.trim() || sending || !online} title="发送任务" aria-label="发送任务"><ArrowUp size={21}/></button>}
      </div>
    </form>
    <div className="composer-caption">
      <button className="text-button workspace-link" type="button" title={workspace || '选择工作目录'} onClick={chooseWorkspace}>
        <FolderOpen size={14}/><span>{workspace || '选择工作目录'}</span>
      </button>
      <span className="key-hint">Ctrl <span>+</span> <CornerDownLeft size={13}/></span>
    </div>
  </div>;

  return <div className={conversationRuns.length ? 'chat chat-active' : 'chat chat-empty'}>
    {conversationRuns.length > 0 ? <>
      <div className="conversation-log" ref={log} aria-live="polite">
        <div className="conversation-inner">{conversationRuns.map((run) => <ChatRun key={run.id} run={run}/>)}</div>
      </div>
      <div className="chat-dock">{composer}</div>
    </> : <div className="welcome">
      <div className="hero"><Brand/><h1>今天，要推进什么？</h1><p>聊聊你的想法，或把复杂任务交给多个 Agent 接力。</p></div>
      {mock && <div className="mock-banner" role="status">Mock 测试模式 · 此会话不会调用真实模型</div>}
      {composer}
      <div className="quick-actions" aria-label="常用任务">
        {shortcuts.map(({ icon: Icon, label, note, prompt }) => <button className="quick-action" key={label} onClick={() => {
          setDraft(prompt); editor.current?.focus();
        }}><span className="quick-icon"><Icon size={17}/></span><span><strong>{label}</strong><small>{note}</small></span></button>)}
      </div>
      {online && !selected && mode === 'direct' && agent && <button className="text-button availability" onClick={() => navigate('agents')}>
        {agent.name} · {connectionLabel[agent.status]}，查看 Agent 设置
      </button>}
      {agentProblem && <p className="availability">无法读取 Agent 状态。可在 Agent 管理中重试。</p>}
    </div>}
  </div>;
}

export function StepDetails({ step }: { step: StepRun }) {
  const duration = step.started ? ((step.ended ?? Date.now() / 1000) - step.started).toFixed(1) + ' 秒' : null;
  return <Disclosure label={<><span className="step-name">{step.label}</span><StateBadge status={step.status} skipped={step.skipped}/></>}>
    <dl className="step-data">
      {step.agent && <div><dt>Agent</dt><dd>{step.agent}</dd></div>}
      <div><dt>角色</dt><dd>{({ planner: '规划', executor: '执行', reviewer: '审查', start: '开始', condition: '条件', approval: '审批', output: '输出' })[step.role]}</dd></div>
      {step.model && <div><dt>模型</dt><dd>{step.model}{step.effort ? ' · ' + step.effort : ''}</dd></div>}
      {!step.model && step.requested_model && <div><dt>请求模型</dt><dd>{step.requested_model} · 未回报实际型号</dd></div>}
      {duration && <div><dt>运行时间</dt><dd>{duration}</dd></div>}
      {step.tokens != null && <div><dt>Token 消耗</dt><dd>{step.tokens.toLocaleString()}</dd></div>}
      {step.context_tokens != null && <div><dt>上下文占用</dt><dd>{step.context_tokens.toLocaleString()} Token</dd></div>}
      {step.approval_note && <div><dt>审批</dt><dd>{step.approval_note}</dd></div>}
    </dl>
    {step.description && <p className="step-list">{step.description}</p>}
    {step.handoff && <Disclosure label="任务交接"><strong>{step.handoff.objective}</strong>
      <ul>{step.handoff.acceptance_criteria.map((item) => <li key={item}>{item}</li>)}</ul>
      {step.handoff.allowed_files.length > 0 && <p>{step.handoff.allowed_files.join(' · ')}</p>}
    </Disclosure>}
    {step.plan && <div className="step-list"><strong>已校验的计划</strong>
      <ul>{step.plan.map((task) => <li key={task.task_id}>{task.objective} · {task.assigned_agent}</li>)}</ul>
    </div>}
    {step.review && <p className="step-list"><strong>{step.review.passed ? '验收通过' : '验收未通过'}</strong> · {step.review.summary}</p>}
    {step.attempt && step.attempt > 1 ? <p className="step-list">第 {step.attempt} 次执行</p> : null}
    {step.error && <p className="error-message">{step.error}</p>}
    {step.diff_stat && <pre className="plain-preview">{step.diff_stat}</pre>}
    {step.diff && <Disclosure label="Git Diff"><pre className="plain-preview">{step.diff}</pre></Disclosure>}
    {step.tests?.length ? <p className="step-list"><strong>测试命令退出状态：</strong>{step.tests.join(" · ")}</p> : null}
    {step.tools.length > 0 && <div className="step-list"><strong>工具摘要</strong><ul>{step.tools.map((line, index) => <li key={index}>{line}</li>)}</ul></div>}
    {step.files.length > 0 && <div className="step-list"><strong>修改文件</strong><ul>{step.files.map((file, i) => <li key={i}><code>{typeof file === 'string' ? file : file.path}</code></li>)}</ul></div>}
  </Disclosure>;
}

export function Approval({ run }: { run: Run }) {
  const [pending, setPending] = useState(false);
  if (!run.approval) return null;
  const grant = run.approval;
  async function decide(allow: boolean) {
    setPending(true);
    try { await window.nexus.api('approval', { runId: run.id, step: grant.step_id, approval_id: grant.approval_id, allow }); }
    catch (error) { notify(error); setPending(false); }
  }
  return <section className="approval" aria-label="人工权限审批">
    <div><strong>{grant.kind === 'billing' ? '确认 API 费用' : grant.step + '需要审批'}</strong>
      <p>{grant.reason || run.workspace}</p>{grant.details?.map((detail) => <p key={detail}>{detail}</p>)}
    </div>
    <div className="approval-actions">
      <button className="secondary-button" disabled={pending} onClick={() => decide(false)}>拒绝</button>
      <button className="primary-button" disabled={pending} onClick={() => decide(true)}><Check size={14}/>{grant.kind === 'billing' ? '确认并调用' : '允许本步骤'}</button>
    </div>
  </section>;
}

function ChatRun({ run }: { run: Run }) {
  return <article className="chat-turn">
    <div className="user-turn">{run.text}{run.attachments.length > 0 && <small><Paperclip size={13}/>{run.attachments.join(' · ')}</small>}</div>
    <div className="assistant-turn">
      <div className="assistant-heading"><Brand small/><strong>Agent Nexus</strong>{run.mock && <span className="tag">Mock</span>}</div>
      <div className="run-steps">{run.steps.filter((step) => !['start', 'output'].includes(step.role)).map((step) => <StepDetails key={step.id} step={step}/>)}</div>
      <Approval key={run.approval?.approval_id} run={run}/>
      {run.answer && <Markdown text={run.answer}/>}
      {run.error && <div className="error-message" role="alert">{run.error}</div>}
      {run.budget && <Disclosure label="预算与用量">
        <p>Agent 调用 {run.budget.calls} 次 · 自动返工 {run.budget.reworks} 次</p>
        <p>Token {run.budget.tokens == null ? '未知' : run.budget.tokens.toLocaleString() + (run.budget.usage_complete ? '' : '（部分回报）')}</p>
        <p>实际 API 费用 {run.budget.cost == null ? '未回报' : run.budget.cost}</p>
      </Disclosure>}
      <div className="run-footer"><StateBadge status={run.status}/>
        {run.status === 'completed' && run.answer && <button className="text-button" type="button" onClick={() => {
          window.nexus.api<{name: string}>('saveArtifact', { run_id: run.id })
            .then(({ name }) => useApp.setState({ notice: '已保存工作产物 ' + name })).catch(notify);
        }}><FileText size={14}/>保存产物</button>}
        {run.graph && <button className="text-button" type="button" onClick={() => useApp.setState({ page: 'workflow', focusedRun: run })}>
          <Braces size={15}/>打开执行画布
        </button>}
      </div>
    </div>
  </article>;
}
