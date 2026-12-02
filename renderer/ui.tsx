import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from 'react';
import { Check, ChevronDown, Circle, Copy } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import type { Agent, AgentId, Effort, Permission, RemoteSourceStatus, Status } from './types';

export const statusLabel: Record<Status, string> = {
  pending: '待执行', queued: '排队中', running: '运行中', waiting_approval: '等待审批',
  completed: '已完成', failed: '失败', cancelled: '已取消',
};
export const connectionLabel = { connected: '已连接', unavailable: '不可用', unconfigured: '未配置', needs_auth: '待授权', disabled: '已停用', mock: 'Mock 测试' };
export const sshStatusLabel: Record<RemoteSourceStatus['status'], string> = {
  connected: '已连接', waiting: '等待写入', offline: '离线', disabled: '已停用',
};
export function HostBadge({ host, workspace, compact = false }: { host?: string; workspace?: string | null; compact?: boolean }) {
  if (!host || host === 'local') return null;
  const text = `${compact ? '' : 'SSH · '}${host}${workspace ? ` · ${workspace}` : ''}`;
  return <span className="host-badge" title={text}>{text}</span>;
}
export function Brand({ small = false }: { small?: boolean }) {
  return <span className={small ? 'brand-mark small' : 'brand-mark'} aria-hidden="true">
    <svg viewBox="0 0 1024 1024" fill="none" xmlns="http://www.w3.org/2000/svg">
      <path d="M146 788 415 237H550L795 635V237H871V788H798L550 372V788H474V289L229 788Z" fill="var(--text, #1F1E1C)"/>
      <circle cx="390" cy="646" r="54.5" fill="#C96F4A"/>
    </svg>
  </span>;
}
export function IconButton({ title, children, ...props }: ComponentProps<'button'> & { title: string }) {
  return <button type="button" className="icon-button" title={title} aria-label={title} {...props}>{children}</button>;
}
export function StateBadge({ status, skipped }: { status: Status; skipped?: boolean }) {
  return <span className={'state state-' + status}><Circle aria-hidden size={7} fill="currentColor"/>{skipped ? '已跳过' : statusLabel[status]}</span>;
}
export function Disclosure({ label, children }: { label: ReactNode; children: ReactNode }) {
  return <details className="disclosure"><summary><ChevronDown size={14}/>{label}</summary><div className="disclosure-body">{children}</div></details>;
}
export function Markdown({ text }: { text: string }) {
  return <div className="markdown"><ReactMarkdown remarkPlugins={[remarkGfm]}
    components={{
      img: ({ alt }) => <span>{alt ? '[图片：' + alt + ']' : '[图片]'}</span>,
      a: ({ children, href }) => <span title={href} className="inline-link">{children}</span>,
      pre: ({ children }) => <CodeBlock>{children}</CodeBlock>,
    }}>{text}</ReactMarkdown></div>;
}
function CodeBlock({ children }: { children: ReactNode }) {
  const [copied, setCopied] = useState(false);
  return <div className="code-frame">
    <div className="code-toolbar"><span>代码</span><button type="button" onClick={async (event) => {
      const text = event.currentTarget.closest('.code-frame')?.querySelector('pre')?.textContent;
      if (text) { await window.nexus.copy(text); setCopied(true); window.setTimeout(() => setCopied(false), 1700); }
    }}>{copied ? <Check size={13}/> : <Copy size={13}/>} {copied ? '已复制' : '复制'}</button></div>
    <pre>{children}</pre>
  </div>;
}
export function PageHeading({ title, subtitle, children }: { title: string; subtitle?: string; children?: ReactNode }) {
  return <header className="page-heading"><div><h1>{title}</h1>{subtitle && <p>{subtitle}</p>}</div>{children}</header>;
}
export function SideSheet({ label, close, wide = false, children }: {
  label: string; close: () => void; wide?: boolean; children: ReactNode;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const sheet = ref.current; sheet?.showModal(); return () => sheet?.close(); }, []);
  return <dialog ref={ref} aria-label={label} className={'side-sheet ' + (wide ? 'artifact-sheet' : '')}
    onCancel={(event) => { event.preventDefault(); close(); }}
    onClick={(event) => {
      if (event.target !== event.currentTarget) return;
      const box = event.currentTarget.getBoundingClientRect();
      if (event.clientX < box.left || event.clientY < box.top) close();
    }}>{children}</dialog>;
}

export function SelectionFields({ agents, value, onChange, includeAgent = true }: {
  agents: Agent[];
  value: { agent: AgentId; model: string | null; effort: Effort; permission: Permission };
  onChange: (patch: Partial<typeof value>) => void;
  includeAgent?: boolean;
}) {
  const selectedAgent = agents.find(({ id }) => id === value.agent);
  const modelList = selectedAgent?.models ?? [];
  const canWrite = !selectedAgent || selectedAgent.capabilities.includes('workspace-write');
  const model = modelList.find(({ id }) => id === value.model);
  const effortAvailable = selectedAgent?.provider !== 'antigravity' && (!model || model.supported_reasoning_efforts.length > 0);
  const levels = (['low', 'medium', 'high', 'xhigh'] as Effort[]).filter(
    (level) => !model || model.supported_reasoning_efforts.includes(level) || level === value.effort,
  );
  return <>
    {includeAgent && <label>Agent
      <select value={value.agent} onChange={(e) => onChange({ agent: e.target.value as AgentId, model: null })}>
        {!agents.some(({ id }) => id === value.agent) && <option value={value.agent}>{value.agent}</option>}
        {agents.map((agent) => <option key={agent.id} value={agent.id}>{agent.name} · {connectionLabel[agent.status]}</option>)}
      </select>
    </label>}
    <label>模型<select value={value.model ?? ''} onChange={(e) => onChange({ model: e.target.value || null })}>
      <option value="">本机默认</option>
      {value.model && !model && <option value={value.model}>{value.model} · 未验证</option>}
      {modelList.map((item) => <option key={item.id} value={item.id}>{item.display_name}</option>)}
    </select></label>
    <label>推理等级<select disabled={!effortAvailable} value={effortAvailable ? value.effort : ''} onChange={(e) => onChange({ effort: e.target.value as Effort })}>
      {!effortAvailable && <option value="">提供商默认，无法在此调整</option>}
      {effortAvailable && levels.map((effort) => <option key={effort} value={effort}>{effort}</option>)}
    </select></label>
    <label>工作区权限<select value={value.permission} onChange={(e) => onChange({ permission: e.target.value as Permission })}>
      <option value="read-only">只读</option>{(canWrite || value.permission === 'workspace-write') && <option value="workspace-write" disabled={!canWrite}>写入（每次审批）</option>}
    </select></label>
  </>;
}
