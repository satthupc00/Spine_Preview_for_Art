/* Mondiro Spine Preview for Art - renderer
 * Đọc Spine 3.7 .json + ảnh rời trong thư mục images (không cần atlas),
 * hiển thị bằng runtime chính thức spine-webgl 3.7, tự nạp lại khi file thay đổi.
 * Mở được nhiều json cùng lúc, mỗi json là 1 layer vẽ chồng lên nhau. */
'use strict';
document.documentElement.classList.add('electron');

const FPS = 30;              // Spine 3.7 mặc định 30 khung/giây
const ZOOM_MIN = 0.05, ZOOM_MAX = 20;
const IMG_EXT = ['.png', '.jpg', '.jpeg'];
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
  layerList: $('layerList'), layerHint: $('layerHint'), btnAddLayer: $('btnAddLayer')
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
  hoverKey: null, pinKey: null, hlPolys: [], hlNoteText: '',
  imgFiles: []
};

function makeLayer(jsonPath) {
  return {
    id: S.nextId++, jsonPath, name: P.base(jsonPath), visible: true,
    jsonDir: null, imagesDir: null, data: null, skeleton: null, state: null, textures: [],
    anim: null, skin: null, warnings: [], usedFiles: new Set(), missingKeys: [], imageCount: 0,
    loading: false, pendingReload: false, reloadTimer: null, ready: false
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
      texOf.set(rel, { tex: t, w: v.img.width, h: v.img.height });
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

  L.textures.forEach((t) => t.dispose());
  L.textures = built.textures;
  L.jsonDir = built.jsonDir; L.imagesDir = built.imagesDir;
  L.data = built.data; L.warnings = built.warnings;
  L.usedFiles = built.usedFiles; L.missingKeys = built.missing; L.imageCount = built.imageCount;
  L.skeleton = new spine.Skeleton(L.data);
  L.state = new spine.AnimationState(new spine.AnimationStateData(L.data));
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

  if (L === S.active) { fillUI(); await refreshImageList(); }
  renderLayerList();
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
  if (drag) return;   // đang kéo thì không dựng lại danh sách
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
    li.querySelector('.del').onclick = (ev) => { ev.stopPropagation(); removeLayer(L); };
    el.layerList.appendChild(li);
  }
}

function layerById(id) { return S.layers.find((L) => L.id === +id); }

async function setActive(L) {
  if (S.active === L) return;
  S.active = L;
  S.pinKey = null; S.hoverKey = null;
  for (const li of el.layerList.children) li.classList.toggle('on', !!L && li.dataset.id == L.id);
  fillUI();
  await refreshImageList();
  updateHeaderInfo();
  updateStatus();
}

function toggleVisible(L) {
  L.visible = !L.visible;
  renderLayerList();
}

async function removeLayer(L) {
  const i = S.layers.indexOf(L); if (i < 0) return;
  const li = el.layerList.querySelector('[data-id="' + L.id + '"]');
  if (li && !REDUCED) { li.classList.add('leaving'); await new Promise((r) => setTimeout(r, 160)); }
  S.layers.splice(i, 1);
  clearTimeout(L.reloadTimer);
  L.textures.forEach((t) => t.dispose());
  L.textures = [];
  if (S.active === L) {
    S.active = null;
    await setActive(S.layers[Math.min(i, S.layers.length - 1)] || null);
  }
  flipList(() => renderLayerList());
  updateWatch();
  updateHeaderInfo();
  updateStatus();
  if (!S.layers.length) { el.empty.style.display = ''; S.imgFiles = []; renderImageList(); fillUI(); }
}

// FLIP: các layer trượt mượt sang vị trí mới mỗi khi thứ tự đổi
function flipList(mutate, skip) {
  const first = new Map([...el.layerList.children].map((n) => [n.dataset.id, n.getBoundingClientRect()]));
  mutate();
  if (REDUCED) return;
  for (const n of el.layerList.children) {
    if (n === skip) continue;
    const a = first.get(n.dataset.id); if (!a) continue;
    const b = n.getBoundingClientRect();
    const dy = a.top - b.top;
    if (!dy) continue;
    n.style.transition = 'none'; n.style.transform = 'translateY(' + dy + 'px)';
    requestAnimationFrame(() => { n.style.transition = 'transform var(--t-med) var(--ease-out)'; n.style.transform = ''; });
  }
}

/* giữ và kéo để đổi thứ tự layer (Pointer Events, không dùng drag&drop của HTML) */
let drag = null;
el.layerList.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  const li = e.target.closest('li.layer'); if (!li) return;
  if (e.target.closest('button')) return;
  const L = layerById(li.dataset.id);
  if (L) setActive(L);
  const r = li.getBoundingClientRect();
  drag = { li, L, startY: e.clientY, grabDy: e.clientY - r.top, started: false, pid: e.pointerId, from: S.layers.indexOf(L), lastY: e.clientY };
  // giữ con trỏ trên cả danh sách (không phải trên layer) vì layer sẽ bị chuyển chỗ trong DOM khi đổi thứ tự
  el.layerList.setPointerCapture(e.pointerId);
});
el.layerList.addEventListener('pointermove', (e) => {
  if (!drag || e.pointerId !== drag.pid) return;
  drag.lastY = e.clientY;
  if (!drag.started) {
    if (Math.abs(e.clientY - drag.startY) < 4) return;
    drag.started = true;
    drag.li.classList.add('dragging');
    el.layerList.classList.add('sorting');
  }
  dragMove();
});
function dragMove() {
  const list = el.layerList, li = drag.li;
  const lr = list.getBoundingClientRect();
  const h = li.offsetHeight;
  const maxTop = list.scrollHeight - h;
  const want = Math.min(maxTop, Math.max(0, drag.lastY - lr.top + list.scrollTop - drag.grabDy));
  // vị trí mới = số layer khác có tâm nằm phía trên tâm layer đang kéo
  const others = [...list.children].filter((n) => n !== li);
  const center = want + h / 2;
  let idx = 0;
  for (const n of others) if (n.offsetTop + n.offsetHeight / 2 < center) idx++;
  const cur = [...list.children].indexOf(li);
  if (idx !== cur) {
    flipList(() => {
      const ref = others[idx] || null;
      list.insertBefore(li, ref);
    }, li);
    const L = drag.L;
    S.layers.splice(S.layers.indexOf(L), 1);
    S.layers.splice(idx, 0, L);
  }
  li.style.transform = 'translateY(' + (want - li.offsetTop) + 'px) scale(1.04)';
}
function endDrag(cancel) {
  if (!drag) return;
  const d = drag; drag = null;
  try { el.layerList.releasePointerCapture(d.pid); } catch (e) {}
  if (!d.started) return;
  el.layerList.classList.remove('sorting');
  if (cancel) {
    const L = d.L;
    flipList(() => {
      S.layers.splice(S.layers.indexOf(L), 1);
      S.layers.splice(d.from, 0, L);
      el.layerList.removeChild(d.li);
      el.layerList.insertBefore(d.li, el.layerList.children[d.from] || null);
    }, d.li);
  }
  // bay về đúng ô rồi hạ xuống, kèm pop nhẹ
  d.li.style.transition = 'transform var(--t-med) var(--ease-out), box-shadow var(--t-med) var(--ease-out)';
  d.li.style.transform = '';
  d.li.classList.remove('dragging');
  d.li.classList.add('dropped');
  setTimeout(() => { d.li.classList.remove('dropped'); d.li.style.transition = ''; renderLayerList(); }, REDUCED ? 0 : 240);
}
el.layerList.addEventListener('pointerup', (e) => { if (drag && e.pointerId === drag.pid) endDrag(false); });
el.layerList.addEventListener('pointercancel', () => endDrag(true));
el.layerList.addEventListener('lostpointercapture', () => { if (drag) endDrag(false); });

/* ---------- danh sách ảnh trong thư mục (của layer đang chọn) ---------- */
function stripExt(p) { const i = p.lastIndexOf('.'); return i < 0 ? p : p.slice(0, i); }

async function refreshImageList() {
  const L = S.active;
  if (!L || !L.ready) { S.imgFiles = []; renderImageList(); return; }
  let files = [];
  try { files = await window.api.listImages(L.imagesDir); } catch (e) { files = []; }
  if (S.active !== L) return;
  S.imgFiles = files.map((rel) => {
    const key = P.norm(stripExt(rel)).toLowerCase();
    const used = L.usedFiles.has(P.norm(P.join(L.imagesDir, rel)).toLowerCase());
    return { rel, key, used, missing: false };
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
  const key = S.hoverKey || S.pinKey;
  let note = '';
  if (key && L && L.skeleton) {
    const it = S.imgFiles.find((i) => i.key === key);
    const hit = [];
    for (const slot of L.skeleton.drawOrder) {
      const a = slot.getAttachment();
      if (a && a.region && a.region._key === key) hit.push(slot);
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
  added.forEach((L, i) => { if (!results[added.length - 1 - i]) removeLayer(L); });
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

/* ---------- phím tắt ---------- */
// bỏ focus khỏi nút/ô chọn sau khi dùng để Space luôn là chạy/dừng
document.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) b.blur(); });
for (const c of [el.chkLoop, el.speedSel, el.skinSel]) c.addEventListener('change', () => c.blur());
window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && drag) { endDrag(true); return; }
  if (openModal) { if (e.key === 'Escape') closeModal(); return; }
  if (e.target.tagName === 'SELECT' || (e.target.tagName === 'INPUT' && e.target.type !== 'checkbox')) return;
  if (e.ctrlKey && e.key.toLowerCase() === 'o') { e.preventDefault(); el.btnOpen.click(); return; }
  if (e.ctrlKey || e.altKey) return;
  if (e.key === 'Escape') { S.pinKey = null; for (const x of el.imgList.children) x.classList.remove('pin'); }
  else if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  else if (e.key === 'f' || e.key === 'F') fitView();
  else if ((e.key === 'h' || e.key === 'H') && S.active) toggleVisible(S.active);
  else if (e.key === 'Delete' && S.active) removeLayer(S.active);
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
    L.skeleton.setToSetupPose();
    if (e) L.state.apply(L.skeleton);
    L.skeleton.updateWorldTransform();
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
    const b = document.createElement('button'); b.className = 'btn primary small'; b.textContent = upd.state === 'downloaded' ? 'Cài đặt lại' : 'Cập nhật';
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
      showUpdCard('Có bản mới <b>v' + escapeHtml(upd.version) + '</b>', 'Cập nhật');
      break;
    case 'downloading':
      btnUpd.classList.add('available', 'checking'); tip += ' · Đang tải ' + (upd.percent || 0) + '%'; line = 'Đang tải ' + (upd.percent || 0) + '%';
      showUpdCard('Đang tải bản mới… <b>' + (upd.percent || 0) + '%</b>', null);
      break;
    case 'downloaded':
      btnUpd.classList.add('available'); tip += ' · Đã tải xong v' + upd.version; line = 'Đã tải xong v' + upd.version;
      showUpdCard('Đã tải xong <b>v' + escapeHtml(upd.version) + '</b>', 'Cài đặt lại');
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
  renderLayerList();
  requestAnimationFrame(frame);
})();
