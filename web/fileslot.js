/* One file box: reads a CSV or a workbook, says what it read, and lets the person correct it. Shared by the adviser pages.
 * slot({input, msg, panel, hint, use(csv, opts), size(info), told(info), grid(info), extra(info, opts), changed(), loaded()})
 *   -> {ready(), csv, name, sha256, opts, info, set(file), clear()}. use() may throw; an error with .grid still shows the panel. */
(function (root) {
  'use strict';
  var TABLE = /\.(xls[xmb]?|ods)$/i;
  function xlsx() { return root.XLSX ? Promise.resolve() : new Promise(function (ok, no) { var s = document.createElement('script'); s.src = '/web/vendor/xlsx.full.min.js'; s.onload = ok; s.onerror = function () { no(new Error('The Excel reader did not load. Check your connection, or save the file as CSV.')); }; document.head.appendChild(s); }); }
  root.OGFile = { slot: function (o) {
    var S = { opts: {}, info: null, csv: null, name: '', sha256: '' }, turn = 0, say = function (t, c) { o.msg.textContent = t; o.msg.className = 'hint ' + (c || ''); }, attempt = function (csv, opts) { try { return { info: o.use(csv, opts) }; } catch (e) { return { err: e }; } };
    function show() {
      var r = attempt(S.csv, S.opts), g = r.info ? o.grid(r.info) : r.err.grid; S.info = r.info || null; var more = r.info && o.extra ? o.extra(r.info, S.opts) : []; S.pending = more.some(function (x) { return x.must && x.ask; }); if (r.err && !(r.err instanceof OGProof.ProofError)) console.error(r.err);
      say(r.info ? (S.example ? 'Example file. ' : '') + o.told(r.info) + (S.sheet ? ' From the sheet \u201c' + S.sheet + '\u201d.' : '') : r.err instanceof OGProof.ProofError ? r.err.message : 'We could not read that file.', r.info ? 'ok' : 'no');
      if (g) { var open = o.panel.querySelector('details'), was = open && open.open; OGGrid.panel(o.panel, g, function (map) { S.opts.map = map; show(); o.changed(); }, more, function (id, v) { S.opts[id] = v; show(); o.changed(); }); if (was || r.err) o.panel.querySelector('details').open = true; } else o.panel.hidden = true;
      if (r.info && o.loaded) o.loaded();
    }
    S.clear = function () { turn++; S.csv = S.info = null; S.opts = {}; S.pending = false; S.name = S.sha256 = ''; S.example = false; o.input.value = ''; o.panel.hidden = true; say(o.hint); };
    S.set = function (f) { turn++; S.opts = f.opts || {}; S.csv = f.csv; S.name = f.name; S.sha256 = f.sha256; S.example = !!f.example; S.sheet = ''; show(); };
    S.ready = function () { return !!S.info; };
    S.reread = function () { if (S.csv) show(); };
    o.input.addEventListener('change', function () {
      var f = this.files[0], mine = ++turn; S.csv = S.info = null; S.opts = {}; S.example = false; o.panel.hidden = true; o.changed(f); if (!f) return say(o.hint); say('Reading\u2026');
      f.arrayBuffer().then(function (buf) { return Promise.all([OGSeal.sha256(buf), TABLE.test(f.name) ? xlsx().then(function () {
        var all = OGIngest.readWorkbook(XLSX, XLSX.read(buf, { type: 'array', cellNF: true }), false).all.filter(function (s) { return s.csv.trim(); }), best = null; if (!all.length) throw new Error('That workbook is empty.');
        all.forEach(function (s) { var r = attempt(s.csv, {}), n = r.info ? 1e9 + o.size(r.info) : r.err.grid ? 1 + r.err.grid.rows.length : 0; if (!best || n > best.n) best = { n: n, csv: s.csv, sheet: s.name }; }); return best; }) : { csv: new TextDecoder().decode(buf) }]); })
        .then(function (r) { if (mine !== turn) return; S.csv = r[1].csv; S.sha256 = r[0]; S.sheet = r[1].sheet || ''; S.name = f.name + (r[1].sheet ? ', sheet \u201c' + r[1].sheet + '\u201d' : ''); show(); })
        .catch(function (e) { if (mine === turn) say(e.message || 'We could not read that file.', 'no'); });
    });
    return S;
  } };
})(window);
