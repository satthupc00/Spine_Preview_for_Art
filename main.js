// Mondiro Spine Preview for Art - main process
const { app, BrowserWindow, ipcMain, dialog, shell } = require('electron');
const path = require('path');
const fs = require('fs');

const HEADER_H = 58;   // chiều cao header = chiều cao vùng 3 nút cửa sổ Windows
const EDIT_DIR = 'Edit';   // thư mục con trong images để xuất file đã sửa
const APP_START = Date.now();   // mốc tính file "đã sửa kể từ lúc mở app"

const SETTINGS_FILE = path.join(app.getPath('userData'), 'settings.json');
let settings = {};
try { settings = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); } catch (e) { settings = {}; }
function saveSettings() {
  try { fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2)); } catch (e) {}
}

let win = null;
const watchers = new Map();   // thư mục -> fs.FSWatcher

function createWindow() {
  const b = settings.bounds || { width: 1280, height: 800 };
  win = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height,
    minWidth: 1240, minHeight: 600,
    backgroundColor: '#1F2126',
    title: 'Mondiro Spine Preview for Art',
    icon: path.join(__dirname, 'build', 'icon.png'),
    titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#1F2126', symbolColor: '#FFFFFF', height: HEADER_H },
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  win.setMenuBarVisibility(false);
  if (settings.maximized) win.maximize();
  win.loadFile('index.html');

  win.on('close', () => {
    settings.maximized = win.isMaximized();
    if (!win.isMaximized() && !win.isMinimized()) settings.bounds = win.getBounds();
    saveSettings();
  });
  win.on('closed', () => { win = null; stopAllWatch(); });
}

function stopAllWatch() {
  for (const w of watchers.values()) { try { w.close(); } catch (e) {} }
  watchers.clear();
}

ipcMain.handle('open-dialog', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Chọn file Spine .json (chọn được nhiều file)',
    defaultPath: settings.ui && settings.ui.lastDir ? settings.ui.lastDir : undefined,
    properties: ['openFile', 'multiSelections'],
    filters: [{ name: 'Spine JSON', extensions: ['json'] }]
  });
  return r.canceled ? [] : r.filePaths;
});

ipcMain.handle('read-text', async (e, p) => fs.promises.readFile(p, 'utf8'));
ipcMain.handle('read-bytes', async (e, p) => {
  const buf = await fs.promises.readFile(p);
  return new Uint8Array(buf.buffer, buf.byteOffset, buf.byteLength);
});
ipcMain.handle('exists', async (e, p) => {
  try { await fs.promises.access(p); return true; } catch (err) { return false; }
});
ipcMain.handle('is-dir', async (e, p) => {
  try { return (await fs.promises.stat(p)).isDirectory(); } catch (err) { return false; }
});

// Theo dõi nhiều thư mục cùng lúc (mỗi layer json một thư mục, gồm cả thư mục con như images/)
ipcMain.handle('watch', async (e, dirs) => {
  const want = new Set((dirs || []).map((d) => path.resolve(d)));
  for (const [d, w] of watchers) {
    if (!want.has(d)) { try { w.close(); } catch (err) {} watchers.delete(d); }
  }
  for (const d of want) {
    if (watchers.has(d)) continue;
    try {
      const w = fs.watch(d, { recursive: true }, (eventType, filename) => {
        if (!filename || !win) return;
        win.webContents.send('fs-changed', path.join(d, filename.toString()));
      });
      w.on('error', () => {});
      watchers.set(d, w);
    } catch (err) {}
  }
  return true;
});

// Liệt kê ảnh (png/jpg) trong thư mục images, gồm cả thư mục con, kèm thời điểm sửa file.
// Bỏ qua thư mục "Edit" ngay trong images (chỗ app xuất file đã sửa).
ipcMain.handle('list-images', async (e, dir) => {
  const out = [];
  const exts = new Set(['.png', '.jpg', '.jpeg']);
  async function walk(d, rel, depth) {
    let ents;
    try { ents = await fs.promises.readdir(d, { withFileTypes: true }); } catch (err) { return; }
    for (const en of ents) {
      if (out.length >= 3000) return;
      const r = rel ? rel + '/' + en.name : en.name;
      if (en.isDirectory()) {
        if (depth === 0 && en.name.toLowerCase() === EDIT_DIR.toLowerCase()) continue;
        if (depth < 5 && en.name !== 'node_modules' && !en.name.startsWith('.')) await walk(path.join(d, en.name), r, depth + 1);
      } else if (exts.has(path.extname(en.name).toLowerCase())) out.push({ rel: r, full: path.join(d, en.name) });
    }
  }
  await walk(dir, '', 0);
  await Promise.all(out.map(async (o) => {
    try { o.mtime = (await fs.promises.stat(o.full)).mtimeMs; } catch (err) { o.mtime = 0; }
    delete o.full;
  }));
  out.sort((a, b) => a.rel.localeCompare(b.rel, undefined, { numeric: true, sensitivity: 'base' }));
  return out;
});

// Xuất các file có nhãn Edit: chép ảnh vào <images>/Edit (giữ thư mục con), ghi file draw order .md
ipcMain.handle('export-edit', async (e, jobs) => {
  const res = { images: 0, md: 0, dirs: [], errors: [] };
  for (const job of jobs || []) {
    const root = path.join(path.normalize(job.imagesDir), EDIT_DIR);
    try { await fs.promises.mkdir(root, { recursive: true }); } catch (err) { res.errors.push(String(err.message || err)); continue; }
    let touched = false;
    for (const rel of job.images || []) {
      const src = path.join(path.normalize(job.imagesDir), rel);
      const dst = path.join(root, rel);
      try {
        await fs.promises.mkdir(path.dirname(dst), { recursive: true });
        await fs.promises.copyFile(src, dst);
        res.images++; touched = true;
      } catch (err) { res.errors.push(rel + ': ' + (err.code || err.message)); }
    }
    for (const md of job.md || []) {
      try { await fs.promises.writeFile(path.join(root, md.name), md.text, 'utf8'); res.md++; touched = true; }
      catch (err) { res.errors.push(md.name + ': ' + (err.code || err.message)); }
    }
    if (touched) res.dirs.push(root);
  }
  return res;
});
ipcMain.handle('open-path', async (e, p) => { await shell.openPath(path.normalize(p)); });

// Mở Windows Explorer và chọn sẵn file (file không còn thì mở thư mục chứa nó)
ipcMain.handle('show-in-folder', async (e, p) => {
  p = path.normalize(p);
  try { await fs.promises.access(p); shell.showItemInFolder(p); return true; } catch (err) {}
  const dir = path.dirname(p);
  try { await fs.promises.access(dir); await shell.openPath(dir); return true; } catch (err) { return false; }
});

ipcMain.handle('settings-get', async () => settings.ui || {});
ipcMain.handle('settings-set', async (e, ui) => { settings.ui = Object.assign(settings.ui || {}, ui); saveSettings(); });

ipcMain.handle('app-version', async () => app.getVersion());
ipcMain.handle('app-start', async () => APP_START);
ipcMain.handle('whats-new', async () => {
  try { return JSON.parse(await fs.promises.readFile(path.join(__dirname, 'whatsnew.json'), 'utf8')); } catch (e) { return null; }
});

/* ---------- tự cập nhật từ GitHub Releases ---------- */
let updater = null;
function sendUpd(s) { if (win) win.webContents.send('upd-status', s); }
function initUpdater() {
  if (!app.isPackaged) return;
  try { updater = require('electron-updater').autoUpdater; } catch (e) { return; }
  updater.autoDownload = false;
  updater.autoInstallOnAppQuit = true;
  updater.on('checking-for-update', () => sendUpd({ state: 'checking' }));
  updater.on('update-available', (i) => sendUpd({ state: 'available', version: i.version }));
  updater.on('update-not-available', () => sendUpd({ state: 'latest' }));
  updater.on('download-progress', (p) => sendUpd({ state: 'downloading', percent: Math.round(p.percent || 0) }));
  updater.on('update-downloaded', (i) => sendUpd({ state: 'downloaded', version: i.version }));
  updater.on('error', (err) => sendUpd({ state: 'error', message: String((err && err.message) || err).split('\n')[0] }));
}
ipcMain.handle('upd-check', async () => {
  if (!updater) { sendUpd({ state: 'dev' }); return; }
  try { await updater.checkForUpdates(); } catch (e) {}
});
ipcMain.handle('upd-download', async () => { if (updater) { try { await updater.downloadUpdate(); } catch (e) {} } });
ipcMain.handle('upd-install', async () => { if (updater) updater.quitAndInstall(false, true); });

app.whenReady().then(() => {
  initUpdater();
  createWindow();
  if (updater) win.webContents.once('did-finish-load', () => setTimeout(() => updater.checkForUpdates().catch(() => {}), 2500));
});
app.on('window-all-closed', () => app.quit());
