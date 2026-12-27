/* Backtest proof: rebuild an advertised result from the holdings behind it, then test and document it.
 *
 * Everything runs in the browser. `build(input)` is pure (no page, no clock unless passed), so the same inputs
 * always give the same file. Convention: weights decided at the close of day t earn returns from day t+1.
 * Tests: web/_parity/check_proof.mjs (hand-worked cases).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('./ingest.js'), require('./overfitguard.js'));
  else root.OGProof = factory(root.OGIngest, root.OverfitGuard);
})(typeof self !== 'undefined' ? self : this, function (I, OG) {
  'use strict';
  var DAY = 86400000;
  function ProofError(m) { this.message = m; }
  ProofError.prototype = Object.create(Error.prototype); ProofError.prototype.name = 'ProofError';
  function fail(m) { throw new ProofError(m); }
  var iso = function (d) { return new Date(d).toISOString().slice(0, 10); };
  var plural = function (n, w) { return n.toLocaleString('en-US') + ' ' + w + (n === 1 ? '' : 's'); };
  var pct = function (x, d) { return (x * 100).toFixed(d == null ? 1 : d).replace(/^-(0(\.0+)?)$/, '$1') + '%'; };

  // ---- reading files ----
  function table(text, what, min) {
    var lines = String(text || '').split(/\r\n|\n|\r/).map(function (l) { return l.replace(/^[\uFEFF\u200B]+/, ''); }).filter(function (l) { return l.trim(); });
    if (lines.length <= min) fail('The ' + what + ' file needs a header row and at least ' + (min === 1 ? 'one row' : 'two rows') + ' of data.');
    // Exports often open with a report name and a run date. The table starts at the first row with a date heading.
    var first = lines.slice(0, 25).findIndex(function (l) { return ['\t', ';', ','].some(function (d) { var c = I.splitLine(l, d); return c.length > 1 && c.filter(function (x) { return x.trim(); }).length > 1 && c.some(function (x) { return /^"?\s*(as.?of|trade|holding|position|price|period|month|effective|valuation)?[\s_-]*(date|day|month)\s*"?$/i.test(x); }); }); });
    if (first > 0) lines = lines.slice(first);
    if (lines.length <= min) fail('The ' + what + ' file has headings but no rows of data under them.');
    var delim = ['\t', ';', ','].filter(function (d) { return I.splitLine(lines[0], d).length > 1; })[0];
    if (!delim) fail('The ' + what + ' file needs a date column and at least one more column.');
    var rows = lines.map(function (l) { return I.splitLine(l, delim).map(function (c) { return c.trim().replace(/^"|"$/g, ''); }); });
    return { head: rows[0], rows: rows.slice(1).filter(function (r) { return r.some(Boolean) && !/^(grand |sub ?)?totals?:?$/i.test(r[0]); }) };
  }
  // Every date in a column, read month-first or day-first, whichever keeps the file in order.
  function days(cells, what) {
    var best = null;
    [false, true].forEach(function (dayFirst) {
      var d = cells.map(function (c) { return I.parseDay(c, dayFirst); }), up = 0, down = 0, bad = 0;
      d.forEach(function (x, i) { if (!isFinite(x)) bad++; else if (i && x > d[i - 1]) up++; else if (i && x < d[i - 1]) down++; });
      var messy = bad * 3 + Math.min(up, down);
      if (!best || messy < best.messy) best = { d: d, bad: bad, messy: messy };
    });
    if (best.bad) { var i = best.d.findIndex(function (x) { return !isFinite(x); }); fail('Row ' + (i + 2) + ' of the ' + what + ' file has a date we could not read: "' + cells[i] + '".'); }
    return best.d;
  }
  var sym = function (s) { return String(s).trim().toUpperCase(); };

  var SYMBOL = /^(symbol|ticker|ticker symbol|security|security id|fund|asset|holding|name)$/;
  /** Holdings: one column per symbol (weights), or rows of date, symbol, weight. -> [{day, w:{SYM:weight}}] ascending */
  function readHoldings(text) {
    var t = table(text, 'holdings', 1), low = t.head.map(function (h) { return h.toLowerCase(); });
    var find = function (re) { return low.findIndex(function (h) { return re.test(h); }); };
    var sc = find(SYMBOL), wc = find(/weight|alloc|%|percent/), dc = Math.max(0, find(/date|day|month/)), money = wc < 0 && sc >= 0 ? find(/^(market|position|ending|current|mkt)?[\s_.]*(value|val|mv)([\s_(]*(usd|\$|base|local)\)?)?$/) : -1;
    if (sc >= 0 && wc < 0 && money < 0) fail('The holdings file lists symbols but has no column of weights or market values.');
    var ds = days(t.rows.map(function (r) { return r[dc]; }), 'holdings'), by = {}, max = 0;
    if (sc >= 0) t.rows.forEach(function (r, i) {
      var v = I.cleanNum(r[money >= 0 ? money : wc]); if (!r[sc]) return;
      if (!isFinite(v)) fail('Row ' + (i + 2) + ' of the holdings file has no readable weight for ' + r[sc] + '.');
      var o = by[ds[i]] = by[ds[i]] || {}; o[sym(r[sc])] = (o[sym(r[sc])] || 0) + v;
    });
    else t.rows.forEach(function (r, i) {
      if (by[ds[i]]) fail('The holdings file lists ' + iso(ds[i]) + ' more than once.');
      var o = by[ds[i]] = {};
      t.head.forEach(function (h, c) { if (c === dc || !h) return; var v = I.cleanNum(r[c]); if (isFinite(v)) { if (v !== 0) o[sym(h)] = v; } else if (r[c]) fail('Row ' + (i + 2) + ' of the holdings file has "' + r[c] + '" under ' + h + '. Use a number such as 0.6 or 60%.'); });
    });
    var out = Object.keys(by).map(Number).sort(function (a, b) { return a - b; }).map(function (d) { return { day: d, w: by[d] }; });
    if (money >= 0) {                                                        // market values: each one's share of that date's total
      out.forEach(function (o) {
        var tot = Object.keys(o.w).reduce(function (s, k) { return s + o.w[k]; }, 0); if (!(tot > 0)) fail('The market values on ' + iso(o.day) + ' do not add up to a positive amount.');
        Object.keys(o.w).forEach(function (k) { o.w[k] /= tot; });
      });
      return { list: out, asPercent: false, fromValues: true };
    }
    out.forEach(function (o) { max = Math.max(max, Object.keys(o.w).reduce(function (s, k) { return s + Math.abs(o.w[k]); }, 0)); });
    if (max > 4) out.forEach(function (o) { Object.keys(o.w).forEach(function (k) { o.w[k] /= 100; }); });      // 60 means 60%
    // A price, dollar or return table has the same shape as a weight table. Never let one through as weights.
    var tot = out.map(function (o) { return Object.keys(o.w).reduce(function (s, k) { return s + Math.abs(o.w[k]); }, 0); }), sorted = tot.slice().sort(function (a, b) { return a - b; }), med = sorted[sorted.length >> 1];
    var odd = tot.filter(function (x) { return x > 1.02; }), distinct = {}; odd.forEach(function (x) { distinct[x.toFixed(4)] = 1; });
    if (max > 4 && (med > 1.5 || (out.length >= 20 && odd.length > out.length / 4 && Object.keys(distinct).length > odd.length / 2)))
      fail('These look like prices or money amounts, not weights: a typical date adds up to ' + pct(med, 0) + '. Each number should be the share of the portfolio in that symbol. If they are weights with borrowing, write them as decimals (1.5 for 150%).');
    if (out.length >= 20 && med < 0.05) fail('These look like returns, not weights. Each number should be the share of the portfolio in that symbol, such as 0.6 or 60%.');
    return { list: out, asPercent: max > 4 };
  }

  /** Prices or periodic returns, one column per symbol. -> {days, r:{SYM:[return|NaN]}, kind} ascending */
  function readMarket(text) {
    var t = table(text, 'price', 2), dc = Math.max(0, t.head.findIndex(function (h) { return /date|day|month/i.test(h); }));
    var low = t.head.map(function (h) { return h.toLowerCase(); }), sc = low.findIndex(function (h) { return SYMBOL.test(h); });
    if (sc >= 0) {                                                           // one row per symbol per date: turn it into one column per symbol
      var pc = [/adj/, /total return|^return$|^ret$/, /close|price|nav|value/].reduce(function (f, re) { return f >= 0 ? f : low.findIndex(function (h) { return re.test(h); }); }, -1);
      if (pc < 0) fail('The price file lists symbols but has no column of prices or returns.');
      var dd = days(t.rows.map(function (r) { return r[dc]; }), 'price'), grid = {}, names = [];
      t.rows.forEach(function (r, i) {
        var s = sym(r[sc]); if (!s) return; if (names.indexOf(s) < 0) names.push(s); var g = grid[dd[i]] = grid[dd[i]] || {};
        if (s in g) fail('The price file lists ' + s + ' on ' + iso(dd[i]) + ' more than once.'); g[s] = r[pc];
      });
      t = { head: ['Date'].concat(names), rows: Object.keys(grid).map(Number).sort(function (a, b) { return a - b; }).map(function (d) { return [iso(d)].concat(names.map(function (s) { return grid[d][s] || ''; })); }) }; dc = 0;
    }
    var ds = days(t.rows.map(function (r) { return r[dc]; }), 'price'), idx = ds.map(function (_, i) { return i; }).sort(function (a, b) { return ds[a] - ds[b]; });
    idx.forEach(function (i, k) { if (k && ds[i] === ds[idx[k - 1]]) fail('The price file lists ' + iso(ds[i]) + ' more than once.'); });
    var cols = {}, pos = 0, big = 0, n = 0, mid = 0;
    t.head.forEach(function (h, c) {
      if (c === dc || !h) return;
      var v = idx.map(function (i) { return I.cleanNum(t.rows[i][c]); }), ok = v.filter(isFinite); if (!ok.length) return;
      n++; cols[sym(h)] = v; if (ok.every(function (x) { return x > 0; })) { pos++; if (ok.every(function (x) { return x >= 1; })) big++; }
      var m = ok.map(Math.abs).sort(function (x, y) { return x - y; }); mid = Math.max(mid, m[m.length >> 1]);
    });
    if (!n) fail('We could not find any numbers in the price file.');
    var names = Object.keys(cols), ones = idx.filter(function (_, k) { var t = names.reduce(function (s, c) { return s + (isFinite(cols[c][k]) ? cols[c][k] : 0); }, 0); return Math.abs(t - 1) < 0.005 || Math.abs(t - 100) < 0.5; }).length;
    if (n > 1 && ones > idx.length * 0.8) fail('These look like holdings, not prices: each row adds up to 100%.');
    // Prices are always above zero; returns are not, so the two can be told apart.
    var levels = pos === n, percent = !levels && mid > 0.2;
    if (!levels && big) fail('Some columns in the price file look like prices and others like returns. Use one or the other for every column.');
    var r = {}; Object.keys(cols).forEach(function (s) {
      r[s] = levels ? cols[s].map(function (x, i) { return i && cols[s][i - 1] > 0 ? x / cols[s][i - 1] - 1 : NaN; }) : cols[s].map(function (x) { return percent ? x / 100 : x; });
    });
    return { days: idx.map(function (i) { return ds[i]; }), r: r, kind: levels ? 'prices' : 'returns', asPercent: percent };
  }

  var isCash = function (s) { return /^(CASH|USD|CASH (&|AND) .*|US DOLLARS?|\$CASH)$/.test(s); };       // earns nothing unless the price file says otherwise

  // ---- the calculation ----
  // lag 0: weights dated t earn day t's own return. lag 1: they earn from the next trading day. Between rebalances
  // the weights drift with the market. Cost is charged on every dollar bought or sold.
  function simulate(H, M, lag, cost, fee, ppy) {
    var D = M.days, n = D.length, start = -1, w = {}, out = [], turn = 0, hi = 0, daily = [];
    var month = function (d) { var x = new Date(d); return x.getUTCFullYear() * 12 + x.getUTCMonth(); }, months = ppy === 12 ? D.map(month) : null, first = M.kind === 'prices' ? 1 : 0;
    // The first row whose return the holdings earn. Monthly files are matched by month. Otherwise a date that falls on
    // a closed day (a Sunday month end) means the last close before it.
    var at = H.map(function (h) {
      if (months) return lowerBound(months, month(h.day) + lag);
      var i = lowerBound(D, h.day); return !lag || (D[i] !== h.day && i && h.day - D[i - 1] <= 3 * DAY) ? i : i + 1;
    });
    for (var i = 0; i < n; i++) {
      var trade = 0, target = null;
      while (hi < H.length && at[hi] <= i) target = H[hi++].w;
      if (target) {
        var keys = {}; Object.keys(w).concat(Object.keys(target)).forEach(function (k) { keys[k] = 1; });
        if (start >= 0) Object.keys(keys).forEach(function (k) { if (!isCash(k)) trade += Math.abs((target[k] || 0) - (w[k] || 0)); });
        w = {}; Object.keys(target).forEach(function (k) { w[k] = target[k]; });
        if (start < 0 && i >= first) start = i;
      }
      if (i < first) continue; if (start < 0 && Object.keys(w).length) start = i;
      if (start < 0) continue;
      var g = 0;
      Object.keys(w).forEach(function (k) {
        var x = M.r[k] ? M.r[k][i] : isCash(k) ? 0 : undefined;
        if (x === undefined) fail(k + ' is in the holdings file but has no column in the price file.');
        if (!isFinite(x)) fail(k + ' was held on ' + iso(D[i]) + ' but has no ' + (M.kind === 'prices' ? 'price for that day or the day before' : 'return for that day') + '.');
        g += w[k] * x;
      });
      var net = g - trade * cost - fee / ppy;
      out.push(net); turn += trade; daily.push({ day: D[i], gross: g, trade: trade, net: net });
      var tot = 1 + g; if (tot > 0) Object.keys(w).forEach(function (k) { w[k] = w[k] * (1 + (M.r[k] ? M.r[k][i] : 0)) / tot; });
    }
    if (out.length < 2) fail('The holdings and price files do not overlap in time. Check the dates.');
    return { r: out, start: start, turnover: turn / (out.length / ppy), daily: daily };
  }
  function lowerBound(a, x) { var lo = 0, hi = a.length; while (lo < hi) { var m = (lo + hi) >> 1; if (a[m] < x) lo = m + 1; else hi = m; } return lo; }
  function stats(r, ppy) {
    var v = 1, peak = 1, dd = 0, mean = 0; r.forEach(function (x) { v *= 1 + x; peak = Math.max(peak, v); dd = Math.min(dd, v / peak - 1); mean += x; });
    mean /= r.length; var s = Math.sqrt(r.reduce(function (a, x) { return a + (x - mean) * (x - mean); }, 0) / (r.length - 1));
    return { annual: v > 0 ? Math.pow(v, ppy / r.length) - 1 : -1, total: v - 1, drawdown: dd, sharpe: s > 1e-12 ? mean / s * Math.sqrt(ppy) : 0 };
  }
  // Calendar years covered from start to end (a week's slack at each edge for holidays).
  function years(D, sets) {
    var by = {}; D.forEach(function (d, i) { var y = new Date(d).getUTCFullYear(); (by[y] = by[y] || { i: [], y: y }).i.push(i); });
    return Object.keys(by).map(function (y) {
      var b = by[y], first = D[b.i[0]], last = D[b.i[b.i.length - 1]], o = { year: +y, full: first <= Date.UTC(+y, 0, 10) && last >= Date.UTC(+y, 11, 22) };
      Object.keys(sets).forEach(function (k) { if (sets[k]) o[k] = b.i.reduce(function (v, i) { return v * (1 + sets[k][i]); }, 1) - 1; });
      return o;
    });
  }

  /**
   * @param {{holdings:string, market:string, benchmark?:string, dateMeans:'close'|'open', cost:number, fee:number, trials:number,
   *  claimAnnual?:number, claimYearsWon?:number, claimYearsOf?:number, allowed?:string, maxWeight?:number}} a  fractions, not percents
   */
  function build(a) {
    if (!(a.trials >= 1 && a.trials % 1 === 0)) fail('Enter how many versions of the strategy were tested, as a whole number. Use 1 only if this is the only one ever tried.');
    if (!(a.cost >= 0 && a.cost < 0.1)) fail('Enter the trading cost as a percent of each trade, such as 0.10.');
    if (!(a.fee >= 0 && a.fee < 0.2)) fail('Enter the yearly advisory fee as a percent, such as 1.00.');
    var hold = readHoldings(a.holdings), H = hold.list, M = readMarket(a.market), F = [], D = M.days;
    var gaps = D.slice(1).map(function (d, i) { return (d - D[i]) / DAY; }).sort(function (x, y) { return x - y; }), med = gaps[gaps.length >> 1];
    var ppy = med <= 4 ? 252 : med <= 8 ? 52 : med <= 31 ? 12 : 0; if (!ppy) fail('The price file needs daily, weekly or monthly rows.');
    var unit = { 252: 'day', 52: 'week', 12: 'month' }[ppy], lag = a.dateMeans === 'open' ? 0 : 1;
    // A file with a row for every weekday has about 261 rows a year, not 252. Its own dates say how many, once there are enough of them.
    var py = ppy; if (ppy === 252 && D.length > 120) { var real = (D.length - 1) / ((D[D.length - 1] - D[0]) / DAY / 365.25); if (Math.abs(real - 252) > 3) py = Math.round(real * 10) / 10; }
    if (H[H.length - 1].day < D[0] || H[0].day > D[n1(D)]) fail('The holdings and price files do not overlap in time. Check the dates.');
    H = H.filter(function (h) { return h.day <= D[n1(D)]; }); if (!H.length) fail('The holdings and price files do not overlap in time. Check the dates.');
    if (H[0].day < D[0]) { var before = H.filter(function (h) { return h.day < D[0]; }); H = H.slice(before.length - 1); H[0] = { day: D[0], w: H[0].w }; if (H[1] && H[1].day === H[0].day) H.shift(); }

    var same = simulate(H, M, 0, 0, 0, py), next = simulate(H, M, lag, 0, 0, py), cost = simulate(H, M, lag, a.cost, 0, py), net = simulate(H, M, lag, a.cost, a.fee, py);
    var s0 = next.start, cut = function (x) { return x.r.slice(s0 - x.start); }, span = D.slice(s0);          // all rows over the same dates
    var B = null, bs = a.benchmark ? sym(a.benchmark) : '';
    if (bs) { if (!M.r[bs]) fail('The benchmark ' + bs + ' has no column in the price file.'); B = M.r[bs].slice(s0); if (B.some(function (x) { return !isFinite(x); })) fail('The benchmark ' + bs + ' has missing prices during the period.'); }
    var rows = { same: cut(same), next: cut(next), cost: cut(cost), net: cut(net) }, S = {}; Object.keys(rows).forEach(function (k) { S[k] = stats(rows[k], py); }); if (B) S.bench = stats(B, py);
    var Y = years(span, { gross: rows.next, net: rows.net, bench: B });

    // 1. does the claim match, and which calculation does it match?
    var checks = [];
    if (a.claimAnnual != null && isFinite(a.claimAnnual)) {
      var c = a.claimAnnual, near = function (x) { return Math.abs(x - c) <= 0.0015; }, k = near(S.net.annual) ? 'net' : near(S.cost.annual) ? 'cost' : near(S.next.annual) ? 'next' : lag && (near(S.same.annual) || near(stats(same.r, py).annual)) ? 'same' : null;
      checks.push({ claim: pct(c) + ' a year', result: pct(S.next.annual) + ' before costs and fees, ' + pct(S.net.annual) + ' after', ok: k === 'net' || k === 'cost' || k === 'next', partly: k === 'cost' ? 'before the fee' : k === 'next' ? 'before costs and fees' : '' });
      if (k === 'same') F.push({ level: 'fix', id: 'timing', title: 'The advertised return only works if trades use prices they could not have known', text: 'The claim of ' + pct(c) + ' matches a calculation that credits each ' + unit + '\u2019s return to holdings chosen at the end of that same ' + unit + '. Starting them the next ' + unit + ' gives ' + pct(S.next.annual) + '.' });
      else if (!k) F.push({ level: 'fix', id: 'claim', title: 'The advertised return cannot be reproduced from these files', text: 'The claim is ' + pct(c) + ' a year. The holdings give ' + pct(S.next.annual) + ' before costs and fees. These files run from ' + iso(span[0]) + ' to ' + iso(span[span.length - 1]) + '. If the claim covers other dates, use files for those dates. Otherwise correct the claim.' });
      else if (k !== 'net') F.push({ level: 'fix', id: 'net', title: 'The advertised return leaves out ' + (k === 'next' ? 'trading costs and fees' : 'the advisory fee'), text: 'It matches the result before ' + (k === 'next' ? 'costs and fees' : 'fees') + '. After them the return is ' + pct(S.net.annual) + '. If the ad does not already show that net figure beside it, at least as prominently and for the same period, add it.' });
    }
    if (a.claimYearsWon != null && isFinite(a.claimYearsWon)) {
      if (!B) fail('To check a "beat the benchmark in X of Y years" claim, name the benchmark.');
      var full = Y.filter(function (y) { return y.full; }), won = full.filter(function (y) { return y.gross > y.bench; }).length, wonNet = full.filter(function (y) { return y.net > y.bench; }).length, of = a.claimYearsOf || full.length;
      var ok = won === a.claimYearsWon && full.length === of;
      checks.push({ claim: 'Beat ' + bs + ' in ' + a.claimYearsWon + ' of ' + of + ' years', result: won + ' of ' + full.length + ' full years before costs and fees, ' + wonNet + ' after', ok: ok, partly: ok && wonNet < won ? 'before costs and fees' : '' });
      if (!ok) F.push({ level: 'fix', id: 'years', title: 'The "' + a.claimYearsWon + ' of ' + of + ' years" claim is not supported', text: 'These files cover ' + plural(full.length, 'full calendar year') + '. The strategy beat ' + bs + ' in ' + won + ' of them before costs and fees, and ' + wonNet + ' after.' });
      else if (wonNet < won) F.push({ level: 'fix', id: 'years', title: 'The "' + won + ' of ' + of + ' years" claim is only true before costs and fees', text: 'After them it is ' + wonNet + ' of ' + of + '.' });
    }
    // 2. do the holdings follow the advertised rules?
    var allowed = String(a.allowed || '').split(/[\s,;]+/).filter(Boolean).map(sym), held = {}, out = {}, over = [], sums = { hi: 0, hiDay: 0 }, short = 0;
    H.forEach(function (h) { var t = 0; Object.keys(h.w).forEach(function (s) { var w = h.w[s]; held[s] = held[s] || h.day; t += w; if (w < 0) short++; if (allowed.length && !isCash(s) && allowed.indexOf(s) < 0) (out[s] = out[s] || []).push(h.day); if (a.maxWeight && !isCash(s) && w > a.maxWeight + 1e-6) over.push({ s: s, d: h.day, w: w }); }); if (t > sums.hi) sums = { hi: t, hiDay: h.day }; });
    var bad = Object.keys(out);
    if (bad.length) F.push({ level: 'fix', id: 'universe', title: 'The backtest holds ' + (bad.length === 1 ? 'something' : 'things') + ' outside the advertised list', text: bad.slice(0, 8).map(function (s) { return s + ' (' + plural(out[s].length, 'date') + ', first ' + iso(out[s][0]) + ')'; }).join(', ') + (bad.length > 8 ? ' and ' + (bad.length - 8) + ' more' : '') + '. Correct the backtest or the description.' });
    if (over.length) F.push({ level: 'fix', id: 'max', title: 'A position is larger than the stated limit of ' + pct(a.maxWeight, 0), text: 'It happens ' + plural(over.length, 'time') + ', first ' + over[0].s + ' at ' + pct(over[0].w, 0) + ' on ' + iso(over[0].d) + '.' });
    if (sums.hi > 1.005) F.push({ level: 'check', id: 'leverage', title: 'The holdings add up to more than 100%', text: 'The highest is ' + pct(sums.hi, 0) + ' on ' + iso(sums.hiDay) + '. That means borrowing, and no borrowing cost is included here.' });
    if (short) F.push({ level: 'check', id: 'short', title: 'The holdings include short positions', text: 'The cost of borrowing shares is not included here.' });
    // 3. data that would change the answer
    var jumps = []; Object.keys(held).forEach(function (s) { (M.r[s] || []).forEach(function (x, i) { if (ppy !== 12 && isFinite(x) && (x > 0.45 || x < -0.35) && D[i] >= held[s]) jumps.push(s + ' ' + (x > 0 ? '+' : '') + pct(x, 0) + ' on ' + iso(D[i])); }); });
    if (jumps.length) F.push({ level: 'check', id: 'jumps', title: 'Some price moves look like data errors or unadjusted splits', text: jumps.slice(0, 5).join('; ') + (jumps.length > 5 ? '; and ' + (jumps.length - 5) + ' more' : '') + '. Confirm them before relying on the result.' });
    var hole = D.slice(s0 + 1).map(function (d, i) { return { g: (d - D[s0 + i]) / DAY, d: D[s0 + i] }; }).filter(function (x) { return x.g > { 252: 12, 52: 11, 12: 45 }[ppy]; });
    if (hole.length) F.push({ level: 'fix', id: 'gaps', title: 'The price file has ' + plural(hole.length, 'gap'), text: 'The first is after ' + iso(hole[0].d) + '. Add the missing rows.' });
    // 4. costs, fees, luck
    var drag = S.same.annual - S.net.annual;
    if (lag && S.same.annual - S.next.annual > 0.005 && !F.some(function (f) { return f.id === 'timing'; })) F.push({ level: 'check', id: 'lagnote', title: 'The result depends heavily on trade timing', text: 'Trading the same ' + unit + ' would show ' + pct(S.same.annual) + ' instead of ' + pct(S.next.annual) + '. State clearly when trades are assumed to happen.' });
    if (!lag) F.push({ level: 'check', id: 'open', title: 'You told us the holdings were in place before each ' + unit + ' began', text: 'We took that as given. Keep evidence of when each signal was calculated and traded. If they were chosen at the end of the ' + unit + ', the result is wrong.' });
    var active = B ? rows.net.map(function (x, i) { return x - B[i]; }) : rows.net, V = OG.validate(active, { nTrials: a.trials, periodsPerYear: py }), one = OG.validate(active, { nTrials: 1, periodsPerYear: py });
    var luck = { verdict: V.verdict, confidence: V.deflatedSharpe, ifOne: one.deflatedSharpe, n: active.length, against: B ? bs : 'zero' };
    var what = B ? 'an advantage over ' + bs : 'a return above zero';
    if (V.verdict === 'INSUFFICIENT_DATA') F.push({ level: 'check', id: 'luck', title: 'There is too little history to test for luck', text: 'The test needs at least 60 ' + unit + 's.' });
    else if (V.verdict !== 'LIKELY_REAL') F.push({ level: 'fix', id: 'luck', title: 'The evidence does not show ' + what, text: 'After costs and fees, and counting ' + plural(a.trials, 'version') + ' tested, the confidence is ' + pct(Math.min(0.999, luck.confidence), 0) + '. The usual bar is 95%' + (luck.confidence >= 0.95 ? ', but the result weakens in the most recent part of the record' : '') + '. Avoid wording that suggests it is reliable.' });
    if (a.trials > 1) F.push({ level: 'check', id: 'trials', title: plural(a.trials, 'version') + ' were tested and one is shown', text: 'The best of many tries looks good partly by luck. We know of no SEC rule that requires disclosing the number, but it changes how a reader should weigh the result. Ask your counsel.' });
    F.push({ level: 'check', id: 'policy', title: 'What this file does not cover', text: 'Your firm\u2019s written policies on hypothetical performance, who receives it, and the wording of your disclosures. The SEC\u2019s 2023 and 2024 cases about advertised hypothetical performance were mostly about missing policies.' });
    var order = { fix: 0, check: 1 }; F.sort(function (x, y) { return order[x.level] - order[y.level]; });
    return { findings: F, fixes: F.filter(function (f) { return f.level === 'fix'; }).length, checks: checks, stats: S, years: Y, luck: luck, turnover: cost.turnover, ppy: ppy, perYear: py, unit: unit, lag: lag, drag: drag, benchmark: bs || null,
      from: iso(span[0]), to: iso(span[span.length - 1]), periods: span.length, rebalances: H.length, symbols: Object.keys(held).sort(), kind: M.kind, asPercent: hold.asPercent, returnsAsPercent: M.asPercent, fromValues: !!hold.fromValues, daily: net.daily.map(function (d, i) { return { day: iso(d.day), gross: d.gross, traded: d.trade, net: d.net, bench: B ? B[i] : null }; }) };
  }
  function n1(x) { return x.length - 1; }

  function dailyCsv(p) {
    return ['date,return_before_costs,traded,return_after_costs_and_fees' + (p.benchmark ? ',' + p.benchmark : '')].concat(p.daily.map(function (d) { return [d.day, d.gross.toFixed(10), d.traded.toFixed(6), d.net.toFixed(10)].concat(d.bench == null ? [] : [d.bench.toFixed(10)]).join(','); })).join('\n') + '\n';
  }
  /** From a workbook's sheets, the one that reads as holdings or prices with the most rows. */
  function pickSheet(all, what) {
    var best = null, err = null;
    all.forEach(function (s) {
      try {
        var n = what === 'holdings' ? Object.keys(readHoldings(s.csv).list).length : readMarket(s.csv).days.length;
        if (!best || n > best.n) best = { n: n, csv: s.csv, name: s.name };
      } catch (e) { if (s.csv.trim() && !err) err = e; }
    });
    if (!best) throw err || new ProofError('That workbook is empty.');
    return best;
  }

  // ---- the file the firm keeps ----
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  /** @param m {firm, strategy, prepared (YYYY-MM-DD), files:[{role,name,size,sha256}], sample?} */
  function reportBody(p, m) {
    var row = function (c, tag) { return '<tr>' + c.map(function (x, i) { return i ? '<' + (tag || 'td') + ' class="n">' + x + '</' + (tag || 'td') + '>' : '<th scope="' + (tag ? 'col' : 'row') + '">' + x + '</th>'; }).join('') + '</tr>'; };
    var tbl = function (head, rows) { return '<div class="tw"><table><thead>' + row(head, 'th') + '</thead><tbody>' + rows.map(function (r) { return row(r); }).join('') + '</tbody></table></div>'; };
    var S = p.stats, u = p.unit, h = '', stat = function (name, s) { return [name, pct(s.annual), pct(s.total, 0), pct(s.drawdown)]; };
    h += '<p class="k">Backtest support file' + (m.sample ? ' &middot; example with made-up data' : '') + '</p><h2>' + esc(m.strategy || 'Strategy') + '</h2><p class="m">' + (m.firm ? esc(m.firm) + ' &middot; ' : '') + 'Prepared ' + esc(m.prepared) + ' &middot; Covers ' + p.from + ' to ' + p.to + '</p>';
    h += '<p class="v ' + (p.fixes ? 'bad' : 'good') + '">' + (p.fixes ? plural(p.fixes, 'thing') + ' to fix before this is shown to anyone' : p.checks.length ? 'The advertised numbers match the files' : 'No problems found in the calculation') + '</p>';
    if (p.checks.length) h += '<h3>Advertised numbers</h3>' + p.checks.map(function (c) { return '<div class="c ' + (c.ok && !c.partly ? 'good' : 'bad') + '"><b>' + (c.partly ? 'Supported only ' + c.partly : c.ok ? 'Supported' : 'Not supported') + '</b><p>Claim: ' + esc(c.claim) + '</p><p>These files show: ' + esc(c.result) + '</p></div>'; }).join('');
    var list = function (lv) { return p.findings.filter(function (f) { return f.level === lv; }).map(function (f) { return '<li><b>' + esc(f.title) + '.</b> ' + esc(f.text) + '</li>'; }).join(''); };
    if (p.fixes) h += '<h3>To fix</h3><ol class="bad">' + list('fix') + '</ol>';
    h += '<h3>To check yourself</h3><ul>' + list('check') + '</ul>';
    h += '<h3>The result, rebuilt from the holdings</h3>' + tbl(['Calculation', 'A year', 'Total', 'Worst drop'], (p.lag ? [stat('Trading the same ' + u + ' as the signal (not achievable)', S.same)] : []).concat([stat(p.lag ? 'Trading at the end of the signal ' + u + ', earning from the next' : 'Holdings in place before each ' + u, S.next), stat('After costs of ' + pct(m.cost, 2) + ' of every dollar traded', S.cost), stat('After costs and a ' + pct(m.fee, 2) + ' yearly fee', S.net)], S.bench ? [stat('Benchmark: ' + esc(p.benchmark), S.bench)] : []));
    var part = false;
    h += '<h3>Year by year</h3>' + tbl(['Year', 'Before costs and fees', 'After'].concat(S.bench ? [esc(p.benchmark)] : []), p.years.map(function (y) { if (!y.full) part = true; return [y.year + (y.full ? '' : '*'), pct(y.gross), pct(y.net)].concat(S.bench ? [pct(y.bench)] : []); })) + (part ? '<p class="m">* Part of a year. Not counted in any "years beaten" figure.</p>' : '');
    var L = p.luck;
    h += '<h3>Could it be luck?</h3><p>' + (L.verdict === 'INSUFFICIENT_DATA' ? 'There are too few ' + u + 's to test.' : 'Confidence that the ' + (S.bench ? 'advantage over ' + esc(p.benchmark) : 'return') + ' after costs and fees is more than luck: <b>' + pct(Math.min(0.999, L.confidence), 0) + '</b>, counting ' + plural(m.trials, 'version') + ' tested. The usual bar is 95%.' + (m.trials > 1 ? ' If only one version had ever been tried it would be ' + pct(Math.min(0.999, L.ifOne), 0) + '.' : '') + ' Method: Deflated Sharpe Ratio (Bailey and L\u00f3pez de Prado, 2014), plus a check that the most recent 35% of the record holds up.') + '</p>';
    h += '<h3>How it was calculated</h3><ul><li>' + plural(p.rebalances, 'set') + ' of holdings and ' + plural(p.periods, u) + ' of ' + p.kind + ' for ' + esc(p.symbols.slice(0, 12).join(', ')) + (p.symbols.length > 12 ? ' and ' + (p.symbols.length - 12) + ' more' : '') + '.</li>'
      + '<li>' + (p.lag ? 'Holdings dated at the end of a ' + u + ' start earning the next ' + u + '. A date on a closed day means the close before it.' : 'The firm states that holdings were in place before each ' + u + ' began.') + '</li>'
      + '<li>Between dates, holdings rise and fall with the market and are not reset.</li>'
      + '<li>Trading cost applies to every dollar bought or sold after the first purchase. Trading averaged ' + p.turnover.toFixed(1) + ' times the portfolio a year, buys and sells added together.</li>'
      + '<li>The yearly fee is charged evenly. Any part not invested earns nothing.</li>'
      + '<li>' + (p.kind === 'prices' ? 'Returns come from the prices supplied. If those prices exclude dividends, so does the result.' : 'Returns are used as supplied.') + '</li>'
      + (p.asPercent ? '<li>Weights were read as percents (60 means 60%).</li>' : '') + (p.fromValues ? '<li>Weights are each holding\u2019s share of the total market value on its date.</li>' : '') + (p.returnsAsPercent ? '<li>Returns were read as percents (0.4 means 0.4%).</li>' : '')
      + (m.allowed ? '<li>Advertised list of holdings: ' + esc(m.allowed) + '.</li>' : '<li>No advertised list of holdings was given, so holdings were not checked against the stated rules.</li>') + '</ul>';
    if (m.full) {
      h += '<h3>What the ad should tell the reader</h3><p class="m">Based on what SEC staff said was missing from backtest ads in their December 21, 2026 alert. The facts come from this file.</p><p><b>This list is general information. It is not a substitute for the advice of an attorney.</b></p><ul class="t">' + disclosures(p, m).map(function (d) { return '<li><b>' + d[0] + '</b> ' + d[1] + '</li>'; }).join('') + '</ul>';
      h += '<h3>What changed since the last file</h3>' + (m.previous ? changes(m.previous, snapshot(p, m)) : '<p>No earlier file was added, so there is nothing to compare.</p>');
    }
    h += '<h3>Files used</h3><p class="m">Keep these files with this one. The fingerprint changes if a file is altered by even one character.</p>' + m.files.map(function (f) { return '<p class="f"><b>' + esc(f.role) + ':</b> ' + esc(f.name) + '<br><code>' + esc(f.sha256) + '</code></p>'; }).join('');
    h += '<h3>Limits</h3><p>These results are hypothetical. No portfolio achieved them. This file checks arithmetic and support for the numbers above, using data the firm supplied. Nobody else has confirmed that data. It is not an audit, an attestation by an accountant, or a GIPS verification.</p><p><b>It is not a substitute for the advice of an attorney.</b></p><p><b>Don\u2019t use OverfitGuard\u2019s name in an ad</b> to suggest that anyone verified, approved or audited these results. In December 2024 the SEC faulted an adviser for claiming a data company had verified its backtest.</p>';
    h += '<div class="s"><p>Prepared by</p><p>Reviewed by</p><p>Date</p></div>';
    return h;
  }
  // Facts a reader needs, filled in from the result. No claim here that listing them is enough.
  function disclosures(p, m) {
    var S = p.stats, u = p.unit, c = function (x) { return pct(x); }, w = pct(m.cost, 2);
    return [['Not real results.', 'No portfolio achieved them. The strategy was applied to past data from ' + p.from + ' to ' + p.to + '.'],
      ['Method and assumptions.', (p.lag ? 'Holdings chosen at the end of a ' + u + ' earn returns from the next ' + u + '.' : 'Holdings are assumed to be in place before each ' + u + ' begins.') + ' Holdings changed on ' + plural(p.rebalances, 'date') + '.'],
      ['Trading costs and delays.', 'Costs of ' + w + ' of every dollar traded are included in the ' + c(S.cost.annual) + ' figure, not in the ' + c(S.next.annual) + ' figure.' + (p.lag ? ' Trading on the same ' + u + ' would show ' + c(S.same.annual) + ', which could not have been achieved.' : '')],
      ['Fees.', 'After a ' + pct(m.fee, 2) + ' yearly fee the return is ' + c(S.net.annual) + ' a year. Show it next to any figure before fees, at least as prominently, for the same period.'],
      ['What was held.', 'The backtest held ' + esc(p.symbols.slice(0, 12).join(', ')) + (p.symbols.length > 12 ? ' and ' + (p.symbols.length - 12) + ' more' : '') + '. Say how investments were chosen and from what list.'],
      ['Changes to the model.', 'Say if the rules, indexes or funds were changed over time. ' + (m.trials > 1 ? 'You reported testing ' + plural(m.trials, 'version') + '.' : 'You reported testing only this version.')],
      ['Differences from client accounts.', 'Say how real accounts differ, such as other holdings or less frequent trading.'],
      ['Risks and limits.', 'Say why a backtest can mislead. This one\u2019s worst drop after costs and fees was ' + pct(S.net.drawdown) + '.'],
      ['Charts.', 'Explain what each chart shows, and label it as a backtest.']];
  }
  // The numbers a later file compares itself with. Stored inside the file, so nothing depends on our records.
  function snapshot(p, m) {
    var r = function (x) { return Math.round(x * 1e6) / 1e6; }, f = function (role) { return (m.files.filter(function (x) { return x.role === role; })[0] || {}).sha256 || ''; };
    return { v: 1, strategy: m.strategy || '', prepared: m.prepared, from: p.from, to: p.to, claims: p.checks.map(function (c) { return c.claim; }), before: r(p.stats.next.annual), after: r(p.stats.net.annual), drop: r(p.stats.net.drawdown),
      cost: m.cost, fee: m.fee, trials: m.trials, lag: p.lag, benchmark: p.benchmark || '', allowed: m.allowed || '', symbols: p.symbols, fixes: p.findings.filter(function (x) { return x.level === 'fix'; }).map(function (x) { return x.title; }), holdings: f('Holdings'), prices: f('Prices or returns') };
  }
  function readSnapshot(text) {
    var g = /<script type="application\/json" id="support-file">([^<]*)<\/script>/.exec(String(text)), s = null;
    try { s = JSON.parse(g[1].replace(/\\u003c/g, '<')); } catch (e) { s = null; }
    if (!s || s.v !== 1 || !Array.isArray(s.fixes) || !Array.isArray(s.symbols) || !Array.isArray(s.claims) || !isFinite(s.after) || !isFinite(s.before) || !isFinite(s.drop)) fail('That is not a support file saved from this page.');
    return s;
  }
  function changes(a, b) {
    var rows = [], add = function (n, x, y) { if (String(x) !== String(y)) rows.push([n, esc(x), esc(y)]); }, list = function (x) { return x.length ? x.join('; ') : 'none'; };
    add('Period', a.from + ' to ' + a.to, b.from + ' to ' + b.to); add('Advertised', list(a.claims), list(b.claims));
    add('Return before costs and fees', pct(a.before), pct(b.before)); add('Return after costs and fees', pct(a.after), pct(b.after)); add('Worst drop', pct(a.drop), pct(b.drop));
    add('Trading cost', pct(a.cost, 2), pct(b.cost, 2)); add('Yearly fee', pct(a.fee, 2), pct(b.fee, 2)); add('Versions tested', a.trials, b.trials); add('Benchmark', a.benchmark || 'none', b.benchmark || 'none');
    add('Holdings start earning', a.lag ? 'the next period' : 'the same period', b.lag ? 'the next period' : 'the same period'); add('Advertised list', a.allowed || 'none given', b.allowed || 'none given'); add('Symbols held', list(a.symbols), list(b.symbols));
    var fixed = a.fixes.filter(function (x) { return b.fixes.indexOf(x) < 0; }), fresh = b.fixes.filter(function (x) { return a.fixes.indexOf(x) < 0; });
    return '<p>Compared with the file prepared ' + esc(a.prepared) + (a.strategy !== b.strategy ? ', which was for <b>' + esc(a.strategy || 'an unnamed strategy') + '</b>' : '') + '. The holdings file ' + (a.holdings === b.holdings ? 'is the same' : 'has changed') + ' and the price file ' + (a.prices === b.prices ? 'is the same' : 'has changed') + '.</p>'
      + (rows.length ? '<div class="tw"><table class="w"><thead><tr><th scope="col">Item</th><th scope="col">Then</th><th scope="col">Now</th></tr></thead><tbody>' + rows.map(function (r) { return '<tr><th scope="row">' + r[0] + '</th><td>' + r[1] + '</td><td>' + r[2] + '</td></tr>'; }).join('') + '</tbody></table></div>' : '<p>No figures or assumptions changed.</p>')
      + (fixed.length ? '<p><b>No longer flagged:</b> ' + esc(fixed.join('; ')) + '.</p>' : '') + (fresh.length ? '<p><b>Newly flagged:</b> ' + esc(fresh.join('; ')) + '.</p>' : '');
  }

  var CSS = '.pf{line-height:1.55}.pf .k{font-size:12px;font-weight:700;letter-spacing:.06em;text-transform:uppercase;color:var(--accent-bright,#7f520f);margin:0}.pf h2{font-size:26px;margin:4px 0;padding:0;line-height:1.2;overflow-wrap:anywhere}.pf h3{font-size:17px;margin:28px 0 8px;break-after:avoid}.pf .m{color:var(--muted,#5b6773);font-size:14px;margin:4px 0}'
    + '.pf .v{font-size:18px;font-weight:700;margin:18px 0}.pf .v.bad,.pf .c.bad b{color:var(--mirage,#a32a18)}.pf .v.good,.pf .c.good b{color:var(--real,#15692d)}.pf .c{border:1px solid var(--line,#d6dde4);border-radius:10px;padding:12px 16px;margin:10px 0;break-inside:avoid}.pf .c p{margin:4px 0}.pf li{margin:8px 0}'
    + '.pf .tw{overflow-x:auto}.pf table{border-collapse:collapse;width:100%;font-size:14.5px}.pf th,.pf td{padding:8px 10px;border-bottom:1px solid var(--line,#d6dde4);text-align:left;font-weight:400}.pf thead th{font-weight:700;font-size:13px}.pf .n{text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}.pf tr{break-inside:avoid}.pf thead .n{white-space:normal}'
    + '.pf code{font-size:12px;overflow-wrap:anywhere;background:none;border:0;padding:0}@media (max-width:560px){.pf table{font-size:13px}.pf th,.pf td{padding:7px 4px}}.pf .f{overflow-wrap:anywhere}.pf .w td,.pf .w th{vertical-align:top;overflow-wrap:anywhere}.pf .s{display:grid;grid-template-columns:2fr 2fr 1fr;gap:24px;margin-top:56px;break-inside:avoid}.pf .s p{border-top:1px solid currentColor;padding-top:6px;font-size:13px;margin:0}';
  /** The saved file. With `data` it is left open at the end, because the seal goes there. */
  function wrap(title, inner, data, link) {
    return '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>' + esc(title) + '</title><style>body{font-family:"Helvetica Neue",Arial,sans-serif;color:#141a21;background:#fff;max-width:760px;margin:0 auto;padding:32px 20px}@page{margin:18mm}@media print{body{padding:0}}' + CSS + '</style></head><body class="pf">' + inner
      + '<p class="m" style="margin-top:32px">Made with OverfitGuard, ' + link + '</p>' + (data ? '<script type="application/json" id="support-file">' + JSON.stringify(data).replace(/</g, '\\u003c') + '</script>' : '</body></html>');
  }
  function reportHtml(p, m) { return wrap((m.strategy || 'Strategy') + ' - backtest support file', reportBody(p, m), m.full ? snapshot(p, m) : null, 'overfitguard.com/proof'); }

  // ---- a worked example with made-up markets, so anyone can see the output before using their own files ----
  function sample() {
    var seed = 2024, rnd = function () { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed + 0.5) / 4294967296; };
    var g = function () { return Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd()); };
    var px = { STOCKS: 100, BONDS: 100, TECH: 100, BALANCED: 100 }, past = [], P = ['Date,STOCKS,BONDS,TECH,BALANCED'], H = ['Date,STOCKS,BONDS,TECH'], held = '';
    // the days markets were open, about 252 a year, counted back from the end of 2025
    var open = [], shut = '01-01 01-19 02-16 04-03 05-25 06-19 07-03 07-04 09-07 11-26 12-24 12-25'; for (var t = Date.UTC(2025, 11, 31); open.length < 2610; t -= DAY) if (new Date(t).getUTCDay() % 6 && shut.indexOf(iso(t).slice(5)) < 0) open.unshift(t);
    for (var i = 0; i < open.length;) {
      t = open[i];
      if (i++) { var z = g(), s = 0.00036 + 0.0095 * z, b = 0.0001 + 0.0024 * g(), k = 0.0004 + 0.011 * z + 0.006 * g(); px.STOCKS *= 1 + s; px.BONDS *= 1 + b; px.TECH *= 1 + k; px.BALANCED *= 1 + 0.6 * s + 0.4 * b; }
      past.push(px.STOCKS); P.push([iso(t), px.STOCKS.toFixed(4), px.BONDS.toFixed(4), px.TECH.toFixed(4), px.BALANCED.toFixed(4)].join(','));
      var a = past.slice(-90), avg = a.reduce(function (x, y) { return x + y; }, 0) / a.length, up = px.STOCKS >= avg;
      var w = !up ? '0.2,0.8,0' : i > 1153 && i < 1241 ? '0.7,0,0.3' : '1,0,0';
      if (w !== held) { H.push(iso(t) + ',' + w); held = w; }
    }
    return { firm: 'Example Advisers (not a real firm)', strategy: 'Trend Rotation', holdings: H.join('\n') + '\n', market: P.join('\n') + '\n', benchmark: 'BALANCED', dateMeans: 'close', cost: 0.001, fee: 0.01, trials: 40, allowed: 'STOCKS, BONDS', claimAnnual: SAMPLE_CLAIM, claimYearsWon: 9, claimYearsOf: 10 };
  }
  var SAMPLE_CLAIM = 0.276;                                                  // the same-day figure, the mistake the example shows

  return { table: table, days: days, wrap: wrap, build: build, readHoldings: readHoldings, readMarket: readMarket, pickSheet: pickSheet, stats: stats, dailyCsv: dailyCsv, readSnapshot: readSnapshot, reportBody: reportBody, reportHtml: reportHtml, sample: sample, CSS: CSS, ProofError: ProofError, pct: pct };
});
