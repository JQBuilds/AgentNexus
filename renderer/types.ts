export type Theme = 'light' | 'dark' | 'system';
export type Page = 'observe' | 'live' | 'search' | 'chat' | 'workflow' | 'agents' | 'projects' | 'skills' | 'artifacts' | 'history' | 'usage' | 'settings';
export type AgentId = string;
export type Provider = 'codex' | 'deepseek' | 'claude' | 'antigravity';
export type Mode = 'direct' | 'auto' | 'workflow';
export type AgentProfile = {
  id: AgentId; name: string; provider: Provider; protocol: 'app-server' | 'acp' | 'messages-api' | 'python-sdk';
  default_role: 'planner' | 'executor' | 'reviewer'; enabled: boolean; executable: string;
  model: string | null; effort: Effort; permission: Permission;
};
export type Effort = 'low' | 'medium' | 'high' | 'xhigh';
export type Permission = 'read-only' | 'workspace-write';
export type Kind = 'start' | 'planner' | 'executor' | 'reviewer' | 'condition' | 'approval' | 'output';
export type Status = 'pending' | 'queued' | 'running' | 'waiting_approval' | 'completed' | 'failed' | 'cancelled';
export type Configuration = {
  agent: AgentId; model: string | null; effort: Effort; permission: Permission;
  max_calls: number; max_seconds: number; max_tokens: number; context_chars: number;
  max_reworks: number; planner_agent: AgentId | null; reviewer_agent: AgentId | null;
};
export type Model = { id: string; display_name: string; supported_reasoning_efforts: string[] };
export type Agent = AgentProfile & {
  role: string; protocol_label: string; status: 'connected' | 'unconfigured' | 'unavailable' | 'needs_auth' | 'disabled' | 'mock';
  models: Model[]; capabilities: string[]; has_credential: boolean; billed: boolean; problem: string;
};
export type Quota = { primary?: { used_percent?: number }; balance?: { currency: string; total_balance: string }[] };
export type TaskHandoff = {
  task_id: string; objective: string; assigned_agent: string; allowed_files: string[]; acceptance_criteria: string[];
  expected_outputs: string[];
};
export type NodeSpec = { id: string; label: string; kind: Kind; x: number; y: number; prompt: string }
  & Pick<Configuration, 'agent' | 'model' | 'effort' | 'permission'>;
export type Link = { id: string; source: string; target: string; branch: 'yes' | 'no' | null };
export type Workflow = { name: string; nodes: NodeSpec[]; edges: Link[] };
export type StepRun = {
  id: string; label: string; role: Kind; agent: string; status: Status; model?: string; requested_model?: string; effort?: Effort;
  tools: string[]; files: (string | { path: string; status?: string })[]; tokens?: number; context_tokens?: number;
  started?: number; ended?: number; skipped?: boolean; tests?: string[]; description?: string; approval_note?: string;
  diff_stat?: string; diff?: string; error?: string; attempt?: number; handoff?: TaskHandoff;
  plan?: TaskHandoff[]; review?: { passed: boolean; summary: string }; result?: { summary: string; test_results: string[] };
};
export type Run = {
  id: string; revision?: number; conversation: string; text: string; mode: Mode; workspace: string;
  status: Status; started: number; ended?: number; answer: string; error?: string;
  attachments: string[]; steps: StepRun[]; mock: boolean; approval?: { step: string; step_id: string; approval_id: string; kind: string; reason: string; details: string[] };
  graph?: Workflow; budget?: { calls: number; reworks: number; tokens: number | null; cost: number | null; usage_complete?: boolean };
};
export type Attachment = { name: string; text: string };
export type Preferences = { theme: Theme; sidebar: boolean };
export type StateResponse = { runs: Run[]; workspace: string; output: string; mock: boolean };
export type ObservationSession = [string, string, number];
export type ObservationEvent = {
  seq: number;
  event_id: string;
  event_type: string;
  timestamp: string;
  project_id?: string | null;
  collaboration_session_id?: string;
  iteration_id: string | null;
  task_id: string | null;
  parent_task_id: string | null;
  correlation_id?: string | null;
  source_agent: string | null;
  target_agent: string | null;
  role: string | null;
  model: string | null;
  reasoning_effort: string | null;
  status: string | null;
  summary: string;
  source: string;
  payload: Record<string, unknown> | null;
};
export type ObservationSourceStatus = {
  path: string;
  exists: boolean;
  size: number;
  updated_at: string | null;
};
export type ObservationActiveTask = {
  session_id: string | null;
  task_id: string | null;
  iteration_id: string | null;
  source_agent: string;
  model: string | null;
  reasoning_effort: string | null;
  started_at: string | null;
  summary: string;
};
export type ObservationStatus = {
  backend_ok: boolean;
  mock: boolean;
  sources: ObservationSourceStatus[];
  session_count: number;
  event_count: number;
  last_event_at: string | null;
  antigravity_last_at: string | null;
  codex_last_at: string | null;
  active_task: ObservationActiveTask | null;
  codex_runtime: 'unknown' | 'available' | 'unavailable' | 'mock';
};
export type Action = 'collaboration' | 'observationStatus' | 'state' | 'agents' | 'usage' | 'workflow' | 'saveWorkflow' | 'runs' | 'skills' | 'artifacts' | 'preview' | 'cancel' | 'approval' | 'saveArtifact' | 'saveAgent' | 'refreshAgents' | 'agentUsage';

declare global {
  interface Window {
    nexus: {
      api: <T>(action: Action, payload?: unknown) => Promise<T>;
      preferences: (next?: Preferences) => Promise<Preferences>;
      window: (action: 'minimize' | 'maximize' | 'close') => Promise<void>;
      saveCredential: (id: string, key: string) => Promise<{ configured: boolean }>;
      pickAgentExecutable: (provider: Provider) => Promise<string | null>;
      pickWorkspace: () => Promise<string | null>;
      pickAttachments: () => Promise<Attachment[]>;
      workflowFile: (action: 'import' | 'export', workflow?: Workflow) => Promise<Workflow | string | null>;
      copy: (text: string) => Promise<void>;
      onRun: (listener: (run: Run) => void) => () => void;
      onAction: (listener: (action: 'new' | 'sidebar') => void) => () => void;
    };
  }
}
