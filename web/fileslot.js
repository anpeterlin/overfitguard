/* One file box: reads a CSV or a workbook, says what it read, and lets the person correct it. Shared by the adviser pages.
 * slot({input, msg, panel, hint, use(csv, opts), size(info), told(info), grid(info), extra(info, opts), changed(), loaded()})
 * columns.plain(list), when it is there, says that the headings leave nothing to confirm.
 * join(files) makes one table from several; without it the box takes one file.
 * columns = the functions of feecheck.js: every column is then shown in a table (OGGrid.table), and the file counts only once the person has confirmed it.
 * about() = what else the tables need to know, passed on to columns.columns(). With columns.every the tables go by every entry of every file.
 *   -> {ready(), csv, name, sha256, parts:[{name, sha256}], opts, info, set(file), clear()}. use() may throw; an error with .grid still shows the panel, and its .more, questions like those of extra(). */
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
  var TUCKED = function (l) { var n = l.reduce(function (s, x) { return s + (x.tucked || 0); }, 0); return n ? ' We also read ' + (n === 1 ? '1 row that is' : n + ' rows that are') + ' hidden in Excel. Delete ' + (n === 1 ? 'it' : 'them') + ' from the file if ' + (n === 1 ? 'it doesn\u2019t' : 'they don\u2019t') + ' belong.' : ''; }, COLS = function (l) { return l.map(function (x) { return OGIngest.hiddenColsNote(x.hiddenCols || []).replace('and we used', 'and we read'); }).join(''); };
  /** Every sheet of a file that `fits`, for the page that takes a year of files. With none that fits, the first, so its problem can be shown. */
  function sheets(f, fits, signs) {
    return read(f, signs).then(function (r) {
      if (r.csv != null) return [{ name: f.name, csv: r.csv, sha256: r.sha256 }]; var ok = r.sheets.filter(function (s) { return fits(s.csv); }); ok = ok.length ? ok : r.sheets.slice(0, 1); ok.forEach(function (s) { if (s.stale) throw new Error(STALE(f.name)); });
      return ok.map(function (s) { return { name: f.name + (r.sheets.length > 1 || r.hidden.length ? ', sheet \u201c' + s.name + '\u201d' : ''), csv: s.csv, sha256: r.sha256, hidden: r.hidden, tucked: s.tucked }; }); });
  }
  /** The tables under a file box, one for each set of headings, and what the person confirmed. C = columns, choose, unsaid, mapOf, confirmed, recall from feecheck.js. */
  function tables(C, el, redo, about) {
    about = about || function () { return {}; }; var day = function () { var n = new Date(); return n.getFullYear() + '-' + ('0' + (n.getMonth() + 1)).slice(-2) + '-' + ('0' + n.getDate()).slice(-2); }, long = function (d) { return d ? new Date(d + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' }) : 'an earlier day'; }, lastOn = function (l) { return l.map(function (q) { return q.on || ''; }).sort().pop(); };
    var T = { list: [], kept: [], sample: false }, heads = function (l) { return l.map(function (q) { return q.h; }).join('\n'); }, answered = function (t) { return C.confirmed(t.l.filter(function (q) { return q.use !== null; }), t.auto); };
    /** files = [{name, read(map) -> the grid, or an error with one, given: settings from an earlier record}]. Reads each on our own first, then puts back the answers that still hold. */
    T.sort = function (files) {
      var was = T.list; T.list = []; files.forEach(function (f, i) {
        var g = null; try { g = f.read(f.given || null); } catch (e) { if (!e.grid) return; g = e.grid; } if (!g) return; var auto = C.columns(g), t = T.list.filter(function (x) { return heads(x.auto) === heads(auto); })[0];
        if (t) { t.files.push(i); t.names.push(f.name); auto.forEach(function (q, k) { if (q.need && !t.auto[k].need) { t.auto[k] = q; } }); } else T.list.push(t = { files: [i], names: [f.name], auto: auto, rest: g.rest, also: f.also || '' }); (t.grids = t.grids || []).push.apply(t.grids, g.pieces || [g]);
      });
      if (C.every) T.list.forEach(function (t) { t.auto = C.columns(t.grids[0], null, Object.assign({ grids: t.grids }, about())); });
      if (C.every) { var all = [].concat.apply([], T.kept.concat(was.filter(function (x) { return !x.ok && x.touched; }).map(function (x) { return answered(x).map(function (q) { q.t = 1; return q; }); }))); all.sets = T.kept; T.list.forEach(function (t) { var r = T.sample ? { l: likely(t.auto) } : C.recall(t.auto, all); t.l = r.l; t.ok = T.sample; t.maybe = r.same; t.by = null; }); return; }
      T.list.forEach(function (t) { var hit = null; T.kept.forEach(function (k) { var r = C.recall(t.auto, k); if (r.same) { hit = r; t.by = k; } }); t.plain = !hit && !!C.plain && C.plain(t.auto); t.ok = T.sample || !!hit || t.plain; t.l = hit ? hit.l : T.sample ? t.auto : C.recall(t.auto, [].concat.apply([], T.kept.concat(was.filter(function (x) { return !x.ok; }).map(answered)))).l; });
    };
    /** Our own example comes with its answers. */
    function likely(l) { for (var i = 0; i < 20; i++) { var q = (l.quiz || []).filter(function (x) { return !x.v; })[0]; if (!q) break; l = C.reply(l, q.id, q.likely); } return l; }
    T.map = function (i) { var t = T.list.filter(function (x) { return x.files.indexOf(i) >= 0; })[0]; return t ? C.mapOf(t.l) : null; };
    /** Fills in each table from what the reading really uses: the entries of every file, and the accounts of the whole box. Says then whether an earlier answer covers it. */
    T.fill = function (look, list) {
      if (!C.every) return; T.list.forEach(function (t) { var gs = []; t.files.forEach(function (i) { var g = look(i, C.mapOf(t.l)); if (g) gs.push.apply(gs, g.pieces || [g]); }); t.skipped = [].concat.apply([], gs.map(function (g) { return g.skipped || []; })); if (gs.length) t.l = C.columns(gs[0], t.l, Object.assign({ grids: gs, list: list }, about())); var old = t.maybe && t.l.map(function (q) { return q.old; }).filter(Boolean); if (t.maybe !== undefined && C.settled(t.l) && t.maybe) { t.ok = true; t.by = old; } delete t.maybe; }); };
    /** The first table that isn't confirmed yet. */
    T.open = function () { return T.list.filter(function (t) { return !t.ok; })[0] || null; };
    /** What to put the focus on for it. */
    T.at = function () { var t = T.open(); return t && t.el ? asked1(t.el) || t.el.querySelector('.right .btn') : null; };
    /** The first question of a table: which use, or how often when the use is known. */
    function asked1(el) { var z = el.querySelector('.quiz.ask select'); if (z) return z; var r = el.querySelector('tr.ask'), s = r && r.querySelector('select'); return s && s.value !== '?' && r.querySelector('select[data-e]') || s; }
    /** look(t) -> the grid of its first file as read with the choices so far, or null. */
    T.draw = function (id, look) {
      T.list.forEach(function (t, n) {
        var d = t.el = document.createElement('div'); d.className = 'map'; d.id = id + '-t' + n; el.appendChild(d); var g = C.every ? null : look(t.files[0], C.mapOf(t.l)), l = C.every ? t.l : t.l = g ? C.columns(g, t.l) : t.l, again = function (at, msg) { redo(); var x = at && document.getElementById(at); if (x) x.focus({ preventScroll: true }); void msg; };
        OGGrid.table(d, { id: d.id, name: t.names[0], also: t.names.length > 1 ? ' and ' + (t.names.length - 1) + (t.names.length === 2 ? ' more file' : ' more files') + ' with the same columns' : t.also, l: l, quiz: l.quiz, ok: t.ok, sample: T.sample, plain: t.plain, skipped: g ? g.skipped : t.skipped || [], how: t.ok && t.by ? 'Read the way you confirmed on ' + long(lastOn(t.by)) + ': ' : '', said: t.l.gone ? 'Last time there was also ' + t.l.gone.map(function (x) { return '\u201c' + x + '\u201d'; }).join(', ') + '. It isn\u2019t in this file.' : '', rest: t.rest, msg: t.msg }, {
          use: function (j, k, at) { t.l = C.choose(t.l, j, k === '?' ? null : k); t.ok = t.plain = false; t.by = null; t.touched = true; t.msg = ''; T.touched = true; again(at); }, reply: function (q, v, at) { t.l = C.reply(t.l, q, v); t.ok = t.plain = false; t.by = null; t.touched = true; t.msg = ''; T.touched = true; again(at); }, often: function (j, n, at) { t.l = C.choose(t.l, j, null, n); t.ok = t.plain = false; t.by = null; t.touched = true; t.msg = ''; T.touched = true; again(at); },
          right: function () { t.msg = C.unsaid(t.l) || t.bad || ''; if (t.msg) { redo(); var x = asked1(t.el) || t.el.querySelector('.right .btn'); if (x) x.focus(); return; } keep1(t); redo(); var y = T.at() || t.el.querySelector('summary'); if (y) y.focus({ preventScroll: true }); } });
      });
    };
    function keep1(t) { t.ok = true; t.by = null; var k = C.confirmed(t.l, t.auto); t.l.forEach(function (q) { delete q.fresh; }); delete t.l.gone; t.on = day(); k.forEach(function (q) { q.on = t.on; }); var h = k.map(function (q) { return q.h; }).join('\n'); T.kept = T.kept.filter(function (o) { return C.every || o.map(function (q) { return q.h; }).join('\n') !== h; }).concat([k]).slice(-12); T.touched = true; }
    /** An answer given beside the result: what the columns with these names are for. A table whose other answers came from an earlier record has to be looked over again. -> whether there is such a column */
    T.answer = function (names, use) {
      var hit = false; T.list.forEach(function (t) { var mine = t.l.filter(function (q) { return q.use && C.isPart(q.use) && names.some(function (n) { return q.name === n || q.name.indexOf(n + ' (column ') === 0; }); }); if (!mine.length) return; hit = true; var old = !!t.by || !t.ok; mine.forEach(function (q) { t.l = C.choose(t.l, q.j, use); }); t.touched = true; if (old) { t.ok = false; t.by = null; } else keep1(t); }); if (hit) redo(); return hit; };
    /** For the record: [{name, cols}]. */
    T.said = function () { return T.sample ? [] : T.list.map(function (t) { var r = { plain: !!t.plain, name: t.names.join(', '), cols: C.confirmed(t.l, t.auto) }; if (C.every) { r.on = t.by ? lastOn(t.by) : t.on; if (t.by) r.before = 1; r.cols.forEach(function (q, i) { q.on = t.by && t.by[i] && t.by[i].on || r.on; if (t.by && t.by[i] && t.by[i].rec) q.rec = t.by[i].rec; }); } else if (!t.plain) r.cols.forEach(function (q) { q.on = (t.by ? lastOn(t.by) : t.on) || ''; if (t.by) q.b = 1; }); return r; }); };
    return T;
  }

  root.OGFile = { tables: tables, sheets: sheets, read: read, tucked: TUCKED, slot: function (o) {
    var S = { opts: {}, info: null, csv: null, name: '', sha256: '' }, turn = 0, gone = OGForm.remover(o.input, function () { S.clear(); o.changed(); }), say = function (t, c) { o.msg.textContent = t; o.msg.className = 'hint ' + (c || ''); gone(!!(S.csv || S.failed || S.reading)); }, attempt = function (csv, opts) { try { return { info: o.use(csv, opts) }; } catch (e) { return { err: e }; } };
    /** A workbook with several sheets that fit: nothing is read until the person says which. */
    var T = o.columns ? tables(o.columns, o.panel, function () { show(); o.changed(); }, o.about) : null;
    function choose(v) { var l = S.sheets, all = /^=\d+$/.test(v) && OGIngest.joins(l)[+v.slice(1)], one = all || l.filter(function (s) { return s.name === v; })[0]; S.opts = { sheet: v }; S.raw = null; S.note = S.rest; S.sheet = S.tab = ''; if (one) { S.csv = one.csv; if (all) { S.name = S.file + ', sheets ' + quoted(all.names); S.note = ' We joined the sheets ' + quoted(all.names) + ' into one record.' + (OGIngest.joinNote(all) ? ' ' + OGIngest.joinNote(all) : '') + S.rest; } else { S.sheet = S.tab = one.name; S.name = S.file + ', sheet \u201c' + one.name + '\u201d'; } } else { S.raw = l.map(function (s) { return { name: 'sheet \u201c' + s.name + '\u201d', csv: s.csv }; }); var j = T ? {} : o.join(S.raw); S.csv = T ? l[0].csv : j.csv; S.opts.map = j.map; S.name = S.file + ', sheets ' + quoted(l.map(function (s) { return s.name; })); S.note = ' From the sheets ' + quoted(l.map(function (s) { return s.name; })) + '.' + (j.said && j.said.length ? ' ' + j.said.join(' ') : '') + S.rest; } S.parts = [{ name: S.name, sha256: S.sha256 }]; S.fresh = true; }
    /** Reads the file, or all of them together, with what each table says. */
    function apply() {
      var raw = S.raw || [{ name: S.name, csv: S.csv }], read = function (f) { return function (map) { return o.grid(o.use(f.csv, Object.assign({}, S.opts, { map: map }))); }; }, r; S.many = '';
      if (S.fresh) { T.sample = S.example; T.sort(raw.map(function (f) { return { name: f.name, read: read(f), given: S.given }; })); S.fresh = false; } S.look = function (i, map) { try { return read(raw[i])(map); } catch (e) { return e.grid && e.grid.roles ? e.grid : null; } };
      if (raw.length > 1) { try { var j = o.join(raw.map(function (f, i) { return Object.assign({}, f, { map: T.map(i) }); })); S.csv = j.csv; S.opts.map = j.map; S.many = (j.twice ? ' We skipped ' + j.twice + (j.twice === 1 ? ' row that was' : ' rows that were') + ' in more than one file.' : '') + (j.said && j.said.length ? ' ' + j.said.join(' ') : ''); } catch (e) { return { err: e }; } } else S.opts.map = T.map(0) || S.given || undefined;
      r = attempt(S.csv, S.opts); return r; }
    function showAll(err) {
      var wait = S.sheets && !S.opts.sheet, r = err ? { err: err } : wait ? {} : apply(), open = !wait && (err || T.fill(S.look, r.info && r.info.a ? r.info.a.list : null), T.open()), more = r.info && o.extra ? o.extra(r.info, S.opts) : r.err && r.err.more || [], known = r.err instanceof OGProof.ProofError, lack = open ? o.columns.unsaid(open.l) : ''; S.info = r.info || null; o.panel.innerHTML = ''; if (r.err && !known) console.error(r.err);
      if (S.sheets) more = [asked(wait)].concat(more); S.pending = more.some(function (x) { return x.must && x.ask; }); T.list.forEach(function (t) { t.bad = r.err && !lack ? known ? r.err.message : 'We could not read that file.' : ''; });
      if (wait) say(fits2(), 'no'); else if (open && (r.info || lack)) say((r.info ? o.told(r.info) + ' ' : '') + 'Look over the columns below, then press \u201cThis is right\u201d.' + (S.note || '') + S.many, 'no'); else say(r.info ? (S.example ? 'Example file. ' : '') + o.told(r.info) + (S.sheet ? ' From the sheet \u201c' + S.sheet + '\u201d.' : '') + (S.note || '') + S.many : known ? r.err.message : 'We could not read that file.', r.info ? 'ok' : 'no');
      if (more.length) { var q = document.createElement('div'); q.id = o.panel.id + '-q'; o.panel.appendChild(q); OGGrid.panel(q, { title: 'About this file', head: [], rows: [], map: {}, roles: [], doubts: [], skipped: [] }, function () {}, more, answer); q.querySelector('details').open = true; }
      if (!wait && T.list.length) T.draw(o.panel.id, S.look); o.panel.hidden = !o.panel.children.length; if (r.info && o.loaded) o.loaded(); }
    var answer = function (id, v) { var bad = null; if (id === 'sheet') { try { choose(v); } catch (e) { bad = e; } } else S.opts[id] = v; show(bad); o.changed(); }, asked = function (wait) { return { id: 'sheet', label: 'Which sheet?', value: S.opts.sheet || '?', options: (wait ? [['?', 'Choose']] : []).concat(OGIngest.joins(S.sheets).map(function (j, i, l) { return ['=' + i, j.name + (l.length > 1 || j.out.length ? ', \u201c' + j.names[0] + '\u201d to \u201c' + j.names[j.names.length - 1] + '\u201d' + (l.length > 1 && j.heads.length ? ', headed ' + quoted(j.heads.map(function (h) { return h.head; })) : '') : '')]; }), S.sheets.map(function (s) { return [s.name, s.name]; }), o.join ? [['*', 'All of them, added together']] : []), ask: wait, must: true, hint: 'More than one sheet in this workbook looks like the right kind.' }; }, fits2 = function () { return 'This workbook has ' + S.sheets.length + ' sheets that fit: ' + quoted(S.sheets.map(function (s) { return s.name; })) + '. Say which to use, below.' + S.rest; };
    function show(err) {
      if (T) return showAll(err);
      var wait = S.sheets && !S.opts.sheet, r = err ? { err: err } : attempt(S.csv, S.opts), g = r.info ? o.grid(r.info) : r.err.grid; S.info = r.info && !wait ? r.info : null; var more = r.info && o.extra && !wait ? o.extra(r.info, S.opts) : [];
      if (S.sheets) more = [asked(wait)].concat(more);
      S.pending = more.some(function (x) { return x.must && x.ask; }); if (r.err && !(r.err instanceof OGProof.ProofError)) console.error(r.err);
      if (wait) say(fits2(), 'no');
      else say(r.info ? (S.example ? 'Example file. ' : '') + o.told(r.info) + (S.sheet ? ' From the sheet \u201c' + S.sheet + '\u201d.' : '') + (S.note || '') : r.err instanceof OGProof.ProofError ? r.err.message : 'We could not read that file.', r.info ? 'ok' : 'no');
      if (g || S.sheets) { var open = o.panel.querySelector('details'), was = open && open.open; OGGrid.panel(o.panel, g && !wait ? g : { head: [], rows: [], map: {}, roles: [], doubts: [], skipped: [] }, function (map) { S.opts.map = map; show(); o.changed(); }, more, answer); if (was || r.err || wait) o.panel.querySelector('details').open = true; } else o.panel.hidden = true;
      if (r.info && !wait && o.loaded) o.loaded();
    }
    S.draw = function () { if (S.csv) show(); };
    if (T) { S.confirmed = function () { return !!S.info && !T.open(); }; S.at = function () { return T.at(); }; S.answer = function (names, use) { return T.answer(names, use); }; S.keep = function (l) { T.kept = l || []; }; S.said = function () { return T.said(); }; }
    S.clear = function () { turn++; S.given = null; if (T) { T.list = []; T.sample = false; } S.reading = S.failed = false; S.csv = S.info = null; S.opts = {}; S.tab = ''; S.pending = false; S.name = S.sha256 = S.note = ''; S.parts = S.raw = S.sheets = null; S.example = false; o.input.value = ''; o.input.mine = false; o.panel.hidden = true; say(o.hint); };
    S.set = function (f) { turn++; S.reading = S.failed = false; o.input.mine = false; S.opts = Object.assign({}, f.opts); S.fresh = true; if (T) { S.given = S.opts.map || null; delete S.opts.map; } S.csv = f.csv; S.name = f.name; S.sha256 = f.sha256; S.parts = S.raw = S.sheets = null; S.note = f.note || ''; S.example = !!f.example; S.sheet = S.tab = ''; show(); };
    S.ready = function () { return !!S.info; };
    /** Reads it again, after a setting that changes which columns matter. */
    S.reread = function () { if (!S.csv) return; S.fresh = true; if (S.raw && o.join && !T) { try { var one = o.join(S.raw); S.csv = one.csv; S.opts.map = one.map; } catch (e) { if (!(e instanceof OGProof.ProofError)) throw e; return show(e); } } show(); };
    /** A sheet fits when it can be read, or when all that is missing is an answer from the person. */
    var fits = function (csv) { var r = attempt(csv, {}); return !!(r.info ? o.size(r.info) : r.err.ask); };
    function open(f, i, l) {
      return read(f, o.signs).then(function (r) {
        if (r.csv != null) return { csv: r.csv, sheet: '', sha256: r.sha256, name: f.name, file: f.name, rest: '' }; var ok = r.sheets.filter(function (s) { return fits(s.csv); }), best = null; if (ok.length > 1 && l.length > 1) throw new Error(f.name + ' has more than one sheet that fits: ' + quoted(ok.map(function (s) { return s.name; })) + '. Add that file on its own, or save the sheet you want as its own file.');
        if (!ok.length) r.sheets.forEach(function (s) { var a = attempt(s.csv, {}), n = a.info ? 1 : a.err.grid ? 1 + a.err.grid.rows.length : 0; if (!best || n > best.n) best = { n: n, s: s }; }); var one = ok[0] || best.s, not = r.sheets.filter(function (s) { return s !== one && ok.indexOf(s) < 0; }).map(function (s) { return s.name; }); if ((ok.length ? ok : [one]).some(function (s) { return s.stale; })) throw new Error(STALE(f.name));
        return { csv: one.csv, tab: one.name, sheet: r.sheets.length + r.hidden.length > 1 ? one.name : '', sheets: ok.length > 1 ? ok : null, sha256: r.sha256, name: f.name + ', sheet \u201c' + one.name + '\u201d', file: f.name, rest: (not.length ? ' We didn\u2019t use the ' + (not.length > 1 ? 'sheets ' : 'sheet ') + quoted(not) + '.' : '') + (r.hidden.length ? ' We ignored the hidden ' + (r.hidden.length > 1 ? 'sheets ' : 'sheet ') + quoted(r.hidden) + '.' : '') + TUCKED(ok.length ? ok : [one]) + COLS(ok.length ? ok.slice(0, 1) : [one]) }; }); }
    if (o.join) o.input.multiple = true;
    o.input.addEventListener('change', function () {
      var l = Array.prototype.slice.call(this.files), mine = ++turn; o.input.mine = l.length > 0; S.csv = S.info = null; S.parts = S.raw = S.sheets = null; S.opts = {}; S.given = null; S.fresh = true; S.pending = false; S.example = false; o.panel.hidden = true; o.changed(l[0]); S.failed = false; S.reading = l.length > 0; if (!l.length) return say(o.hint); say('Reading\u2026');
      Promise.all(l.map(open)).then(function (r) { if (mine !== turn) return; S.reading = false; if (r.length > 1) { r.forEach(function (x, i) { if (r.some(function (y, j) { return j < i && y.sha256 === x.sha256; })) throw new Error('You added ' + x.name + ' twice.'); }); var one = T ? {} : o.join(r); S.raw = r; S.csv = T ? r[0].csv : one.csv; S.opts.map = one.map; S.sheet = S.tab = S.rest = ''; S.note = ' From ' + r.length + ' files.' + (one.twice ? ' We skipped ' + one.twice + (one.twice === 1 ? ' row that was' : ' rows that were') + ' in more than one file.' : '') + (one.said && one.said.length ? ' ' + one.said.join(' ') : '') + r.map(function (x) { return x.rest; }).join(''); } else { S.csv = r[0].csv; S.sheet = r[0].sheet; S.tab = r[0].tab || ''; S.sheets = r[0].sheets || null; S.file = r[0].file; S.note = S.rest = r[0].rest; } S.parts = r.map(function (x) { return { name: x.name, sha256: x.sha256 }; }); S.sha256 = r[0].sha256; S.name = r[0].name; show(); })
        .catch(function (e) { if (mine !== turn) return; S.reading = false; S.failed = true; say(OGForm.plain(e, OGForm.UNREAD), 'no'); });
    });
    return S;
  } };
})(window);
