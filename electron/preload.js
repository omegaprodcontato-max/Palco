const { contextBridge, ipcRenderer } = require('electron');
contextBridge.exposeInMainWorld('palcoNative', {
  platform: process.platform,
  displays: () => ipcRenderer.invoke('displays'),
  openAudience: (o) => ipcRenderer.invoke('openAudience', o),
  closeAudience: () => ipcRenderer.invoke('closeAudience'),
  identify: () => ipcRenderer.invoke('identify'),
  onDisplaysChanged: (cb) => ipcRenderer.on('displaysChanged', () => cb()),
  onOpenFile: (cb) => ipcRenderer.on('openFile', (_e, p) => cb(p)),
});
