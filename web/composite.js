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
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(require('./ingest.js'), require('./proof.js')); else root.OGComposite = factory(root.OGIngest, root.OGProof); })(typeof self !== 'undefined' ? self : this, function (I, P) {
  'use strict';
  var fail = function (m) { throw new P.ProofError(m); }, ym = function (m) { return Math.floor(m / 12) + '-' + ('0' + (m % 12 + 1)).slice(-2); }, monthEnd = function (m) { return Date.UTC(Math.floor(m / 12), m % 12 + 1, 0); };
  var MONEY = /value|balance|nav|asset|flow|fee|return|contrib|deposit|withdraw|distrib|gain|%/;
  function columns(head) {
    var low = head.map(function (h) { return h.toLowerCase(); }), f = function (re, not) { return low.findIndex(function (h) { return re.test(h) && !(not && not.test(h)); }); };
    return { date: Math.max(0, f(/date|month|quarter|period|as.?of/)), acct: f(/account|acct|client|portfolio/, MONEY), value: f(/value|balance|nav|asset/, /begin|start|open|prior|class|type/), net: f(/flow|net (contrib|deposit|addition)|money in or out/), into: f(/contrib|deposit|addition|inflow|money in\b/, /net |flows|or out/), out: f(/withdraw|distrib|redempt|outflow|money out/, /net |in or out/), fee: f(/fee/), inc: f(/includ|in composite/), why: f(/reason|why|note/) };
  }
  /** Is this a file of accounts, rather than one strategy's returns? */
  function looksLike(text) { try { var c = columns(P.table(text, 'returns', 2).head); return c.acct >= 0 && c.value >= 0; } catch (e) { return false; } }

  function read(text) {
    var t = P.table(text, 'accounts', 2), c = columns(t.head); if (c.acct < 0 || c.value < 0) fail('The accounts file needs a column named Account and one named Value.');
    if (c.net < 0 && c.into < 0 && c.out < 0) fail('Add a column named Flow with the money clients put in (positive) or took out (negative) each month, and 0 when there was none. Without it, deposits would look like gains.');
    var ds = P.days(t.rows.map(function (r) { return r[c.date]; }), 'accounts'), by = {}, order = [];
    var num = function (r, k, i, blank) { if (k < 0) return 0; var s = r[k]; if ((s == null || s === '' || /^[-\u2013\u2014]$/.test(s)) && blank) return 0; var v = I.cleanNum(s); if (!isFinite(v)) fail('Row ' + (i + 2) + ' has no readable number under ' + t.head[k] + '.'); return v; };
    t.rows.forEach(function (r, i) {
      var id = String(r[c.acct] || '').trim(); if (!id) fail('Row ' + (i + 2) + ' has no account.'); var k = '$' + id, d = new Date(ds[i]), m = d.getUTCFullYear() * 12 + d.getUTCMonth();
      if (!by[k]) { by[k] = { id: id, rows: {}, ms: [] }; order.push(k); } if (by[k].rows[m]) fail('Account ' + id + ' has two rows for ' + ym(m) + '. Use one row for each account and month.');
      var v = num(r, c.value, i), flow = c.net >= 0 ? num(r, c.net, i, true) : num(r, c.into, i, true) - Math.abs(num(r, c.out, i, true)), fee = Math.abs(num(r, c.fee, i, true)); if (v < 0) fail('Account ' + id + ' has a value below zero in ' + ym(m) + '.');
      by[k].rows[m] = { v: v, f: flow, fee: fee, inc: c.inc < 0 || !/^(n|no|false|0|exclude[d]?)$/i.test(String(r[c.inc] || '').trim()), why: c.why >= 0 ? String(r[c.why] || '').trim() : '' }; by[k].ms.push(m);
    });
    var A = order.map(function (k) { by[k].ms.sort(function (a, b) { return a - b; }); return by[k]; }), gaps = {}; A.forEach(function (a) { a.ms.forEach(function (m, i) { if (i) { var g = m - a.ms[i - 1]; gaps[g] = (gaps[g] || 0) + 1; } }); });
    var step = (gaps[3] || 0) > (gaps[1] || 0) ? 3 : 1; if (!gaps[step]) fail('The accounts file needs one row for each account and month, or each account and quarter.');
    A.forEach(function (a) { a.ms.forEach(function (m, i) { if (i && m - a.ms[i - 1] !== step && a.rows[a.ms[i - 1]].v > 0) fail('Account ' + a.id + ' has no row for ' + ym(a.ms[i - 1] + step) + '. Add it, or show a value of 0 for the ' + (step === 1 ? 'month' : 'quarter') + ' it closed.'); }); });
    return { accounts: A, step: step, hasFee: c.fee >= 0, unit: step === 1 ? 'month' : 'quarter' };
  }

  /** @param use (row) => whether this account and month belongs */
  function combine(F, use) {
    var M = {}, big = 0, odd = [], used = 0;
    F.accounts.forEach(function (a) { a.ms.forEach(function (m) {
      var p = a.rows[m - F.step], r = a.rows[m]; if (!p || !(p.v > 0) || !(r.v > 0) || !use(r)) return;
      var d = p.v + 0.5 * r.f, g = r.v - p.v - r.f; if (!(d > 0)) fail('Account ' + a.id + ' took out more than it held in ' + ym(m) + '. Check the value and the flow.');
      var x = M[m] = M[m] || { m: m, n: 0, d: 0, g: 0, fee: 0, end: 0 }; x.n++; x.d += d; x.g += g; x.fee += r.fee; x.end += r.v; used++;
      if (Math.abs(r.f) > 0.1 * p.v) big++; if (Math.abs((g + r.fee) / d) > 0.4) odd.push({ id: a.id, m: ym(m), r: (g + r.fee) / d });
    }); });
    var ms = Object.keys(M).map(Number).sort(function (a, b) { return a - b; }); if (!ms.length) return null;
    ms.forEach(function (m, i) { if (i && m - ms[i - 1] !== F.step) fail('No account held money for all of ' + ym(ms[i - 1] + F.step) + ', so the track record has a hole. Remove the earlier rows, or add the missing account.'); });
    var rows = ms.map(function (m) { var x = M[m]; return { m: ym(m), D: monthEnd(m), n: x.n, base: x.d, end: x.end, gross: (x.g + x.fee) / x.d, net: x.g / x.d }; });
    return { rows: rows, big: big, odd: odd, used: used };
  }

  /** -> {R: the returns in the shape /web/trackrecord.js uses, rows, members, all (every account, when some were left out), ...} */
  function build(text) {
    var F = read(text), out = combine(F, function (r) { return r.inc; }), left = 0; if (!out) fail('No account in the file has a full ' + F.unit + ' to measure. Each needs a value at the start and the end.');
    var shape = function (c) { return { D: c.rows.map(function (r) { return r.D; }), start: monthEnd(F.step === 1 ? mi(c.rows[0].m) - 1 : mi(c.rows[0].m) - 3), ppy: 12 / F.step, gross: c.rows.map(function (r) { return r.gross; }), net: F.hasFee ? c.rows.map(function (r) { return r.net; }) : null, bench: null }; }, mi = function (s) { return +s.slice(0, 4) * 12 + (+s.slice(5) - 1); };
    var members = F.accounts.map(function (a) {
      var on = a.ms.filter(function (m) { var p = a.rows[m - F.step], r = a.rows[m]; return p && p.v > 0 && r.v > 0; }), inn = on.filter(function (m) { return a.rows[m].inc; }), last = a.ms[a.ms.length - 1], end = out.rows[out.rows.length - 1].m, why = a.ms.map(function (m) { return a.rows[m].inc ? '' : a.rows[m].why; }).filter(Boolean)[0] || '';
      if (inn.length < on.length) left++;
      return { id: a.id, from: inn.length ? ym(inn[0]) : '', to: inn.length ? ym(inn[inn.length - 1]) : '', count: inn.length, closed: a.rows[last].v === 0 || ym(last) < end, left: on.length - inn.length, why: why };
    });
    out.R = shape(out); out.members = members; out.left = left; out.unit = F.unit; out.hasFee = F.hasFee; out.accounts = F.accounts.length; out.all = left ? shape(combine(F, function () { return true; })) : null; return out;
  }
  function membersCsv(c) { return ['account,first_' + c.unit + '_counted,last_' + c.unit + '_counted,' + c.unit + 's_counted,' + c.unit + 's_left_out,closed,reason_left_out'].concat(c.members.map(function (m) { return [q(m.id), m.from, m.to, m.count, m.left, m.closed ? 'yes' : 'no', q(m.why)].join(','); })).join('\n') + '\n'; }
  // Quoted, and never something a spreadsheet would run as a formula.
  function q(s) { s = String(s); if (/^[=+\-@\t]/.test(s)) s = "'" + s; return /[",\n']/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; }
  return { looksLike: looksLike, read: read, build: build, membersCsv: membersCsv, q: q };
});
