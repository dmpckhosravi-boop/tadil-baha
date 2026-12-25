const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  saveProject: (payload) => ipcRenderer.invoke('project:save', payload),
  openProject: () => ipcRenderer.invoke('project:open'),
  exportExcel: (payload) => ipcRenderer.invoke('export:excel', payload),
  printPdf: () => ipcRenderer.invoke('print:pdf')
});
