/* One careful reader for the tables business users export, and the panel that shows how each file was read.
 *
 * A wrong guess about a column gives a wrong answer that looks right. So every guess here is made from the heading AND the
 * contents, every close call is reported as a doubt, every row left out is counted, and the person can change any choice.
 * A role = {key, label, kind:'text'|'money'|'rate'|'date'|'yes'|'ret', re, not, prefer:[re], avoid:[re], need, fits(heading, entries), quiet}.
 * Runs in the browser; nothing is sent. Tests: web/_parity/check_grid.mjs
 */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(require('./ingest.js'), require('./proof.js')); else root.OGGrid = factory(root.OGIngest, root.OGProof); })(typeof self !== 'undefined' ? self : this, function (I, P) {
  'use strict';
  var UNDER = /^\W*(summary|statistics|(number|count|no\.|#) of|(accounts|households|families|clients|rows)( (billed|counted|listed))?\s*:?$|average|median|prepared (by|on)|printed|generated|source\b|notes?\s*:?$|total\b.*\b(billed|charged|collected|fees?|assets|aum|accounts|clients|value))/i, fail = function (m, g, ask) { var e = new P.ProofError(m); if (g) e.grid = g; if (ask) e.ask = true; throw e; }, BLANK = /^(|[-\u2013\u2014]+|n\/?a|none|null|#n\/a|tbd)$/i, TOTAL = /^(grand|sub|report)?[\s-]*totals?\s*(:|$|for\b|of\b|fees?\b|accounts?\b|value\b|assets?\b)|\btotals?:?$/i;      // "Smith Total", not "Total Wellness LLC"
  var blank = function (s) { return BLANK.test(String(s == null ? '' : s).trim()); }, isNum = function (s) { return isFinite(I.cleanNum(s)); };
  /** An amount of money. "1000,000" and "125,0000" could be thousands or decimals, so they are no number at all here. */
  var LONE = /^\D*\d+,\d+\D*$/, GROUP = /^\D*[1-9]\d{0,2},\d{3}\D*$/, money = function (s) { var t = String(s == null ? '' : s).replace(/[\s'\u2019]/g, ''); return !/%/.test(t) && LONE.test(t) && !GROUP.test(t) && !/^\D*0+,0+\D*$/.test(t) ? NaN : I.cleanNum(s); };

  /** CSV with quotes, quoted line breaks, and the line each record starts on. */
  function records(text) {
    text = String(text || '').replace(/^\uFEFF/, ''); var best = null;
    ['\t', '|', ';', ','].forEach(function (d) { var r = split(text, d), n = r.filter(function (x) { return x.c.length > 1; }).length, w = r.slice(0, 40).reduce(function (m, x) { return Math.max(m, x.c.filter(function (y) { return /[a-z]/i.test(y) && !/\d/.test(y); }).length); }, 0); if (!best || n > best.n * 1.05 || n > best.n * 0.95 && w > best.w) best = { r: r, n: n, w: w, d: d }; }); best.r.mark = best.d; return best.r;      // when two marks split the rows equally well, the one that splits the headings is right
  }
  function split(t, d) {
    var out = [], row = [], cell = '', q = false, line = 1, at = 1, end = function () { row.push(cell.replace(/[\u200B\s]+/g, ' ').trim()); cell = ''; };
    for (var i = 0; i < t.length; i++) { var c = t[i];
      if (q) { if (c === '"') { if (t[i + 1] === '"') { cell += '"'; i++; } else q = false; } else { cell += c; if (c === '\n') line++; } continue; }
      if (c === '"' && !cell.trim()) { q = true; cell = ''; } else if (c === d) end(); else if (c === '\n' || c === '\r') { if (c === '\r' && t[i + 1] === '\n') i++; end(); out.push({ c: row, line: at }); row = []; line++; at = line; } else cell += c; }
    if (cell || row.length) { end(); out.push({ c: row, line: at }); } return out.filter(function (r) { return r.c.some(Boolean); });
  }

  /** Custodians' own exports, turned into one plain table. Some put the account in a title above its rows, not in a column:
   *  "Positions for All-Accounts as of ...", then "Individual ...123", then headings and holdings. Others wrap the table in H and T records. */
  var BANNER = /^(positions|transactions|balances|history|activity)\s+for\s+(?:accounts?\s+)?(.+?)\s+as of\s+(.+)$/i;
  function reshape(R) {
    var tops = R.filter(function (r) { return r.c[0] === 'H' && r.c.length > 4; }), t = R[R.length - 1]; if (tops.length && t.c[0] === 'T' && t.c.length <= 3) {
      if (tops.length > 1) fail('There are ' + tops.length + ' reports in this one file. Save each as its own file and add them together.'); if (+t.c[1] > R.length) fail('This file is cut short. It says it has ' + t.c[1] + ' lines, but only ' + R.length + ' are there. Export it again.');
      var day = tops[0].c[5] || ''; R = R.slice(R.indexOf(tops[0]) + 1, -1); if (/^\d{8}$/.test(day) && R.length && !R[0].c.some(function (x) { return /date/i.test(x); })) R = R.map(function (r, i) { return { c: r.c.concat(i ? day : 'As of date'), line: r.line }; }); return { rows: R, source: '' }; }
    var full = function (r) { return r.c.filter(Boolean); }, heads = function (r) { var c = full(r); return c.length > 3 && c.filter(function (x) { return /^(symbol|date|action|description|quantity|price|amount)$/i.test(x); }).length > 2; }, b = null; R.slice(0, 5).some(function (r) { var c = full(r); return c.length === 1 && (b = BANNER.exec(c[0])); }); if (!b) return { rows: R, source: '' };
    var every = /^all([\s-]*accounts?)?$/i, hd = null, order = null, used = {}, name = every.test(b[2]) ? '' : b[2], out = [], words = function (c) { return c.length < 4 && c.every(function (x) { return !isNum(x); }); }, title = function (n) { if (used[n]) fail('Two accounts in this file are both called \u201c' + n + '\u201d. Change one of the titles so we can tell them apart, or export them one at a time.'); used[n] = 1; name = n; }, when = I.parseDay(((/\d{4}[\/-]\d{1,2}[\/-]\d{1,2}|\d{1,2}[\/-]\d{1,2}[\/-]\d{4}/).exec(b[3]) || [''])[0], false), holds = !/transactions|history|activity/i.test(b[1]) && isFinite(when);
    R.forEach(function (r, i) { var c = full(r), m; if (c.length === 1 && (m = BANNER.exec(c[0]))) { if (!every.test(m[2]) && name !== m[2]) title(m[2]); else if (i && !every.test(m[2])) title(m[2]); return; } if (!heads(r) && (words(c) || c.length === 1 && /^\W*\d[\d\s-]{4,}$/.test(c[0])) && R[i + 1] && heads(R[i + 1])) return title(r.c.filter(Boolean).join(', ')); if (c.length === 1) return; if (heads(r)) { order = null; if (hd && hd.join('|') !== r.c.join('|')) order = hd.map(function (x) { return x ? r.c.indexOf(x) : -1; }); if (!hd) { hd = r.c; out.push({ c: ['Account'].concat(r.c, holds ? 'As of date' : []), line: r.line }); } return; } if (!hd || /\btotal$/i.test(r.c[0])) return; var row = order ? order.map(function (k) { return k < 0 ? '' : r.c[k] || ''; }) : r.c.slice(0, hd.length); while (row.length < hd.length) row.push(''); out.push({ c: [name].concat(row, holds ? new Date(when).toISOString().slice(0, 10) : []), line: r.line }); });
    return out.length > 1 ? { rows: out, source: 'Schwab' } : { rows: R, source: '' };
  }

  // 1.250.000 can only be a whole number written the European way. 100.000 is one too when its column or its file says so.
  var DOTS = /^[-+(]?[$\u20AC]?\s?[1-9]\d{0,2}(\.\d{3}){2,}\)?$/, DOT3 = /^[-+(]?[$\u20AC]?\s?[1-9]\d{0,2}(\.\d{3})+\)?$/;
  /** Which counts of digits after a decimal comma to believe in a column: one or two, or as many as cells such as 1.250,500 show. */
  function commas(f, mark) { var n = function (x) { var m = /,(\d+)\D*$/.exec(x); return m ? m[1].length : 0; }, ok = { 0: 1, 1: 1, 2: 1 }, l = f.filter(n), k = l.length > 1 ? n(l[0]) : 0; f.forEach(function (x) { if (/\.\d{3},\d+\D*$/.test(x)) ok[n(x)] = 1; }); if ((k > 3 || k === 3 && mark === ';' && l.some(function (x) { return /\d{4,},/.test(x); })) && l.every(function (x) { return n(x) === k; })) ok[k] = 1; return function (x) { return !!ok[n(x)]; }; }
  function european(cells, mark) { var f = cells.filter(function (x) { return !blank(x) && /\d/.test(x); }), fits = commas(f, mark); if (f.some(function (x) { return /\d,\d{3},\d{3}/.test(x); })) return false; return I.isEuro(f) && f.some(function (x) { return /,/.test(x) && fits(x); }) || f.length > 0 && f.every(function (x) { return DOT3.test(x) || /^[-+(]?\d{1,3}\)?$/.test(x); }) && f.some(function (x) { return DOTS.test(x) || mark === ';' && DOT3.test(x); }); }
  /** 46249 under \u201cOpened\u201d is a date as Excel counts them: days since 1900. */
  var SERIAL = /^[3-6]\d{4}(\.\d+)?$/, serial = function (s) { return SERIAL.test(s) ? (Math.floor(+s) - 25569) * 864e5 : NaN; }, BPS = /^\s*([\d.]+)\s*(bps?|basis points?)\b[\s.]*$/i;
  /** "0.75% per year" is 0.75%: every rate here is for a year. */
  var plainRate = function (s) { s = String(s == null ? '' : s).trim().replace(/^([\d.,]+\s*(?:%|bps?|percent)?(?:\s*(?:per|a) year)?)\s*(?:of|on) (?:the |all |total |billable )*(?:assets?|aum|account|portfolio)( under management| value| balance)?\.?$/i, '$1').replace(/^([\d.,]+)\s*percent\b/i, '$1%'); var m = /^(.*(?:[\d%]|bps?|points?))[\s,]*\(?(?:(?:per|an?|\/)\s*(?:year|yr|annum)|annual(?:ly)?|yearly|p\.?\s?a\.?)\.?\)?$/i.exec(s); return m ? m[1].trim() : s; };
  var LOOKS = {
    text: function () { return true; }, money: function (s) { return isNum(s) || DOTS.test(s) || /\(one merged cell over \d+ rows\)$/.test(s) || /^\W*([a-z]{2,3}(\.[a-z]\.)? ?\$?)? ?\$?\W*\d[\d.,\s'\u2019]*\W*([a-z]{2,3}|us ?\$|euros?|(us )?dollars?|pounds?|\(in [^)]+\))?\W*$/i.test(s); }, ret: isNum, rate: function (s) { s = plainRate(s); return isNum(s) || BPS.test(s) || /standard|schedule|default|see /i.test(s); },
    date: function (s) { return isFinite(I.parseDay(s, false)) || isFinite(I.parseDay(s, true)) || SERIAL.test(s); }, yes: function (s) { return /^(y|n|x|yes|no|true|false|0|1|in|out|included?|excluded?)$/i.test(s); }
  };
  /** A role with raw: true sees the heading as it was typed, so that it can tell "MinFee" from "minfee". */
  var asRole = function (role, h) { return role.raw ? h : h.toLowerCase(); };
  /** How well a column suits a role: 0 = not at all. */
  function suits(role, head, cells) {
    var h = asRole(role, head); if (!h || !role.re.test(h) || role.not && role.not.test(h)) return 0;
    var f = cells.filter(function (x) { return !blank(x); }); if (role.never && f.length && f.filter(function (x) { return role.never.test(x); }).length >= f.length * 0.6 || role.fits && f.length && !role.fits(h, f)) return 0; if (f.length && role.kind !== 'text' && f.filter(LOOKS[role.kind]).length < f.length * 0.34) return 0;
    if (!f.length && role.need) return 1; if (role.kind === 'text' && role.mixed !== true && f.length && f.every(LOOKS.yes) && role.key !== 'account') return 0;
    h = head.toLowerCase(); var s = 10; (role.prefer || []).forEach(function (re, i) { if (re.test(h)) s = Math.max(s, 30 - i); }); (role.avoid || []).forEach(function (re) { if (re.test(h)) s -= 6; }); return Math.max(1, s);
  }

  /** A second row of headings that only holds dates or periods: "Balance on:" and, under it, 7/31, 8/31 and 9/30. */
  var TIMED = /^(\d{1,2}[\/.-]\d{1,2}([\/.-](\d{4}|\d\d))?|\d{4}-\d{1,2}-\d{1,2}|(20\d\d\W*)?(q[1-4]|[1-4]q)(\W*(20)?\d\d)?|(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?(\W+\d{1,2}(st|nd|rd|th)?)?(\W+(20)?\d\d)?|\d{1,2}[ -](jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*([ -](20)?\d\d)?)$/i;
  function second(R, i) { var a = R[i], b = R[i + 1], n = 0; return !!b && b.c.length <= a.c.length + 1 && b.c.every(function (x, j) { if (!x) return true; if (a.c[j] && j && a.c.slice(0, j).every(function (y) { return !y; })) return false; n++; return TIMED.test(x); }) && n > 1 && !b.c[0]; }
  /** The headings on row i. "Q2 2026" and "Q3 2026" on the row above tell two columns called "Value" apart, and dates on the row below belong to the heading over them. */
  function headings(R, i) { if (second(R, i)) { var under = R[i + 1].c, over = ''; return R[i].c.map(function (h, j) { if (h) over = h; return under[j] ? ((h || over) + ' ' + under[j]).trim() : h; }); }
    var head = R[i].c, up = i ? R[i - 1].c : [], twin = function (h) { return h && head.filter(function (x) { return x.toLowerCase() === h.toLowerCase(); }).length > 1; }, was = ''; return up.filter(Boolean).length < 2 ? head.slice() : head.map(function (h, j) { if (up[j]) was = up[j]; else if (!h) was = ''; return twin(h) && was && !isNum(was) ? was + ' ' + h : h; }); }

  /** @param map {role key: column index, or -1 for "not in the file"} overrides the guess. map.alt = {role key: [[column, day]]}: columns that hold it for several dates
   *  -> {head, rows:[{c, line}], map, doubts:[{key, label, picked, other:[index]}], skipped:[{line, why}], at} */
  function read(text, roles, what, map) {
    var R = records(text), mark = R.mark, shaped = R.length > 1 ? reshape(R) : { rows: R, source: '' }; R = shaped.rows; if (R.length < 2) fail('The ' + what + ' file needs a row of headings and at least one row of data.');
    var best = { n: 0 }; R.slice(0, 40).forEach(function (r, i) {
      var f = r.c.filter(Boolean), nameless = f.length === 1 && !r.c[0] && R[i + 1] && I.looksLikeDate(R[i + 1].c[0] || '') && roles.some(function (q) { return q.found; }); if (f.length < 2 && !nameless || r.c.filter(function (x) { return isNum(x) && !/[a-z]{3}/i.test(x); }).length > f.length * 0.34) return; if (f.some(function (x) { return isNum(x) && (/[$%]|\.\d\d$|,\d{3}/.test(x) || /^\W*\d{5,}\W*$/.test(x)); })) return;      // a row with an amount or an account number in it is data, whatever its names say
      var used = {}, n = 0; roles.forEach(function (role) { var k = r.c.findIndex(function (h, j) { return h && !used[j] && role.re.test(asRole(role, h)) && !(role.not && role.not.test(asRole(role, h))); }); if (k >= 0) { used[k] = 1; n += role.need ? 2 : 1; } });
      if (n > best.n) best = { n: n, i: i };
    });
    if (!best.n) fail('We couldn\u2019t find the row of headings in the ' + what + ' file. It needs columns such as ' + roles.filter(function (r) { return r.need || r.show; }).map(function (r) { return r.label; }).join(', ') + '.');
    var head = R[best.i].c.slice(), W = head.length, body = R.slice(best.i + (second(R, best.i) ? 2 : 1)), skipped = [], same = R[best.i].c.join('|').toLowerCase();
    head = headings(R, best.i);
    var cells = function (j) { return body.map(function (r) { return r.c[j] || ''; }); }, score = {}, M = {}, taken = {}, doubts = [];
    roles.forEach(function (role) { score[role.key] = head.map(function (h, j) { return suits(role, h, cells(j)); }); });
    if (map) roles.forEach(function (role) { var v = map[role.key]; if (v != null) { M[role.key] = v < W ? v : -1; if (v >= 0) taken[v] = 1; } });
    // the surest match is settled first, so a narrow role is not robbed by a broad one
    var todo = roles.filter(function (r) { return M[r.key] == null; }); while (todo.length) {
      var top = null; todo.forEach(function (role) { score[role.key].forEach(function (s, j) { if (s && !taken[j]) { var v = s + (role.first || 0); if (!top || v > top.v) top = { v: v, role: role, j: j }; } }); });
      if (!top) break; M[top.role.key] = top.j; taken[top.j] = 1; todo = todo.filter(function (r) { return r !== top.role; });
    }
    todo.forEach(function (r) { M[r.key] = -1; });
    // role.found: dates under a heading such as "Ending", "Datum" or none at all: the only column where every entry is a date
    roles.forEach(function (role) {
      if (!role.found || M[role.key] >= 0 || map && map[role.key] != null) return; var full = body.filter(function (r) { return r.c.filter(Boolean).length > 1; }), l = head.map(function (_, j) { return j; }).filter(function (j) { return !taken[j] && full.length && full.every(function (r) { return I.looksLikeDate(r.c[j] || '') || /^(19|20)\d{6}$/.test(r.c[j]); }); }); if (l.length > 1) l = l.filter(function (j) { return role.found.test(head[j]); });
      if (l.length === 1) { M[role.key] = l[0]; taken[l[0]] = 1; }
    });
    if (map && map.ok) M.ok = String(map.ok); if (map && map.from) M.from = map.from; if (map && map.per) M.per = map.per; if (map && map.types) M.types = map.types; ['alt', 'told', 'late', 'open'].forEach(function (k) { if (map && map[k]) M[k] = map[k]; });
    // a heading that names a role we couldn't fill, because its entries don't fit
    var ignored = []; roles.forEach(function (role) { if (M[role.key] >= 0 || role.quiet || map && map[role.key] === -1) return; head.forEach(function (h, j) { var t = asRole(role, h); if (h && !taken[j] && role.re.test(t) && !(role.not && role.not.test(t)) && !score[role.key][j] && cells(j).some(function (x) { return !blank(x); }) && !ignored.some(function (q) { return q.j === j; })) ignored.push({ j: j, head: h, label: role.label, key: role.key }); }); });
    roles.forEach(function (role) { if (map && map[role.key] != null || M[role.key] < 0 || role.sure) return; var s = score[role.key], p = s[M[role.key]], o = s.map(function (x, j) { return x && j !== M[role.key] && !roles.some(function (q) { return q !== role && M[q.key] === j; }) ? j : -1; }).filter(function (j) { return j >= 0; }); if (o.length) doubts.push({ key: role.key, label: role.label, picked: M[role.key], other: o, close: o.some(function (j) { return s[j] >= p; }) }); });
    var part = { head: head, rows: body, map: M, doubts: doubts, skipped: [], line: R[best.i].line, roles: roles, what: what }; roles.forEach(function (r) { if (r.need && M[r.key] < 0) fail('We couldn\u2019t find the ' + r.label + ' column in the ' + what + ' file. ' + (r.help ? r.help + ' ' : '') + 'Choose it below, or name the column \u201c' + r.label + '\u201d.', part); });
    // 1,250,000.50 without quotes becomes three cells, and the first one would be read as $1
    var PIECE = /^[-($]*\d{1,3}$/, REST = /^\d{3}(\.\d+)?\)?$/, split = function (c) { return c.some(function (x, j) { return PIECE.test(x) && REST.test(c[j + 1] || ''); }); }, cut = function (c) { if (c.length > W) return c.slice(W).some(Boolean) || split(c); var j = M.value; return j >= 0 && PIECE.test(c[j] || '') && REST.test(c[j + 1] || '') && !roles.some(function (r) { return M[r.key] === j + 1; }) && (/^0\d\d/.test(c[j + 1]) || REST.test(c[j + 2] || '') && /^0\d\d/.test(c[j + 2]) || cells(j + 1).filter(isNum).length < body.length / 2); };
    var key = roles.filter(function (r) { return r.key === 'account'; })[0], nums = roles.filter(function (r) { return r.need && r.kind !== 'text'; }), rows = [];
    // a block of figures under the table, such as "Summary" and "Number of accounts, 12"
    var end = body.length, usual = body.reduce(function (m, r) { return Math.max(m, r.c.filter(Boolean).length); }, 0); while (end > 1) { var z = body[end - 1].c.filter(Boolean); if (z.length > 2 || z.length >= usual || !UNDER.test(z[0]) && !TOTAL.test(z[0])) break; end--; }
    if (key) body = body.filter(function (r, i) { if (i < end || TOTAL.test(r.c.filter(Boolean)[0])) return true; skipped.push({ line: r.line, why: 'note' }); return false; });
    body.forEach(function (r) {
      var c = r.c, id = key && M.account >= 0 ? c[M.account] || '' : c[0] || '';
      if (c.join('|').toLowerCase() === same) return skipped.push({ line: r.line, why: 'headings repeated' });
      if (TOTAL.test(id) || TOTAL.test(c.filter(Boolean)[0] || '') || !id && c.some(function (x) { return TOTAL.test(x); })) return skipped.push({ line: r.line, why: 'total' });
      if (key && blank(id)) return skipped.push({ line: r.line, why: 'no account' });
      if (nums.length && nums.every(function (n) { return blank(c[M[n.key]]) || !LOOKS[n.kind](c[M[n.key]]); }) && c.filter(Boolean).length < 3 && id.length > 24) return skipped.push({ line: r.line, why: 'note' });
      if (mark === ',' && cut(c)) fail('Line ' + r.line + ' of the ' + what + ' file, for ' + (id || 'an account') + ', has more entries than it should. A comma inside a number or a name, such as 1,250,000.50, splits it into pieces when there are no quote marks around it. Export the file again, or take those commas out.', part);
      rows.push(r);
    });
    var each = function (r) { return [M[r.key]].concat((M.alt && M.alt[r.key] || []).map(function (q) { return q[0]; }), r.dated ? head.map(function (h, j) { return r.dated(h) ? j : -1; }) : []).filter(function (j, i, l) { return j >= 0 && l.indexOf(j) === i && !roles.some(function (q) { return q !== r && M[q.key] === j; }); }); };
    roles.forEach(function (r) { if (r.kind === 'money') each(r).forEach(function (j) { var col = rows.map(function (q) { return q.c[j] || ''; }), fits; if (!european(col, mark)) return; fits = commas(col, mark); rows = rows.map(function (q) { var v = I.cleanNum(q.c[j], true), c; if (!fits(q.c[j] || '') && /,/.test(q.c[j])) { c = q.c.slice(); c[j] += ' (?)'; return { c: c, line: q.line, o: q.o || q.c }; } if (!isFinite(v) || /%/.test(q.c[j])) return q; c = q.c.slice(); c[j] = (/[\u00A3\u20AC\u00A5]/.exec(q.c[j]) || [''])[0] + v; return { c: c, line: q.line, o: q.o || q.c }; }); }); });
    if (!rows.length) fail('The ' + what + ' file has headings but no rows of data under them.');
    return { above: R.slice(0, best.i).map(function (r) { return r.c.filter(Boolean).join(' '); }).join(' | '), head: head, rows: rows, map: M, doubts: doubts, skipped: skipped, ignored: ignored, line: R[best.i].line, roles: roles, what: what, source: shaped.source || (/Fidelity Brokerage Services/.test(text) ? 'Fidelity' : head.some(function (x) { return /^(clientaccountid|basecurrency)$/i.test(x); }) ? 'Interactive Brokers' : '') };
  }

  // ---- reading cells ----
  var cell = function (g, r, k) { var j = g.map[k]; return j < 0 ? '' : r.c[j] || ''; };
  /** A number, null when empty. Anything else is reported through `bad`, never read as 0. */
  function num(g, r, k, bad) { var s = cell(g, r, k); if (blank(s)) return null; var v = money(s); if (!isFinite(v)) { if (bad) bad(k, s); return null; } return v; }
  /** Yearly rates as fractions, whatever way they were typed. An entry that could mean two rates, or is money, is NaN and its reason is in .why. */
  function rates(g, k) {
    var j = g.map[k]; if (j < 0) return null; var raw = g.rows.map(function (r) { return plainRate(r.c[j] || ''); }), head = g.head[j], why = [], cash = function (s) { return /[$\u00A3\u20AC]|\busd\b|dollar/i.test(s); }, bare = function (s) { return !/%/.test(s) && !cash(s) && !BPS.test(s); };
    var v = raw.map(function (s) { var m = BPS.exec(s); return blank(s) ? null : cash(s) ? NaN : m ? +m[1] / 1e4 : I.cleanNum(s); }), plain = v.filter(function (x, i) { return x && isFinite(x) && bare(raw[i]); }).map(Math.abs).sort(function (a, b) { return a - b; }), mid = plain[plain.length >> 1] || 0, named = /bps|basis/i.test(head);
    // A heading such as "Annual fee" can hold dollars, so 500 there is not taken for basis points.
    var bps = named || mid >= 10 && /\brates?\b/i.test(head) && !raw.some(function (s) { return /%/.test(s); }), two = function (i, a, b) { why[i] = 'Its entry under \u201c' + head + '\u201d, ' + raw[i].slice(0, 20) + ', could mean ' + a + ' or ' + b + '. Add a percent sign, or a dollar sign if it is an amount.'; return NaN; };
    // No adviser charges 5% or a twentieth of a basis point, so each number shows which way it was typed: 1.00 is 1%, 0.01 is 1%.
    var out = v.map(function (x, i) {
      if (x == null) return null; if (cash(raw[i])) { why[i] = '\u201c' + raw[i].slice(0, 20) + '\u201d under \u201c' + head + '\u201d is an amount of money, not a rate. Put it in a column called \u201cFlat yearly fee\u201d.'; return NaN; } if (!isFinite(x) || !bare(raw[i])) return x; var n = Math.abs(x), t = +(+x).toFixed(6);
      if (bps) return n && n < 5 ? two(i, t + '%', t + ' basis point' + (t === 1 ? '' : 's')) : x / 1e4; if (n >= 10) return two(i, '$' + t.toLocaleString('en-US') + ' a year', (t / 100).toFixed(2) + '% (' + t + ' basis points)'); if (n > 0.03 && n < 0.05) return two(i, +(t * 100).toFixed(4) + '%', t + '%'); return n >= 0.05 ? x / 100 : x; });
    out.why = why; return out;
  }
  /** strict: "July 15" has no year, so it is not a date. */
  function dates(g, k, strict) { var j = g.map[k]; if (j < 0) return null; var raw = g.rows.map(function (r) { return (r.c[j] || '').replace(/^(\d{8})[;, ]+\d{4,6}$/, '$1'); }), go = function (df) { return raw.map(function (s) { return blank(s) ? null : strict && /^([a-z]{3,9}\.?[\s-]+\d{1,2}|\d{1,2}[\s-]+[a-z]{3,9}\.?)$/i.test(s) ? NaN : SERIAL.test(s) ? serial(s) : I.parseDay(s, df); }); }, bad = function (l) { return l.filter(function (x) { return x !== null && !isFinite(x); }).length; }, a = go(false), b = go(true), x = bad(a), y = bad(b); return y < x || y === x && P.evenly(b, a) ? b : a; }
  /** Excel shows a long account number as 1.2E+11 and loses its last digits. */
  function lostDigits(id) { return /^\d(\.\d+)?e\+\d+$/i.test(id); }
  var tight = function (s) { return String(s).toUpperCase().replace(/[\s\-_.]/g, ''); };
  /** Account names as keys: spaces, dashes and leading zeros don't matter unless ignoring them would merge two accounts. */
  function keyer(lists) { var loose = {}, clash = {}; lists.forEach(function (l) { var seen = {}; l.forEach(function (id) { var t = tight(id), z = t.replace(/^0+(?=.)/, ''); if (seen[z] && seen[z] !== t) clash[z] = 1; seen[z] = t; }); }); void loose; return function (id) { var t = tight(id), z = t.replace(/^0+(?=.)/, ''); return clash[z] ? t : z; }; }

  // ---- the panel ----
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  /** Shows each choice with an example from the file. onChange(map) is called with the person's choices.
   *  extra = more questions: [{id, label, value, options:[[value, text]], hint}] , answered through onExtra(id, value) */
  function panel(el, g, onChange, extra, onExtra) {
    var name = function (k) { var x = g.head[k]; return x ? x + (g.head.indexOf(x) !== g.head.lastIndexOf(x) ? ' (column ' + (k + 1) + ')' : '') : 'Column ' + (k + 1); }, must = g.must || [], ask = g.doubts.filter(function (d) { return d.close; }).length + (g.ignored || []).length + must.length + (g.control || []).length + (extra || []).filter(function (x) { return x.ask; }).length, eg = function (j) { var r = g.rows.filter(function (x) { return !blank(x.c[j]); })[0]; return r ? r.c[j] : ''; }, id = el.id;
    var h = '<details' + (ask ? ' open' : '') + '><summary>' + (g.title ? g.title : ask ? 'Please check how we read this file' : 'See how we read this file') + '</summary><div class="grid">';
    g.roles.forEach(function (r) { var j = g.map[r.key], d = g.doubts.filter(function (x) { return x.key === r.key; })[0]; if (j < 0 && !r.need && !r.show && !g.head.some(function (x) { return r.re.test(x.toLowerCase()); })) return;
      h += '<div class="fld' + (d && d.close || must.indexOf(r.key) >= 0 ? ' ask' : '') + '"><label for="' + id + '-' + r.key + '">' + esc(r.label) + '</label><select id="' + id + '-' + r.key + '" data-role="' + r.key + '">' + (r.need && j >= 0 ? '' : '<option value="-1">' + (r.need ? 'Choose' : 'Not in this file') + '</option>') + (g.cols && (g.cols[r.key] || []).length > 1 ? '<option value="-2" selected>' + esc(g.cols[r.key].map(function (k) { return g.head[k]; }).join(' + ')) + '</option>' : '') + g.head.map(function (x, k) { return '<option value="' + k + '"' + (k === j ? ' selected' : '') + '>' + esc(name(k)) + '</option>'; }).join('') + '</select><p class="hint">' + (j >= 0 ? 'First entry: ' + esc(eg(j) || 'empty') : '') + (d ? (j >= 0 ? '. ' : '') + 'It could also be ' + d.other.slice(0, 2).map(function (k) { return '\u201c' + esc(name(k)) + '\u201d'; }).join(' or ') + '.' : '') + '</p></div>'; });
    (g.control || []).forEach(function (j) { h += '<div class="fld ask"><label for="' + id + '-c-' + j + '">\u201c' + esc(name(j)) + '\u201d</label><select id="' + id + '-c-' + j + '" data-skip="' + j + '"><option value="">Choose</option>' + ((g.may || {})[j] || []).map(function (q) { return '<option value="k:' + esc(q.key) + '">It is: ' + esc(q.label) + '</option>'; }).join('') + '<option value="ok">It doesn\u2019t change the fee</option></select><p class="hint">First entry: ' + esc(eg(j)) + '. ' + (((g.may || {})[j] || []).length ? 'We can\u2019t tell from its name whether it changes what a client pays.' : (g.what === 'agreements' ? 'It may change what a client pays. If it does, choose it above, or put it in a column we know.' : 'It may change what a client pays. We don\u2019t use it from this file. If it does, put it in your agreements file.')) + '</p></div>'; });
    (extra || []).forEach(function (x) { h += '<div class="fld' + (x.ask ? ' ask' : '') + '"><label for="' + id + '-x-' + x.id + '">' + esc(x.label) + '</label><select id="' + id + '-x-' + x.id + '" data-extra="' + x.id + '">' + x.options.map(function (o) { return '<option value="' + esc(o[0]) + '"' + (String(o[0]) === String(x.value) ? ' selected' : '') + '>' + esc(o[1]) + '</option>'; }).join('') + '</select>' + (x.hint ? '<p class="hint">' + esc(x.hint) + '</p>' : '') + '</div>'; });
    h += '</div>'; if (g.skipped.length) h += '<p class="hint">Left out ' + g.skipped.length + (g.skipped.length === 1 ? ' row' : ' rows') + ': ' + g.skipped.slice(0, 6).map(function (s) { return 'line ' + s.line + ' (' + s.why + ')'; }).join(', ') + (g.skipped.length > 6 ? ' and more' : '') + '.</p>'; if ((g.ignored || []).length) h += '<p class="hint">Not used, because the entries don\u2019t fit: ' + g.ignored.map(function (q) { return '\u201c' + esc(q.head) + '\u201d'; }).join(', ') + '.</p>'; if ((g.unused || []).length) h += '<p class="hint">Not used: ' + g.unused.slice(0, 12).map(function (j) { return '\u201c' + esc(name(j)) + '\u201d'; }).join(', ') + (g.unused.length > 12 ? ' and ' + (g.unused.length - 12) + ' more' : '') + '.</p>';
    el.innerHTML = h + '</details>'; el.hidden = false;
    Array.prototype.forEach.call(el.querySelectorAll('select'), function (s) { s.addEventListener('change', function (e) { e.stopPropagation(); if (s.dataset.extra) return onExtra(s.dataset.extra, s.value); var m = {}; Array.prototype.forEach.call(el.querySelectorAll('select[data-role]'), function (q) { m[q.dataset.role] = +q.value; }); g.roles.forEach(function (r) { if (m[r.key] == null) m[r.key] = g.map[r.key]; }); if (g.map.ok) m.ok = g.map.ok; if (g.map.from) m.from = g.map.from; if (s.dataset.skip) { if (/^k:/.test(s.value)) m[s.value.slice(2)] = +s.dataset.skip; else if (s.value) m.ok = (m.ok || '') + g.head[+s.dataset.skip] + '|'; return onChange(m); } var v = +s.value; if (v >= 0) Object.keys(m).forEach(function (k) { if (k !== s.dataset.role && m[k] === v) m[k] = -1; }); onChange(m); }); });
  }
  /** Every column of a file, an entry from it, and what we use it for, with one button that says it is right. Pages ask for it instead of panel().
   *  v = {id, name, also, l: [{j, name, eg, use, need, fixed, every, now, note}], l.roles, ok, sample, skipped, rest: [{name, eg, fixed}], msg}
   *  on = {use(j, key), often(j, n), right()} */
  function table(el, v, on) {
    var id = v.id, unsaid = function (q) { return q.use === null || !!q.use && !!q.every && q.now === null; }, open = v.l.filter(unsaid).length, row = function (q) {
      var s = id + '-' + q.j, pick = q.fixed && !q.use ? '<span>' + esc(q.fixed) + '</span>' : '<select id="' + s + '" data-j="' + q.j + '" aria-label="How we use \u201c' + esc(q.name) + '\u201d"' + (q.note ? ' aria-describedby="' + s + '-n"' : '') + '>' + (q.use === null ? '<option value="?" selected>Choose</option>' : '') + '<option value=""' + (q.use === '' ? ' selected' : '') + '>Not used</option>' + v.l.roles.map(function (r) { return '<option value="' + esc(r.key) + '"' + (r.key === q.use ? ' selected' : '') + '>' + esc(r.label) + '</option>'; }).join('') + '</select>';
      if (q.use && q.every) pick += '<select id="' + s + '-e" data-e="' + q.j + '" aria-label="What the amounts under \u201c' + esc(q.name) + '\u201d are for">' + (q.now === null ? '<option value="?" selected>Choose</option>' : '') + q.every.map(function (e) { return '<option value="' + e[0] + '"' + (e[0] === q.now ? ' selected' : '') + '>' + esc(e[1]) + '</option>'; }).join('') + '</select>';
      return '<tr' + (unsaid(q) ? ' class="ask"' : q.use ? ' class="on"' : '') + '><th scope="row">' + esc(q.name) + (q.fresh ? '<span class="new">' + esc(q.fresh) + '</span>' : '') + '</th><td>' + (q.seen ? seen(q.seen) : q.eg ? '<span class="eg">Such as </span>' + esc(q.eg.length > 60 ? q.eg.slice(0, 60) + '\u2026' : q.eg) : '\u2013') + '</td><td>' + pick + (q.note ? '<p class="hint" id="' + s + '-n">' + esc(q.note) + '</p>' : '') + '</td></tr>'; };
    /** What is in a column: {top: [entry with its count], more: the rest, opened by hand, empty: how many}. */
    function seen(s) { return s.top.map(esc).join(', ') + (s.more.length ? '<details class="rest"><summary>and ' + s.more.length.toLocaleString('en-US') + ' more</summary>' + s.more.slice(0, 300).map(esc).join(', ') + (s.more.length > 300 ? ' and ' + (s.more.length - 300).toLocaleString('en-US') + ' more' : '') + '</details>' : '') + (s.empty ? '<span class="none">' + (s.top.length ? 'Empty: ' + s.empty.toLocaleString('en-US') : 'Empty') + '</span>' : ''); }
    var front = function (q) { return q.need || q.fresh || unsaid(q); }, l = v.l.filter(front).concat(v.l.filter(function (q) { return !front(q); })), left = v.skipped || [];
    el.innerHTML = '<details' + (v.ok ? '' : ' open') + '><summary>' + (v.how ? esc(v.how) : v.sample || v.plain ? 'How we read ' : v.ok ? 'You confirmed how we read ' : 'Check how we read ') + '\u201c' + esc(v.name) + '\u201d' + (v.also ? esc(v.also) : '') + '</summary>' + (v.sample ? '' : '<p class="hint">Every column in your file is here. ' + (v.said ? esc(v.said) + ' ' : '') + (v.ok ? 'You can still change one.' : (open ? 'Answer the marked ' + (open > 1 ? 'ones' : 'one') + ', change' : 'Change') + ' any that is wrong, then press \u201cThis is right\u201d.') + '</p>') + '<table class="coluse"><thead><tr><th scope="col">Column</th><th scope="col">' + (v.l.some(function (q) { return q.seen; }) ? 'What is in it' : 'An entry') + '</th><th scope="col">How we use it</th></tr></thead><tbody>' + l.map(row).join('') + (v.rest || []).map(function (q) { return '<tr><th scope="row">' + esc(q.name) + '</th><td>' + (q.eg ? esc(q.eg) : '\u2013') + '</td><td>' + esc(q.fixed) + '</td></tr>'; }).join('') + '</tbody></table>'
      + (left.length ? '<p class="hint">Left out ' + left.length + (left.length === 1 ? ' row' : ' rows') + ': ' + left.slice(0, 6).map(function (s) { return 'line ' + s.line + ' (' + s.why + ')'; }).join(', ') + (left.length > 6 ? ' and more' : '') + '.</p>' : '') + (v.ok ? '' : '<p class="right"><button type="button" class="btn btn-primary" id="' + id + '-ok">This is right</button></p>') + '<p class="hint no" role="alert" id="' + id + '-msg">' + esc(v.msg || '') + '</p></details>';
    el.hidden = false; if (v.sample) Array.prototype.forEach.call(el.querySelectorAll('select'), function (s) { s.disabled = true; });
    el.onchange = function (e) { e.stopPropagation(); var d = e.target.dataset; if (d.j != null) on.use(+d.j, e.target.value, e.target.id); else if (d.e != null) e.target.value !== '?' && on.often(+d.e, e.target.value === 'col' ? 'col' : +e.target.value, e.target.id); }; var b = document.getElementById(id + '-ok'); if (b) b.onclick = function () { on.right(); };
  }
  return { table: table, read: read, fail: fail, parseDay: I.parseDay, number: money, records: records, headings: headings, second: second, cell: cell, num: num, rates: rates, dates: dates, keyer: keyer, tight: tight, lostDigits: lostDigits, blank: blank, panel: panel, TOTAL: TOTAL, LOOKS: LOOKS };
});
