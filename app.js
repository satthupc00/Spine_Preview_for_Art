/* Mondiro Spine Preview for Art - renderer
 * Đọc Spine 3.7 .json + ảnh rời trong thư mục images (không cần atlas),
 * hiển thị bằng runtime chính thức spine-webgl 3.7, tự nạp lại khi file thay đổi. */
'use strict';

const FPS = 30;              // Spine 3.7 mặc định 30 khung/giây
const ZOOM_MIN = 0.05, ZOOM_MAX = 20;
const IMG_EXT = ['.png', '.jpg', '.jpeg'];

const $ = (id) => document.getElementById(id);
const el = {
  cv: $('cv'), stage: $('stage'), empty: $('empty'), fileInfo: $('fileInfo'),
  skinSel: $('skinSel'), animList: $('animList'), animCount: $('animCount'),
  btnOpen: $('btnOpen'), btnPlay: $('btnPlay'), icoPlay: $('icoPlay'), icoPause: $('icoPause'),
  scrub: $('scrub'), ticks: $('ticks'), fill: $('fill'), head: $('head'), frameLbl: $('frameLbl'),
  chkLoop: $('chkLoop'), speedSel: $('speedSel'), status: $('status'), toast: $('toast'),
  zoomLbl: $('zoomLbl'), btnFit: $('btnFit'), btn100: $('btn100'), btnZoomIn: $('btnZoomIn'), btnZoomOut: $('btnZoomOut'),
  bgRow: $('bgRow'), bgPick: $('bgPick'), dropHint: $('dropHint'),
  ov: $('ov'), hlNote: $('hlNote'), imgList: $('imgList'), imgCount: $('imgCount'), imgFilter: $('imgFilter')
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
const S = {
  jsonPath: null, jsonDir: null, imagesDir: null,
  data: null, skeleton: null, state: null, textures: [],
  anim: null, skin: null, playing: true, loop: true, speed: 1,
  bg: '#2B2D31', bgRGB: [0.169, 0.176, 0.192],
  zoom: 1, loading: false, reloadTimer: null, pendingReload: false,
  scrubbing: false, lastT: 0, warnings: [],
  hoverKey: null, pinKey: null, hlPolys: [], hlNoteText: '',
  imgFiles: [], usedFiles: new Set(), missingKeys: []
};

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

function fitView() {
  if (!S.skeleton) return;
  const sk = S.skeleton;
  const off = new spine.Vector2(), size = new spine.Vector2();
  sk.getBounds(off, size, []);
  if (!isFinite(size.x) || size.x <= 0 || size.y <= 0) { cam.position.set(0, 0, 0); setZoom(1); return; }
  const z = Math.min(cssW / size.x, cssH / size.y) * 0.82;
  cam.position.x = off.x + size.x / 2;
  cam.position.y = off.y + size.y / 2;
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
async function resolveImagesDir(jsonDir, json) {
  const cands = [];
  const hint = json.skeleton && json.skeleton.images;
  if (hint && hint.trim()) cands.push(P.join(jsonDir, hint.trim()));
  cands.push(P.join(jsonDir, 'images'));
  cands.push(jsonDir);
  for (const c of cands) if (await window.api.isDir(c)) return c;
  return P.join(jsonDir, 'images');
}

async function buildSet(jsonPath) {
  const text = await window.api.readText(jsonPath);
  const json = JSON.parse(text);
  const jsonDir = P.dir(jsonPath);
  const imagesDir = await resolveImagesDir(jsonDir, json);
  const paths = collectImagePaths(json);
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

async function loadSet(jsonPath, isReload) {
  if (S.loading) { S.pendingReload = true; return; }
  S.loading = true;
  let built = null, lastErr = null;
  // ảnh có thể đang được ghi dở (Photoshop lưu đè) -> thử lại vài lần
  for (let i = 0; i < (isReload ? 6 : 1); i++) {
    try { built = await buildSet(jsonPath); break; }
    catch (e) { lastErr = e; await new Promise((r) => setTimeout(r, 350)); }
  }
  S.loading = false;
  if (!built) {
    if (!isReload) showError(jsonPath, lastErr);
    else toast('Chưa đọc được file vừa đổi, sẽ thử lại khi lưu lần nữa');
    if (S.pendingReload) { S.pendingReload = false; scheduleReload(); }
    return;
  }

  // giữ lại trạng thái xem khi nạp lại
  const prev = isReload && S.skeleton ? {
    anim: S.anim, skin: S.skin, time: currentEntry() ? currentEntry().trackTime : 0
  } : null;

  S.textures.forEach((t) => t.dispose());
  S.textures = built.textures;
  S.jsonPath = jsonPath; S.jsonDir = built.jsonDir; S.imagesDir = built.imagesDir;
  S.data = built.data; S.warnings = built.warnings;
  S.usedFiles = built.usedFiles; S.missingKeys = built.missing;
  S.skeleton = new spine.Skeleton(S.data);
  S.state = new spine.AnimationState(new spine.AnimationStateData(S.data));

  // skin
  const skins = S.data.skins.map((s) => s.name);
  // mặc định: skin riêng đầu tiên nếu có (skin "default" luôn được dùng làm nền phía sau)
  let skinName = prev && skins.includes(prev.skin) ? prev.skin
    : (skins.find((n) => n !== 'default') || 'default');
  if (!skins.includes(skinName)) skinName = skins[0];
  applySkin(skinName);

  // animation
  const anims = S.data.animations.map((a) => a.name);
  const animName = prev && anims.includes(prev.anim) ? prev.anim : (anims[0] || null);
  S.anim = null;
  if (animName) playAnim(animName, prev ? prev.time : 0);
  else { S.skeleton.setToSetupPose(); S.skeleton.updateWorldTransform(); }

  fillUI();
  await refreshImageList();
  if (!isReload) {
    await window.api.watch(built.jsonDir);
    S.skeleton.updateWorldTransform();
    requestAnimationFrame(fitView);
  }
  el.empty.style.display = 'none';
  el.fileInfo.innerHTML = '<b>' + escapeHtml(P.base(jsonPath)) + '</b>, ' + built.imageCount + ' ảnh trong ' + escapeHtml(relTo(built.imagesDir, built.jsonDir));
  updateStatus();
  if (isReload) toast('Đã cập nhật lúc ' + new Date().toLocaleTimeString('vi-VN'));

  if (S.pendingReload) { S.pendingReload = false; scheduleReload(); }
}

function relTo(p, base) {
  if (P.same(p, base)) return 'thư mục json';
  if (P.under(p, base)) return P.norm(p).slice(P.norm(base).length + 1) + '/';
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
  if (!S.jsonPath) return;
  const ext = P.ext(p);
  const isJson = P.same(p, S.jsonPath);
  const isImg = IMG_EXT.includes(ext) && (P.under(p, S.imagesDir) || P.same(P.dir(p), S.imagesDir));
  if (isJson || isImg) scheduleReload();
});
function scheduleReload() {
  clearTimeout(S.reloadTimer);
  S.reloadTimer = setTimeout(() => { if (S.jsonPath) loadSet(S.jsonPath, true); }, 300);
}

/* ---------- skin & animation ---------- */
function applySkin(name) {
  S.skin = name;
  S.skeleton.setSkin(null);
  S.skeleton.setSkinByName(name);
  S.skeleton.setSlotsToSetupPose();
}

function currentEntry() { return S.state ? S.state.getCurrent(0) : null; }

function playAnim(name, time) {
  S.anim = name;
  const e = S.state.setAnimation(0, name, S.loop);
  e.trackTime = time || 0;
  S.skeleton.setToSetupPose();
  S.state.apply(S.skeleton);
  S.skeleton.updateWorldTransform();
  buildTicks();
  markAnim();
}

function animDuration() {
  const e = currentEntry();
  return e ? e.animation.duration : 0;
}

function displayTime() {
  const e = currentEntry(); if (!e) return 0;
  const d = e.animation.duration;
  if (d <= 0) return 0;
  return e.loop ? e.trackTime % d : Math.min(e.trackTime, d);
}
// Khi dừng: đưa thời gian về trong 1 vòng để kéo tới khung cuối vẫn thấy đúng khung cuối (không nhảy về đầu)
function normalizeTime() {
  const e = currentEntry(); if (!e) return;
  const d = e.animation.duration;
  if (d > 0 && e.trackTime > d) e.trackTime = e.trackTime % d;
}

/* ---------- UI ---------- */
function fillUI() {
  // skin
  el.skinSel.innerHTML = '';
  for (const s of S.data.skins) {
    const o = document.createElement('option'); o.value = o.textContent = s.name;
    el.skinSel.appendChild(o);
  }
  el.skinSel.value = S.skin;
  el.skinSel.disabled = S.data.skins.length < 2;

  // animations
  el.animList.innerHTML = '';
  const anims = S.data.animations;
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
    li.onclick = () => { S.playing = true; playAnim(a.name, 0); syncPlayBtn(); };
    el.animList.appendChild(li);
  }
  markAnim();
  el.btnPlay.disabled = !anims.length;
  syncPlayBtn();
}

function markAnim() {
  for (const li of el.animList.children) li.classList.toggle('on', li.dataset.name === S.anim);
}

el.skinSel.onchange = () => {
  if (!S.skeleton) return;
  applySkin(el.skinSel.value);
  if (S.anim) { const t = currentEntry() ? currentEntry().trackTime : 0; playAnim(S.anim, t); }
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
  if (!S.anim) return;
  const e = currentEntry(); const d = animDuration();
  // đang đứng ở cuối (không lặp) -> chạy lại từ đầu
  if (!S.playing && !S.loop && e && e.trackTime >= d) e.trackTime = 0;
  if (S.playing) normalizeTime();
  S.playing = !S.playing; syncPlayBtn();
}
el.btnPlay.onclick = togglePlay;

el.chkLoop.onchange = () => {
  S.loop = el.chkLoop.checked;
  const e = currentEntry();
  if (e) { e.trackTime = displayTime(); e.loop = S.loop && S.playing; }
};
el.speedSel.onchange = () => { S.speed = parseFloat(el.speedSel.value); };

// thanh scrub: bấm hoặc kéo là dừng hẳn
function scrubTo(clientX) {
  const e = currentEntry(); if (!e) return;
  const r = el.scrub.getBoundingClientRect();
  const k = Math.min(1, Math.max(0, (clientX - r.left) / r.width));
  const d = e.animation.duration;
  const frames = Math.round(d * FPS);
  const f = Math.round(k * frames);                  // bắt dính theo khung
  e.trackTime = frames ? (f / frames) * d : 0;
}
el.scrub.addEventListener('mousedown', (ev) => {
  if (ev.button !== 0 || !S.anim) return;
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
  e.trackTime = f / frames * d;
}

/* ---------- danh sách ảnh trong thư mục ---------- */
function stripExt(p) { const i = p.lastIndexOf('.'); return i < 0 ? p : p.slice(0, i); }

async function refreshImageList() {
  let files = [];
  try { files = await window.api.listImages(S.imagesDir); } catch (e) { files = []; }
  S.imgFiles = files.map((rel) => {
    const key = P.norm(stripExt(rel)).toLowerCase();
    const used = S.usedFiles.has(P.norm(P.join(S.imagesDir, rel)).toLowerCase());
    return { rel, key, used, missing: false };
  });
  const miss = (S.missingKeys || []).map((rel) => ({ rel, key: P.norm(rel).toLowerCase(), used: true, missing: true }));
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
    const li = document.createElement('li'); li.className = 'empty-li'; li.style.paddingLeft = '14px';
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
    li.title = it.rel + (it.missing ? ' (json cần ảnh này nhưng không thấy file)' : it.used ? '' : ' (json chưa dùng ảnh này)');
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
  const key = S.hoverKey || S.pinKey;
  let note = '';
  if (key) {
    const it = S.imgFiles.find((i) => i.key === key);
    const hit = [];
    for (const slot of S.skeleton.drawOrder) {
      const a = slot.getAttachment();
      if (a && a.region && a.region._key === key) hit.push(slot);
    }
    if (hit.length) {
      // làm mờ phần còn lại để ảnh được chọn nổi lên
      for (const slot of S.skeleton.slots) if (!hit.includes(slot)) slot.color.a *= 0.22;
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
    } else if (it && it.missing) note = 'Ảnh thiếu, đang hiện ô ca-rô hồng ở vị trí này';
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

/* ---------- mở file ---------- */
async function openPath(p) {
  if (!p) return;
  if (P.ext(p) !== '.json') { toast('Chỉ mở được file .json xuất từ Spine'); return; }
  S.anim = null;
  await loadSet(P.norm(p), false);
  window.api.setSettings({ lastDir: P.dir(p) });
}
el.btnOpen.onclick = async () => openPath(await window.api.openDialog());

let dragDepth = 0;
window.addEventListener('dragenter', (e) => { e.preventDefault(); dragDepth++; el.stage.classList.add('drag'); });
window.addEventListener('dragleave', (e) => { e.preventDefault(); if (--dragDepth <= 0) { dragDepth = 0; el.stage.classList.remove('drag'); } });
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', (e) => {
  e.preventDefault(); dragDepth = 0; el.stage.classList.remove('drag');
  const files = [...e.dataTransfer.files];
  const f = files.find((x) => x.name.toLowerCase().endsWith('.json')) || files[0];
  if (f) openPath(window.api.pathForFile(f));
});

/* ---------- phím tắt ---------- */
// bỏ focus khỏi nút/ô chọn sau khi dùng để Space luôn là chạy/dừng
document.addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) b.blur(); });
for (const c of [el.chkLoop, el.speedSel, el.skinSel]) c.addEventListener('change', () => c.blur());
window.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'SELECT' || (e.target.tagName === 'INPUT' && e.target.type !== 'checkbox')) return;
  if (e.ctrlKey && e.key.toLowerCase() === 'o') { e.preventDefault(); el.btnOpen.click(); return; }
  if (e.key === 'Escape') { S.pinKey = null; for (const x of el.imgList.children) x.classList.remove('pin'); }
  else if (e.code === 'Space') { e.preventDefault(); togglePlay(); }
  else if (e.key === 'f' || e.key === 'F') fitView();
  else if (e.key === 'ArrowRight') { e.preventDefault(); stepFrame(1); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); stepFrame(-1); }
  else if (e.key === 'Home') { const en = currentEntry(); if (en) { en.trackTime = 0; S.playing = false; syncPlayBtn(); } }
  else if (e.key === 'End') { const en = currentEntry(); if (en) { en.trackTime = en.animation.duration; S.playing = false; syncPlayBtn(); } }
  else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
    // đổi animation bằng phím lên/xuống
    e.preventDefault();
    const names = S.data ? S.data.animations.map((a) => a.name) : [];
    if (!names.length) return;
    let i = names.indexOf(S.anim) + (e.key === 'ArrowDown' ? 1 : -1);
    i = Math.max(0, Math.min(names.length - 1, i));
    S.playing = true; playAnim(names[i], 0); syncPlayBtn();
    const li = el.animList.children[i]; if (li) li.scrollIntoView({ block: 'nearest' });
  }
});

/* ---------- toast & trạng thái ---------- */
let toastTimer = null;
function toast(msg, ms) {
  el.toast.textContent = msg; el.toast.classList.add('show');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.toast.classList.remove('show'), ms || 2200);
}
function updateStatus() {
  if (S.warnings.length) {
    el.status.className = 'status warn';
    el.status.textContent = '⚠ ' + S.warnings[0];
    el.status.title = S.warnings.join('\n');
  } else {
    el.status.className = 'status';
    el.status.textContent = S.jsonPath ? 'Đang theo dõi thư mục, lưu ảnh là tự cập nhật' : '';
    el.status.title = '';
  }
}

/* ---------- vòng lặp vẽ ---------- */
function frame(now) {
  const dt = S.lastT ? Math.min(0.1, (now - S.lastT) / 1000) : 0;
  S.lastT = now;

  gl.clearColor(S.bgRGB[0], S.bgRGB[1], S.bgRGB[2], 1);
  gl.clear(gl.COLOR_BUFFER_BIT);

  if (S.skeleton) {
    const e = currentEntry();
    // chỉ lặp khi đang chạy; lúc dừng thì khung cuối là khung cuối thật
    if (e) e.loop = S.loop && S.playing && !S.scrubbing;
    if (e && S.playing && !S.scrubbing) {
      S.state.update(dt * S.speed);
      if (!S.loop && e.trackTime >= e.animation.duration) { e.trackTime = e.animation.duration; S.playing = false; syncPlayBtn(); }
    }
    S.skeleton.setToSetupPose();
    if (e) S.state.apply(S.skeleton);
    S.skeleton.updateWorldTransform();
    applyHighlight();

    renderer.begin();
    renderer.drawSkeleton(S.skeleton, false);   // ảnh rời = straight alpha
    renderer.end();

    // thanh thời gian
    const d = animDuration();
    const t = displayTime();
    const k = d > 0 ? t / d : 0;
    el.fill.style.width = (k * 100) + '%';
    el.head.style.left = (k * 100) + '%';
    const frames = Math.round(d * FPS);
    el.frameLbl.innerHTML = e ? '<b>' + Math.round(t * FPS) + '</b> / ' + frames : '— / —';
  }
  drawOverlay(now);
  requestAnimationFrame(frame);
}

/* ---------- khởi động ---------- */
(async () => {
  const st = await window.api.getSettings();
  setBg(st.bg || '#2B2D31', false);
  requestAnimationFrame(frame);
})();
