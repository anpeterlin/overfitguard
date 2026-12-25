/* Fee check: was every client charged what their agreement says?
 *
 * Works out each account's fee again from its value, its agreed rate or the firm's schedule, its household, and the days it
 * was open, then compares it with the fee charged and names the likely cause of any difference. The causes are the ones SEC
 * staff list in their November 2021 and June 2026 notices on fee calculations.
 * Pure. Runs in the browser; nothing is sent. Tests: web/_parity/check_feecheck.mjs
 */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(require('./ingest.js'), require('./proof.js'), require('./trackrecord.js'), require('./composite.js')); else root.OGFees = factory(root.OGIngest, root.OGProof, root.OGTrack, root.OGComposite); })(typeof self !== 'undefined' ? self : this, function (I, P, T, C) {
  'use strict';
  var DAY = 86400000, fail = function (m) { throw new P.ProofError(m); }, iso = function (d) { return new Date(d).toISOString().slice(0, 10); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var usd = function (x) { return (x < 0 ? '-$' : '$') + Math.abs(x).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }, usd0 = function (x) { return '$' + Math.round(Math.abs(x)).toLocaleString('en-US'); };
  var rateText = function (r) { return (r * 100).toFixed(3).replace(/0$/, '') + '%'; }, plural = function (n, w) { return n.toLocaleString('en-US') + ' ' + w + (n === 1 ? '' : 's'); };
  var key = function (s) { return String(s).trim().replace(/\s+/g, ' ').toUpperCase(); };

  // ---- reading ----
  function sheet(text, what) {
    var lines = String(text || '').split(/\r\n|\n|\r/), at = lines.slice(0, 25).findIndex(function (l) { return ['\t', ';', ','].some(function (d) { var c = I.splitLine(l, d).map(function (x) { return x.toLowerCase(); }); return c.length > 1 && c.some(function (x) { return /account|acct|client|portfolio/.test(x); }) && c.some(function (x) { return /fee|value|balance|rate|household|asset/.test(x) && !/account|acct/.test(x) || /account (value|fee|balance)/.test(x); }); }); });
    return P.table((at > 0 ? lines.slice(at) : lines).join('\n'), what, 1);
  }
  function columns(head) {
    var low = head.map(function (h) { return h.toLowerCase(); }), used = {}, f = function (re, not) { var i = low.findIndex(function (h, k) { return !used[k] && re.test(h) && !(not && not.test(h)); }); if (i >= 0) used[i] = 1; return i; };
    var c = {}; c.cust = f(/custod/, /name|fee/); c.opened = f(/open|start|incept/, /value|balance/); c.closed = f(/clos|terminat|\bend(ed)? date/, /value|balance|price/); c.house = f(/household|family|relationship|billing group/); c.excluded = f(/exclu|unbilled|non-?billable|unmanaged/); c.rate = f(/rate|bps|basis point|%|percent/, /return/); c.fee = f(/fee|charged|billed|amount due/, /date|schedule|type|method|value|asset|balance|basis/);
    c.value = f(/bill\w* (value|asset|balance)|fee basis|value billed/); if (c.value < 0) c.value = f(/value|balance|asset|aum/, /class|type/); c.acct = f(/account|acct/, /type|name/); if (c.acct < 0) c.acct = f(/account|acct|client|portfolio/, /type/); return c;
  }
  function numbers(t, k, what, allowBlank) {
    return t.rows.map(function (r, i) { var s = String(r[k] == null ? '' : r[k]).trim(); if (!s || /^[-\u2013\u2014]$|^n\/?a$/i.test(s)) { if (allowBlank) return null; s = 'x'; } var v = I.cleanNum(s); if (!isFinite(v)) fail('Row ' + (i + 2) + ' of the ' + what + ' file has no readable number under ' + t.head[k] + '.'); return v; });
  }
  /** Rates written as 1.00%, 1.00, 0.0100 or 100 bps. */
  function rates(t, k, what) {
    var v = numbers(t, k, what, true), signs = t.rows.some(function (r) { return /%/.test(r[k] || ''); }), a = v.filter(function (x) { return x; }).map(Math.abs).sort(function (x, y) { return x - y; }), mid = a[a.length >> 1] || 0, by = /bps|basis/i.test(t.head[k]) || (!signs && mid >= 10) ? 1e4 : !signs && mid > 0.05 ? 100 : 1;
    v = v.map(function (x) { return x == null ? null : x / by; }); v.forEach(function (x, i) { if (x != null && (x < 0 || x > 0.1)) fail('Row ' + (i + 2) + ' of the ' + what + ' file has a yearly rate of ' + rateText(x) + '. Check the ' + t.head[k] + ' column.'); }); return v;
  }
  function dates(t, k, what) { var c = t.rows.map(function (r) { return String(r[k] || '').trim(); }), go = function (df) { return c.map(function (x) { return x ? I.parseDay(x, df) : null; }); }, d = go(false), bad = function (x) { return x !== null && !isFinite(x); }; if (d.some(bad)) d = go(true); var i = d.findIndex(bad); if (i >= 0) fail('Row ' + (i + 2) + ' of the ' + what + ' file has a date we could not read: "' + c[i] + '".'); return d; }

  function readList(text, what, need) {
    var t = sheet(text, what), c = columns(t.head); if (c.acct < 0) fail('The ' + what + ' file needs a column named Account.'); need.forEach(function (n) { if (c[n[0]] < 0) fail('The ' + what + ' file needs a column named ' + n[1] + '.'); });
    var o = {}, order = [], g = { fee: c.fee >= 0 ? numbers(t, c.fee, what, true) : null, value: c.value >= 0 ? numbers(t, c.value, what, true) : null, cust: c.cust >= 0 ? numbers(t, c.cust, what, true) : null, excluded: c.excluded >= 0 ? numbers(t, c.excluded, what, true) : null, rate: c.rate >= 0 ? rates(t, c.rate, what) : null, opened: c.opened >= 0 ? dates(t, c.opened, what) : null, closed: c.closed >= 0 ? dates(t, c.closed, what) : null };
    if (g.fee) { var neg = g.fee.filter(function (x) { return x < 0; }).length, pos = g.fee.filter(function (x) { return x > 0; }).length; if (neg > pos) g.fee = g.fee.map(function (x) { return x == null ? null : -x; }); }      // exports often show a fee as money leaving the account
    t.rows.forEach(function (r, i) {
      var id = String(r[c.acct] || '').trim(); if (!id || /^(grand |sub ?)?totals?:?$/i.test(id)) return; var k = key(id), a = o[k]; if (!a) { a = o[k] = { id: id, fees: [], house: '' }; order.push(k); }
      if (g.fee && g.fee[i] != null) a.fees.push(g.fee[i]); ['value', 'cust', 'excluded', 'rate', 'opened', 'closed'].forEach(function (n) { if (g[n] && g[n][i] != null) a[n] = g[n][i]; }); if (c.house >= 0 && String(r[c.house] || '').trim()) a.house = String(r[c.house]).trim();
    });
    if (!order.length) fail('The ' + what + ' file has no accounts in it.'); return { by: o, order: order, col: c, head: t.head };
  }
  var readBilling = function (text) { return readList(text, 'billing', [['fee', 'Fee'], ['value', 'Value']]); }, readTerms = function (text) { return readList(text, 'agreements', []); };

  // ---- the firm's schedule ----
  /** @param s {tiers:[{upTo, rate}], method 'tiered'|'whole'} -> fee for a year on V */
  function yearly(s, V) {
    if (s.method === 'whole') { var t = s.tiers.filter(function (x) { return V <= x.upTo; })[0]; return V * t.rate; }
    var from = 0, f = 0; s.tiers.forEach(function (x) { if (V > from) f += (Math.min(V, x.upTo) - from) * x.rate; from = x.upTo; }); return f;
  }
  function checkSchedule(s) {
    if (!s || !s.tiers || !s.tiers.length) return null; var last = 0;
    s.tiers.forEach(function (x, i) { if (!(x.rate >= 0 && x.rate <= 0.1)) fail('Enter each rate in the schedule as a yearly percent, such as 1.00.'); if (!(x.upTo > last)) fail('The amounts in the schedule must go up from one line to the next.'); if (x.upTo === Infinity && i < s.tiers.length - 1) fail('Only the last line of the schedule can have an empty amount.'); last = x.upTo; });
    if (last !== Infinity) fail('Leave the amount empty on the last line of the schedule, so it covers everything above.'); return s;
  }

  // title, what to do, whether it repeats every period
  var CAUSE = {
    closed: ['Charged after the account closed', 'Refund it, and stop billing the account.', 0], twice: ['Charged twice', 'Refund one of the charges.', 0], refund: ['No refund for the days after closing', 'The client paid for days with no service. Refund them, whether or not they asked, if your agreement or brochure promises it.', 0],
    prorate: ['Charged for days before the account opened', 'Charge only for the days it was open.', 0], excluded: ['Assets that should be left out were billed', 'Take them out of the billed value.', 1], house: ['Family accounts were not added together', 'Combining them earns a lower rate. Link the accounts in your billing system.', 1],
    method: ['The rate steps were applied the wrong way', 'Check whether each rate covers only its own slice or the whole balance.', 1], standard: ['The standard rate was used, not the agreed one', 'Enter the rate from the signed agreement.', 1], stale: ['The value billed is not the custodian\u2019s value', 'Find out which is right, and for which date.', 0], period: ['The wrong length of time was billed', 'Check monthly, quarterly and yearly settings.', 1],
    decimal: ['A decimal point looks misplaced', 'Check the rate typed into your billing system.', 1], missed: ['Not charged', 'If the client pays no fee, enter a rate of 0. If not, this is income you missed.', 1], rate: ['A different rate was charged', 'Compare it with the signed agreement.', 1], unlisted: ['No agreement on your list', 'Find the signed agreement and add it to your list.', 0], unbilled: ['On your agreements list, but not in the billing file', 'Check whether it should have been charged.', 0], flat: ['A rate from the schedule was applied without its steps', 'Apply each step in the schedule.', 1]
  };

  /** @param a {billing, terms?, schedule?, minimum (yearly $, or 0), households, ppy 1|4|12, days 'period'|'365', from, to, tolerance} */
  function check(a) {
    var B = readBilling(a.billing), L = a.terms ? readTerms(a.terms) : null, S = checkSchedule(a.schedule), from = Date.parse(a.from), to = Date.parse(a.to), tol = a.tolerance > 0 ? a.tolerance : 1;
    if (!isFinite(from) || !isFinite(to)) fail('Enter the first and last day of the billing period.'); if (to <= from) fail('The last day of the billing period must come after the first.');
    var span = (to - from) / DAY + 1, want = 365 / a.ppy; if (Math.abs(span - want) > want * 0.1 + 1) fail('Those dates cover ' + span + ' days, which isn\u2019t ' + ({ 1: 'a year', 4: 'a quarter', 12: 'a month' })[a.ppy] + '. Check the dates or how often you bill.');
    var min = a.minimum > 0 ? a.minimum : 0, rows = [], houses = {};
    B.order.forEach(function (k) {
      var b = B.by[k], t = L && L.by[k], x = { id: b.id, k: k, value: b.value, fees: b.fees, cust: b.cust != null ? b.cust : t && t.cust };
      ['excluded', 'rate', 'opened', 'closed', 'house'].forEach(function (n) { x[n] = t && t[n] != null && t[n] !== '' ? t[n] : b[n]; }); x.excluded = Math.abs(x.excluded || 0); x.listed = !L || !!t;
      if (x.value == null) fail('Account ' + b.id + ' has no value.'); if (x.value < 0) fail('Account ' + b.id + ' has a value below zero.'); if (x.excluded > x.value) fail('Account ' + b.id + ' leaves out more than it holds.');
      if (x.rate == null && !S) fail(L ? 'Account ' + b.id + ' has no agreed rate. Add it to your agreements file, or enter your fee schedule.' : 'Enter your fee schedule, or add a column named Rate with each client\u2019s agreed rate.');
      if (x.opened != null && x.closed != null && x.closed < x.opened) fail('Account ' + b.id + ' closed before it opened.');
      x.base = x.value - x.excluded; x.charged = b.fees.reduce(function (s, v) { return s + v; }, 0); x.h = a.households && x.house ? 'h:' + key(x.house) : 'a:' + k; rows.push(x); var h = houses[x.h] = houses[x.h] || { base: 0, full: 0, n: 0 }; h.base += x.base; h.full += x.value; h.n++;
    });
    var part = function (x) { var s = x.opened != null ? Math.max(from, x.opened) : from, e = x.closed != null ? Math.min(to, x.closed) : to; return e < s ? 0 : (e - s) / DAY + 1; };
    var time = function (d, ppy) { return a.days === '365' ? d / 365 : d / span / (ppy || a.ppy); };
    var sched = function (base, total, s) { if (!(total > 0)) return 0; return Math.max(yearly(s || S, total), min) * base / total; };
    rows.forEach(function (x) {
      var H = houses[x.h], d = part(x), year = x.rate != null ? x.base * x.rate : sched(x.base, H.base); x.days = d; x.year = year; x.expected = year * time(d); x.right = x.base > 0 ? year / x.base : 0; x.diff = x.charged - x.expected; x.actual = x.base > 0 && d ? x.charged / time(d) / x.base : null;
      var lim = Math.max(tol, 0); x.ok = Math.abs(x.diff) <= lim + 1e-9; if (x.ok) return;
      var near = function (v) { return v != null && isFinite(v) && Math.abs(v - x.expected) > lim && Math.abs(x.charged - v) <= Math.max(0.02, lim * 0.5, Math.abs(v) * 0.0005); }, all = time(span), pays = x.fees.filter(function (v) { return v > 0; });
      var alt = { method: S && x.rate == null ? sched(x.base, H.base, { tiers: S.tiers, method: S.method === 'whole' ? 'tiered' : 'whole' }) * time(d) : null };
      x.cause = x.charged === 0 || Math.abs(x.charged) < 0.005 ? 'missed' : d === 0 ? 'closed' : pays.length > 1 && near(2 * x.expected) ? 'twice'
        : d < span && near(year * all) ? (x.closed != null && x.closed < to ? 'refund' : 'prorate') : near(2 * x.expected) ? 'twice'      // half a period looks like double: the dates decide
        : x.excluded && near((x.rate != null ? x.value * x.rate : sched(x.value, H.base + x.excluded)) * time(d)) || x.excluded && x.rate == null && (near(x.value * x.right * time(d)) || near(sched(x.value, H.full) * time(d))) ? 'excluded'
        : x.rate == null && H.n > 1 && near(sched(x.base, x.base) * time(d)) ? 'house'
        : near(alt.method) ? 'method' : x.rate != null && S && (near(sched(x.base, H.base) * time(d)) || near(sched(x.base, x.base) * time(d))) ? 'standard'
        : x.cust > 0 && Math.abs(x.cust - x.value) > x.value * 0.001 && near((x.rate != null ? x.cust * x.rate : sched(x.cust, H.base - x.base + x.cust)) * time(d)) ? 'stale'
        : [1, 4, 12].some(function (p) { return p !== a.ppy && near(year * d / span / p); }) ? 'period' : [10, 0.1, 100, 0.01].some(function (m) { return near(x.expected * m); }) ? 'decimal'
        : x.rate == null && S && S.tiers.length > 1 && S.tiers.some(function (t) { return near(x.base * t.rate * time(d)); }) ? 'flat' : 'rate';
    });
    // the value itself: only the custodian's figure can show it is out of date
    rows.forEach(function (x) { if (x.ok && x.cust > 0 && Math.abs(x.cust - x.value) > Math.max(1, x.cust * 0.01)) { x.off = (x.value - x.cust) * x.right * time(x.days); if (Math.abs(x.off) > tol) { x.ok = false; x.cause = 'stale'; x.diff = x.off; x.expected = x.charged - x.off; } } });
    var loose = []; if (L) { rows.forEach(function (x) { if (!x.listed) loose.push({ id: x.id, cause: 'unlisted' }); }); L.order.forEach(function (k) { var t = L.by[k]; if (B.by[k] || t.rate === 0 || t.closed != null && t.closed < from || t.opened != null && t.opened > to) return; var est = t.value > 0 && t.rate != null ? (t.value - Math.abs(t.excluded || 0)) * t.rate * time(part(t)) : null; loose.push({ id: t.id, cause: 'unbilled', est: est }); }); }
    var bad = rows.filter(function (x) { return !x.ok; }).sort(function (p, q) { return Math.abs(q.diff) - Math.abs(p.diff); }), g = {}; bad.concat(loose).forEach(function (x) { var c = g[x.cause] = g[x.cause] || { id: x.cause, title: CAUSE[x.cause][0], fix: CAUSE[x.cause][1], n: 0, over: 0, under: 0 }; c.n++; var d = x.diff != null ? x.diff : x.est ? -x.est : 0; if (d > 0) c.over += d; else c.under -= d; });
    var causes = Object.keys(g).map(function (k) { return g[k]; }).sort(function (p, q) { return q.over + q.under - p.over - p.under || q.n - p.n; }), sum = function (f) { return causes.reduce(f, 0); }, over = sum(function (s, c) { return s + c.over; }), under = sum(function (s, c) { return s + c.under; });
    var rep = sum(function (s, c) { return CAUSE[c.id][2] ? s + c.under : s; }) * a.ppy, notes = [];
    if (!L) notes.push('You didn\u2019t add an agreements list, so this shows only whether your billing file agrees with itself and your schedule. A list made from the signed agreements makes it a real test.');
    if (rows.every(function (x) { return x.cust == null; })) notes.push('There was no custodian value to compare, so out-of-date or wrong-day values would not show up.');
    if (!a.households && rows.some(function (x) { return x.house; })) notes.push('Your file names households, but you chose not to add family accounts together.'); if (a.households && !rows.some(function (x) { return x.house; }) && S) notes.push('No household column was found, so family accounts that earn a lower rate together would not show up.');
    if (rows.every(function (x) { return x.opened == null && x.closed == null; })) notes.push('There were no opening or closing dates, so missing refunds and part-period fees would not show up.');
    notes.push('Large deposits and withdrawals during the period were not adjusted for. If your agreement says fees change with them, check those accounts yourself.');
    return { a: a, rows: rows, bad: bad, loose: loose, causes: causes, over: over, under: under, missedYear: rep, billed: rows.reduce(function (s, x) { return s + x.charged; }, 0), expected: rows.reduce(function (s, x) { return s + x.expected; }, 0), value: rows.reduce(function (s, x) { return s + x.value; }, 0), schedule: S, minimum: min, span: span, notes: notes, terms: !!L, tolerance: tol, houses: Object.keys(houses).filter(function (h) { return houses[h].n > 1; }).length };
  }
  /** One plain sentence for an account. */
  function why(x) {
    var c = x.cause; if (c === 'unlisted') return 'Billed, but not on your agreements list.'; if (c === 'unbilled') return 'Not in the billing file.' + (x.est ? ' About ' + usd(x.est) + ' would be due.' : '');
    return CAUSE[c][0] + (c === 'rate' || c === 'standard' || c === 'decimal' ? ': ' + (x.actual == null ? '' : rateText(x.actual)) + ' a year, not ' + rateText(x.right) : c === 'excluded' ? ': ' + usd0(x.excluded) + ' should be left out' : c === 'stale' ? ': billed on ' + usd0(x.value) + ', custodian shows ' + usd0(x.cust) : c === 'refund' || c === 'closed' ? ': closed ' + iso(x.closed) : c === 'prorate' ? ': opened ' + iso(x.opened) : '') + '.';
  }

  // ---- output ----
  var tr = function (c, tag, left) { return '<tr>' + c.map(function (x, i) { return i ? '<' + (tag || 'td') + (left && left.indexOf(i) >= 0 ? '' : ' class="n"') + '>' + x + '</' + (tag || 'td') + '>' : '<th scope="' + (tag ? 'col' : 'row') + '">' + x + '</th>'; }).join('') + '</tr>'; }, tbl = function (h, rows, left) { return '<div class="tw"><table><thead>' + tr(h, 'th', left) + '</thead><tbody>' + rows.map(function (r) { return tr(r, null, left); }).join('') + '</tbody></table></div>'; };
  function summary(r) {
    var n = r.bad.length + r.loose.length, h = '<p class="v ' + (n ? 'bad' : 'good') + '">' + (n ? plural(n, 'account') + ' to look at, out of ' + r.rows.length.toLocaleString('en-US') : 'All ' + plural(r.rows.length, 'fee') + ' match') + '</p>';
    if (r.over) h += '<p><b>' + usd(r.over) + ' charged too much.</b> Clients may be owed this.</p>'; if (r.under) h += '<p><b>' + usd(r.under) + ' charged too little.</b>' + (r.missedYear > 1 ? ' If these mistakes repeat, that is about ' + usd0(r.missedYear) + ' a year in fees you agreed but didn\u2019t collect.' : '') + '</p>';
    if (r.causes.length) h += '<h3>What went wrong</h3>' + tbl(['Cause', 'Accounts', 'Too much', 'Too little'], r.causes.map(function (c) { return ['<b>' + esc(c.title) + '</b><br>' + esc(c.fix), c.n, c.over ? usd(c.over) : '\u2013', c.under ? usd(c.under) : '\u2013']; }));
    return h;
  }
  function accounts(r, max) { var l = r.bad.concat(r.loose), s = l.slice(0, max || l.length); return s.length ? tbl(['Account', 'Charged', 'Should be', 'Difference'], s.map(function (x) { return ['<b>' + esc(x.id) + '</b><br>' + esc(why(x)), x.charged == null ? '\u2013' : usd(x.charged), x.expected == null ? '\u2013' : usd(x.expected), x.diff == null ? '\u2013' : (x.diff > 0 ? '+' : '') + usd(x.diff)]; })) + (s.length < l.length ? '<p class="m">And ' + (l.length - s.length) + ' more, in the saved record.</p>' : '') : ''; }
  function settings(r) { var a = r.a, s = r.schedule, last = 0; return '<ul><li>Period: ' + esc(a.from) + ' to ' + esc(a.to) + ', billed ' + ({ 1: 'yearly', 4: 'quarterly', 12: 'monthly' })[a.ppy] + '. ' + (a.days === '365' ? 'Fees are counted by the day, over 365.' : 'Part periods are counted by the day.') + '</li>' + (s ? '<li>Standard schedule: ' + s.tiers.map(function (t) { var x = (t.upTo === Infinity ? 'above ' + usd0(last) : usd0(last) + ' to ' + usd0(t.upTo)) + ', ' + rateText(t.rate); last = t.upTo; return x; }).join('; ') + '. ' + (s.method === 'whole' ? 'The rate reached applies to the whole balance.' : 'Each rate applies to its own slice.') + '</li>' : '<li>Every account has its own agreed rate.</li>') + '<li>' + (a.households ? 'Family accounts are added together to set the rate (' + plural(r.houses, 'family') .replace('familys', 'families') + ').' : 'Family accounts are not added together.') + '</li>' + (r.minimum ? '<li>Smallest yearly fee: ' + usd(r.minimum) + ' for each client.</li>' : '') + '<li>Differences of ' + usd(r.tolerance) + ' or less are ignored.</li></ul>'; }
  function body(r, m) {
    var h = '<p class="k">Fee check' + (m.sample ? ' &middot; example with made-up data' : '') + '</p><h2>' + esc(m.firm || 'Client fees') + '</h2><p class="m">' + esc(r.a.from) + ' to ' + esc(r.a.to) + ' &middot; Prepared ' + esc(m.prepared) + '</p>' + summary(r);
    if (r.bad.length + r.loose.length) h += '<h3>Accounts to look at</h3>' + accounts(r, m.full ? 0 : 12); h += '<h3>What this check could not see</h3><ul>' + r.notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul>';
    h += '<p><b>Before you refund or bill anyone,</b> read the client\u2019s agreement. It decides what is owed, and whether you may collect a missed fee later.</p>';
    if (!m.full) return h;
    h += '<h3>What was tested</h3><p>' + plural(r.rows.length, 'account') + ' holding ' + usd0(r.value) + '. Fees charged: ' + usd(r.billed) + '. Fees worked out again: ' + usd(r.expected) + '.</p>' + settings(r) + '<p>Each fee was worked out from the billed value, less anything left out, times the agreed or schedule rate, for the days the account was open.</p>';
    h += '<h3>What changed since the last check</h3>' + (m.previous ? T.changes(m.previous, snapshot(r, m)) : '<p>No earlier record was added, so there is nothing to compare.</p>');
    h += '<h3>What we did about it</h3><p class="m">Fill in by hand or on screen before you file this.</p>' + (r.causes.length ? tbl(['Problem', 'Action taken', 'Date', 'By'], r.causes.map(function (c) { return [esc(c.title), '&nbsp;', '', '']; }), [1, 2, 3]) : '<p>Nothing to correct.</p>');
    h += '<h3>Every account</h3>' + tbl(['Account', 'Value', 'Rate a year', 'Should be', 'Charged', ''], r.rows.map(function (x) { return [esc(x.id), usd(x.value), x.days ? rateText(x.right) : '\u2013', usd(x.expected), usd(x.charged), x.ok ? 'Matches' : 'See above']; }));
    h += '<h3>Files</h3>' + m.files.map(function (f) { return '<p class="f"><b>' + esc(f.role) + ':</b> ' + esc(f.name) + '<br><code>' + esc(f.sha256) + '</code></p>'; }).join('');
    return h + '<h3>Limits</h3><p>The files and rates came from the firm. Nobody else has confirmed them. This checks arithmetic. It doesn\u2019t check whether the fees are fair, disclosed properly or allowed. It is not an audit or an attestation by an accountant.</p><p><b>It is not a substitute for the advice of an attorney.</b></p><div class="s"><p>Tested by</p><p>Reviewed by</p><p>Date</p></div>';
  }
  function snapshot(r, m) { var a = r.a; return { v: 1, kind: 'fees', strategy: m.firm || '', prepared: m.prepared, rows: [['Period', a.from + ' to ' + a.to], ['Accounts tested', String(r.rows.length)], ['Fees charged', usd(r.billed)], ['Accounts to look at', String(r.bad.length + r.loose.length)], ['Charged too much', usd(r.over)], ['Charged too little', usd(r.under)]], fixes: r.causes.map(function (c) { return c.title; }), file: (m.files[0] || {}).sha256 || '', settings: { firm: m.firm || '', ppy: a.ppy, days: a.days, households: !!a.households, minimum: r.minimum, tolerance: r.tolerance, schedule: r.schedule ? { method: r.schedule.method, tiers: r.schedule.tiers.map(function (t) { return [t.upTo === Infinity ? null : t.upTo, t.rate]; }) } : null } }; }
  function readSnapshot(text) { var g = /<script type="application\/json" id="support-file">([^<]*)<\/script>/.exec(String(text)), s = null; try { s = JSON.parse(g[1].replace(/\\u003c/g, '<')); } catch (e) { s = null; } if (!s || s.v !== 1 || s.kind !== 'fees' || !Array.isArray(s.rows) || !Array.isArray(s.fixes) || !s.settings) fail('That is not a fee check record saved from this page.'); return s; }
  function reportHtml(r, m) { return P.wrap((m.firm || 'Client fees') + ' - fee check ' + r.a.to, body(r, m), m.full ? snapshot(r, m) : null, 'overfitguard.com/fee-check'); }
  function csv(r) { var n = function (x) { return x == null ? '' : x.toFixed(2); }; return ['account,household,value,left_out,yearly_rate_pct,should_be,charged,difference,reason'].concat(r.rows.map(function (x) { return [C.q(x.id), C.q(x.house || ''), n(x.value), n(x.excluded), (x.right * 100).toFixed(4), n(x.expected), n(x.charged), n(x.ok ? 0 : x.diff), C.q(x.ok ? '' : why(x))].join(','); }), r.loose.filter(function (x) { return x.cause === 'unbilled'; }).map(function (x) { return [C.q(x.id), '', '', '', '', n(x.est), '', '', C.q(why(x))].join(','); })).join('\n') + '\n'; }

  /** A made-up firm with 60 accounts and one of each common mistake. */
  function sample(today) {
    var t = new Date(Date.parse(today)), q = Math.floor(t.getUTCMonth() / 3), from = Date.UTC(t.getUTCFullYear(), q * 3 - 3, 1), to = Date.UTC(t.getUTCFullYear(), q * 3, 0), span = (to - from) / DAY + 1, seed = 11, rnd = function () { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
    var S = { method: 'tiered', tiers: [{ upTo: 1e6, rate: 0.01 }, { upTo: 3e6, rate: 0.008 }, { upTo: Infinity, rate: 0.006 }] }, N = 60, acc = [], hh = {}, i;
    for (i = 0; i < N; i++) { var a = { id: 'C-' + (1001 + i), v: Math.round((2e5 + rnd() * rnd() * 28e5) * 100) / 100, h: i < 12 ? 'Family ' + (1 + (i >> 1)) : '', r: i % 9 === 4 ? 0.0075 : null, x: i === 20 ? 180000 : 0, o: null, c: null }; if (i === 25) a.c = from + 30 * DAY; if (i === 30) a.o = from + 45 * DAY; if (i === 35) a.c = from - 20 * DAY; if (i === 20) a.v += 180000; acc.push(a); hh[a.h || a.id] = (hh[a.h || a.id] || 0) + a.v - a.x; }
    var fee = function (a, o) { o = o || {}; var base = a.v - (o.full ? 0 : a.x), tot = o.alone ? base : hh[a.h || a.id] + (o.full ? a.x : 0), y = a.r != null && !o.std ? base * a.r : yearly(S, tot) * base / tot, s = a.o && !o.whole ? a.o : from, e = a.c && !o.whole ? a.c : to; return Math.round(y / 4 * Math.max(0, (e - s) / DAY + 1) / span * 100) / 100; };
    var bill = ['Account,Value,Fee,Custodian value'], terms = ['Account,Household,Agreed rate,Excluded,Opened,Closed'], d = function (x) { return x ? iso(x) : ''; };
    acc.forEach(function (a, i) { var f = i === 2 || i === 3 ? fee(a, { alone: 1 }) : i === 13 ? fee(a, { std: 1 }) : i === 20 ? fee(a, { full: 1 }) : i === 25 || i === 30 || i === 35 ? fee(a, { whole: 1 }) : i === 40 ? fee(a) * 0.8 : i === 45 ? 0 : fee(a); bill.push([a.id, a.v.toFixed(2), f.toFixed(2), (i === 50 ? a.v * 0.93 : a.v).toFixed(2)].join(',')); if (i === 48) bill.push([a.id, a.v.toFixed(2), f.toFixed(2), a.v.toFixed(2)].join(',')); terms.push([a.id, a.h, a.r != null ? (a.r * 100).toFixed(2) + '%' : '', a.x || '', d(a.o), d(a.c)].join(',')); }); terms.push('C-1061,,1.00%,,,');
    return { billing: bill.join('\n') + '\n', terms: terms.join('\n') + '\n', schedule: S, minimum: 0, households: true, ppy: 4, days: 'period', from: iso(from), to: iso(to), tolerance: 1, firm: 'Example Advisers' };
  }
  return { check: check, readBilling: readBilling, readTerms: readTerms, yearly: yearly, why: why, body: body, reportHtml: reportHtml, snapshot: snapshot, readSnapshot: readSnapshot, csv: csv, sample: sample, CAUSE: CAUSE };
});
