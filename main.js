// Mondiro Spine Preview for Art - main process
const { app, BrowserWindow, ipcMain, dialog } = require('electron');
const path = require('path');
const fs = require('fs');

const SETTINGS_FILE = path.join(app.getPath('userData'), 'settings.json');
let settings = {};
try { settings = JSON.parse(fs.readFileSync(SETTINGS_FILE, 'utf8')); } catch (e) { settings = {}; }
function saveSettings() {
  try { fs.writeFileSync(SETTINGS_FILE, JSON.stringify(settings, null, 2)); } catch (e) {}
}

let win = null;
let watcher = null;

function createWindow() {
  const b = settings.bounds || { width: 1280, height: 800 };
  win = new BrowserWindow({
    x: b.x, y: b.y, width: b.width, height: b.height,
    minWidth: 1040, minHeight: 600,
    backgroundColor: '#1F2126',
    title: 'Mondiro Spine Preview for Art',
    icon: path.join(__dirname, 'build', 'icon.png'),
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
  win.on('closed', () => { win = null; stopWatch(); });
}

function stopWatch() {
  if (watcher) { try { watcher.close(); } catch (e) {} watcher = null; }
}

ipcMain.handle('open-dialog', async () => {
  const r = await dialog.showOpenDialog(win, {
    title: 'Chọn file Spine .json',
    properties: ['openFile'],
    filters: [{ name: 'Spine JSON', extensions: ['json'] }]
  });
  return r.canceled ? null : r.filePaths[0];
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

// Theo dõi thư mục chứa file json (kể cả thư mục con như images/)
ipcMain.handle('watch', async (e, dir) => {
  stopWatch();
  try {
    watcher = fs.watch(dir, { recursive: true }, (eventType, filename) => {
      if (!filename || !win) return;
      win.webContents.send('fs-changed', path.join(dir, filename.toString()));
    });
    watcher.on('error', () => {});
    return true;
  } catch (err) { return false; }
});

// Liệt kê ảnh (png/jpg) trong thư mục images, gồm cả thư mục con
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
        if (depth < 5 && en.name !== 'node_modules' && !en.name.startsWith('.')) await walk(path.join(d, en.name), r, depth + 1);
      } else if (exts.has(path.extname(en.name).toLowerCase())) out.push(r);
    }
  }
  await walk(dir, '', 0);
  out.sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));
  return out;
});

ipcMain.handle('settings-get', async () => settings.ui || {});
ipcMain.handle('settings-set', async (e, ui) => { settings.ui = Object.assign(settings.ui || {}, ui); saveSettings(); });

app.whenReady().then(createWindow);
app.on('window-all-closed', () => app.quit());
