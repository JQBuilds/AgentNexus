import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft, ArrowRight, Boxes, Folder, GitBranch, ListTree, Orbit, PanelRight, Search, X,
} from 'lucide-react';
import { ReactFlow, Background, Controls, type Node, type Edge } from '@xyflow/react';
import { Disclosure, HostBadge, IconButton, Markdown } from './ui';
import { notify, useApp } from './state';
import type { ObservationEvent } from './types';

const labels: Record<string, string> = {
  'session.started': '协作启动', 'session.completed': '协作结束',
  'iteration.started': '开始迭代', 'iteration.completed': '迭代结束',
  'plan.created': '规划方案', 'task.delegated': '任务下发',
  'task.started': '开始执行', 'task.progress': '执行进度',
  'task.completed': '执行完成', 'task.failed': '执行失败', 'task.cancelled': '任务取消',
  'message.sent': '协作消息', 'tool.started': '工具调用', 'tool.completed': '工具完成',
  'file.changed': '文件变更', 'test.completed': '测试结果',
  'report.submitted': '执行报告', 'review.started': '开始审查',
  'review.completed': '审查结论', 'revision.requested': '要求返工',
  'approval.requested': '等待审批', 'approval.resolved': '审批结果',
  'artifact.created': '交付成果', 'usage.updated': '用量更新',
};

const sources: Record<string, string> = {
  codex_protocol: 'Codex 桥接观测',
  agent_report: 'Antigravity 主动上报',
  legacy_telemetry: '历史遥测',
  mock: '测试事件',
  derived: '本地推导',
};

const roleLabels: Record<string, string> = {
  planner: '规划', executor: '执行', reviewer: '审查',
};

const statuses: Record<string, string> = {
  accepted: '验收通过', revision_required: '需要返工', blocked: '已阻塞', rejected: '未通过',
  completed: '已完成', failed: '执行失败', cancelled: '已取消', running: '执行中',
};

function formatTime(value: string) {
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  return parsed.toLocaleString('zh-CN', {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function readDurationMs(payload: Record<string, unknown> | null): number | null {
  if (!payload) return null;
  if (typeof payload.duration === 'number') return payload.duration;
  if (typeof payload.duration_ms === 'number') return payload.duration_ms;
  return null;
}

function readUsage(payload: Record<string, unknown> | null): Record<string, unknown> | null {
  if (!payload) return null;
  const direct = asRecord(payload.usage) || asRecord(payload.token_usage);
  if (direct) return direct;
  if (typeof payload.total_tokens === 'number' || typeof payload.input_tokens === 'number') return payload;
  return null;
}

function readChangedFiles(payload: Record<string, unknown> | null): string[] {
  if (!payload) return [];
  const raw = Array.isArray(payload.changed_files)
    ? payload.changed_files
    : Array.isArray(payload.files)
      ? payload.files
      : [];
  return raw.map((item) => {
    if (typeof item === 'string') return item;
    const obj = asRecord(item);
    if (!obj) return '';
    const p = typeof obj.path === 'string' ? obj.path : '';
    const st = typeof obj.status === 'string' ? obj.status : '';
    return st ? `${st} ${p}` : p;
  }).filter(Boolean);
}

function eventCategory(event: ObservationEvent): string {
  if (event.event_type === 'review.completed') {
    if (event.status === 'accepted') return 'accepted';
    if (event.status === 'revision_required') return 'revision';
    if (event.status === 'blocked' || event.status === 'rejected') return 'danger';
  }
  if (event.event_type === 'revision.requested') return 'revision';
  if (event.event_type === 'task.failed' || event.status === 'failed') return 'danger';
  if (event.event_type === 'task.delegated' || event.event_type === 'plan.created') return 'plan';
  if (event.event_type === 'report.submitted' || event.event_type === 'task.completed') return 'report';
  if (event.event_type === 'task.started' || event.status === 'running') return 'running';
  return 'neutral';
}

export function Collaboration({ graph = false, search = false }: { graph?: boolean; search?: boolean }) {
  const {
    observedSessions,
    observationStatus,
    activeSessionId: session,
    selectSession: select,
    workspace,
    navigate,
  } = useApp();

  const [events, setEvents] = useState<ObservationEvent[]>([]);
  const [hostFilter, setHostFilter] = useState('');
  const [filter, setFilter] = useState('');
  const [iteration, setIteration] = useState('');
  const [panel, showPanel] = useState(false);
  const [focused, setFocused] = useState('');
  const [older, setOlder] = useState(true);
  const [visualMode, setVisualMode] = useState<'graph' | 'sequence'>('graph');
  const searchInputRef = useRef<HTMLInputElement>(null);
  const hosts = [...new Set(observedSessions.map((item) => item[3] || 'local'))];
  const selectedHost = hosts.length > 1 && hosts.includes(hostFilter) ? hostFilter : '';
  const sessions = observedSessions.filter((item) => !selectedHost || (item[3] || 'local') === selectedHost);
  const sessionInfo = observedSessions.find(([id]) => id === session);
  const hostSelect = hosts.length > 1 && <select aria-label="主机筛选" value={selectedHost} onChange={(e) => {
    const host = e.target.value;
    setHostFilter(host);
    if (host && sessionInfo && (sessionInfo[3] || 'local') !== host) {
      select(observedSessions.find((item) => (item[3] || 'local') === host)?.[0] || '');
    }
  }}>
    <option value="">全部主机</option>
    {hosts.map((host) => <option key={host} value={host}>{host === 'local' ? '本地' : host}</option>)}
  </select>;

  useEffect(() => {
    if (sessionInfo && selectedHost && (sessionInfo[3] || 'local') !== selectedHost) setHostFilter('');
  }, [sessionInfo, selectedHost]);

  const ask = (payload: object) => window.nexus.api<ObservationEvent[]>('collaboration', payload);

  useEffect(() => {
    if ((search || graph) && !session && sessions.length > 0) {
      select(sessions[0][0]);
    }
  }, [search, graph, session, sessions.length]);

  useEffect(() => {
    if (search) {
      window.requestAnimationFrame(() => searchInputRef.current?.focus());
    }
  }, [search]);

  useEffect(() => {
    setEvents([]);
    setIteration('');
    setFocused('');
    setOlder(true);
    if (!session) return;
    let stopped = false;
    let inFlight = false;
    let cursor = 0;
    const poll = async () => {
      if (inFlight) return;
      inFlight = true;
      try {
        const page = await ask({ session, after: cursor });
        if (stopped || !page.length) return;
        cursor = Math.max(cursor, ...page.map((e) => e.seq));
        setEvents((previous) => {
          const merged = new Map(previous.map((e) => [e.seq, e]));
          page.forEach((e) => merged.set(e.seq, e));
          return [...merged.values()];
        });
      } catch (error) {
        if (!stopped && !cursor) notify(error);
      } finally {
        inFlight = false;
      }
    };
    void poll();
    const timer = window.setInterval(poll, 1200);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [session]);

  const ordered = useMemo(
    () => [...events].sort((a, b) => a.timestamp.localeCompare(b.timestamp) || a.seq - b.seq),
    [events],
  );
  const rounds = useMemo(() => [...new Set(ordered.map((e) => e.iteration_id || '未编号'))], [ordered]);
  const visible = useMemo(() => ordered.filter((e) => {
    if (iteration && (e.iteration_id || '未编号') !== iteration) return false;
    if (!filter.trim()) return true;
    const needle = filter.trim().toLowerCase();
    const haystack = [
      e.summary, e.task_id, e.parent_task_id, e.source_agent, e.target_agent,
      e.model, e.iteration_id, e.host, e.workspace_name, labels[e.event_type], statuses[e.status || ''],
    ].filter(Boolean).join(' ').toLowerCase();
    return haystack.includes(needle);
  }), [ordered, iteration, filter]);

  const metrics = useMemo(() => {
    const latestEvent = ordered.at(-1) || null;
    const taskStates = new Map<string, ObservationEvent>();
    for (const ev of ordered) {
      if (ev.task_id && /^(task\.(delegated|started|completed|failed|cancelled)|report\.submitted)$/.test(ev.event_type)) {
        taskStates.set(ev.task_id, ev);
      }
    }
    const latestTask = [...taskStates.values()].at(-1) || null;
    const latestReview = [...ordered].reverse().find((e) => e.event_type === 'review.completed') || null;
    const latestTool = [...ordered].reverse().find((e) => e.event_type.startsWith('tool.')) || null;
    const latestWithModel = [...ordered].reverse().find((e) => e.model) || null;
    const latestWithDuration = [...ordered].reverse().find((e) => readDurationMs(e.payload) !== null) || null;
    const latestWithFiles = [...ordered].reverse().find((e) => readChangedFiles(e.payload).length > 0) || null;
    const latestWithUsage = [...ordered].reverse().find((e) => readUsage(e.payload) !== null) || null;
    const completedCount = [...taskStates.values()].filter((e) => e.event_type === 'task.completed' || e.status === 'completed').length;
    const failedCount = [...taskStates.values()].filter((e) => ['task.failed', 'task.cancelled'].includes(e.event_type) || ['failed', 'cancelled'].includes(e.status || '')).length;

    let stageLabel = '暂无事件';
    if (latestReview && (!latestTask || latestReview.seq >= latestTask.seq)) {
      stageLabel = statuses[latestReview.status || ''] || latestReview.status || '已审查';
    } else if (latestTask) {
      if (latestTask.event_type === 'task.completed' || latestTask.event_type === 'report.submitted') {
        stageLabel = '等待审查（本地推导）';
      } else {
        stageLabel = statuses[latestTask.status || ''] || labels[latestTask.event_type] || '进行中';
      }
    } else if (latestEvent) {
      stageLabel = labels[latestEvent.event_type] || latestEvent.event_type;
    }

    const usageObj = readUsage(latestWithUsage?.payload || null);
    const totalTokens = usageObj?.total_tokens ?? usageObj?.totalTokens ?? null;
    const durationMs = readDurationMs(latestWithDuration?.payload || null);

    return {
      latestEvent,
      latestTask,
      latestReview,
      latestTool,
      latestWithModel,
      latestIteration: [...ordered].reverse().find((e) => e.iteration_id)?.iteration_id || null,
      taskTotal: taskStates.size,
      completedCount,
      failedCount,
      stageLabel,
      durationText: durationMs !== null ? `${(durationMs / 1000).toFixed(1)} 秒` : '暂无数据',
      fileCountText: latestWithFiles ? `${readChangedFiles(latestWithFiles.payload).length} 个文件` : '暂无记录',
      tokenText: totalTokens != null ? Number(totalTokens).toLocaleString() : '未回报',
    };
  }, [ordered]);

  const chosen = useMemo(() => ordered.find((e) => e.event_id === focused) || null, [ordered, focused]);

  function pickEvent(event: ObservationEvent) {
    setFocused(event.event_id);
  }

  if (!session && !graph && !search) {
    const activeTask = observationStatus?.active_task;
    const hasSources = observationStatus?.sources.some((s) => s.exists) ||
      observationStatus?.remote_sources?.some((s) => s.status === 'connected');
    return <section className="observation-welcome">
      <div className="welcome-center">
        <div className="welcome-lockup">
          <span className="welcome-emblem" aria-hidden="true"><Orbit size={28} strokeWidth={1.6}/></span>
          <h1>开启一次协作</h1>
        </div>
        <div className="observation-hub">
          <div className="hub-status">
            <p className="hub-headline">
              {activeTask
                ? `${activeTask.source_agent || 'Codex'} 正在执行任务 ${activeTask.task_id || ''}`
                : sessions.length
                  ? `已观察到 ${sessions.length} 次协作 · 最近活动于 ${formatTime(sessions[0][1])}`
                  : '等待 Antigravity 发起协作任务'}
            </p>
            <p className="hub-description">
              Antigravity 负责规划、委派与独立审查，Codex 负责执行与报告；Agent Nexus 保持只读观察，实时呈现真实通信与迭代轨迹。
            </p>
          </div>
          <div className="hub-actions">
            <button
              type="button"
              className="hub-action primary"
              disabled={!sessions.length}
              onClick={() => { if (sessions[0]?.[0]) select(sessions[0][0]); }}
            >
              <span>{activeTask ? '查看当前协作' : '查看最近协作'}</span>
              <ArrowRight size={14}/>
            </button>
            <button type="button" className="hub-action" onClick={() => navigate('live')}>
              <GitBranch size={14} strokeWidth={1.65}/>
              <span>实时工作流</span>
            </button>
            <button type="button" className="hub-action" onClick={() => navigate('projects')}>
              <Folder size={14} strokeWidth={1.65}/>
              <span>查看项目</span>
            </button>
            <button type="button" className="hub-action" onClick={() => navigate('agents')}>
              <Boxes size={14} strokeWidth={1.65}/>
              <span>连接配置</span>
            </button>
          </div>
        </div>
        <div className="observer-meta">
          <span title={workspace}>{workspace || '本地工作区'}</span>
          <span className="meta-dot">·</span>
          <span>Antigravity → Codex</span>
          <span className="meta-dot">·</span>
          <span>只读观察</span>
          <span className="meta-dot">·</span>
          <span>{hasSources ? `已接入 ${observationStatus?.event_count ?? 0} 条真实事件` : '等待事件日志'}</span>
        </div>
        {sessions.length > 0 && <div className="session-links">
          <div className="session-links-title session-host-heading"><span>最近协作会话</span>{hostSelect}</div>
          {sessions.slice(0, 5).map(([id, stamp, count, host, workspaceName]) => <button type="button" key={id} onClick={() => select(id)}>
            <span className="session-link-id">{id}</span>
            <HostBadge host={host} workspace={workspaceName}/>
            <small>{formatTime(stamp)} · {count} 条事件</small>
          </button>)}
        </div>}
      </div>
    </section>;
  }

  return <section className="observation">
    <div className="observe-toolbar">
      {hostSelect}
      <select aria-label="协作会话" value={session} onChange={(e) => select(e.target.value)}>
        <option value="">选择协作会话</option>
        {sessions.map(([id, stamp, count, host]) => (
          <option key={id} value={id}>{id}{host && host !== 'local' ? ` · SSH · ${host}` : ''} · {formatTime(stamp)} · {count} 条</option>
        ))}
      </select>
      <HostBadge host={sessionInfo?.[3]} workspace={sessionInfo?.[4]}/>
      <select aria-label="迭代筛选" value={iteration} onChange={(e) => setIteration(e.target.value)}>
        <option value="">全部迭代</option>
        {rounds.map((round) => <option key={round} value={round}>{round}</option>)}
      </select>
      <label className="observe-search">
        <Search size={14} strokeWidth={1.65}/>
        <input
          ref={searchInputRef}
          aria-label="搜索消息"
          placeholder="筛选已加载事件…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
        {filter && <button type="button" className="search-clear" title="清除筛选" onClick={() => setFilter('')}><X size={12}/></button>}
      </label>
      {graph && <div className="segmented observe-view-switch" role="group" aria-label="可视化视图">
        <button type="button" aria-pressed={visualMode === 'graph'} onClick={() => setVisualMode('graph')}>
          <GitBranch size={13}/>关系图
        </button>
        <button type="button" aria-pressed={visualMode === 'sequence'} onClick={() => setVisualMode('sequence')}>
          <ListTree size={13}/>时序图
        </button>
      </div>}
      <div className="toolbar-spacer"/>
      <span className="observe-count">{visible.length} 条可见</span>
      <IconButton title="展开或收起协作状态面板" aria-expanded={panel} onClick={() => showPanel(!panel)}>
        <PanelRight size={16} strokeWidth={1.65}/>
      </IconButton>
    </div>

    <div className="observe-split">
      <div className={graph ? 'observe-main observe-main-visual' : 'observe-main'}>
        {!session ? (
          <div className="observe-empty-state">
            <p>{sessions.length ? '请选择上方协作会话，或点击下方最近记录开始查看。' : '尚未观察到协作事件，等待 Antigravity 发起协作任务。'}</p>
            {sessions.length > 0 && <div className="empty-session-chips">
              {sessions.slice(0, 5).map(([id, , count]) => (
                <button type="button" key={id} className="secondary-button" onClick={() => select(id)}>
                  {id} ({count})
                </button>
              ))}
            </div>}
          </div>
        ) : (
          <>
            {older && events.length >= 100 && <div className="load-more-wrap">
              <button type="button" className="text-button" onClick={async () => {
                try {
                  const page = await ask({ session, before: Math.min(...events.map((e) => e.seq)) });
                  setEvents((old) => [...page, ...old]);
                  setOlder(page.length === 100);
                } catch (error) {
                  notify(error);
                }
              }}>加载更早消息</button>
            </div>}

            {graph ? (
              <div className="visual-workspace">
                <div className="visual-canvas-area">
                  {visualMode === 'graph'
                    ? <CollaborationGraph events={visible} selectedId={focused} onPick={pickEvent}/>
                    : <SequenceDiagram events={visible} selectedId={focused} onPick={pickEvent}/>}
                </div>
                {chosen && <aside className="graph-inspector" aria-label="节点事件详情">
                  <div className="inspector-header">
                    <strong>事件详情</strong>
                    <IconButton title="关闭详情" onClick={() => setFocused('')}><X size={14}/></IconButton>
                  </div>
                  <EventItem event={chosen} expandedByDefault/>
                </aside>}
              </div>
            ) : (
              <div className="event-stream">
                {visible.map((event, i) => (
                  <div key={event.seq}>
                    {(i === 0 || visible[i - 1].iteration_id !== event.iteration_id) && (
                      <div className="iteration-divider">
                        <span>{event.iteration_id ? `迭代 · ${event.iteration_id}` : '会话级事件'}</span>
                      </div>
                    )}
                    <EventItem event={event}/>
                  </div>
                ))}
                {!visible.length && <div className="observe-empty-state"><p>当前筛选条件下没有匹配的协作事件。</p></div>}
              </div>
            )}
          </>
        )}
      </div>

      {panel && <aside className="observe-panel" aria-label="协作状态">
        <h2>协作状态</h2>
        <dl>
          <dt>协作阶段</dt>
          <dd>{metrics.stageLabel}</dd>
          <dt>当前迭代</dt>
          <dd>{metrics.latestIteration || '会话级'}</dd>
          <dt>最近可见 Agent</dt>
          <dd>
            {metrics.latestEvent?.source_agent || '暂无'}
            {metrics.latestEvent?.role ? ` · ${roleLabels[metrics.latestEvent.role] || metrics.latestEvent.role}` : ''}
          </dd>
          <dt>当前 / 最近任务</dt>
          <dd>{metrics.latestTask?.task_id || '尚无委派任务'}</dd>
          <dt>模型与推理等级</dt>
          <dd>
            {metrics.latestWithModel?.model
              ? `${metrics.latestWithModel.model}${metrics.latestWithModel.reasoning_effort ? ' · ' + metrics.latestWithModel.reasoning_effort : ''}`
              : '未上报'}
          </dd>
          <dt>任务统计（已加载）</dt>
          <dd>{metrics.taskTotal} 项 · 完成 {metrics.completedCount} · 异常/取消 {metrics.failedCount}</dd>
          <dt>最近执行耗时</dt>
          <dd>{metrics.durationText}</dd>
          <dt>最近工具步骤</dt>
          <dd>{metrics.latestTool?.summary || '暂无记录'}</dd>
          <dt>修改文件</dt>
          <dd>{metrics.fileCountText}</dd>
          <dt>可获取 Token</dt>
          <dd>{metrics.tokenText}</dd>
        </dl>
      </aside>}
    </div>
  </section>;
}

function EventItem({ event, expandedByDefault = false }: { event: ObservationEvent; expandedByDefault?: boolean }) {
  const payload = asRecord(event.payload);
  const category = eventCategory(event);
  const instruction = typeof payload?.instruction === 'string'
    ? payload.instruction
    : typeof payload?.prompt_preview === 'string'
      ? payload.prompt_preview
      : typeof payload?.objective === 'string'
        ? payload.objective
        : '';
  const executionSummary = typeof payload?.execution_summary === 'string' ? payload.execution_summary : '';
  const completedSteps = Array.isArray(payload?.completed_steps)
    ? payload.completed_steps.map(String)
    : Array.isArray(payload?.steps)
      ? payload.steps.map((s) => (typeof s === 'string' ? s : String(asRecord(s)?.label || asRecord(s)?.kind || ''))).filter(Boolean)
      : [];
  const toolKind = typeof payload?.kind === 'string' ? payload.kind : '';
  const changedFiles = readChangedFiles(payload);
  const diffStat = typeof payload?.diff_stat === 'string' ? payload.diff_stat : '';
  const testResults = Array.isArray(payload?.test_results)
    ? payload.test_results.map(String)
    : typeof payload?.test_results === 'string'
      ? [payload.test_results]
      : Array.isArray(payload?.acceptance_results)
        ? payload.acceptance_results.map(String)
        : [];
  const issuesFound = Array.isArray(payload?.issues_found) ? payload.issues_found.map(String) : [];
  const evidence = typeof payload?.evidence === 'string' ? payload.evidence : '';
  const nextTask = typeof payload?.next_task_summary === 'string' ? payload.next_task_summary : '';
  const errors = Array.isArray(payload?.errors)
    ? payload.errors.map(String).filter(Boolean)
    : typeof payload?.error === 'string' && payload.error
      ? [payload.error]
      : [];
  const usage = readUsage(payload);
  const durationMs = readDurationMs(payload);
  const decision = typeof payload?.decision === 'string' ? payload.decision : '';
  const hasStructuredDetails = Boolean(
    instruction || executionSummary || completedSteps.length || toolKind || changedFiles.length ||
    diffStat || testResults.length || issuesFound.length || evidence || nextTask || errors.length ||
    usage || durationMs !== null || decision || event.task_id || event.model,
  );

  const primaryText = event.summary || executionSummary || labels[event.event_type] || event.event_type;
  const showFullExecutionSummary = Boolean(executionSummary && executionSummary !== primaryText);

  const metaChips = [
    event.task_id ? `任务 ${event.task_id}` : '',
    event.parent_task_id ? `承接 ${event.parent_task_id}` : '',
    event.model ? `模型 ${event.model}` : '',
    event.reasoning_effort ? `推理 ${event.reasoning_effort}` : '',
    durationMs !== null ? `耗时 ${(durationMs / 1000).toFixed(1)}s` : '',
  ].filter(Boolean);

  const typeLabel = labels[event.event_type] || event.event_type;
  const statusLabel = event.status ? (statuses[event.status] || event.status) : '';
  const showStatusPill = Boolean(statusLabel && statusLabel !== typeLabel);

  return <article id={'event-' + event.seq} className={'observe-event event-cat-' + category}>
    <header className="event-header">
      <span className={'agent-dot agent-dot-' + (event.source_agent || 'other').toLowerCase()}/>
      <span className="event-agent">{event.source_agent || '未知 Agent'}</span>
      {event.target_agent && <span className="event-direction"><ArrowRight size={12}/>{event.target_agent}</span>}
      {event.role && <span className="event-role">{roleLabels[event.role] || event.role}</span>}
      <span className={'event-kind-pill pill-' + category}>{typeLabel}</span>
      {showStatusPill && <span className={'event-status-pill pill-' + category}>{statusLabel}</span>}
      <HostBadge host={event.host} workspace={event.workspace_name}/>
      <span className="event-header-spacer"/>
      <span className="event-source">{sources[event.source] || event.source}</span>
      <time dateTime={event.timestamp}>{formatTime(event.timestamp)}</time>
    </header>

    <div className="event-body">
      <Markdown text={primaryText}/>
      {errors.length > 0 && <div className="event-inline-error">{errors.join('；')}</div>}
    </div>

    {(metaChips.length > 0 || hasStructuredDetails) && (
      <details className="event-details" open={expandedByDefault || undefined}>
        <summary>
          <span>查看结构化明细</span>
          {metaChips.length > 0 && <span className="details-preview">{metaChips.slice(0, 3).join(' · ')}</span>}
        </summary>
        <div className="event-details-body">
          {metaChips.length > 0 && <div className="detail-meta-row">
            {metaChips.map((chip) => <span key={chip} className="tag">{chip}</span>)}
          </div>}

          {decision && <div className="detail-block">
            <div className="detail-label">审查决策</div>
            <div>{statuses[decision] || decision}</div>
          </div>}

          {evidence && <div className="detail-block">
            <div className="detail-label">审查依据与证据</div>
            <Markdown text={evidence}/>
          </div>}

          {issuesFound.length > 0 && <div className="detail-block">
            <div className="detail-label">发现的问题</div>
            <ul>{issuesFound.map((item, idx) => <li key={idx}>{item}</li>)}</ul>
          </div>}

          {nextTask && <div className="detail-block">
            <div className="detail-label">下一轮任务</div>
            <p>{nextTask}</p>
          </div>}

          {showFullExecutionSummary && <div className="detail-block">
            <div className="detail-label">完整执行报告</div>
            <Markdown text={executionSummary}/>
          </div>}

          {instruction && <div className="detail-block">
            <div className="detail-label">原始任务指令</div>
            <pre className="plain-preview">{instruction}</pre>
          </div>}

          {(completedSteps.length > 0 || toolKind) && <div className="detail-block">
            <div className="detail-label">公开执行步骤 / 工具摘要</div>
            <div className="detail-meta-row">
              {toolKind && <span className="tag">{toolKind}</span>}
              {completedSteps.map((step, idx) => <span key={idx} className="tag">{step}</span>)}
            </div>
          </div>}

          {changedFiles.length > 0 && <div className="detail-block">
            <div className="detail-label">修改文件 ({changedFiles.length})</div>
            <ul>{changedFiles.map((file, idx) => <li key={idx}><code>{file}</code></li>)}</ul>
          </div>}

          {diffStat && <div className="detail-block">
            <div className="detail-label">Diff 摘要</div>
            <pre className="plain-preview">{diffStat}</pre>
          </div>}

          {testResults.length > 0 && <div className="detail-block">
            <div className="detail-label">测试与验收结果</div>
            <ul>{testResults.map((res, idx) => <li key={idx}>{res}</li>)}</ul>
          </div>}

          {usage && <div className="detail-block">
            <div className="detail-label">可获取 Token 用量</div>
            <div className="detail-meta-row">
              {Object.entries(usage).map(([k, v]) => (
                v != null ? <span key={k} className="tag">{k}: {String(v)}</span> : null
              ))}
            </div>
          </div>}

          <Disclosure label="原始公开事件 JSON">
            <pre className="plain-preview">{JSON.stringify(event, null, 2)}</pre>
          </Disclosure>
        </div>
      </details>
    )}
  </article>;
}

const GRAPH_PATTERN = /^(session\.(started|completed)|iteration\.started|plan\.|review\.|revision\.|approval\.|artifact\.|task\.(delegated|started|completed|failed|cancelled)|report\.)/;

function CollaborationGraph({
  events, selectedId, onPick,
}: {
  events: ObservationEvent[];
  selectedId: string;
  onPick: (e: ObservationEvent) => void;
}) {
  const important = useMemo(() => events.filter((e) => GRAPH_PATTERN.test(e.event_type)).slice(-120), [events]);

  const { nodes, edges } = useMemo(() => {
    const builtNodes: Node[] = [];
    const builtEdges: Edge[] = [];
    const latestByTask = new Map<string, string>();
    const perRound = new Map<string, number>();
    const counts = new Map<string, number>();
    const offsets = new Map<string, number>();

    for (const item of important) {
      const round = item.iteration_id || '会话级';
      counts.set(round, (counts.get(round) || 0) + 1);
    }

    let offsetY = 24;
    for (const [round, count] of counts) {
      offsets.set(round, offsetY);
      offsetY += Math.ceil(count / 4) * 112 + 54;
    }

    for (const [idx, event] of important.entries()) {
      const id = String(event.seq);
      const round = event.iteration_id || '会话级';
      const col = perRound.get(round) || 0;
      perRound.set(round, col + 1);
      const key = event.task_id || round;
      const fromTask = latestByTask.get(key);
      const fromParent = event.parent_task_id ? latestByTask.get(event.parent_task_id) : undefined;
      const prevInRound = idx > 0 && (important[idx - 1].iteration_id || '会话级') === round ? String(important[idx - 1].seq) : undefined;
      const prevOverall = idx > 0 ? String(important[idx - 1].seq) : undefined;
      const from = fromTask || fromParent || prevInRound || prevOverall;
      const isReworkEdge = Boolean(!fromTask && fromParent);
      const cat = eventCategory(event);

      builtNodes.push({
        id,
        position: { x: 24 + (col % 4) * 238, y: (offsets.get(round) || 24) + Math.floor(col / 4) * 112 },
        data: {
          label: <div className="graph-node-inner">
            <div className="graph-node-top">
              <span className={'graph-node-dot dot-' + cat}/>
              <span className="graph-node-title">{labels[event.event_type] || event.event_type}</span>
              <span className="graph-node-round">{round}</span>
            </div>
            <div className="graph-node-agents">
              {event.source_agent || '系统'}{event.target_agent ? ` → ${event.target_agent}` : ''}
              {event.status ? ` · ${statuses[event.status] || event.status}` : ''}
            </div>
            <div className="graph-node-summary">{(event.summary || '').slice(0, 44)}</div>
            <HostBadge host={event.host} workspace={event.workspace_name}/>
          </div>,
        },
        className: `observed-node node-cat-${cat}${event.status === 'running' ? ' active-node' : ''}${event.event_id === selectedId ? ' selected-node' : ''}`,
      });

      if (from && from !== id) {
        builtEdges.push({
          id: `${from}-${id}`,
          source: from,
          target: id,
          animated: event.status === 'running' || isReworkEdge,
          label: isReworkEdge ? '返工/承接' : undefined,
          style: {
            stroke: isReworkEdge ? 'var(--accent)' : 'var(--edge)',
            strokeDasharray: isReworkEdge ? '5 4' : undefined,
          },
        });
      }
      latestByTask.set(key, id);
    }
    return { nodes: builtNodes, edges: builtEdges };
  }, [important, selectedId]);

  if (!important.length) {
    return <div className="observe-empty-state">
      <p>当前会话暂无可绘制的协作里程碑节点（等待规划、任务下发、执行或审查事件）。</p>
    </div>;
  }

  return <div className="observe-graph">
    <ReactFlow
      key={`${important.length}-${important[0]?.seq}-${important.at(-1)?.seq}`}
      nodes={nodes}
      edges={edges}
      nodesDraggable={false}
      nodesConnectable={false}
      fitView
      fitViewOptions={{ padding: 0.18, maxZoom: 1 }}
      onNodeClick={(_, node) => {
        const found = important.find((item) => String(item.seq) === node.id);
        if (found) onPick(found);
      }}
    >
      <Background gap={18} color="var(--dots)" size={1}/>
      <Controls showInteractive={false}/>
    </ReactFlow>
  </div>;
}

function SequenceDiagram({
  events, selectedId, onPick,
}: {
  events: ObservationEvent[];
  selectedId: string;
  onPick: (e: ObservationEvent) => void;
}) {
  const timeline = useMemo(() => events.filter((e) => e.event_type !== 'usage.updated').slice(-120), [events]);

  const agents = useMemo(() => {
    const orderedAgents: string[] = ['Antigravity', 'Codex'];
    for (const ev of timeline) {
      for (const name of [ev.source_agent, ev.target_agent]) {
        if (name && !orderedAgents.includes(name)) orderedAgents.push(name);
      }
    }
    return orderedAgents;
  }, [timeline]);

  if (!timeline.length) {
    return <div className="observe-empty-state"><p>当前会话尚无通信时序事件。</p></div>;
  }

  return <div className="sequence-shell" role="region" aria-label="Agent 通信时序图">
    <div className="sequence-header" style={{ gridTemplateColumns: `repeat(${agents.length}, minmax(160px, 1fr))` }}>
      {agents.map((agent) => (
        <div key={agent} className="sequence-lane-head">
          <span className={'agent-dot agent-dot-' + agent.toLowerCase()}/>
          <span>{agent}</span>
        </div>
      ))}
    </div>
    <div className="sequence-body">
      <div className="sequence-lifelines" style={{ gridTemplateColumns: `repeat(${agents.length}, minmax(160px, 1fr))` }} aria-hidden="true">
        {agents.map((agent) => <div key={agent} className="sequence-lifeline"><span/></div>)}
      </div>
      <div className="sequence-rows">
        {timeline.map((event, idx) => {
          const fromIdx = Math.max(0, agents.indexOf(event.source_agent || agents[0]));
          const toIdx = event.target_agent ? agents.indexOf(event.target_agent) : fromIdx;
          const sameLane = toIdx < 0 || toIdx === fromIdx;
          const leftIdx = Math.min(fromIdx, sameLane ? fromIdx : toIdx);
          const rightIdx = Math.max(fromIdx, sameLane ? fromIdx : toIdx);
          const reverse = !sameLane && toIdx < fromIdx;
          const count = agents.length;
          const leftPct = ((leftIdx + 0.5) / count) * 100;
          const widthPct = sameLane ? 0 : ((rightIdx - leftIdx) / count) * 100;
          const cat = eventCategory(event);
          const showRound = idx === 0 || timeline[idx - 1].iteration_id !== event.iteration_id;

          return <div key={event.seq}>
            {showRound && <div className="sequence-round-band">
              <span>{event.iteration_id ? `迭代 · ${event.iteration_id}` : '会话级'}</span>
            </div>}
            <button
              type="button"
              className={`sequence-row seq-cat-${cat}${event.event_id === selectedId ? ' selected' : ''}`}
              onClick={() => onPick(event)}
            >
              <div className="sequence-meta">
                <span className={'event-kind-pill pill-' + cat}>{labels[event.event_type] || event.event_type}</span>
                {event.status && (statuses[event.status] || event.status) !== (labels[event.event_type] || event.event_type) && (
                  <span className={'event-status-pill pill-' + cat}>{statuses[event.status] || event.status}</span>
                )}
                <HostBadge host={event.host} workspace={event.workspace_name}/>
                <span className="sequence-summary">{event.summary}</span>
                <time>{formatTime(event.timestamp)}</time>
              </div>
              <div className="sequence-track">
                {sameLane ? (
                  <span className="sequence-self-node" style={{ left: `${leftPct}%` }}/>
                ) : (
                  <div className={'sequence-arrow' + (reverse ? ' reverse' : '')} style={{ left: `${leftPct}%`, width: `${widthPct}%` }}>
                    <span className="sequence-arrow-start"/>
                    <span className="sequence-arrow-line"/>
                    <span className="sequence-arrow-head">
                      {reverse ? <ArrowLeft size={12}/> : <ArrowRight size={12}/>}
                    </span>
                  </div>
                )}
              </div>
            </button>
          </div>;
        })}
      </div>
    </div>
  </div>;
}
