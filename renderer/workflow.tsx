import { useCallback, useEffect, useMemo, useState } from 'react';
import { Background, BackgroundVariant, Controls, Handle, Position, ReactFlow, MarkerType, applyNodeChanges,
  type Connection, type Edge, type Node, type NodeProps } from '@xyflow/react';
import { ArrowLeft, ArrowRight, Check, ChevronDown, ClipboardList, Code2, Download, Flag, GitBranch, GitPullRequest, Play, Plus, Save, ShieldCheck, Upload, X } from 'lucide-react';
import { Approval, StepDetails } from './chat';
import { initialWorkflow, notify, useApp } from './state';
import { Disclosure, IconButton, PageHeading, SelectionFields, StateBadge } from './ui';
import type { Kind, NodeSpec, Run, Status, Workflow } from './types';

const KINDS = {
  start: { label: '开始', icon: Play }, planner: { label: '规划', icon: ClipboardList },
  executor: { label: '执行', icon: Code2 }, reviewer: { label: '审查', icon: GitPullRequest },
  condition: { label: '条件', icon: GitBranch }, approval: { label: '审批', icon: ShieldCheck },
  output: { label: '输出', icon: Flag },
};
const agentKinds = new Set<Kind>(['planner', 'executor', 'reviewer']);
type FlowNode = Node<{ step: NodeSpec; status?: Status; agentName?: string }, 'nexus'>;

function CustomNode({ data, selected }: NodeProps<FlowNode>) {
  const { step, status, agentName } = data;
  const item = KINDS[step.kind];
  const Icon = item.icon;
  return <div className={'flow-node ' + (selected ? 'selected' : '')}>
    {step.kind !== 'start' && <Handle type="target" position={Position.Left}/>}
    <span className={'node-icon kind-' + step.kind}><Icon size={17}/></span>
    <div><strong>{step.label}</strong><small>{agentName || item.label}</small></div>
    {status && <StateBadge status={status}/>}
    {step.kind === 'condition' ? <>
      <Handle type="source" id="yes" position={Position.Right} style={{ top: '34%' }} title="满足"/>
      <Handle type="source" id="no" position={Position.Right} style={{ top: '68%' }} title="不满足"/>
    </> : step.kind !== 'output' && <Handle type="source" position={Position.Right}/>}
  </div>;
}
const nodeTypes = { nexus: CustomNode };
type View = 'design' | 'execution' | 'summary';

export function Workflows() {
  const { workflow, focusedRun, agents, runs, navigate } = useApp();
  const [mode, setMode] = useState<View>(focusedRun ? 'execution' : 'design');
  const [selected, select] = useState<string | null>(null);
  const [nodeMenu, setNodeMenu] = useState(false);
  const [saved, setSaved] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [logsOpen, showLogs] = useState(false);
  const [runChoice, setRunChoice] = useState(focusedRun?.id ?? '');
  const execution = runs.find((run) => run.id === runChoice) ?? focusedRun ?? runs.find((run) => run.graph);
  const graph = mode === 'execution' ? execution?.graph ?? workflow : workflow;
  const editable = mode === 'design';
  const step = graph.nodes.find(({ id }) => id === selected);
  const dark = document.documentElement.dataset.theme === 'dark';

  useEffect(() => {
    if (focusedRun) { setMode('execution'); setRunChoice(focusedRun.id); select(null); }
  }, [focusedRun?.id]);

  function setWorkflow(next: Workflow, modified = true) {
    setDirty(modified);
    useApp.setState({ workflow: next });
  }
  function patchStep(id: string, patch: Partial<NodeSpec>) {
    setWorkflow({ ...workflow, nodes: workflow.nodes.map((node) => node.id === id ? { ...node, ...patch } : node) });
  }

  const nodes = useMemo<FlowNode[]>(() => graph.nodes.map((node) => ({
    id: node.id, type: 'nexus', position: { x: node.x, y: node.y }, selected: selected === node.id,
    data: { step: node, agentName: agentKinds.has(node.kind) ? agents.find((a) => a.id === node.agent)?.name ?? node.agent : undefined,
      status: mode === 'execution' ? execution?.steps.find((step) => step.id === node.id)?.status : undefined },
  })), [graph.nodes, selected, agents, mode, execution]);
  const edges: Edge[] = graph.edges.map((edge) => ({
    ...edge, sourceHandle: edge.branch, label: edge.branch ? (edge.branch === 'yes' ? '满足' : '不满足') : undefined,
    markerEnd: { type: MarkerType.ArrowClosed, color: 'var(--edge)' }, style: { stroke: 'var(--edge)', strokeWidth: 1.3 },
  }));
  const connect = useCallback((connection: Connection) => {
    if (!connection.source || !connection.target || connection.source === connection.target) return;
    const branch = connection.sourceHandle === 'yes' || connection.sourceHandle === 'no' ? connection.sourceHandle : null;
    if (workflow.edges.some((edge) => edge.source === connection.source && edge.target === connection.target && edge.branch === branch)) return;
    setWorkflow({ ...workflow, edges: [...workflow.edges, { id: crypto.randomUUID(), source: connection.source, target: connection.target, branch }] });
  }, [workflow]);

  function add(kind: Kind) {
    const id = crypto.randomUUID();
    setWorkflow({ ...workflow, nodes: [...workflow.nodes, {
      id, kind, label: KINDS[kind].label, x: 290 + (workflow.nodes.length % 3) * 70,
      y: 270 + Math.floor(workflow.nodes.length / 3) * 55, agent: 'codex', model: null,
      permission: 'read-only', effort: 'low', prompt: '',
    }] });
    setNodeMenu(false);
    select(id);
  }
  function deleteStep(id: string) {
    setWorkflow({ ...workflow, nodes: workflow.nodes.filter((node) => node.id !== id),
      edges: workflow.edges.filter((edge) => edge.source !== id && edge.target !== id) });
    select(null);
  }
  async function save() {
    try {
      const response = await window.nexus.api<{ workflow: Workflow }>('saveWorkflow', workflow);
      setWorkflow(response.workflow, false);
      setSaved(true); window.setTimeout(() => setSaved(false), 1600);
    } catch (error) { notify(error); }
  }
  async function transfer(action: 'import' | 'export') {
    try {
      const result = await window.nexus.workflowFile(action, workflow);
      if (result && typeof result === 'object') { setWorkflow(result, false); select(null); }
      if (typeof result === 'string') useApp.setState({ notice: '已导出至 ' + result });
    } catch (error) { notify(error); }
  }
  const showFlow = () => navigate('chat');

  return <section className="workflow-page">
    <PageHeading title="工作流" subtitle="设计节点、设定权限，并查看每一步如何推进。">
      <div className="heading-actions">
        <IconButton title="导入工作流" onClick={() => transfer('import')}><Upload size={17}/></IconButton>
        <IconButton title="导出工作流" onClick={() => transfer('export')}><Download size={17}/></IconButton>
        <button className="primary-button" onClick={save}><Save size={15}/>{saved ? '已保存' : '保存工作流'}</button>
      </div>
    </PageHeading>
    <div className="workflow-toolbar">
      <div className="segmented" aria-label="工作流视图">
        {(['design', 'execution', 'summary'] as View[]).map((view) => <button type="button" key={view} aria-pressed={mode === view}
          onClick={() => { setMode(view); select(null); setNodeMenu(false); }}>
          {({ design: '设计', execution: '执行', summary: '简洁' })[view]}
        </button>)}
      </div>
      <div className="workflow-actions">
        {dirty && <span className="muted">未保存</span>}
        {mode === 'execution' && <select aria-label="选择工作流运行" value={execution?.id ?? ''} onChange={(e) => setRunChoice(e.target.value)}>
          {!execution && <option value="">暂无执行记录</option>}
          {runs.filter((run) => run.graph).map((run) => <option key={run.id} value={run.id}>{run.text.slice(0, 25)}</option>)}
        </select>}
        {editable && <div className="relative">
          <button className="secondary-button" aria-expanded={nodeMenu} onClick={() => setNodeMenu(!nodeMenu)}><Plus size={15}/> 添加节点 <ChevronDown size={13}/></button>
          {nodeMenu && <div className="floating-menu">{Object.entries(KINDS).filter(([kind]) => kind !== 'start').map(([kind, item]) =>
            <button type="button" key={kind} onClick={() => add(kind as Kind)}><item.icon size={15}/>{item.label}</button>)}</div>}
        </div>}
      </div>
    </div>
    {mode === 'summary' ? <div className="workflow-summary">
      <h2>{workflow.name}</h2>
      <div className="summary-steps">{workflow.nodes.map((node, i) => <span key={node.id}>
        {i > 0 && <ArrowRight size={13}/>} <span className="tag">{node.label}</span>
      </span>)}</div>
      <button className="secondary-button" onClick={showFlow}><ArrowLeft size={15}/>返回聊天，选择「工作流」模式</button>
    </div> : <div className="workflow-frame">
      <div className="canvas">
        <ReactFlow key={mode + (execution?.id ?? '')} colorMode={dark ? 'dark' : 'light'} nodes={nodes} edges={edges} nodeTypes={nodeTypes}
          nodesDraggable={editable} nodesConnectable={editable} elementsSelectable={editable} deleteKeyCode={editable ? 'Delete' : null}
          fitView fitViewOptions={{ padding: 0.35, maxZoom: 1.15 }} minZoom={0.25} maxZoom={2}
          onNodeClick={(_event, node) => select(node.id)} onPaneClick={() => select(null)}
          onConnect={editable ? connect : undefined}
          onNodesChange={editable ? (changes) => {
            if (!changes.some((change) => change.type === 'position' || change.type === 'remove')) return;
            const changed = applyNodeChanges(changes, nodes);
            const kept = new Set(changed.map(({ id }) => id));
            setWorkflow({ ...workflow, nodes: changed.map((node) => ({ ...node.data.step, ...node.position })),
              edges: workflow.edges.filter((edge) => kept.has(edge.source) && kept.has(edge.target)) });
          } : undefined}
          onEdgesChange={editable ? (changes) => {
            const removed = new Set(changes.filter((change) => change.type === 'remove').map(({ id }) => id));
            if (removed.size) setWorkflow({ ...workflow, edges: workflow.edges.filter(({ id }) => !removed.has(id)) });
          } : undefined}>
          <Background variant={BackgroundVariant.Dots} color="var(--dots)" gap={19} size={1.2}/>
          <Controls showInteractive={false}/>
        </ReactFlow>
        <div className="flow-name">{graph.name}</div>
        {mode === 'execution' && !execution && <span className="flow-hint">运行工作流后，这里将显示实时状态。</span>}
      </div>
      {step && <aside className="property-sheet" aria-label="节点属性">
        <div className="sheet-heading"><h2>节点属性</h2><IconButton title="关闭节点属性" onClick={() => select(null)}><X size={16}/></IconButton></div>
        {editable ? <div className="form-grid single">
          <label>节点名称<input value={step.label} maxLength={70} onChange={(e) => patchStep(step.id, { label: e.target.value })}/></label>
          {agentKinds.has(step.kind) && <SelectionFields value={step} agents={agents} onChange={(value) => patchStep(step.id, value)}/>}
          {(agentKinds.has(step.kind) || step.kind === 'condition') && <label>{step.kind === 'condition' ? '上游文本包含' : '节点指令'}
            <textarea rows={4} maxLength={2400} value={step.prompt} onChange={(e) => patchStep(step.id, { prompt: e.target.value })}/>
          </label>}
          {step.kind === 'condition' && <p className="field-help">右侧上方出口是「满足」，下方是「不满足」。</p>}
          {step.kind !== 'start' && <button className="secondary-button danger" onClick={() => deleteStep(step.id)}>删除节点</button>}
        </div> : <ExecutionStep run={execution} id={step.id}/>}
      </aside>}
    </div>}
    {mode === 'design' && <div className="workflow-bottom">
      <label>工作流名称<input aria-label="工作流名称" maxLength={100} value={workflow.name} onChange={(e) => setWorkflow({ ...workflow, name: e.target.value })}/></label>
      <button className="text-button" onClick={() => { setWorkflow(structuredClone(initialWorkflow)); select(null); }}><Check size={14}/>载入默认模板</button>
    </div>}
    {mode === 'execution' && execution && <div className="run-drawer">
      <Approval key={execution.approval?.approval_id} run={execution}/>
      <details open={logsOpen} onToggle={(event) => showLogs(event.currentTarget.open)}>
        <summary><ChevronDown size={15}/>运行摘要 <StateBadge status={execution.status}/></summary>
        {execution.error && <p className="error-message">{execution.error}</p>}
        {execution.steps.map((item) => <StepDetails key={item.id} step={item}/>)}
      </details>
    </div>}
  </section>;
}
function ExecutionStep({ run, id }: { run?: Run; id: string }) {
  const step = run?.steps.find((entry) => entry.id === id);
  return step ? <StepDetails step={step}/> : <Disclosure label="执行详情">此节点暂无执行记录。</Disclosure>;
}
