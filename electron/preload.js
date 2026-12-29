const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  saveProject: (payload) => ipcRenderer.invoke('project:save', payload),
  openProject: () => ipcRenderer.invoke('project:open'),
  saveContract: (payload) => ipcRenderer.invoke('contract:save', payload),
  openContract: () => ipcRenderer.invoke('contract:open'),
  exportExcel: (payload) => ipcRenderer.invoke('export:excel', payload),
  printPdf: () => ipcRenderer.invoke('print:pdf'),

  dbLoadState: () => ipcRenderer.invoke('db:load'),
  dbSaveState: (state) => ipcRenderer.invoke('db:save', state),
  dbSaveContract: (contract) => ipcRenderer.invoke('db:save-contract', contract),
  dbDeleteContract: (id) => ipcRenderer.invoke('db:delete-contract', id),
  dbListContracts: (options) => ipcRenderer.invoke('db:list-contracts', options),
  dbListIndicators: (options) => ipcRenderer.invoke('db:list-indicators', options),
  dbGetIndicator: (key) => ipcRenderer.invoke('db:get-indicator', key),
  dbObservations: (key, options) => ipcRenderer.invoke('db:observations', { key, options }),
  dbAuditLogs: (options) => ipcRenderer.invoke('db:audit-logs', options),
  dbInfo: () => ipcRenderer.invoke('db:info'),
  dbPath: () => ipcRenderer.invoke('db:path'),
  dbChangePath: (state) => ipcRenderer.invoke('db:change-path', state),
  dbBackup: () => ipcRenderer.invoke('db:backup'),
  dbRestore: () => ipcRenderer.invoke('db:restore'),
  dbReveal: () => ipcRenderer.invoke('db:reveal'),
  onDbChanged: (callback) => {
    const listener = (event, payload) => { if (typeof callback === 'function') callback(payload); };
    ipcRenderer.on('db:changed', listener);
    return () => ipcRenderer.removeListener('db:changed', listener);
  }
});
