import { useState } from 'react';
import { ChevronRight, FolderOpen, KeyRound, Plus, RefreshCw, X } from 'lucide-react';
import { loadAgents, notify, useApp, useConfiguration } from './state';
import { IconButton, PageHeading, SelectionFields, SideSheet, connectionLabel } from './ui';
import type { Agent, AgentProfile, Provider, Quota } from './types';

const providers = {
  codex: { label: 'Codex', protocol: 'app-server', protocolName: '官方 App Server · stdio' },
  deepseek: { label: 'DeepSeek Harness', protocol: 'acp', protocolName: 'ACP · stdio' },
  claude: { label: 'Claude', protocol: 'messages-api', protocolName: 'Messages API' },
  antigravity: { label: 'Antigravity', protocol: 'python-sdk', protocolName: '官方 Python SDK' },
} as const;

const labels: Record<string, string> = {
  stream: '流式输出', session: '会话复用', models: '模型发现', tokens: 'Token 用量',
  quota: '官方额度或余额', 'context-tokens': '上下文用量', 'fixed-commands': '固定 Git 命令', 'git-diff': 'Git Diff', files: '工作区文件', commands: '命令',
  approval: '审批', cancel: '取消', skills: 'Codex Skills', 'read-only': '只读', 'workspace-write': '工作区写入',
};

function draft(agent?: Agent) {
  if (agent) {
    const { id, name, provider, protocol, default_role, enabled, executable, model, effort, permission } = agent;
    return { id, name, provider, protocol, default_role, enabled, executable, model, effort, permission };
  }
  return {
    id: 'agent-' + crypto.randomUUID(), name: '', provider: 'codex', protocol: 'app-server', default_role: 'executor',
    enabled: true, executable: '', model: null, effort: 'low', permission: 'read-only',
  } satisfies AgentProfile;
}

export function AgentsPage() {
  const { agents, agentProblem, mock } = useApp();
  const [chosen, setChosen] = useState<Agent | 'new' | null>(null);
  const [loading, setLoading] = useState(false);
  const refresh = async () => { setLoading(true); try { await loadAgents(true); } finally { setLoading(false); } };
  return <section className="ordinary-page">
    <PageHeading title="Agent 管理" subtitle="管理连接、默认角色与任务权限。">
      <div className="heading-actions">
        <button className="secondary-button" onClick={refresh} disabled={loading}><RefreshCw size={15}/>{loading ? '检查中…' : '检测环境'}</button>
        {!mock && <button className="primary-button" onClick={() => setChosen('new')}><Plus size={15}/>添加 Agent</button>}
      </div>
    </PageHeading>
    {!agents.length && <p className="empty-panel">{agentProblem ? '读取失败，可以重新检测。' : '正在发现本机 Agent…'}</p>}
    <div className="surface-list">
      {agents.map((agent) => <button className="surface-row interactive" key={agent.id} onClick={() => setChosen(agent)}>
        <span className={'agent-avatar agent-' + agent.provider}>{agent.name.slice(0, 2)}</span>
        <span className="row-main"><strong>{agent.name}</strong><small>{agent.role} · {agent.protocol_label}</small></span>
        <span className={'connection connection-' + agent.status}><span/>{connectionLabel[agent.status]}</span>
        <ChevronRight size={16}/>
      </button>)}
    </div>
    {chosen && <AgentEditor key={chosen === 'new' ? 'new' : chosen.id} agent={chosen === 'new' ? undefined : agents.find((a) => a.id === chosen.id)}
      close={() => setChosen(null)} refresh={refresh}/>}
  </section>;
}

function AgentEditor({ agent, close, refresh }: { agent?: Agent; close: () => void; refresh: () => Promise<void> }) {
  const [profile, setProfile] = useState<AgentProfile>(() => draft(agent));
  const [key, setKey] = useState('');
  const [editingKey, setEditingKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [quota, setQuota] = useState<Quota | null>();
  const [saved, setSaved] = useState(false);
  const testAgent = agent?.status === 'mock';
  const patch = (value: Partial<AgentProfile>) => { setProfile((state) => ({ ...state, ...value })); setSaved(false); };

  async function save(clear = false) {
    setBusy(true);
    try {
      if (!clear) await window.nexus.api('saveAgent', { ...profile, name: profile.name.trim() });
      if (key.trim() || clear) await window.nexus.saveCredential(profile.id, clear ? '' : key.trim());
      setKey('');
      setEditingKey(false);
      setSaved(true);
      await loadAgents();
      if (!agent) close();
    } catch (error) { notify(error); }
    finally { setBusy(false); }
  }

  return <SideSheet label={agent?.name ? agent.name + ' 设置' : '添加 Agent'} close={close}>
    <div className="sheet-heading"><h2>{agent?.name || '添加 Agent'}</h2><IconButton title="关闭配置" onClick={close}><X size={17}/></IconButton></div>
    {agent && <p>{connectionLabel[agent.status]}{agent.problem ? ' · ' + agent.problem : ''}</p>}
    <form className="form-grid single" onSubmit={(event) => { event.preventDefault(); void save(); }}>
      <label>自定义名称<input value={profile.name} onChange={(e) => patch({ name: e.target.value })} required maxLength={60}/></label>
      <label>提供商<select disabled={!!agent} value={profile.provider} onChange={(e) => {
        const provider = e.target.value as Provider;
        patch({ provider, protocol: providers[provider].protocol, model: null, executable: '', permission: 'read-only' });
        setKey('');
        setEditingKey(false);
      }}>{Object.entries(providers).map(([id, item]) => <option value={id} key={id}>{item.label}</option>)}</select></label>
      <label>接入协议<select value={profile.protocol} onChange={(event) => patch({ protocol: event.target.value as AgentProfile['protocol'] })}>
        <option value={providers[profile.provider].protocol}>{providers[profile.provider].protocolName}</option>
      </select></label>
      {profile.provider !== 'claude' && <label>可执行文件或入口 <span className="inline-field">
        <input aria-label="可执行文件路径" placeholder="自动发现" value={profile.executable} onChange={(e) => patch({ executable: e.target.value })}/>
        <IconButton title="选择可执行文件" onClick={() => window.nexus.pickAgentExecutable(profile.provider).then(
          (entry) => { if (entry) patch({ executable: entry }); },
        ).catch(notify)}><FolderOpen size={16}/></IconButton>
      </span></label>}
      <label>默认角色<select value={profile.default_role} onChange={(e) => patch({ default_role: e.target.value as AgentProfile['default_role'] })}>
        <option value="planner">规划者</option><option value="executor">执行者</option><option value="reviewer">审查者</option>
      </select></label>
      <SelectionFields includeAgent={false} agents={agent ? [agent] : []} value={{ ...profile, agent: profile.id }}
        onChange={({ model, effort, permission }) => patch({
          ...(model !== undefined && { model }), ...(effort && { effort }), ...(permission && { permission }),
        })}/>
      <label className="inline-check"><input type="checkbox" checked={profile.enabled} onChange={(e) => patch({ enabled: e.target.checked })}/>启用此连接</label>
      {profile.provider !== 'codex' && <>
        <div className="flat-section"><h2>授权</h2><span className="tag">{agent?.has_credential ? '已保存到 Windows 加密存储' : '待配置'}</span></div>
        {editingKey || !agent?.has_credential ? <label>官方 API Key<input type="password" value={key} onChange={(e) => setKey(e.target.value)} maxLength={1024} autoComplete="off"/></label> :
          <div className="heading-actions"><button type="button" className="text-button" onClick={() => setEditingKey(true)}><KeyRound size={14}/>更新 Key</button>
            <button type="button" className="text-button" disabled={busy} onClick={() => save(true)}>清除本机授权</button></div>}
        <p className="field-help">实际使用前仍需在任务中确认可能的 API 费用。</p>
      </>}
      {agent?.capabilities?.length ? <div className="provider-capabilities" aria-label="支持的能力">
        {agent.capabilities.map((capability) => <span className="tag" key={capability}>{labels[capability] || capability}</span>)}
      </div> : null}
      <div className="heading-actions">
        {!testAgent && <button className="primary-button" disabled={busy || !profile.name.trim()}>{saved ? '已保存' : '保存连接'}</button>}
        {agent && <button type="button" className="secondary-button" disabled={busy} onClick={refresh}>检测连接</button>}
        {agent && <button type="button" className="secondary-button" onClick={() =>
          window.nexus.api<{ usage: Quota | null }>('agentUsage', agent.id).then(({ usage }) => setQuota(usage)).catch(notify)
        }>读取额度</button>}
      </div>
      {quota !== undefined && <div className="empty-panel">
        {quota?.balance?.length ? quota.balance.map((item) => <p key={item.currency}>{item.currency} {item.total_balance}</p>) :
          quota?.primary?.used_percent != null ? <p>当前额度窗口已用 {quota.primary.used_percent}%</p> : '提供商未返回可显示的额度。'}
      </div>}
      {agent && ['connected', 'mock'].includes(agent.status) && <button type="button" className="text-button" onClick={() => {
        useConfiguration.getState().patch({ agent: profile.id, model: profile.model, effort: profile.effort, permission: profile.permission });
        close();
      }}>用于新任务</button>}
    </form>
  </SideSheet>;
}
