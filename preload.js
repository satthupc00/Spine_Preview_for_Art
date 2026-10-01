const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  openDialog: () => ipcRenderer.invoke('open-dialog'),
  readText: (p) => ipcRenderer.invoke('read-text', p),
  readBytes: (p) => ipcRenderer.invoke('read-bytes', p),
  exists: (p) => ipcRenderer.invoke('exists', p),
  isDir: (p) => ipcRenderer.invoke('is-dir', p),
  listImages: (dir) => ipcRenderer.invoke('list-images', dir),
  watch: (dir) => ipcRenderer.invoke('watch', dir),
  onFsChanged: (cb) => ipcRenderer.on('fs-changed', (e, p) => cb(p)),
  getSettings: () => ipcRenderer.invoke('settings-get'),
  setSettings: (s) => ipcRenderer.invoke('settings-set', s),
  pathForFile: (file) => webUtils.getPathForFile(file),
  sep: process.platform === 'win32' ? '\\' : '/'
});
