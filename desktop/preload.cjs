const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);

contextBridge.exposeInMainWorld('nexus', {
  api: invoke('nexus:api'),
  preferences: invoke('nexus:preferences'),
  appInfo: invoke('nexus:app-info'),
  restartBackend: invoke('nexus:restart-backend'),
  pathsGet: invoke('nexus:paths-get'),
  pathsOpen: invoke('nexus:paths-open'),
  pathsPick: invoke('nexus:paths-pick'),
  pathsUpdate: invoke('nexus:paths-update'),
  mcpDiagnostics: invoke('nexus:mcp-diagnostics'),
  testNotification: invoke('nexus:notifications-test'),
  configExport: invoke('nexus:config-export'),
  configPickImport: invoke('nexus:config-pick-import'),
  configValidateImport: invoke('nexus:config-validate-import'),
  configApplyImport: invoke('nexus:config-apply-import'),
  updatesCheck: invoke('nexus:updates-check'),
  updatesDownload: invoke('nexus:updates-download'),
  updatesPickVerify: invoke('nexus:updates-pick-verify'),
  updatesApply: invoke('nexus:updates-apply'),
  updatesLaunchInstaller: invoke('nexus:updates-launch-installer'),
  updatesStatus: invoke('nexus:updates-status'),
  updatesRollback: invoke('nexus:updates-rollback'),
  openExternalRelease: invoke('nexus:open-external-release'),
  historySaveExport: invoke('nexus:history-save-export'),
  saveCredential: invoke('nexus:credentials'),
  pickAgentExecutable: invoke('nexus:agent-executable'),
  window: invoke('nexus:window'),
  pickWorkspace: invoke('nexus:workspace'),
  pickAttachments: invoke('nexus:attachments'),
  workflowFile: invoke('nexus:workflow-file'),
  copy: invoke('nexus:copy'),
  onRun(listener) {
    const wrapped = (_event, run) => listener(run);
    ipcRenderer.on('nexus:run', wrapped);
    return () => ipcRenderer.removeListener('nexus:run', wrapped);
  },
  onAction(listener) {
    const wrapped = (_event, action) => listener(action);
    ipcRenderer.on('nexus:action', wrapped);
    return () => ipcRenderer.removeListener('nexus:action', wrapped);
  },
  onNavigate(listener) {
    const wrapped = (_event, target) => listener(target);
    ipcRenderer.on('nexus:navigate', wrapped);
    return () => ipcRenderer.removeListener('nexus:navigate', wrapped);
  },
  onBackendStatus(listener) {
    const wrapped = (_event, status) => listener(status);
    ipcRenderer.on('nexus:backend-status', wrapped);
    return () => ipcRenderer.removeListener('nexus:backend-status', wrapped);
  },
  onUpdateProgress(listener) {
    const wrapped = (_event, progress) => listener(progress);
    ipcRenderer.on('nexus:update-progress', wrapped);
    return () => ipcRenderer.removeListener('nexus:update-progress', wrapped);
  },
});
