/* Fee billing: from account values and agreements to the period's fees, client bills and the custodian's list.
 *
 * The fees themselves are worked out in feecheck.js, so billing and checking can never disagree. This file adds what a bill
 * run needs: which account pays, corrections for accounts that opened or closed last period, bills that show the formula, the
 * assets and the period (what state custody rules ask for), and the list of amounts for the custodian.
 * Pure. Runs in the browser; nothing is sent. Tests: web/_parity/check_feebill.mjs
 */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(require('./feecheck.js'), require('./proof.js'), require('./sheetdraw.js'), require('./composite.js'), require('./trackrecord.js')); else root.OGBill = factory(root.OGFees, root.OGProof, root.OGDraw, root.OGComposite, root.OGTrack); })(typeof self !== 'undefined' ? self : this, function (F, P, D, C, T) {
  'use strict';
  var DAY = 86400000, usd = F.usd, usd0 = F.usd0, rate = F.plainRate, cents = function (x) { return Math.round((x + (x < 0 ? -1e-9 : 1e-9)) * 100) / 100; }, iso = function (d) { return new Date(d).toISOString().slice(0, 10); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var nice = function (s) { return new Date(s + 'T00:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long', day: 'numeric' }); }, plural = function (n, w) { return n.toLocaleString('en-US') + ' ' + w + (n === 1 ? '' : 's'); };

  /** @param a the same settings as OGFees.check, with a.billing = the account values. -> {r, bills, lines, total, ...} */
  function run(a) {
    var r = F.check(Object.assign({}, a, { mode: 'bill' })), adj = {}, last = a.previous, start = a.basis === 'start', find = {}; r.rows.forEach(function (x) { find[x.k] = x; }); r.adjusted = 0;
    // Fees charged at the start of a period can't know who will open or close during it. Put that right on the next bill.
    if (start && last && last.from && last.to && r.list) {
      var f0 = Date.parse(last.from), t0 = Date.parse(last.to), span0 = (t0 - f0) / DAY + 1, gap = (Date.parse(a.from) - t0) / DAY; if (gap === 1) r.list.list.forEach(function (t) {
        var k = r.key(t.id), p = last.accounts && last.accounts[k], x = find[k], v = 0, why = '';
        if (t.closed != null && t.closed >= f0 && t.closed < t0 && p && p[2] > 0) { v = -cents(p[2] * (t0 - t.closed) / DAY / span0); why = 'Refund for ' + iso(t.closed + DAY) + ' to ' + last.to + ', after the account closed'; }
        else if (t.opened != null && t.opened > f0 && t.opened <= t0 && !p && x) { v = cents(x.base * x.right * ((t0 - t.opened) / DAY + 1) / (a.days === '365' ? 365 : span0 * a.ppy)); why = 'Fee for ' + iso(t.opened) + ' to ' + last.to + ', after the account opened'; }
        if (v) { adj[k] = { id: t.id, amount: v, why: why, t: t }; r.adjusted++; }
      });
    }
    // one bill for each family, or for each account that has none
    var bills = [], by = {}; var add = function (x, t) { var fam = a.households && (x || t).house, b = fam ? 'h:' + String(fam).trim().toUpperCase() : 'a:' + (x ? x.k : r.key(t.id)); if (!by[b]) { by[b] = { name: '', family: fam ? String(fam).trim() : '', items: [], adj: [], total: 0 }; bills.push(by[b]); } if (!by[b].name && (x || t).client) by[b].name = (x || t).client; return by[b]; };
    r.rows.forEach(function (x) { var b = add(x); b.items.push(x); b.total += x.charged; }); Object.keys(adj).forEach(function (k) { var b = add(find[k], adj[k].t); b.adj.push(adj[k]); b.total += adj[k].amount; }); bills.forEach(function (b) { b.total = cents(b.total); b.title = b.name || b.family || 'Account ' + (b.items[0] || b.adj[0]).id; });
    // what each account pays
    var pay = {}, order = [], problems = [], put = function (id, k, v) { if (!pay[k]) { pay[k] = { id: id, k: k, amount: 0 }; order.push(k); } pay[k].amount += v; };
    r.rows.forEach(function (x) { var to = x; if (x.payer && r.key(x.payer) !== x.k) { to = find[r.key(x.payer)]; if (!to) { problems.push({ id: x.id, text: 'It should be paid by account ' + x.payer + ', which isn\u2019t in your values file. We charged ' + x.id + ' itself.' }); to = x; } } x.paid = to.id; put(to.id, to.k, x.charged); });
    Object.keys(adj).forEach(function (k) { put(adj[k].id, k, adj[k].amount); }); var lines = order.map(function (k) { pay[k].amount = cents(pay[k].amount); return pay[k]; }).filter(function (l) { return l.amount !== 0; });
    lines.forEach(function (l) { var x = find[l.k]; if (l.amount > 0 && x && l.amount > Math.max(0, x.value) + 0.005) problems.push({ id: l.id, text: 'The amount to take, ' + usd(l.amount) + ', is more than the account holds.' }); if (l.amount < 0) problems.push({ id: l.id, text: 'It is owed ' + usd(-l.amount) + '. Pay it separately. It isn\u2019t in the list of amounts to take.' }); });
    r.loose.forEach(function (x) { problems.push({ id: x.id, text: x.cause === 'unread' ? 'Not billed. ' + x.issue : x.cause === 'unbilled' ? 'On your agreements list, but not in the values file, so it wasn\u2019t billed.' : F.why(x) }); });
    // big moves since last time are the ones worth a second look
    if (last && last.accounts) { r.rows.forEach(function (x) { var p = last.accounts[x.k]; if (p && p[2] > 0 && x.days === r.span && Math.abs(x.charged / p[2] - 1) > 0.25 && Math.abs(x.charged - p[2]) > 50) problems.push({ id: x.id, text: 'The fee went from ' + usd(p[2]) + ' to ' + usd(x.charged) + '. Check the value and the rate.' }); }); r.moves.forEach(function (m) { problems.push({ id: m.id, text: m.text }); }); }
    return { a: a, r: r, bills: bills, lines: lines, problems: problems, total: cents(lines.reduce(function (s, l) { return s + l.amount; }, 0)), take: cents(lines.reduce(function (s, l) { return s + Math.max(0, l.amount); }, 0)), owed: cents(lines.reduce(function (s, l) { return s + Math.max(0, -l.amount); }, 0)) };
  }

  // ---- for the custodian and the books ----
  /** @param plain two columns, no headings and no signs, as custodians' import pages usually ask */
  function custodianCsv(b, plain) { return (plain ? [] : ['account,amount']).concat(b.lines.filter(function (l) { return l.amount > 0; }).map(function (l) { return C.q(plain ? l.id.replace(/[^0-9A-Za-z]/g, '') : l.id) + ',' + l.amount.toFixed(2); })).join('\n') + '\n'; }
  function registerCsv(b) { var n = function (x) { return x == null ? '' : x.toFixed(2); }; return ['bill,account,value,left_out,yearly_rate_pct,days,fee,paid_from'].concat([].concat.apply([], b.bills.map(function (q) { return q.items.map(function (x) { return [C.q(q.title), C.q(x.id), n(x.value), n(x.excluded), (x.right * 100).toFixed(4), x.days, n(x.charged), C.q(x.paid)].join(','); }).concat(q.adj.map(function (d) { return [C.q(q.title), C.q(d.id), '', '', '', '', n(d.amount), C.q(d.why)].join(','); })); }))).join('\n') + '\n'; }

  /** The formula in words, from the settings that were used. */
  function formula(b, q) {
    var a = b.a, r = b.r, o = [], every = { 1: 'year', 4: 'quarter', 12: 'month' }[a.ppy], val = { start: 'opening', average: 'average' }[a.basis] || 'closing', full = r.span;
    o.push('Fee = value charged on \u00d7 yearly rate ' + (a.days === '365' ? '\u00d7 days \u00f7 365' : a.ppy === 1 ? '' : '\u00f7 ' + a.ppy) + '. The value is the ' + val + ' value for the ' + every + (q.items.some(function (x) { return x.excluded; }) ? ', less assets your agreement leaves out' : '') + '.');
    if (a.days !== '365' && q.items.some(function (x) { return x.days !== full; })) o.push('An account open for part of the ' + every + ' pays for the days it was open, out of ' + full + '.');
    var S = q.items.map(function (x) { return x.rate == null ? x.S : null; }).filter(Boolean).filter(function (s, i, l) { return l.indexOf(s) === i; }); S.forEach(function (s) { var total = q.items.filter(function (x) { return x.S === s || q.family; }).reduce(function (t, x) { return t + x.base; }, 0), from = 0, parts = s.tiers.map(function (t) { var lo = from; from = t.upTo; return total > lo || s.method === 'whole' ? (t.upTo === Infinity ? lo ? 'above ' + usd0(lo) : 'all assets' : 'up to ' + usd0(t.upTo)) + ' ' + rate(t.rate) : null; }).filter(Boolean); o.push('Yearly rates' + (s.name ? ' (' + s.name + ')' : '') + ': ' + parts.join(', ') + '. ' + (s.tiers.length < 2 ? '' : s.method === 'whole' ? 'The rate for the total applies to all of it.' : 'Each rate applies to its own part.') + (q.family && q.items.length > 1 ? ' Your family\u2019s accounts are added together, which gives the rate shown.' : '')); });
    if (r.minimum && q.items.some(function (x) { return x.rate !== 0; })) o.push('The smallest fee is ' + usd(r.minimum) + ' a year.'); if (q.items.some(function (x) { return x.reduced; })) o.push('Cash or bonds in the agreement pay ' + rate(a.lowRate) + ' a year.'); if (q.items.some(function (x) { return x.flow; })) o.push('Fees are adjusted by the day for large deposits and withdrawals.'); return o;
  }
  var INK = '#1b2430', SOFT = '#56616d', LINE = '#d3dae0', L = 54, R = 558;
  /** Bills as pages for the PDF, one client after another. m = {firm, contact, color, custodian, prepared, note, sample} */
  function layout(b, m, only) {
    var pages = [], col = m.color || '#1f4e79', list = only || b.bills.filter(function (q) { return q.total !== 0 || q.items.some(function (x) { return x.charged; }); });
    list.forEach(function (q) {
      var mine = [], pg, y, text = function (x, yy, s, size, o) { o = o || {}; if (s !== '') pg.push({ t: 't', x: x, y: yy, s: String(s), size: size, b: !!o.b, c: o.c || INK, a: o.a || 'l', rot: o.rot }); }, rule = function (yy, w) { pg.push({ t: 'l', p: [[L, yy], [R, yy]], w: w || 0.6, c: LINE }); }, X = [292, 368, 430, 478, R], fit = function (s, size, w, bold) { s = String(s); while (s && D.width(s, size, bold) > w) s = s.slice(0, -1); return s; };
      var page = function () { pg = []; mine.push(pg); pages.push(pg); if (m.mark) text(D.W / 2 + 22, D.H / 2 + 30, m.mark, 96, { b: 1, c: '#e9edf0', a: 'm', rot: 52 }); pg.push({ t: 'r', x: 0, y: 0, w: D.W, h: 6, c: col }); text(L, 48, fit(m.firm || '', 13, 300, 1), 13, { b: 1 }); text(R, 48, 'Advisory fee', 13, { b: 1, a: 'r', c: col }); y = 48; };
      var heads = function () { ['Value', 'Left out', 'Rate a year', 'Days', 'Fee'].forEach(function (h, i) { text(X[i], y, h, 8.5, { c: SOFT, a: 'r' }); }); text(L, y, 'Account', 8.5, { c: SOFT }); rule(y + 5, 0.9); y += 20; };
      page(); y = 92; D.wrap(q.title, 15, 330, 1).slice(0, 2).forEach(function (l) { text(L, y, l, 15, { b: 1 }); y += 19; }); y += 4; [['Period', nice(b.a.from) + ' to ' + nice(b.a.to)], ['Date', nice(m.prepared)]].concat(m.custodian ? [['Taken by', m.custodian]] : []).forEach(function (f) { text(L, y, f[0], 9.5, { c: SOFT }); text(L + 62, y, fit(f[1], 9.5, 430), 9.5); y += 15; });
      y += 16; heads(); q.items.forEach(function (x) { if (y > 690) { page(); y = 84; heads(); } text(L, y, fit(x.id, 9.5, 140), 9.5); [usd(x.value), x.excluded ? usd(x.excluded) : '\u2013', x.days ? rate(x.right) : '\u2013', x.days, usd(x.charged)].forEach(function (v, i) { text(X[i], y, v, 9.5, { a: 'r' }); }); rule(y + 6); y += 18; });
      q.adj.forEach(function (d) { if (y > 690) { page(); y = 84; } text(L, y, fit(d.id + ': ' + d.why, 9.5, 430), 9.5); text(R, y, usd(d.amount), 9.5, { a: 'r' }); rule(y + 6); y += 18; }); if (y > 600) { page(); y = 84; }
      y += 6; text(L, y, q.total < 0 ? 'Total owed to you' : 'Total fee', 11.5, { b: 1 }); text(R, y, usd(Math.abs(q.total)), 11.5, { b: 1, a: 'r' }); y += 30;
      text(L, y, 'How we worked it out', 10.5, { b: 1, c: col }); y += 16; formula(b, q).forEach(function (s) { D.wrap(s, 9.5, 504).forEach(function (l) { text(L, y, l, 9.5); y += 13; }); y += 4; }); y += 10;
      var from = q.items.map(function (x) { return x.paid; }).filter(function (v, i, l) { return l.indexOf(v) === i; }), pays = q.total > 0 ? 'This fee will be taken from ' + (from.length === 1 ? 'account ' + from[0] : 'the accounts shown') + ', as you authorized. Please compare it with the statement from your custodian.' : ''; [pays, m.note || ''].filter(Boolean).forEach(function (s) { D.wrap(s, 9.5, 504).slice(0, 10).forEach(function (l) { text(L, y, l, 9.5); y += 13; }); y += 6; });
      mine.forEach(function (p, i) { pg = p; rule(742); text(L, 755, fit(m.contact || '', 8.5, 400), 8.5, { c: SOFT }); text(R, 755, 'Page ' + (i + 1) + ' of ' + mine.length, 8.5, { c: SOFT, a: 'r' }); });
    }); return pages;
  }
  function pdf(b, m) { var p = layout(b, m); return p.length ? D.pdf(p, { title: 'Advisory fee bills, ' + b.a.from + ' to ' + b.a.to, author: m.firm || '' }, null) : null; }
  function preview(b, m) { var q = b.bills.slice().sort(function (x, y) { return y.items.length + y.adj.length - x.items.length - x.adj.length || y.total - x.total; })[0]; return q ? layout(b, m, [q]).slice(0, 1).map(function (p) { return D.svg(p, 'The bill for ' + q.title + ': ' + usd(q.total), null); }).join('') : ''; }

  // ---- on screen and in the record ----
  var tr = function (c, tag) { return '<tr>' + c.map(function (x, i) { return i ? '<' + (tag || 'td') + ' class="n">' + x + '</' + (tag || 'td') + '>' : '<th scope="' + (tag ? 'col' : 'row') + '">' + x + '</th>'; }).join('') + '</tr>'; }, tbl = function (h, rows) { return '<div class="tw"><table><thead>' + tr(h, 'th') + '</thead><tbody>' + rows.map(function (x) { return tr(x); }).join('') + '</tbody></table></div>'; };
  function body(b, m) {
    var r = b.r, max = m.full ? 1e9 : 8, h = '<p class="k">Fee billing' + (m.sample ? ' &middot; example with made-up data' : '') + '</p><h2>' + esc(m.firm || 'Client fees') + '</h2><p class="m">' + esc(b.a.from) + ' to ' + esc(b.a.to) + ' &middot; Prepared ' + esc(m.prepared) + '</p><p class="v good">' + usd(b.take) + ' to collect from ' + plural(b.lines.filter(function (l) { return l.amount > 0; }).length, 'account') + '</p>';
    h += '<p>' + plural(b.bills.length, 'bill') + ' for ' + plural(r.rows.length, 'account') + ' holding ' + usd0(r.value) + '.' + (b.owed ? ' You owe ' + usd(b.owed) + ' in refunds.' : '') + (r.adjusted ? ' ' + plural(r.adjusted, 'correction') + ' for accounts that opened or closed last period ' + (r.adjusted === 1 ? 'is' : 'are') + ' included.' : '') + '</p>';
    if (b.problems.length) h += '<h3>Look at these before you bill</h3><ul>' + b.problems.slice(0, m.full ? 1e9 : 15).map(function (p) { return '<li><b>' + esc(p.id) + '.</b> ' + esc(p.text) + '</li>'; }).join('') + '</ul>' + (!m.full && b.problems.length > 15 ? '<p class="m">And ' + (b.problems.length - 15) + ' more, in the saved record.</p>' : '');
    var items = [].concat.apply([], b.bills.map(function (q) { return q.items.map(function (x) { return [q, x]; }); })); h += '<h3>Fees</h3>' + tbl(['Account', 'Value', 'Rate a year', 'Fee'], items.slice(0, max).map(function (p) { var x = p[1]; return ['<b>' + esc(x.id) + '</b>' + (p[0].family ? '<br>' + esc(p[0].family) : '') + (x.days !== r.span ? '<br>' + plural(x.days, 'day') : '') + (x.paid !== x.id ? '<br>Paid by ' + esc(x.paid) : ''), usd(x.value), x.days ? rate(x.right) : '\u2013', usd(x.charged)]; })) + (items.length > max ? '<p class="m">And ' + plural(items.length - max, 'more account') + ', in the files you save.</p>' : '');
    h += '<h3>About this run</h3><ul>' + r.notes.map(function (n) { return '<li>' + esc(n) + '</li>'; }).join('') + '</ul>'; if (!m.full) return h;
    var adj = [].concat.apply([], b.bills.map(function (q) { return q.adj; })); if (adj.length) h += '<h3>Corrections from last period</h3>' + tbl(['Account', 'Amount'], adj.map(function (d) { return ['<b>' + esc(d.id) + '</b><br>' + esc(d.why), usd(d.amount)]; }));
    h += '<h3>How the fees were worked out</h3>' + F.settings(r) + '<h3>Amounts for the custodian</h3>' + tbl(['Account', 'Amount'], b.lines.map(function (l) { return [esc(l.id), usd(l.amount)]; })) + '<h3>What changed since the last run</h3>' + (m.previous ? T.changes(m.previous, snapshot(b, m)) : '<p>No earlier record was added, so there is nothing to compare.</p>');
    return h + '<h3>Files</h3>' + m.files.map(function (f) { return '<p class="f"><b>' + esc(f.role) + ':</b> ' + esc(f.name) + '<br><code>' + esc(f.sha256) + '</code></p>'; }).join('') + '<h3>Limits</h3><p>The values, rates and dates came from the firm. Nobody else has confirmed them. The firm is responsible for the fees it charges and for following its agreements.</p><p><b>It is not a substitute for the advice of an attorney.</b></p><div class="s"><p>Prepared by</p><p>Approved by</p><p>Date</p></div>';
  }
  /** Read by both pages, so one period's bills can be tested on the fee check page, and the next period starts filled in. */
  function snapshot(b, m) { var s = F.snapshot(b.r, m); s.rows = [['Period', b.a.from + ' to ' + b.a.to], ['Accounts billed', String(b.r.rows.length)], ['To collect', usd(b.take)], ['Refunds owed', usd(b.owed)]]; s.fixes = []; s.settings.contact = m.contact || ''; s.settings.custodian = m.custodian || ''; s.settings.color = m.color || ''; s.settings.note = m.note || ''; return s; }
  function reportHtml(b, m) { return P.wrap((m.firm || 'Client fees') + ' - fee billing ' + b.a.to, body(b, m), m.full ? snapshot(b, m) : null, 'overfitguard.com/fee-billing'); }

  /** The made-up firm from the fee check, before anything has been charged. */
  function sample(today) {
    var s = F.sample(today), head = s.terms.trim().split('\n'), last = {}, out = s.billing.trim().split('\n').map(function (l, i) { var c = l.split(','); if (last[c[0]]) return null; last[c[0]] = 1; return [c[0], i ? c[1] : 'Value', i ? c[3] : 'Custodian value'].join(','); }).filter(Boolean);
    return Object.assign({}, s, { billing: out.join('\n') + '\n', terms: [head[0] + ',Account that pays'].concat(head.slice(1).map(function (l) { return l + ',' + (/^C-1002,/.test(l) ? 'C-1001' : ''); })).join('\n') + '\n', contact: 'Example Advisers, 1 Example Street. This firm and its clients are made up.', custodian: 'Example Custodian', color: '#1f4e79', note: '' });
  }
  return { run: run, custodianCsv: custodianCsv, registerCsv: registerCsv, formula: formula, layout: layout, pdf: pdf, preview: preview, body: body, reportHtml: reportHtml, snapshot: snapshot, sample: sample };
});
