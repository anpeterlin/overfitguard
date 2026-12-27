/* One file box: reads a CSV or a workbook, says what it read, and lets the person correct it. Shared by the adviser pages.
 * slot({input, msg, panel, hint, use(csv, opts), size(info), told(info), grid(info), extra(info, opts), changed(), loaded()})
 * join(files) makes one table from several; without it the box takes one file.
 *   -> {ready(), csv, name, sha256, parts:[{name, sha256}], opts, info, set(file), clear()}. use() may throw; an error with .grid still shows the panel. */
(function (root) {
  'use strict';
  function xlsx() { return root.XLSX ? Promise.resolve() : new Promise(function (ok, no) { var s = document.createElement('script'); s.src = '/web/vendor/xlsx.full.min.js'; s.onload = ok; s.onerror = function () { no(new Error('The Excel reader did not load. Check your connection, or save the file as CSV.')); }; document.head.appendChild(s); }); }
  var KINDS = { pdf: ' is a PDF, not a spreadsheet. Export the data as Excel or CSV and add that.', image: ' is a picture, not a spreadsheet. Export the data as Excel or CSV and add that.', word: ' is a document, not a spreadsheet. Export the data as Excel or CSV and add that.' };
  var quoted = function (l) { l = l.map(function (n) { return '\u201c' + n + '\u201d'; }); return l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]; };
  /** What is in a file, going by its contents, not its name. -> {sha256, csv} or {sha256, sheets:[{name, csv, stale}], hidden:[name]}
   *  signs = true keeps the sign of amounts shown in another currency than the dollar */
  function read(f, signs) {
    return f.arrayBuffer().then(function (buf) {
      var kind = OGIngest.sniff(buf); if (KINDS[kind]) throw new Error(f.name + KINDS[kind]);
      return Promise.all([OGSeal.sha256(buf), kind === 'text' ? null : xlsx()]).then(function (r) {
        if (kind === 'text') return { sha256: r[0], csv: OGIngest.decode(buf) }; var wb; try { wb = kind === 'html' ? XLSX.read(OGIngest.decode(buf), { type: 'string', raw: true, cellNF: true }) : XLSX.read(buf, { type: 'array', cellNF: true, sheetStubs: true, cellStyles: true }); } catch (e) { throw new Error(/password|encrypt/i.test(e.message) ? f.name + ' is locked with a password. Save a copy without one and add that.' : 'We could not open ' + f.name + '. Save it as Excel or CSV and add it again.'); }
        var all = OGIngest.readWorkbook(XLSX, wb, false, signs).all.filter(function (s) { return s.csv.replace(/[,\s]/g, ''); }), seen = all.filter(function (s) { return !s.hidden; }); if (!seen.length) throw new Error(all.length ? 'Every sheet with data in ' + f.name + ' is hidden. In Excel, unhide the one to use, save the file, and add it again.' : f.name + ' is empty.');
        return { sha256: r[0], sheets: seen, hidden: all.filter(function (s) { return s.hidden; }).map(function (s) { return s.name; }) }; }); });
  }
  var STALE = function (name) { return 'The formulas in ' + name + ' have never been worked out, so those cells look empty to us. Open the file in Excel, save it, and add it again.'; };
  /** Rows hidden in Excel, by hand or by a filter, are read like the others. Say so. */
  var TUCKED = function (l) { var n = l.reduce(function (s, x) { return s + (x.tucked || 0); }, 0); return n ? ' We also read ' + (n === 1 ? '1 row that is' : n + ' rows that are') + ' hidden in Excel. Delete ' + (n === 1 ? 'it' : 'them') + ' from the file if ' + (n === 1 ? 'it doesn\u2019t' : 'they don\u2019t') + ' belong.' : ''; };
  /** Every sheet of a file that `fits`, for the page that takes a year of files. With none that fits, the first, so its problem can be shown. */
  function sheets(f, fits, signs) {
    return read(f, signs).then(function (r) {
      if (r.csv != null) return [{ name: f.name, csv: r.csv, sha256: r.sha256 }]; var ok = r.sheets.filter(function (s) { return fits(s.csv); }); ok = ok.length ? ok : r.sheets.slice(0, 1); ok.forEach(function (s) { if (s.stale) throw new Error(STALE(f.name)); });
      return ok.map(function (s) { return { name: f.name + (r.sheets.length > 1 || r.hidden.length ? ', sheet \u201c' + s.name + '\u201d' : ''), csv: s.csv, sha256: r.sha256, hidden: r.hidden, tucked: s.tucked }; }); });
  }
  root.OGFile = { sheets: sheets, read: read, tucked: TUCKED, slot: function (o) {
    var S = { opts: {}, info: null, csv: null, name: '', sha256: '' }, turn = 0, gone = OGForm.remover(o.input, function () { S.clear(); o.changed(); }), say = function (t, c) { o.msg.textContent = t; o.msg.className = 'hint ' + (c || ''); gone(!!(S.csv || S.failed || S.reading)); }, attempt = function (csv, opts) { try { return { info: o.use(csv, opts) }; } catch (e) { return { err: e }; } };
    /** A workbook with several sheets that fit: nothing is read until the person says which. */
    function choose(v) { var l = S.sheets, one = l.filter(function (s) { return s.name === v; })[0]; S.opts = { sheet: v }; S.raw = null; S.note = S.rest; S.sheet = ''; if (one) { S.csv = one.csv; S.sheet = one.name; S.name = S.file + ', sheet \u201c' + one.name + '\u201d'; } else { S.raw = l.map(function (s) { return { name: 'sheet \u201c' + s.name + '\u201d', csv: s.csv }; }); var j = o.join(S.raw); S.csv = j.csv; S.opts.map = j.map; S.name = S.file + ', sheets ' + quoted(l.map(function (s) { return s.name; })); S.note = ' From the sheets ' + quoted(l.map(function (s) { return s.name; })) + '.' + (j.said && j.said.length ? ' ' + j.said.join(' ') : '') + S.rest; } S.parts = [{ name: S.name, sha256: S.sha256 }]; }
    function show(err) {
      var wait = S.sheets && !S.opts.sheet, r = err ? { err: err } : attempt(S.csv, S.opts), g = r.info ? o.grid(r.info) : r.err.grid; S.info = r.info && !wait ? r.info : null; var more = r.info && o.extra && !wait ? o.extra(r.info, S.opts) : [];
      if (S.sheets) more = [{ id: 'sheet', label: 'Which sheet?', value: S.opts.sheet || '?', options: (wait ? [['?', 'Choose']] : []).concat(S.sheets.map(function (s) { return [s.name, s.name]; }), o.join ? [['*', 'All of them, added together']] : []), ask: wait, must: true, hint: 'More than one sheet in this workbook looks like the right kind.' }].concat(more);
      S.pending = more.some(function (x) { return x.must && x.ask; }); if (r.err && !(r.err instanceof OGProof.ProofError)) console.error(r.err);
      if (wait) say('This workbook has ' + S.sheets.length + ' sheets that fit: ' + quoted(S.sheets.map(function (s) { return s.name; })) + '. Say which to use, below.' + S.rest, 'no');
      else say(r.info ? (S.example ? 'Example file. ' : '') + o.told(r.info) + (S.sheet ? ' From the sheet \u201c' + S.sheet + '\u201d.' : '') + (S.note || '') : r.err instanceof OGProof.ProofError ? r.err.message : 'We could not read that file.', r.info ? 'ok' : 'no');
      if (g || S.sheets) { var open = o.panel.querySelector('details'), was = open && open.open; OGGrid.panel(o.panel, g && !wait ? g : { head: [], rows: [], map: {}, roles: [], doubts: [], skipped: [] }, function (map) { S.opts.map = map; show(); o.changed(); }, more, function (id, v) { var bad = null; if (id === 'sheet') { try { choose(v); } catch (e) { bad = e; } } else S.opts[id] = v; show(bad); o.changed(); }); if (was || r.err || wait) o.panel.querySelector('details').open = true; } else o.panel.hidden = true;
      if (r.info && !wait && o.loaded) o.loaded();
    }
    S.clear = function () { turn++; S.reading = S.failed = false; S.csv = S.info = null; S.opts = {}; S.pending = false; S.name = S.sha256 = S.note = ''; S.parts = S.raw = S.sheets = null; S.example = false; o.input.value = ''; o.input.mine = false; o.panel.hidden = true; say(o.hint); };
    S.set = function (f) { turn++; S.reading = S.failed = false; o.input.mine = false; S.opts = f.opts || {}; S.csv = f.csv; S.name = f.name; S.sha256 = f.sha256; S.parts = S.raw = S.sheets = null; S.note = f.note || ''; S.example = !!f.example; S.sheet = ''; show(); };
    S.ready = function () { return !!S.info; };
    /** Reads it again, after a setting that changes which columns matter. */
    S.reread = function () { if (!S.csv) return; if (S.raw && o.join) { try { var one = o.join(S.raw); S.csv = one.csv; S.opts.map = one.map; } catch (e) { if (!(e instanceof OGProof.ProofError)) throw e; return show(e); } } show(); };
    /** A sheet fits when it can be read, or when all that is missing is an answer from the person. */
    var fits = function (csv) { var r = attempt(csv, {}); return !!(r.info ? o.size(r.info) : r.err.ask); };
    function open(f, i, l) {
      return read(f, o.signs).then(function (r) {
        if (r.csv != null) return { csv: r.csv, sheet: '', sha256: r.sha256, name: f.name, file: f.name, rest: '' }; var ok = r.sheets.filter(function (s) { return fits(s.csv); }), best = null; if (ok.length > 1 && l.length > 1) throw new Error(f.name + ' has more than one sheet that fits: ' + quoted(ok.map(function (s) { return s.name; })) + '. Add that file on its own, or save the sheet you want as its own file.');
        if (!ok.length) r.sheets.forEach(function (s) { var a = attempt(s.csv, {}), n = a.info ? 1 : a.err.grid ? 1 + a.err.grid.rows.length : 0; if (!best || n > best.n) best = { n: n, s: s }; }); var one = ok[0] || best.s, not = r.sheets.filter(function (s) { return s !== one && ok.indexOf(s) < 0; }).map(function (s) { return s.name; }); if ((ok.length ? ok : [one]).some(function (s) { return s.stale; })) throw new Error(STALE(f.name));
        return { csv: one.csv, sheet: r.sheets.length + r.hidden.length > 1 ? one.name : '', sheets: ok.length > 1 ? ok : null, sha256: r.sha256, name: f.name + ', sheet \u201c' + one.name + '\u201d', file: f.name, rest: (not.length ? ' We didn\u2019t use the ' + (not.length > 1 ? 'sheets ' : 'sheet ') + quoted(not) + '.' : '') + (r.hidden.length ? ' We ignored the hidden ' + (r.hidden.length > 1 ? 'sheets ' : 'sheet ') + quoted(r.hidden) + '.' : '') + TUCKED(ok.length ? ok : [one]) }; }); }
    if (o.join) o.input.multiple = true;
    o.input.addEventListener('change', function () {
      var l = Array.prototype.slice.call(this.files), mine = ++turn; o.input.mine = l.length > 0; S.csv = S.info = null; S.parts = S.raw = S.sheets = null; S.opts = {}; S.pending = false; S.example = false; o.panel.hidden = true; o.changed(l[0]); S.failed = false; S.reading = l.length > 0; if (!l.length) return say(o.hint); say('Reading\u2026');
      Promise.all(l.map(open)).then(function (r) { if (mine !== turn) return; S.reading = false; if (r.length > 1) { r.forEach(function (x, i) { if (r.some(function (y, j) { return j < i && y.sha256 === x.sha256; })) throw new Error('You added ' + x.name + ' twice.'); }); var one = o.join(r); S.raw = r; S.csv = one.csv; S.opts.map = one.map; S.sheet = S.rest = ''; S.note = ' From ' + r.length + ' files.' + (one.twice ? ' We skipped ' + one.twice + (one.twice === 1 ? ' row that was' : ' rows that were') + ' in more than one file.' : '') + (one.said && one.said.length ? ' ' + one.said.join(' ') : '') + r.map(function (x) { return x.rest; }).join(''); } else { S.csv = r[0].csv; S.sheet = r[0].sheet; S.sheets = r[0].sheets || null; S.file = r[0].file; S.note = S.rest = r[0].rest; } S.parts = r.map(function (x) { return { name: x.name, sha256: x.sha256 }; }); S.sha256 = r[0].sha256; S.name = r[0].name; show(); })
        .catch(function (e) { if (mine !== turn) return; S.reading = false; S.failed = true; say(OGForm.plain(e, OGForm.UNREAD), 'no'); });
    });
    return S;
  } };
})(window);
