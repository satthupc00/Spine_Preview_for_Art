// Mondiro Spine Preview for Art - xuất lại bộ images gốc từ file PSD do app xuất
// Cách chạy: mở file PSD trong Photoshop -> File > Scripts > Browse... -> chọn file này.
//
// - Layer Smart Object: lấy thẳng file ảnh bên trong (lệnh "Export Contents" của Photoshop),
//   nên giữ đúng màu gốc, không dính Color Overlay, opacity, mask hay scale/xoay.
//   Nhiều layer dùng chung 1 nội dung thì chỉ xuất 1 lần.
// - Layer ảnh thường: bỏ hiệu ứng, mask, opacity rồi cắt sát, lưu PNG theo tên layer.
//   Layer có đuôi "(mesh)" là mesh bị biến dạng (không phải ảnh gốc) nên để riêng vào thư mục _mesh_bien_dang.
// - Tên layer dạng "thu_muc/ten_anh" thì ảnh được xuất vào thư mục con tương ứng.
// - Layer chữ, shape, adjustment thì bỏ qua.
//
// Created by Mondiro
#target photoshop

(function () {
  var SCRIPT_NAME = 'Mondiro Export Images';
  var MESH_DIR = '_mesh_bien_dang';

  if (!app.documents.length) { alert('Hãy mở file PSD do Mondiro Spine Preview for Art xuất ra trước.', SCRIPT_NAME); return; }
  var doc = app.activeDocument;

  // ---- chọn thư mục xuất ----
  var start = null;
  try { start = new Folder(doc.path + '/images_export'); } catch (e) { start = Folder.desktop; }
  var out = (start && start.exists ? start : (function () { try { return new Folder(doc.path); } catch (e) { return Folder.desktop; } })())
    .selectDlg('Chọn thư mục để xuất bộ images (file trùng tên sẽ bị ghi đè)');
  if (!out) return;

  var s2t = stringIDToTypeID, c2t = charIDToTypeID;

  function cleanName(s) {
    s = String(s).replace(/[\\:*?"<>|]/g, '_').replace(/^\s+|\s+$/g, '');
    return s || 'layer';
  }
  // "thu_muc/ten" -> thư mục con (giữ dấu /), bỏ phần thừa ở đầu/cuối
  function splitPath(name) {
    var parts = String(name).split('/'), clean = [];
    for (var i = 0; i < parts.length; i++) { var p = cleanName(parts[i]); if (p && p !== '.' && p !== '..') clean.push(p); }
    return clean;
  }
  function ensureFolder(path) {
    var f = new Folder(path);
    if (!f.exists) f.create();
    return f;
  }
  function hasExt(name) { return /\.(png|jpe?g)$/i.test(name); }

  function layerDesc(id) {
    var r = new ActionReference();
    r.putIdentifier(c2t('Lyr '), id);
    return executeActionGet(r);
  }
  function selectLayer(id) {
    var r = new ActionReference();
    r.putIdentifier(c2t('Lyr '), id);
    var d = new ActionDescriptor();
    d.putReference(c2t('null'), r);
    d.putBoolean(c2t('MkVs'), false);   // không bật hiện layer đang ẩn
    executeAction(c2t('slct'), d, DialogModes.NO);
  }
  function smartInfo(id) {
    var d = layerDesc(id);
    if (!d.hasKey(s2t('smartObject'))) return null;
    var so = d.getObjectValue(s2t('smartObject'));
    return {
      file: so.hasKey(s2t('fileReference')) ? so.getString(s2t('fileReference')) : '',
      docId: so.hasKey(s2t('documentID')) ? so.getString(s2t('documentID')) : ''
    };
  }
  function exportContents(file) {
    var d = new ActionDescriptor();
    d.putPath(c2t('null'), file);
    executeAction(s2t('placedLayerExportContents'), d, DialogModes.NO);
  }
  function targetRef() {
    var r = new ActionReference();
    r.putEnumerated(c2t('Lyr '), c2t('Ordn'), c2t('Trgt'));
    return r;
  }

  // layer ảnh thường -> PNG đúng điểm ảnh của layer (không hiệu ứng, không mask, opacity 100%)
  function exportPixelLayer(layer, file) {
    var src = app.activeDocument;
    var tmp = app.documents.add(src.width, src.height, src.resolution, 'mondiro_tmp', NewDocumentMode.RGB, DocumentFill.TRANSPARENT);
    try {
      app.activeDocument = src;
      layer.duplicate(tmp, ElementPlacement.PLACEATBEGINNING);
      app.activeDocument = tmp;
      var dup = tmp.layers[0];
      tmp.activeLayer = dup;
      dup.visible = true;
      dup.opacity = 100;
      try { dup.fillOpacity = 100; } catch (e) {}
      dup.blendMode = BlendMode.NORMAL;
      try { var d1 = new ActionDescriptor(); d1.putReference(c2t('null'), targetRef()); executeAction(s2t('disableLayerStyle'), d1, DialogModes.NO); } catch (e) {}
      try {   // xoá layer mask (không áp vào ảnh)
        var r2 = new ActionReference(); r2.putEnumerated(c2t('Chnl'), c2t('Chnl'), c2t('Msk '));
        var d2 = new ActionDescriptor(); d2.putReference(c2t('null'), r2); d2.putBoolean(c2t('Aply'), false);
        executeAction(c2t('Dlt '), d2, DialogModes.NO);
      } catch (e) {}
      try {   // xoá vector mask
        var r3 = new ActionReference(); r3.putEnumerated(c2t('Path'), c2t('Path'), s2t('vectorMask'));
        r3.putEnumerated(c2t('Lyr '), c2t('Ordn'), c2t('Trgt'));
        var d3 = new ActionDescriptor(); d3.putReference(c2t('null'), r3);
        executeAction(c2t('Dlt '), d3, DialogModes.NO);
      } catch (e) {}
      // bỏ layer trống mặc định của file tạm
      for (var i = tmp.layers.length - 1; i >= 1; i--) tmp.layers[i].remove();
      try { tmp.trim(TrimType.TRANSPARENT, true, true, true, true); } catch (e) { return false; }   // layer trống
      var opt = new PNGSaveOptions();
      opt.compression = 6;
      opt.interlaced = false;
      tmp.saveAs(file, opt, true, Extension.LOWERCASE);
      return true;
    } finally {
      tmp.close(SaveOptions.DONOTSAVECHANGES);
      app.activeDocument = src;
    }
  }

  // ---- gom tất cả layer (kể cả trong group, kể cả layer đang ẩn) ----
  var all = [];
  function collect(container) {
    for (var i = 0; i < container.layers.length; i++) {
      var l = container.layers[i];
      if (l.typename === 'LayerSet') collect(l);
      else all.push(l);
    }
  }
  collect(doc);

  var oldDialogs = app.displayDialogs;
  app.displayDialogs = DialogModes.NO;
  var done = {};   // đường dẫn đã xuất -> true (chống xuất trùng)
  var nSmart = 0, nPixel = 0, nMesh = 0, nSkip = 0, nShared = 0;
  var errors = [], log = [];

  for (var k = 0; k < all.length; k++) {
    var layer = all[k];
    try {
      if (layer.kind === LayerKind.SMARTOBJECT) {
        var info = smartInfo(layer.id);
        var parts = splitPath(layer.name);
        var base = info && info.file ? cleanName(info.file) : (parts.length ? parts[parts.length - 1] : 'layer');
        if (!hasExt(base)) base += '.png';
        var dirParts = parts.slice(0, parts.length - 1);
        var rel = (dirParts.length ? dirParts.join('/') + '/' : '') + base;
        var key = (info && info.docId ? info.docId + '|' : '') + rel.toLowerCase();
        if (done[key] || done[rel.toLowerCase()]) { nShared++; continue; }
        var dir = ensureFolder(out.fsName + (dirParts.length ? '/' + dirParts.join('/') : ''));
        selectLayer(layer.id);
        exportContents(new File(dir.fsName + '/' + base));
        done[key] = done[rel.toLowerCase()] = true;
        nSmart++;
        log.push('Smart Object  ' + rel);
      } else if (layer.kind === LayerKind.NORMAL) {
        var isMesh = /\s*\(mesh\)\s*$/i.test(layer.name);
        var p2 = splitPath(layer.name.replace(/\s*\(mesh\)\s*$/i, ''));
        if (!p2.length) p2 = ['layer'];
        if (isMesh) p2.unshift(MESH_DIR);
        var rel2 = p2.join('/') + '.png';
        if (done[rel2.toLowerCase()]) { nShared++; continue; }
        var dir2 = ensureFolder(out.fsName + (p2.length > 1 ? '/' + p2.slice(0, p2.length - 1).join('/') : ''));
        if (exportPixelLayer(layer, new File(dir2.fsName + '/' + p2[p2.length - 1] + '.png'))) {
          done[rel2.toLowerCase()] = true;
          if (isMesh) nMesh++; else nPixel++;
          log.push((isMesh ? 'Mesh biến dạng ' : 'Layer ảnh     ') + rel2);
        } else { nSkip++; log.push('Bỏ qua (trống)  ' + layer.name); }
      } else {
        nSkip++;
        log.push('Bỏ qua (không phải ảnh)  ' + layer.name);
      }
    } catch (e) {
      errors.push(layer.name + ': ' + e.message);
      log.push('LỖI  ' + layer.name + ': ' + e.message);
    }
  }
  app.displayDialogs = oldDialogs;

  // ghi nhật ký cạnh bộ ảnh
  try {
    var lf = new File(out.fsName + '/_export_log.txt');
    lf.encoding = 'UTF-8';
    lf.open('w');
    lf.writeln(SCRIPT_NAME + ' - ' + doc.name + ' - ' + new Date().toString());
    for (var j = 0; j < log.length; j++) lf.writeln(log[j]);
    lf.close();
  } catch (e) {}

  var msg = 'Đã xuất vào: ' + out.fsName + '\n\n' +
    '• ' + nSmart + ' ảnh gốc từ Smart Object\n' +
    (nPixel ? '• ' + nPixel + ' layer ảnh thường\n' : '') +
    (nMesh ? '• ' + nMesh + ' mesh biến dạng (để riêng trong ' + MESH_DIR + ', không phải ảnh gốc)\n' : '') +
    (nShared ? '• ' + nShared + ' layer dùng chung ảnh đã xuất, bỏ qua\n' : '') +
    (nSkip ? '• ' + nSkip + ' layer không phải ảnh hoặc trống, bỏ qua\n' : '') +
    (errors.length ? '\nCó ' + errors.length + ' lỗi:\n' + errors.slice(0, 8).join('\n') + (errors.length > 8 ? '\n…' : '') : '') +
    '\n\nChi tiết: _export_log.txt';
  alert(msg, SCRIPT_NAME);
})();
