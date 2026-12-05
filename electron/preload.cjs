const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('luch', {
  isElectron: true,
  platform: process.platform,
  versions: {
    electron: process.versions.electron,
    chrome: process.versions.chrome,
  },
  saveText: (options) => ipcRenderer.invoke('file:saveText', options),
  writeText: (options) => ipcRenderer.invoke('file:writeText', options),
  openText: (options) => ipcRenderer.invoke('file:openText', options),
  openBinary: (options) => ipcRenderer.invoke('file:openBinary', options),
  openImage: () => ipcRenderer.invoke('file:openImage'),
  readPath: (filePath) => ipcRenderer.invoke('file:readPath', filePath),
  onMenu: (callback) => {
    const handler = (_event, payload) => callback(payload);
    ipcRenderer.on('menu:action', handler);
    return () => ipcRenderer.removeListener('menu:action', handler);
  },
});
