// M Spine Preview for Art - main process
const { app, BrowserWindow, ipcMain, dialog, shell, nativeImage, Menu } = require('electron');
// Giữ thư mục dữ liệu từ trước khi đổi tên app, để không mất cài đặt và dữ liệu cũ (KEEP-OLD)
app.setPath('userData', require('path').join(app.getPath('appData'), 'Mondiro Spine Preview for Art')); // KEEP-OLD
const { initLicense, isLocked } = require('./license.js');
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
    title: 'M Spine Preview for Art',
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
    try { const st = await fs.promises.stat(o.full); o.mtime = st.mtimeMs; o.size = st.size; } catch (err) { o.mtime = 0; o.size = 0; }
    delete o.full;
  }));
  out.sort((a, b) => a.rel.localeCompare(b.rel, undefined, { numeric: true, sensitivity: 'base' }));
  return out;
});

// Xuất các file có nhãn Edit: chép ảnh vào <images>/Edit (giữ thư mục con), ghi file draw order .md
ipcMain.handle('export-edit', async (e, jobs) => {
  const res = { images: 0, md: 0, dirs: [], errors: [] };
  if (isLocked()) { res.errors.push('App chưa được kích hoạt.'); return res; }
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
/* ---------- bản gốc của ảnh: để biết ảnh lưu lại có thật sự khác bản gốc không ---------- */
// Mỗi ảnh được chép 1 bản vào thư mục tạm khi app đọc tới lần đầu (lúc đó chưa bị sửa).
const BASE_ROOT = path.join(app.getPath('temp'), 'mondiro-spine-preview');
const BASE_DIR = path.join(BASE_ROOT, String(process.pid));
const baseline = new Map();     // đường dẫn (chữ thường) -> Promise<đường dẫn bản gốc | null>
const editCache = new Map();    // đường dẫn -> { stamp, edited }
let baseN = 0;
const keyOf = (p) => path.normalize(p).toLowerCase();
ipcMain.handle('baseline', async (e, files) => {
  await fs.promises.mkdir(BASE_DIR, { recursive: true }).catch(() => {});
  await Promise.all((files || []).map((p) => {
    const k = keyOf(p);
    if (baseline.has(k)) return baseline.get(k);
    const dst = path.join(BASE_DIR, (++baseN) + path.extname(p));
    const job = fs.promises.copyFile(path.normalize(p), dst).then(() => dst, () => null);
    baseline.set(k, job);
    return job;
  }));
});
// so ảnh hiện tại với bản gốc: giống từng byte hoặc giống từng điểm ảnh thì coi như chưa sửa
async function differs(file, orig) {
  const [a, b] = await Promise.all([fs.promises.readFile(orig), fs.promises.readFile(file)]);
  if (a.equals(b)) return false;
  const ia = nativeImage.createFromBuffer(a), ib = nativeImage.createFromBuffer(b);
  if (ia.isEmpty() || ib.isEmpty()) return true;
  const sa = ia.getSize(), sb = ib.getSize();
  if (sa.width !== sb.width || sa.height !== sb.height) return true;
  return !ia.toBitmap().equals(ib.toBitmap());
}
ipcMain.handle('check-edited', async (e, items) => Promise.all((items || []).map(async (it) => {
  const k = keyOf(it.path);
  const job = baseline.get(k);
  const orig = job ? await job : null;
  if (!orig) return true;   // không có bản gốc (ảnh mới hoặc đã sửa trước khi app đọc tới) -> tính là đã sửa
  const stamp = it.mtime + ':' + (it.size || 0);
  const c = editCache.get(k);
  if (c && c.stamp === stamp) return c.edited;
  let edited = true;
  try { edited = await differs(path.normalize(it.path), orig); } catch (err) { edited = true; }
  editCache.set(k, { stamp, edited });
  return edited;
})));
function cleanBaseline() {
  try { fs.rmSync(BASE_DIR, { recursive: true, force: true }); } catch (e) {}
}
// dọn bản gốc của các lần mở app cũ (quá 2 ngày)
function cleanOldBaselines() {
  try {
    for (const d of fs.readdirSync(BASE_ROOT)) {
      const p = path.join(BASE_ROOT, d);
      if (Date.now() - fs.statSync(p).mtimeMs > 2 * 864e5) fs.rmSync(p, { recursive: true, force: true });
    }
  } catch (e) {}
}

// Ghi file PSD: mỗi layer json là 1 group, mỗi slot là 1 layer (thứ tự từ dưới lên trên)
ipcMain.handle('export-psd', async (e, { defaultPath, doc }) => {
  if (isLocked()) return { error: 'App chưa được kích hoạt.' };
  const r = await dialog.showSaveDialog(win, {
    title: 'Xuất khung đang xem thành PSD',
    defaultPath,
    filters: [{ name: 'Photoshop', extensions: ['psd'] }]
  });
  if (r.canceled || !r.filePath) return { canceled: true };
  try {
    const { writePsdBuffer } = require('ag-psd');
    const crypto = require('crypto');
    const img = (w, h, data) => ({ width: w, height: h, data: new Uint8ClampedArray(data.buffer, data.byteOffset, data.byteLength) });
    // nội dung smart object = file ảnh gốc trong thư mục images (giữ nguyên khổ ảnh, chưa xoay/scale)
    const ids = new Map();
    const linkedFiles = [];
    for (const f of doc.files || []) {
      const id = crypto.randomUUID();
      ids.set(f.id, id);
      const data = await fs.promises.readFile(path.normalize(f.path));
      const ext = path.extname(f.name).toLowerCase() === '.png' ? 'png ' : 'JPEG';
      linkedFiles.push({ id, name: f.name, type: ext, creator: '8BIM', data: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) });
    }
    const node = (n) => {
      if (n.type === 'group') {
        const g = { name: n.name, opened: true, children: n.children.map(node) };
        if (n.mask) g.mask = { left: n.mask.left, top: n.mask.top, right: n.mask.right, bottom: n.mask.bottom, defaultColor: 0, imageData: img(n.mask.right - n.mask.left, n.mask.bottom - n.mask.top, n.mask.data) };
        return g;
      }
      const l = { name: n.name, left: n.left, top: n.top, blendMode: n.blend, opacity: n.opacity == null ? 1 : n.opacity, hidden: !!n.hidden, imageData: img(n.width, n.height, n.data) };
      if (n.mask) l.mask = { left: n.mask.left, top: n.mask.top, right: n.mask.right, bottom: n.mask.bottom, defaultColor: 0, imageData: img(n.mask.right - n.mask.left, n.mask.bottom - n.mask.top, n.mask.data) };
      if (n.tint) l.effects = { solidFill: [{ enabled: true, present: true, showInDialog: true, blendMode: 'multiply', opacity: 1, color: { r: n.tint[0], g: n.tint[1], b: n.tint[2] } }] };
      if (n.smart) {
        const sm = n.smart;
        l.placedLayer = { id: ids.get(sm.fileId), placed: crypto.randomUUID(), type: 'raster', transform: sm.transform, width: sm.width, height: sm.height, crop: 1, frameCount: 1, resolution: { units: 'Density', value: 72 } };
        if (sm.warp) {
          // mesh biến dạng: Warp 1 ô kiểu cũ (16 điểm), toạ độ theo pixel của ảnh gốc, transform áp sau.
          // Không dùng lưới nhiều ô: Photoshop 2024 báo lỗi "parameters for command Transform" với file ghi kiểu đó.
          const px = (v) => ({ units: 'Pixels', value: v });
          l.placedLayer.nonAffineTransform = sm.transform.slice();
          l.placedLayer.warp = {
            style: 'custom', value: 0, perspective: 0, perspectiveOther: 0, rotate: 'horizontal',
            bounds: { top: px(0), left: px(0), bottom: px(sm.height), right: px(sm.width) },
            uOrder: 4, vOrder: 4,
            customEnvelopeWarp: { meshPoints: sm.warp.points }
          };
        }
      }
      return l;
    };
    const psd = {
      width: doc.width, height: doc.height,
      imageData: img(doc.width, doc.height, doc.composite),
      linkedFiles,
      children: doc.groups.map(node)
    };
    await fs.promises.writeFile(r.filePath, writePsdBuffer(psd, { generateThumbnail: false }));
    return { path: r.filePath };
  } catch (err) { return { error: String((err && err.message) || err) }; }
});

// Chép script Photoshop (xuất lại bộ images từ PSD) ra thư mục Documents và mở Explorer tới file đó
ipcMain.handle('ps-script', async () => {
  try {
    const dir = path.join(app.getPath('documents'), 'Mondiro Spine Preview for Art');
    await fs.promises.mkdir(dir, { recursive: true });
    const dst = path.join(dir, 'Mondiro_Export_Images.jsx');
    await fs.promises.writeFile(dst, await fs.promises.readFile(path.join(__dirname, 'photoshop', 'Mondiro_Export_Images.jsx')));
    shell.showItemInFolder(dst);
    return { path: dst };
  } catch (err) { return { error: String((err && err.message) || err) }; }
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

/* ---------- tự cập nhật từ GitHub Releases ---------- */
let updater = null;
function sendUpd(s) { if (win) win.webContents.send('upd-status', s); }
function initUpdater() {
  if (!app.isPackaged) return;
  try { updater = require('electron-updater').autoUpdater; } catch (e) { return; }
  // chỉ kiểm tra khi người dùng bấm nút; thấy bản mới là tải ngầm luôn (chỉ tải phần khác so với bản đang cài), tải xong mới hỏi khởi động lại;
  // không bấm thì bản mới tự cài khi tắt app
  updater.autoDownload = true;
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
ipcMain.handle('upd-install', async () => { if (updater) updater.quitAndInstall(true, true); });   // cài im lặng rồi mở lại app

app.whenReady().then(() => {
  // không có menu: bỏ luôn các phím tắt mặc định (mở DevTools, tải lại trang) của menu Electron
  Menu.setApplicationMenu(null);
  setTimeout(cleanOldBaselines, 5000);
  initUpdater();
  createWindow();
  initLicense(() => win);
});
app.on('window-all-closed', () => app.quit());

// F12 / Ctrl+Shift+I mở DevTools để xem lỗi trên máy người khác, nhưng đóng hẳn khi app đang khoá
// để không ai xoá được màn hình nhập key.
app.on('browser-window-created', (_e, w) => {
  w.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return;
    const devtools = input.key === 'F12' || (input.control && input.shift && input.key.toLowerCase() === 'i');
    if (!devtools) return;
    event.preventDefault();
    if (!isLocked()) w.webContents.toggleDevTools();
  });
  w.webContents.on('devtools-opened', () => { if (isLocked()) w.webContents.closeDevTools(); });
});
app.on('will-quit', cleanBaseline);

// Mất shortcut trong Start Menu thì tạo lại khi mở app, để gõ tên trong Start là tìm ra.
// (Bộ cài không tạo lại shortcut khi cập nhật.) Chỉ chạy với bản đã cài, bỏ qua bản DEV / portable.
require('electron').app.whenReady().then(() => {
  const { app, shell } = require('electron'), fs = require('fs'), path = require('path');
  if (process.platform !== 'win32' || !app.isPackaged) return;
  try {
    const dir = path.dirname(process.execPath), name = 'M Spine Preview for Art.lnk';
    if (!fs.readdirSync(dir).some(f => /^uninstall .*\.exe$/i.test(f))) return;
    const menus = [app.getPath('appData'), process.env.ProgramData || 'C:\\ProgramData']
      .map(d => path.join(d, 'Microsoft', 'Windows', 'Start Menu', 'Programs'));
    const has = (d, deep) => {
      try { return fs.readdirSync(d, { withFileTypes: true }).some(e => e.isDirectory() ? deep && has(path.join(d, e.name), false) : e.name.toLowerCase() === name.toLowerCase()); } catch { return false; }
    };
    if (menus.some(d => has(d, true))) return;
    fs.mkdirSync(menus[0], { recursive: true });
    shell.writeShortcutLink(path.join(menus[0], name), 'create', { target: process.execPath, cwd: dir, appUserModelId: 'com.mondiro.spinepreviewart' });
  } catch (e) { console.error('start menu shortcut:', e); }
});
