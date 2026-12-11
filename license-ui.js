// Màn hình nhập key và bảng Admin (quản lý key dùng chung với Spine Preview và Mondiro Toolbox).
// Việc kiểm tra key nằm ở main process, xem license.js.
(() => {
  'use strict';
  const call = (channel, ...args) => window.lic.call(channel, ...args);
  const el = (tag, attrs = {}, children = []) => {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (k === 'class') node.className = v;
      else if (k === 'text') node.textContent = v;
      else if (k.startsWith('on')) node.addEventListener(k.slice(2), v);
      else node.setAttribute(k, v);
    }
    for (const c of [].concat(children)) if (c) node.append(c);
    return node;
  };
  const copy = (text) => call('admin-copy', text).catch(() => {});

  // hộp xác nhận theo kiểu app (thay cho confirm() mặc định của trình duyệt)
  function ask({ title, message, okText, danger }) {
    return new Promise((resolve) => {
      const done = (v) => { box.remove(); resolve(v); };
      const okBtn = el('button', { class: 'btn ' + (danger ? 'danger' : 'primary'), text: okText || 'Đồng ý', onclick: () => done(true) });
      const box = el('div', { class: 'modal lic-ask' }, [
        el('div', { class: 'dlg' }, [
          el('div', { class: 'dlg-head' }, [el('span', { text: title })]),
          el('p', { class: 'admin-hint', text: message || '' }),
          el('div', { class: 'btn-row right' }, [el('button', { class: 'btn', text: 'Huỷ', onclick: () => done(false) }), okBtn])
        ])
      ]);
      box.addEventListener('mousedown', (e) => { if (e.target === box) done(false); });
      box.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') done(false); if (e.key === 'Enter') done(true); });
      document.body.append(box);
      okBtn.focus();
    });
  }

  // ---- màn hình nhập key ----
  const REASONS = {
    nokey: 'Nhập key kích hoạt mà Mondiro gửi cho bạn để bắt đầu dùng app (dùng chung key với Spine Preview và Mondiro Toolbox).',
    invalid: 'Key không đúng. Kiểm tra lại hoặc liên hệ Mondiro.',
    revoked: 'Key của máy này đã bị thu hồi. Liên hệ Mondiro nếu cần dùng tiếp.',
    offline: 'Không kết nối được để kiểm tra key. Hãy kiểm tra mạng rồi thử lại.',
    full: 'Key này đã dùng đủ số máy cho phép, không đăng nhập thêm máy này được. Liên hệ Mondiro để gỡ bớt máy cũ.'
  };

  const lockMsg = el('div', { class: 'lock-msg', text: 'Đang kiểm tra quyền sử dụng…' });
  const keyInput = el('input', { type: 'text', class: 'lock-input', placeholder: 'SPV-XXXX-XXXX-XXXX-XXXX', spellcheck: 'false', autocomplete: 'off' });
  const activateBtn = el('button', { class: 'btn primary wide', text: 'Kích hoạt' });
  const retryBtn = el('button', { class: 'btn wide', text: 'Thử lại' });
  const keyForm = el('div', { class: 'lock-form', hidden: '' }, [keyInput, activateBtn, retryBtn]);
  const lockOverlay = el('div', { id: 'lock-overlay' }, [
    el('div', { class: 'lock-card' }, [
      el('img', { class: 'lock-logo', src: 'build/icon.png', alt: '' }),
      el('div', { class: 'lock-brand' }, [el('span', { class: 'm', text: 'Mondiro' }), el('span', { class: 'a', text: ' Spine Preview for Art' })]),
      lockMsg,
      keyForm
    ]),
    el('div', { class: 'lock-credit', text: 'Created by Mondiro' }),
    el('div', { class: 'win-drag' })   // thanh tiêu đề Windows đã ẩn: vẫn kéo được cửa sổ ở dải này
  ]);
  document.body.append(lockOverlay);

  let locked = true;   // khoá cho tới khi kiểm tra xong
  function applyStatus(status) {
    locked = !(status && status.ok);
    document.documentElement.classList.toggle('app-locked', locked);
    if (!locked) { lockOverlay.hidden = true; return; }
    lockOverlay.hidden = false;
    keyForm.hidden = false;
    lockMsg.textContent = status && status.reason === 'full' && status.max
      ? `Key này đã dùng đủ ${status.max} máy, không đăng nhập thêm máy này được. Liên hệ Mondiro để gỡ bớt máy cũ.`
      : REASONS[(status && status.reason) || 'nokey'] || REASONS.nokey;
    lockMsg.classList.toggle('error', !!status && status.reason !== 'nokey');
    setTimeout(() => keyInput.focus(), 0);
  }

  async function check() {
    try { applyStatus(await call('license-check')); } catch (e) { applyStatus({ ok: false, reason: 'offline' }); }
  }

  async function doActivate() {
    activateBtn.disabled = true;
    lockMsg.textContent = 'Đang kiểm tra key…';
    lockMsg.classList.remove('error');
    try { applyStatus(await call('license-activate', keyInput.value)); } catch (e) { applyStatus({ ok: false, reason: 'offline' }); }
    activateBtn.disabled = false;
  }
  activateBtn.addEventListener('click', doActivate);
  keyInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') doActivate(); e.stopPropagation(); });
  retryBtn.addEventListener('click', check);
  window.lic.onStatus((status) => applyStatus(status));

  // ---- bảng Admin ----
  const adminBody = el('div', { class: 'admin-body' });
  const adminMsg = el('div', { class: 'admin-msg' });
  const adminModal = el('div', { id: 'admin-modal', hidden: '' }, [
    el('div', { class: 'win-drag' }),
    el('div', { class: 'admin-card' }, [
      el('div', { class: 'admin-head' }, [
        el('div', { class: 'admin-title', text: 'Quản lý key' }),
        el('button', { class: 'ibtn sm', title: 'Đóng (Esc)', 'aria-label': 'Đóng', onclick: () => { adminModal.hidden = true; } }, [svgIcon('i-x')])
      ]),
      adminMsg,
      adminBody
    ])
  ]);
  document.body.append(adminModal);
  adminModal.addEventListener('keydown', (e) => { e.stopPropagation(); if (e.key === 'Escape') adminModal.hidden = true; });
  adminModal.addEventListener('mousedown', (e) => { if (e.target === adminModal) adminModal.hidden = true; });

  function svgIcon(id) {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    const use = document.createElementNS(ns, 'use');
    use.setAttribute('href', '#' + id);
    svg.append(use);
    return svg;
  }

  const setMsg = (text, isError) => {
    adminMsg.textContent = text || '';
    adminMsg.classList.toggle('error', !!isError);
  };
  const busy = async (fn, doneText) => {
    setMsg('Đang lưu lên GitHub…');
    adminModal.classList.add('busy');
    try {
      await fn();
      setMsg(doneText || '');
    } catch (e) {
      setMsg(e.message, true);
    }
    adminModal.classList.remove('busy');
  };

  async function openAdmin() {
    adminModal.hidden = false;
    setMsg('');
    if (await call('admin-status').catch(() => false)) renderList();
    else renderLogin();
  }

  function renderLogin() {
    const tokenInput = el('input', { type: 'password', class: 'lock-input', placeholder: 'github_pat_...' });
    const loginBtn = el('button', { class: 'btn primary wide', text: 'Đăng nhập Admin' });
    const login = () => busy(async () => {
      await call('admin-login', tokenInput.value);
      await check();
      renderList();
    });
    loginBtn.addEventListener('click', login);
    tokenInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') login(); });
    adminBody.replaceChildren(
      el('p', { class: 'admin-hint', text: 'Dán GitHub token có quyền ghi (Contents: Read and write) vào repo Spine_Preview (danh sách key dùng chung với Spine Preview và Mondiro Toolbox). Token được mã hóa và chỉ lưu trên máy này. Cách tạo token: xem README.' }),
      tokenInput,
      loginBtn
    );
    setTimeout(() => tokenInput.focus(), 0);
  }

  const maskKey = (key) => key.replace(/[A-Z0-9]{4}(?=-|$)/g, '••••');

  function keyRow(k) {
    const active = k.active !== false;
    let keyLine;
    if (k.key) {
      let shown = false;
      const keyText = el('code', { class: 'admin-key-text', text: maskKey(k.key) });
      const eyeBtn = el('button', { class: 'text-btn', text: 'Hiện', title: 'Ẩn/hiện key' });
      eyeBtn.addEventListener('click', () => {
        shown = !shown;
        keyText.textContent = shown ? k.key : maskKey(k.key);
        eyeBtn.textContent = shown ? 'Ẩn' : 'Hiện';
      });
      keyLine = el('div', { class: 'admin-key-line' }, [
        keyText,
        eyeBtn,
        el('button', { class: 'text-btn', text: 'Copy', onclick: () => { copy(k.key); setMsg(`Đã copy key của ${k.name}.`); } })
      ]);
    } else {
      keyLine = el('div', { class: 'admin-key-line' }, [
        el('span', { class: 'admin-key-missing', text: 'Key không lưu trên máy này' }),
        el('button', {
          class: 'text-btn', text: 'Đổi key', title: 'Tạo key mới cho người này, key cũ sẽ hết dùng được',
          onclick: () => {
            ask({ title: `Tạo key mới cho "${k.name}"?`, message: 'Key cũ sẽ không dùng được nữa, bạn cần gửi key mới cho họ.', okText: 'Tạo key mới' }).then((ok) => ok && busy(async () => {
              const { key, keys } = await call('admin-regenerate', k.id);
              copy(key);
              showList(keys);
            }, `Đã tạo key mới cho ${k.name} và copy sẵn, gửi cho họ nhé.`));
          }
        })
      ]);
    }
    return el('div', { class: 'admin-row' + (active ? '' : ' revoked') }, [
      el('div', { class: 'admin-row-info' }, [
        el('div', { class: 'admin-row-name' }, [
          el('span', { text: k.name }),
          el('span', { class: 'admin-badge' + (active ? '' : ' off'), text: active ? 'Đang dùng' : 'Đã thu hồi' })
        ]),
        el('div', { class: 'admin-row-meta', text: [k.created, k.note].filter(Boolean).join(' · ') }),
        keyLine,
        seatBlock(k)
      ]),
      el('button', {
        class: 'text-btn', text: active ? 'Thu hồi' : 'Mở lại',
        onclick: () => busy(async () => showList(await call('admin-set-active', k.id, !active)),
          active ? `Đã thu hồi key của ${k.name}. Máy đó sẽ bị khóa trong khoảng 15–20 phút.` : `Đã mở lại key của ${k.name}.`)
      }),
      el('button', {
        class: 'text-btn danger', text: 'Xóa',
        onclick: () => {
          ask({ title: `Xóa hẳn key của "${k.name}"?`, message: 'Máy đó sẽ bị khóa và key này không dùng lại được.', okText: 'Xóa key', danger: true })
            .then((ok) => ok && busy(async () => showList(await call('admin-remove', k.id)), `Đã xóa key của ${k.name}.`));
        }
      })
    ]);
  }

  // dòng "Máy: 2/3" + danh sách máy đang dùng key, kèm ô giới hạn số máy
  const openSeats = new Set();
  const fmtDate = (t) => t ? new Date(t).toLocaleDateString('vi-VN') : '';
  function seatBlock(k) {
    const max = Number(k.maxDevices) || 0;
    const devs = k.devices;   // null = chưa đếm được máy
    const used = devs ? devs.length : null;
    const full = max && used != null && used >= max;
    const label = devs == null
      ? (max ? `Tối đa ${max} máy` : 'Không giới hạn máy')
      : (max ? `Máy: ${Math.min(used, max)}/${max}` : `Máy: ${used} · không giới hạn`) + (max && used > max ? ` · ${used - max} máy bị chặn` : '');
    const toggleBtn = el('button', { class: 'text-btn', text: openSeats.has(k.id) ? 'Thu gọn' : 'Quản lý máy' });
    const head = el('div', { class: 'admin-seat-head' }, [el('span', { class: 'admin-seat-count' + (full ? ' full' : ''), text: label }), toggleBtn]);
    const box = el('div', { class: 'admin-seat-box' });
    box.hidden = !openSeats.has(k.id);
    toggleBtn.addEventListener('click', () => {
      if (openSeats.has(k.id)) openSeats.delete(k.id); else openSeats.add(k.id);
      box.hidden = !openSeats.has(k.id);
      toggleBtn.textContent = box.hidden ? 'Quản lý máy' : 'Thu gọn';
    });

    const maxInput = el('input', { type: 'number', min: '0', max: '99', class: 'lock-input admin-seat-max', value: String(max), title: '0 = không giới hạn' });
    const saveBtn = el('button', { class: 'text-btn', text: 'Lưu', onclick: () => busy(async () => showList(await call('admin-set-max', k.id, Number(maxInput.value) || 0)),
      (Number(maxInput.value) || 0) > 0 ? `Key của ${k.name} giờ dùng được tối đa ${Number(maxInput.value)} máy.` : `Key của ${k.name} không giới hạn số máy.`) });
    maxInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') saveBtn.click(); });
    box.append(el('div', { class: 'admin-seat-limit' }, [el('span', { text: 'Số máy tối đa' }), maxInput, saveBtn, el('span', { class: 'admin-hint', text: '0 = không giới hạn' })]));

    if (devs == null) {
      box.append(el('div', { class: 'admin-hint', text: 'Chưa kết nối được máy chủ nên chưa đếm được máy.' }));
    } else if (!devs.length) {
      box.append(el('div', { class: 'admin-hint', text: 'Chưa có máy nào đăng nhập bằng key này.' }));
    } else {
      devs.forEach((d, i) => {
        const blocked = max && i >= max;
        box.append(el('div', { class: 'admin-seat-dev' + (blocked ? ' blocked' : '') }, [
          el('span', { class: 'admin-seat-name', text: d.name || d.id }),
          el('span', { class: 'admin-seat-date', text: (blocked ? 'Bị chặn · ' : '') + 'Lần cuối ' + fmtDate(d.seen) }),
          el('button', { class: 'text-btn danger', text: 'Gỡ', title: 'Gỡ máy này khỏi key để nhường chỗ cho máy khác',
            onclick: () => ask({ title: `Gỡ máy "${d.name || d.id}"?`, message: 'Máy này sẽ bị khóa nếu key đã đủ máy. Nếu còn chỗ, máy đó đăng nhập lại được.', okText: 'Gỡ máy', danger: true })
              .then((ok) => ok && busy(async () => showList(await call('admin-remove-device', k.id, d.id)), `Đã gỡ máy ${d.name || ''}.`)) })
        ]));
      });
    }
    return el('div', { class: 'admin-seat' }, [head, box]);
  }

  let listEl = null;
  function showList(keys) {
    if (!listEl) return;
    listEl.replaceChildren(...(keys.length ? keys.map(keyRow) : [el('div', { class: 'admin-hint', text: 'Chưa có key nào.' })]));
  }

  async function renderList() {
    const nameInput = el('input', { type: 'text', class: 'lock-input', placeholder: 'Tên đồng nghiệp' });
    const noteInput = el('input', { type: 'text', class: 'lock-input', placeholder: 'Ghi chú (không bắt buộc)' });
    const maxInput = el('input', { type: 'number', min: '0', max: '99', value: '1', class: 'lock-input', title: 'Số máy được dùng key này (0 = không giới hạn)' });
    const addBtn = el('button', { class: 'btn primary', text: '+ Tạo key mới' });
    addBtn.addEventListener('click', () => {
      const name = nameInput.value.trim();
      busy(async () => {
        const { keys } = await call('admin-add', name, noteInput.value, Number(maxInput.value) || 0);
        nameInput.value = '';
        noteInput.value = '';
        maxInput.value = '1';
        showList(keys);
      }, `Đã tạo key cho ${name}. Bấm "Hiện" hoặc "Copy" ở dòng của họ để lấy key.`);
    });
    listEl = el('div', { class: 'admin-list' }, [el('div', { class: 'admin-hint', text: 'Đang tải danh sách…' })]);
    adminBody.replaceChildren(
      el('div', { class: 'admin-add' }, [nameInput, noteInput, el('label', { class: 'admin-add-max' }, [el('span', { text: 'Số máy' }), maxInput]), addBtn]),
      listEl,
      el('div', { class: 'admin-foot' }, [
        el('span', { class: 'admin-hint', text: 'Lưu ý: tên và ghi chú hiển thị công khai trên GitHub, key thì không.' }),
        el('button', {
          class: 'text-btn', text: 'Đăng xuất Admin',
          onclick: async () => { await call('admin-logout').catch(() => {}); adminModal.hidden = true; check(); }
        })
      ])
    );
    try {
      showList(await call('admin-list'));
    } catch (e) {
      listEl.replaceChildren(el('div', { class: 'admin-msg error', text: e.message }));
    }
  }

  // phím tắt mở bảng Admin (dùng được cả khi app đang khoá)
  window.addEventListener('keydown', (e) => {
    if (e.ctrlKey && e.shiftKey && e.key.toLowerCase() === 'm') { e.preventDefault(); e.stopImmediatePropagation(); openAdmin(); }
  }, true);

  // khi app đang khoá: chặn phím tắt và kéo thả file của app (ô nhập key, bảng Admin vẫn dùng được)
  const inLicUi = (t) => t && t.closest && t.closest('#lock-overlay, #admin-modal, .lic-ask');
  window.addEventListener('keydown', (e) => {
    if (locked && !inLicUi(e.target)) { e.stopImmediatePropagation(); if (e.key !== 'Tab') e.preventDefault(); }
  }, true);
  for (const type of ['dragenter', 'dragover', 'drop']) {
    window.addEventListener(type, (e) => { if (locked) { e.preventDefault(); e.stopImmediatePropagation(); } }, true);
  }

  check();
})();
