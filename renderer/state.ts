import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type {
  Agent, Configuration, ObservationSession, ObservationStatus, Page, Preferences, Run, Workflow,
} from './types';

const defaults: Configuration = {
  agent: 'codex', model: null, effort: 'low', permission: 'read-only',
  max_calls: 3, max_seconds: 600, max_tokens: 12000, context_chars: 5000,
  max_reworks: 0, planner_agent: null, reviewer_agent: null,
};

export const initialWorkflow: Workflow = {
  name: '单 Agent 工作流',
  nodes: [
    { id: 'start', kind: 'start', label: '开始', x: 40, y: 150, agent: 'codex', model: null, effort: 'low', permission: 'read-only', prompt: '' },
    { id: 'executor', kind: 'executor', label: '执行任务', x: 290, y: 150, agent: 'codex', model: null, effort: 'low', permission: 'read-only', prompt: '' },
    { id: 'output', kind: 'output', label: '汇总输出', x: 540, y: 150, agent: 'codex', model: null, effort: 'low', permission: 'read-only', prompt: '' },
  ],
  edges: [
    { id: 'start-executor', source: 'start', target: 'executor', branch: null },
    { id: 'executor-output', source: 'executor', target: 'output', branch: null },
  ],
};

export const useConfiguration = create<{ config: Configuration; patch: (patch: Partial<Configuration>) => void }>()(
  persist(
    (set) => ({ config: defaults, patch: (patch) => set((s) => ({ config: { ...s.config, ...patch } })) }),
    {
      name: 'agent-nexus.chat-configuration', partialize: ({ config }) => ({ config }),
      merge: (saved, current) => ({ ...current, config: { ...defaults, ...(saved as { config?: Configuration })?.config } }),
    },
  ),
);

type Store = {
  page: Page; conversation: string; runs: Run[]; agents: Agent[]; agentProblem: boolean;
  preferences: Preferences; workspace: string; output: string; mock: boolean; online: boolean;
  workflow: Workflow; focusedRun: Run | null; notice: string;
  observedSessions: ObservationSession[]; observationStatus: ObservationStatus | null;
  activeSessionId: string;
  updateRun: (run: Run) => void; navigate: (page: Page) => void; newChat: () => void;
  selectSession: (sessionId: string) => void;
};
export const useApp = create<Store>((set) => ({
  page: 'observe', conversation: crypto.randomUUID(), runs: [], agents: [], agentProblem: false,
  preferences: { theme: 'system', sidebar: true }, workspace: '', output: '', mock: false, online: false,
  workflow: initialWorkflow, focusedRun: null, notice: '',
  observedSessions: [], observationStatus: null,
  activeSessionId: typeof sessionStorage !== 'undefined' ? (sessionStorage.getItem('nexus.collaboration') || '') : '',
  navigate: (page) => set({ page, ...(page === 'workflow' ? { focusedRun: null } : {}) }),
  newChat: () => set({ page: 'chat', conversation: crypto.randomUUID() }),
  selectSession: (sessionId) => {
    try {
      if (sessionId) sessionStorage.setItem('nexus.collaboration', sessionId);
      else sessionStorage.removeItem('nexus.collaboration');
    } catch {}
    set({ activeSessionId: sessionId });
  },
  updateRun: (run) => set((s) => {
    const existing = s.runs.find(({ id }) => id === run.id);
    if ((existing?.revision ?? -1) > (run.revision ?? 0)) return s;
    return {
      runs: [run, ...s.runs.filter(({ id }) => id !== run.id)].sort((a, b) => b.started - a.started).slice(0, 100),
      focusedRun: s.focusedRun?.id === run.id ? run : s.focusedRun,
    };
  }),
}));

export function notify(error: unknown) {
  const message = error instanceof Error ? error.message.split('Error: ').at(-1) : String(error);
  useApp.setState({ notice: message || '操作失败。' });
}
let observationInFlight = false;
export async function refreshObservation() {
  if (!window.nexus || observationInFlight) return;
  observationInFlight = true;
  try {
    const [sessions, status] = await Promise.all([
      window.nexus.api<ObservationSession[]>('collaboration', {}),
      window.nexus.api<ObservationStatus>('observationStatus'),
    ]);
    useApp.setState({ observedSessions: sessions, observationStatus: status, online: true });
  } catch {
    // Keep existing snapshot silently; backend state error is surfaced by startup call.
  } finally {
    observationInFlight = false;
  }
}
export async function loadAgents(refresh = false) {
  try {
    useApp.setState({ agents: await window.nexus.api<Agent[]>(refresh ? 'refreshAgents' : 'agents'), agentProblem: false });
    void refreshObservation();
  } catch (error) {
    useApp.setState({ agentProblem: true });
    notify(error);
  }
}

export async function updatePreferences(next: Preferences) {
  try {
    useApp.setState({ preferences: await window.nexus.preferences(next) });
  } catch (error) {
    notify(error);
  }
}
