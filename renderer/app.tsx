import { lazy, Suspense, useEffect, useRef, useState, type CSSProperties } from 'react';
import {
  Activity, ArrowLeft, ArrowRight, Boxes, ChartNoAxesColumnIncreasing, ChevronDown,
  ChevronRight, ChevronsUpDown, CircleHelp, Copy, FileText, Folder, FolderOpen, GitBranch,
  History, Library, Menu, MessageCircle, Minus, Moon, PanelLeft, Plus, RefreshCw, Search,
  Settings, Square, Sun, X,
} from 'lucide-react';
import { Collaboration } from './collaboration';
import { AgentsPage } from './agents';
import { Chat, chooseWorkspace, runTitle } from './chat';
import { SettingsPage } from './settings';
import { loadAgents, notify, refreshObservation, updatePreferences, useApp, useConfiguration } from './state';
import { Brand, Disclosure, HostBadge, IconButton, Markdown, PageHeading, SideSheet, StateBadge, sshStatusLabel } from './ui';
import type { ObservationStatus, Page, Run, StateResponse, Theme, Workflow } from './types';

const Workflows = lazy(async () => ({ default: (await import('./workflow')).Workflows }));

const primary = [
  { page: 'observe', title: '协作工作台', icon: MessageCircle },
  { page: 'search', title: '搜索', icon: Search },
  { page: 'projects', title: '项目', icon: Folder },
  { page: 'live', title: '实时工作流', icon: GitBranch },
  { page: 'artifacts', title: '工作产物', icon: FileText },
  { page: 'agents', title: 'Agent 与插件', icon: Boxes },
] as const;

const utilities = [
  { page: 'chat', title: '高级 · 独立任务', icon: MessageCircle },
  { page: 'workflow', title: '高级 · 工作流编辑器', icon: GitBranch },
  { page: 'skills', title: 'Skills & MCP', icon: Library },
  { page: 'history', title: '独立任务运行记录', icon: History },
  { page: 'usage', title: '额度与用量', icon: ChartNoAxesColumnIncreasing },
  { page: 'settings', title: '设置', icon: Settings },
] as const;

const time = (stamp: number) => new Date(stamp * 1000).toLocaleString('zh-CN', {
  month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit',
});

const isoTime = (value: string | null | undefined) => {
  if (!value) return '暂无记录';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return '暂无记录';
  return parsed.toLocaleString('zh-CN', {
    month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });
};

function openChat(run: Run) {
  useApp.setState({ page: 'chat', conversation: run.conversation });
}

function toggleSidebar() {
  const prefs = useApp.getState().preferences;
  void updatePreferences({ ...prefs, sidebar: !prefs.sidebar });
}

export function App() {
  const {
    preferences, page, online, backendError, mock, notice, conversation, navigate, setSettingsTab,
    observationStatus, activeSessionId, selectSession,
  } = useApp();
  const [menu, setMenu] = useState(false);
  const [statusOpen, setStatusOpen] = useState(false);
  const [trail, setTrail] = useState<Page[]>(['observe']);
  const [at, setAt] = useState(0);
  const [width, setWidth] = useState(() => Math.min(380, Math.max(220, Number(localStorage.getItem('nexus.sidebar.width')) || 280)));
  const titlebarRef = useRef<HTMLElement>(null);
  const trailRef = useRef({ trail, at });
  trailRef.current = { trail, at };

  useEffect(() => {
    if (preferences.sidebarWidth && preferences.sidebarWidth !== width) {
      setWidth(Math.min(380, Math.max(220, preferences.sidebarWidth)));
    }
  }, [preferences.sidebarWidth]);

  useEffect(() => {
    if (trail[at] !== page) {
      setTrail([...trail.slice(0, at + 1), page]);
      setAt(at + 1);
    }
  }, [page]);

  useEffect(() => {
    if (['agents', 'chat', 'workflow'].includes(page)) void loadAgents();
  }, [page]);

  function walk(delta: number) {
    const { trail: curTrail, at: curAt } = trailRef.current;
    const index = curAt + delta;
    if (index >= 0 && index < curTrail.length) {
      setAt(index);
      navigate(curTrail[index]);
    }
  }

  const [resolvedTheme, setResolvedTheme] = useState<Theme>('light');

  useEffect(() => {
    if (!window.nexus) {
      notify('请通过 Electron 启动 Agent Nexus。');
      return;
    }
    const releaseEvents = window.nexus.onRun(useApp.getState().updateRun);
    const releaseKeys = window.nexus.onAction((action) => {
      if (action === 'new') {
        selectSession('');
        navigate('observe');
      } else if (action === 'sidebar') {
        toggleSidebar();
      } else if (action === 'settings') {
        navigate('settings');
      } else if (action === 'back') {
        walk(-1);
      } else if (action === 'forward') {
        walk(1);
      }
    });
    const releaseNav = window.nexus.onNavigate((target) => {
      if (target.sessionId !== undefined) selectSession(target.sessionId);
      if (target.conversation) useApp.setState({ conversation: target.conversation });
      if (target.tab) setSettingsTab(target.tab);
      if (target.page) navigate(target.page);
    });
    const releaseBackend = window.nexus.onBackendStatus((status) => {
      useApp.setState({ online: status.online, backendError: status.error || '' });
    });

    window.nexus.preferences().then((prefs) => {
      useApp.setState({ preferences: prefs });
      if (prefs.sidebarWidth) setWidth(prefs.sidebarWidth);
      if (prefs.defaultHome && ['observe', 'live', 'projects'].includes(prefs.defaultHome) && useApp.getState().page === 'observe') {
        navigate(prefs.defaultHome);
      }
    }).catch(notify);
    window.nexus.api<StateResponse>('state').then((data) => {
      useApp.setState({ mock: data.mock, workspace: data.workspace, output: data.output, online: true, backendError: '' });
      data.runs.forEach(useApp.getState().updateRun);
      if (data.mock) useConfiguration.getState().patch({ agent: 'mock', model: null });
    }).catch((err) => {
      useApp.setState({ online: false, backendError: err instanceof Error ? err.message : String(err) });
      notify(err);
    });
    window.nexus.api<{ workflow: Workflow | null }>('workflow').then(({ workflow }) => {
      if (workflow) useApp.setState({ workflow });
    }).catch(notify);

    void refreshObservation();
    const timer = window.setInterval(() => { void refreshObservation(); }, 2500);
    return () => {
      window.clearInterval(timer);
      releaseEvents();
      releaseKeys();
      releaseNav();
      releaseBackend();
    };
  }, []);

  useEffect(() => {
    const query = matchMedia('(prefers-color-scheme: dark)');
    function apply() {
      const current = preferences.theme === 'system' ? (query.matches ? 'dark' : 'light') : preferences.theme;
      document.documentElement.dataset.theme = current;
      setResolvedTheme(current);
    }
    apply();
    query.addEventListener('change', apply);
    return () => query.removeEventListener('change', apply);
  }, [preferences.theme]);

  useEffect(() => {
    document.documentElement.dataset.fontSize = preferences.fontSize || 'default';
    document.documentElement.dataset.density = preferences.density || 'comfortable';
  }, [preferences.fontSize, preferences.density]);

  useEffect(() => {
    if (!notice) return;
    const timer = window.setTimeout(() => useApp.setState({ notice: '' }), 5500);
    return () => clearTimeout(timer);
  }, [notice]);

  useEffect(() => {
    if (!menu && !statusOpen) return;
    const onPointerDown = (event: MouseEvent) => {
      if (titlebarRef.current && !titlebarRef.current.contains(event.target as Node)) {
        setMenu(false);
        setStatusOpen(false);
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        setMenu(false);
        setStatusOpen(false);
      }
    };
    window.addEventListener('mousedown', onPointerDown);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('mousedown', onPointerDown);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [menu, statusOpen]);

  const pageTitle = [...primary, ...utilities].find((item) => item.page === page)?.title || '协作工作台';
  const statusPill = summarizeStatus(online, mock, observationStatus);

  return <div className={'app-shell ' + (preferences.sidebar ? '' : 'sidebar-collapsed')} style={{ '--sidebar-width': width + 'px' } as CSSProperties}>
    <header ref={titlebarRef} className="titlebar" onDoubleClick={(e) => {
      if (!(e.target as HTMLElement).closest('button, .floating-menu, .status-popover')) {
        void window.nexus?.window('maximize');
      }
    }}>
      <div className="window-brand" style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}>
        <IconButton title="应用菜单" aria-expanded={menu} onClick={() => { setMenu(!menu); setStatusOpen(false); }}>
          <Menu size={15} strokeWidth={1.65}/>
        </IconButton>
        <IconButton title="切换侧边栏 (Ctrl+B)" onClick={toggleSidebar}>
          <PanelLeft size={15} strokeWidth={1.65}/>
        </IconButton>
        <IconButton title="后退" disabled={at === 0} onClick={() => walk(-1)}>
          <ArrowLeft size={14} strokeWidth={1.65}/>
        </IconButton>
        <IconButton title="前进" disabled={at >= trail.length - 1} onClick={() => walk(1)}>
          <ArrowRight size={14} strokeWidth={1.65}/>
        </IconButton>
        <span className="titlebar-divider" aria-hidden="true"/>
        <button type="button" className="titlebar-context" onClick={() => { selectSession(''); navigate('observe'); }} title="返回协作首页">
          <Brand small/>
          <span className="titlebar-page">{pageTitle}</span>
        </button>
        {['observe', 'live'].includes(page) && activeSessionId && (
          <span className="titlebar-session" title={activeSessionId}>· {activeSessionId}</span>
        )}
        {menu && <div className="floating-menu titlebar-menu" role="menu">
          {utilities.map((item) => <button key={item.page} role="menuitem" onClick={() => { setMenu(false); navigate(item.page); }}>
            <item.icon size={15} strokeWidth={1.6}/>{item.title}
          </button>)}
        </div>}
      </div>
      <div className="window-gap"/>
      <div className="titlebar-right" style={{ WebkitAppRegion: 'no-drag' } as CSSProperties}>
        <div className="status-anchor">
          <button
            type="button"
            className={'local-state ' + statusPill.tone}
            aria-expanded={statusOpen}
            title="查看实时连接与观察状态"
            onClick={() => { setStatusOpen(!statusOpen); setMenu(false); void refreshObservation(); }}
          >
            <span className="state-dot"/>
            <span>{statusPill.label}</span>
          </button>
          {statusOpen && <StatusPopover
            online={online}
            mock={mock}
            status={observationStatus}
            onOpenAgents={() => { setStatusOpen(false); navigate('agents'); }}
            onClose={() => setStatusOpen(false)}
          />}
        </div>
        <IconButton title={resolvedTheme === 'dark' ? '切换为浅色主题' : '切换为深色主题'} onClick={() => {
          void updatePreferences({ ...preferences, theme: resolvedTheme === 'dark' ? 'light' : 'dark' });
        }}>{resolvedTheme === 'dark' ? <Sun size={15} strokeWidth={1.65}/> : <Moon size={15} strokeWidth={1.65}/>}</IconButton>
        <div className="window-controls">
          <IconButton title="最小化窗口" onClick={() => window.nexus.window('minimize')}><Minus size={14} strokeWidth={1.65}/></IconButton>
          <IconButton title="最大化或还原窗口" onClick={() => window.nexus.window('maximize')}><Square size={11} strokeWidth={1.65}/></IconButton>
          <IconButton title="关闭窗口" onClick={() => window.nexus.window('close')}><X size={15} strokeWidth={1.65}/></IconButton>
        </div>
      </div>
    </header>
    <div className="frame">
      {preferences.sidebar && <Sidebar resize={(next) => {
        setWidth(next);
        localStorage.setItem('nexus.sidebar.width', String(next));
      }} commitResize={(next) => { void updatePreferences({ sidebarWidth: next }); }}/>}
      <main className="content">
        {backendError && !online && <div className="backend-banner" role="alert">
          <span>{backendError}</span>
          <button type="button" className="secondary-button" onClick={async () => {
            const res = await window.nexus.restartBackend();
            useApp.setState({ online: res.online, backendError: res.error || '' });
            if (res.online) void refreshObservation();
          }}>重启本地后端</button>
        </div>}
        {['observe', 'live', 'search'].includes(page) && <Collaboration key={page} graph={page === 'live'} search={page === 'search'}/>}
        {page === 'chat' && <Chat key={conversation}/>}
        {page === 'workflow' && <Suspense fallback={<p className="load-page">正在打开画布…</p>}><Workflows/></Suspense>}
        {page === 'agents' && <AgentsPage/>}
        {page === 'projects' && <ProjectsPage/>}
        {page === 'skills' && <SkillsPage/>}
        {page === 'artifacts' && <ArtifactsPage/>}
        {page === 'history' && <HistoryPage/>}
        {page === 'usage' && <UsagePage/>}
        {page === 'settings' && <SettingsPage/>}
      </main>
    </div>
    {notice && <div className="toast" role="status"><CircleHelp size={16}/><span>{notice}</span>
      <IconButton title="关闭提示" onClick={() => useApp.setState({ notice: '' })}><X size={15}/></IconButton></div>}
  </div>;
}

function summarizeStatus(online: boolean, mock: boolean, status: ObservationStatus | null) {
  if (!online) return { label: '正在连接后端', tone: 'connecting' };
  if (mock) return { label: 'Mock 测试', tone: 'mock' };
  if (status?.active_task) return { label: `${status.active_task.source_agent || 'Codex'} 执行中`, tone: 'active' };
  const hasSource = status?.sources.some((item) => item.exists);
  if (status && hasSource) return { label: '观察监听中', tone: 'ready' };
  return { label: '等待协作事件', tone: 'idle' };
}

function StatusPopover({
  online, mock, status, onOpenAgents, onClose,
}: {
  online: boolean;
  mock: boolean;
  status: ObservationStatus | null;
  onOpenAgents: () => void;
  onClose: () => void;
}) {
  const existingSources = status?.sources.filter((item) => item.exists) || [];
  const codexLabel = status?.codex_runtime === 'available'
    ? '官方运行时可用'
    : status?.codex_runtime === 'unavailable'
      ? '不可用或未就绪'
      : status?.codex_runtime === 'mock'
        ? 'Mock 测试模式'
        : '尚未检测（按需）';

  return <div className="status-popover" role="dialog" aria-label="实时连接与观察状态">
    <div className="status-popover-head">
      <strong>实时状态分层</strong>
      <IconButton title="关闭状态面板" onClick={onClose}><X size={14}/></IconButton>
    </div>
    <dl className="status-rows">
      <div>
        <dt>桌面应用</dt>
        <dd className="tone-ok">运行中</dd>
      </div>
      <div>
        <dt>本地后端服务</dt>
        <dd className={online ? 'tone-ok' : 'tone-warn'}>{online ? (mock ? '正常（Mock 隔离）' : '正常') : '连接中'}</dd>
      </div>
      <div>
        <dt>MCP 事件采集</dt>
        <dd className={`status-source-list ${existingSources.length ? 'tone-ok' : 'tone-muted'}`}>
          {existingSources.length
            ? `已接入 ${existingSources.length} 个日志源 · ${status?.session_count ?? 0} 会话 / ${status?.event_count ?? 0} 事件`
            : '等待事件日志写入'}
          {status?.remote_sources?.filter((source) => source.enabled).map((source) => (
            <span className={source.status === 'offline' ? 'tone-warn' : 'tone-muted'}
              key={`${source.host}:${source.remote_path}`} title={source.error || source.remote_path}>
              SSH · {source.host}{source.label ? ` · ${source.label}` : ''} · {sshStatusLabel[source.status]}
            </span>
          ))}
        </dd>
      </div>
      <div>
        <dt>Codex 官方运行时</dt>
        <dd className={status?.codex_runtime === 'available' ? 'tone-ok' : 'tone-muted'}>
          <span>{codexLabel}</span>
          {status?.codex_runtime === 'unknown' && (
            <button type="button" className="text-button inline-action" onClick={onOpenAgents}>检测</button>
          )}
        </dd>
      </div>
      <div>
        <dt>Antigravity 协作活动</dt>
        <dd className={status?.antigravity_last_at ? '' : 'tone-muted'}>
          {status?.antigravity_last_at ? `最近活动 · ${isoTime(status.antigravity_last_at)}` : '等待事件（无法直接探测）'}
        </dd>
      </div>
      <div>
        <dt>当前执行状态</dt>
        <dd className={status?.active_task ? 'tone-active' : 'tone-muted'}>
          {status?.active_task
            ? `${status.active_task.source_agent} 正在执行 ${status.active_task.task_id || '任务'}${status.active_task.model ? ' · ' + status.active_task.model : ''}`
            : '当前空闲'}
        </dd>
      </div>
    </dl>
  </div>;
}

function Sidebar({ resize, commitResize }: { resize: (value: number) => void; commitResize: (value: number) => void }) {
  const { page, navigate, workspace, observedSessions, activeSessionId, selectSession } = useApp();
  const [menu, setMenu] = useState(false);
  const [recent, setRecent] = useState(true);
  const footerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!menu) return;
    const onDown = (event: MouseEvent) => {
      if (footerRef.current && !footerRef.current.contains(event.target as Node)) setMenu(false);
    };
    window.addEventListener('mousedown', onDown);
    return () => window.removeEventListener('mousedown', onDown);
  }, [menu]);

  const workspaceName = workspace.split(/[\\/]/).filter(Boolean).at(-1) || '工作区';

  return <aside className="sidebar" aria-label="主导航">
    <div
      className="sidebar-resize"
      role="separator"
      aria-label="调整侧栏宽度"
      aria-orientation="vertical"
      onPointerDown={(event) => event.currentTarget.setPointerCapture(event.pointerId)}
      onPointerMove={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          resize(Math.min(380, Math.max(220, event.clientX)));
        }
      }}
      onPointerUp={(event) => {
        if (event.currentTarget.hasPointerCapture(event.pointerId)) {
          commitResize(Math.min(380, Math.max(220, event.clientX)));
        }
      }}
    />
    <div className="sidebar-tools">
      <button
        type="button"
        className="new-task"
        onClick={() => {
          selectSession('');
          navigate('observe');
        }}
      >
        <Plus size={16} strokeWidth={1.65}/>
        <span>协作首页</span>
      </button>
    </div>
    <nav className="main-nav">
      {primary.map(({ page: key, title, icon: Icon }) => <button
        type="button"
        key={key}
        className={page === key ? 'nav-item current' : 'nav-item'}
        aria-current={page === key ? 'page' : undefined}
        onClick={() => navigate(key)}
      >
        <Icon size={16} strokeWidth={1.6}/>
        <span>{title}</span>
      </button>)}
    </nav>
    <div className="recent">
      <button type="button" className="recent-heading" aria-expanded={recent} onClick={() => setRecent(!recent)}>
        <span>最近协作</span>
        {recent ? <ChevronDown size={13}/> : <ChevronRight size={13}/>}
      </button>
      {recent && (observedSessions.length ? <div className="recent-items">
        {observedSessions.slice(0, 10).map(([id, stamp, count, host]) => {
          const isCurrent = activeSessionId === id && ['observe', 'live', 'search'].includes(page);
          return <button
            type="button"
            key={id}
            className={isCurrent ? 'recent-item current' : 'recent-item'}
            title={`${id} (${isoTime(stamp)} · ${count} 条事件)`}
            onClick={() => {
              selectSession(id);
              if (!['observe', 'live'].includes(page)) navigate('observe');
            }}
          >
            <span className="recent-item-title">{id}</span>
            <HostBadge host={host} compact/>
            <small className="recent-item-count">{count}</small>
          </button>;
        })}
      </div> : <p className="recent-empty">等待协作记录</p>)}
    </div>
    <div className="sidebar-footer" ref={footerRef}>
      {menu && <div className="floating-menu footer-menu" role="menu">
        {utilities.map(({ page: key, title, icon: Icon }) => <button
          type="button"
          key={key}
          role="menuitem"
          onClick={() => { navigate(key); setMenu(false); }}
        >
          <Icon size={15} strokeWidth={1.6}/>{title}
        </button>)}
      </div>}
      <button type="button" className="workspace-menu" title="高级功能、设置与记录" aria-expanded={menu} onClick={() => setMenu(!menu)}>
        <span className="workspace-icon"><FolderOpen size={15} strokeWidth={1.6}/></span>
        <span className="workspace-menu-text"><strong>本地工作区</strong><small>{workspaceName}</small></span>
        <ChevronsUpDown size={13}/>
      </button>
    </div>
  </aside>;
}

function ProjectsPage() {
  const { workspace, runs } = useApp();
  const projects = [...new Set([workspace, ...runs.map((run) => run.workspace)])].filter(Boolean);
  return <section className="ordinary-page">
    <PageHeading title="项目" subtitle="管理当前工作目录与该目录下的会话。">
      <button type="button" className="secondary-button" onClick={chooseWorkspace}><FolderOpen size={15}/>选择目录</button>
    </PageHeading>
    <div className="surface-list">
      {projects.map((folder) => <div className="project-entry" key={folder}>
        <Disclosure label={<><Folder size={16}/><strong>{folder.split(/[\\/]/).at(-1)}</strong><span className="row-main muted">{folder}</span>{workspace === folder && <span className="tag">当前目录</span>}</>}>
          {runs.filter((r) => r.workspace === folder).length ? runs.filter((r) => r.workspace === folder).slice(0, 12).map((run) =>
            <button type="button" key={run.id} className="text-button project-run" onClick={() => openChat(run)}>{runTitle(run)} <span>{time(run.started)}</span></button>) :
            <div className="muted">此目录暂时没有独立运行记录。</div>}
        </Disclosure>
      </div>)}
    </div>
  </section>;
}

type SkillEntry = { name: string; description: string; path: string };
function SkillsPage() {
  const [skills, setSkills] = useState<SkillEntry[]>();
  useEffect(() => { window.nexus.api<SkillEntry[]>('skills').then(setSkills).catch(notify); }, []);
  return <section className="ordinary-page">
    <PageHeading title="Skills & MCP" subtitle="浏览本机 Skill 元数据和 Agent 的工具接入。"/>
    <div className="flat-section"><h2>Skills</h2><code>D:\Codex_skills</code></div>
    {!skills?.length && <p className="empty-panel">{skills ? '未发现可读取的 Skill。' : '正在读取元数据…'}</p>}
    <div className="surface-list">{skills?.map((skill) => <div className="surface-row" key={skill.path}>
      <span className="row-icon"><Library size={16}/></span><span className="row-main">
        <strong>{skill.name}</strong><small title={skill.path}>{skill.description || skill.path}</small>
      </span>
    </div>)}</div>
    <div className="flat-section"><h2>MCP</h2></div>
    <p className="empty-panel">由各 Agent 管理自己的 MCP 连接。Agent Nexus 通过本地只读事件日志观察 Antigravity 与 Codex 协作。</p>
  </section>;
}

function ArtifactsPage() {
  const output = useApp((s) => s.output);
  const [files, setFiles] = useState<{ name: string; size: number }[]>();
  const [preview, setPreview] = useState<{ name: string; text: string; markdown: boolean } | null>(null);
  const load = () => window.nexus.api<{ name: string; size: number }[]>('artifacts').then(setFiles).catch(notify);
  useEffect(() => { void load(); }, []);
  return <section className="ordinary-page">
    <PageHeading title="工作产物" subtitle={output}>
      <button type="button" className="secondary-button" onClick={load}><RefreshCw size={15}/>刷新</button>
    </PageHeading>
    {!files?.length && <p className="empty-panel">{files ? '输出目录中还没有文件。' : '正在读取输出目录…'}</p>}
    <div className="surface-list">{files?.map(({ name, size }) => <button type="button" className="surface-row interactive" key={name}
      onClick={() => window.nexus.api<{ text: string; markdown: boolean }>('preview', name).then((file) => setPreview({ ...file, name })).catch(notify)}>
      <span className="row-icon"><FileText size={16}/></span><span className="row-main"><strong>{name}</strong><small>{size.toLocaleString()} B</small></span>
      <ChevronRight size={15}/>
    </button>)}</div>
    {preview && <SideSheet label="产物预览" close={() => setPreview(null)} wide>
      <div className="sheet-heading"><h2>{preview.name}</h2><IconButton title="复制文件内容" onClick={() => window.nexus.copy(preview.text)}><Copy size={15}/></IconButton>
        <IconButton title="关闭预览" onClick={() => setPreview(null)}><X size={16}/></IconButton></div>
      {preview.markdown ? <Markdown text={preview.text}/> : <pre className="plain-preview">{preview.text}</pre>}
    </SideSheet>}
  </section>;
}

function HistoryPage() {
  const runs = useApp((s) => s.runs);
  return <section className="ordinary-page">
    <PageHeading title="独立任务运行记录" subtitle="打开以往高级独立任务，查看执行结果与审批记录。"/>
    {!runs.length && <p className="empty-panel">暂无独立任务运行记录。</p>}
    <div className="surface-list">{runs.map((run) => <button type="button" className="surface-row interactive" key={run.id} onClick={() => openChat(run)}>
      <span className="row-icon"><Activity size={15}/></span><span className="row-main">
        <strong>{runTitle(run)}</strong><small>{time(run.started)} · {({ direct: '单 Agent', auto: '自动编排', workflow: '自定义工作流' })[run.mode]}{run.mock ? ' · Mock' : ''}</small>
      </span><StateBadge status={run.status}/><ChevronRight size={15}/>
    </button>)}</div>
  </section>;
}

type Limits = {
  primary?: { used_percent?: number; window_minutes?: number; resets_at?: number };
  secondary?: { used_percent?: number; window_minutes?: number; resets_at?: number };
};

function UsagePage() {
  const [limits, setLimits] = useState<Limits | null>();
  const read = () => window.nexus.api<{ usage: Limits | null }>('usage').then((data) => setLimits(data.usage)).catch(notify);
  useEffect(() => { void read(); }, []);
  return <section className="ordinary-page">
    <PageHeading title="额度与用量" subtitle="Codex 官方会话返回的额度。">
      <button type="button" className="secondary-button" onClick={read}><RefreshCw size={15}/>读取额度</button>
    </PageHeading>
    {limits === undefined && <p className="empty-panel">正在读取官方额度…</p>}
    {limits !== undefined && limits?.primary?.used_percent == null && limits?.secondary?.used_percent == null && <p className="empty-panel">当前连接未提供可显示的额度。</p>}
    <div className="surface-list">{([limits?.primary, limits?.secondary]).map((limit, i) => limit && limit.used_percent != null &&
      <div className="surface-row" key={i}><span className="row-main"><strong>{limit.window_minutes ? (limit.window_minutes / 60) + ' 小时窗口' : '额度窗口'}</strong>
        <small>{limit.resets_at ? '重置时间 · ' + time(limit.resets_at) : '重置时间未提供'}</small></span><strong>已用 {limit.used_percent}%</strong></div>
    )}</div>
  </section>;
}
