// Safe bridge between the control window's page and the main process.
const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('rivermind', {
  listWindows: () => ipcRenderer.invoke('list-windows'),
  track: (id) => ipcRenderer.invoke('track', id),
  untrack: () => ipcRenderer.invoke('untrack'),
  getStatus: () => ipcRenderer.invoke('get-status'),
  onStatus: (cb) => ipcRenderer.on('status', (_e, s) => cb(s)),
});
