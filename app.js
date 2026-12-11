/* Mondiro Spine Preview for Art - renderer
 * Đọc Spine 3.7 .json + ảnh rời trong thư mục images (không cần atlas),
 * hiển thị bằng runtime chính thức spine-webgl 3.7, tự nạp lại khi file thay đổi.
 * Mở được nhiều json cùng lúc, mỗi json là 1 layer vẽ chồng lên nhau. */
'use strict';
document.documentElement.classList.add('electron');

const FPS = 30;              // Spine 3.7 mặc định 30 khung/giây
const ZOOM_MIN = 0.05, ZOOM_MAX = 20;
const IMG_EXT = ['.png', '.jpg', '.jpeg'];
const EDIT_DIR = 'Edit';     // thư mục con trong images để xuất file đã sửa
const REDUCED = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

const $ = (id) => document.getElementById(id);
const el = {
  cv: $('cv'), stage: $('stage'), empty: $('empty'), fileInfo: $('fileInfo'),
  skinSel: $('skinSel'), skinOf: $('skinOf'), animList: $('animList'), animCount: $('animCount'),
  btnOpen: $('btnOpen'), btnPlay: $('btnPlay'), icoPlay: $('icoPlay'), icoPause: $('icoPause'),
  scrub: $('scrub'), ticks: $('ticks'), fill: $('fill'), head: $('head'), frameLbl: $('frameLbl'),
  chkLoop: $('chkLoop'), speedSel: $('speedSel'), status: $('status'), toast: $('toast'),
  zoomLbl: $('zoomLbl'), btnFit: $('btnFit'), btn100: $('btn100'), btnZoomIn: $('btnZoomIn'), btnZoomOut: $('btnZoomOut'),
  bgRow: $('bgRow'), bgPick: $('bgPick'), dropHint: $('dropHint'),
  ov: $('ov'), hlNote: $('hlNote'), imgList: $('imgList'), imgCount: $('imgCount'), imgFilter: $('imgFilter'),
  btnUndo: $('btnUndo'), btnRedo: $('btnRedo'),
  layerList: $('layerList'), layerHint: $('layerHint'), btnAddLayer: $('btnAddLayer'),
  orderList: $('orderList'), orderOf: $('orderOf'), orderCount: $('orderCount'), orderFilter: $('orderFilter'), orderNote: $('orderNote'),
  btnExport: $('btnExport'), exportCnt: $('exportCnt'), btnPsd: $('btnPsd')
};
/* ---------- đường dẫn (dùng "/" nội bộ, Windows vẫn đọc được) ---------- */
const P = {
  norm(p) {
    p = p.replace(/\\/g, '/');
    const drive = /^[a-zA-Z]:/.test(p) ? p.slice(0, 2) : '';
    let rest = drive ? p.slice(2) : p;
    const abs = rest.startsWith('/');
    const out = [];
    for (const s of rest.split('/')) {
      if (!s || s === '.') continue;
      if (s === '..') { if (out.length && out[out.length - 1] !== '..') out.pop(); else if (!abs) out.push('..'); }
      else out.push(s);
    }
    return drive + (abs ? '/' : '') + out.join('/');
  },
  isAbs(p) { return /^[a-zA-Z]:[\\/]/.test(p) || p.startsWith('/') || p.startsWith('\\\\'); },
  join(a, b) { return P.isAbs(b) ? P.norm(b) : P.norm(a + '/' + b); },
  dir(p) { p = P.norm(p); const i = p.lastIndexOf('/'); return i <= 0 ? p : p.slice(0, i); },
  base(p) { p = P.norm(p); return p.slice(p.lastIndexOf('/') + 1); },
  ext(p) { const b = P.base(p); const i = b.lastIndexOf('.'); return i < 0 ? '' : b.slice(i).toLowerCase(); },
  same(a, b) { return P.norm(a).toLowerCase() === P.norm(b).toLowerCase(); },
  under(child, parent) { return P.norm(child).toLowerCase().startsWith(P.norm(parent).toLowerCase() + '/'); }
};

/* ---------- WebGL ---------- */
const ctx = new spine.webgl.ManagedWebGLRenderingContext(el.cv, { alpha: false, antialias: true, premultipliedAlpha: false });
const gl = ctx.gl;
const renderer = new spine.webgl.SceneRenderer(el.cv, ctx, true);
const cam = renderer.camera;


/* ---------- trạng thái ---------- */
// S.layers xếp theo thứ tự hiển thị trong danh sách: phần tử 0 nằm trên cùng (vẽ sau cùng).
const S = {
  layers: [], active: null, nextId: 1,
  playing: true, loop: true, speed: 1,
  bg: '#2B2D31', bgRGB: [0.169, 0.176, 0.192],
  zoom: 1, scrubbing: false, lastT: 0,
  hoverKey: null, pinKey: null, hoverSlot: null, pinSlot: null, hlPolys: [], hlNoteText: '',
  appStart: Date.now(),
  kept: new Set(),      // layer đã gỡ nhưng còn giữ để hoàn tác
  imgFiles: []
};

function makeLayer(jsonPath) {
  return {
    id: S.nextId++, jsonPath, name: P.base(jsonPath), visible: true,
    jsonDir: null, imagesDir: null, data: null, skeleton: null, state: null, textures: [],
    anim: null, skin: null, warnings: [], usedFiles: new Set(), missingKeys: [], imageCount: 0,
    loading: false, pendingReload: false, reloadTimer: null, ready: false,
    files: [], editedImages: new Set(),            // ảnh trong thư mục + ảnh đã sửa kể từ lúc mở app
    orderNames: null, origNames: null, movedNames: new Set(), drawArr: null   // draw order (phần tử 0 = trên cùng)
  };
}
const A = () => S.active;   // layer đang chọn

/* ---------- kích thước canvas ---------- */
let cssW = 1, cssH = 1;
function resize() {
  const r = el.stage.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  cssW = Math.max(1, r.width); cssH = Math.max(1, r.height);
  el.cv.width = Math.round(cssW * dpr); el.cv.height = Math.round(cssH * dpr);
  el.ov.width = el.cv.width; el.ov.height = el.cv.height;
  cam.setViewport(cssW, cssH);
  gl.viewport(0, 0, el.cv.width, el.cv.height);
}
new ResizeObserver(resize).observe(el.stage);
resize();

/* ---------- camera: zoom / pan ---------- */
function setZoom(z, sx, sy) {
  z = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, z));
  if (sx === undefined) { sx = cssW / 2; sy = cssH / 2; }
  // giữ nguyên điểm thế giới nằm dưới con trỏ
  const wx = cam.position.x + (sx - cssW / 2) / S.zoom;
  const wy = cam.position.y - (sy - cssH / 2) / S.zoom;
  S.zoom = z;
  cam.position.x = wx - (sx - cssW / 2) / z;
  cam.position.y = wy + (sy - cssH / 2) / z;
  cam.zoom = 1 / z;
  el.zoomLbl.textContent = Math.round(z * 100) + '%';
}

// vừa khung: gộp khung bao của mọi layer đang hiện
function fitView() {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const off = new spine.Vector2(), size = new spine.Vector2();
  for (const L of S.layers) {
    if (!L.skeleton || !L.visible) continue;
    L.skeleton.getBounds(off, size, []);
    if (!isFinite(size.x) || size.x <= 0 || size.y <= 0) continue;
    x0 = Math.min(x0, off.x); y0 = Math.min(y0, off.y);
    x1 = Math.max(x1, off.x + size.x); y1 = Math.max(y1, off.y + size.y);
  }
  if (!isFinite(x0)) { cam.position.set(0, 0, 0); S.zoom = 1; setZoom(1); return; }
  const z = Math.min(cssW / (x1 - x0), cssH / (y1 - y0)) * 0.82;
  cam.position.x = (x0 + x1) / 2;
  cam.position.y = (y0 + y1) / 2;
  S.zoom = 1; setZoom(z);
}

el.cv.addEventListener('wheel', (e) => {
  e.preventDefault();
  const r = el.cv.getBoundingClientRect();
  const f = Math.pow(1.0015, -e.deltaY);
  setZoom(S.zoom * f, e.clientX - r.left, e.clientY - r.top);
}, { passive: false });

let pan = null;
el.cv.addEventListener('mousedown', (e) => {
  if (e.button !== 2 && e.button !== 1) return;   // chuột phải (và chuột giữa) để pan
  e.preventDefault();
  pan = { x: e.clientX, y: e.clientY };
  el.stage.classList.add('panning');
});
window.addEventListener('mousemove', (e) => {
  if (!pan) return;
  cam.position.x -= (e.clientX - pan.x) / S.zoom;
  cam.position.y += (e.clientY - pan.y) / S.zoom;
  pan = { x: e.clientX, y: e.clientY };
});
window.addEventListener('mouseup', () => { pan = null; el.stage.classList.remove('panning'); });
el.cv.addEventListener('contextmenu', (e) => e.preventDefault());

el.btnFit.onclick = fitView;
el.btn100.onclick = () => setZoom(1);
el.btnZoomIn.onclick = () => setZoom(S.zoom * 1.25);
el.btnZoomOut.onclick = () => setZoom(S.zoom / 1.25);

/* ---------- nạp ảnh ---------- */
function decodeImage(bytes, mime) {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(new Blob([bytes], { type: mime }));
    const img = new Image();
    img.onload = () => { URL.revokeObjectURL(url); resolve(img); };
    img.onerror = () => { URL.revokeObjectURL(url); reject(new Error('decode')); };
    img.src = url;
  });
}

async function findImage(imagesDir, relPath) {
  for (const ext of IMG_EXT) {
    const p = P.join(imagesDir, relPath + ext);
    if (await window.api.exists(p)) return p;
  }
  return null;
}

let placeholderImg = null;
function getPlaceholder() {
  if (!placeholderImg) {
    const c = document.createElement('canvas'); c.width = c.height = 8;
    const g = c.getContext('2d');
    for (let y = 0; y < 8; y++) for (let x = 0; x < 8; x++) {
      g.fillStyle = ((x >> 2) + (y >> 2)) % 2 ? 'rgba(255,0,200,0.75)' : 'rgba(40,0,30,0.75)';
      g.fillRect(x, y, 1, 1);
    }
    placeholderImg = c;
  }
  return placeholderImg;
}

// Gom tất cả đường dẫn ảnh mà json cần (region, mesh, linkedmesh). Hỗ trợ skins dạng 3.7 (object) và 3.8 (array).
function collectImagePaths(json) {
  const out = new Set();
  let skins = json.skins || {};
  const list = Array.isArray(skins)
    ? skins.map((s) => s.attachments || {})
    : Object.keys(skins).map((k) => skins[k]);
  for (const skin of list) {
    for (const slot of Object.keys(skin)) {
      const atts = skin[slot];
      for (const name of Object.keys(atts)) {
        const m = atts[name] || {};
        const type = m.type || 'region';
        if (type === 'region' || type === 'mesh' || type === 'linkedmesh' || type === 'skinnedmesh') {
          out.add(m.path || name);
        }
      }
    }
  }
  return [...out];
}

/* ---------- nạp bộ Spine ---------- */
// Tìm thư mục ảnh. Các chỗ được thử:
//   - đường dẫn images ghi trong json
//   - <thư mục json>/images            (json nằm cao hơn thư mục images)
//   - <thư mục json>/../images         (thư mục images nằm cùng cấp với thư mục chứa json)
//   - chính thư mục json               (ảnh nằm cạnh json)
// Thư mục nào chứa được nhiều ảnh json cần nhất thì dùng thư mục đó.
async function resolveImagesDir(jsonDir, json, paths) {
  const cands = [];
  const add = (p) => { if (!cands.some((c) => P.same(c, p))) cands.push(p); };
  const hint = json.skeleton && json.skeleton.images;
  if (hint && hint.trim()) add(P.join(jsonDir, hint.trim()));
  add(P.join(jsonDir, 'images'));
  add(P.join(P.dir(jsonDir), 'images'));
  add(jsonDir);
  const sample = paths.slice(0, 40);
  let best = null, bestHit = -1;
  for (const c of cands) {
    if (!(await window.api.isDir(c))) continue;
    let hit = 0;
    if (sample.length) {
      const found = await Promise.all(sample.map((rel) => findImage(c, rel)));
      hit = found.filter(Boolean).length;
    }
    if (hit > bestHit) { best = c; bestHit = hit; }
    if (sample.length && hit === sample.length) break;   // đủ ảnh rồi, khỏi thử tiếp
  }
  return best || P.join(jsonDir, 'images');
}

async function buildSet(jsonPath) {
  const text = await window.api.readText(jsonPath);
  const json = JSON.parse(text);
  const jsonDir = P.dir(jsonPath);
  const paths = collectImagePaths(json);
  const imagesDir = await resolveImagesDir(jsonDir, json, paths);
  const warnings = [];
  const version = (json.skeleton && json.skeleton.spine) || '?';
  if (!/^3\.7/.test(version)) warnings.push('File xuất từ Spine ' + version + ', app dùng runtime 3.7 nên có thể hiển thị sai.');

  // đọc ảnh song song
  const imgs = new Map();   // path -> {img, file} | null
  await Promise.all(paths.map(async (rel) => {
    const file = await findImage(imagesDir, rel);
    if (!file) { imgs.set(rel, null); return; }
    const bytes = await window.api.readBytes(file);
    const mime = P.ext(file) === '.png' ? 'image/png' : 'image/jpeg';
    const img = await decodeImage(bytes, mime);   // lỗi decode (ảnh đang ghi dở) -> throw để thử lại
    imgs.set(rel, { img, file });
  }));

  // tạo texture
  const textures = [];
  const texOf = new Map();
  let phTex = null;
  for (const [rel, v] of imgs) {
    if (v) {
      const t = new spine.webgl.GLTexture(ctx, v.img, false);
      t.setFilters(spine.TextureFilter.Linear, spine.TextureFilter.Linear);
      textures.push(t);
      texOf.set(rel, { tex: t, w: v.img.width, h: v.img.height, img: v.img, file: v.file });
    } else {
      if (!phTex) { phTex = new spine.webgl.GLTexture(ctx, getPlaceholder(), false); textures.push(phTex); }
      texOf.set(rel, { tex: phTex, w: 0, h: 0, missing: true });
    }
  }

  const makeRegion = (path) => {
    const info = texOf.get(path);
    const r = new spine.TextureAtlasRegion();
    r.u = 0; r.v = 0; r.u2 = 1; r.v2 = 1; r.rotate = false;
    r.offsetX = 0; r.offsetY = 0;
    r.width = r.originalWidth = info ? info.w : 0;
    r.height = r.originalHeight = info ? info.h : 0;
    r.texture = info ? info.tex : null;
    r.renderObject = r;
    r._missing = !info || info.missing;
    r._path = path;
    r._key = P.norm(path).toLowerCase();
    r._img = info && !info.missing ? info.img : null;     // ảnh gốc (để xuất PSD)
    r._file = info && !info.missing ? info.file : null;
    return r;
  };

  // attachment loader đọc ảnh rời
  const loader = {
    newRegionAttachment(skin, name, path) {
      const a = new spine.RegionAttachment(name);
      a.setRegion(makeRegion(path));
      return a;
    },
    newMeshAttachment(skin, name, path) {
      const a = new spine.MeshAttachment(name);
      a.region = makeRegion(path);
      return a;
    },
    newBoundingBoxAttachment(skin, name) { return new spine.BoundingBoxAttachment(name); },
    newPathAttachment(skin, name) { return new spine.PathAttachment(name); },
    newPointAttachment(skin, name) { return new spine.PointAttachment(name); },
    newClippingAttachment(skin, name) { return new spine.ClippingAttachment(name); }
  };

  const sj = new spine.SkeletonJson(loader);
  const data = sj.readSkeletonData(json);

  // Ảnh khác kích thước gốc -> hiển thị theo đúng kích thước thật của ảnh mới
  let resized = 0;
  const resizedNames = new Set();
  for (const skin of data.skins) {
    for (const slotAtts of skin.attachments) {
      if (!slotAtts) continue;
      for (const key in slotAtts) {
        const a = slotAtts[key];
        if (!(a instanceof spine.RegionAttachment)) continue;
        const r = a.region;
        if (r._missing) {
          // ảnh thiếu: vẽ ô ca-rô hồng đúng khung cũ để dễ nhận ra
          r.width = r.originalWidth = a.width;
          r.height = r.originalHeight = a.height;
        } else if (Math.round(a.width) !== r.originalWidth || Math.round(a.height) !== r.originalHeight) {
          a.width = r.originalWidth; a.height = r.originalHeight;
          resized++; resizedNames.add(r._path);
        }
        a.updateOffset();
      }
    }
  }

  const missing = [...imgs].filter(([, v]) => !v).map(([k]) => k);
  if (missing.length) warnings.push('Thiếu ' + missing.length + ' ảnh: ' + missing.slice(0, 6).join(', ') + (missing.length > 6 ? '…' : ''));
  if (resizedNames.size) warnings.push(resizedNames.size + ' ảnh khác kích thước gốc (đang hiện theo kích thước thật): ' + [...resizedNames].slice(0, 6).join(', '));

  const usedFiles = new Set([...imgs.values()].filter(Boolean).map((v) => P.norm(v.file).toLowerCase()));
  return { json, jsonDir, imagesDir, data, textures, warnings, missing, usedFiles, imageCount: paths.length - missing.length };
}

/* ---------- nạp / nạp lại 1 layer ---------- */
async function loadLayer(L, isReload) {
  if (L.loading) { L.pendingReload = true; return false; }
  L.loading = true;
  let built = null, lastErr = null;
  // ảnh có thể đang được ghi dở (Photoshop lưu đè) -> thử lại vài lần
  for (let i = 0; i < (isReload ? 6 : 1); i++) {
    try { built = await buildSet(L.jsonPath); break; }
    catch (e) { lastErr = e; await new Promise((r) => setTimeout(r, 350)); }
  }
  L.loading = false;
  if (!S.layers.includes(L)) { if (built) built.textures.forEach((t) => t.dispose()); return false; }  // đã bị gỡ trong lúc nạp
  if (!built) {
    if (!isReload) showError(L.jsonPath, lastErr);
    else toast('Chưa đọc được file vừa đổi, sẽ thử lại khi lưu lần nữa');
    if (L.pendingReload) { L.pendingReload = false; scheduleReload(L); }
    return false;
  }

  // giữ lại trạng thái xem khi nạp lại
  const prev = isReload && L.skeleton ? { anim: L.anim, skin: L.skin, time: entryOf(L) ? entryOf(L).trackTime : 0 } : null;
  const prevOrder = L.orderNames, prevMoved = L.movedNames;

  L.textures.forEach((t) => t.dispose());
  L.textures = built.textures;
  L.jsonDir = built.jsonDir; L.imagesDir = built.imagesDir;
  L.data = built.data; L.warnings = built.warnings;
  L.usedFiles = built.usedFiles; L.missingKeys = built.missing; L.imageCount = built.imageCount;
  L.skeleton = new spine.Skeleton(L.data);
  L.state = new spine.AnimationState(new spine.AnimationStateData(L.data));
  initOrder(L, prevOrder, prevMoved);
  L.ready = true;

  // skin mặc định: skin riêng đầu tiên nếu có (skin "default" luôn được dùng làm nền phía sau)
  const skins = L.data.skins.map((s) => s.name);
  let skinName = prev && skins.includes(prev.skin) ? prev.skin : (skins.find((n) => n !== 'default') || 'default');
  if (!skins.includes(skinName)) skinName = skins[0];
  applySkin(L, skinName);

  // animation: layer mới chạy cùng nhịp với layer đang chọn
  const anims = L.data.animations.map((a) => a.name);
  const animName = prev && anims.includes(prev.anim) ? prev.anim : (anims[0] || null);
  L.anim = null;
  const syncT = prev ? prev.time : (S.active && S.active !== L && entryOf(S.active) ? entryOf(S.active).trackTime : 0);
  if (animName) setLayerAnim(L, animName, syncT);
  else { L.skeleton.setToSetupPose(); L.skeleton.updateWorldTransform(); }

  await scanImages(L);
  if (L === S.active) { fillUI(); await refreshImageList(false); renderOrderList(); }
  renderLayerList();
  updateExportCount();
  updateHeaderInfo();
  updateStatus();
  if (isReload) toast('Đã cập nhật ' + L.name + ' lúc ' + new Date().toLocaleTimeString('vi-VN'));
  else updateWatch();

  if (L.pendingReload) { L.pendingReload = false; scheduleReload(L); }
  return true;
}

function updateWatch() {
  const dirs = new Set();
  for (const L of S.layers) {
    if (!L.jsonDir) continue;
    dirs.add(L.jsonDir);
    if (L.imagesDir && !P.under(L.imagesDir, L.jsonDir) && !P.same(L.imagesDir, L.jsonDir)) dirs.add(L.imagesDir);
  }
  window.api.watch([...dirs]);
}

function relTo(p, base) {
  if (P.same(p, base)) return 'thư mục json';
  if (P.under(p, base)) return P.norm(p).slice(P.norm(base).length + 1) + '/';
  const up = P.dir(base);   // thư mục images cùng cấp với thư mục json
  if (P.under(p, up)) return '../' + P.norm(p).slice(P.norm(up).length + 1) + '/';
  return P.norm(p);
}

function showError(p, e) {
  const msg = (e && e.message) || String(e);
  toast('Không mở được ' + P.base(p) + ': ' + msg, 5000);
  console.error(e);
}

function escapeHtml(s) { return String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c])); }

/* ---------- theo dõi thay đổi file ---------- */
window.api.onFsChanged((p) => {
  const ext = P.ext(p);
  for (const L of S.layers) {
    if (!L.ready) continue;
    const isJson = P.same(p, L.jsonPath);
    if (L.imagesDir && P.under(p, P.join(L.imagesDir, EDIT_DIR))) continue;   // file app vừa xuất vào images/Edit
    const isImg = IMG_EXT.includes(ext) && L.imagesDir && (P.under(p, L.imagesDir) || P.same(P.dir(p), L.imagesDir));
    if (isJson || isImg) scheduleReload(L);
  }
});
function scheduleReload(L) {
  clearTimeout(L.reloadTimer);
  L.reloadTimer = setTimeout(() => { if (S.layers.includes(L)) loadLayer(L, true); }, 300);
}

/* ---------- skin & animation ---------- */
function applySkin(L, name) {
  L.skin = name;
  L.skeleton.setSkin(null);
  L.skeleton.setSkinByName(name);
  L.skeleton.setSlotsToSetupPose();
}

function entryOf(L) { return L && L.state ? L.state.getCurrent(0) : null; }
function currentEntry() { return entryOf(S.active); }

function setLayerAnim(L, name, time) {
  L.anim = name;
  const e = L.state.setAnimation(0, name, S.loop);
  e.trackTime = time || 0;
  L.skeleton.setToSetupPose();
  L.state.apply(L.skeleton);
  L.skeleton.updateWorldTransform();
}

// chọn animation cho layer đang chọn, mọi layer cùng chạy lại từ khung 0 cho khớp nhịp
function playAnim(name) {
  const L = S.active; if (!L || !L.ready) return;
  setLayerAnim(L, name, 0);
  setTimeAll(0);
  buildTicks();
  markAnim();
  updateOrderNote();
}
// animation có key draw order thì preview đi theo key, thứ tự đã chỉnh chỉ áp cho tư thế gốc
function updateOrderNote() {
  const e = entryOf(S.active);
  el.orderNote.hidden = !(e && hasOrderKeys(e.animation));
}

function animDuration() {
  const e = currentEntry();
  return e ? e.animation.duration : 0;
}

function timeOf(e) {
  const d = e.animation.duration;
  if (d <= 0) return 0;
  return e.loop ? e.trackTime % d : Math.min(e.trackTime, d);
}
function displayTime() { const e = currentEntry(); return e ? timeOf(e) : 0; }

// đặt cùng 1 mốc thời gian cho mọi layer (layer ngắn hơn: lặp thì quay vòng, không lặp thì giữ khung cuối)
function setTimeAll(t) {
  for (const L of S.layers) {
    const e = entryOf(L); if (!e) continue;
    const d = e.animation.duration;
    e.trackTime = d <= 0 ? 0 : (t <= d ? t : (S.loop ? t % d : d));
  }
}
// Khi dừng: đưa thời gian về trong 1 vòng để kéo tới khung cuối vẫn thấy đúng khung cuối (không nhảy về đầu)
function normalizeTime() {
  for (const L of S.layers) {
    const e = entryOf(L); if (!e) continue;
    const d = e.animation.duration;
    if (d > 0 && e.trackTime > d) e.trackTime = e.trackTime % d;
  }
}

/* ---------- UI theo layer đang chọn ---------- */
function fillUI() {
  const L = S.active;
  el.skinSel.innerHTML = '';
  el.animList.innerHTML = '';
  el.ticks.innerHTML = '';
  el.skinOf.textContent = L ? '· ' + L.name : '';
  if (!L || !L.ready) {
    el.skinSel.innerHTML = '<option>—</option>'; el.skinSel.disabled = true;
    el.animCount.textContent = '';
    el.btnPlay.disabled = true;
    el.frameLbl.textContent = '— / —'; el.fill.style.width = '0%'; el.head.style.left = '0%';
    return;
  }
  for (const s of L.data.skins) {
    const o = document.createElement('option'); o.value = o.textContent = s.name;
    el.skinSel.appendChild(o);
  }
  el.skinSel.value = L.skin;
  el.skinSel.disabled = L.data.skins.length < 2;

  const anims = L.data.animations;
  el.animCount.textContent = anims.length ? anims.length + ' anim' : '';
  if (!anims.length) {
    const li = document.createElement('li'); li.className = 'empty-li'; li.textContent = 'File không có animation';
    el.animList.appendChild(li);
  }
  for (const a of anims) {
    const li = document.createElement('li');
    li.dataset.name = a.name;
    li.title = a.name;
    li.innerHTML = '<span class="nm"></span><span class="du"></span>';
    li.querySelector('.nm').textContent = a.name;
    li.querySelector('.du').textContent = a.duration.toFixed(2) + 's';
    li.onclick = () => { S.playing = true; playAnim(a.name); syncPlayBtn(); };
    el.animList.appendChild(li);
  }
  markAnim();
  buildTicks();
  el.btnPlay.disabled = !S.layers.some((x) => entryOf(x));
  syncPlayBtn();
}

function markAnim() {
  const L = S.active;
  for (const li of el.animList.children) li.classList.toggle('on', !!L && li.dataset.name === L.anim);
}

el.skinSel.onchange = () => {
  const L = S.active; if (!L || !L.skeleton) return;
  applySkin(L, el.skinSel.value);
  if (L.anim) { const t = entryOf(L) ? entryOf(L).trackTime : 0; setLayerAnim(L, L.anim, t); }
};

function buildTicks() {
  el.ticks.innerHTML = '';
  const d = animDuration();
  const frames = Math.round(d * FPS);
  if (frames <= 0) return;
  const step = frames > 240 ? 10 : frames > 90 ? 5 : 1;
  for (let f = 0; f <= frames; f += step) {
    const i = document.createElement('i');
    i.style.left = (f / frames * 100) + '%';
    if (f % (step * 5) === 0) i.className = 'big';
    el.ticks.appendChild(i);
  }
}

function syncPlayBtn() {
  el.icoPlay.style.display = S.playing ? 'none' : '';
  el.icoPause.style.display = S.playing ? '' : 'none';
}
function togglePlay() {
  const e = currentEntry(); if (!e) return;
  const d = animDuration();
  // đang đứng ở cuối (không lặp) -> chạy lại từ đầu
  if (!S.playing && !S.loop && e.trackTime >= d) setTimeAll(0);
  if (S.playing) normalizeTime();
  S.playing = !S.playing; syncPlayBtn();
}
el.btnPlay.onclick = togglePlay;

el.chkLoop.onchange = () => {
  S.loop = el.chkLoop.checked;
  for (const L of S.layers) {
    const e = entryOf(L);
    if (e) { e.trackTime = timeOf(e); e.loop = S.loop && S.playing; }
  }
};
el.speedSel.onchange = () => { S.speed = parseFloat(el.speedSel.value); };

// thanh scrub: bấm hoặc kéo là dừng hẳn, mọi layer theo cùng mốc thời gian
function scrubTo(clientX) {
  const e = currentEntry(); if (!e) return;
  const r = el.scrub.getBoundingClientRect();
  const k = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
  const d = e.animation.duration;
  const frames = Math.round(d * FPS);
  const f = Math.round(k * frames);                  // bắt dính theo khung
  setTimeAll(frames ? (f / frames) * d : 0);
}
el.scrub.addEventListener('mousedown', (ev) => {
  if (ev.button !== 0 || !currentEntry()) return;
  normalizeTime(); S.scrubbing = true; S.playing = false; syncPlayBtn();
  scrubTo(ev.clientX);
});
window.addEventListener('mousemove', (ev) => { if (S.scrubbing) scrubTo(ev.clientX); });
window.addEventListener('mouseup', () => { S.scrubbing = false; });

function stepFrame(dir) {
  const e = currentEntry(); if (!e) return;
  normalizeTime(); S.playing = false; syncPlayBtn();
  const d = e.animation.duration; const frames = Math.round(d * FPS); if (!frames) return;
  let f = Math.round(Math.min(e.trackTime, d) / d * frames) + dir;
  f = S.loop ? (f + frames + 1) % (frames + 1) : Math.min(frames, Math.max(0, f));
  setTimeAll(f / frames * d);
}

/* ---------- danh sách layer ---------- */
function renderLayerList() {
  if (sorting) return;   // đang kéo thì không dựng lại danh sách
  el.layerList.innerHTML = '';
  el.layerHint.style.display = S.layers.length > 1 ? '' : 'none';
  if (!S.layers.length) {
    const li = document.createElement('li'); li.className = 'empty-li';
    li.textContent = 'Chưa có json nào';
    el.layerList.appendChild(li);
    return;
  }
  for (const L of S.layers) {
    const li = document.createElement('li');
    li.className = 'layer' + (L === S.active ? ' on' : '') + (L.visible ? '' : ' hidden-layer') + (L.ready ? '' : ' loading');
    li.dataset.id = L.id;
    li.title = P.norm(L.jsonPath);
    li.innerHTML =
      '<span class="grip" aria-hidden="true"><svg><use href="#i-grip"/></svg></span>' +
      '<button class="eye" title="' + (L.visible ? 'Ẩn layer (H)' : 'Hiện layer (H)') + '" aria-label="Ẩn, hiện layer"><svg><use href="#' + (L.visible ? 'i-eye' : 'i-eye-off') + '"/></svg></button>' +
      '<span class="nm"></span>' +
      (L.warnings.length ? '<span class="warn-dot" title="' + escapeHtml(L.warnings.join('\n')) + '">!</span>' : '') +
      '<button class="del" title="Gỡ layer (Delete)" aria-label="Gỡ layer"><svg><use href="#i-x"/></svg></button>';
    li.querySelector('.nm').textContent = L.name;
    li.querySelector('.eye').onclick = (ev) => { ev.stopPropagation(); toggleVisible(L); };
    li.querySelector('.del').onclick = (ev) => { ev.stopPropagation(); removeLayer(L, { hist: true }); };
    el.layerList.appendChild(li);
  }
}

function layerById(id) { return S.layers.find((L) => L.id === +id); }

async function setActive(L) {
  if (S.active === L) return;
  S.active = L;
  S.pinKey = null; S.hoverKey = null; S.pinSlot = null; S.hoverSlot = null;
  for (const li of el.layerList.children) li.classList.toggle('on', !!L && li.dataset.id == L.id);
  fillUI();
  el.orderFilter.value = '';
  renderOrderList();
  await refreshImageList(false);
  updateHeaderInfo();
  updateStatus();
}

function toggleVisible(L, noHist) {
  L.visible = !L.visible;
  renderLayerList();
  if (!noHist) {
    const v = L.visible;
    pushHist({ label: (v ? 'Hiện' : 'Ẩn') + ' layer ' + L.name, layers: [L],
      undo: () => { L.visible = !v; renderLayerList(); }, redo: () => { L.visible = v; renderLayerList(); } });
  }
}

function disposeLayer(L) {
  clearTimeout(L.reloadTimer);
  L.textures.forEach((t) => t.dispose());
  L.textures = []; L.skeleton = null; L.state = null; L.ready = false;
}

// gỡ layer. Mặc định giữ lại trong bộ nhớ để còn hoàn tác; opts.dispose: huỷ hẳn (mở lỗi)
async function removeLayer(L, opts) {
  opts = opts || {};
  const i = S.layers.indexOf(L); if (i < 0) return;
  const li = el.layerList.querySelector('[data-id="' + L.id + '"]');
  if (li && !REDUCED && !opts.instant) { li.classList.add('leaving'); await new Promise((r) => setTimeout(r, 160)); }
  if (S.layers.indexOf(L) < 0) return;
  S.layers.splice(S.layers.indexOf(L), 1);
  clearTimeout(L.reloadTimer);
  if (opts.dispose) disposeLayer(L); else S.kept.add(L);
  if (S.active === L) {
    S.active = null;
    await setActive(S.layers[Math.min(i, S.layers.length - 1)] || null);
  }
  flipList(() => renderLayerList());
  updateWatch();
  updateHeaderInfo();
  updateStatus();
  updateExportCount();
  if (!S.layers.length) { el.empty.style.display = ''; S.imgFiles = []; renderImageList(); fillUI(); renderOrderList(); }
  if (opts.hist) pushHist({ label: 'Gỡ layer ' + L.name, layers: [L], undo: () => insertLayer(L, i), redo: () => removeLayer(L, { instant: true }) });
  else gcLayers();
}

// đưa layer đã gỡ trở lại (hoàn tác)
async function insertLayer(L, i) {
  if (S.layers.includes(L)) return;
  S.kept.delete(L);
  S.layers.splice(Math.min(i, S.layers.length), 0, L);
  el.empty.style.display = 'none';
  flipList(() => renderLayerList());
  updateWatch();
  await setActive(L);
  scheduleReload(L);   // file có thể đã đổi trong lúc layer bị gỡ
}

// FLIP: các phần tử trong danh sách trượt mượt sang vị trí mới mỗi khi thứ tự đổi
function flip(list, mutate, skip) {
  const kids = [...list.children];
  const top = list.getBoundingClientRect().top, bottom = top + list.clientHeight;
  const first = new Map();
  for (const n of kids) { const r = n.getBoundingClientRect(); if (r.bottom > top - 200 && r.top < bottom + 200) first.set(n, r); }
  mutate();
  if (REDUCED) return;
  for (const [n, a] of first) {
    if (n === skip || !n.isConnected) continue;
    const dy = a.top - n.getBoundingClientRect().top;
    if (!dy) continue;
    n.style.transition = 'none'; n.style.transform = 'translateY(' + dy + 'px)';
    requestAnimationFrame(() => { n.style.transition = 'transform var(--t-med) var(--ease-out)'; n.style.transform = ''; });
  }
}
function flipList(mutate, skip) { flip(el.layerList, mutate, skip); }

/* Giữ và kéo để đổi thứ tự (Pointer Events, không dùng drag&drop của HTML).
 * o.item: selector phần tử kéo được; o.onPick(li): khi bấm xuống;
 * o.onMove(from, to): khi đổi chỗ (cập nhật dữ liệu theo); o.onEnd(changed): khi thả. */
let sorting = null;   // danh sách đang được kéo (để Esc huỷ, và để không dựng lại DOM giữa chừng)
function makeSortable(list, o) {
  let d = null, raf = 0;
  const items = () => [...list.children].filter((n) => n.matches(o.item));
  const api = { get active() { return !!d && d.started; }, cancel: () => end(true) };
  list.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const li = e.target.closest(o.item); if (!li || li.parentElement !== list) return;
    if (e.target.closest('button')) return;
    if (o.onPick) o.onPick(li);
    if (o.enabled && !o.enabled()) return;
    const r = li.getBoundingClientRect();
    d = { li, startY: e.clientY, grabDy: e.clientY - r.top, started: false, pid: e.pointerId, from: items().indexOf(li), lastY: e.clientY };
    // giữ con trỏ trên cả danh sách (không phải trên phần tử) vì phần tử sẽ bị chuyển chỗ trong DOM
    list.setPointerCapture(e.pointerId);
  });
  list.addEventListener('pointermove', (e) => {
    if (!d || e.pointerId !== d.pid) return;
    d.lastY = e.clientY;
    if (!d.started) {
      if (Math.abs(e.clientY - d.startY) < 4) return;
      d.started = true; sorting = api;
      d.li.classList.add('dragging');
      list.classList.add('sorting');
      raf = requestAnimationFrame(autoScroll);
    }
    move();
  });
  // kéo sát mép trên/dưới thì danh sách tự cuộn
  function autoScroll() {
    if (!d || !d.started) return;
    const r = list.getBoundingClientRect(), edge = 28;
    let v = 0;
    if (d.lastY < r.top + edge) v = -Math.ceil((r.top + edge - d.lastY) / 3);
    else if (d.lastY > r.bottom - edge) v = Math.ceil((d.lastY - (r.bottom - edge)) / 3);
    if (v) { const before = list.scrollTop; list.scrollTop += v; if (list.scrollTop !== before) move(); }
    raf = requestAnimationFrame(autoScroll);
  }
  function move() {
    const li = d.li;
    const lr = list.getBoundingClientRect();
    const h = li.offsetHeight;
    const want = Math.min(list.scrollHeight - h, Math.max(0, d.lastY - lr.top + list.scrollTop - d.grabDy));
    // vị trí mới = số phần tử khác có tâm nằm phía trên tâm phần tử đang kéo
    const others = items().filter((n) => n !== li);
    const center = want + h / 2;
    let idx = 0;
    for (const n of others) if (n.offsetTop + n.offsetHeight / 2 < center) idx++;
    const cur = items().indexOf(li);
    if (idx !== cur) {
      flip(list, () => list.insertBefore(li, others[idx] || null), li);
      o.onMove(cur, idx);
    }
    li.style.transform = 'translateY(' + (want - li.offsetTop) + 'px) scale(1.04)';
  }
  function end(cancel) {
    if (!d) return;
    const x = d; d = null;
    cancelAnimationFrame(raf);
    try { list.releasePointerCapture(x.pid); } catch (e) {}
    if (!x.started) return;
    if (sorting === api) sorting = null;
    list.classList.remove('sorting');
    let to = items().indexOf(x.li);
    if (cancel && to !== x.from) {
      flip(list, () => {
        list.removeChild(x.li);
        list.insertBefore(x.li, items()[x.from] || null);
      }, x.li);
      o.onMove(to, x.from);
      to = x.from;
    }
    // bay về đúng ô rồi hạ xuống, kèm pop nhẹ
    x.li.style.transition = 'transform var(--t-med) var(--ease-out), box-shadow var(--t-med) var(--ease-out)';
    x.li.style.transform = '';
    x.li.classList.remove('dragging');
    x.li.classList.add('dropped');
    setTimeout(() => { x.li.classList.remove('dropped'); x.li.style.transition = ''; if (o.onEnd) o.onEnd(to !== x.from); }, REDUCED ? 0 : 240);
  }
  list.addEventListener('pointerup', (e) => { if (d && e.pointerId === d.pid) end(false); });
  list.addEventListener('pointercancel', () => end(true));
  list.addEventListener('lostpointercapture', () => { if (d) end(false); });
  return api;
}

/* đổi thứ tự layer */
let layersBefore = null;
makeSortable(el.layerList, {
  item: 'li.layer',
  onPick: (li) => { const L = layerById(li.dataset.id); if (L) setActive(L); layersBefore = S.layers.slice(); },
  onMove: (from, to) => { const [L] = S.layers.splice(from, 1); S.layers.splice(to, 0, L); },
  onEnd: (changed) => {
    renderLayerList();
    if (!changed || !layersBefore) return;
    const before = layersBefore, after = S.layers.slice();
    pushHist({ label: 'Đổi thứ tự layer', undo: () => setLayerOrder(before), redo: () => setLayerOrder(after) });
  }
});
function setLayerOrder(arr) {
  S.layers = arr.slice();
  flipList(() => renderLayerList());
}

/* ---------- draw order (của layer đang chọn) ---------- */
// orderNames: tên slot theo thứ tự hiển thị, phần tử 0 nằm trên cùng (vẽ sau cùng)
function initOrder(L, prevNames, prevMoved) {
  const names = L.skeleton.slots.map((s) => s.data.name).reverse();
  L.origNames = names;
  if (prevNames && prevMoved && prevMoved.size) {
    // nạp lại file: giữ thứ tự đã chỉnh, slot mới chèn theo vị trí gốc
    const has = new Set(names);
    const kept = prevNames.filter((n) => has.has(n));
    const keptSet = new Set(kept);
    names.forEach((n, i) => { if (!keptSet.has(n)) kept.splice(Math.min(i, kept.length), 0, n); });
    L.orderNames = kept;
    L.movedNames = new Set([...prevMoved].filter((n) => has.has(n)));
  } else {
    L.orderNames = names.slice();
    L.movedNames = new Set();
  }
  syncDrawArr(L);
}
function syncDrawArr(L) {
  const by = new Map(L.skeleton.slots.map((s) => [s.data.name, s]));
  L.drawArr = L.orderNames.map((n) => by.get(n)).reverse();
}
const _orderKeys = new WeakMap();
function hasOrderKeys(anim) {
  let v = _orderKeys.get(anim);
  if (v === undefined) { v = anim.timelines.some((t) => t instanceof spine.DrawOrderTimeline); _orderKeys.set(anim, v); }
  return v;
}

// slot đã được kéo đổi chỗ và hiện không còn nằm giữa 2 slot cũ
function editedSlots(L) {
  const out = [];
  if (!L || !L.orderNames || !L.movedNames.size) return out;
  const pos = new Map(L.origNames.map((n, i) => [n, i]));
  L.orderNames.forEach((n, i) => {
    if (!L.movedNames.has(n)) return;
    const o = pos.get(n);
    const up = L.orderNames[i - 1], dn = L.orderNames[i + 1];
    if (up !== L.origNames[o - 1] || dn !== L.origNames[o + 1]) out.push({ name: n, up, dn });
  });
  return out;
}

function slotAttachmentName(L, name) {
  const s = L.skeleton && L.skeleton.findSlot(name);
  const a = s && s.getAttachment();
  return a ? a.name : '';
}

function renderOrderList() {
  if (sorting === orderSort) return;   // đang kéo thì không dựng lại danh sách
  const L = S.active;
  const keep = el.orderList.scrollTop;
  el.orderList.innerHTML = '';
  el.orderOf.textContent = L ? '· ' + L.name : '';
  if (!L || !L.ready) { el.orderCount.textContent = ''; el.orderNote.hidden = true; return; }
  const edited = new Set(editedSlots(L).map((x) => x.name));
  el.orderCount.textContent = L.orderNames.length + ' slot' + (edited.size ? ' · ' + edited.size + ' Edit' : '');
  updateOrderNote();
  const frag = document.createDocumentFragment();
  for (const n of L.orderNames) {
    const li = document.createElement('li');
    li.className = 'slot' + (edited.has(n) ? ' edited' : '') + (S.pinSlot === n ? ' on' : '');
    li.dataset.name = n;
    li.title = n + (slotAttachmentName(L, n) ? '\nẢnh: ' + slotAttachmentName(L, n) : '') + '\nGiữ và kéo để đổi thứ tự';
    li.innerHTML = '<span class="grip" aria-hidden="true"><svg><use href="#i-grip"/></svg></span><span class="nm"></span>' +
      (edited.has(n) ? '<span class="tag edit" title="Đã đổi thứ tự kể từ lúc mở app">Edit</span>' : '');
    li.querySelector('.nm').textContent = n;
    li.onmouseenter = () => { if (!sorting) S.hoverSlot = n; };
    li.onmouseleave = () => { S.hoverSlot = null; };
    frag.appendChild(li);
  }
  el.orderList.appendChild(frag);
  applyOrderFilter();
  el.orderList.scrollTop = keep;
}

function applyOrderFilter() {
  const q = el.orderFilter.value.trim().toLowerCase();
  for (const li of el.orderList.children) li.classList.toggle('f-hide', !!q && !(li.dataset.name || '').toLowerCase().includes(q));
  el.orderList.classList.toggle('filtering', !!q);
}
el.orderFilter.addEventListener('input', applyOrderFilter);

let orderPicked = null, orderBefore = null;
const orderSort = makeSortable(el.orderList, {
  item: 'li.slot',
  enabled: () => {
    if (!el.orderFilter.value.trim()) return true;
    toast('Xoá ô lọc để kéo đổi thứ tự');
    return false;
  },
  onPick: (li) => {
    orderPicked = li.dataset.name;
    const L = S.active;
    orderBefore = L ? { names: L.orderNames.slice(), moved: [...L.movedNames] } : null;
    S.pinSlot = S.pinSlot === orderPicked ? null : orderPicked;
    for (const x of el.orderList.children) x.classList.toggle('on', x.dataset.name === S.pinSlot);
  },
  onMove: (from, to) => {
    const L = S.active; if (!L) return;
    const [n] = L.orderNames.splice(from, 1);
    L.orderNames.splice(to, 0, n);
    syncDrawArr(L);
  },
  onEnd: (changed) => {
    const L = S.active;
    if (L && changed && orderPicked) {
      L.movedNames.add(orderPicked); S.pinSlot = orderPicked;
      const before = orderBefore, after = { names: L.orderNames.slice(), moved: [...L.movedNames] }, slot = orderPicked;
      if (before) pushHist({ label: 'Đổi thứ tự slot ' + slot, layers: [L], undo: () => setOrder(L, before, slot), redo: () => setOrder(L, after, slot) });
    }
    renderOrderList();
    updateExportCount();
  }
});

/* ---------- hoàn tác / làm lại (tối đa 10 bước) ---------- */
const HIST_MAX = 10;
const H = { undo: [], redo: [], busy: false };
function pushHist(entry) {
  H.undo.push(entry);
  if (H.undo.length > HIST_MAX) H.undo.shift();
  H.redo = [];
  gcLayers();
  updateHistBtns();
}
// huỷ hẳn các layer đã gỡ mà không còn bước hoàn tác nào cần tới
function gcLayers() {
  const need = new Set();
  for (const e of H.undo.concat(H.redo)) for (const L of e.layers || []) need.add(L);
  for (const L of [...S.kept]) if (!need.has(L) && !S.layers.includes(L)) { S.kept.delete(L); disposeLayer(L); }
}
async function runHist(from, to, kind) {
  if (H.busy || sorting || !from.length) {
    if (!from.length) toast(kind === 'undo' ? 'Không còn bước nào để hoàn tác' : 'Không còn bước nào để làm lại');
    return;
  }
  H.busy = true;
  const e = from.pop();
  try { await e[kind](); } catch (err) { console.error(err); }
  to.push(e);
  H.busy = false;
  toast((kind === 'undo' ? 'Hoàn tác: ' : 'Làm lại: ') + e.label);
  updateHistBtns();
  renderOrderList();
  updateExportCount();
}
function undo() { return runHist(H.undo, H.redo, 'undo'); }
function redo() { return runHist(H.redo, H.undo, 'redo'); }
function updateHistBtns() {
  const u = H.undo[H.undo.length - 1], r = H.redo[H.redo.length - 1];
  el.btnUndo.disabled = !u; el.btnRedo.disabled = !r;
  el.btnUndo.title = u ? 'Hoàn tác: ' + u.label + ' (Ctrl+Z) · còn ' + H.undo.length + ' bước' : 'Hoàn tác (Ctrl+Z)';
  el.btnRedo.title = r ? 'Làm lại: ' + r.label + ' (Ctrl+Y) · còn ' + H.redo.length + ' bước' : 'Làm lại (Ctrl+Y)';
}
el.btnUndo.onclick = undo;
el.btnRedo.onclick = redo;

// đặt lại thứ tự slot của 1 layer (hoàn tác / làm lại), chuyển sang layer đó để thấy thay đổi
async function setOrder(L, st, slot) {
  if (!S.layers.includes(L)) return;
  if (L.skeleton) initOrder(L, st.names, new Set(st.moved.length ? st.moved : ['\u0000']));
  else { L.orderNames = st.names.slice(); L.movedNames = new Set(st.moved); }
  L.movedNames = new Set(st.moved);
  if (S.active !== L) await setActive(L);
  S.pinSlot = slot;
  renderOrderList();
  const li = [...el.orderList.children].find((x) => x.dataset.name === slot);
  if (li) li.scrollIntoView({ block: 'nearest' });
}

/* ---------- xuất file có nhãn Edit ---------- */
function exportJobs() {
  const jobs = new Map();
  for (const L of S.layers) {
    if (!L.ready) continue;
    const k = P.norm(L.imagesDir).toLowerCase();
    if (!jobs.has(k)) jobs.set(k, { imagesDir: L.imagesDir.replace(/\//g, window.api.sep), images: new Set(), md: [] });
    const job = jobs.get(k);
    for (const r of L.editedImages) job.images.add(r);
    const ed = editedSlots(L);
    if (ed.length) job.md.push({ name: stripExt(L.name) + '_draw_order.md', text: orderMd(L, ed) });
  }
  return [...jobs.values()].filter((j) => j.images.size || j.md.length).map((j) => ({ ...j, images: [...j.images] }));
}

function orderMd(L, ed) {
  const now = new Date();
  const lines = [
    '# Draw order đã chỉnh: ' + L.name,
    '',
    'Xuất lúc ' + now.toLocaleTimeString('vi-VN') + ' ' + now.toLocaleDateString('vi-VN') + '.',
    'Mỗi dòng: tên layer trên - tên layer đã đổi - tên layer dưới. `---` là không có (đã nằm trên cùng hoặc dưới cùng).',
    ''
  ];
  for (const x of ed) lines.push((x.up || '---') + ' - ' + x.name + ' - ' + (x.dn || '---'));
  return lines.join('\n') + '\n';
}

function updateExportCount() {
  let n = 0;
  for (const j of exportJobs()) n += j.images.length + j.md.length;
  el.exportCnt.textContent = n ? String(n) : '';
  el.btnExport.disabled = !n;
  el.btnExport.title = n ? 'Xuất ' + n + ' file có nhãn Edit vào thư mục images/Edit (Ctrl+E)' : 'Chưa có file nào có nhãn Edit';
}

async function exportEdit() {
  const jobs = exportJobs();
  if (!jobs.length) { toast('Chưa có file nào có nhãn Edit'); return; }
  const res = await window.api.exportEdit(jobs);
  const parts = [];
  if (res.images) parts.push(res.images + ' ảnh');
  if (res.md) parts.push(res.md + ' file draw order');
  if (res.errors.length) toast('Có ' + res.errors.length + ' file không xuất được: ' + res.errors[0], 5000);
  else toast('Đã xuất ' + parts.join(' và ') + ' vào ' + (res.dirs.length === 1 ? relTo(P.norm(res.dirs[0]), S.active ? S.active.jsonDir : '') : res.dirs.length + ' thư mục Edit'), 3500);
  if (res.dirs.length === 1) window.api.openPath(res.dirs[0]);
}
el.btnExport.onclick = exportEdit;

/* ---------- danh sách ảnh trong thư mục (của layer đang chọn) ---------- */
function stripExt(p) { const i = p.lastIndexOf('.'); return i < 0 ? p : p.slice(0, i); }

// đọc danh sách ảnh trong thư mục của 1 layer, đánh dấu ảnh đã sửa kể từ lúc mở app.
// Ảnh lưu lại nhưng giống hệt bản gốc (vd sửa rồi undo trong Photoshop rồi lưu) thì không tính là đã sửa.
const osPath = (p) => p.replace(/\//g, window.api.sep);
async function scanImages(L) {
  let files = [];
  try { files = await window.api.listImages(L.imagesDir); } catch (e) { files = []; }
  L.files = files;
  const full = (f) => osPath(P.join(L.imagesDir, f.rel));
  // ảnh chưa đổi từ lúc mở app: lưu bản gốc để so về sau (không cần chờ)
  const fresh = files.filter((f) => f.mtime <= S.appStart).map(full);
  if (fresh.length) window.api.baseline(fresh);
  const changed = files.filter((f) => f.mtime > S.appStart);
  let res = [];
  if (changed.length) {
    try { res = await window.api.checkEdited(changed.map((f) => ({ path: full(f), mtime: f.mtime, size: f.size }))); }
    catch (e) { res = changed.map(() => true); }
  }
  L.editedImages = new Set(changed.filter((f, i) => res[i]).map((f) => f.rel));
}

async function refreshImageList(rescan) {
  const L = S.active;
  if (!L || !L.ready) { S.imgFiles = []; renderImageList(); return; }
  if (rescan !== false) { await scanImages(L); updateExportCount(); }
  if (S.active !== L) return;
  S.imgFiles = L.files.map((f) => {
    const key = P.norm(stripExt(f.rel)).toLowerCase();
    const used = L.usedFiles.has(P.norm(P.join(L.imagesDir, f.rel)).toLowerCase());
    return { rel: f.rel, key, used, missing: false, edited: L.editedImages.has(f.rel) };
  });
  const miss = (L.missingKeys || []).map((rel) => ({ rel, key: P.norm(rel).toLowerCase(), used: true, missing: true }));
  S.imgFiles = miss.concat(S.imgFiles);
  renderImageList();
}

function renderImageList() {
  const keepScroll = el.imgList.scrollTop;
  S.hoverKey = null;
  el.imgList.innerHTML = '';
  const items = S.imgFiles;
  const real = items.filter((i) => !i.missing);
  const usedCount = real.filter((i) => i.used).length;
  el.imgCount.textContent = real.length ? usedCount + '/' + real.length + ' đang dùng' : '';
  if (!items.length) {
    if (!S.active) return;
    const li = document.createElement('li'); li.className = 'empty-li';
    li.textContent = 'Thư mục không có ảnh'; el.imgList.appendChild(li); return;
  }
  for (const it of items) {
    const li = document.createElement('li');
    li.dataset.key = it.key;
    li.dataset.name = it.rel.toLowerCase();
    li.className = it.missing ? 'miss' : (it.used ? 'used' : '');
    if (S.pinKey === it.key) li.classList.add('pin');
    const slash = it.rel.lastIndexOf('/');
    const dir = slash >= 0 ? it.rel.slice(0, slash + 1) : '';
    const base = slash >= 0 ? it.rel.slice(slash + 1) : it.rel;
    li.title = it.rel + (it.missing ? ' (json cần ảnh này nhưng không thấy file)' : it.used ? '' : ' (json chưa dùng ảnh này)') + '\nDouble-click: mở trong Explorer';
    const nm = document.createElement('span'); nm.className = 'nm';
    if (dir) { const i = document.createElement('i'); i.textContent = dir; nm.appendChild(i); }
    nm.appendChild(document.createTextNode(base));
    li.appendChild(nm);
    if (it.missing) { const t = document.createElement('span'); t.className = 'tag'; t.textContent = 'thiếu'; li.appendChild(t); }
    if (it.edited) { const t = document.createElement('span'); t.className = 'tag edit'; t.textContent = 'Edit'; t.title = 'Ảnh đã sửa kể từ lúc mở app'; li.appendChild(t); }
    li.onmouseenter = () => { S.hoverKey = it.key; };
    li.onmouseleave = () => { S.hoverKey = null; };
    li.onclick = () => {
      S.pinKey = S.pinKey === it.key ? null : it.key;
      for (const x of el.imgList.children) x.classList.toggle('pin', x.dataset.key === S.pinKey);
    };
    // double-click: mở Windows Explorer, chọn sẵn file ảnh này
    li.ondblclick = async () => {
      const L = S.active; if (!L || !L.imagesDir) return;
      // 2 lần click đã bật rồi tắt ghim, giữ ghim lại cho ảnh vừa double-click
      S.pinKey = it.key;
      for (const x of el.imgList.children) x.classList.toggle('pin', x.dataset.key === S.pinKey);
      const file = P.join(L.imagesDir, it.missing ? it.rel + '.png' : it.rel);
      const ok = await window.api.showInFolder(file.replace(/\//g, window.api.sep));
      toast(!ok ? 'Không mở được thư mục ảnh' : it.missing ? 'Ảnh này đang thiếu, đã mở thư mục cần đặt ảnh' : 'Đã mở ' + P.base(it.rel) + ' trong Explorer');
    };
    el.imgList.appendChild(li);
  }
  applyImageFilter();
  el.imgList.scrollTop = keepScroll;
}

function applyImageFilter() {
  const q = el.imgFilter.value.trim().toLowerCase();
  for (const li of el.imgList.children) li.style.display = (!q || (li.dataset.name || '').includes(q)) ? '' : 'none';
}
el.imgFilter.addEventListener('input', applyImageFilter);

/* ---------- highlight ảnh được chọn / rê chuột ---------- */
let _rv = new Float32Array(2000);
function applyHighlight() {
  S.hlPolys = [];
  const L = S.active;
  const slotName = S.hoverSlot || (S.hoverKey ? null : S.pinSlot);
  const key = slotName ? null : (S.hoverKey || S.pinKey);
  let note = '';
  if ((key || slotName) && L && L.skeleton) {
    const it = key ? S.imgFiles.find((i) => i.key === key) : null;
    const hit = [];
    for (const slot of L.skeleton.drawOrder) {
      const a = slot.getAttachment();
      if (slotName ? (slot.data.name === slotName && a && (a.region || a instanceof spine.RegionAttachment)) : (a && a.region && a.region._key === key)) hit.push(slot);
    }
    if (hit.length) {
      // làm mờ phần còn lại (kể cả các layer khác) để ảnh được chọn nổi lên
      for (const O of S.layers) {
        if (!O.skeleton) continue;
        for (const slot of O.skeleton.slots) if (O !== L || !hit.includes(slot)) slot.color.a *= 0.22;
      }
      for (const slot of hit) {
        const a = slot.getAttachment();
        let n = 0;
        if (a instanceof spine.RegionAttachment) { a.computeWorldVertices(slot.bone, _rv, 0, 2); n = 4; }
        else if (a instanceof spine.MeshAttachment) {
          const len = a.worldVerticesLength;
          if (_rv.length < len) _rv = new Float32Array(len);
          a.computeWorldVertices(slot, 0, len, _rv, 0, 2);
          n = a.hullLength > 0 ? a.hullLength / 2 : len / 2;
        }
        const poly = [];
        for (let i = 0; i < n; i++) poly.push(_rv[i * 2], _rv[i * 2 + 1]);
        if (poly.length) S.hlPolys.push(poly);
      }
    } else if (!L.visible) note = 'Layer này đang ẩn';
    else if (slotName) note = 'Slot ' + slotName + ' không có ảnh ở skin hoặc khung hiện tại';
    else if (it && it.missing) note = 'Ảnh thiếu, đang hiện ô ca-rô hồng ở vị trí này';
    else if (it && !it.used) note = 'Ảnh này json chưa dùng nên không có trong preview';
    else note = 'Ảnh này không hiển thị ở skin hoặc khung hiện tại';
  }
  if (note !== S.hlNoteText) {
    S.hlNoteText = note;
    el.hlNote.textContent = note;
    el.hlNote.classList.toggle('show', !!note);
  }
}

const ovCtx = el.ov.getContext('2d');
function drawOverlay(now) {
  const dpr = window.devicePixelRatio || 1;
  ovCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ovCtx.clearRect(0, 0, cssW, cssH);
  if (!S.hlPolys.length) return;
  ovCtx.lineJoin = 'round';
  for (const poly of S.hlPolys) {
    ovCtx.beginPath();
    for (let i = 0; i < poly.length; i += 2) {
      const sx = (poly[i] - cam.position.x) * S.zoom + cssW / 2;
      const sy = cssH / 2 - (poly[i + 1] - cam.position.y) * S.zoom;
      if (i === 0) ovCtx.moveTo(sx, sy); else ovCtx.lineTo(sx, sy);
    }
    ovCtx.closePath();
    ovCtx.fillStyle = 'rgba(255,214,10,0.10)'; ovCtx.fill();
    ovCtx.setLineDash([]); ovCtx.lineWidth = 5; ovCtx.strokeStyle = 'rgba(0,0,0,0.6)'; ovCtx.stroke();
    ovCtx.setLineDash([9, 6]); ovCtx.lineDashOffset = -(now / 45) % 15;
    ovCtx.lineWidth = 2.5; ovCtx.strokeStyle = '#FFD60A'; ovCtx.stroke();
  }
  ovCtx.setLineDash([]);
}

/* ---------- màu nền ---------- */
function setBg(hex, save) {
  S.bg = hex;
  const n = parseInt(hex.slice(1), 16);
  S.bgRGB = [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255];
  el.stage.style.background = hex;
  el.bgPick.value = hex;
  for (const b of el.bgRow.querySelectorAll('.sw[data-c]')) b.classList.toggle('on', b.dataset.c.toLowerCase() === hex.toLowerCase());
  el.bgPick.parentElement.classList.toggle('on', ![...el.bgRow.querySelectorAll('.sw[data-c]')].some((b) => b.dataset.c.toLowerCase() === hex.toLowerCase()));
  // chữ hướng dẫn nổi rõ trên nền sáng
  const lum = 0.299 * S.bgRGB[0] + 0.587 * S.bgRGB[1] + 0.114 * S.bgRGB[2];
  el.empty.style.color = lum > 0.6 ? '#1F2126' : '';
  if (save) window.api.setSettings({ bg: hex });
}
for (const b of el.bgRow.querySelectorAll('.sw[data-c]')) b.onclick = () => setBg(b.dataset.c, true);
el.bgPick.oninput = () => setBg(el.bgPick.value, false);
el.bgPick.onchange = () => setBg(el.bgPick.value, true);

/* ---------- thêm json (1 hoặc nhiều file) ---------- */
async function addPaths(paths) {
  paths = (paths || []).filter(Boolean);
  if (!paths.length) return;
  const jsons = paths.filter((p) => P.ext(p) === '.json');
  if (!jsons.length) { toast('Chỉ mở được file .json xuất từ Spine'); return; }
  const wasEmpty = !S.layers.length;
  const added = [];
  let dup = 0;
  for (const raw of jsons) {
    const p = P.norm(raw);
    if (S.layers.some((L) => P.same(L.jsonPath, p))) { dup++; continue; }
    const L = makeLayer(p);
    // file mới thêm nằm trên cùng
    S.layers.unshift(L);
    added.push(L);
  }
  if (dup) toast(dup === 1 ? 'File này đã có trong danh sách layer' : dup + ' file đã có trong danh sách layer');
  if (!added.length) return;
  el.empty.style.display = 'none';
  flipList(() => renderLayerList());
  // layer đầu tiên được thêm (nằm trên cùng) thành layer đang chọn
  await setActive(added[added.length - 1]);
  const results = await Promise.all(added.slice().reverse().map((L) => loadLayer(L, false)));
  // gỡ các layer mở lỗi
  const ok = [];
  for (let i = 0; i < added.length; i++) {
    if (results[added.length - 1 - i]) ok.push(added[i]);
    else await removeLayer(added[i], { dispose: true, instant: true });
  }
  if (ok.length) {
    const pos = ok.map((L) => [L, S.layers.indexOf(L)]).sort((x, y) => x[1] - y[1]);
    pushHist({ label: 'Thêm ' + (ok.length === 1 ? ok[0].name : ok.length + ' json'), layers: ok,
      undo: async () => { for (const L of ok) await removeLayer(L, { instant: true }); },
      redo: async () => { for (const [L, i] of pos) await insertLayer(L, i); } });
  }
  if (S.active && S.active.ready) { fillUI(); await refreshImageList(); }
  if (wasEmpty) { requestAnimationFrame(fitView); }
  window.api.setSettings({ lastDir: P.dir(jsons[0]) });
}
el.btnOpen.onclick = async () => addPaths(await window.api.openDialog());
el.btnAddLayer.onclick = el.btnOpen.onclick;

let dragDepth = 0;
const hasFiles = (e) => e.dataTransfer && [...e.dataTransfer.types].includes('Files');
window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); dragDepth++; el.stage.classList.add('drag'); });
window.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; e.preventDefault(); if (--dragDepth <= 0) { dragDepth = 0; el.stage.classList.remove('drag'); } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault(); dragDepth = 0; el.stage.classList.remove('drag');
  const files = [...e.dataTransfer.files];
  if (files.length) addPaths(files.map((f) => window.api.pathForFile(f)));
});

/* ---------- xuất khung đang xem thành PSD ---------- */
// Mỗi layer json là 1 group, mỗi slot đang có ảnh là 1 layer PSD, đúng vị trí và thứ tự vẽ (dưới -> trên).
// 1 đơn vị Spine = 1 pixel. Vẽ từng slot riêng bằng WebGL nên giữ được xoay, scale, mesh biến dạng, màu, độ mờ.
const PSD_BLEND = ['normal', 'linear dodge', 'multiply', 'screen'];   // theo spine.BlendMode
const _pv = { v: new Float32Array(4096) };
function attVerts(slot) {
  const a = slot.getAttachment();
  if (a instanceof spine.RegionAttachment) { a.computeWorldVertices(slot.bone, _pv.v, 0, 2); return 8; }
  if (a instanceof spine.MeshAttachment) {
    const len = a.worldVerticesLength;
    if (_pv.v.length < len) _pv.v = new Float32Array(len);
    a.computeWorldVertices(slot, 0, len, _pv.v, 0, 2);
    return len;
  }
  return 0;
}
// slot bị thu về 0 (bone scale 0...) thì không còn kích thước để đặt vào PSD
function slotSize(slot) {
  const n = attVerts(slot);
  if (!n) return 0;
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (let i = 0; i < n; i += 2) {
    const x = _pv.v[i], y = _pv.v[i + 1];
    if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
  }
  return Math.min(x1 - x0, y1 - y0);
}
function slotAlpha(L, slot) { return slot.color.a * L.skeleton.color.a * ((slot.getAttachment() || {}).color || { a: 1 }).a; }

// đọc 1 vùng của framebuffer, lật lại theo chiều Photoshop (trên -> dưới), bỏ nhân alpha
function readRect(x, y, w, h) {
  const raw = new Uint8Array(w * h * 4);
  gl.readPixels(x, y, w, h, gl.RGBA, gl.UNSIGNED_BYTE, raw);
  const out = new Uint8ClampedArray(w * h * 4);
  const row = w * 4;
  for (let r = 0; r < h; r++) {
    const src = (h - 1 - r) * row, dst = r * row;
    for (let i = 0; i < row; i += 4) {
      const a = raw[src + i + 3];
      out[dst + i + 3] = a;
      if (a === 0) continue;
      if (a === 255) { out[dst + i] = raw[src + i]; out[dst + i + 1] = raw[src + i + 1]; out[dst + i + 2] = raw[src + i + 2]; }
      else {
        const k = 255 / a;
        out[dst + i] = raw[src + i] * k; out[dst + i + 1] = raw[src + i + 1] * k; out[dst + i + 2] = raw[src + i + 2] * k;
      }
    }
  }
  return out;
}
// cắt sát phần có điểm ảnh
function trimAlpha(data, w, h) {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (data[(y * w + x) * 4 + 3]) { if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y; }
  }
  if (x1 < 0) return null;
  const tw = x1 - x0 + 1, th = y1 - y0 + 1;
  if (tw === w && th === h) return { x: 0, y: 0, w, h, data };
  const out = new Uint8ClampedArray(tw * th * 4);
  for (let y = 0; y < th; y++) out.set(data.subarray(((y + y0) * w + x0) * 4, ((y + y0) * w + x1 + 1) * 4), y * tw * 4);
  return { x: x0, y: y0, w: tw, h: th, data: out };
}

// 4 góc ảnh gốc trên khung PSD (trên-trái, trên-phải, dưới-phải, dưới-trái) cho smart object.
// Region: lấy thẳng 4 góc. Mesh: chỉ khi mesh không bị biến dạng (UV -> vị trí là phép biến đổi affine),
// còn lại trả null để xuất thành layer ảnh thường.
function smartCorners(slot, toDoc) {
  const a = slot.getAttachment();
  const r = a && a.region;
  if (!r || !r._img || r._missing) return null;
  if (a instanceof spine.RegionAttachment) {
    attVerts(slot);
    const v = _pv.v;   // thứ tự của Spine: dưới-trái, trên-trái, trên-phải, dưới-phải
    return [toDoc(v[2], v[3]), toDoc(v[4], v[5]), toDoc(v[6], v[7]), toDoc(v[0], v[1])];
  }
  if (a instanceof spine.MeshAttachment) {
    const n = attVerts(slot);
    const uv = a.regionUVs;
    if (!uv || uv.length < 6 || uv.length !== n) return null;
    const pts = [];
    for (let i = 0; i < n; i += 2) pts.push(toDoc(_pv.v[i], _pv.v[i + 1]).concat([uv[i], uv[i + 1]]));
    // tìm 3 đỉnh không thẳng hàng để dựng phép affine UV -> khung PSD
    let best = null, area = 0;
    const step = Math.max(1, Math.floor(pts.length / 24));
    for (let i = 0; i < pts.length; i += step) for (let j = i + 1; j < pts.length; j += step) for (let k = j + 1; k < pts.length; k += step) {
      const A = pts[i], B = pts[j], C = pts[k];
      const ar = Math.abs((B[2] - A[2]) * (C[3] - A[3]) - (C[2] - A[2]) * (B[3] - A[3]));
      if (ar > area) { area = ar; best = [A, B, C]; }
    }
    if (!best || area < 1e-6) return null;
    const [A, B, C] = best;
    const du1 = B[2] - A[2], dv1 = B[3] - A[3], du2 = C[2] - A[2], dv2 = C[3] - A[3];
    const det = du1 * dv2 - du2 * dv1;
    const solve = (q1, q2) => [(q1 * dv2 - q2 * dv1) / det, (du1 * q2 - du2 * q1) / det];   // hệ số theo u, v
    const [xu, xv] = solve(B[0] - A[0], C[0] - A[0]);
    const [yu, yv] = solve(B[1] - A[1], C[1] - A[1]);
    const map = (u, v) => [A[0] + xu * (u - A[2]) + xv * (v - A[3]), A[1] + yu * (u - A[2]) + yv * (v - A[3])];
    for (const p of pts) {
      const [x, y] = map(p[2], p[3]);
      if (Math.abs(x - p[0]) > 0.75 || Math.abs(y - p[1]) > 0.75) return null;   // mesh đang bị biến dạng
    }
    return [map(0, 0), map(1, 0), map(1, 1), map(0, 1)];
  }
  return null;
}

// vẽ ảnh gốc theo 4 góc (hình bình hành) để làm ảnh hiển thị sẵn của smart object
function drawSmartCache(img, c) {
  const xs = c.map((p) => p[0]), ys = c.map((p) => p[1]);
  const L = Math.floor(Math.min(...xs)), T = Math.floor(Math.min(...ys));
  const w = Math.max(1, Math.ceil(Math.max(...xs)) - L), h = Math.max(1, Math.ceil(Math.max(...ys)) - T);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  g.imageSmoothingQuality = 'high';
  const iw = img.width, ih = img.height;
  g.setTransform((c[1][0] - c[0][0]) / iw, (c[1][1] - c[0][1]) / iw, (c[3][0] - c[0][0]) / ih, (c[3][1] - c[0][1]) / ih, c[0][0] - L, c[0][1] - T);
  g.drawImage(img, 0, 0);
  return { left: L, top: T, width: w, height: h, data: g.getImageData(0, 0, w, h).data };
}

// vùng clipping thành mask (trắng = hiện) trên khung PSD
function clipMask(slot, clip, toDoc) {
  const n = clip.worldVerticesLength;
  if (_pv.v.length < n) _pv.v = new Float32Array(n);
  clip.computeWorldVertices(slot, 0, n, _pv.v, 0, 2);
  const pts = [];
  for (let i = 0; i < n; i += 2) pts.push(toDoc(_pv.v[i], _pv.v[i + 1]));
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const L = Math.floor(Math.min(...xs)), T = Math.floor(Math.min(...ys));
  const w = Math.max(1, Math.ceil(Math.max(...xs)) - L), h = Math.max(1, Math.ceil(Math.max(...ys)) - T);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d');
  g.fillStyle = '#fff';
  g.beginPath();
  pts.forEach((p, i) => (i ? g.lineTo(p[0] - L, p[1] - T) : g.moveTo(p[0] - L, p[1] - T)));
  g.closePath(); g.fill();
  return { left: L, top: T, right: L + w, bottom: T + h, data: g.getImageData(0, 0, w, h).data };
}

/* ---------- mesh biến dạng -> Warp của Smart Object ----------
 * Photoshop: nội dung Smart Object (ảnh gốc, toạ độ pixel của ảnh) được uốn bằng lưới Warp
 * (mỗi ô là 1 mặt Bezier bậc 3, mỗi cạnh có 3*ô+1 điểm), rồi mới áp transform 4 góc.
 * Ở đây: transform = phép affine gần đúng nhất của cả mesh (để Ctrl+T vẫn thấy scale, góc xoay),
 * phần uốn còn lại nằm trong Warp. Lấy mẫu mesh trên lưới đều rồi tính điểm điều khiển để mặt Bezier
 * đi qua đúng các điểm mẫu. Sai số lớn (mesh gấp, chồng lên nhau) thì trả null để xuất layer ảnh thường. */
const WARP_CELLS = 10;
const WARP_MAX_ERR = 2;   // px
// ma trận nghịch đảo của Bernstein bậc 3 tại t = 0, 1/3, 2/3, 1 (để mặt Bezier đi qua điểm mẫu)
const BZ_INV = (() => {
  const B = (b, t) => [1, 3, 3, 1][b] * Math.pow(t, b) * Math.pow(1 - t, 3 - b);
  const M = [0, 1 / 3, 2 / 3, 1].map((t) => [0, 1, 2, 3].map((b) => B(b, t)));
  // nghịch đảo 4x4 bằng Gauss-Jordan
  const A = M.map((r, i) => r.concat([0, 1, 2, 3].map((j) => (i === j ? 1 : 0))));
  for (let c = 0; c < 4; c++) {
    let p = c; for (let r = c + 1; r < 4; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    [A[c], A[p]] = [A[p], A[c]];
    const d = A[c][c]; for (let j = 0; j < 8; j++) A[c][j] /= d;
    for (let r = 0; r < 4; r++) if (r !== c) { const f = A[r][c]; for (let j = 0; j < 8; j++) A[r][j] -= f * A[c][j]; }
  }
  return A.map((r) => r.slice(4));
})();
const bern = (t) => [(1 - t) ** 3, 3 * t * (1 - t) ** 2, 3 * t * t * (1 - t), t ** 3];
const dbern = (t) => [-3 * (1 - t) ** 2, 3 * (1 - t) ** 2 - 6 * t * (1 - t), 6 * t * (1 - t) - 3 * t * t, 3 * t * t];   // đạo hàm theo t

// mesh chỉ dùng 1 phần ảnh (phần đặc của ảnh nằm ngoài viền mesh) -> cần mask đúng hình mesh,
// vì Smart Object hiện nguyên ảnh còn Spine chỉ vẽ phần trong mesh
const _hullNeed = new WeakMap();
function meshNeedsMask(a) {
  if (_hullNeed.has(a)) return _hullNeed.get(a);
  let need = false;
  const img = a.region && a.region._img, uv = a.regionUVs, tri = a.triangles;
  if (img && uv && tri) {
    const w = img.width, h = img.height;
    const c1 = document.createElement('canvas'); c1.width = w; c1.height = h;
    const g1 = c1.getContext('2d'); g1.drawImage(img, 0, 0);
    const alpha = g1.getImageData(0, 0, w, h).data;
    const c2 = document.createElement('canvas'); c2.width = w; c2.height = h;
    const g2 = c2.getContext('2d'); g2.fillStyle = '#fff'; g2.strokeStyle = '#fff'; g2.lineWidth = 1;
    g2.beginPath();
    for (let i = 0; i < tri.length; i += 3) {
      g2.moveTo(uv[tri[i] * 2] * w, uv[tri[i] * 2 + 1] * h);
      g2.lineTo(uv[tri[i + 1] * 2] * w, uv[tri[i + 1] * 2 + 1] * h);
      g2.lineTo(uv[tri[i + 2] * 2] * w, uv[tri[i + 2] * 2 + 1] * h);
      g2.closePath();
    }
    g2.fill(); g2.stroke();
    const hull = g2.getImageData(0, 0, w, h).data;
    let solid = 0, out = 0;
    for (let i = 3; i < alpha.length; i += 4) if (alpha[i] >= 128) { solid++; if (hull[i] < 128) out++; }
    need = solid > 0 && out / solid > 0.01;
  }
  _hullNeed.set(a, need);
  return need;
}
// mask (trắng = hiện) đúng hình các tam giác mesh trên khung PSD
function meshMask(slot, toDoc) {
  const a = slot.getAttachment(), tri = a.triangles;
  const n = attVerts(slot);
  const pts = [];
  for (let i = 0; i < n; i += 2) pts.push(toDoc(_pv.v[i], _pv.v[i + 1]));
  const xs = pts.map((p) => p[0]), ys = pts.map((p) => p[1]);
  const L = Math.floor(Math.min(...xs)) - 1, T = Math.floor(Math.min(...ys)) - 1;
  const w = Math.max(1, Math.ceil(Math.max(...xs)) - L + 1), h = Math.max(1, Math.ceil(Math.max(...ys)) - T + 1);
  const cv = document.createElement('canvas'); cv.width = w; cv.height = h;
  const g = cv.getContext('2d'); g.fillStyle = '#fff'; g.strokeStyle = '#fff'; g.lineWidth = 0.75;
  g.beginPath();
  for (let i = 0; i < tri.length; i += 3) {
    const p0 = pts[tri[i]], p1 = pts[tri[i + 1]], p2 = pts[tri[i + 2]];
    g.moveTo(p0[0] - L, p0[1] - T); g.lineTo(p1[0] - L, p1[1] - T); g.lineTo(p2[0] - L, p2[1] - T); g.closePath();
  }
  g.fill(); g.stroke();   // viền mảnh để không hở khe giữa các tam giác
  return { left: L, top: T, right: L + w, bottom: T + h, data: g.getImageData(0, 0, w, h).data };
}

// dựng lưới Warp K x K ô: lấy mẫu, tính điểm điều khiển để mặt Bezier đi qua điểm mẫu,
// rồi kiểm tra sai số ở các đỉnh mesh và kiểm tra lưới không tự gập
function buildWarpGrid(K, iw, ih, field, inv, fwd, U, P) {
  const G = 3 * K + 1;
  const S = [];
  for (let j = 0; j < G; j++) for (let i = 0; i < G; i++) {
    const d = field(i / (G - 1) * iw, j / (G - 1) * ih);
    S.push(inv(d[0], d[1]));   // về toạ độ ảnh gốc (trước transform)
  }
  // mỗi ô: C = Binv * S * Binv^T (cạnh chung giữa các ô chỉ phụ thuộc điểm mẫu trên cạnh nên khớp nhau)
  const C = S.map((p) => p.slice());
  for (let pj = 0; pj < K; pj++) for (let pi = 0; pi < K; pi++) {
    for (let c = 0; c < 2; c++) {
      const s4 = [0, 1, 2, 3].map((a2) => [0, 1, 2, 3].map((b2) => S[(3 * pj + a2) * G + 3 * pi + b2][c]));
      const tmp = BZ_INV.map((row) => [0, 1, 2, 3].map((b2) => row[0] * s4[0][b2] + row[1] * s4[1][b2] + row[2] * s4[2][b2] + row[3] * s4[3][b2]));
      for (let a2 = 0; a2 < 4; a2++) for (let b2 = 0; b2 < 4; b2++) {
        C[(3 * pj + a2) * G + 3 * pi + b2][c] = tmp[a2][0] * BZ_INV[b2][0] + tmp[a2][1] * BZ_INV[b2][1] + tmp[a2][2] * BZ_INV[b2][2] + tmp[a2][3] * BZ_INV[b2][3];
      }
    }
  }
  const evalC = (x, y) => {   // điểm trong ảnh gốc -> sau Warp (vẫn toạ độ ảnh gốc)
    const fu = Math.min(K - 1e-9, Math.max(0, x / iw * K)), fv = Math.min(K - 1e-9, Math.max(0, y / ih * K));
    const pi = Math.floor(fu), pj = Math.floor(fv);
    const bu = bern(fu - pi), bv = bern(fv - pj);
    let X = 0, Y = 0;
    for (let a2 = 0; a2 < 4; a2++) for (let b2 = 0; b2 < 4; b2++) {
      const w = bv[a2] * bu[b2], q = C[(3 * pj + a2) * G + 3 * pi + b2];
      X += w * q[0]; Y += w * q[1];
    }
    return [X, Y];
  };
  let err = 0;
  for (let i = 0; i < U.length; i++) {
    const q = evalC(U[i][0], U[i][1]);
    const f = fwd(q[0], q[1]);
    err = Math.max(err, Math.hypot(f[0] - P[i][0], f[1] - P[i][1]));
  }
  if (!(err <= WARP_MAX_ERR)) return { ok: false };
  // lưới trong toạ độ ảnh gốc phải giữ chiều ở mọi chỗ: tính định thức Jacobian đúng của mặt Bezier
  // (ảnh gốc không biến dạng = 1). Dưới 0.08 là sắp gập hoặc đã gập -> không dùng lưới này
  const N = Math.max(120, 12 * K);
  const su = K / iw, sv = K / ih;
  for (let j = 0; j <= N; j++) {
    const fv = Math.min(K - 1e-9, j / N * K), pj = Math.floor(fv), tv = fv - pj;
    const bv = bern(tv), dv = dbern(tv);
    for (let i = 0; i <= N; i++) {
      const fu = Math.min(K - 1e-9, i / N * K), pi = Math.floor(fu), tu = fu - pi;
      const bu = bern(tu), du = dbern(tu);
      let xu = 0, yu = 0, xv = 0, yv = 0;
      for (let a2 = 0; a2 < 4; a2++) for (let b2 = 0; b2 < 4; b2++) {
        const q = C[(3 * pj + a2) * G + 3 * pi + b2];
        const wu = bv[a2] * du[b2], wv = dv[a2] * bu[b2];
        xu += wu * q[0]; yu += wu * q[1]; xv += wv * q[0]; yv += wv * q[1];
      }
      if (!((xu * yv - xv * yu) * su * sv > 0.08)) return { ok: false };
    }
  }
  return { ok: true, C, err };
}

function meshWarp(slot, toDoc) {
  const a = slot.getAttachment();
  const r = a && a.region;
  if (!(a instanceof spine.MeshAttachment) || !r || !r._img || r._missing) return null;
  const n = attVerts(slot);
  const uv = a.regionUVs, tri = a.triangles;
  if (!uv || uv.length !== n || !tri || tri.length < 3) return null;
  const iw = r._img.width, ih = r._img.height;
  const P = [], U = [];
  for (let i = 0; i < n; i += 2) { P.push(toDoc(_pv.v[i], _pv.v[i + 1])); U.push([uv[i] * iw, uv[i + 1] * ih]); }

  // affine gần đúng nhất (bình phương tối thiểu): doc = [cx, cy, 1] * K
  const N = [[0, 0, 0], [0, 0, 0], [0, 0, 0]], bx = [0, 0, 0], by = [0, 0, 0];
  for (let i = 0; i < U.length; i++) {
    const row = [U[i][0], U[i][1], 1];
    for (let p = 0; p < 3; p++) { for (let q = 0; q < 3; q++) N[p][q] += row[p] * row[q]; bx[p] += row[p] * P[i][0]; by[p] += row[p] * P[i][1]; }
  }
  const solve3 = (m, b) => {
    const A = m.map((row, i) => row.concat([b[i]]));
    for (let c = 0; c < 3; c++) {
      let p = c; for (let r2 = c + 1; r2 < 3; r2++) if (Math.abs(A[r2][c]) > Math.abs(A[p][c])) p = r2;
      if (Math.abs(A[p][c]) < 1e-9) return null;
      [A[c], A[p]] = [A[p], A[c]];
      for (let r2 = 0; r2 < 3; r2++) if (r2 !== c) { const f = A[r2][c] / A[c][c]; for (let j = c; j < 4; j++) A[r2][j] -= f * A[c][j]; }
    }
    return [A[0][3] / A[0][0], A[1][3] / A[1][1], A[2][3] / A[2][2]];
  };
  const kx = solve3(N, bx), ky = solve3(N, by);
  if (!kx || !ky) return null;
  const fwd = (x, y) => [kx[0] * x + kx[1] * y + kx[2], ky[0] * x + ky[1] * y + ky[2]];
  const det = kx[0] * ky[1] - kx[1] * ky[0];
  if (Math.abs(det) < 1e-9) return null;
  const inv = (X, Y) => { const dx = X - kx[2], dy = Y - ky[2]; return [(ky[1] * dx - kx[1] * dy) / det, (-ky[0] * dx + kx[0] * dy) / det]; };

  // tam giác của mesh phải cùng chiều với ảnh gốc; mesh tự gập (tam giác bị lật) thì Warp không diễn tả được
  const T = [];
  let flipped = 0;
  for (let i = 0; i < tri.length; i += 3) {
    const A0 = U[tri[i]], B0 = U[tri[i + 1]], C0 = U[tri[i + 2]];
    const d = (B0[1] - C0[1]) * (A0[0] - C0[0]) + (C0[0] - B0[0]) * (A0[1] - C0[1]);
    if (Math.abs(d) <= 1e-9) continue;
    T.push([tri[i], tri[i + 1], tri[i + 2], d]);
    const Pa = P[tri[i]], Pb = P[tri[i + 1]], Pc = P[tri[i + 2]];
    const dd = (Pb[1] - Pc[1]) * (Pa[0] - Pc[0]) + (Pc[0] - Pb[0]) * (Pa[1] - Pc[1]);
    if (Math.abs(dd) > 0.25 && Math.sign(dd) !== Math.sign(d) * Math.sign(det)) flipped++;
  }
  if (!T.length || flipped) return null;

  // vị trí trên khung PSD của 1 điểm trong ảnh gốc: trong mesh thì nội suy theo tam giác chứa nó;
  // ngoài mesh (vùng trong suốt) thì lấy phép affine chung + độ lệch trung bình của các đỉnh gần đó,
  // để lưới mềm, không bị vặn gập (Photoshop báo lỗi Transform khi lưới Warp tự gập)
  const D = U.map((u, i) => { const f = fwd(u[0], u[1]); return [P[i][0] - f[0], P[i][1] - f[1]]; });
  const diag2 = iw * iw + ih * ih;
  const field = (x, y) => {
    for (const t of T) {
      const A0 = U[t[0]], B0 = U[t[1]], C0 = U[t[2]];
      const l0 = ((B0[1] - C0[1]) * (x - C0[0]) + (C0[0] - B0[0]) * (y - C0[1])) / t[3];
      const l1 = ((C0[1] - A0[1]) * (x - C0[0]) + (A0[0] - C0[0]) * (y - C0[1])) / t[3];
      const l2 = 1 - l0 - l1;
      if (l0 >= -1e-6 && l1 >= -1e-6 && l2 >= -1e-6) {
        return [P[t[0]][0] * l0 + P[t[1]][0] * l1 + P[t[2]][0] * l2, P[t[0]][1] * l0 + P[t[1]][1] * l1 + P[t[2]][1] * l2];
      }
    }
    let sw = 0, dx = 0, dy = 0;
    for (let i = 0; i < U.length; i++) {
      const d2 = (U[i][0] - x) ** 2 + (U[i][1] - y) ** 2 + diag2 * 1e-6;
      const w = 1 / (d2 * d2);
      sw += w; dx += w * D[i][0]; dy += w * D[i][1];
    }
    const f = fwd(x, y);
    return [f[0] + dx / sw, f[1] + dy / sw];
  };

  // thử lưới 10x10, còn gập hoặc lệch thì thử lưới thưa hơn (mềm hơn)
  let K = 0, G = 0, C = null, err = 0;
  for (const k of [WARP_CELLS, 8, 6, 4]) {
    const r = buildWarpGrid(k, iw, ih, field, inv, fwd, U, P);
    if (r.ok) { K = k; G = 3 * k + 1; C = r.C; err = r.err; break; }
  }
  if (!C) return null;
  const slice = (len) => Array.from({ length: K + 1 }, (_, i) => i / K * len);
  return {
    corners: [fwd(0, 0), fwd(iw, 0), fwd(iw, ih), fwd(0, ih)],
    warp: { rows: G, cols: G, sliceX: slice(iw), sliceY: slice(ih), points: C.map((p) => ({ x: p[0], y: p[1] })) },
    err
  };
}

function buildPsd() {
  const vis = S.layers.filter((L) => L.ready && L.visible && L.skeleton);
  if (!vis.length) return { error: 'Chưa có layer json nào đang hiện để xuất' };
  vis.forEach(poseLayer);
  // khung bao của mọi slot đang có ảnh
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const L of vis) for (const slot of L.skeleton.drawOrder) {
    if (slotAlpha(L, slot) <= 0 || slotSize(slot) < 0.5) continue;   // slot đang tắt không tính vào khổ PSD
    const n = attVerts(slot);
    for (let i = 0; i < n; i += 2) {
      const x = _pv.v[i], y = _pv.v[i + 1];
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
    }
  }
  if (!isFinite(x0)) return { error: 'Khung này không có ảnh nào để xuất' };
  x0 = Math.floor(x0) - 2; y0 = Math.floor(y0) - 2; x1 = Math.ceil(x1) + 2; y1 = Math.ceil(y1) + 2;
  const W = x1 - x0, H = y1 - y0;
  const max = Math.min(gl.getParameter(gl.MAX_TEXTURE_SIZE), gl.getParameter(gl.MAX_RENDERBUFFER_SIZE), 16384);
  if (W > max || H > max) return { error: 'Khung quá lớn (' + W + '×' + H + ' px), tối đa ' + max + ' px' };
  const toDoc = (x, y) => [x - x0, y1 - y];   // toạ độ Spine (y lên trên) -> toạ độ PSD (y xuống dưới)

  // framebuffer tạm đúng kích thước khung
  const tex = gl.createTexture();
  gl.bindTexture(gl.TEXTURE_2D, tex);
  gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, W, H, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.NEAREST);
  gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.NEAREST);
  const fb = gl.createFramebuffer();
  gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
  gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, tex, 0);
  const camSave = { x: cam.position.x, y: cam.position.y, zoom: cam.zoom };
  cam.setViewport(W, H);
  cam.position.set(x0 + W / 2, y0 + H / 2, 0);
  cam.zoom = 1;
  gl.viewport(0, 0, W, H);
  // alpha của framebuffer phải đúng để ra layer trong suốt; khi vẽ riêng từng slot thì vẽ kiểu Normal,
  // blend mode của slot ghi vào layer PSD
  let forceNormal = false;
  gl.blendFunc = (src, dst) => {
    if (forceNormal) { src = gl.SRC_ALPHA; dst = gl.ONE_MINUS_SRC_ALPHA; }
    gl.blendFuncSeparate(src, dst, gl.ONE, gl.ONE_MINUS_SRC_ALPHA);
  };
  const clear = () => { gl.clearColor(0, 0, 0, 0); gl.clear(gl.COLOR_BUFFER_BIT); };
  // vẽ riêng 1 slot màu gốc (trắng, đủ độ đậm), không clipping -> vùng điểm ảnh đã cắt sát
  const renderPlain = (L, slot) => {
    const n = attVerts(slot);
    let sx0 = Infinity, sy0 = Infinity, sx1 = -Infinity, sy1 = -Infinity;
    for (let i = 0; i < n; i += 2) {
      const x = _pv.v[i] - x0, y = _pv.v[i + 1] - y0;
      if (x < sx0) sx0 = x; if (x > sx1) sx1 = x; if (y < sy0) sy0 = y; if (y > sy1) sy1 = y;
    }
    const rx = Math.max(0, Math.floor(sx0) - 1), ry = Math.max(0, Math.floor(sy0) - 1);
    const rw = Math.min(W, Math.ceil(sx1) + 1) - rx, rh = Math.min(H, Math.ceil(sy1) + 1) - ry;
    if (rw <= 0 || rh <= 0) return null;
    const att = slot.getAttachment(), sk = L.skeleton;
    const save = [slot.color.r, slot.color.g, slot.color.b, slot.color.a, att.color.r, att.color.g, att.color.b, att.color.a, sk.color.r, sk.color.g, sk.color.b, sk.color.a];
    slot.color.set(1, 1, 1, 1); att.color.set(1, 1, 1, 1); sk.color.set(1, 1, 1, 1);
    clear();
    renderer.begin();
    renderer.drawSkeleton(sk, false, slot.data.index, slot.data.index);   // chỉ slot này, bỏ qua clipping
    renderer.end();
    slot.color.set(save[0], save[1], save[2], save[3]); att.color.set(save[4], save[5], save[6], save[7]); sk.color.set(save[8], save[9], save[10], save[11]);
    const t = trimAlpha(readRect(rx, ry, rw, rh), rw, rh);
    return t ? { left: rx + t.x, top: H - (ry + rh) + t.y, width: t.w, height: t.h, data: t.data } : null;
  };

  const groups = [];
  const files = new Map();   // đường dẫn ảnh gốc -> id nội dung smart object (ảnh dùng nhiều chỗ thì chung 1 nội dung)
  let composite = null;
  const stat = { smart: 0, warp: 0, raster: 0, clip: 0, tint: 0, dark: 0, hidden: 0, hull: 0 };
  try {
    // ảnh gộp (để Photoshop và trình xem ảnh hiện thumbnail)
    clear();
    renderer.begin();
    for (let i = vis.length - 1; i >= 0; i--) renderer.drawSkeleton(vis[i].skeleton, false);
    renderer.end();
    composite = readRect(0, 0, W, H);

    forceNormal = true;
    // group từ layer json dưới cùng lên trên cùng
    for (let gi = vis.length - 1; gi >= 0; gi--) {
      const L = vis[gi];
      const slots = L.skeleton.drawOrder;
      const alphas = slots.map((s) => s.color.a);
      const items = [];
      let target = items, clipEnd = null;
      for (const slot of slots) {
        const att = slot.getAttachment();
        if (att instanceof spine.ClippingAttachment) {
          // clipping -> group có layer mask, chứa các slot bị cắt
          const m = clipMask(slot, att, toDoc);
          const grp = { type: 'group', name: 'Clip · ' + (att.name || slot.data.name), mask: m, children: [] };
          items.push(grp);
          target = grp.children;
          clipEnd = att.endSlot || null;
          stat.clip++;
          continue;
        }
        // slot alpha 0 (đang tắt bằng màu) vẫn xuất nhưng tắt mắt; slot bị thu về 0 thì bỏ
        const n = slotSize(slot) >= 0.5 ? attVerts(slot) : 0;
        const off = slotAlpha(L, slot) <= 0;
        if (n) {
          const blend = PSD_BLEND[slot.data.blendMode] || 'normal';
          // tên layer = đường dẫn ảnh trong thư mục images (vd light_fbf/light_fbf_9), để script Photoshop
          // xuất lại đúng chỗ; ảnh không có đường dẫn thì dùng tên attachment
          const name = (att.region && att.region._path) || att.name || slot.data.name;
          const corners = smartCorners(slot, toDoc);
          const mw = corners ? null : meshWarp(slot, toDoc);
          if (corners || mw) {
            // smart object: nội dung là ảnh gốc trong thư mục images, xoay/scale nằm ở transform
            const r = att.region;
            let fid = files.get(r._file);
            if (!fid) { fid = 'f' + (files.size + 1); files.set(r._file, fid); }
            // ảnh hiển thị sẵn của layer: ảnh gốc theo transform (mesh có Warp thì vẽ mesh, bỏ tint/độ mờ/clipping
            // vì 3 thứ đó đã nằm ở Color Overlay, Opacity và mask)
            const cache = corners ? drawSmartCache(r._img, corners) : renderPlain(L, slot);
            if (cache) {
              // tint của slot (ảnh x màu) -> hiệu ứng Color Overlay kiểu Multiply, ảnh gốc giữ nguyên
              const sc = L.skeleton.color, col = slot.color, ac = att.color;
              const tint = [sc.r * col.r * ac.r, sc.g * col.g * ac.g, sc.b * col.b * ac.b].map((v) => Math.round(Math.max(0, Math.min(1, v)) * 255));
              const tinted = tint.some((v) => v < 255);
              if (tinted) stat.tint++;
              if (slot.darkColor) stat.dark++;
              target.push({
                type: 'layer', name, blend, opacity: off ? 1 : Math.min(1, slotAlpha(L, slot)), hidden: off,
                left: cache.left, top: cache.top, width: cache.width, height: cache.height, data: cache.data,
                smart: { fileId: fid, transform: [].concat(...(corners || mw.corners)), width: r._img.width, height: r._img.height, warp: mw ? mw.warp : null },
                mask: att instanceof spine.MeshAttachment && meshNeedsMask(att) ? (stat.hull++, meshMask(slot, toDoc)) : null,
                tint: tinted ? tint : null
              });
              stat.smart++;
              if (mw) stat.warp++;
              if (off) stat.hidden++;
            }
          } else {
            // mesh đang biến dạng / ảnh thiếu: vẽ ra thành layer ảnh thường đúng như preview
            let sx0 = Infinity, sy0 = Infinity, sx1 = -Infinity, sy1 = -Infinity;
            for (let i = 0; i < n; i += 2) {
              const x = _pv.v[i] - x0, y = _pv.v[i + 1] - y0;
              if (x < sx0) sx0 = x; if (x > sx1) sx1 = x; if (y < sy0) sy0 = y; if (y > sy1) sy1 = y;
            }
            const rx = Math.max(0, Math.floor(sx0) - 1), ry = Math.max(0, Math.floor(sy0) - 1);
            const rw = Math.min(W, Math.ceil(sx1) + 1) - rx, rh = Math.min(H, Math.ceil(sy1) + 1) - ry;
            if (rw > 0 && rh > 0) {
              for (const o of slots) if (o !== slot) o.color.a = 0;   // chỉ slot này hiện
              if (off) slot.color.a = 1;
              clear();
              renderer.begin();
              renderer.drawSkeleton(L.skeleton, false);
              renderer.end();
              slots.forEach((o, i) => { o.color.a = alphas[i]; });
              const t = trimAlpha(readRect(rx, ry, rw, rh), rw, rh);
              if (t) {
                if (off) stat.hidden++;
                target.push({ type: 'layer', name: name + (att instanceof spine.MeshAttachment ? ' (mesh)' : ''), blend, opacity: 1, hidden: off,
                  left: rx + t.x, top: H - (ry + rh) + t.y, width: t.w, height: t.h, data: t.data });
                stat.raster++;
              }
            }
          }
        }
        if (clipEnd && slot.data === clipEnd) { target = items; clipEnd = null; }
      }
      groups.push({ type: 'group', name: stripExt(L.name), children: items });
    }
  } finally {
    delete gl.blendFunc;   // trả lại hàm gốc của WebGL
    gl.blendFunc(gl.SRC_ALPHA, gl.ONE_MINUS_SRC_ALPHA);
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.deleteFramebuffer(fb);
    gl.deleteTexture(tex);
    cam.setViewport(cssW, cssH);
    cam.position.set(camSave.x, camSave.y, 0);
    cam.zoom = camSave.zoom;
    gl.viewport(0, 0, el.cv.width, el.cv.height);
  }
  return { width: W, height: H, composite, groups, stat, files: [...files].map(([path, id]) => ({ id, path: osPath(path), name: P.base(path) })) };
}

let psdBusy = false;
async function exportPsd() {
  if (psdBusy) return;
  const act = S.active;
  if (!S.layers.some((L) => L.ready && L.visible)) { toast('Chưa có layer json nào đang hiện để xuất'); return; }
  psdBusy = true;
  const wasPlaying = S.playing;
  if (wasPlaying) { normalizeTime(); S.playing = false; syncPlayBtn(); }   // đứng yên đúng khung đang xem
  try {
    const e = currentEntry();
    const f = e ? Math.round(timeOf(e) * FPS) : 0;
    const base = stripExt((act || S.layers[0]).name) + (act && act.anim ? '_' + act.anim : '') + '_f' + String(f).padStart(3, '0');
    toast('Đang dựng file PSD…', 60000);
    await new Promise((r) => setTimeout(r, 30));
    const doc = buildPsd();
    if (doc.error) { toast(doc.error, 4000); return; }
    const res = await window.api.exportPsd({ defaultPath: osPath(P.join((act || S.layers[0]).jsonDir, base + '.psd')), doc });
    if (!res || res.canceled) { toast('Đã huỷ xuất PSD'); return; }
    if (res.error) { toast('Không xuất được PSD: ' + res.error, 5000); return; }
    const st = doc.stat;
    toast('Đã xuất ' + P.base(res.path) + ': ' + st.smart + ' smart object' + (st.warp ? ' (' + st.warp + ' mesh dùng Warp)' : '') + (st.raster ? ', ' + st.raster + ' layer ảnh thường (mesh gấp/chồng, ảnh thiếu)' : '') +
      (st.clip ? ', ' + st.clip + ' mask clipping' : '') + (st.hull ? ', ' + st.hull + ' mask hình mesh' : '') + (st.hidden ? ', ' + st.hidden + ' layer tắt mắt (slot alpha 0)' : '') + (st.tint ? ', ' + st.tint + ' Color Overlay cho tint' : '') + (st.dark ? '. ' + st.dark + ' slot có Tint Black không giữ được' : ''), 6000);
  } finally {
    psdBusy = false;
    if (wasPlaying) { S.playing = true; syncPlayBtn(); }
  }
}
el.btnPsd.onclick = exportPsd;

/* ---------- phím tắt ---------- */
// bỏ focus khỏi nút/ô chọn sau khi dùng để Space luôn là chạy/dừng
document.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) b.blur(); });
for (const c of [el.chkLoop, el.speedSel, el.skinSel]) c.addEventListener('change', () => c.blur());
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && sorting) { sorting.cancel(); return; }
  if (openModal) { if (e.key === 'Escape') closeModal(); return; }
  if (e.target.tagName === 'SELECT' || (e.target.tagName === 'INPUT' && e.target.type !== 'checkbox')) return;
  if (e.ctrlKey && e.key.toLowerCase() === 'o') { e.preventDefault(); el.btnOpen.click(); return; }
  if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'e') { e.preventDefault(); exportPsd(); return; }
  if (e.ctrlKey && e.key.toLowerCase() === 'e') { e.preventDefault(); exportEdit(); return; }
  if (e.ctrlKey && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return; }
  if (e.ctrlKey && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return; }
  if (e.ctrlKey || e.altKey) return;
  if (e.key === 'Escape') { S.pinKey = null; S.pinSlot = null; for (const x of el.imgList.children) x.classList.remove('pin'); for (const x of el.orderList.children) x.classList.remove('on'); }
  else if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  else if (e.key === 'f' || e.key === 'F') fitView();
  else if ((e.key === 'h' || e.key === 'H') && S.active) toggleVisible(S.active);
  else if (e.key === 'Delete' && S.active) removeLayer(S.active, { hist: true });
  else if (e.key === 'ArrowRight') { e.preventDefault(); stepFrame(1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); stepFrame(-1); }
  else if (e.key === 'Home') { if (currentEntry()) { setTimeAll(0); S.playing = false; syncPlayBtn(); } }
  else if (e.key === 'End') { const en = currentEntry(); if (en) { normalizeTime(); setTimeAll(en.animation.duration); S.playing = false; syncPlayBtn(); } }
  else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    // đổi animation của layer đang chọn bằng phím lên/xuống
    e.preventDefault();
    const L = S.active;
    const names = L && L.data ? L.data.animations.map((a) => a.name) : [];
    if (!names.length) return;
    let i = names.indexOf(L.anim) + (e.key === 'ArrowDown' ? 1 : -1);
    i = Math.max(0, Math.min(names.length - 1, i));
    S.playing = true; playAnim(names[i]); syncPlayBtn();
    const li = el.animList.children[i]; if (li) li.scrollIntoView({ block: 'nearest' });
  }
});

/* ---------- toast & trạng thái ---------- */
let toastTimer = null;
function toast(msg, ms) {
  el.toast.textContent = msg; el.toast.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.toast.classList.remove('show'), ms || 2200);
}
function updateHeaderInfo() {
  const L = S.active;
  if (!L) { el.fileInfo.textContent = ''; return; }
  const n = S.layers.length;
  el.fileInfo.innerHTML = '<b>' + escapeHtml(L.name) + '</b>' +
    (L.ready ? ', ' + L.imageCount + ' ảnh trong ' + escapeHtml(relTo(L.imagesDir, L.jsonDir)) : ', đang nạp…') +
    (n > 1 ? ' · ' + n + ' layer' : '');
}
function updateStatus() {
  const L = S.active;
  const w = L ? L.warnings : [];
  if (w.length) {
    el.status.className = 'status warn';
    el.status.textContent = '⚠ ' + w[0];
    el.status.title = w.join('\n');
  } else {
    el.status.className = 'status';
    el.status.textContent = S.layers.length ? 'Đang theo dõi thư mục, lưu ảnh là tự cập nhật' : '';
    el.status.title = '';
  }
}

/* ---------- vòng lặp vẽ ---------- */
// dựng tư thế của layer ở mốc thời gian hiện tại (chưa có highlight)
function poseLayer(L) {
  const e = entryOf(L);
  L.skeleton.setToSetupPose();
  if (e) L.state.apply(L.skeleton);
  // draw order đã chỉnh (bỏ qua khi animation có key draw order riêng)
  if (L.drawArr && !(e && hasOrderKeys(e.animation))) {
    const d = L.skeleton.drawOrder;
    for (let i = 0; i < d.length; i++) d[i] = L.drawArr[i];
  }
  L.skeleton.updateWorldTransform();
}

function frame(now) {
  const dt = S.lastT ? Math.min(0.1, (now - S.lastT) / 1000) : 0;
  S.lastT = now;

  gl.clearColor(S.bgRGB[0], S.bgRGB[1], S.bgRGB[2], 1);
  gl.clear(gl.COLOR_BUFFER_BIT);

  const act = currentEntry();
  let ended = false;
  for (const L of S.layers) {
    if (!L.skeleton) continue;
    const e = entryOf(L);
    // chỉ lặp khi đang chạy; lúc dừng thì khung cuối là khung cuối thật
    if (e) e.loop = S.loop && S.playing && !S.scrubbing;
    if (e && S.playing && !S.scrubbing) L.state.update(dt * S.speed);
    poseLayer(L);
  }
  if (act && S.playing && !S.loop && act.trackTime >= act.animation.duration) ended = true;
  if (ended) { setTimeAll(act.animation.duration); S.playing = false; syncPlayBtn(); }

  if (S.layers.length) {
    applyHighlight();
    renderer.begin();
    // vẽ từ layer dưới cùng lên trên cùng
    for (let i = S.layers.length - 1; i >= 0; i--) {
      const L = S.layers[i];
      if (L.skeleton && L.visible) renderer.drawSkeleton(L.skeleton, false);   // ảnh rời = straight alpha
    }
    renderer.end();
  } else if (S.hlPolys.length) S.hlPolys = [];

  // thanh thời gian theo layer đang chọn
  if (act) {
    const d = act.animation.duration;
    const t = timeOf(act);
    const k = d > 0 ? t / d : 0;
    el.fill.style.width = (k * 100) + '%';
    el.head.style.left = (k * 100) + '%';
    const frames = Math.round(d * FPS);
    el.frameLbl.innerHTML = '<b>' + Math.round(t * FPS) + '</b> / ' + frames;
  }
  drawOverlay(now);
  requestAnimationFrame(frame);
}

/* ---------- hộp thoại: Cài đặt, What's new, Phím tắt ---------- */
let openModal = null;
function showModal(id) {
  if (openModal) openModal.hidden = true;
  openModal = $(id); openModal.hidden = false;
  const f = openModal.querySelector('button'); if (f) f.focus();
}
function closeModal() { if (openModal) { openModal.hidden = true; openModal = null; } }
for (const m of document.querySelectorAll('.modal')) {
  m.addEventListener('mousedown', (e) => { if (e.target === m) closeModal(); });
  for (const b of m.querySelectorAll('[data-close]')) b.onclick = closeModal;
}
$('btnSettings').onclick = () => showModal('mSettings');
$('btnKeys').onclick = () => showModal('mKeys');
$('btnPsScript').onclick = async () => {
  const r = await window.api.psScript();
  if (r && r.path) { closeModal(); toast('Đã lưu script vào Documents. Trong Photoshop: File > Scripts > Browse… rồi chọn file này', 6000); }
  else toast('Không lấy được script: ' + ((r && r.error) || ''), 5000);
};
$('btnKeysBack').onclick = () => showModal('mSettings');
$('btnWhatsNew').onclick = async () => {
  const wn = await window.api.whatsNew();
  const body = $('wnBody');
  body.innerHTML = '';
  if (!wn) { body.textContent = 'Chưa có thông tin cập nhật.'; showModal('mWhatsNew'); return; }
  const d = (wn.date || '').split('-');
  const h = document.createElement('div'); h.className = 'wn-ver';
  h.textContent = 'v' + wn.version + (d.length === 3 ? ' · ' + d[2] + '/' + d[1] + '/' + d[0] : '');
  body.appendChild(h);
  for (const [k, t] of [['new', 'Mới'], ['improved', 'Cải thiện'], ['fixed', 'Sửa lỗi']]) {
    const items = wn[k] || [];
    if (!items.length) continue;
    const g = document.createElement('div'); g.className = 'wn-g';
    const gt = document.createElement('div'); gt.className = 'wn-t ' + k; gt.textContent = t; g.appendChild(gt);
    const ul = document.createElement('ul');
    for (const s of items) { const li = document.createElement('li'); li.textContent = s; ul.appendChild(li); }
    g.appendChild(ul); body.appendChild(g);
  }
  if (upd.state === 'available' || upd.state === 'downloaded') {
    const n = document.createElement('div'); n.className = 'wn-new';
    n.innerHTML = 'Có bản mới <b>v' + escapeHtml(upd.version) + '</b> ';
    const b = document.createElement('button'); b.className = 'btn primary small'; b.textContent = upd.state === 'downloaded' ? 'Khởi động lại để cập nhật' : 'Đang tải…'; b.disabled = upd.state !== 'downloaded';
    b.onclick = () => { closeModal(); updAction(); };
    n.appendChild(b); body.appendChild(n);
  }
  showModal('mWhatsNew');
};

/* ---------- cập nhật ---------- */
const upd = { state: 'idle', version: '', manual: false };
const btnUpd = $('btnUpd');
function setUpd(s) {
  Object.assign(upd, s);
  btnUpd.classList.remove('checking', 'available', 'latest');
  const card = $('updCard');
  let tip = 'Kiểm tra cập nhật', line = '';
  switch (upd.state) {
    case 'checking': btnUpd.classList.add('checking'); tip += ' · Đang kiểm tra…'; line = 'Đang kiểm tra…'; break;
    case 'available':
      btnUpd.classList.add('available'); tip += ' · Có bản mới v' + upd.version; line = 'Có bản mới v' + upd.version;
      showUpdCard('Có bản mới <b>v' + escapeHtml(upd.version) + '</b>, đang tải ngầm…', null);
      break;
    case 'downloading':
      btnUpd.classList.add('available', 'checking'); tip += ' · Đang tải ' + (upd.percent || 0) + '%'; line = 'Đang tải ' + (upd.percent || 0) + '%';
      showUpdCard('Đang tải bản mới… <b>' + (upd.percent || 0) + '%</b>', null);
      break;
    case 'downloaded':
      btnUpd.classList.add('available'); tip += ' · Đã tải xong v' + upd.version; line = 'Đã tải xong v' + upd.version;
      showUpdCard('Đã tải xong <b>v' + escapeHtml(upd.version) + '</b>', 'Khởi động lại để cập nhật');
      break;
    case 'latest':
      btnUpd.classList.add('latest'); tip += ' · Đã là bản mới nhất'; line = 'Đã là bản mới nhất';
      card.hidden = true;
      if (upd.manual) toast('Đã là bản mới nhất');
      break;
    case 'error':
      tip += ' · Không kiểm tra được'; line = 'Không kiểm tra được';
      if (upd.manual) toast('Không kiểm tra được cập nhật, thử lại sau');
      break;
    case 'dev':
      line = 'Chỉ kiểm tra được ở bản cài đặt';
      if (upd.manual) toast('Chỉ kiểm tra cập nhật được ở bản cài đặt');
      break;
  }
  $('latestBadge').hidden = upd.state !== 'latest';
  btnUpd.title = tip; btnUpd.setAttribute('aria-label', tip);
  $('updLine').textContent = line;
  upd.manual = false;
}
function showUpdCard(html, act) {
  const card = $('updCard');
  $('updText').innerHTML = html;
  const b = $('updAct');
  b.hidden = !act; if (act) b.textContent = act;
  card.hidden = false;
}
function updAction() {
  if (upd.state === 'available') window.api.updDownload();
  else if (upd.state === 'downloaded') window.api.updInstall();
  else { upd.manual = true; setUpd({ state: 'checking' }); window.api.updCheck(); }
}
btnUpd.onclick = updAction;
$('btnSetUpd').onclick = () => { upd.manual = true; setUpd({ state: 'checking' }); window.api.updCheck(); };
$('updAct').onclick = updAction;
$('updClose').onclick = () => { $('updCard').hidden = true; };
window.api.onUpdStatus((s) => setUpd(s));

/* ---------- khởi động ---------- */
(async () => {
  const st = await window.api.getSettings();
  setBg(st.bg || '#2B2D31', false);
  $('verLbl').textContent = 'v' + await window.api.appVersion();
  S.appStart = await window.api.appStart();
  renderOrderList();
  updateExportCount();
  updateHistBtns();
  renderLayerList();
  requestAnimationFrame(frame);
})();
