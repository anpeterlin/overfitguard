/* One track record from many client accounts (a composite).
 *
 * In: one row per account and month (or quarter): date, account, value at the end, money in or out, and optionally the
 * fee taken and an "Include" column. Out: the group's return for each month, weighted by size, before and after fees.
 *
 * Method, stated in every file we save: an account counts for a month when it held money at both the start and the end.
 * So it joins the month after it is funded and leaves with its last full month, and closed accounts stay in the past.
 * The group's return is total gain divided by total starting value plus half the money moved (Modified Dietz, with flows
 * taken as mid-month because the file has no exact dates). Runs in the browser. Tests: web/_parity/check_factsheet.mjs
 */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(require('./grid.js'), require('./proof.js')); else root.OGComposite = factory(root.OGGrid, root.OGProof); })(typeof self !== 'undefined' ? self : this, function (G, P) {
  'use strict';
  var fail = function (m) { throw new P.ProofError(m); }, ym = function (m) { return Math.floor(m / 12) + '-' + ('0' + (m % 12 + 1)).slice(-2); }, monthEnd = function (m) { return Date.UTC(Math.floor(m / 12), m % 12 + 1, 0); };
  var ROLES = [
    { key: 'when', label: 'Date', kind: 'date', need: true, first: 9, found: /./, re: /date|month|quarter|period|as.?of/, not: /value|flow|open|clos|return|to date/ },
    { key: 'account', label: 'Account', kind: 'text', show: true, first: 8, sure: true, never: /%|^-?[\d,]+\.\d+$/, re: /account|acct|client|portfolio/, not: /value|balance|nav|asset|flow|fee|return|contrib|deposit|withdraw|distrib|gain|%|type|owner|manager|open|clos|status/, prefer: [/(account|acct)\W*(no|num|number|#|id)/, /^(account|acct)$/, /account|acct/], avoid: [/name|title|description/] },
    { key: 'value', label: 'Value at the end', kind: 'money', need: true, re: /value|balance|nav\b|asset/, not: /\bbeg\b|begin|start|open|prior|previous|class|type|date|held away|flow|exclu/, prefer: [/end|clos/, /market|total/], help: 'It is what each account held at the end of the month.' },
    { key: 'begin', label: 'Value at the start', kind: 'money', re: /(\bbeg\b|begin|start|opening|prior (month|quarter|period)|previous (month|quarter|period)).*(value|balance|\bnav\b|assets?\b|\bmv\b)|^bmv$/, not: /date|flow|class|type|exclu|fee|%|percent|end|clos|gain|return/ },
    { key: 'flow', label: 'Net money in or out', kind: 'money', show: true, re: /flow|net (contrib|deposit|addition|transfer|activity|invest|money|adds?\b|new\b)|money in or out/, not: /date|cash flow yield/ },
    { key: 'into', label: 'Money in', kind: 'money', re: /contrib|deposit|addition|inflow|money in\b/, not: /net |date|or out/ }, { key: 'out', label: 'Money out', kind: 'money', re: /withdraw|distrib|redempt|outflow|money out/, not: /net |in or out|date/ },
    { key: 'tin', label: 'Transfers in', kind: 'money', re: /transfers? ?-?in\b|received|journal(ed)? in/, not: /date/ }, { key: 'tout', label: 'Transfers out', kind: 'money', re: /transfers? ?-?out\b|delivered|journal(ed)? out/, not: /date/ },
    { key: 'fee', label: 'Fee taken from the account', kind: 'money', re: /fee/, not: /rate|%|date|schedule|type/ }, { key: 'exc', label: 'Leave out?', kind: 'yes', first: 4, re: /exclu|leave out|left out/, not: /why|reason/ }, { key: 'inc', label: 'Include?', kind: 'yes', first: 4, re: /includ|composite|in strategy/, not: /why|reason|date/ }, { key: 'why', label: 'Reason for leaving out', kind: 'text', re: /reason|why|note/ }];
  var mi = function (d) { var x = new Date(d); return x.getUTCFullYear() * 12 + x.getUTCMonth(); };
  var YN = /^(y|n|x|yes|no|true|false|0|1|in|out|included?|excluded?)$/i;
  /** An account, a value and money in or out: rows of accounts, even when there is only one of them and a heading says \u201cNet\u201d. */
  function moves(text) { try { var g = columns(text), m = g.map; return m.account >= 0 && m.value >= 0 && !COUNTS.test(g.head[m.account]) && ['flow', 'into', 'out', 'tin', 'tout'].some(function (k) { return m[k] >= 0; }); } catch (e) { return false; } }
  var columns = function (text, map) { return G.read(text, ROLES, 'accounts', map); };
  /** Is this a file of accounts, rather than one strategy's returns? */
  function looksLike(text) { try { var g = G.read(text, ROLES, 'accounts'); return g.map.account >= 0 && g.map.value >= 0; } catch (e) { return false; } }

  /** One row a month, with how many accounts there were: a summary, not the accounts themselves. */
  var COUNTS = /accounts\b|portfolios\b|clients\b|\bcount\b|number|#|\bno\b/i;
  function once(ds) { var u = {}; return ds.every(function (d) { if (d === null || !isFinite(d)) return true; var again = u[d]; u[d] = 1; return !again; }); }
  function read(text, map) {
    var t = columns(text, map), w = G.whichDates(t.head, t.rows.map(function (r) { return r.c; }), map && map.when >= 0 ? map.when : undefined); if (w && w.how && w.c !== t.map.when) t = columns(text, Object.assign({}, map, { when: w.c })); if (w && !w.how && t.map.account >= 0) { var own = {}, vary = w.cols.filter(function (j) { return t.rows.some(function (r) { var k = j + '\n' + r.c[t.map.account], x = own[k]; own[k] = r.c[j]; return x !== undefined && x !== r.c[j]; }); }); if (vary.length === 1) { w.how = 'same'; w.c = vary[0]; w.used = t.head[w.c]; w.others = w.cols.filter(function (j) { return j !== w.c; }).map(function (j) { return t.head[j]; }); if (w.c !== t.map.when) t = columns(text, Object.assign({}, map, { when: w.c })); } }      // the day an account was opened is the same in all its rows
    t.days = w && w.how ? w : null;
    if (w && !w.how) { t.open = [{ key: 'when', label: 'Date', from: w.cols }]; t.map.when = -1; G.fail('Your accounts file has several columns of dates: ' + w.cols.map(function (j) { return '\u201c' + (t.head[j] || 'Column ' + (j + 1)) + '\u201d'; }).join(' and ') + '. Choose the one with the day of each value.', t); }
    var c = t.map; if (c.account < 0) G.fail('We couldn\u2019t find the Account column in the accounts file. Choose it below, or name the column \u201cAccount\u201d.', t);
    if (COUNTS.test(t.head[c.account]) && !/id\b|(number|no\.?|#)$/i.test(t.head[c.account].trim()) && t.rows.length > 2 && once(G.dates(t, 'when'))) G.fail('This file has one row for each date and says how many accounts there were. We need the returns themselves, in columns named Gross and Net, or a file with one row for each account and month.', t); if (['flow', 'into', 'out', 'tin', 'tout'].every(function (k) { return c[k] < 0; })) G.fail('Add a column named Flow with the money clients put in (positive) or took out (negative) each month, and 0 when there was none. Without it, deposits would look like gains.', t);
    // one strategy at a time: blending two would give a record of neither
    t.head.forEach(function (h, j) { if (!/composite|strategy|model|style|mandate/i.test(h) || /date|reason|why/i.test(h) || Object.keys(c).some(function (k) { return c[k] === j; })) return; var seen = {}; t.rows.forEach(function (r) { var v = (r.c[j] || '').trim(); if (v && !G.blank(v)) seen[v.toLowerCase()] = v; }); var names = Object.keys(seen).map(function (k) { return seen[k]; }); if (names.length > 1 && !names.every(function (n) { return YN.test(n); })) G.fail('The column \u201c' + h + '\u201d names more than one strategy: ' + names.slice(0, 4).join(', ') + '. Keep only the rows for one strategy.', t); });
    var ds = G.dates(t, 'when'), by = {}, order = [], NO = /^(n|no|false|0|out|excluded?)$/i, YES = /^(y|yes|x|true|1|in|included?)$/i, marks = c.inc < 0 ? [] : t.rows.map(function (r) { return G.cell(t, r, 'inc').trim(); }), only = marks.some(function (m) { return YES.test(m); }) && marks.every(function (m) { return !NO.test(m); });      // only the included ones are marked
    var num = function (r, k, blank) { if (c[k] < 0) return 0; var v = G.num(t, r, k, function (q, s) { G.fail('Line ' + r.line + ' of the accounts file has \u201c' + s + '\u201d under ' + t.head[c[k]] + ', which isn\u2019t a number.', t); }); if (v == null) { if (blank) return 0; G.fail('Line ' + r.line + ' of the accounts file has nothing under ' + t.head[c[k]] + '. Use 0 if the account closed.', t); } return v; };
    t.rows.forEach(function (r, i) {
      if (ds[i] === null || !isFinite(ds[i])) G.fail('Line ' + r.line + ' of the accounts file has a date we could not read: \u201c' + G.cell(t, r, 'when') + '\u201d.', t);
      var id = G.cell(t, r, 'account'); if (G.lostDigits(id)) G.fail('Excel shortened the account number on line ' + r.line + ' (' + id + '). Format that column as text and export the file again.', t); var k = '$' + id, d = new Date(ds[i]), m = d.getUTCFullYear() * 12 + d.getUTCMonth();
      if (!by[k]) { by[k] = { id: id, rows: {}, ms: [] }; order.push(k); } if (by[k].rows[m]) fail('Account ' + id + ' has two rows for ' + ym(m) + '. Use one row for each account and month.');
      var v = num(r, 'value'), flow = (c.flow >= 0 ? num(r, 'flow', true) : num(r, 'into', true) - Math.abs(num(r, 'out', true))) + num(r, 'tin', true) - Math.abs(num(r, 'tout', true)), fee = Math.abs(num(r, 'fee', true)); if (v < 0) fail('Account ' + id + ' has a value below zero in ' + ym(m) + '.');
      var mark = marks[i] || '', inn = (c.inc < 0 || (only ? YES.test(mark) : !NO.test(mark))) && !(c.exc >= 0 && YES.test(G.cell(t, r, 'exc')));
      var b = c.begin >= 0 ? G.num(t, r, 'begin', function () { }) : null; by[k].rows[m] = { v: v, b: b > 0 ? b : null, has: b != null && isFinite(b), f: flow, fee: fee, inc: inn, why: G.cell(t, r, 'why') }; by[k].ms.push(m);
    });
    // values taken in mid-month, after months that were valued at their ends
    var days = {}, part = null, mixed = null; t.rows.forEach(function (r, i) { var x = by['$' + G.cell(t, r, 'account')].rows[mi(ds[i])]; if (x.v > 0) (days[mi(ds[i])] = days[mi(ds[i])] || []).push(ds[i]); });
    var seen = Object.keys(days).map(Number).sort(function (a, b) { return a - b; }), top = seen.map(function (m) { return Math.max.apply(null, days[m]); }), low = seen.length ? Math.min.apply(null, days[seen[seen.length - 1]]) : 0, pace = seen.length > 1 && seen[1] - seen[0] === 3 ? 3 : 1;
    if (P.unfinished(top, pace)) { part = top[top.length - 1]; var out = seen[seen.length - 1]; order.forEach(function (k) { delete by[k].rows[out]; by[k].ms = by[k].ms.filter(function (m) { return m !== out; }); }); order = order.filter(function (k) { return by[k].ms.length; }); }
    else if (low !== top[top.length - 1] && P.unfinished(top.slice(0, -1).concat(low), pace)) mixed = low;
    var A = order.map(function (k) { by[k].ms.sort(function (a, b) { return a - b; }); return by[k]; }), gaps = {}; A.forEach(function (a) { a.ms.forEach(function (m, i) { if (i) { var g = m - a.ms[i - 1]; gaps[g] = (gaps[g] || 0) + 1; } }); });
    var step = (gaps[3] || 0) > (gaps[1] || 0) ? 3 : 1; if (!gaps[step]) fail('The accounts file needs one row for each account and month, or each account and quarter.');
    A.forEach(function (a) { a.ms.forEach(function (m, i) { if (i && m - a.ms[i - 1] !== step && a.rows[a.ms[i - 1]].v > 0) fail('Account ' + a.id + ' has no row for ' + ym(a.ms[i - 1] + step) + '. Add it, or show a value of 0 for the ' + (step === 1 ? 'month' : 'quarter') + ' it closed.'); }); });
    // every flow 0 while values jump: deposits may be missing, and they would look like gains
    var still = A.every(function (a) { return a.ms.every(function (m) { return !a.rows[m].f; }); }), most = null; if (still) A.forEach(function (a) { a.ms.forEach(function (m) { var p = a.rows[m - step], g = p && p.v > 0 && a.rows[m].v > 0 ? a.rows[m].v / p.v - 1 : 0; if (Math.abs(g) > (step === 1 ? 0.1 : 0.2) && (!most || Math.abs(g) > Math.abs(most.g))) most = { g: g, id: a.id, m: ym(m) }; }); });
    return { part: part, mixed: mixed, still: most, accounts: A, step: step, hasFee: c.fee >= 0, grid: t, unit: step === 1 ? 'month' : 'quarter' };
  }

  /** What an account held at the start of a month: its last value, or in its first month the opening value beside it. */
  function opens(F, a, m) { var p = a.rows[m - F.step]; return p ? p.v : a.rows[m].b || 0; }
  /** @param use (row) => whether this account and month belongs */
  function combine(F, use) {
    var M = {}, big = 0, odd = [], used = 0;
    F.accounts.forEach(function (a) { a.ms.forEach(function (m) {
      var v0 = opens(F, a, m), r = a.rows[m]; if (!(v0 > 0) || !(r.v > 0) || !use(r)) return;
      var d = v0 + 0.5 * r.f, g = r.v - v0 - r.f; if (!(d > 0)) fail('Account ' + a.id + ' took out more than it held in ' + ym(m) + '. Check the value and the flow.');
      var x = M[m] = M[m] || { m: m, n: 0, d: 0, g: 0, fee: 0, end: 0 }; x.n++; x.d += d; x.g += g; x.fee += r.fee; x.end += r.v; used++;
      if (Math.abs(r.f) > 0.1 * v0) big++; if (Math.abs((g + r.fee) / d) > 0.4) odd.push({ id: a.id, m: ym(m), r: (g + r.fee) / d });
    }); });
    var ms = Object.keys(M).map(Number).sort(function (a, b) { return a - b; }); if (!ms.length) return null;
    ms.forEach(function (m, i) { if (i && m - ms[i - 1] !== F.step) fail('No account held money for all of ' + ym(ms[i - 1] + F.step) + ', so the track record has a hole. Remove the earlier rows, or add the missing account.'); });
    var rows = ms.map(function (m) { var x = M[m]; return { m: ym(m), D: monthEnd(m), n: x.n, base: x.d, end: x.end, gross: (x.g + x.fee) / x.d, net: x.g / x.d }; });
    return { rows: rows, big: big, odd: odd, used: used };
  }

  /** -> {R: the returns in the shape /web/trackrecord.js uses, rows, members, all (every account, when some were left out), ...} */
  function build(text, map) {
    var F = read(text, map), out = combine(F, function (r) { return r.inc; }), left = 0; if (!out) fail('No account in the file has a full ' + F.unit + ' to measure. Each needs a value at the start and the end.');
    var shape = function (c) { return { D: c.rows.map(function (r) { return r.D; }), start: monthEnd(F.step === 1 ? mi(c.rows[0].m) - 1 : mi(c.rows[0].m) - 3), ppy: 12 / F.step, gross: c.rows.map(function (r) { return r.gross; }), net: F.hasFee ? c.rows.map(function (r) { return r.net; }) : null, bench: null }; }, mi = function (s) { return +s.slice(0, 4) * 12 + (+s.slice(5) - 1); };
    var members = F.accounts.map(function (a) {
      var on = a.ms.filter(function (m) { return opens(F, a, m) > 0 && a.rows[m].v > 0; }), inn = on.filter(function (m) { return a.rows[m].inc; }), last = a.ms[a.ms.length - 1], end = out.rows[out.rows.length - 1].m, why = a.ms.map(function (m) { return a.rows[m].inc ? '' : a.rows[m].why; }).filter(Boolean)[0] || '';
      if (inn.length < on.length) left++;
      return { id: a.id, from: inn.length ? ym(inn[0]) : '', to: inn.length ? ym(inn[inn.length - 1]) : '', count: inn.length, closed: a.rows[last].v === 0 || ym(last) < end, left: on.length - inn.length, why: why };
    });
    // opening values that aren't the closing values before them, and the first month when nothing says what it opened with
    var gap = [], first = F.accounts.reduce(function (n, a) { return Math.min(n, a.ms[0]); }, Infinity); F.accounts.forEach(function (a) { a.ms.forEach(function (m) { var p = a.rows[m - F.step], r = a.rows[m]; if (p && r.has && (p.v > 0 || r.b > 0) && Math.abs((r.b || 0) - p.v) > Math.max(1, p.v * 0.001)) gap.push({ id: a.id, m: ym(m), was: p.v, is: r.b || 0 }); }); }); out.gap = gap; var whole = left ? combine(F, function () { return true; }) : out; out.late = ym(first) < out.rows[0].m; out.first = out.late && whole.rows[0].m === out.rows[0].m ? { m: ym(first), D: monthEnd(first), steps: Math.round((mi(out.rows[0].m) - first) / F.step), begin: F.grid.map.begin >= 0 } : null;
    out.grid = F.grid; out.still = F.still; out.part = F.part; out.mixed = F.mixed; out.R = shape(out); out.members = members; out.left = left; out.unit = F.unit; out.hasFee = F.hasFee; out.accounts = F.accounts.length; out.all = left ? shape(combine(F, function () { return true; })) : null; return out;
  }
  function membersCsv(c) { return ['account,first_' + c.unit + '_counted,last_' + c.unit + '_counted,' + c.unit + 's_counted,' + c.unit + 's_left_out,closed,reason_left_out'].concat(c.members.map(function (m) { return [q(m.id), m.from, m.to, m.count, m.left, m.closed ? 'yes' : 'no', q(m.why)].join(','); })).join('\n') + '\n'; }
  // Quoted, and never something a spreadsheet would run as a formula.
  function q(s) { s = String(s); if (/^[=+\-@\t]/.test(s)) s = "'" + s; return /[",\n']/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  return { moves: moves, once: once, ROLES: ROLES, looksLike: looksLike, columns: columns, read: read, build: build, membersCsv: membersCsv, q: q };
});
