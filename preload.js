const { contextBridge, ipcRenderer, webUtils } = require('electron');

contextBridge.exposeInMainWorld('api', {
  openDialog: () => ipcRenderer.invoke('open-dialog'),
  readText: (p) => ipcRenderer.invoke('read-text', p),
  readBytes: (p) => ipcRenderer.invoke('read-bytes', p),
  exists: (p) => ipcRenderer.invoke('exists', p),
  isDir: (p) => ipcRenderer.invoke('is-dir', p),
  listImages: (dir) => ipcRenderer.invoke('list-images', dir),
  watch: (dirs) => ipcRenderer.invoke('watch', dirs),
  onFsChanged: (cb) => ipcRenderer.on('fs-changed', (e, p) => cb(p)),
  getSettings: () => ipcRenderer.invoke('settings-get'),
  setSettings: (s) => ipcRenderer.invoke('settings-set', s),
  baseline: (files) => ipcRenderer.invoke('baseline', files),
  checkEdited: (items) => ipcRenderer.invoke('check-edited', items),
  psScript: () => ipcRenderer.invoke('ps-script'),
  exportPsd: (opts) => ipcRenderer.invoke('export-psd', opts),
  exportEdit: (jobs) => ipcRenderer.invoke('export-edit', jobs),
  openPath: (p) => ipcRenderer.invoke('open-path', p),
  appStart: () => ipcRenderer.invoke('app-start'),
  showInFolder: (p) => ipcRenderer.invoke('show-in-folder', p),
  pathForFile: (file) => webUtils.getPathForFile(file),
  appVersion: () => ipcRenderer.invoke('app-version'),
  whatsNew: () => ipcRenderer.invoke('whats-new'),
  updCheck: () => ipcRenderer.invoke('upd-check'),
  updDownload: () => ipcRenderer.invoke('upd-download'),
  updInstall: () => ipcRenderer.invoke('upd-install'),
  onUpdStatus: (cb) => ipcRenderer.on('upd-status', (e, s) => cb(s)),
  sep: process.platform === 'win32' ? '\\' : '/'
});

// Key kích hoạt + bảng Admin (xử lý ở license.js trong main process)
const LIC_CHANNELS = new Set(['license-check', 'license-activate', 'admin-status', 'admin-login', 'admin-logout', 'admin-list',
  'admin-add', 'admin-set-max', 'admin-remove-device', 'admin-seats-on', 'admin-set-active', 'admin-remove', 'admin-regenerate', 'admin-copy']);
contextBridge.exposeInMainWorld('lic', {
  call: async (channel, ...args) => {
    if (!LIC_CHANNELS.has(channel)) throw new Error('Không hỗ trợ: ' + channel);
    const res = await ipcRenderer.invoke(channel, ...args);
    if (res && res.error) throw new Error(res.error);
    return res ? res.result : null;
  },
  onStatus: (cb) => ipcRenderer.on('license-status', (e, s) => cb(s))
});
