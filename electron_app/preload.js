const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('electronAPI', {
  versions: process.versions,
  windowControls: {
    minimize: () => ipcRenderer.invoke('window:minimize'),
    toggleMaximize: () => ipcRenderer.invoke('window:toggle-maximize'),
    isMaximized: () => ipcRenderer.invoke('window:is-maximized'),
    close: () => ipcRenderer.invoke('window:close'),
    onMaximizedChange: (callback) => {
      const listener = (_event, value) => callback(Boolean(value));
      ipcRenderer.on('window:maximized-state', listener);
      return () => ipcRenderer.removeListener('window:maximized-state', listener);
    },
  },
  setAppIcon: (variant) => ipcRenderer.invoke('app:set-icon', variant),
  selectFolder: () => ipcRenderer.invoke('app:select-folder'),
  sync: {
    getDesktopTransport: () => ipcRenderer.invoke('sync:get-desktop-transport'),
    retryUsbTunnel: () => ipcRenderer.invoke('sync:retry-usb-tunnel'),
  },
});
