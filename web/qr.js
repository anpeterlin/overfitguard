// OGQR — a tiny wrapper over the vendored QR encoder (web/vendor/qrcode.js, MIT) that renders a
// scannable inline SVG. Dark-on-white with a 4-module quiet zone so it scans regardless of the
// surrounding page/report theme. No network, no data leaves the page. UMD: a browser global (OGQR)
// and a node require (for tests).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./vendor/qrcode.js'));
  } else {
    root.OGQR = factory(root.qrcode);
  }
})(typeof self !== 'undefined' ? self : this, function (qrcode) {
  'use strict';

  function esc(s) {
    return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }

  // Build the QR model for `text` (byte mode, ECC level M, smallest fitting version).
  function build(text, opts) {
    opts = opts || {};
    var qr = qrcode(opts.typeNumber || 0, opts.ecc || 'M');
    qr.addData(String(text));
    qr.make();
    return qr;
  }

  // A boolean matrix of the dark modules (no quiet zone) — handy for tests.
  function matrix(text, opts) {
    var qr = build(text, opts);
    var n = qr.getModuleCount();
    var m = [];
    for (var r = 0; r < n; r++) {
      var row = [];
      for (var c = 0; c < n; c++) row.push(!!qr.isDark(r, c));
      m.push(row);
    }
    return m;
  }

  // An inline SVG string, dark-on-white, with a quiet-zone margin. `px` sets the rendered size.
  function svg(text, opts) {
    opts = opts || {};
    var margin = opts.margin == null ? 4 : opts.margin;
    var qr = build(text, opts);
    var n = qr.getModuleCount();
    var size = n + margin * 2;
    var d = '';
    for (var r = 0; r < n; r++) {
      for (var c = 0; c < n; c++) {
        if (qr.isDark(r, c)) d += 'M' + (c + margin) + ' ' + (r + margin) + 'h1v1h-1z';
      }
    }
    var px = opts.px || size * (opts.cell || 4);
    var title = opts.title ? '<title>' + esc(opts.title) + '</title>' : '';
    return '<svg xmlns="http://www.w3.org/2000/svg" width="' + px + '" height="' + px +
      '" viewBox="0 0 ' + size + ' ' + size + '" shape-rendering="crispEdges" role="img" aria-label="' +
      esc(opts.alt || 'QR code') + '">' + title +
      '<rect width="' + size + '" height="' + size + '" fill="#ffffff"/>' +
      '<path d="' + d + '" fill="#000000"/></svg>';
  }

  return { svg: svg, matrix: matrix, build: build };
});
