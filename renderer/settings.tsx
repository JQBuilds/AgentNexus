import { useEffect, useState } from 'react';
import {
  AppWindow, Bell, Boxes, CheckCircle2, Database, Download, ExternalLink, FolderOpen, HardDrive,
  Info, Moon, Palette, RefreshCw, RotateCcw, ShieldCheck, Sliders, Sun, Trash2, Upload, AlertTriangle,
} from 'lucide-react';
import { ConfigForm } from './chat';
import { loadAgents, notify, refreshObservation, updatePreferences, useApp, useConfiguration } from './state';
import { Brand, Disclosure, PageHeading, connectionLabel, sshStatusLabel } from './ui';
import type {
  AppInfo, ConfigImportPreview, McpDiagnostics, PathKey, PathsConfig,
  RemoteSourceStatus, SettingsTab, SshSourceConfig, SystemSummary, UpdateCheckResult, UpdateProgress, UpdateTransaction, VerifiedInstaller,
} from './types';

const NAV_ITEMS: { id: SettingsTab; label: string; icon: typeof Sliders }[] = [
  { id: 'general', label: '通用', icon: Sliders },
  { id: 'appearance', label: '外观', icon: Palette },
  { id: 'storage', label: '存储', icon: HardDrive },
  { id: 'agents-mcp', label: 'Agent 与 MCP', icon: Boxes },
  { id: 'notifications', label: '通知', icon: Bell },
  { id: 'data-backup', label: '数据与备份', icon: Database },
  { id: 'about', label: '关于与更新', icon: Info },
];

const THEMES = [
  { value: 'light', label: '浅色', icon: Sun },
  { value: 'dark', label: '深色', icon: Moon },
  { value: 'system', label: '跟随系统', icon: AppWindow },
] as const;

const PATH_LABELS: { key: PathKey; label: string; desc: string; sensitive?: boolean }[] = [
  { key: 'workspace', label: '工作区路径', desc: '项目开发与科研任务的默认工作目录' },
  { key: 'output', label: '工作产物路径', desc: '报告、文档与导出的交付文件存放位置' },
  { key: 'data', label: '应用数据路径', desc: 'SQLite 数据库、界面配置与本机加密授权', sensitive: true },
  { key: 'logs', label: '日志与事件路径', desc: '协作事件 JSONL 与 MCP 遥测日志目录' },
  { key: 'backups', label: '备份路径', desc: '数据库与配置的手动/导入前备份目录' },
  { key: 'temp', label: '临时文件路径', desc: '隔离测试产物与运行缓存目录' },
  { key: 'skills', label: 'Skills 路径', desc: '既有 Codex Skills 只读发现目录（默认保留 D:\\Codex_skills）' },
  { key: 'releases', label: '本地发布目录', desc: '历史安装包与本地升级检查目录' },
];

const NOTIF_ITEMS = [
  { key: 'codexCompleted', label: 'Codex 执行任务完成', desc: 'Codex 提交完成报告时提醒' },
  { key: 'codexFailed', label: 'Codex 执行失败', desc: '任务异常中断或失败时立即提示' },
  { key: 'reviewSubmitted', label: 'Antigravity 提交审查结果', desc: '验收通过、要求返工或阻塞时提示' },
  { key: 'approvalRequired', label: '需要人工审批', desc: '涉及写入或费用确认等待人工操作时提醒' },
  { key: 'sessionCompleted', label: '协作结束', desc: '整轮多 Agent 协作会话结束时提醒' },
  { key: 'updateAvailable', label: '发现新版本', desc: '在本地发布目录检测到更高版本安装包时提醒' },
] as const;

function formatBytes(bytes: number | undefined | null) {
  if (!bytes || bytes <= 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

function isoTime(value: string | null | undefined) {
  if (!value) return '暂无记录';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return value;
  return d.toLocaleString('zh-CN', { year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
}

const DEFAULT_SSH_PATH = '~/.agentnexus/logs/collaboration.jsonl';
const newSshSource: SshSourceConfig = { host: '', remote_path: DEFAULT_SSH_PATH, enabled: true };
type SshTestResult = Pick<RemoteSourceStatus, 'host' | 'remote_path' | 'exists' | 'size' | 'updated_at' | 'error'> & {
  ok: boolean;
  reachable: boolean;
};

function SshSourcesSettings({ statuses, mock }: { statuses: RemoteSourceStatus[]; mock: boolean }) {
  const [hosts, setHosts] = useState<string[]>([]);
  const [sources, setSources] = useState<SshSourceConfig[]>();
  const [draft, setDraft] = useState(newSshSource);
  const [editing, setEditing] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const [feedback, setFeedback] = useState('');
  const [error, setError] = useState(false);

  function reportError(reason: unknown) {
    setError(true);
    setFeedback(reason instanceof Error ? reason.message : String(reason));
  }

  useEffect(() => {
    void window.nexus.api<{ hosts: string[] }>('sshHosts').then((result) => setHosts(result.hosts)).catch(reportError);
    void window.nexus.api<{ sources: SshSourceConfig[] }>('sshSources').then((result) => setSources(result.sources)).catch(reportError);
  }, []);

  function changeDraft(next: SshSourceConfig, index = editing) {
    setDraft(next);
    setEditing(index);
    setFeedback('');
  }

  async function save(next: SshSourceConfig[], resetEditor = false) {
    setBusy(true);
    setFeedback('');
    try {
      const result = await window.nexus.api<{ sources: SshSourceConfig[] }>('saveSshSources', { sources: next });
      setSources(result.sources);
      if (resetEditor) changeDraft(newSshSource, null);
      void refreshObservation();
    } catch (reason) {
      reportError(reason);
    } finally {
      setBusy(false);
    }
  }

  async function probe() {
    setBusy(true);
    setFeedback('');
    try {
      const result = await window.nexus.api<SshTestResult>('testSshSource', {
        host: draft.host, remote_path: draft.remote_path,
      });
      setError(!result.reachable || Boolean(result.error));
      setFeedback(result.error || (result.exists
        ? `${mock ? 'Mock · ' : ''}${result.host} · 已连接 · ${formatBytes(result.size)} · ${isoTime(result.updated_at)}`
        : result.reachable ? `${result.host} · 已连接 · 文件尚未写入` : `${result.host} · 离线`));
    } catch (reason) {
      reportError(reason);
    } finally {
      setBusy(false);
    }
  }

  return <section className="settings-group" aria-labelledby="ssh-sources-heading" data-ssh-sources>
    <div className="setting-block">
      <strong id="ssh-sources-heading">远程 SSH 观察源</strong>
      <p className="field-help">{mock ? 'Mock 隔离模式 · ' : ''}复用本机 ~/.ssh/config 的免密连接，只读采集远端 JSONL。</p>
      {sources?.map((source, index) => {
        const status = statuses.find((item) => item.enabled && item.host === source.host && item.remote_path === source.remote_path);
        return <div className="ssh-source-row" key={`${source.host}:${source.remote_path}`}>
          <div className="ssh-source-info">
            <strong>{source.label ? `${source.label} · ` : ''}{source.host}</strong>
            <code>{source.remote_path}</code>
            <small>{sshStatusLabel[source.enabled ? status?.status ?? 'waiting' : 'disabled']}
              {source.enabled && status?.exists && ` · ${formatBytes(status.size)}`}
              {source.enabled && status?.error && ` · ${status.error}`}
            </small>
          </div>
          <div className="setting-actions">
            <button type="button" className="secondary-button" disabled={busy} aria-label={`${source.enabled ? '停用' : '启用'} ${source.host}`}
              onClick={() => void save(sources.map((item, i) => i === index ? { ...item, enabled: !item.enabled } : item), editing === index)}>
              {source.enabled ? '停用' : '启用'}
            </button>
            <button type="button" className="text-button" disabled={busy} aria-label={`编辑 ${source.host}`}
              onClick={() => changeDraft(source, index)}>编辑</button>
          </div>
        </div>;
      })}
      <form className="ssh-source-form" onSubmit={(event) => {
        event.preventDefault();
        if (!sources || busy) return;
        const next = editing === null ? [...sources, draft] : sources.map((item, i) => i === editing ? draft : item);
        void save(next, true);
      }}>
        {editing === null && <label>发现的 SSH 主机
          <select value={hosts.includes(draft.host) ? draft.host : ''} disabled={busy || !hosts.length}
            onChange={(event) => changeDraft({ ...draft, host: event.target.value })}>
            <option value="">{hosts.length ? '选择别名' : '暂无可用别名'}</option>
            {hosts.map((host) => <option key={host}>{host}</option>)}
          </select>
        </label>}
        <label>SSH 主机别名
          <input value={draft.host} required maxLength={64} disabled={busy}
            onChange={(event) => changeDraft({ ...draft, host: event.target.value })}/>
        </label>
        <label className="ssh-path-field">远端 JSONL 路径
          <input value={draft.remote_path} required maxLength={240} disabled={busy}
            onChange={(event) => changeDraft({ ...draft, remote_path: event.target.value })}/>
        </label>
        <label>显示名称（可选）
          <input value={draft.label ?? ''} maxLength={40} disabled={busy}
            onChange={(event) => changeDraft({ ...draft, label: event.target.value || null })}/>
        </label>
        <div className="setting-actions">
          <button type="button" className="secondary-button" disabled={busy || !draft.host || !draft.remote_path}
            onClick={() => void probe()}>测试只读连接</button>
          <button type="submit" className="secondary-button"
            disabled={busy || !sources || (editing === null && sources.length >= 12) || !draft.host || !draft.remote_path}>
            {editing === null ? '添加并启用' : '保存修改'}
          </button>
          {editing !== null && <>
            <button type="button" className="text-button" disabled={busy} onClick={() => changeDraft(newSshSource, null)}>取消编辑</button>
            <button type="button" className="text-button" disabled={busy}
              onClick={() => sources && void save(sources.filter((_, index) => index !== editing), true)}>移除观察源</button>
          </>}
        </div>
      </form>
      {sources?.length === 12 && editing === null && <p className="field-help">已达到 12 项观察源上限。</p>}
      {feedback && <p className="field-help" role={error ? 'alert' : 'status'}>{feedback}</p>}
    </div>
  </section>;
}

export function SettingsPage() {
  const { settingsTab, setSettingsTab, preferences, observationStatus, agents, navigate } = useApp();
  const { config, patch } = useConfiguration();

  const [paths, setPaths] = useState<PathsConfig | null>(null);
  const [appInfo, setAppInfo] = useState<AppInfo | null>(null);
  const [summary, setSummary] = useState<SystemSummary | null>(null);
  const [mcpDiag, setMcpDiag] = useState<McpDiagnostics | null>(null);
  const [updateCheck, setUpdateCheck] = useState<UpdateCheckResult | null>(null);
  const [updateTx, setUpdateTx] = useState<UpdateTransaction | null>(null);
  const [dlProgress, setDlProgress] = useState<UpdateProgress | null>(null);
  const [verifiedInstaller, setVerifiedInstaller] = useState<VerifiedInstaller | null>(null);
  const [restoreDbOnRollback, setRestoreDbOnRollback] = useState(false);
  const [importPreview, setImportPreview] = useState<ConfigImportPreview | null>(null);
  const [pendingDataPath, setPendingDataPath] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const [confirmCleanTemp, setConfirmCleanTemp] = useState(false);

  const loadPathsData = () => window.nexus.pathsGet().then(setPaths).catch(notify);
  const loadSummary = () => window.nexus.api<SystemSummary>('systemSummary').then(setSummary).catch(notify);
  const loadAppInfo = () => window.nexus.appInfo().then(setAppInfo).catch(notify);
  const loadMcp = () => window.nexus.mcpDiagnostics().then(setMcpDiag).catch(notify);
  const loadUpdateStatus = () => window.nexus.updatesStatus().then((s) => setUpdateTx(s.transaction)).catch(() => {});
  const runUpdatesCheck = (online = true) => {
    setBusy('check-updates');
    return window.nexus.updatesCheck({ online })
      .then((res) => { setUpdateCheck(res); return res; })
      .catch(notify)
      .finally(() => setBusy(''));
  };

  useEffect(() => {
    void loadAppInfo();
    void loadPathsData();
    const offProg = window.nexus.onUpdateProgress((p) => setDlProgress(p));
    return () => offProg();
  }, []);

  useEffect(() => {
    if (settingsTab === 'storage') void loadPathsData();
    if (settingsTab === 'agents-mcp') {
      void loadMcp();
      void refreshObservation();
      if (!agents.length) void loadAgents();
    }
    if (settingsTab === 'data-backup') void loadSummary();
    if (settingsTab === 'about') {
      void loadAppInfo();
      void loadUpdateStatus();
      void runUpdatesCheck(false);
    }
  }, [settingsTab]);

  async function handleChangePath(key: PathKey) {
    try {
      const picked = await window.nexus.pathsPick(key);
      if (!picked) return;
      if (key === 'data') {
        setPendingDataPath(picked);
        return;
      }
      const res = await window.nexus.pathsUpdate({ key, value: picked });
      await loadPathsData();
      notify(res.restartRequired ? `已更新 ${key} 路径，重启应用后全面生效。` : `已更新 ${key} 路径。`);
    } catch (error) {
      notify(error);
    }
  }

  async function confirmDataPathChange() {
    if (!pendingDataPath) return;
    setBusy('data-path');
    try {
      const res = await window.nexus.pathsUpdate({ key: 'data', value: pendingDataPath, confirmed: true });
      setPendingDataPath(null);
      await loadPathsData();
      notify(`已自动备份至 ${res.backup?.path || '备份目录'} 并保存新数据路径；旧数据未被删除，请重启生效。`);
    } catch (error) {
      notify(error);
    } finally {
      setBusy('');
    }
  }

  async function handleBackupNow() {
    setBusy('backup');
    try {
      const res = await window.nexus.api<{ path: string; size: number }>('systemBackup', { label: 'manual' });
      notify(`已完成安全备份：${res.path}（${formatBytes(res.size)}）`);
      void loadSummary();
    } catch (error) {
      notify(error);
    } finally {
      setBusy('');
    }
  }

  async function handleExportConfig() {
    setBusy('export');
    try {
      const res = await window.nexus.configExport();
      if (res?.path) notify(`已导出非敏感配置至：${res.path}`);
    } catch (error) {
      notify(error);
    } finally {
      setBusy('');
    }
  }

  async function handlePickImport() {
    setBusy('import-pick');
    try {
      const preview = await window.nexus.configPickImport();
      if (preview) setImportPreview(preview);
    } catch (error) {
      notify(error);
    } finally {
      setBusy('');
    }
  }

  async function handleApplyImport() {
    if (!importPreview) return;
    setBusy('import-apply');
    try {
      const res = await window.nexus.configApplyImport(importPreview.document);
      useApp.setState({ preferences: res.preferences });
      setImportPreview(null);
      await loadPathsData();
      await loadSummary();
      notify(`配置已导入（${res.changes} 项变更），原配置已自动备份至 ${res.backupPath}`);
    } catch (error) {
      notify(error);
    } finally {
      setBusy('');
    }
  }

  async function handleCleanTemp() {
    setBusy('clean-temp');
    try {
      const res = await window.nexus.api<{ removed: string[]; skipped: string[] }>('cleanTemp');
      setConfirmCleanTemp(false);
      await loadSummary();
      notify(`已清理 ${res.removed.length} 项临时测试残留${res.skipped.length ? `（跳过 ${res.skipped.length} 项占用文件）` : ''}。`);
    } catch (error) {
      notify(error);
    } finally {
      setBusy('');
    }
  }

  async function handlePickInstaller(directPath?: string) {
    setBusy('verify-installer');
    try {
      const res = await window.nexus.updatesPickVerify(directPath);
      if (res) setVerifiedInstaller(res);
    } catch (error) {
      notify(error);
    } finally {
      setBusy('');
    }
  }

  async function handleDownloadRemote() {
    if (!updateCheck?.remoteLatest) return;
    setBusy('download-update');
    setDlProgress({ transferred: 0, total: updateCheck.remoteLatest.size || 0, percent: 0 });
    try {
      const res = await window.nexus.updatesDownload(updateCheck.remoteLatest);
      setVerifiedInstaller(res);
      await runUpdatesCheck(false);
      notify(`v${res.detectedVersion || updateCheck.remoteLatest.version} 已下载并通过完整性校验，确认后可执行备份升级。`);
    } catch (error) {
      notify(error);
    } finally {
      setDlProgress(null);
      setBusy('');
    }
  }

  async function handleAuthorizedUpgrade() {
    if (!verifiedInstaller) return;
    setBusy('apply-update');
    try {
      const res = await window.nexus.updatesApply({
        filePath: verifiedInstaller.path,
        targetVersion: verifiedInstaller.detectedVersion || undefined,
      });
      await loadUpdateStatus();
      notify(`已自动备份数据至 ${res.backupPath} 并拉起安装向导，请按向导完成升级。`);
    } catch (error) {
      notify(error);
    } finally {
      setBusy('');
    }
  }

  async function handleRollback(installerPath: string, restoreData = false) {
    setBusy('rollback');
    try {
      const res = await window.nexus.updatesRollback({ installerPath, restoreDataBackup: restoreData });
      await loadUpdateStatus();
      notify(`已校验回滚安装包并拉起旧版本安装向导${res.restoredDataFrom ? '（已恢复升级前数据快照）' : ''}。`);
    } catch (error) {
      notify(error);
    } finally {
      setBusy('');
    }
  }

  return <section className="settings-shell" aria-label="设置">
    <nav className="settings-nav" aria-label="设置分类">
      <h1>设置</h1>
      {NAV_ITEMS.map(({ id, label, icon: Icon }) => (
        <button
          type="button"
          key={id}
          data-settings-tab={id}
          className={settingsTab === id ? 'settings-nav-item current' : 'settings-nav-item'}
          aria-current={settingsTab === id ? 'page' : undefined}
          onClick={() => setSettingsTab(id)}
        >
          <Icon size={15} strokeWidth={1.6}/>
          <span>{label}</span>
        </button>
      ))}
    </nav>

    <div className="settings-pane">
      {settingsTab === 'general' && <div className="settings-section" data-section="general">
        <PageHeading title="通用" subtitle="配置语言、启动方式、窗口关闭行为与系统托盘。"/>
        <div className="settings-group">
          <div className="setting-row">
            <div><strong>软件语言</strong><small>界面文案偏好（当前版本核心界面以简体中文为主）</small></div>
            <select aria-label="软件语言" value={preferences.language} onChange={(e) => void updatePreferences({ language: e.target.value as 'zh-CN' | 'en-US' })}>
              <option value="zh-CN">简体中文</option>
              <option value="en-US">English（部分项保留中文）</option>
            </select>
          </div>
          <div className="setting-row">
            <div><strong>启动行为</strong><small>选择打开 Agent Nexus 时的初始窗口状态</small></div>
            <select aria-label="启动行为" value={preferences.startupBehavior} onChange={(e) => void updatePreferences({ startupBehavior: e.target.value as 'open' | 'minimized' })}>
              <option value="open">正常显示主窗口</option>
              <option value="minimized">启动后最小化至系统托盘</option>
            </select>
          </div>
          <div className="setting-row">
            <div><strong>默认首页</strong><small>应用启动后默认进入的工作视图</small></div>
            <select aria-label="默认首页" value={preferences.defaultHome} onChange={(e) => void updatePreferences({ defaultHome: e.target.value as 'observe' | 'live' | 'projects' })}>
              <option value="observe">协作工作台</option>
              <option value="live">实时工作流</option>
              <option value="projects">项目</option>
            </select>
          </div>
          <div className="setting-row">
            <div><strong>关闭窗口行为</strong><small>后台驻留托盘时继续采集协作事件，不触发模型推理</small></div>
            <select aria-label="关闭窗口行为" value={preferences.closeAction} onChange={(e) => void updatePreferences({ closeAction: e.target.value as 'exit' | 'tray' })}>
              <option value="exit">完全退出软件</option>
              <option value="tray">最小化至系统托盘</option>
            </select>
          </div>
          <div className="setting-row">
            <div><strong>启用 Windows 系统托盘</strong><small>在任务栏通知区域显示协作状态、快速打开工作区与设置</small></div>
            <label className="toggle-switch">
              <input type="checkbox" checked={preferences.trayEnabled} onChange={(e) => void updatePreferences({ trayEnabled: e.target.checked })}/>
              <span>{preferences.trayEnabled ? '已启用' : '已关闭'}</span>
            </label>
          </div>
          <div className="setting-row">
            <div>
              <strong>随 Windows 启动</strong>
              <small>默认关闭，由你主动启用{appInfo && !appInfo.isPackaged ? '（仅正式安装版生效）' : ''}</small>
            </div>
            <label className="toggle-switch">
              <input
                type="checkbox"
                checked={preferences.launchAtLogin}
                disabled={Boolean(appInfo && !appInfo.isPackaged)}
                onChange={(e) => void updatePreferences({ launchAtLogin: e.target.checked })}
              />
              <span>{preferences.launchAtLogin ? '已开启' : '已关闭'}</span>
            </label>
          </div>
        </div>
      </div>}

      {settingsTab === 'appearance' && <div className="settings-section" data-section="appearance">
        <PageHeading title="外观" subtitle="调整明暗主题、字体大小、侧栏比例与阅读密度。"/>
        <div className="settings-group">
          <div className="setting-block">
            <strong>主题模式</strong>
            <div className="theme-grid">
              {THEMES.map(({ value, label, icon: Icon }) => (
                <button type="button" aria-pressed={preferences.theme === value} key={value}
                  onClick={() => void updatePreferences({ theme: value })}>
                  <Icon size={15}/>{label}
                </button>
              ))}
            </div>
          </div>
          <div className="setting-row">
            <div><strong>字体大小</strong><small>适配 Windows 高 DPI 缩放与个人阅读偏好</small></div>
            <select aria-label="字体大小" value={preferences.fontSize} onChange={(e) => void updatePreferences({ fontSize: e.target.value as 'compact' | 'default' | 'comfortable' })}>
              <option value="compact">紧凑（13px）</option>
              <option value="default">标准（14px）</option>
              <option value="comfortable">舒适（15px）</option>
            </select>
          </div>
          <div className="setting-row">
            <div><strong>侧边栏宽度</strong><small>当前 {preferences.sidebarWidth}px（支持 220px–380px 调节）</small></div>
            <div className="range-field">
              <input
                type="range"
                aria-label="侧边栏宽度"
                min={220}
                max={380}
                step={4}
                value={preferences.sidebarWidth}
                onChange={(e) => void updatePreferences({ sidebarWidth: Number(e.target.value) })}
              />
              <code>{preferences.sidebarWidth}px</code>
            </div>
          </div>
          <div className="setting-row">
            <div><strong>消息显示密度</strong><small>调整协作消息流与事件明细的垂直间距</small></div>
            <select aria-label="消息显示密度" value={preferences.density} onChange={(e) => void updatePreferences({ density: e.target.value as 'compact' | 'comfortable' })}>
              <option value="comfortable">标准留白</option>
              <option value="compact">紧凑信息</option>
            </select>
          </div>
          <div className="setting-row">
            <div><strong>记住窗口尺寸与位置</strong><small>重新打开应用时自动恢复上次窗口布局</small></div>
            <div className="setting-actions">
              <label className="toggle-switch">
                <input type="checkbox" checked={preferences.rememberBounds} onChange={(e) => void updatePreferences({ rememberBounds: e.target.checked })}/>
                <span>{preferences.rememberBounds ? '已开启' : '已关闭'}</span>
              </label>
              <button type="button" className="secondary-button" onClick={() => void updatePreferences({ resetBounds: true })}>重置窗口</button>
            </div>
          </div>
        </div>
        <div className="settings-group">
          <div className="setting-block">
            <strong>键盘快捷键</strong>
            <dl className="shortcuts">
              <div><dt>回到协作首页</dt><dd><kbd>Ctrl+N</kbd></dd></div>
              <div><dt>折叠或展开侧边栏</dt><dd><kbd>Ctrl+B</kbd></dd></div>
              <div><dt>打开设置</dt><dd><kbd>Ctrl+,</kbd></dd></div>
              <div><dt>后退 / 前进视图</dt><dd><kbd>Alt+←</kbd> / <kbd>Alt+→</kbd></dd></div>
              <div><dt>发送高级任务</dt><dd><kbd>Ctrl+Enter</kbd></dd></div>
            </dl>
          </div>
        </div>
      </div>}

      {settingsTab === 'storage' && <div className="settings-section" data-section="storage">
        <PageHeading title="存储" subtitle="所有可配置项目数据集中存放于 D:\AgentNexus，与正式安装目录分离。"/>
        {pendingDataPath && <div className="inline-callout warn" role="alert">
          <AlertTriangle size={16}/>
          <div>
            <strong>确认修改应用数据路径？</strong>
            <p>新路径：<code>{pendingDataPath}</code>。保存前将自动备份当前 SQLite 数据库与配置文件，且不会覆盖或删除原目录中的历史数据；新路径需重启应用后生效。</p>
            <div className="setting-actions">
              <button type="button" className="primary-button" disabled={busy === 'data-path'} onClick={() => void confirmDataPathChange()}>先备份并确认更改</button>
              <button type="button" className="secondary-button" onClick={() => setPendingDataPath(null)}>取消</button>
            </div>
          </div>
        </div>}
        <div className="settings-group">
          {PATH_LABELS.map(({ key, label, desc }) => (
            <div className="setting-row path-row" key={key}>
              <div className="path-meta">
                <strong>{label}</strong>
                <small>{desc}</small>
                <code className="path-value">{paths?.[key] || '读取中…'}</code>
              </div>
              <div className="setting-actions">
                <button type="button" className="secondary-button" onClick={() => void window.nexus.pathsOpen(key).catch(notify)}>
                  <FolderOpen size={14}/>打开
                </button>
                <button type="button" className="secondary-button" onClick={() => void handleChangePath(key)}>修改</button>
              </div>
            </div>
          ))}
        </div>
      </div>}

      {settingsTab === 'agents-mcp' && <div className="settings-section" data-section="agents-mcp">
        <PageHeading title="Agent 与 MCP" subtitle="分层呈现真实连接状态、事件采集路径与默认任务选项。">
          <button type="button" className="secondary-button" disabled={busy === 'diag'} onClick={async () => {
            setBusy('diag');
            try {
              await Promise.all([refreshObservation(), loadMcp(), loadAgents(true)]);
              notify('已完成连接与事件采集诊断（无额外模型推理）。');
            } finally { setBusy(''); }
          }}>
            <RefreshCw size={14}/>{busy === 'diag' ? '诊断中…' : '连接诊断'}
          </button>
        </PageHeading>

        <div className="settings-group">
          <div className="setting-row">
            <div><strong>Antigravity 最近活动</strong><small>主控规划与审查角色，通过公开协作事件观测</small></div>
            <span className="status-value">{isoTime(observationStatus?.antigravity_last_at)}</span>
          </div>
          <div className="setting-row">
            <div><strong>Codex 官方运行时</strong><small>仅按需通过官方 App Server 协议检测，不消耗模型额度</small></div>
            <span className="status-value">
              {observationStatus?.codex_runtime === 'available' ? '可用' :
                observationStatus?.codex_runtime === 'unavailable' ? '不可用或未就绪' :
                observationStatus?.codex_runtime === 'mock' ? 'Mock 隔离模式' : '未检测（点击诊断）'}
            </span>
          </div>
          <div className="setting-row">
            <div>
              <strong>MCP 服务配置（只读检查）</strong>
              <small>{mcpDiag?.configPath || '~/.gemini/config/mcp_config.json'}</small>
            </div>
            <span className="status-value">
              {mcpDiag?.configured ? `已配置 ${mcpDiag.servers.length} 项服务` : '未发现配置'}
            </span>
          </div>
          {mcpDiag?.servers.map((srv) => (
            <div className="setting-subrow" key={srv.name}>
              <span><code>{srv.name}</code> · {srv.scriptExists ? '入口文件存在' : '入口缺失'}</span>
              <code>{srv.scriptPath || '—'}</code>
            </div>
          ))}
          <div className="setting-block">
            <strong>事件采集源</strong>
            <div className="source-list">
              {(observationStatus?.sources || []).map((s) => (
                <div className="setting-subrow" key={s.path}>
                  <span>{s.exists ? '已接入' : '等待写入'} · {formatBytes(s.size)}</span>
                  <code>{s.path}</code>
                </div>
              ))}
            </div>
          </div>
        </div>

        <SshSourcesSettings statuses={observationStatus?.remote_sources ?? []} mock={Boolean(observationStatus?.mock)}/>

        <div className="settings-group">
          <div className="setting-block">
            <div className="setting-block-head">
              <strong>已登记 Agent 与能力</strong>
              <div className="setting-actions">
                <button type="button" className="secondary-button" onClick={() => navigate('agents')}>Agent 管理</button>
                <button type="button" className="secondary-button" onClick={() => navigate('usage')}>模型与额度</button>
              </div>
            </div>
            <div className="agent-mini-list">
              {agents.map((a) => (
                <div className="setting-subrow" key={a.id}>
                  <span><strong>{a.name}</strong> · {a.role} · {connectionLabel[a.status]}</span>
                  <span className="muted">{a.capabilities.length ? `${a.capabilities.length} 项能力` : '未启用'}</span>
                </div>
              ))}
            </div>
            <p className="field-help">未来 Agent 接入预留：所有新增 SDK / CLI / ACP / MCP 适配均通过统一的 <code>AgentAdapter</code> 与注册表接入，无需改动前端与调度层。</p>
          </div>
        </div>

        <div className="settings-group">
          <div className="setting-block">
            <strong>高级独立任务默认选项</strong>
            <ConfigForm config={config} patch={patch}/>
          </div>
        </div>
      </div>}

      {settingsTab === 'notifications' && <div className="settings-section" data-section="notifications">
        <PageHeading title="通知" subtitle="在关键协作节点通过 Windows 桌面通知提醒，避免逐条工具调用打扰。">
          <button type="button" className="secondary-button" onClick={() => void window.nexus.testNotification().then(() => notify('已发送一条本地测试通知（无模型调用）。')).catch(notify)}>
            <Bell size={14}/>测试本地通知
          </button>
        </PageHeading>

        <div className="settings-group">
          <div className="setting-row">
            <div><strong>启用桌面通知</strong><small>总开关，关闭后不再弹出任何 Windows 系统通知</small></div>
            <label className="toggle-switch">
              <input type="checkbox" checked={preferences.notifications.enabled} onChange={(e) => void updatePreferences({ notifications: { enabled: e.target.checked } })}/>
              <span>{preferences.notifications.enabled ? '已开启' : '已关闭'}</span>
            </label>
          </div>
          <div className="setting-row">
            <div><strong>仅在后台或窗口未聚焦时通知</strong><small>避免你正在查看主窗口时重复弹窗</small></div>
            <label className="toggle-switch">
              <input type="checkbox" checked={preferences.notifications.backgroundOnly} onChange={(e) => void updatePreferences({ notifications: { backgroundOnly: e.target.checked } })}/>
              <span>{preferences.notifications.backgroundOnly ? '仅后台' : '始终通知'}</span>
            </label>
          </div>
          <div className="setting-row">
            <div><strong>通知隐私保护</strong><small>默认开启：隐藏具体任务正文、文件内容与账户信息，仅显示事件类别与会话标识</small></div>
            <label className="toggle-switch">
              <input type="checkbox" checked={preferences.notifications.privacyMode} onChange={(e) => void updatePreferences({ notifications: { privacyMode: e.target.checked } })}/>
              <span>{preferences.notifications.privacyMode ? '已保护' : '显示摘要'}</span>
            </label>
          </div>
        </div>

        <div className="settings-group">
          {NOTIF_ITEMS.map(({ key, label, desc }) => (
            <div className="setting-row" key={key}>
              <div><strong>{label}</strong><small>{desc}</small></div>
              <label className="toggle-switch">
                <input
                  type="checkbox"
                  disabled={!preferences.notifications.enabled}
                  checked={preferences.notifications.categories[key]}
                  onChange={(e) => void updatePreferences({ notifications: { categories: { [key]: e.target.checked } } })}
                />
                <span>{preferences.notifications.categories[key] ? '开启' : '关闭'}</span>
              </label>
            </div>
          ))}
        </div>
      </div>}

      {settingsTab === 'data-backup' && <div className="settings-section" data-section="data-backup">
        <PageHeading title="数据与备份" subtitle="管理结构化配置导入导出、SQLite 安全备份、协作历史、日志与测试残留清理。"/>

        <div className="settings-group">
          <div className="setting-row">
            <div>
              <strong>配置导出与导入</strong>
              <small>带版本号（schema_version: 1）；默认过滤所有 API Key、Token、Cookie 与可执行命令</small>
            </div>
            <div className="setting-actions">
              <button type="button" className="secondary-button" disabled={busy === 'export'} onClick={() => void handleExportConfig()}>
                <Download size={14}/>导出配置
              </button>
              <button type="button" className="secondary-button" disabled={busy === 'import-pick'} onClick={() => void handlePickImport()}>
                <Upload size={14}/>导入配置
              </button>
            </div>
          </div>

          {importPreview && <div className="import-preview">
            <div className="setting-block-head">
              <strong>导入校验通过 · 待应用差异（{importPreview.diffs.length} 项）</strong>
              <span className="muted">来源版本 v{importPreview.appVersion}</span>
            </div>
            {importPreview.diffs.length > 0 ? (
              <div className="diff-list">
                {importPreview.diffs.map((d, idx) => (
                  <div className="diff-row" key={`${d.section}-${d.key}-${idx}`}>
                    <span><strong>{d.section}</strong> · {d.key}</span>
                    <code>{String(d.current ?? '—')} → {String(d.next ?? '—')}</code>
                  </div>
                ))}
              </div>
            ) : <p className="field-help">所选配置与当前设置一致，无实质字段差异。</p>}
            <p className="field-help">确认后将自动先备份当前配置至 <code>{paths?.backups}</code>，绝不执行任何脚本或修改可执行文件路径。</p>
            <div className="setting-actions">
              <button type="button" className="primary-button" disabled={busy === 'import-apply'} onClick={() => void handleApplyImport()}>备份并确认导入</button>
              <button type="button" className="secondary-button" onClick={() => setImportPreview(null)}>取消</button>
            </div>
          </div>}
        </div>

        <div className="settings-group">
          <div className="setting-row">
            <div>
              <strong>数据备份</strong>
              <small>使用 SQLite 在线备份 API 安全快照数据库与非敏感配置到备份目录</small>
            </div>
            <div className="setting-actions">
              <button type="button" className="primary-button" disabled={busy === 'backup'} onClick={() => void handleBackupNow()}>
                {busy === 'backup' ? '备份中…' : '立即备份'}
              </button>
              <button type="button" className="secondary-button" onClick={() => void window.nexus.pathsOpen('backups').catch(notify)}>
                <FolderOpen size={14}/>打开备份目录
              </button>
            </div>
          </div>
          <div className="setting-row">
            <div>
              <strong>协作历史与数据库</strong>
              <small>
                {summary
                  ? `${summary.database.session_count} 个协作会话 · ${summary.database.event_count} 条事件 · ${summary.database.run_count} 次独立运行 · ${formatBytes(summary.database.size)}`
                  : '正在统计…'}
              </small>
            </div>
            <button type="button" className="secondary-button" onClick={() => void window.nexus.historySaveExport().then((r) => { if (r) notify(`已导出 ${r.session_count} 个会话摘要至 ${r.path}`); }).catch(notify)}>
              <Download size={14}/>导出历史摘要
            </button>
          </div>
          <div className="setting-row">
            <div>
              <strong>日志管理</strong>
              <small>{summary ? `${summary.logs.length} 个日志文件（${formatBytes(summary.logs.reduce((s, f) => s + f.size, 0))}）` : '正在统计…'}</small>
            </div>
            <button type="button" className="secondary-button" onClick={() => void window.nexus.pathsOpen('logs').catch(notify)}>
              <FolderOpen size={14}/>打开日志目录
            </button>
          </div>
          <div className="setting-row">
            <div>
              <strong>测试残留清理</strong>
              <small>
                仅扫描 <code>{paths?.temp || 'D:\\AgentNexus\\temp'}</code> · 当前 {summary?.temp.count ?? 0} 项（{formatBytes(summary?.temp.total_size)}）
              </small>
            </div>
            <div className="setting-actions">
              <button type="button" className="secondary-button" onClick={() => void loadSummary()}><RefreshCw size={14}/>刷新</button>
              <button type="button" className="secondary-button" disabled={!summary?.temp.count} onClick={() => setConfirmCleanTemp(true)}>
                <Trash2 size={14}/>清理临时目录
              </button>
            </div>
          </div>
          {confirmCleanTemp && <div className="inline-callout warn">
            <AlertTriangle size={16}/>
            <div>
              <strong>确认清理临时目录中的 {summary?.temp.count ?? 0} 项测试文件？</strong>
              <p>仅删除 <code>{paths?.temp}</code> 内文件，绝不触碰数据库、工作区、产物、发布包或 <code>D:\Codex_skills</code>。</p>
              <div className="setting-actions">
                <button type="button" className="primary-button" disabled={busy === 'clean-temp'} onClick={() => void handleCleanTemp()}>确认清理</button>
                <button type="button" className="secondary-button" onClick={() => setConfirmCleanTemp(false)}>取消</button>
              </div>
            </div>
          </div>}
        </div>
      </div>}

      {settingsTab === 'about' && <div className="settings-section" data-section="about">
        <PageHeading title="关于与更新" subtitle="版本信息、构建元数据、开源组件许可与本地升级校验。"/>

        <div className="settings-group about-hero-card">
          <div className="about-brand-row">
            <Brand/>
            <div>
              <h2>Agent Nexus</h2>
              <p className="muted">v{appInfo?.version || '0.1.0'} · Antigravity-led, Codex-executed, Agent Nexus-observed</p>
              <span className="tag">{appInfo?.signatureNote || '未签名（本地构建版本）'}</span>
            </div>
          </div>
          <dl className="meta-grid">
            <div><dt>当前版本</dt><dd><code>v{appInfo?.version || '0.1.0'}</code></dd></div>
            <div><dt>构建日期</dt><dd><code>{isoTime(appInfo?.buildDate)}</code></dd></div>
            <div><dt>Git Commit</dt><dd><code>{appInfo?.gitCommit || 'unknown'}</code></dd></div>
            <div><dt>运行模式</dt><dd>{appInfo?.isPackaged ? '正式安装版' : '开发源码运行'}</dd></div>
            <div><dt>安装路径</dt><dd><code>{appInfo?.installPath || '—'}</code></dd></div>
            <div><dt>数据路径</dt><dd><code>{appInfo?.dataPath || '—'}</code></dd></div>
            <div><dt>许可证</dt><dd>{appInfo?.license || 'MIT License'}</dd></div>
          </dl>
        </div>

        <div className="settings-group">
          <div className="setting-row">
            <div>
              <strong>软件更新（GitHub Releases）</strong>
              <small>{updateCheck?.remoteStatus || '已接入官方 GitHub Releases（JQBuilds/AgentNexus），支持在线检查、双哈希校验、升级前备份与回滚。'}</small>
            </div>
            <div className="setting-actions">
              <button type="button" className="primary-button" disabled={busy === 'check-updates'} onClick={() => void runUpdatesCheck(true)}>
                <RefreshCw size={14}/>{busy === 'check-updates' ? '检查中…' : '检查在线更新'}
              </button>
              <button type="button" className="secondary-button" disabled={busy === 'verify-installer'} onClick={() => void handlePickInstaller()}>
                <ShieldCheck size={14}/>选择本地安装包
              </button>
            </div>
          </div>

          <div className="setting-row">
            <div>
              <strong>启动时只读检查新版本</strong>
              <small>仅只读查询 GitHub Releases 版本元数据；绝不自动下载或未经确认静默安装</small>
            </div>
            <label className="toggle-switch">
              <input type="checkbox" checked={Boolean(preferences.autoCheckUpdates)} onChange={(e) => void updatePreferences({ autoCheckUpdates: e.target.checked })}/>
              <span>{preferences.autoCheckUpdates ? '已开启' : '已关闭'}</span>
            </label>
          </div>

          {updateTx?.status === 'failed' && <div className="inline-callout warn" role="alert">
            <AlertTriangle size={16}/>
            <div>
              <strong>检测到上次升级未正常完成（v{updateTx.fromVersion} → v{updateTx.toVersion}）</strong>
              <p>{updateTx.failureReason || '升级过程中断或启动检查异常。'}</p>
              {updateTx.dataBackupPath && <p>升级前自动备份位置：<code>{updateTx.dataBackupPath}</code></p>}
              {updateTx.dataBackupPath && (
                <label className="toggle-switch">
                  <input type="checkbox" checked={restoreDbOnRollback} onChange={(e) => setRestoreDbOnRollback(e.target.checked)}/>
                  <span>同时恢复升级前备份的 SQLite 数据库与配置文件</span>
                </label>
              )}
              {updateTx.rollbackInstallerPath && (
                <div className="setting-actions">
                  <button type="button" className="primary-button" disabled={busy === 'rollback'} onClick={() => void handleRollback(updateTx.rollbackInstallerPath!, restoreDbOnRollback)}>
                    <RotateCcw size={14}/>一键回滚至 v{updateTx.fromVersion}
                  </button>
                </div>
              )}
            </div>
          </div>}

          <div className="setting-block">
            <div className="setting-subrow">
              <span>官方远程更新源（HTTPS 锁定）</span>
              <button type="button" className="text-button" onClick={() => void window.nexus.openExternalRelease(updateCheck?.repoUrl ? `${updateCheck.repoUrl}/releases` : undefined).catch(notify)}>
                <code>{updateCheck?.repo || 'JQBuilds/AgentNexus'}</code> <ExternalLink size={12}/>
              </button>
            </div>
            <div className="setting-subrow">
              <span>本地发布归档与回滚目录</span>
              <code>{updateCheck?.releasesDir || paths?.releases || 'D:\\AgentNexus\\releases'}</code>
            </div>

            {updateCheck?.onlineError && <p className="field-help" style={{ color: 'var(--warning)' }}>在线检查提示：{updateCheck.onlineError}</p>}

            {updateCheck?.remoteLatest && <div className="remote-release-box">
              <div className="setting-block-head">
                <span>
                  <strong>GitHub 最新正式版：v{updateCheck.remoteLatest.version}</strong>
                  {' · '}{formatBytes(updateCheck.remoteLatest.size)}
                  {updateCheck.remoteLatest.publishedAt ? ` · ${isoTime(updateCheck.remoteLatest.publishedAt)}` : ''}
                </span>
                <div className="setting-actions">
                  {updateCheck.remoteLatest.hasSha256Sums && <span className="tag">SHA-256 清单</span>}
                  {updateCheck.remoteLatest.hasLatestYml && <span className="tag">latest.yml (SHA-512)</span>}
                  {updateCheck.remoteLatest.isNewer ? (
                    <button type="button" className="primary-button" disabled={busy === 'download-update'} onClick={() => void handleDownloadRemote()}>
                      <Download size={14}/>{busy === 'download-update' ? '下载校验中…' : `下载并校验 v${updateCheck.remoteLatest.version}`}
                    </button>
                  ) : <span className="tag">已是最新版本</span>}
                </div>
              </div>
              {dlProgress && <div className="update-progress" role="progressbar" aria-valuenow={dlProgress.percent ?? 0}>
                <div className="update-progress-bar" style={{ width: `${dlProgress.percent ?? 15}%` }}/>
                <small>{dlProgress.percent != null ? `${dlProgress.percent}%` : '下载中'} · {formatBytes(dlProgress.transferred)} / {formatBytes(dlProgress.total)}</small>
              </div>}
            </div>}

            {updateCheck && updateCheck.localReleases.length > 0 ? (
              <div className="release-list">
                {updateCheck.localReleases.map((rel) => (
                  <div className="setting-subrow" key={rel.installerPath}>
                    <span>
                      <strong>v{rel.version}</strong> · {rel.installerName} ({formatBytes(rel.size)})
                      {rel.isNewer ? ' · 本地可升级' : rel.isCurrent ? ' · 当前已安装版本' : ' · 历史归档版本'}
                    </span>
                    <div className="setting-actions">
                      <button type="button" className="text-button" onClick={() => void handlePickInstaller(rel.installerPath)}>校验并查看</button>
                      {rel.canRollback && (
                        <button type="button" className="text-button" disabled={busy === 'rollback'} onClick={() => void handleRollback(rel.installerPath, false)}>
                          <RotateCcw size={12}/>回滚至此版本
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            ) : <p className="field-help">本地发布目录中暂未发现安装包。</p>}
          </div>

          {verifiedInstaller && <div className="inline-callout">
            <CheckCircle2 size={16}/>
            <div>
              <strong>安装包安全与兼容性报告：{verifiedInstaller.fileName}</strong>
              <p>大小：{formatBytes(verifiedInstaller.size)} · 检测版本：{verifiedInstaller.detectedVersion ? `v${verifiedInstaller.detectedVersion}` : '未知'} · 来源：{verifiedInstaller.source === 'github' ? 'GitHub Releases 官方源' : '本地文件'}</p>
              <p>SHA-256：<code>{verifiedInstaller.sha256}</code>（{verifiedInstaller.checksumFileFound ? (verifiedInstaller.checksumMatched ? '与 SHA256SUMS.txt 完全一致' : '不匹配！已拦截') : '未提供清单，请人工核对'}）</p>
              {verifiedInstaller.expectedSha512 && (
                <p>SHA-512 (latest.yml)：<code>{verifiedInstaller.sha512?.slice(0, 28)}…</code>（{verifiedInstaller.sha512Matched ? '与 latest.yml 完全一致' : '不匹配！已拦截'}）</p>
              )}
              {verifiedInstaller.dbCompatibility && (
                <p>数据库兼容性预检：{verifiedInstaller.dbCompatibility.compatible ? `通过（${verifiedInstaller.dbCompatibility.reason}）` : `未通过（${verifiedInstaller.dbCompatibility.reason}）`}</p>
              )}
              <p className="field-help">{verifiedInstaller.signatureNote}</p>
              <div className="setting-actions">
                <button
                  type="button"
                  className="primary-button"
                  disabled={
                    busy === 'apply-update' ||
                    (verifiedInstaller.checksumFileFound && verifiedInstaller.checksumMatched === false) ||
                    (Boolean(verifiedInstaller.expectedSha512) && verifiedInstaller.sha512Matched === false) ||
                    (verifiedInstaller.dbCompatibility ? !verifiedInstaller.dbCompatibility.compatible : false)
                  }
                  onClick={() => void handleAuthorizedUpgrade()}
                >
                  {busy === 'apply-update' ? '正在备份并启动…' : '自动备份数据库并启动安装向导'}
                </button>
                <button type="button" className="secondary-button" onClick={() => setVerifiedInstaller(null)}>关闭</button>
              </div>
            </div>
          </div>}
        </div>

        <div className="settings-group">
          <div className="setting-block">
            <Disclosure label={<strong>第三方开源组件（{appInfo?.thirdPartyComponents.length || 0}）</strong>}>
              <div className="oss-list">
                {appInfo?.thirdPartyComponents.map((comp) => (
                  <div className="setting-subrow" key={comp.name}>
                    <span><strong>{comp.name}</strong> · {comp.role}</span>
                    <code>{comp.license}</code>
                  </div>
                ))}
              </div>
            </Disclosure>
          </div>
          {appInfo?.releaseNotes && <div className="setting-block">
            <Disclosure label={<strong>发布说明（CHANGELOG）</strong>}>
              <pre className="plain-preview">{appInfo.releaseNotes}</pre>
            </Disclosure>
          </div>}
        </div>
      </div>}
    </div>
  </section>;
}
