/* One file box: reads a CSV or a workbook, says what it read, and lets the person correct it. Shared by the adviser pages.
 * slot({input, msg, panel, hint, use(csv, opts), size(info), told(info), grid(info), extra(info, opts), changed(), loaded()})
 * join(files) makes one table from several; without it the box takes one file.
 *   -> {ready(), csv, name, sha256, parts:[{name, sha256}], opts, info, set(file), clear()}. use() may throw; an error with .grid still shows the panel. */
(function (root) {
  'use strict';
  var TABLE = /\.(xls[xmb]?|ods)$/i;
  function xlsx() { return root.XLSX ? Promise.resolve() : new Promise(function (ok, no) { var s = document.createElement('script'); s.src = '/web/vendor/xlsx.full.min.js'; s.onload = ok; s.onerror = function () { no(new Error('The Excel reader did not load. Check your connection, or save the file as CSV.')); }; document.head.appendChild(s); }); }
  /** Every sheet of a file that `fits`, for the page that takes a year of files. With none that fits, the first, so its problem can be shown. */
  function sheets(f, fits) {
    return f.arrayBuffer().then(function (buf) { return Promise.all([OGSeal.sha256(buf), TABLE.test(f.name) ? xlsx() : null]).then(function (r) {
      if (!TABLE.test(f.name)) return [{ name: f.name, csv: new TextDecoder().decode(buf), sha256: r[0] }]; var all = OGIngest.readWorkbook(XLSX, XLSX.read(buf, { type: 'array', cellNF: true }), false).all.filter(function (s) { return s.csv.trim(); }); if (!all.length) throw new Error(f.name + ' is empty.');
      var ok = all.filter(function (s) { return fits(s.csv); }); return (ok.length ? ok : all.slice(0, 1)).map(function (s) { return { name: f.name + (all.length > 1 ? ', sheet \u201c' + s.name + '\u201d' : ''), csv: s.csv, sha256: r[0] }; }); }); });
  }
  root.OGFile = { sheets: sheets, slot: function (o) {
    var S = { opts: {}, info: null, csv: null, name: '', sha256: '' }, turn = 0, say = function (t, c) { o.msg.textContent = t; o.msg.className = 'hint ' + (c || ''); }, attempt = function (csv, opts) { try { return { info: o.use(csv, opts) }; } catch (e) { return { err: e }; } };
    function show() {
      var r = attempt(S.csv, S.opts), g = r.info ? o.grid(r.info) : r.err.grid; S.info = r.info || null; var more = r.info && o.extra ? o.extra(r.info, S.opts) : []; S.pending = more.some(function (x) { return x.must && x.ask; }); if (r.err && !(r.err instanceof OGProof.ProofError)) console.error(r.err);
      say(r.info ? (S.example ? 'Example file. ' : '') + o.told(r.info) + (S.sheet ? ' From the sheet \u201c' + S.sheet + '\u201d.' : '') + (S.note || '') : r.err instanceof OGProof.ProofError ? r.err.message : 'We could not read that file.', r.info ? 'ok' : 'no');
      if (g) { var open = o.panel.querySelector('details'), was = open && open.open; OGGrid.panel(o.panel, g, function (map) { S.opts.map = map; show(); o.changed(); }, more, function (id, v) { S.opts[id] = v; show(); o.changed(); }); if (was || r.err) o.panel.querySelector('details').open = true; } else o.panel.hidden = true;
      if (r.info && o.loaded) o.loaded();
    }
    S.clear = function () { turn++; S.csv = S.info = null; S.opts = {}; S.pending = false; S.name = S.sha256 = S.note = ''; S.parts = S.raw = null; S.example = false; o.input.value = ''; o.panel.hidden = true; say(o.hint); };
    S.set = function (f) { turn++; S.opts = f.opts || {}; S.csv = f.csv; S.name = f.name; S.sha256 = f.sha256; S.parts = S.raw = null; S.note = ''; S.example = !!f.example; S.sheet = ''; show(); };
    S.ready = function () { return !!S.info; };
    /** Reads it again, after a setting that changes which columns matter. */
    S.reread = function () { if (!S.csv) return; if (S.raw && o.join) { try { var one = o.join(S.raw); S.csv = one.csv; S.opts.map = one.map; } catch (e) { if (!(e instanceof OGProof.ProofError)) throw e; } } show(); };
    function open(f) {
      return f.arrayBuffer().then(function (buf) { return Promise.all([OGSeal.sha256(buf), TABLE.test(f.name) ? xlsx().then(function () {
        var all = OGIngest.readWorkbook(XLSX, XLSX.read(buf, { type: 'array', cellNF: true }), false).all.filter(function (s) { return s.csv.trim(); }), best = null; if (!all.length) throw new Error('That workbook is empty.');
        all.forEach(function (s) { var r = attempt(s.csv, {}), n = r.info ? 1e9 + o.size(r.info) : r.err.grid ? 1 + r.err.grid.rows.length : 0; if (!best || n > best.n) best = { n: n, csv: s.csv, sheet: s.name }; }); return best; }) : { csv: new TextDecoder().decode(buf) }]); })
        .then(function (r) { return { csv: r[1].csv, sheet: r[1].sheet || '', sha256: r[0], name: f.name + (r[1].sheet ? ', sheet \u201c' + r[1].sheet + '\u201d' : '') }; });
    }
    if (o.join) o.input.multiple = true;
    o.input.addEventListener('change', function () {
      var l = Array.prototype.slice.call(this.files), mine = ++turn; S.csv = S.info = null; S.parts = S.raw = null; S.opts = {}; S.example = false; o.panel.hidden = true; o.changed(l[0]); if (!l.length) return say(o.hint); say('Reading\u2026');
      Promise.all(l.map(open)).then(function (r) { if (mine !== turn) return; if (r.length > 1) { r.forEach(function (x, i) { if (r.some(function (y, j) { return j < i && y.sha256 === x.sha256; })) throw new Error('You added ' + x.name + ' twice.'); }); var one = o.join(r); S.raw = r; S.csv = one.csv; S.opts.map = one.map; S.sheet = ''; S.note = ' From ' + r.length + ' files.' + (one.twice ? ' We skipped ' + one.twice + (one.twice === 1 ? ' row that was' : ' rows that were') + ' in more than one file.' : '') + (one.said && one.said.length ? ' ' + one.said.join(' ') : ''); } else { S.csv = r[0].csv; S.sheet = r[0].sheet; S.note = ''; } S.parts = r.map(function (x) { return { name: x.name, sha256: x.sha256 }; }); S.sha256 = r[0].sha256; S.name = r[0].name; show(); })
        .catch(function (e) { if (mine === turn) say(e.message || 'We could not read that file.', 'no'); });
    });
    return S;
  } };
})(window);
