/* Draws a printed page once and writes it twice: as SVG for the screen and as a PDF file. No library, nothing sent.
 *
 * A page is a list of marks in points (72 to the inch, y down): text {t:'t',x,y,s,size,b,c,a}, line {t:'l',p:[[x,y]..],w,c,d},
 * box {t:'r',x,y,w,h,c} and image {t:'i',x,y,w,h}. Both outputs come from the same list, so the preview is the PDF.
 * Text uses the PDF standard fonts, whose letter widths are below. Those fonts have only Western European letters. A line with others,
 * such as Polish, Greek or Chinese, is drawn by the browser and goes into the PDF as a picture that carries its text for screen readers. Tests: web/_parity/check_factsheet.mjs
 */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(); else root.OGDraw = factory(); })(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var W = 612, H = 792;
  // Helvetica and Helvetica Bold, characters 32 to 255 of Windows-1252, thousandths of the size, base 36.
  var WID = ['7q,7q,9v,fg,fg,op,ij,5b,99,99,at,g8,7q,99,7q,7q,fg,fg,fg,fg,fg,fg,fg,fg,fg,fg,7q,7q,g8,g8,g8,fg,s7,ij,ij,k2,k2,ij,gz,lm,k2,7q,dw,ij,fg,n5,k2,lm,ij,lm,k2,ij,gz,k2,ij,q8,ij,ij,gz,7q,7q,7q,d1,fg,99,fg,fg,dw,fg,fg,7q,fg,fg,66,66,dw,66,n5,fg,fg,fg,fg,99,dw,7q,fg,dw,k2,dw,dw,dw,9a,78,9a,g8,0,fg,0,66,fg,99,rs,fg,fg,99,rs,ij,99,rs,0,gz,0,0,66,66,99,99,9q,fg,rs,99,rs,dw,99,q8,0,dw,ij,7q,99,fg,fg,fg,fg,78,fg,99,kh,aa,fg,g8,0,kh,fc,b4,f9,99,99,99,g0,ex,99,99,99,a5,fg,n6,n6,n6,gz,ij,ij,ij,ij,ij,ij,rs,k2,ij,ij,ij,ij,7q,7q,7q,7q,k2,k2,lm,lm,lm,lm,lm,g8,lm,k2,k2,k2,k2,ij,ij,gz,fg,fg,fg,fg,fg,fg,op,dw,fg,fg,fg,fg,7q,7q,7q,7q,fg,fg,fg,fg,fg,fg,fg,f9,gz,fg,fg,fg,fg,dw,fg,dw',
    '7q,99,d6,fg,fg,op,k2,6m,99,99,at,g8,7q,99,7q,7q,fg,fg,fg,fg,fg,fg,fg,fg,fg,fg,99,99,g8,g8,g8,gz,r3,k2,k2,k2,k2,ij,gz,lm,k2,7q,fg,k2,gz,n5,k2,lm,ij,lm,k2,ij,gz,k2,ij,q8,ij,ij,gz,99,7q,99,g8,fg,99,fg,gz,fg,gz,fg,99,gz,gz,7q,7q,fg,7q,op,gz,gz,gz,gz,at,fg,99,gz,fg,lm,fg,fg,dw,at,7s,at,g8,0,fg,0,7q,fg,dw,rs,fg,fg,99,rs,ij,99,rs,0,gz,0,0,7q,7q,dw,dw,9q,fg,rs,99,rs,fg,99,q8,0,dw,ij,7q,99,fg,fg,fg,fg,7s,fg,99,kh,aa,fg,g8,0,kh,fc,b4,f9,99,99,99,g0,fg,99,99,99,a5,fg,n6,n6,n6,gz,k2,k2,k2,k2,k2,k2,rs,k2,ij,ij,ij,ij,7q,7q,7q,7q,k2,k2,lm,lm,lm,lm,lm,g8,lm,k2,k2,k2,k2,ij,ij,gz,fg,fg,fg,fg,fg,fg,op,fg,fg,fg,fg,fg,7q,7q,7q,7q,gz,gz,gz,gz,gz,gz,gz,f9,gz,gz,gz,gz,gz,fg,gz,fg'].map(function (s) { return s.split(',').map(function (x) { return parseInt(x, 36); }); });
  var HIGH = '\u20ac\u0000\u201a\u0192\u201e\u2026\u2020\u2021\u02c6\u2030\u0160\u2039\u0152\u0000\u017d\u0000\u0000\u2018\u2019\u201c\u201d\u2022\u2013\u2014\u02dc\u2122\u0161\u203a\u0153\u0000\u017e\u0178';
  /** Character code in the PDF's alphabet, or -1. */
  function code(ch) { var n = ch.charCodeAt(0); if (n >= 32 && n < 127 || n >= 160 && n < 256) return n; var i = n ? HIGH.indexOf(ch) : -1; return i < 0 ? -1 : 128 + i; }
  var tidy = function (s) { return String(s == null ? '' : s).normalize('NFC').replace(/[\u2010\u2011\u2012\u2212]/g, '-').replace(/[\u2000-\u200a\u202f\t]/g, ' ').replace(/[\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, ''); };
  var ODD = new RegExp('[^\\n\\r\\x20-\\x7e\\xa0-\\xff' + HIGH.replace(/\u0000/g, '') + ']'), FACE = 'Helvetica,Arial,"Liberation Sans",sans-serif', pen = null;
  /** The browser's own drawing surface, or false where there is none. */
  function brush() { if (pen === null) { pen = false; try { pen = document.createElement('canvas').getContext('2d', { willReadFrequently: true }) || false; } catch (e) { pen = false; } } return pen; }
  /** A line of text as dots, 6 to the point: {w, h, up, bits} with up = dots above the baseline. */
  function paint(s, size, b) {
    var p = brush(), k = 6, font = (b ? '700 ' : '') + size * k + 'px ' + FACE; p.font = font; var m = p.measureText(s), pad = k, up = Math.ceil(Math.max(m.actualBoundingBoxAscent || 0, size * k)) + pad, w = Math.ceil(m.width) + 2 * pad, h = up + Math.ceil(Math.max(m.actualBoundingBoxDescent || 0, size * k * 0.3)) + pad;
    p.canvas.width = w; p.canvas.height = h; p.font = font; p.fillStyle = '#000'; p.fillText(s, pad, up); var d = p.getImageData(0, 0, w, h).data, row = w + 7 >> 3, bits = new Uint8Array(row * h); for (var i = 0, n = w * h; i < n; i++) if (d[i * 4 + 3] > 127) bits[(i / w | 0) * row + (i % w >> 3)] |= 128 >> i % w % 8; return { w: w, h: h, up: up, pad: pad, k: k, bits: bits };
  }
  /** Letters that would come out wrong: not in the PDF's alphabet and, in a browser, not in any of its fonts either. */
  function cannot(s) {
    var l = missing(s); if (!l.length || !brush()) return l; var box = String(paint('\u0378', 12).bits); return l.filter(function (c) { return /[1-9]/.test(box) && String(paint(c, 12).bits) === box; }); }
  /** Characters the PDF can't show, so the page can say so instead of printing a wrong one. */
  function missing(s) { var out = []; Array.from(tidy(s)).forEach(function (c) { if (c !== '\n' && c !== '\r' && (c.length > 1 || code(c) < 0) && out.indexOf(c) < 0) out.push(c); }); return out; }
  function width(s, size, b) { var w = WID[b ? 1 : 0], n = 0; s = tidy(s); if (ODD.test(s) && brush()) { pen.font = (b ? '700 ' : '') + '100px ' + FACE; return pen.measureText(s).width * size / 100; } for (var i = 0; i < s.length; i++) { var c = code(s[i]); n += c < 0 ? 556 : w[c - 32]; } return n * size / 1000; }
  /** Breaks text into lines no wider than `max`. A word too long for a line is split. */
  function wrap(s, size, max, b) {
    var out = []; tidy(s).split(/\r?\n/).forEach(function (para) {
      var line = ''; para.split(/\s+/).filter(Boolean).forEach(function (w) {
        while (width(w, size, b) > max) { var k = w.length; while (k > 1 && width(w.slice(0, k), size, b) > max) k--; if (line) { out.push(line); line = ''; } out.push(w.slice(0, k)); w = w.slice(k); }
        var t = line ? line + ' ' + w : w; if (width(t, size, b) <= max) line = t; else { out.push(line); line = w; }
      }); if (line || !para.trim()) out.push(line);
    }); while (out.length && !out[out.length - 1]) out.pop(); return out;
  }
  var esc = function (s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var n2 = function (x) { return String(Math.round(x * 100) / 100); };

  function svg(marks, label, img) {
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" role="img" aria-label="' + esc(label) + '" font-family="Helvetica,Arial,\'Liberation Sans\',sans-serif"><rect width="' + W + '" height="' + H + '" fill="#ffffff"/>' + marks.map(function (m) {
      if (m.t === 't') return '<text x="' + n2(m.x) + '" y="' + n2(m.y) + '" font-size="' + m.size + '"' + (m.b ? ' font-weight="700"' : '') + ' fill="' + m.c + '"' + (m.a === 'r' ? ' text-anchor="end"' : m.a === 'm' ? ' text-anchor="middle"' : '') + (m.rot ? ' transform="rotate(' + -m.rot + ' ' + n2(m.x) + ' ' + n2(m.y) + ')"' : '') + '>' + esc(tidy(m.s)) + '</text>';
      if (m.t === 'l') return '<polyline fill="none" stroke="' + m.c + '" stroke-width="' + m.w + '" stroke-linejoin="round" points="' + m.p.map(function (q) { return n2(q[0]) + ',' + n2(q[1]); }).join(' ') + '"/>';
      if (m.t === 'r') return '<rect x="' + n2(m.x) + '" y="' + n2(m.y) + '" width="' + n2(m.w) + '" height="' + n2(m.h) + '" fill="' + m.c + '"/>';
      return img ? '<image x="' + n2(m.x) + '" y="' + n2(m.y) + '" width="' + n2(m.w) + '" height="' + n2(m.h) + '" href="data:image/jpeg;base64,' + img.b64 + '"/>' : '';
    }).join('') + '</svg>';
  }

  var rgb = function (c) { return [1, 3, 5].map(function (i) { return n2(parseInt(c.substr(i, 2), 16) / 255 * 1); }).join(' '); };
  /** The window title and author are read in another alphabet than the page, so they are written as UTF-16, which every reader knows. */
  var wide = function (s) { s = String(s == null ? '' : s).normalize('NFC'); var o = 'feff'; for (var i = 0; i < s.length; i++) o += ('000' + s.charCodeAt(i).toString(16)).slice(-4); return '<' + o + '>'; };
  /** Repeats counted, so that a line of dots takes little room (PDF's RunLengthDecode). */
  function pack(b) { var o = '', i = 0; while (i < b.length) { var n = 1; while (n < 128 && i + n < b.length && b[i + n] === b[i]) n++; if (n > 1) { o += String.fromCharCode(257 - n, b[i]); i += n; continue; } var j = i; while (j < b.length && j - i < 128 && !(b[j] === b[j + 1])) j++; o += String.fromCharCode(j - i - 1); while (i < j) o += String.fromCharCode(b[i++]); } return o + '\u0080'; }
  var hex = function (s) { s = tidy(s); if (ODD.test(s)) return wide(s); var o = ''; for (var i = 0; i < s.length; i++) { var c = code(s[i]); o += (c < 0 ? 63 : c).toString(16); } return '<' + o + '>'; };
  var CANT = function (s) { return new Error('No font here for: ' + missing(s).join(' ')); };
  /** @param pages lists of marks  @param img {b64, w, h} a JPEG, or null  @returns Uint8Array */
  function pdf(pages, info, img) {
    var objs = [], add = function (s) { objs.push(s); return objs.length; }, stream = function (dict, s) { return '<<' + dict + ' /Length ' + s.length + '>>\nstream\n' + s + '\nendstream'; };
    add('<</Type /Catalog /Pages 2 0 R /Lang (en-US) /ViewerPreferences <</DisplayDocTitle true>>>>'); add('');
    var fonts = ['Helvetica', 'Helvetica-Bold'].map(function (f) { return add('<</Type /Font /Subtype /Type1 /BaseFont /' + f + ' /Encoding /WinAnsiEncoding>>'); }), im = img ? add(stream('/Type /XObject /Subtype /Image /Width ' + img.w + ' /Height ' + img.h + ' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode', atob(img.b64))) : 0;
    var drawn = {}, picture = function (s, size, b) { var k = [b ? 1 : 0, size, s].join('|'); if (!drawn[k]) { if (!brush()) throw CANT(s); var q = paint(s, size, b); q.id = add(stream('/Type /XObject /Subtype /Image /Width ' + q.w + ' /Height ' + q.h + ' /ImageMask true /BitsPerComponent 1 /Decode [1 0] /Filter /RunLengthDecode', pack(q.bits))); q.bits = null; drawn[k] = q; } return drawn[k]; };
    var kids = pages.map(function (marks) {
      var used = {}, s = marks.map(function (m) {
        if (m.t === 't' && ODD.test(tidy(m.s))) { var t = tidy(m.s), q = picture(t, m.size, m.b), W0 = width(t, m.size, m.b), a = (m.rot || 0) * Math.PI / 180, x0 = -(m.a === 'r' ? W0 : m.a === 'm' ? W0 / 2 : 0) - q.pad / q.k, y0 = -(q.h - q.up) / q.k, C = Math.cos(a), Z = Math.sin(a), iw = q.w / q.k, ih = q.h / q.k; used[q.id] = 1;
          return '/Span <</ActualText ' + wide(t) + '>> BDC q ' + rgb(m.c) + ' rg ' + [iw * C, iw * Z, -ih * Z, ih * C, m.x + x0 * C - y0 * Z, H - m.y + x0 * Z + y0 * C].map(function (v) { return String(Math.round(v * 1e4) / 1e4); }).join(' ') + ' cm /P' + q.id + ' Do Q EMC'; }
        if (m.t === 't') { var w = width(m.s, m.size, m.b), off = m.a === 'r' ? w : m.a === 'm' ? w / 2 : 0, r = (m.rot || 0) * Math.PI / 180, c = Math.cos(r), z = Math.sin(r); return rgb(m.c) + ' rg BT /F' + (m.b ? 2 : 1) + ' ' + m.size + ' Tf ' + [c, z, -z, c].map(function (x) { return String(Math.round(x * 1e5) / 1e5); }).join(' ') + ' ' + n2(m.x - off * c) + ' ' + n2(H - m.y - off * z) + ' Tm ' + hex(m.s) + ' Tj ET'; }
        if (m.t === 'l') return rgb(m.c) + ' RG ' + m.w + ' w 1 j ' + m.p.map(function (q, i) { return n2(q[0]) + ' ' + n2(H - q[1]) + (i ? ' l' : ' m'); }).join(' ') + ' S';
        if (m.t === 'r') return rgb(m.c) + ' rg ' + n2(m.x) + ' ' + n2(H - m.y - m.h) + ' ' + n2(m.w) + ' ' + n2(m.h) + ' re f';
        return im ? 'q ' + n2(m.w) + ' 0 0 ' + n2(m.h) + ' ' + n2(m.x) + ' ' + n2(H - m.y - m.h) + ' cm /Im1 Do Q' : '';
      }).filter(Boolean).join('\n'), c = add(stream('', s));
      return add('<</Type /Page /Parent 2 0 R /MediaBox [0 0 ' + W + ' ' + H + '] /Contents ' + c + ' 0 R /Resources <</Font <</F1 ' + fonts[0] + ' 0 R /F2 ' + fonts[1] + ' 0 R>>' + (im || Object.keys(used).length ? ' /XObject <<' + (im ? '/Im1 ' + im + ' 0 R' : '') + Object.keys(used).map(function (k) { return ' /P' + k + ' ' + k + ' 0 R'; }).join('') + '>>' : '') + '>>>>');
    });
    objs[1] = '<</Type /Pages /Count ' + kids.length + ' /Kids [' + kids.map(function (k) { return k + ' 0 R'; }).join(' ') + ']>>'; var meta = add('<</Title ' + wide(info.title) + ' /Author ' + wide(info.author) + '>>');
    var out = '%PDF-1.4\n%\u00e2\u00e3\u00cf\u00d3\n', at = []; objs.forEach(function (o, i) { at.push(out.length); out += (i + 1) + ' 0 obj\n' + o + '\nendobj\n'; });
    var x = out.length; out += 'xref\n0 ' + (objs.length + 1) + '\n0000000000 65535 f \n' + at.map(function (n) { return ('000000000' + n).slice(-10) + ' 00000 n \n'; }).join('') + 'trailer\n<</Size ' + (objs.length + 1) + ' /Root 1 0 R /Info ' + meta + ' 0 R>>\nstartxref\n' + x + '\n%%EOF\n';
    var b = new Uint8Array(out.length); for (var i = 0; i < out.length; i++) b[i] = out.charCodeAt(i); return b;
  }
  return { W: W, H: H, width: width, wrap: wrap, missing: missing, cannot: cannot, svg: svg, pdf: pdf };
});
