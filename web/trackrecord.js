/* Track record check: does an ad's real-account performance meet Rule 206(4)-1(d)(1) and (2), and is it right?
 *
 * Recalculates one-, five- and ten-year (or since-start) returns before and after fees from the firm's own monthly,
 * quarterly or daily returns, compares them with the figures in the ad, and checks the date they end on.
 * Pure: `today` is passed in. Runs in the browser; nothing is sent. Tests: web/_parity/check_trackrecord.mjs
 */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(require('./ingest.js'), require('./proof.js'), require('./grid.js')); else root.OGTrack = factory(root.OGIngest, root.OGProof, root.OGGrid); })(typeof self !== 'undefined' ? self : this, function (I, P, G) {
  'use strict';
  var DAY = 86400000, fail = function (m) { throw new P.ProofError(m); }, iso = function (d) { return new Date(d).toISOString().slice(0, 10); };
  var pct = function (x) { return P.pct(x, 2); }, mon = function (d) { var x = new Date(d); return x.getUTCFullYear() * 12 + x.getUTCMonth(); };
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var PERIODS = [['1', 'One year', 1], ['5', 'Five years', 5], ['10', 'Ten years', 10], ['life', 'Since it began', 0]];
  var monthEnd = function (m) { return Date.UTC(Math.floor(m / 12), m % 12 + 1, 0); };

  var COLS = [{ key: 'when', label: 'Date', kind: 'date', need: true, first: 9, re: /date|month|quarter|period|day|as.?of/, not: /to date|return|value/ }, { key: 'gross', label: 'Returns before fees', kind: 'ret', show: true, re: /gross|before/, not: /bench|index|asset|flow/, avoid: [/ytd|year to date|cumul|incept|annual/] }, { key: 'net', label: 'Returns after fees', kind: 'ret', show: true, re: /\bnet|after/, not: /bench|index|gross|asset|flow/, avoid: [/ytd|year to date|cumul|incept|annual/] }, { key: 'bench', label: 'Benchmark', kind: 'ret', show: true, re: /bench|index|s&p|spx|russell|msci|bloomberg/ }];
  /** The columns of a returns file. One unnamed column of numbers is taken as returns before fees, and said so. */
  function columns(text, map, what) {
    var g = G.read(text, COLS, what || 'returns', map), m = g.map; if (m.gross < 0 && m.net < 0) {
      var rest = g.head.map(function (_, i) { return i; }).filter(function (i) { return g.head[i] && i !== m.when && i !== m.bench && g.rows.filter(function (r) { return isFinite(I.cleanNum(r.c[i])); }).length > g.rows.length * 0.8; });
      if (rest.length !== 1 || map && map.gross === -1) G.fail('Tell us which column holds returns before fees and which holds returns after fees, or name them \u201cGross\u201d and \u201cNet\u201d.', g); m.gross = rest[0]; g.guessed = g.head[rest[0]];
    } return g;
  }
  /** What the numbers are: 'percent' (1.2 = 1.2%), 'fraction' (0.012 = 1.2%) or 'value' (an account value or index). sure = the file says so itself. */
  function units(cells, ppy) {
    if (cells.some(function (s) { return /%/.test(s); })) return { is: 'percent', sure: true }; var v = cells.map(I.cleanNum).filter(isFinite), a = v.map(Math.abs).sort(function (x, y) { return x - y; }), mid = a[a.length >> 1] || 0, line = ppy === 252 ? 0.03 : ppy === 4 ? 0.15 : 0.1;
    var r = v.slice(1).map(function (x, i) { return Math.abs(x / v[i] - 1); }).sort(function (x, y) { return x - y; }), smooth = v.every(function (x) { return x > 0; }) && r.length && r[r.length >> 1] < 0.12, start = [1, 10, 100, 1000, 10000, 100000, 1000000].some(function (b) { return Math.abs(v[0] / b - 1) < 0.05; });
    if (smooth && (mid >= 5 || start || a[a.length - 1] > a[0] * 1.6)) return { is: 'value', sure: mid >= 50 }; return { is: mid > line ? 'percent' : 'fraction', sure: false, close: mid > line / 4 && mid < line * 4 };
  }
  /** @param o {map, units} the person's own choices */
  function read(text, o) {
    o = o || {}; var g0 = columns(text, o.map, o.what), rows = g0.rows, ds = G.dates(g0, 'when'), badAt = ds.findIndex(function (d) { return d === null || !isFinite(d); }); if (badAt >= 0) G.fail('Line ' + rows[badAt].line + ' of the ' + (o.what || 'returns') + ' file has a date we could not read: \u201c' + G.cell(g0, rows[badAt], 'when') + '\u201d.', g0);
    if (rows.length < 2) fail('The ' + (o.what || 'returns') + ' file needs at least two rows of data.'); var order = ds.map(function (_, i) { return i; }).sort(function (a, b) { return ds[a] - ds[b]; }), D = order.map(function (i) { return ds[i]; }), out = { guessed: g0.guessed || null, converted: false, percent: false, grid: g0 }, raw = {}, cells = {};
    ['gross', 'net', 'bench'].forEach(function (k) { if (g0.map[k] < 0) return; cells[k] = order.map(function (i) { return G.cell(g0, rows[i], k); }); raw[k] = cells[k].map(function (s, n) { var v = I.cleanNum(s); if (!isFinite(v)) G.fail(g0.head[g0.map[k]] + ' has no readable number on line ' + rows[order[n]].line + ' (' + iso(D[n]) + ').', g0); return v; }); });
    var main = raw.gross || raw.net, g = D.slice(1).map(function (d, i) { return (d - D[i]) / DAY; }).sort(function (a, b) { return a - b; }), med = g[g.length >> 1];
    out.ppy = med <= 4 ? 252 : med >= 26 && med <= 32 ? 12 : med >= 85 && med <= 95 ? 4 : 0;
    if (!out.ppy) fail('The file needs one row for each month, quarter or trading day.');
    // Each column is judged on its own: Excel may show one as 1.2% and hold the next as 0.012.
    var ks = Object.keys(raw), U = {}, signs = {}; ks.forEach(function (k) { signs[k] = cells[k].some(function (s) { return /%/.test(s); }); U[k] = units(cells[k], out.ppy); if (o.units && !signs[k]) U[k] = { is: o.units, sure: true }; }); var lead = raw.gross ? 'gross' : 'net', open = ks.filter(function (k) { return !signs[k]; });
    out.units = U[open[0] || lead].is; out.unsigned = open.length > 0; out.sure = !!o.units || ks.every(function (k) { return U[k].sure; }); out.close = ks.some(function (k) { return U[k].close; }); out.mixed = ks.some(function (k) { return U[k].is !== U[lead].is; });
    ks.forEach(function (k) { if (U[k].is === 'percent') { out.percent = true; raw[k] = raw[k].map(function (x, i) { return /%/.test(cells[k][i]) ? x : x / 100; }); } });
    if (ks.some(function (k) { return U[k].is === 'value'; })) {                 // account value or growth of $1: the first row is only the starting point, for every column
      ks.forEach(function (k) { raw[k] = U[k].is === 'value' ? raw[k].slice(1).map(function (x, i) { return x / raw[k][i] - 1; }) : raw[k].slice(1); }); out.start = D[0]; D = D.slice(1); out.converted = true;
    }
    if (out.ppy !== 252) {
      var step = 12 / out.ppy, m = D.map(mon); m.forEach(function (x, i) { if (i && x === m[i - 1]) fail('The file has two rows for ' + iso(D[i]).slice(0, 7) + '.'); if (i && x - m[i - 1] !== step) fail('The file has a gap after ' + iso(D[i - 1]).slice(0, 7) + '. Every ' + (step === 1 ? 'month' : 'quarter') + ' must be there.'); });
      D = m.map(monthEnd); out.start = monthEnd(m[0] - step);
    } else {
      D.forEach(function (d, i) { if (i && d === D[i - 1]) fail('The file lists ' + iso(d) + ' more than once.'); if (i && d - D[i - 1] > 12 * DAY) fail('The file has a gap after ' + iso(D[i - 1]) + '.'); });
      if (!out.start) out.start = D[0] - DAY;
    }
    out.D = D; out.gross = raw.gross || null; out.net = raw.net || null; out.bench = raw.bench || null; return out;
  }

  var compound = function (r) { return r.reduce(function (v, x) { return v * (1 + x); }, 1) - 1; };
  function back(end, y) { var d = new Date(end), m = d.getUTCMonth(), last = new Date(Date.UTC(d.getUTCFullYear(), m + 1, 0)).getUTCDate() === d.getUTCDate(); return last ? Date.UTC(d.getUTCFullYear() - y, m + 1, 0) : Date.UTC(d.getUTCFullYear() - y, m, d.getUTCDate()); }
  /** Returns for each required period ending on `end`. Yearly rates for periods over a year, totals below that. */
  function figures(R, end) {
    var hi = R.D.length; while (hi && R.D[hi - 1] > end) hi--;
    if (!hi || end - R.D[hi - 1] > (R.ppy === 252 ? 7 : 0) * DAY) return null;
    var life = (R.D[hi - 1] - R.start) / DAY / 365.25, out = { end: R.D[hi - 1], life: life, rows: {} };
    PERIODS.forEach(function (p) {
      var from = p[2] ? back(end, p[2]) : R.start; if (p[2] && R.start > from + (R.ppy === 252 ? 7 * DAY : 0)) return;         // too young for this period
      var lo = 0; while (R.D[lo] <= from) lo++;
      var yrs = p[2] || (R.ppy === 252 ? life : (hi - lo) / R.ppy), o = { from: from, years: yrs };
      ['gross', 'net', 'bench'].forEach(function (k) { if (!R[k]) return; var t = compound(R[k].slice(lo, hi)); o[k] = yrs > 1 + 1e-9 ? Math.pow(1 + t, 1 / yrs) - 1 : t; o[k + 'Total'] = t; });
      out.rows[p[0]] = o;
    });
    out.need = PERIODS.filter(function (p) { return p[2] && out.rows[p[0]]; }).map(function (p) { return p[0]; }); if (out.need.length < 3) out.need.push('life');   // the life of the portfolio stands in
    return out;
  }

  var readAs = function (R) { return (R.mixed ? 'The columns are written in different ways. For those with no % sign: ' : '') + (R.units === 'value' ? 'We read them as account values or an index, and worked out the returns from them.' : R.units === 'percent' ? 'We read 1.2 as 1.2%.' : 'We read 0.012 as 1.2%.'); };
  /** Over 100% or under -60% a year for a whole period is nearly always a misread file. */
  var wild = function (f) { return PERIODS.some(function (p) { var o = f.rows[p[0]]; return o && ['gross', 'net', 'bench'].some(function (k) { return o[k] > 1 || o[k] < -0.6; }); }); };
  /** @param a {returns, fee (fraction|null), today 'YYYY-MM-DD', asOf 'YYYY-MM-DD', kind 'accounts'|'fund', ad:{gross:{'1','5','10','life'}, net:{…}}} */
  function check(a) {
    var R = read(a.returns, { map: a.map, units: a.units }), today = Date.parse(a.today), F = [], add = function (level, id, title, text) { F.push({ level: level, id: id, title: title, text: text }); };
    if (a.fee != null && !(a.fee >= 0 && a.fee < 0.2)) fail('Enter the yearly fee as a percent, such as 1.00.');
    if (!R.net) { if (a.fee == null) fail('Your file has returns before fees only. Enter the yearly fee so we can work out returns after fees.'); var keep = Math.pow(1 - a.fee, 1 / R.ppy); R.net = R.gross.map(function (x) { return (1 + x) * keep - 1; }); R.modelFee = a.fee; }
    var asOf = Date.parse(a.asOf); if (!isFinite(asOf)) fail('Enter the date the ad\u2019s figures run to.'); if (asOf > today) fail('The date in the ad is in the future.');
    var y = new Date(today).getUTCFullYear(), yearEnd = Date.UTC(y - 1, 11, 31), january = new Date(today).getUTCMonth() === 0, last = R.D[R.D.length - 1], fund = a.kind === 'fund';
    var at = figures(R, asOf); if (!at) fail('Your returns run from ' + iso(R.start + DAY) + ' to ' + iso(last) + ', so we can\u2019t check figures that run to ' + iso(asOf) + '.' + (R.ppy !== 252 ? ' Use a ' + (R.ppy === 12 ? 'month' : 'quarter') + ' end inside that range.' : ''));
    var use = figures(R, asOf >= yearEnd ? asOf : yearEnd) || null, ad = a.ad || {}, G = ad.gross || {}, N = ad.net || {}, has = function (x) { return x != null && isFinite(x); }, any = PERIODS.some(function (p) { return has(G[p[0]]) || has(N[p[0]]); });
    if (!any) fail('Enter at least one return shown in the ad.');

    // 1. the date
    if (!fund && asOf < yearEnd) {
      if (january && asOf >= Date.UTC(y - 1, 8, 30)) add('check', 'january', 'New year-end figures are due', 'Ads must show figures that run to December 31, ' + (y - 1) + ' or later. SEC staff have said about one month is generally a reasonable time to calculate them, so replace these by the end of January.');
      else add('fix', 'stale', 'The figures are out of date', 'They run to ' + iso(asOf) + '. They must run to December 31, ' + (y - 1) + ' or later.' + (use ? ' The up-to-date figures are below.' : ' Your returns end on ' + iso(last) + ', so add the missing months to get them.'));
    }
    // 2. the periods
    var shown = function (k) { return has(G[k]) || has(N[k]); }, name = function (k) { return PERIODS.filter(function (p) { return p[0] === k; })[0][1].toLowerCase(); };
    if (!fund) { var miss = at.need.filter(function (k) { return !shown(k); }); if (miss.length) add('fix', 'periods', 'Required periods are missing', 'The ad must also show ' + miss.map(function (k) { return k === 'life' ? 'the return since the portfolio began, because it is under ' + (at.rows['5'] ? 'ten' : at.rows['1'] ? 'five' : 'one') + ' year' + (at.rows['1'] ? 's' : '') + ' old' : 'the ' + ({ 1: 'one', 5: 'five', 10: 'ten' })[k] + '-year return'; }).join(', and ') + '. All periods need equal prominence.'); }
    // 3. net beside gross
    var bare = PERIODS.filter(function (p) { return has(G[p[0]]) && !has(N[p[0]]); }); if (bare.length) add('fix', 'net', 'Returns before fees are shown without returns after fees', 'This affects: ' + bare.map(function (p) { return p[1].toLowerCase(); }).join(', ') + '. Show the return after fees beside each one, at least as prominently.');
    // 4. the numbers
    var rows = [], T = 0.00055, near = function (x, z) { return z != null && Math.abs(x - z) <= T; };
    PERIODS.forEach(function (p) {
      var o = at.rows[p[0]];
      [['gross', G, 'before fees'], ['net', N, 'after fees']].forEach(function (s) {
        var c = s[1][p[0]]; if (!has(c)) return;
        if (!o) { add('fix', 'young', 'The ad shows a ' + p[1].toLowerCase().replace(' years', '-year').replace(' year', '-year') + ' return for a younger portfolio', 'Your returns begin on ' + iso(R.start + DAY) + '. If the portfolio is older, add the earlier returns. If not, remove the figure.'); rows.push({ p: p[1], s: s[2], ad: c, calc: null, ok: false }); return; }
        var v = o[s[0]]; if (v == null) { rows.push({ p: p[1], s: s[2], ad: c, calc: null, ok: null }); add('check', 'nogross', 'We couldn\u2019t check returns before fees', 'Your file has only returns after fees. Add a \u201cGross\u201d column to check them.'); return; }
        var ok = near(c, v); rows.push({ p: p[1], s: s[2], ad: c, calc: v, ok: ok }); if (ok) return;
        var why = s[0] === 'net' && o.gross != null && near(c, o.gross) ? 'The ad\u2019s figure is the return before fees.' : o.years > 1 && near(c, o[s[0] + 'Total']) ? 'The ad\u2019s figure is the total for the whole period, not a yearly rate.' : near(c, o.bench) ? 'The ad\u2019s figure is the benchmark\u2019s return.' : o.years > 1 && near(c, o[s[0] + 'Total'] / o.years) ? 'The ad\u2019s figure divides the total by the number of years. That overstates a compounded yearly rate.' : 'Correct it, or find the returns that produced it.';
        add('fix', 'number', p[1] + ' ' + s[2] + ': the ad says ' + pct(c) + ', your returns give ' + pct(v), why);
      });
    });
    // 5. is every fee taken out?
    if (R.gross && !R.modelFee && R.modelFee !== 0) {
      var L = at.rows.life, implied = 1 - Math.pow((1 + L.netTotal) / (1 + L.grossTotal), 1 / Math.max(L.years, 1 / R.ppy));
      if (implied < -1e-6) use = null, add('fix', 'netabove', 'Returns after fees are higher than returns before fees', 'Check that the two columns aren\u2019t swapped.');
      else if (a.fee != null && a.fee - implied > 0.0005) add('fix', 'feeshort', 'The returns after fees don\u2019t take out the whole fee', 'They reflect about ' + pct(implied) + ' a year, but the fee is ' + pct(a.fee) + '. SEC staff described a similar mistake in their December 2026 alert. If your clients really pay less than that, say so beside the figures, or use the full fee.'),
        // never offer figures we just said are wrong: take the whole fee out of the returns before fees
        use = use && figures(Object.assign({}, R, { net: R.gross.map(function (x) { return (1 + x) * Math.pow(1 - a.fee, 1 / R.ppy) - 1; }) }), use.end), R.corrected = a.fee;
      R.implied = implied;
    }
    if (R.modelFee != null) add('check', 'model', 'Returns after fees use a model fee of ' + pct(a.fee) + ' a year', 'A model fee must give a result no higher than your actual fees would, or equal the highest fee charged to the people who will see the ad.');
    if (!fund) add('check', 'accounts', 'Include every account that follows this strategy', 'You may leave some out only if the result isn\u2019t materially better because of it, and the required periods are still shown.');
    if (!R.sure) add('check', 'units', 'Check how we read your numbers', readAs(R)); if (wild(at)) add('fix', 'wild', 'These returns look too large to be real', 'Check whether the numbers in your file are percents, fractions or account values. ' + readAs(R));
    if (R.guessed) add('check', 'guess', 'We read \u201c' + R.guessed + '\u201d as returns before fees', 'If those returns already have fees taken out, name the column \u201cNet\u201d.');
    if (!use) F.forEach(function (f) { f.text = f.text.replace(' The up-to-date figures are below.', ''); });
    var ord = { fix: 0, check: 1 }, seen = {}; F = F.filter(function (f) { var k = f.id === 'number' ? f.title : f.id; return seen[k] ? false : (seen[k] = 1); }).sort(function (p, q) { return ord[p.level] - ord[q.level]; });
    return { findings: F, fixes: F.filter(function (f) { return f.level === 'fix'; }).length, rows: rows, at: at, use: use, yearEnd: iso(yearEnd), fund: fund, today: a.today, asOf: iso(asOf), R: R, from: iso(R.start + DAY), to: iso(last), unit: { 252: 'day', 12: 'month', 4: 'quarter' }[R.ppy] };
  }

  // ---- output ----
  var tr = function (c, tag) { return '<tr>' + c.map(function (x, i) { return i ? '<' + (tag || 'td') + ' class="n">' + x + '</' + (tag || 'td') + '>' : '<th scope="' + (tag ? 'col' : 'row') + '">' + x + '</th>'; }).join('') + '</tr>'; };
  function table(R, f) {
    var cols = [R.gross ? ['gross', 'Before fees'] : null, ['net', 'After fees'], R.bench ? ['bench', 'Benchmark'] : null].filter(Boolean), keys = PERIODS.filter(function (p) { return f.rows[p[0]]; });
    return '<div class="tw"><table><thead>' + tr(['Period ending ' + iso(f.end)].concat(cols.map(function (c) { return c[1]; })), 'th') + '</thead><tbody>' + keys.map(function (p) { var o = f.rows[p[0]]; return tr([p[1] + (p[0] === 'life' ? ' (' + iso(R.start + DAY) + ')' : '') + (o.years < 1 - 1e-9 ? ', total' : '')].concat(cols.map(function (c) { return pct(o[c[0]]); }))); }).join('') + '</tbody></table></div>';
  }
  function body(c, m) {
    var h = '<p class="k">Track record support file' + (m.sample ? ' &middot; example with made-up data' : '') + '</p><h2>' + esc(m.strategy || 'Strategy') + '</h2><p class="m">' + (m.firm ? esc(m.firm) + ' &middot; ' : '') + 'Prepared ' + esc(m.prepared) + ' &middot; Returns from ' + c.from + ' to ' + c.to + '</p>', list = function (lv) { return c.findings.filter(function (f) { return f.level === lv; }).map(function (f) { return '<li><b>' + esc(f.title) + '.</b> ' + esc(f.text) + '</li>'; }).join(''); };
    h += '<p class="v ' + (c.fixes ? 'bad' : 'good') + '">' + (c.fixes ? c.fixes + (c.fixes === 1 ? ' thing' : ' things') + ' to fix in this ad' : 'The figures in the ad match your returns') + '</p>';
    if (c.fixes) h += '<h3>To fix</h3><ol class="bad">' + list('fix') + '</ol>';
    if (c.use) h += '<h3>Figures to use</h3>' + table(c.R, c.use) + '<p class="m">Periods over one year are yearly rates. Shorter ones are totals.' + (c.R.corrected != null ? ' Returns after fees here take out the full ' + pct(c.R.corrected) + ' fee you entered, not the smaller amount in your file.' : '') + '</p>';
    h += '<h3>The ad compared with your returns</h3><div class="tw"><table><thead>' + tr(['Figure, to ' + c.asOf, 'Ad', 'Your returns', 'Result'], 'th') + '</thead><tbody>' + c.rows.map(function (r) { return tr([r.p + ', ' + r.s, pct(r.ad), r.calc == null ? '\u2013' : pct(r.calc), r.ok ? 'Matches' : r.ok === null ? 'Not checked' : 'Fix']); }).join('') + '</tbody></table></div>';
    h += '<h3>To check yourself</h3><ul>' + list('check') + '</ul>';
    h += '<h3>How it was calculated</h3><ul><li>Each ' + c.unit + '\u2019s return is compounded with the next. ' + c.R.D.length.toLocaleString('en-US') + ' ' + c.unit + 's were read.</li>'
      + (c.R.modelFee != null ? '<li>Returns after fees take out ' + pct(c.R.modelFee) + ' a year, spread evenly.</li>' : c.R.implied != null ? '<li>Your returns after fees reflect a fee of about ' + pct(c.R.implied) + ' a year.</li>' : '') + (c.R.converted ? '<li>Your file held account values or an index, so we converted them to returns.</li>' : '') + (c.R.percent ? '<li>Returns were read as percents (1.2 means 1.2%).</li>' : '')
      + '<li>A figure matches if it is within 0.05 of a percentage point.</li>' + (c.fund ? '<li>You told us this is a private fund, so the required periods and end date were not checked. They don\u2019t apply to private funds.</li>' : '') + '</ul>';
    if (m.full) h += '<h3>What changed since the last file</h3>' + (m.previous ? changes(m.previous, snapshot(c, m)) : '<p>No earlier file was added, so there is nothing to compare.</p>');
    h += '<h3>File used</h3><p class="m">Keep this file with your returns. The fingerprint changes if they are altered by even one character.</p>' + m.files.map(function (f) { return '<p class="f"><b>' + esc(f.role) + ':</b> ' + esc(f.name) + '<br><code>' + esc(f.sha256) + '</code></p>'; }).join('');
    return h + '<h3>Limits</h3><p>This checks arithmetic, dates and periods, using returns the firm supplied. Nobody else has confirmed those returns. It doesn\u2019t check how accounts were grouped, the rest of the ad, or your policies. It is not an audit, an attestation by an accountant, or a GIPS verification.</p><p><b>It is not a substitute for the advice of an attorney.</b></p><p><b>Don\u2019t use OverfitGuard\u2019s name in an ad</b> to suggest that anyone verified, approved or audited these results.</p><div class="s"><p>Prepared by</p><p>Reviewed by</p><p>Date</p></div>';
  }
  function snapshot(c, m) {
    var f = c.use || c.at, rows = [['Ad\u2019s figures run to', c.asOf], ['Latest returns', c.to], ['Yearly fee', m.fee == null ? 'not given' : pct(m.fee)]];
    PERIODS.forEach(function (p) { var o = f.rows[p[0]]; if (o) ['gross', 'net'].forEach(function (k) { if (o[k] != null) rows.push([p[1] + (k === 'net' ? ', after fees' : ', before fees'), pct(o[k])]); }); });
    return { v: 1, kind: 'track', strategy: m.strategy || '', prepared: m.prepared, rows: rows, fixes: c.findings.filter(function (x) { return x.level === 'fix'; }).map(function (x) { return x.title; }), file: (m.files[0] || {}).sha256 || '' };
  }
  function readSnapshot(text) {
    var g = /<script type="application\/json" id="support-file">([^<]*)<\/script>/.exec(String(text)), s = null; try { s = JSON.parse(g[1].replace(/\\u003c/g, '<')); } catch (e) { s = null; }
    if (!s || s.v !== 1 || s.kind !== 'track' || !Array.isArray(s.rows) || !Array.isArray(s.fixes)) fail('That is not a track record file saved from this page.'); return s;
  }
  function changes(a, b) {
    var A = {}, rows = []; a.rows.forEach(function (r) { A[r[0]] = r[1]; }); b.rows.forEach(function (r) { var o = A[r[0]] == null ? 'not shown' : A[r[0]]; if (String(o) !== String(r[1])) rows.push([r[0], o, r[1]]); });
    var gone = a.fixes.filter(function (x) { return b.fixes.indexOf(x) < 0; });
    return '<p>Compared with the file prepared ' + esc(a.prepared) + (a.strategy !== b.strategy ? ', which was for <b>' + esc(a.strategy || 'an unnamed strategy') + '</b>' : '') + '. The returns file ' + (a.file === b.file ? 'is the same' : 'has changed') + '.</p>' + (rows.length ? '<div class="tw"><table class="w"><thead><tr><th scope="col">Item</th><th scope="col">Then</th><th scope="col">Now</th></tr></thead><tbody>' + rows.map(function (r) { return '<tr><th scope="row">' + esc(r[0]) + '</th><td>' + esc(r[1]) + '</td><td>' + esc(r[2]) + '</td></tr>'; }).join('') + '</tbody></table></div>' : '<p>No figures changed.</p>') + (gone.length ? '<p><b>No longer flagged:</b> ' + esc(gone.join('; ')) + '.</p>' : '');
  }
  function reportHtml(c, m) { return P.wrap((m.strategy || 'Strategy') + ' - track record support file', body(c, m), m.full ? snapshot(c, m) : null, 'overfitguard.com/track-record-check'); }
  // A yearly reminder the person adds to their own calendar, so we never need their address.
  function reminder(strategy) {
    var y = new Date().getUTCFullYear() + 1, t = String(strategy || 'advertised performance').replace(/[\\;,\r\n]+/g, ' ').slice(0, 80);
    return ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//OverfitGuard//EN', 'BEGIN:VEVENT', 'UID:year-end-' + y + '@overfitguard.com', 'DTSTAMP:' + y + '0101T000000Z', 'DTSTART;VALUE=DATE:' + y + '0110', 'RRULE:FREQ=YEARLY', 'SUMMARY:Update ad performance to December 31', 'DESCRIPTION:' + t + ': replace 1-\\, 5- and 10-year figures by January 31. https://www.overfitguard.com/track-record-check', 'END:VEVENT', 'END:VCALENDAR', ''].join('\r\n');
  }
  /** A made-up composite whose ad has five mistakes. */
  function sample(today) {
    var seed = 77, rnd = function () { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed + 0.5) / 4294967296; }, g = function () { return Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd()); };
    var end = mon(Date.parse(today)) - 1, rows = ['Month,Gross,Net,Benchmark']; for (var m = end - 12 * 14; m <= end; m++) { var z = g(), a = 0.0078 + 0.033 * z, b = 0.0074 + 0.034 * (0.92 * z + 0.39 * g()); rows.push([iso(monthEnd(m)), (a * 100).toFixed(2) + '%', ((a - 0.0085 / 12) * 100).toFixed(2) + '%', (b * 100).toFixed(2) + '%'].join(',')); }
    var y = new Date(Date.parse(today)).getUTCFullYear(), text = rows.join('\n') + '\n', f = figures(read(text), Date.UTC(y - 2, 11, 31)), r = function (x) { return Math.round(x * 1e4) / 1e4; };
    return { firm: 'Example Advisers (not a real firm)', strategy: 'Core Equity Composite', returns: text, fee: 0.0125, asOf: (y - 2) + '-12-31', kind: 'accounts', today: today, ad: { gross: { '1': r(f.rows['1'].gross), '10': r(f.rows['10'].grossTotal / 10) }, net: { '1': r(f.rows['1'].net) } } };
  }
  return { read: read, columns: columns, readAs: readAs, figures: figures, check: check, body: body, reportHtml: reportHtml, readSnapshot: readSnapshot, changes: changes, reminder: reminder, sample: sample, PERIODS: PERIODS };
});
