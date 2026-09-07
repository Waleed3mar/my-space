const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  // Add any needed API here
  versions: process.versions,
  closeWindow: () => ipcRenderer.send('window:close'),
});
