export type Theme = 'light' | 'dark' | 'system';
export type Page = 'observe' | 'live' | 'search' | 'chat' | 'workflow' | 'agents' | 'projects' | 'skills' | 'artifacts' | 'history' | 'usage' | 'settings';
export type SettingsTab = 'general' | 'appearance' | 'storage' | 'agents-mcp' | 'notifications' | 'data-backup' | 'about';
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
export type NotificationCategories = {
  codexCompleted: boolean;
  codexFailed: boolean;
  reviewSubmitted: boolean;
  approvalRequired: boolean;
  sessionCompleted: boolean;
  updateAvailable: boolean;
};
export type NotificationPreferences = {
  enabled: boolean;
  backgroundOnly: boolean;
  privacyMode: boolean;
  categories: NotificationCategories;
};
export type Preferences = {
  theme: Theme;
  sidebar: boolean;
  sidebarWidth: number;
  language: 'zh-CN' | 'en-US';
  startupBehavior: 'open' | 'minimized';
  defaultHome: 'observe' | 'live' | 'projects';
  closeAction: 'exit' | 'tray';
  trayEnabled: boolean;
  launchAtLogin: boolean;
  autoCheckUpdates: boolean;
  fontSize: 'compact' | 'default' | 'comfortable';
  density: 'compact' | 'comfortable';
  rememberBounds: boolean;
  notifications: NotificationPreferences;
};
export type PreferencesPatch = Partial<Omit<Preferences, 'notifications'>> & {
  notifications?: Partial<Omit<NotificationPreferences, 'categories'>> & {
    categories?: Partial<NotificationCategories>;
  };
  resetBounds?: boolean;
};
export type PathsConfig = {
  root: string;
  data: string;
  workspace: string;
  output: string;
  logs: string;
  backups: string;
  temp: string;
  releases: string;
  skills: string;
  isTest: boolean;
};
export type PathKey = 'workspace' | 'output' | 'data' | 'logs' | 'backups' | 'temp' | 'skills' | 'releases';
export type AppInfo = {
  name: string;
  version: string;
  buildDate: string;
  gitCommit: string;
  isPackaged: boolean;
  installPath: string;
  dataPath: string;
  platform: string;
  arch: string;
  electronVersion: string;
  signed: boolean;
  signatureNote: string;
  license: string;
  thirdPartyComponents: { name: string; license: string; role: string }[];
  releaseNotes: string;
  backendOnline: boolean;
  backendPid: number | null;
  launchError: string;
};
export type SystemSummary = {
  version: string;
  paths: Record<string, string>;
  database: {
    path: string;
    size: number;
    session_count: number;
    event_count: number;
    run_count: number;
    last_event_at: string | null;
  };
  logs: { name: string; size: number; modified: number }[];
  temp: {
    count: number;
    total_size: number;
    items: { name: string; is_dir: boolean; size: number; modified: number }[];
  };
};
export type McpDiagnostics = {
  configPath: string;
  configExists: boolean;
  configured: boolean;
  servers: {
    name: string;
    scriptPath: string;
    scriptExists: boolean;
    collaborationFile: string;
    telemetryFile: string;
  }[];
  error: string;
  expectedCollaborationFile: string;
};
export type ConfigDiffItem = {
  section: string;
  key: string;
  current: unknown;
  next: unknown;
};
export type ConfigImportPreview = {
  filePath: string;
  valid: boolean;
  diffs: ConfigDiffItem[];
  appVersion: string;
  exportedAt: string;
  document: Record<string, unknown>;
};
export type LocalReleaseEntry = {
  version: string;
  tag: string;
  installerName: string;
  installerPath: string;
  size: number;
  hasChecksums: boolean;
  hasNotes: boolean;
  isNewer: boolean;
  isCurrent?: boolean;
  canRollback?: boolean;
};
export type RemoteReleaseEntry = {
  version: string;
  tag: string;
  publishedAt: string;
  htmlUrl: string;
  releaseNotes: string;
  installerName: string;
  installerUrl: string;
  size: number;
  expectedSha256: string | null;
  expectedSha512: string | null;
  hasSha256Sums: boolean;
  hasLatestYml: boolean;
  rawSha256Text?: string;
  rawLatestYmlText?: string;
  minDbSchema: number;
  targetDbSchema: number;
  isNewer: boolean;
};
export type DbCompatibility = {
  compatible: boolean;
  integrity_ok: boolean;
  current_schema: number;
  min_schema: number;
  target_schema: number;
  reason: string;
};
export type UpdateTransaction = {
  status: 'installing' | 'completed' | 'failed' | 'rolled_back';
  fromVersion: string;
  toVersion: string;
  installerPath: string;
  rollbackInstallerPath?: string;
  dataBackupPath?: string;
  startedAt?: string;
  completedAt?: string;
  failedAt?: string;
  failureReason?: string;
  rollbackAvailable?: boolean;
};
export type UpdateCheckResult = {
  currentVersion: string;
  remoteChannelConfigured: boolean;
  provider?: string;
  repo?: string;
  repoUrl?: string;
  remoteStatus: string;
  onlineCheckOk: boolean;
  onlineError: string;
  remoteLatest: RemoteReleaseEntry | null;
  releasesDir: string;
  localReleases: LocalReleaseEntry[];
  availableUpdate: ({ source: 'github' } & RemoteReleaseEntry) | ({ source: 'local' } & LocalReleaseEntry) | null;
  checkedAt: string;
};
export type VerifiedInstaller = {
  path: string;
  fileName: string;
  size: number;
  detectedVersion: string | null;
  sha256: string;
  expectedSha256: string | null;
  checksumFileFound: boolean;
  checksumMatched: boolean | null;
  sha512?: string;
  expectedSha512?: string | null;
  sha512Matched?: boolean | null;
  signed: boolean;
  authenticodeStatus?: string;
  signerSubject?: string;
  signatureNote: string;
  minDbSchema?: number;
  targetDbSchema?: number;
  source?: 'github' | 'local';
  dbCompatibility?: DbCompatibility;
};
export type UpdateProgress = { transferred: number; total: number; percent: number | null };
export type StateResponse = { runs: Run[]; workspace: string; output: string; mock: boolean; version?: string };
export type ObservationSession = [string, string, number, host?: string, workspaceName?: string | null];
export type SshSourceConfig = {
  host: string;
  remote_path: string;
  enabled: boolean;
  label?: string | null;
};
export type RemoteSourceStatus = SshSourceConfig & {
  status: 'connected' | 'waiting' | 'offline' | 'disabled';
  exists: boolean;
  size: number;
  updated_at: string | null;
  error: string | null;
};
export type ObservationEvent = {
  seq: number;
  event_id: string;
  event_type: string;
  timestamp: string;
  project_id?: string | null;
  collaboration_session_id?: string;
  host?: string;
  workspace_name?: string | null;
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
  remote_sources?: RemoteSourceStatus[];
  session_count: number;
  event_count: number;
  last_event_at: string | null;
  antigravity_last_at: string | null;
  codex_last_at: string | null;
  active_task: ObservationActiveTask | null;
  codex_runtime: 'unknown' | 'available' | 'unavailable' | 'mock';
};
export type Action =
  | 'health' | 'collaboration' | 'observationStatus' | 'state' | 'agents' | 'usage'
  | 'workflow' | 'saveWorkflow' | 'runs' | 'skills' | 'artifacts' | 'preview'
  | 'cancel' | 'approval' | 'saveArtifact' | 'saveAgent' | 'refreshAgents' | 'agentUsage'
  | 'sshHosts' | 'sshSources' | 'saveSshSources' | 'testSshSource'
  | 'systemSummary' | 'systemBackup' | 'historyExport' | 'tempItems' | 'cleanTemp' | 'configExport';

export type NavigateTarget = { page?: Page; sessionId?: string; tab?: SettingsTab; conversation?: string };

declare global {
  interface Window {
    nexus: {
      api: <T>(action: Action, payload?: unknown) => Promise<T>;
      preferences: (next?: PreferencesPatch) => Promise<Preferences>;
      appInfo: () => Promise<AppInfo>;
      restartBackend: () => Promise<{ online: boolean; error: string; pid: number | null }>;
      pathsGet: () => Promise<PathsConfig>;
      pathsOpen: (key: PathKey | 'root') => Promise<{ opened: string }>;
      pathsPick: (key: PathKey) => Promise<string | null>;
      pathsUpdate: (payload: { key: PathKey; value: string; confirmed?: boolean }) => Promise<{
        updated: boolean; key: PathKey; path: string; restartRequired: boolean; backup?: { path: string } | null;
      }>;
      mcpDiagnostics: () => Promise<McpDiagnostics>;
      testNotification: () => Promise<{ supported: boolean; shown: boolean }>;
      configExport: (options?: { dryRun?: boolean }) => Promise<{ path?: string; schema_version?: number; document?: Record<string, unknown> } | null>;
      configPickImport: () => Promise<ConfigImportPreview | null>;
      configValidateImport: (doc: Record<string, unknown>) => Promise<{ valid: boolean; diffs: ConfigDiffItem[] }>;
      configApplyImport: (doc: Record<string, unknown>) => Promise<{ applied: boolean; backupPath: string; changes: number; preferences: Preferences }>;
      updatesCheck: (options?: { online?: boolean; mockApiUrl?: string }) => Promise<UpdateCheckResult>;
      updatesDownload: (release: RemoteReleaseEntry) => Promise<VerifiedInstaller>;
      updatesPickVerify: (directPath?: string) => Promise<VerifiedInstaller | null>;
      updatesApply: (payload: { filePath: string; targetVersion?: string; dryRun?: boolean }) => Promise<{
        launched: boolean; path: string; backupPath: string; rollbackInstallerPath: string; transaction: UpdateTransaction;
      }>;
      updatesLaunchInstaller: (filePath: string) => Promise<{ launched: boolean; path: string }>;
      updatesStatus: () => Promise<{ repo: string; repoUrl: string; transaction: UpdateTransaction | null; localReleases: LocalReleaseEntry[] }>;
      updatesRollback: (payload: { installerPath: string; restoreDataBackup?: boolean; dryRun?: boolean }) => Promise<{
        launched: boolean; path: string; safetyBackupPath: string; restoredDataFrom: string; transaction: UpdateTransaction;
      }>;
      openExternalRelease: (url?: string) => Promise<{ opened: string }>;
      historySaveExport: () => Promise<{ path: string; session_count: number } | null>;
      window: (action: 'minimize' | 'maximize' | 'close' | 'quit') => Promise<void>;
      saveCredential: (id: string, key: string) => Promise<{ configured: boolean }>;
      pickAgentExecutable: (provider: Provider) => Promise<string | null>;
      pickWorkspace: () => Promise<string | null>;
      pickAttachments: () => Promise<Attachment[]>;
      workflowFile: (action: 'import' | 'export', workflow?: Workflow) => Promise<Workflow | string | null>;
      copy: (text: string) => Promise<void>;
      onRun: (listener: (run: Run) => void) => () => void;
      onAction: (listener: (action: 'new' | 'sidebar' | 'settings' | 'back' | 'forward') => void) => () => void;
      onNavigate: (listener: (target: NavigateTarget) => void) => () => void;
      onBackendStatus: (listener: (status: { online: boolean; error: string; pid: number | null }) => void) => () => void;
      onUpdateProgress: (listener: (progress: UpdateProgress) => void) => () => void;
    };
  }
}
