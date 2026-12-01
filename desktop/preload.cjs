const { contextBridge, ipcRenderer } = require('electron');

const invoke = (channel) => (...args) => ipcRenderer.invoke(channel, ...args);
contextBridge.exposeInMainWorld('nexus', {
  api: invoke('nexus:api'),
  preferences: invoke('nexus:preferences'),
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
});
