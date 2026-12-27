/* Several files as one .zip, with no library. The files are stored, not squeezed, which every computer opens.
 * OGZip.make([{name, data}]) -> Uint8Array. data = text or bytes. Two files with one name: the second gets " (2)".
 * Pure. Runs in the browser; nothing is sent. Tests: web/_parity/check_realfiles.mjs
 */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(); else root.OGZip = factory(); })(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var TABLE = []; for (var n = 0; n < 256; n++) { var c = n; for (var k = 0; k < 8; k++) c = c & 1 ? c >>> 1 ^ 0xedb88320 : c >>> 1; TABLE.push(c >>> 0); }
  function crc(b) { var c = 0xffffffff; for (var i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ c >>> 8; return (c ^ 0xffffffff) >>> 0; }
  function make(files) {
    var enc = new TextEncoder(), used = {}, now = new Date(), time = now.getHours() << 11 | now.getMinutes() << 5 | now.getSeconds() >> 1, day = Math.max(0, now.getFullYear() - 1980) << 9 | now.getMonth() + 1 << 5 | now.getDate(), at = 0;
    var l = files.map(function (f) {
      var name = String(f.name || 'file').replace(/\\/g, '/').replace(/^\/+/, ''), m = /^(.*?)(\.[^.\/]*)?$/.exec(name), i = 2, one = name; while (used['$' + one.toLowerCase()]) one = m[1] + ' (' + i++ + ')' + (m[2] || ''); used['$' + one.toLowerCase()] = 1;
      var data = typeof f.data === 'string' ? enc.encode(f.data) : f.data instanceof Uint8Array ? f.data : new Uint8Array(f.data), q = { name: enc.encode(one), data: data, crc: crc(data), at: at }; at += 30 + q.name.length + data.length; return q; });
    if (l.length > 65535 || at > 0xfffffff0) throw new Error('These files are too big for one zip.');
    var size = l.reduce(function (s, q) { return s + 46 + q.name.length; }, 0), out = new Uint8Array(at + size + 22), v = new DataView(out.buffer), p = 0, w2 = function (x) { v.setUint16(p, x, true); p += 2; }, w4 = function (x) { v.setUint32(p, x >>> 0, true); p += 4; }, put = function (b) { out.set(b, p); p += b.length; };
    var about = function (q) { w2(20); w2(0x0800); w2(0); w2(time); w2(day); w4(q.crc); w4(q.data.length); w4(q.data.length); w2(q.name.length); w2(0); };      // 0x0800: names are UTF-8
    l.forEach(function (q) { w4(0x04034b50); about(q); put(q.name); put(q.data); });
    l.forEach(function (q) { w4(0x02014b50); w2(20); about(q); w2(0); w2(0); w2(0); w4(0); w4(q.at); put(q.name); });
    w4(0x06054b50); w2(0); w2(0); w2(l.length); w2(l.length); w4(size); w4(at); w2(0); return out;
  }
  return { make: make };
});
