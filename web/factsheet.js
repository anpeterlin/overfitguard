/* Strategy fact sheet: from a firm's returns, or its client accounts, to a finished two-page sheet and the record behind it.
 *
 * build() works out every figure and what to check; layout() draws the pages (see sheetdraw.js); reportHtml() is the record.
 * The sheet can't show a return before fees without the return after fees, leave out a required period, or run to an old date.
 * Pure: `today` is passed in. Runs in the browser; nothing is sent. Tests: web/_parity/check_factsheet.mjs
 */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(require('./ingest.js'), require('./proof.js'), require('./trackrecord.js'), require('./composite.js'), require('./sheetdraw.js'), require('./grid.js')); else root.OGSheet = factory(root.OGIngest, root.OGProof, root.OGTrack, root.OGComposite, root.OGDraw, root.OGGrid); })(typeof self !== 'undefined' ? self : this, function (I, P, T, C, D, G) {
  'use strict';
  var DAY = 86400000, fail = function (m) { throw new P.ProofError(m); }, iso = function (d) { return new Date(d).toISOString().slice(0, 10); }, pct = function (x, d) { return P.pct(x, d == null ? 2 : d); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var MON = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  var mi = function (d) { var x = new Date(d); return x.getUTCFullYear() * 12 + x.getUTCMonth(); }, monthEnd = function (m) { return Date.UTC(Math.floor(m / 12), m % 12 + 1, 0); };
  var long = function (d) { var x = new Date(d); return MON[x.getUTCMonth()] + ' ' + x.getUTCDate() + ', ' + x.getUTCFullYear(); }, short = function (d) { var x = new Date(d); return MON[x.getUTCMonth()].slice(0, 3) + ' ' + x.getUTCFullYear(); };
  var usd = function (x) { return '$' + Math.round(x).toLocaleString('en-US'); }, big = function (x) { return x >= 1e9 ? '$' + (x / 1e9).toFixed(2) + ' billion' : x >= 1e6 ? '$' + (x / 1e6).toFixed(1) + ' million' : usd(x); };
  var small = function (x) { return x >= 1e10 ? '$' + (+(x / 1e9).toPrecision(3)).toLocaleString('en-US') + 'B' : x >= 1e7 ? '$' + (+(x / 1e6).toPrecision(3)).toLocaleString('en-US') + 'M' : usd(x); };
  var compound = function (r) { return r.reduce(function (v, x) { return v * (1 + x); }, 1) - 1; };

  // ---- reading ----
  /** Daily returns become whole months. Monthly and quarterly returns pass through.
   *  .bad = months whose last trading days have no row, so no figure may be dated to them. A last month like that is left out: .cut */
  function monthly(R) {
    if (R.ppy !== 252) return R;
    var o = { D: [], start: R.start, ppy: 12, daily: true, bad: {}, cut: null, share: [], grain: R.grain * 4.6, converted: R.converted, percent: R.percent, guessed: R.guessed }, last = R.D[R.D.length - 1], ks = ['gross', 'net', 'bench'].filter(function (k) { return R[k]; }), at = {}; ks.forEach(function (k) { o[k] = []; }); ['gross', 'net', 'bench'].forEach(function (k) { if (!R[k]) o[k] = null; });
    R.D.forEach(function (d, i) { var m = mi(d); if (at.m !== m) { if (at.m != null) { var gone = R.cal.missed(R.D[i - 1], monthEnd(at.m)); if (gone.length) o.bad[monthEnd(at.m)] = gone; close(at); } at = { m: m, v: ks.map(function () { return 1; }) }; } ks.forEach(function (k, j) { at.v[j] *= 1 + R[k][i]; }); });
    function close(a) { var e = monthEnd(a.m), from = Math.max(R.start, monthEnd(a.m - 1)); o.share.push((e - from) / DAY / new Date(e).getUTCDate() / 12); o.D.push(e); ks.forEach(function (k, j) { o[k].push(a.v[j] - 1); }); }
    var left = R.cal.missed(last, monthEnd(at.m)); if (!left.length) close(at); else o.cut = { end: monthEnd(at.m), days: left };                       // a month in progress is not a month
    if (!o.D.length) fail('The file needs at least one whole month.'); return o;
  }
  /** Gross or net returns, one row to a date: a returns file, whatever else is in it. Composite spreadsheets list the number of accounts and the assets too. */
  function hasReturns(text) { try { var g = T.pick(text, T.COLS, 'returns'); if (!(g.map.gross >= 0 && g.map.net >= 0) && C.moves(text)) return false; return (g.map.gross >= 0 || g.map.net >= 0 || g.totals.some(function (t) { return /gross|\bnet\b/i.test(t.head); })) && C.once(G.dates(g, 'when')); } catch (e) { return false; } }
  /** Two columns that could be the value, the flow or the fee: the person says which. */
  function openMoney(g, o) { g.open = g.doubts.filter(function (d) { return d.close && /^(value|flow|into|out|fee)$/.test(d.key) && !(o.map && o.map[d.key] != null); }).map(function (d) { return { key: d.key, label: d.label, from: [d.picked].concat(d.other) }; }); }
  /** o = {map, units, flow}: the person's own choices for this file */
  function source(text, o) {
    text = T.dated(text); o = o || {}; var m = o.map || {}; if (m.account >= 0 || m.gross === undefined && C.looksLike(text) && !hasReturns(text)) { var c = C.build(text, o.map); openMoney(c.grid, o); return { R: c.R, comp: c, grid: c.grid }; }
    var R = T.read(text, o); return { R: monthly(R), comp: null, grid: R.grid, raw: R }; }
  /** A benchmark in its own file, put on the strategy's months. */
  var BENCH = [{ key: 'when', label: 'Date', kind: 'date', need: true, first: 9, found: T.NAMED, re: /date|month|quarter|period|day|as.?of/, not: /to date|return|value/ }, { key: 'bench', label: 'Benchmark', kind: 'ret', need: true, re: /return|clos|value|level|price|index|bench|s&p|spx|russell|msci|bloomberg|total|%/, not: /date|volume/, prefer: [/total return/, /return/, /adj/, /clos|level|value|price/], avoid: [/open|high|low\b|ytd|annual/], help: 'It holds returns or index values.' }];
  function benchColumns(text, o) {
    var g = T.pick(text, BENCH.map(function (q) { return q.key === 'bench' ? Object.assign({}, q, { need: false, show: true }) : q; }), 'benchmark', o); if (g.map.bench < 0) { var cs = g.head.map(function (_, i) { return i; }).filter(function (i) { return i !== g.map.when && g.head[i] && !g.totals.some(function (t) { return t.j === i; }) && g.rows.filter(function (r) { return isFinite(I.cleanNum(r.c[i])); }).length > g.rows.length * 0.8; }); if (!cs.length && g.totals.length) G.fail('\u201c' + g.totals[0].head + '\u201d in the benchmark file is ' + g.totals[0].is + '. Add a column with each period\u2019s own return, or with index values.', g); if (cs.length !== 1) G.fail('Tell us which column of the benchmark file holds its returns or index values.', g); g.map.bench = cs[0]; } return g;
  }
  function benchmark(text, R, o) {
    o = o || {}; var g = benchColumns(text, o), B = T.read(text, { grid: g, units: o.units, what: 'benchmark' }), read = B, first = R.start + DAY, part = null, prices = B.converted && !/total/i.test(g.head[g.map.bench]);
    // Both must cover the same days. A strategy that began on March 23 is compared with the index from its close on March 20, not from March 1.
    if (mi(R.start) === mi(first) && B.ppy !== 252) fail('Your returns begin on ' + iso(first) + ', part-way through a month. The benchmark has one figure for the whole month, so the two would not cover the same days. Add a daily benchmark file, or start your returns on the first of a month.');
    if (B.ppy === 252) {
      if (B.start > R.start && B.cal.due(R.start, B.start).length) { if (mi(B.start) === mi(B.start + DAY)) part = mi(B.start + DAY); }
      else { var i0 = 0; while (B.D[i0] <= R.start) i0++; if (i0 >= B.D.length) fail('The benchmark file ends before your returns begin.'); B = Object.assign({}, B, { D: B.D.slice(i0), gross: B.gross.slice(i0), start: R.start }); }
      B = monthly(B);
    }
    if (B.ppy < R.ppy) fail('The benchmark file is quarterly but your returns are monthly. Use a monthly benchmark.');
    var step = 12 / R.ppy, by = {}; B.D.forEach(function (d, i) { if (mi(d) !== part) by[mi(d)] = B.gross[i]; }); var miss = [];
    var out = R.D.map(function (d) { var v = 1; for (var k = step / (12 / B.ppy) - 1; k >= 0; k--) { var x = by[mi(d) - k * 12 / B.ppy]; if (x == null) { miss.push(iso(d).slice(0, 7)); return 0; } v *= 1 + x; } return v - 1; });
    if (miss.length && part != null && miss.indexOf(iso(monthEnd(part)).slice(0, 7)) >= 0) fail('The benchmark file begins on ' + iso(read.start + DAY) + ', after your returns, which begin on ' + iso(first) + '. Add the earlier days' + (read.converted ? ', starting with the last close before ' + iso(first) : '') + '.');
    if (miss.length && B.cut && miss.indexOf(iso(B.cut.end).slice(0, 7)) >= 0 && B.cut.days.length < 16) fail('The benchmark file has ' + P.noRow(read.cal, B.cut.days) + '. Add the missing days.');
    if (miss.length) fail('The benchmark file has nothing for ' + miss[0] + (miss.length > 1 ? ' and ' + (miss.length - 1) + ' other ' + (step === 1 ? 'month' : 'quarter') + (miss.length > 2 ? 's' : '') : '') + '. It must cover every ' + (step === 1 ? 'month' : 'quarter') + ' of your returns.');
    return { r: out, prices: prices, read: read, grid: g, bad: B.bad || {} };
  }
  var lastYearEnd = function (today) { return Date.UTC(+today.slice(0, 4) - 1, 11, 31); };
  var noDays = function (src, end, days) { return 'Your file has ' + P.noRow(src.raw.cal, days) + ', so it can\u2019t show figures to ' + long(end) + '. Add the missing days. If your market was closed, enter 0% or repeat the last value.'; };
  /** Dates the sheet may run to, newest first. January allows the last quarter, while year-end figures are worked out. */
  var part = function (src) { return src.comp ? src.comp.part : src.raw.part; };
  function endings(text, today, o) {
    var src = source(text, o), R = src.R, t = Date.parse(today), ye = lastYearEnd(today), floor = today.slice(5, 7) === '01' ? Date.UTC(+today.slice(0, 4) - 1, 8, 30) : ye, can = R.D.filter(function (d) { return d <= t && d >= floor; }).reverse(), D0 = can.filter(function (d) { return !(R.bad && R.bad[d]); }), cut = R.cut && R.cut.end <= t && R.cut.end >= floor && R.cut.days.length < 16 ? R.cut : null, bad = can.filter(function (d) { return R.bad && R.bad[d]; });
    if (!D0.length && (cut || bad.length)) fail(noDays(src, cut ? cut.end : bad[0], cut ? cut.days : R.bad[bad[0]]));
    if (!D0.length) fail('Your returns end on ' + iso(R.D[R.D.length - 1]) + '. An ad must show figures to at least ' + long(ye) + ', so add the missing ' + (R.ppy === 4 ? 'quarters' : 'months') + '.' + (part(src) ? ' ' + T.partNote(part(src), R.ppy === 4 ? 'quarter' : 'month') : ''));
    return { dates: D0.map(iso), pick: iso(D0.filter(function (d) { return mi(d) % 3 === 2; })[0] || D0[0]), rows: R.D.length, unit: R.ppy === 4 ? 'quarter' : 'month', accounts: src.comp ? src.comp.accounts : 0, from: iso(R.start + DAY), src: src, dropped: (part(src) ? T.partNote(part(src), R.ppy === 4 ? 'quarter' : 'month') + ' ' : '') + ((cut ? [cut] : []).concat(bad.map(function (d) { return { end: d, days: R.bad[d] }; })).map(function (q) { return noDays(src, q.end, q.days); })[0] || '') };
  }

  /** The question for an accounts file whose flows are all 0 while a value jumps. */
  function still(comp, o) { return comp && comp.still && o.flow !== 'yes' ? [{ id: 'flow', label: 'Every Flow is 0. Did no client add or take out money?', value: o.flow || '?', options: [['?', 'Choose'], ['yes', 'No money went in or out'], ['no', 'Some did']], ask: true, must: true, hint: o.flow === 'no' ? 'Add those amounts to the Flow column and add the file again. Without them, deposits look like gains.' : 'Account ' + comp.still.id + ' changed by ' + pct(comp.still.g, 0) + ' in ' + comp.still.m + '.' }] : []; }

  // ---- the tables of columns: an accounts file and a returns file go in the same box ----
  var plainRole = function (r) { return { key: r.key, label: r.label, kind: r.kind, need: r.key === 'when', avoid: r.avoid }; }, mainTable = T.colTable(T.COLS.concat(C.ROLES.filter(function (r) { return r.key !== 'when'; })).map(plainRole), function (has) {
    if (has.gross || has.net) return has.account ? 'A file holds either accounts or returns. Choose \u201cNot used\u201d for the account column, or for the returns.' : '';
    if (!has.account && !has.value) return 'Choose which column holds the returns first, or which ones are \u201cAccount\u201d and \u201cValue at the end\u201d.'; if (!has.account) return 'Choose which column is \u201cAccount\u201d first.'; if (!has.value) return 'Choose which column is \u201cValue at the end\u201d first.';
    return ['flow', 'into', 'out', 'tin', 'tout'].some(function (k) { return has[k]; }) ? '' : 'Choose which column holds the money clients put in or took out first. If the file has none, add one and add the file again.'; }), benchTable = T.colTable(BENCH.map(plainRole), function (has) { return has.bench ? '' : 'Choose which column holds the benchmark first.'; });

  // ---- figures ----
  /** A calendar quarter only when it ends in March, June, September or December. */
  var label = function (s, p) { return p[0] === 'q' && mi(s.end) % 3 !== 2 ? 'Last 3 months' : p[1]; }, offQuarter = function (R) { return R.ppy === 4 && mi(R.D[0]) % 3 !== 2; };
  var PERIODS = [['q', 'Latest quarter'], ['ytd', 'This year'], ['1', '1 year', 1], ['3', '3 years', 3], ['5', '5 years', 5], ['10', '10 years', 10], ['life', 'Whole record', 0]];
  function periods(R, end) {
    var hi = R.D.indexOf(end) + 1, em = mi(end), y0 = Date.UTC(new Date(end).getUTCFullYear() - 1, 11, 31), out = {}; if (!hi) fail('Your returns have nothing for ' + iso(end) + '.');
    var firstWhole = mi(R.start) === mi(R.start + DAY) ? 0 : 1, life = firstWhole ? hi / R.ppy : (end - R.start) / DAY / 365.25;
    PERIODS.forEach(function (p) {
      var from = p[0] === 'q' ? monthEnd(em - 3) : p[0] === 'ytd' ? y0 : p[2] ? monthEnd(em - 12 * p[2]) : R.start; if (p[0] !== 'life' && R.start > from) return;
      if ((p[0] === 'q' || p[0] === 'ytd') && offQuarter(R)) return; var lo = 0; while (R.D[lo] <= from) lo++; var yrs = p[2] || (p[0] === 'life' ? life : 0), o = { from: from, years: yrs };
      ['gross', 'net', 'bench'].forEach(function (k) { if (R[k]) { var t = compound(R[k].slice(lo, hi)); o[k] = yrs > 1 + 1e-9 ? Math.pow(1 + t, 1 / yrs) - 1 : t; } }); out[p[0]] = o;
    });
    if (out.life.years <= 1 + 1e-9 && out['1']) delete out.life; return out;
  }
  function years(R, end, comp, held) {
    if (offQuarter(R)) return [];                                            // four quarters ending in October are not a calendar year
    var by = {}; R.D.forEach(function (d, i) { if (d <= end) (by[new Date(d).getUTCFullYear()] = by[new Date(d).getUTCFullYear()] || []).push(i); });
    return Object.keys(by).filter(function (y) { return by[y].length === R.ppy && !(R.daily && R.start > Date.UTC(+y, 0, 0)); }).map(function (y) { var ix = by[y], o = { year: y }; ['gross', 'net', 'bench'].forEach(function (k) { if (R[k]) o[k] = compound(ix.map(function (i) { return R[k][i]; })); }); if (comp) { var r = held[mi(R.D[ix[ix.length - 1]])]; o.n = r.n; o.assets = r.end; } return o; }).reverse();
  }
  /** Every account in the strategy that held money at each month's end, whether or not it was in that month's return. */
  function heldIn(F) { var o = {}; F.accounts.forEach(function (a) { a.ms.forEach(function (m) { var v = a.rows[m].v; if (v > 0) { var x = o[m] = o[m] || { n: 0, end: 0 }; x.n++; x.end += v; } }); }); return o; }
  /** Some custodians list the fee among the withdrawals. With a Fee column too, it would be added back twice. */
  function feeInFlow(F) { var fees = 0, same = 0; F.accounts.forEach(function (a) { a.ms.forEach(function (m) { var r = a.rows[m]; if (r.fee > 0) { fees++; if (Math.abs(r.f + r.fee) < 0.011) same++; } }); }); return fees > 2 && same > fees * 0.5 ? [same, fees] : null; }
  function risk(r, ppy, ys, k) {
    var v = 1, top = 1, dd = 0, n = r.length, mean = r.reduce(function (a, x) { return a + x; }, 0) / n; r.forEach(function (x) { v *= 1 + x; top = Math.max(top, v); dd = Math.min(dd, v / top - 1); });
    var c = ys.map(function (y) { return y[k]; }); return { vol: n >= 3 * ppy ? Math.sqrt(r.reduce(function (a, x) { return a + (x - mean) * (x - mean); }, 0) / (n - 1) * ppy) : null, fall: dd, best: c.length > 2 ? Math.max.apply(null, c) : null, worst: c.length > 2 ? Math.min.apply(null, c) : null };
  }

  var CLAIM = /\b(guarantee[ds]?|risk[- ]free|no risk|without risk|can(?:not|['\u2019]t) lose|safest|best|leading|top[- ](?:rated|performing|ranked)|proven|superior|outperform\w*|beats?|consistent(?:ly)?|always|never|sec[- ]approved|award[- ]winning)\b/gi;
  /** @param a {returns, bench, benchName, benchNote, fee, asOf, today, firm, strategy, about, minimum, risks, notes, contact, dividends 'yes'|'no'|'', cover 'all'|'some', left, feeKind 'paid'|'model', color, logo {b64,w,h}} */
  function build(a) {
    var src = source(a.returns, a.read), R = Object.assign({}, src.R), comp = src.comp, F = [], add = function (level, id, title, text) { F.push({ level: level, id: id, title: title, text: text }); };
    if (!a.firm) fail('Enter the firm\u2019s name.'); if (!a.strategy) fail('Enter the strategy\u2019s name.');
    if (!(a.fee >= 0 && a.fee < 0.2)) fail('Enter the highest yearly fee as a percent, such as 1.00.');
    if (src.raw) T.settle(src.raw, 'returns'); else T.chosen(src.grid, 'accounts'); if (comp && comp.still && (a.read || {}).flow !== 'yes') fail('Every Flow in your file is 0, yet account ' + comp.still.id + ' changed by ' + pct(comp.still.g, 0) + ' in ' + comp.still.m + '. If money went in or out, add it to Flow. Answer the question under that file first.'); var end = Date.parse(a.asOf), ye = lastYearEnd(a.today), ok = endings(a.returns, a.today, a.read); if (ok.dates.indexOf(a.asOf) < 0) fail('Choose the date the figures run to.');
    [['firm', 'firm name'], ['strategy', 'strategy name'], ['about', 'description'], ['benchName', 'benchmark name'], ['benchNote', 'benchmark description'], ['minimum', 'smallest account'], ['risks', 'risks'], ['notes', 'extra notes'], ['contact', 'contact line'], ['left', 'reason for leaving accounts out']].forEach(function (f) { var bad = D.missing(a[f[0]]); if (bad.length) fail('The ' + f[1] + ' has a character the PDF can\u2019t show: ' + bad.slice(0, 3).join(' ') + '. Replace it.'); });
    if (a.bench) { T.chosen(benchColumns(a.bench, a.readBench), 'benchmark'); var B = benchmark(a.bench, R, a.readBench); T.settle(B.read, 'benchmark'); if (B.bad[end]) fail('The benchmark file has ' + P.noRow(B.read.cal, B.bad[end]) + ', so it can\u2019t be compared to ' + long(end) + '. Add the missing days.'); R.bench = B.r; var lostB = T.missing(B.read, end, 'benchmark'); if (lostB) F.push(Object.assign(lostB, { id: 'benchdays' })); var deadB = T.closed(B.read, end, 'benchmark'); if (deadB) F.push(Object.assign(deadB, { id: 'benchclosed' })); B.grid.doubts.forEach(function (d) { if (d.key === 'bench' && d.close) add('check', 'benchcol', 'Check which benchmark we used', 'We read \u201c' + B.grid.head[d.picked] + '\u201d, not \u201c' + B.grid.head[d.other[0]] + '\u201d.'); }); if (!B.read.sure) add('check', 'benchunits', 'Check how we read the benchmark', T.readAs(B.read)); if (B.prices) add('check', 'price', 'Check that the benchmark includes dividends', 'The benchmark file holds index values. If they leave out dividends, the benchmark looks worse than it was. Use the \u201ctotal return\u201d version.'); }
    if (R.bench && !a.benchName) fail('Enter the benchmark\u2019s name.');

    // after fees: the fees really taken, unless they fall short of the highest fee the reader could pay
    var full = function () { return T.whole(R, a.fee); }, basis = 'actual', paid = null, SPAN = Object.assign({ q: 'over the last three months', ytd: 'so far this year' }, T.LAST), less = [];
    if (!R.net) { R.net = full(); basis = 'model'; }
    else if (R.gross) {
      var hi = R.D.indexOf(end) + 1, G = 1 + compound(R.gross.slice(0, hi)), N = 1 + compound(R.net.slice(0, hi)); paid = 1 - Math.pow(N / G, R.ppy / hi);
      if (paid < -1e-6) fail('Returns after fees are higher than returns before fees. Check that the two columns aren\u2019t swapped.');
      // checked for each period shown and each calendar year: an average can hide a year with no fee
      var P0 = periods(R, end), fees = T.judge(T.taken(R, Object.keys(P0).map(function (k) { return { name: SPAN[k], from: P0[k].from, years: P0[k].years, part: k === 'q' || k === 'ytd' }; }).sort(function (x, y) { return x.part - y.part; }), end), a.fee);
      if (fees.above.length) fail('Returns after fees are higher than returns before fees ' + fees.above[0].name + '. Check those rows in your file.');
      if (fees.more.length) add('fix', 'feehigh', 'The fees in your file are higher than the highest fee you entered', 'They come to about ' + T.rates(fees.more) + ', but you entered ' + pct(a.fee) + '. Enter the most that anyone who gets the sheet would pay.');
      less = fees.none.length ? fees.none : fees.less; if (less.length) { R.net = full(); basis = 'model'; }
    }
    if (basis === 'model') add('check', 'model', 'Returns after fees take out the full ' + pct(a.fee) + ' a year', paid != null ? 'The fees in your file come to about ' + (less.length ? T.rates(less) : pct(paid) + ' a year') + '. We used the higher fee, because the reader could be charged it.' : 'This must be the highest fee charged to the people who will see the sheet.');
    if (basis === 'actual' && a.feeKind !== 'paid' && a.feeKind !== 'model') add('fix', 'feekind', 'Say what the fees in your file are', 'Are they the fees clients paid, or a model fee? The sheet must tell the reader which.');
    if (basis === 'actual' && a.feeKind === 'model') add('check', 'modelfee', 'Your returns after fees use a model fee', 'A model fee must give a result no higher than your actual fees would, or equal the highest fee charged to the people who will see the sheet.');
    if (src.raw && src.raw.names) add('check', 'names', 'These are the returns of \u201c' + src.raw.names.who + '\u201d', src.raw.names.note);
    if (src.raw && !src.raw.sure) add('check', 'units', 'Check how we read your returns', T.readAs(src.raw)); if (src.grid) src.grid.doubts.forEach(function (d) { if (d.close) add('check', 'doubt-' + d.key, '\u201c' + d.label + '\u201d could be more than one column', 'We used \u201c' + src.grid.head[d.picked] + '\u201d, not \u201c' + src.grid.head[d.other[0]] + '\u201d.'); }); if (src.grid && src.grid.skipped.length) add('check', 'skipped', 'We left out ' + src.grid.skipped.length + (src.grid.skipped.length === 1 ? ' row' : ' rows') + ' of your file', src.grid.skipped.slice(0, 6).map(function (q) { return 'line ' + q.line + ' (' + q.why + ')'; }).join(', ') + '.');
    if (part(src)) add('check', 'part', 'We left out an unfinished ' + (R.ppy === 4 ? 'quarter' : 'month'), T.partNote(part(src), R.ppy === 4 ? 'quarter' : 'month'));
    if (comp && comp.mixed) add('fix', 'mixeddates', 'Some accounts are valued before the end of the last ' + comp.unit, 'At least one value is dated ' + iso(comp.mixed) + ', and others are dated at the ' + comp.unit + '\u2019s end. Use one date for all of them.');
    if (B && B.read.part) add('check', 'benchpart', 'We left out an unfinished period of the benchmark', T.partNote(B.read.part, B.read.ppy === 4 ? 'quarter' : 'month'));
    T.payouts(src.raw).forEach(function (t) { if (a.dividends !== 'no') add(t.level, t.id, t.title, t.text); });
    [[a.returns, src.grid, '', a.tab], [a.bench, B && B.grid, 'bench', a.benchTab]].forEach(function (q) { if (q[0] && q[1]) T.aside(q[0], q[1], !!q[2], q[3], 'sheet', basis === 'actual' ? a.feeKind : '').forEach(function (t) { add(t.level || 'check', q[2] + t.id, q[2] ? t.title.replace('Your file', 'The benchmark file') : t.title, t.text); }); });
    [src.raw, B && B.read].forEach(function (r) { if (r && r.filled) add('check', 'benchblank', T.fillNote(r.filled).title, T.fillNote(r.filled).text); });
    if (src.raw) { var lost = T.missing(src.raw, end, 'returns'), dead = T.closed(src.raw, end, 'returns'); if (lost) F.push(lost); if (dead) F.push(dead); }
    // a file that begins a day or two late loses a required period
    if (R.daily) PERIODS.filter(function (p) { return p[2] && p[2] !== 3 && R.start > monthEnd(mi(end) - 12 * p[2]); }).slice(0, 1).forEach(function (p) { var from = monthEnd(mi(end) - 12 * p[2]), d = src.raw.cal.due(from, R.start); if (d.length < 6) add('check', 'almost', 'Your file starts just too late for a ' + p[2] + '-year return', 'It must start from the close on ' + long(from) + ' or the last trading day before it, but your file gives no return for ' + iso(d[0]) + (d.length > 1 ? ' to ' + iso(d[d.length - 1]) : '') + '. If the strategy is older than that, add the earlier days.'); });
    if (src.raw) T.leftOut(src.raw).forEach(function (t) { add('check', 'totalcol', t.title, t.text); });
    if (R.guessed) add('check', 'guess', 'We read \u201c' + R.guessed + '\u201d as returns before fees', 'If fees were already taken out, name the column \u201cNet\u201d.');
    if (comp && !comp.hasFee) add('check', 'nofee', 'Your file has no fee column', 'We treated the results as before fees and took the full fee out. If fees had already left the accounts, add a Fee column, or the returns before fees will be too low.');
    if (!R.gross) add('check', 'netonly', 'The sheet shows returns after fees only', 'That is allowed. Add a \u201cGross\u201d column if you also want returns before fees.');
    add('check', 'costs', 'Trading costs and fund fees must already be out of your returns', 'Advisory fees paid to underlying funds count as fees too.');

    var acc = comp ? C.read(T.dated(a.returns), (a.read || {}).map) : null, held = acc ? heldIn(acc) : null, twice = acc && feeInFlow(acc); if (twice) add('fix', 'feetwice', 'The fee may be counted twice', 'In ' + twice[0] + ' of ' + twice[1] + ' rows with a fee, the money taken out is the fee itself. The fee must not be in Flow when it has its own column, or the returns come out too high. Take it out of Flow.');
    var per = periods(R, end), ys = years(R, end, comp, held), n = R.D.indexOf(end) + 1, need = ['1', '5', '10'].filter(function (k) { return per[k]; });
    var short = [['1', 'one'], ['5', 'five'], ['10', 'ten']].filter(function (k) { return !per[k[0]]; }).map(function (k) { return k[1]; }), F1 = comp && comp.first, cost = F1 ? ['1', '5', '10'].filter(function (k) { return !per[k] && mi(R.start) - F1.steps * 12 / R.ppy <= mi(end) - 12 * k; }).map(function (k) { return { 1: 'one', 5: 'five', 10: 'ten' }[k]; }) : [], opened = F1 ? 'Your file\u2019s first values are for ' + long(F1.D) + ', and ' + (F1.begin ? 'the opening values for that ' + comp.unit + ' are empty' : 'nothing says what the accounts held before that') + '. So the first return is for the ' + comp.unit + ' that ends ' + long(comp.rows[0].D) + '.' : '';
    if (cost.length) add('fix', 'firstlost', 'The first ' + comp.unit + ' in your file isn\u2019t counted, and that costs the ' + cost.join('- and ') + '-year return', opened + ' Add the values for the ' + comp.unit + ' before, or a column named \u201cBeginning value\u201d.');
    if (comp && comp.gap.length) add('check', 'openings', 'Some opening values aren\u2019t the closing values before them', comp.gap.slice(0, 3).map(function (q) { return q.id + ' opened ' + q.m + ' with ' + usd(q.is) + ', but its last value before that was ' + usd(q.was); }).join('; ') + (comp.gap.length > 3 ? ', and ' + (comp.gap.length - 3) + ' more' : '') + '. We used the closing value. Money that moved in between must be in the file, or it looks like a gain or a loss.');
    add('check', 'start', short.length ? 'The sheet has no ' + short.join('-, ').replace(/, (\w+)$/, ' or $1') + '-year return' : 'The start date on the sheet comes from your file', (opened && !cost.length ? opened : comp && comp.late ? 'The returns start on ' + iso(R.start + DAY) + '.' : 'Your file starts on ' + iso(R.start + DAY) + '.') + ' If the strategy is older, add the earlier returns.' + (short.length ? ' The sheet must show one-, five- and ten-year returns when the strategy is old enough.' : ''));
    if (Object.keys(per).some(function (k) { return ['gross', 'net', 'bench'].some(function (q) { var v = per[k][q]; return v > 1 || v < -0.6; }); })) add('fix', 'wild', 'Some returns look too large to be real', 'Check whether the numbers in your files are percents, fractions or account values.');
    var alt = null; if (comp && comp.all) {                                                      // what leaving accounts out does to the result
      var Z = comp.all, zi = Z.D.indexOf(end), zp = zi < 0 ? {} : periods(Z, end); alt = ['1', '5', '10', 'life'].filter(function (k) { return per[k] && zp[k]; }).map(function (k) { return { k: k, sheet: per[k].gross, all: zp[k].gross }; });
      var up = alt.filter(function (x) { return x.sheet - x.all > 0.0005; }), lost = ['1', '5', '10'].filter(function (k) { return zp[k] && !per[k]; }), name = function (k) { return PERIODS.filter(function (p) { return p[0] === k; })[0][1].toLowerCase(); };
      if (lost.length) add('fix', 'periodlost', 'Leaving accounts out removes a required period', 'With every account, the record would be long enough to show ' + lost.map(name).join(' and ') + '. Accounts may be left out only if that doesn\u2019t change the required periods.');
      if (up.length) add('fix', 'leftout', 'Leaving accounts out makes the results look better', up.map(function (x) { return name(x.k) + ': ' + pct(x.sheet) + ' on the sheet, ' + pct(x.all) + ' with every account'; }).join('; ') + '. Accounts may be left out only if the results aren\u2019t materially better because of it. Put them back, or have your attorney confirm the difference isn\u2019t material.');
      else add('check', 'leftok', 'Leaving accounts out doesn\u2019t raise these results', 'We compared the sheet with every account in your file. Keep your reason for leaving them out on record.');
    }
    if (a.cover !== 'all' && !(a.cover === 'some' && a.left)) add('fix', 'cover', 'Say whether every account is included', 'Accounts may be left out only if the results aren\u2019t materially better because of it, and the sheet should say why.');
    else if (a.cover === 'some' && !(comp && comp.all)) add('check', 'some', 'You left some accounts out', 'That is allowed only if the results aren\u2019t materially better because of it. ' + (comp ? 'Add them to the file with No under \u201cInclude\u201d' : 'Upload every account here') + ' and we will compare the two.');
    if (comp) add('check', 'complete', 'The file must list every account in this strategy', 'Include accounts that have closed. We read ' + comp.accounts + '.');
    if (comp && comp.big) add('check', 'flows', 'Large deposits or withdrawals make some months less exact', 'In ' + comp.big + ' of ' + comp.used + ' account ' + comp.unit + 's, more than 10% of the account moved. We assume money moves in mid-' + comp.unit + '.');
    if (comp && comp.odd.length) add('fix', 'odd', 'Some account returns look wrong', comp.odd.slice(0, 4).map(function (o) { return o.id + ', ' + o.m + ': ' + pct(o.r, 0); }).join('; ') + (comp.odd.length > 4 ? ', and ' + (comp.odd.length - 4) + ' more' : '') + '. A missing deposit or withdrawal is the usual cause.');
    if (end < ye) add('check', 'january', 'Year-end figures are due', 'Replace this sheet by the end of January with one that runs to ' + long(ye) + '.');
    if (!a.about) add('fix', 'about', 'Describe the strategy', 'Say what it holds and how you choose it.');
    if (!a.risks) add('fix', 'risks', 'Name the main risks', 'An ad that shows benefits must give the risks fair weight.');
    if (!a.dividends) add('fix', 'dividends', 'Say whether dividends and interest are included', 'Readers need it to compare your returns with a benchmark.');
    if (!R.bench) add('check', 'nobench', 'There is no benchmark', 'You don\u2019t have to show one, but most readers look for it.');
    var words = {}; String([a.about, a.notes, a.strategy].join(' ')).replace(CLAIM, function (w) { words[w.toLowerCase()] = 1; }); words = Object.keys(words); if (words.length) add('check', 'claims', 'Be ready to prove these words: ' + words.map(function (w) { return '\u201c' + w + '\u201d'; }).join(', '), 'You need a reasonable basis to back up any statement of fact, if the SEC asks. Remove promises about results.');
    var r0 = function (k) { return R[k] ? risk(R[k].slice(0, n), R.ppy, ys, k) : null; }, ord = { fix: 0, check: 1 }; F.sort(function (x, y) { return ord[x.level] - ord[y.level]; });
    var out = { a: a, R: R, comp: comp, held: held, per: per, years: ys, need: need, risk: { net: r0('net'), bench: r0('bench') }, basis: basis, paid: paid, end: end, n: n, at: comp ? { n: held[mi(end)].n, end: held[mi(end)].end, used: comp.rows[n - 1].n } : null, alt: alt, findings: F, fixes: F.filter(function (f) { return f.level === 'fix'; }).length, unit: R.ppy === 4 ? 'quarter' : 'month' }, spare = front(out).over;
    if (spare) add('check', 'aboutlong', 'The end of your description is on page 2', 'It is ' + spare + (spare === 1 ? ' line' : ' lines') + ' too long for page 1. Shorten it, or take out blank lines, to keep it together.');
    return out;
  }

  // ---- the wording on the sheet, all from facts above ----
  /** Every statement here about the firm comes from an answer on the form or from the file, or says only what the file shows. */
  function notes(s) {
    var a = s.a, c = s.comp, all = a.cover === 'all', o = [], left = c ? c.members.filter(function (m) { return m.left; }) : [];
    o.push(['Accounts', c ? 'These returns combine the client accounts in the records of ' + a.firm + ' for this strategy, weighted by size. On ' + long(s.end) + (all ? ' the strategy had ' : ' those records held ') + s.at.n + (s.at.n === 1 ? ' account' : ' accounts') + ' worth ' + big(s.at.end) + (s.at.used < s.at.n ? ', and ' + s.at.used + (s.at.used === 1 ? ' of them was' : ' of them were') + ' in that ' + c.unit + '\u2019s return' : '') + '. An account joins at the start of its first full ' + c.unit + ' and stays in the past results after it closes.' + (left.length ? ' ' + left.length + (left.length === 1 ? ' account was' : ' accounts were') + ' left out for some or all of the time' + reasons(left) + '.' : all ? ' Every account in this strategy is included.' : a.cover === 'some' && a.left ? ' Some accounts in this strategy are left out: ' + a.left.replace(/\.$/, '') + '.' : '') : all ? 'These returns include every account in this strategy.' : a.cover === 'some' ? 'Some accounts in this strategy are left out' + (a.left ? ': ' + a.left.replace(/\.$/, '') : '') + '.' : 'These returns come from the records of ' + a.firm + '.']);
    o.push(['Fees', (s.basis === 'model' ? 'Returns after fees take out ' + pct(a.fee) + ' a year, the highest fee for this strategy, spread evenly over the year.' : (a.feeKind === 'paid' ? 'Returns after fees take out the advisory fees clients paid.' : a.feeKind === 'model' ? 'Returns after fees take out a model fee' + (s.paid != null ? ' of about ' + pct(s.paid) + ' a year' : '') + ', not the fees clients paid.' : 'Returns after fees come from the records of ' + a.firm + '.') + ' The highest fee is ' + pct(a.fee) + ' a year.') + (s.R.gross ? ' Returns before fees do not take out advisory fees, so a client would have earned less.' : '')]);
    o.push(['How returns are worked out', (c ? 'Each ' + c.unit + '\u2019s return is the accounts\u2019 total gain divided by their total starting value plus half of the money added or withdrawn. ' : '') + 'Each ' + s.unit + '\u2019s return is compounded with the next. Periods over one year are yearly rates. Shorter periods are totals.' + (a.dividends === 'yes' ? ' Returns include dividends and interest.' : a.dividends === 'no' ? ' Returns do not include dividends and interest.' : '')]);
    if (s.R.bench) o.push(['Benchmark', 'The benchmark is ' + a.benchName.replace(/([^.!?])$/, '$1.') + ' ' + (a.benchNote ? a.benchNote.replace(/([^.!?])$/, '$1.') + ' ' : '') + 'If it is an index, you can\u2019t invest in it directly, and its returns take out no fees. The strategy may hold other investments and carry other risks.']);
    o.push(['Ups and downs', (s.risk.net.vol != null ? 'Volatility is the yearly standard deviation of ' + (s.R.ppy === 4 ? 'quarterly' : 'monthly') + ' returns. ' : '') + 'The largest fall is the biggest drop from a high point, measured at ' + s.unit + ' ends, so a fall inside a ' + s.unit + ' may not show. ' + (s.risk.net.vol != null ? 'Both cover' : 'It covers') + ' the whole period shown.']);
    o.push(['Risks', (a.risks ? a.risks.replace(/([^.!?])$/, '$1.') + ' ' : '') + 'You can lose money. Past performance does not guarantee future results.']);
    if (a.notes) o.push(['Other information', a.notes]); if (D.width(footer(a), 8.5) > 440) o.push(['Contact', footer(a)]); return o;
  }
  function reasons(l) { var u = {}; l.forEach(function (m) { if (m.why) u[m.why.replace(/\.$/, '')] = 1; }); u = Object.keys(u); return u.length ? ' (' + u.slice(0, 4).join('; ') + (u.length > 4 ? '; and ' + (u.length - 4) + ' other reason' + (u.length > 5 ? 's' : '') : '') + ')' : ''; }
  /** The firm and its contact line, for the foot of each page. Too long to fit there, it goes in the notes instead: nothing on the sheet is cut short. */
  function footer(a) { return (a.logo ? a.firm + (a.contact ? '. ' : '') : '') + (a.contact || (a.logo ? '' : a.firm)); }

  // ---- drawing ----
  var INK = '#1b2430', SOFT = '#56616d', LINE = '#d3dae0', GREY = '#7a8590', L = 48, Rt = 564;
  /** The firm's colour, darkened until it reads on white. */
  function brand(c) { if (!/^#[0-9a-f]{6}$/i.test(c || '')) return '#1f4e79'; var v = [1, 3, 5].map(function (i) { return parseInt(c.substr(i, 2), 16); }), lum = function () { var l = v.map(function (x) { x /= 255; return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4); }); return 0.2126 * l[0] + 0.7152 * l[1] + 0.0722 * l[2]; }; while (1.05 / (lum() + 0.05) < 4.5) v = v.map(function (x) { return Math.floor(x * 0.94); }); return '#' + v.map(function (x) { return ('0' + x.toString(16)).slice(-2); }).join(''); }
  var FOOT = 742;
  /** The top of page 1: how big the name is, what is in the box, and how many lines of the description there is room for. The rest goes to page 2. */
  function front(s) {
    var a = s.a, size = [24, 21, 18, 15, 13].filter(function (z) { return D.wrap(a.strategy, z, 516, 1).length < 3; })[0] || 13, title = D.wrap(a.strategy, size, 516, 1), top = 94 + title.length * (size + 3);
    var facts = [['Record starts', short(s.R.start + DAY)], s.R.bench ? ['Benchmark', a.benchName] : null, s.at ? [a.cover === 'all' ? 'Accounts' : 'Accounts in our records', s.at.n.toLocaleString('en-US')] : null, s.at && s.at.used < s.at.n ? ['Accounts in the latest return', s.at.used.toLocaleString('en-US')] : null, s.at ? [a.cover === 'all' ? 'Assets in this strategy' : 'Assets in our records', big(s.at.end)] : null, ['Highest yearly fee', pct(a.fee)], a.minimum ? ['Smallest account', a.minimum] : null].filter(Boolean).map(function (f) { return [f[0], D.wrap(f[1], 10, 148, 1)]; });
    var below = 50 + (1 + !!s.R.gross + !!s.R.bench) * 17 + 18 + 62 + (s.R.bench ? 17 : 0) + 34, about = D.wrap(a.about, 10, 330), room = Math.floor((FOOT - below - 22 - 104 - 12 - top) / 14.5), keep = about.length > room ? room - 1 : about.length;
    return { size: size, title: title, top: top, facts: facts, below: below, about: about.slice(0, keep), rest: about.slice(about[keep] === '' ? keep + 1 : keep), over: Math.max(0, about.length - room) };
  }
  function nice(lo, hi) { if (hi - lo < 1) { lo -= 500; hi += 500; } var raw = (hi - lo) / 4, p = Math.pow(10, Math.floor(Math.log(raw) / Math.LN10)), st = [1, 2, 2.5, 5, 10].filter(function (k) { return k * p >= raw; })[0] * p, o = []; for (var v = Math.floor(lo / st) * st; v < hi + st * 0.999; v += st) o.push(Math.round(v)); return o; }

  /** @returns pages, each a list of marks.  @param mark text printed faintly across each page, or '' */
  function layout(s, mark) {
    var a = s.a, col = brand(a.color), pages = [], pg, text = function (x, y, t, size, o) { o = o || {}; if (t !== '') pg.push({ t: 't', x: x, y: y, s: t, size: size, b: !!o.b, c: o.c || INK, a: o.a || 'l', rot: o.rot }); }, rule = function (y, c, w) { pg.push({ t: 'l', p: [[L, y], [Rt, y]], w: w || 0.6, c: c || LINE }); };
    var page = function () { pg = []; pages.push(pg); if (mark) text(D.W / 2 + 22, D.H / 2 + 30, mark, mark.length > 9 ? 54 : 104, { b: 1, c: '#e9edf0', a: 'm', rot: 52 }); pg.push({ t: 'r', x: 0, y: 0, w: D.W, h: 8, c: col }); };
    var head = function (y, t) { text(L, y, t, 11.5, { b: 1, c: col }); };
    /** cols: right edges; first column is the label */
    var table = function (y, headRow, rows, xs) { headRow.forEach(function (h, i) { if (!i) { if (h) text(L, y, h, 8.5, { c: SOFT }); } else text(xs[i - 1], y, h, 8.5, { c: SOFT, a: 'r' }); }); rule(y + 5, GREY, 0.8); rows.forEach(function (r) { y += 17; r.forEach(function (v, i) { if (!i) text(L, y, v, 9.5); else text(xs[i - 1], y, v == null ? '\u2013' : v, 9.5, { a: 'r' }); }); rule(y + 5); }); return y + 5; };
    var edges = function (n, w0, last) { var o = [], wide = last || 0, step = Math.min(92, (Rt - L - w0 - wide) / n); for (var i = 1; i <= n; i++) o.push(i === n ? Rt : Rt - wide - (n - i) * step); return o; };
    // the benchmark's name where it fits, or the word
    var bn = function (size, max) { return D.width(a.benchName, size) <= max ? a.benchName : 'Benchmark'; };

    // page 1
    page(); if (a.logo) { var k = Math.min(170 / a.logo.w, 34 / a.logo.h); pg.push({ t: 'i', x: L, y: 26, w: a.logo.w * k, h: a.logo.h * k }); } else { var fs = [13, 11, 9].filter(function (z) { return D.width(a.firm, z, 1) <= 330; })[0] || 9, fl = D.wrap(a.firm, fs, 330, 1); fl.forEach(function (l, i) { text(L, 46 - (fl.length - 1 - i) * 11, l, fs, { b: 1 }); }); }
    text(Rt, 46, 'Figures to ' + long(s.end), 9.5, { a: 'r', c: SOFT });
    var fr = front(s), y = 70; fr.title.forEach(function (l) { y += fr.size + 3; text(L, y, l, fr.size, { b: 1, c: col }); });
    var top = fr.top, yl = top; fr.about.forEach(function (l) { text(L, yl, l, 10); yl += 14.5; }); if (fr.rest.length) { text(L, yl, 'Continued on page 2.', 8.5, { c: SOFT }); yl += 14.5; } var yr = top - 1; pg.push({ t: 'r', x: 404, y: top - 10, w: 1, h: 1, c: LINE }); var bar = pg[pg.length - 1];
    fr.facts.forEach(function (f) { text(416, yr, f[0], 8, { c: SOFT }); f[1].forEach(function (l) { yr += 11.5; text(416, yr, l, 10, { b: 1 }); }); yr += 14; }); bar.h = yr - top - 3;
    y = Math.max(yl, yr) + 12;
    var ks = PERIODS.filter(function (p) { return s.per[p[0]]; }), kinds = [s.R.gross ? ['Before fees', 'gross'] : null, ['After fees', 'net'], s.R.bench ? [bn(9.5, 96), 'bench'] : null].filter(Boolean), foot = FOOT, ch = Math.max(78, Math.min(215, foot - y - fr.below - 22));
    chart(y, ch); y += ch + 56;
    head(y, 'Returns'); y = table(y + 18, [''].concat(ks.map(function (p) { return p[0] === 'life' ? 'Since ' + short(s.R.start + DAY) : label(s, p); })), kinds.map(function (r) { return [r[0]].concat(ks.map(function (p) { return pct(s.per[p[0]][r[1]]); })); }), edges(ks.length, 100, ks.length > 5 ? 16 : 0));
    text(L, y + 12, 'Periods over one year are yearly rates. Shorter periods are totals.', 8.5, { c: SOFT }); y += 36;
    var rk = [['Volatility a year', 'vol'], ['Largest fall', 'fall'], ['Best calendar year', 'best'], ['Worst calendar year', 'worst']].filter(function (r) { return s.risk.net[r[1]] != null; }), rr = [['Strategy', s.risk.net]].concat(s.R.bench ? [[bn(9.5, 112), s.risk.bench]] : []);
    head(y, 'Ups and downs, after fees'); table(y + 18, [''].concat(rk.map(function (r) { return r[0]; })), rr.map(function (q) { return [q[0]].concat(rk.map(function (r) { return pct(q[1][r[1]]); })); }), edges(rk.length, 118));

    // page 2 on
    page(); y = 52; if (s.years.length) {
      var yy = s.years.slice(0, 10), ex = s.comp ? ['Accounts', 'Assets'] : []; head(y, 'Calendar years'); y = table(y + 18, ['Year'].concat(kinds.map(function (r) { return r[1] === 'bench' ? bn(8.5, 84) : r[0]; }), ex), yy.map(function (v) { return [v.year].concat(kinds.map(function (r) { return pct(v[r[1]]); }), s.comp ? [String(v.n), big(v.assets)] : []); }), edges(kinds.length + ex.length, 60)) + 30;
    }
    head(y, 'Notes'); y += 18; (fr.rest.length ? [['What the strategy does, continued from page 1', '', fr.rest]] : []).concat(notes(s)).forEach(function (n) {
      var ls = n[2] || D.wrap(n[1], 9.5, 516); if (y + 13 * Math.min(3, ls.length + 1) > foot - 14) { page(); y = 52; } text(L, y, n[0], 9.5, { b: 1 }); y += 13;
      ls.forEach(function (l) { if (y > foot - 14) { page(); y = 52; } text(L, y, l, 9.5); y += 13; }); y += 7;
    });
    pages.forEach(function (p, i) { pg = p; rule(foot - 4); if (!i) text(L, foot + 9, 'You can lose money. Past performance does not guarantee future results. See the notes on page 2.', 8.5, { b: 1 }); var ft = [footer(a), a.firm].filter(function (t) { return D.width(t, 8.5) <= 440; })[0] || ''; text(L, foot + (i ? 9 : 21), ft, 8.5, { c: SOFT }); text(Rt, foot + (i ? 9 : 21), 'Page ' + (i + 1) + ' of ' + pages.length, 8.5, { c: SOFT, a: 'r' }); });
    return pages;

    function chart(y, h) {
      head(y, 'Growth of $100,000 after fees'); var x0 = L + 48, x1 = Rt - 96, t0 = y + 20, b0 = t0 + h, line = function (r) { var v = 1e5; return [v].concat(r.slice(0, s.n).map(function (x) { return v *= 1 + x; })); }, S = [['Strategy', line(s.R.net), col, 2]].concat(s.R.bench ? [[a.benchName, line(s.R.bench), GREY, 1.5]] : []);
      var all = S.reduce(function (o, q) { return o.concat(q[1]); }, []), tk = nice(Math.min.apply(null, all), Math.max.apply(null, all)), lo = tk[0], hi = tk[tk.length - 1], X = function (i) { return x0 + (x1 - x0) * i / s.n; }, Y = function (v) { return b0 - (b0 - t0) * (v - lo) / (hi - lo); };
      tk.forEach(function (v) { pg.push({ t: 'l', p: [[x0, Y(v)], [x1, Y(v)]], w: v === lo ? 0.8 : 0.4, c: v === lo ? GREY : LINE }); text(x0 - 6, Y(v) + 3, small(v), 8, { a: 'r', c: SOFT }); });
      var Js = s.R.D.slice(0, s.n).map(function (d, i) { return [d, i + 1]; }).filter(function (q) { return mi(q[0]) % 12 === 11; }), every = Math.ceil(Js.length / 8) || 1; Js.filter(function (_, i) { return (Js.length - 1 - i) % every === 0; }).forEach(function (q) { pg.push({ t: 'l', p: [[X(q[1]), b0], [X(q[1]), b0 + 3]], w: 0.8, c: GREY }); text(X(q[1]), b0 + 13, 'End ' + new Date(q[0]).getUTCFullYear(), 8, { a: 'm', c: SOFT }); });
      S.slice().reverse().forEach(function (q) { pg.push({ t: 'l', p: q[1].map(function (v, i) { return [X(i), Y(v)]; }), w: q[3], c: q[2] }); });
      var ends = S.map(function (q) { return Y(q[1][s.n]); }); if (ends.length > 1 && Math.abs(ends[0] - ends[1]) < 25) { var mid = Math.min(b0 - 14, Math.max(t0 + 12, (ends[0] + ends[1]) / 2)), sg = ends[0] <= ends[1] ? 1 : -1; ends = [mid - 12.5 * sg, mid + 12.5 * sg]; }
      S.forEach(function (q, i) { pg.push({ t: 'l', p: [[x1 + 6, ends[i] - 3], [x1 + 14, ends[i] - 3]], w: q[3] + 0.5, c: q[2] }); text(x1 + 18, ends[i], i ? bn(8.5, 78) : q[0], 8.5, { c: SOFT }); text(x1 + 18, ends[i] + 10.5, small(q[1][s.n]), 9, { b: 1 }); });
    }
  }
  function describe(s) { return s.a.strategy + ' fact sheet, figures to ' + long(s.end) + '. After fees: ' + PERIODS.filter(function (p) { return s.per[p[0]]; }).map(function (p) { return label(s, p).toLowerCase() + ' ' + pct(s.per[p[0]].net); }).join(', ') + '.'; }
  /** What is on the pages after the first, for someone who can't see the picture. */
  function describe2(s) {
    var kinds = [['gross', 'before fees'], ['net', 'after fees'], ['bench', s.a.benchName]].filter(function (k) { return s.R[k[0]]; });
    return (s.years.length ? 'Calendar years. ' + s.years.slice(0, 10).map(function (y) { return y.year + ': ' + kinds.map(function (k) { return k[1] + ' ' + pct(y[k[0]]); }).join(', ') + (s.comp ? ', ' + y.n + (y.n === 1 ? ' account, ' : ' accounts, ') + usd(y.assets) : '') + '. '; }).join('') : '') + 'Notes. ' + notes(s).map(function (n) { return n[0] + ': ' + n[1]; }).join(' '); }
  function preview(s, mark) { return layout(s, mark).map(function (p, i) { return D.svg(p, !i ? describe(s) : 'Page ' + (i + 1) + ' of the fact sheet. ' + (i === 1 ? describe2(s) : 'The rest of the notes, which are read out with page 2.'), s.a.logo); }); }
  function pdf(s, mark) { return D.pdf(layout(s, mark), { title: s.a.strategy + ' fact sheet, ' + iso(s.end), author: s.a.firm }, s.a.logo); }

  // ---- the record behind it ----
  var tr = function (c, tag) { return '<tr>' + c.map(function (x, i) { return i ? '<' + (tag || 'td') + ' class="n">' + x + '</' + (tag || 'td') + '>' : '<th scope="' + (tag ? 'col' : 'row') + '">' + x + '</th>'; }).join('') + '</tr>'; }, tbl = function (h, rows) { return '<div class="tw"><table><thead>' + tr(h, 'th') + '</thead><tbody>' + rows.map(function (r) { return tr(r); }).join('') + '</tbody></table></div>'; };
  function findings(s) { var li = function (lv) { return s.findings.filter(function (f) { return f.level === lv; }).map(function (f) { return '<li><b>' + esc(f.title) + '.</b> ' + esc(f.text) + '</li>'; }).join(''); }; return '<p class="v ' + (s.fixes ? 'bad' : 'good') + '">' + (s.fixes ? s.fixes + (s.fixes === 1 ? ' thing' : ' things') + ' to fix before you use this sheet' : 'Nothing left to fix. Read the points below before you use it') + '</p>' + (s.fixes ? '<ol class="bad">' + li('fix') + '</ol>' : '') + '<h2>To check yourself</h2><ul>' + li('check') + '</ul>'; }
  function body(s, m) {
    var a = s.a, c = s.comp, ks = PERIODS.filter(function (p) { return s.per[p[0]]; }), kinds = [s.R.gross ? ['Before fees', 'gross'] : null, ['After fees', 'net'], s.R.bench ? [esc(a.benchName), 'bench'] : null].filter(Boolean), nm = function (k) { return PERIODS.filter(function (p) { return p[0] === k; })[0][1]; };
    var h = '<p class="k">Fact sheet record' + (m.sample ? ' &middot; example with made-up data' : '') + '</p><h2>' + esc(a.strategy) + '</h2><p class="m">' + esc(a.firm) + ' &middot; Prepared ' + esc(m.prepared) + ' &middot; Figures to ' + iso(s.end) + '</p>' + findings(s);
    h += '<h3>Figures on the sheet</h3>' + tbl(['Period'].concat(kinds.map(function (k) { return k[0]; })), ks.map(function (p) { return [label(s, p) + (p[0] === 'life' ? ' (' + iso(s.R.start + DAY) + ')' : '')].concat(kinds.map(function (k) { return pct(s.per[p[0]][k[1]]); })); }));
    if (s.years.length) h += '<h3>Calendar years</h3>' + tbl(['Year'].concat(kinds.map(function (k) { return k[0]; }), c ? ['Accounts', 'Assets'] : []), s.years.map(function (y) { return [y.year].concat(kinds.map(function (k) { return pct(y[k[1]]); }), c ? [y.n, usd(y.assets)] : []); }));
    h += '<h3>Wording on the sheet</h3>' + (a.about ? [['What the strategy does', a.about]] : []).concat(notes(s)).map(function (n) { return '<p><b>' + esc(n[0]) + '.</b> ' + esc(n[1]) + '</p>'; }).join('');
    if (s.alt) h += '<h3>Effect of leaving accounts out</h3>' + tbl(['Before fees', 'On the sheet', 'Every account', 'Difference'], s.alt.map(function (x) { return [nm(x.k), pct(x.sheet), pct(x.all), pct(x.sheet - x.all)]; }));
    if (c) h += '<h3>Accounts</h3>' + tbl(['Account', 'First ' + c.unit, 'Last ' + c.unit, c.unit === 'month' ? 'Months' : 'Quarters', ''], c.members.map(function (x) { return [esc(x.id), x.from || '\u2013', x.to || '\u2013', x.count, x.left ? 'Left out' + (x.count ? ' for ' + x.left : '') + (x.why ? ': ' + esc(x.why) : '') : x.closed ? 'Closed' : 'Open']; }))
      + '<h3>Combined return for each ' + c.unit + '</h3>' + tbl([c.unit === 'month' ? 'Month' : 'Quarter', 'Accounts in the return', 'Their value at the end', 'Before fees', 'After fees'], c.rows.slice(0, s.n).map(function (r, i) { return [r.m, r.n, usd(r.end), pct(r.gross, 3), pct(s.R.net[i], 3)]; }));
    if (m.full && m.columns) h += ['ret', 'ben'].map(function (k) { return (k === 'ret' ? mainTable : benchTable).text(m.columns.filter(function (f) { return f.kind === k; })); }).join('').replace(/(<h3>How the files were read<\/h3>[\s\S]*)<h3>How the files were read<\/h3>/, '$1');
    if (m.full) h += '<h3>What changed since the last sheet</h3>' + (m.previous ? T.changes(m.previous, snapshot(s, m)) : '<p>No earlier record was added, so there is nothing to compare.</p>');
    h += '<h3>Files</h3><p class="m">Keep this record with the sheet and the files below. A fingerprint changes if its file is altered by even one character.</p>' + m.files.map(function (f) { return '<p class="f"><b>' + esc(f.role) + ':</b> ' + esc(f.name) + '<br><code>' + esc(f.sha256) + '</code></p>'; }).join('');
    return h + '<h3>Limits</h3><p>The figures come from data the firm supplied. Nobody else has confirmed it. This is not an audit, an attestation by an accountant, or a GIPS report or verification.</p><p><b>It is not a substitute for the advice of an attorney.</b></p><p><b>Don\u2019t use OverfitGuard\u2019s name on the sheet</b> to suggest that anyone verified, approved or audited these results.</p><div class="s"><p>Prepared by</p><p>Approved by</p><p>Date</p></div>';
  }
  var KEEP = ['firm', 'strategy', 'about', 'benchName', 'benchNote', 'fee', 'feeKind', 'minimum', 'risks', 'notes', 'contact', 'dividends', 'cover', 'left', 'color', 'logo'];
  /** The answers that change a sentence on the sheet, as rows to compare. basis = where the returns after fees come from. */
  function answers(a, basis) { var pick = function (k, l) { return l[a[k]] || 'not answered'; }; return [['Fees in the returns after fees', basis === 'model' ? 'the highest fee, taken out by us' : pick('feeKind', { paid: 'the fees clients paid', model: 'a model fee' })], ['Dividends and interest', pick('dividends', { yes: 'included', no: 'not included' })], ['Accounts in the returns', pick('cover', { all: 'every account', some: 'some left out' + (a.left ? ': ' + a.left : '') })]]; }
  function snapshot(s, m) {
    var rows = [['Figures run to', iso(s.end)], ['Highest yearly fee', pct(s.a.fee)]].concat(answers(s.a, s.basis), [['Benchmark', s.R.bench ? s.a.benchName : 'none']]).concat(s.at ? [['Accounts', String(s.at.n)], ['Accounts in the latest return', String(s.at.used)], ['Assets', usd(s.at.end)]] : []), set = {}; KEEP.forEach(function (k) { if (s.a[k] != null && s.a[k] !== '') set[k] = s.a[k]; });
    PERIODS.forEach(function (p) { var o = s.per[p[0]]; if (o) rows.push([label(s, p) + ', after fees', pct(o.net)]); });
    // Past years should never change. If one does, the comparison shows it.
    s.years.forEach(function (y) { rows.push(['Year ' + y.year + ', after fees', pct(y.net)]); });
    return { v: 1, kind: 'sheet', strategy: s.a.strategy, prepared: m.prepared, rows: rows, fixes: s.findings.filter(function (x) { return x.level === 'fix'; }).map(function (x) { return x.title; }), file: (m.files[0] || {}).sha256 || '', settings: set, columns: (m.columns || []).map(function (f) { return { kind: f.kind, cols: f.cols }; }) };
  }
  function readSnapshot(text) { var g = /<script type="application\/json" id="support-file">([^<]*)<\/script>/.exec(String(text)), s = null; try { s = JSON.parse(g[1].replace(/\\u003c/g, '<')); } catch (e) { s = null; } if (!s || s.v !== 1 || s.kind !== 'sheet' || !Array.isArray(s.rows) || !Array.isArray(s.fixes) || typeof s.settings !== 'object' || !s.settings) fail('That is not a fact sheet record saved from this page.'); s.rows.forEach(function (r) { r[0] = String(r[0]).replace(/^Since it began,/, 'Whole record,'); });
    // earlier records didn’t list the answers, but their wording and settings hold them
    if (!s.rows.some(function (r) { return r[0] === 'Fees in the returns after fees'; })) { var said = /<b>Fees\.<\/b> Returns after fees take out (the advisory fees|a model fee|[\d.]+% a year, the highest)/.exec(String(text)); s.rows = s.rows.concat(answers(Object.assign({}, s.settings, said ? { feeKind: { t: 'paid', a: 'model' }[said[1][0]] } : {}), said && /\d/.test(said[1]) ? 'model' : 'actual')); } return s; }
  function reportHtml(s, m) { return P.wrap(s.a.strategy + ' - fact sheet record', body(s, m), m.full ? snapshot(s, m) : null, 'overfitguard.com/fact-sheet'); }
  /** Every figure, for a firm that has its own template. */
  function csv(s) {
    var f = function (x) { return x == null ? '' : (x * 100).toFixed(4); }, o = ['table,period,return_before_fees_pct,return_after_fees_pct,benchmark_pct,accounts,assets'];
    PERIODS.forEach(function (p) { var x = s.per[p[0]]; if (x) o.push(['period to ' + iso(s.end), label(s, p), f(x.gross), f(x.net), f(x.bench), '', ''].join(',')); }); s.years.forEach(function (y) { o.push(['calendar year', y.year, f(y.gross), f(y.net), f(y.bench), y.n || '', y.assets ? y.assets.toFixed(2) : ''].join(',')); });
    for (var i = 0; i < s.n; i++) o.push([s.unit, iso(s.R.D[i]), f(s.R.gross && s.R.gross[i]), f(s.R.net[i]), f(s.R.bench && s.R.bench[i]), s.held ? s.held[mi(s.R.D[i])].n : '', s.held ? s.held[mi(s.R.D[i])].end.toFixed(2) : ''].join(',')); return o.join('\n') + '\n';
  }

  /** A made-up firm with 14 accounts, two of them closed and one left out with a reason. */
  function sample(today) {
    var seed = 41, rnd = function () { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed + 0.5) / 4294967296; }, g = function () { return Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd()); };
    var end = mi(Date.parse(today)) - 1, first = end - 12 * 12 - 4, N = 14, st = [], cl = [], v = [], i, rows = ['Month,Account,Value,Flow,Fee,Include,Reason'], bn = ['Month,Total return'];
    for (i = 0; i < N; i++) { st.push(first + (i < 4 ? 0 : Math.floor((i - 3) * 11))); cl.push(i === 2 ? first + 60 : i === 6 ? first + 95 : end + 1); v.push(0); }
    for (var m = first; m <= end; m++) { var z = g(), b = 0.0072 + 0.036 * z, base = 0.0076 + 0.030 * z; if (m > first) bn.push(iso(monthEnd(m)) + ',' + (b * 100).toFixed(2) + '%');
      for (i = 0; i < N; i++) { if (m < st[i] || m > cl[i]) continue; var flow = 0, fee = 0; if (m === st[i]) v[i] = Math.round(3e5 + rnd() * 25e5); else if (m === cl[i]) { flow = -v[i]; v[i] = 0; } else { flow = rnd() < 0.06 ? Math.round((rnd() - 0.35) * v[i] * 0.07) : 0; fee = v[i] * 0.01 / 12; v[i] = v[i] * (1 + base + 0.003 * g() + (i === 9 ? 0.001 : 0)) + flow - fee; }
        rows.push([iso(monthEnd(m)), 'A-' + (101 + i), v[i].toFixed(2), m === st[i] ? v[i].toFixed(2) : flow.toFixed(2), fee.toFixed(2), i === 9 ? 'No' : 'Yes', i === 9 ? 'Client chooses the holdings' : ''].join(',')); } }
    var text = rows.join('\n') + '\n';
    return { returns: text, bench: bn.join('\n') + '\n', benchName: 'Example Large Company Index', benchNote: 'The Example Large Company Index is made up for this example', fee: 0.01, asOf: endings(text, today).pick, today: today, firm: 'Example Advisers', strategy: 'Core Equity', color: '#1f4e79', minimum: '$250,000', dividends: 'yes', cover: 'all', left: '', feeKind: 'paid', contact: 'Example Advisers, 1 Example Street. This firm and its figures are made up.',
      about: 'Core Equity owns 30 to 40 large U.S. companies. We look for steady earnings, low debt and a fair price, and we usually hold a company for several years. Each client owns the shares directly, in an account in their own name.\n\nWe review every holding each quarter and sell when the reason for owning it no longer holds.', risks: 'The strategy owns stocks, which can fall sharply and stay down for years. It holds fewer companies than the index, so one bad result matters more', notes: '' };
  }
  return { mainTable: mainTable, benchTable: benchTable, still: still, build: build, endings: endings, benchmark: benchmark, benchColumns: benchColumns, source: source, layout: layout, label: label, preview: preview, pdf: pdf, notes: notes, findings: findings, body: body, reportHtml: reportHtml, snapshot: snapshot, readSnapshot: readSnapshot, csv: csv, sample: sample, brand: brand, periods: periods, PERIODS: PERIODS };
});
