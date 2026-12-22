/* OverfitGuard input reader. Turns pasted text / CSV into an ordered series of numbers, in the browser.
 *
 * The audit seals the LAST 35% of the series as its holdout, so reading the wrong column, the wrong
 * decimal mark or the wrong date order yields a confident verdict about the wrong thing. This module
 * therefore reports what it read (column, date span, order, frequency) so the page can show it.
 * Tests: web/_parity/check_ingest.mjs, check_parser.mjs, check_fuzz.mjs.
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.OGIngest = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  var MONTHS = ['jan','feb','mar','apr','may','jun','jul','aug','sep','oct','nov','dec'];
  var MON = '(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\\.?';
  var DAY = 86400000;

  // Tolerates %, currency, thousands separators, (accounting) and trailing-minus negatives, unicode
  // dashes. `euro` says the column uses a decimal comma, which settles cells like "1,234".
  function cleanNum(s, euro) {
    if (s == null) return NaN;
    s = String(s).replace(/^[\uFEFF\u200B]+/, '').trim();
    if (s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"') s = s.slice(1, -1).replace(/""/g, '"').trim();
    if (!s) return NaN;
    var pct = /%/.test(s);
    s = s.replace(/[\u2212\u2012\u2013\u2014]/g, '-').replace(/^(usd|eur|gbp|chf)\s*/i, '').replace(/[%\s$\u00A3\u20AC\u00A5\u20B9'\u2019]/g, '');
    var neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }          // (123) and (0.40%)
    else if (/^[\d.,]+-$/.test(s)) { neg = true; s = s.slice(0, -1); }    // 123.45-
    var c = s.lastIndexOf(','), d = s.lastIndexOf('.');
    if (c >= 0 && d >= 0) s = c > d ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');   // the last mark is the decimal
    else if (c >= 0) {
      var grouped = /^[-+]?[1-9]\d{0,2}(,\d{3})+$/.test(s);               // never "0,004": a group can't start with 0
      s = grouped && !(euro && s.split(',').length === 2) ? s.replace(/,/g, '') : s.replace(',', '.');
    } else if (d >= 0 && euro && /^[-+]?[1-9]\d{0,2}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
    s = s.replace(/^\+/, '');
    if (!s) return NaN;
    var v = Number(s);
    if (!isFinite(v)) return NaN;
    if (neg) v = -Math.abs(v);
    return pct ? v / 100 : v;
  }

  // Does this column use a decimal comma? Only when a cell can't be read any other way and none disagrees.
  function isEuro(cells) {
    var yes = false;
    for (var i = 0; i < cells.length; i++) {
      var s = String(cells[i] == null ? '' : cells[i]).replace(/[^\d.,]/g, '');
      var c = s.lastIndexOf(','), d = s.lastIndexOf('.');
      if (d > c && (c >= 0 || !/^[1-9]\d{0,2}(\.\d{3})+$/.test(s))) return false;
      if (c > d && (d >= 0 || (s.indexOf(',') === c && !/^[1-9]\d{0,2},\d{3}$/.test(s)))) yes = true;
    }
    return yes;
  }

  function looksLikeDate(s) {
    s = String(s).trim();
    return /^\d{4}[-\/.]\d{1,2}([-\/.]\d{1,2}|$)/.test(s) && !/^\d+\.\d+$/.test(s) ||
           /^\d{1,2}([-\/.])\d{1,2}\1\d{2,4}(\D|$)/.test(s) ||
           /^\d{1,2}[-\/]\d{4}$/.test(s) ||
           /^\d{1,2}[-\/\s](jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(s) ||
           /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?[-\/\s]*\d/i.test(s) ||
           /^\d{8}$/.test(s) ||
           /^\d{4}[-\s]?q[1-4]$/i.test(s);
  }

  // Calendar day as ms (UTC), or NaN. dayFirst settles 03/04/2024.
  function parseDay(s, dayFirst) {
    s = String(s == null ? '' : s).trim();
    var m, y, mo, d = 1;
    if ((m = /^(\d{4})[-\/.](\d{1,2})(?:[-\/.](\d{1,2}))?(?!\d)/.exec(s))) { y = +m[1]; mo = +m[2]; d = +(m[3] || 1); }
    else if ((m = /^((?:19|20)\d{2})(\d{2})(\d{2})$/.exec(s))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else if ((m = /^(\d{1,2})([-\/.])(\d{1,2})\2(\d{4}|\d{2})(?!\d)/.exec(s))) { y = +m[4]; mo = +(dayFirst ? m[3] : m[1]); d = +(dayFirst ? m[1] : m[3]); }
    else if ((m = /^(\d{1,2})[-\/](\d{4})$/.exec(s))) { y = +m[2]; mo = +m[1]; }
    else if ((m = new RegExp('^(\\d{1,2})[-\\/\\s]+' + MON + '[-\\/\\s,]+(\\d{4}|\\d{2})(?!\\d)', 'i').exec(s))) { d = +m[1]; mo = MONTHS.indexOf(m[2].toLowerCase()) + 1; y = +m[3]; }
    else if ((m = new RegExp('^' + MON + '\\s+(\\d{1,2}),?\\s+(\\d{4})(?!\\d)', 'i').exec(s))) { mo = MONTHS.indexOf(m[1].toLowerCase()) + 1; d = +m[2]; y = +m[3]; }
    else if ((m = new RegExp('^' + MON + "[-\\/\\s,']*(\\d{4}|\\d{2})$", 'i').exec(s))) { mo = MONTHS.indexOf(m[1].toLowerCase()) + 1; y = +m[2]; }
    else return NaN;
    if (y < 100) y += y < 70 ? 2000 : 1900;
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return NaN;
    return Date.UTC(y, mo - 1, d);
  }

  // Split one CSV/TSV line, respecting "double quotes" (so a quoted "$1,234.56" survives).
  function splitLine(line, delim) {
    if (delim !== ',' && delim !== ';') return line.split(delim);
    var out = [], cur = '', q = false;
    for (var i = 0; i < line.length; i++) {
      var ch = line[i];
      if (q) { if (ch === '"') { if (line[i + 1] === '"') { cur += '"'; i++; } else q = false; } else cur += ch; }
      else if (ch === '"') q = true;
      else if (ch === delim) { out.push(cur); cur = ''; }
      else cur += ch;
    }
    out.push(cur); return out;
  }

  function mode(counts) {
    var n = {}, best = 0;
    counts.forEach(function (c) { n[c] = (n[c] || 0) + 1; });
    Object.keys(n).forEach(function (k) { if (!best || n[k] > n[best] || (n[k] === n[best] && +k > +best)) best = k; });
    return +best;
  }

  // The delimiter that splits most lines into the same field count > 1, else null (whitespace / one column).
  // Semicolon is tried before comma: "01.02.2024;0,004" also splits evenly on its decimal comma.
  function chooseDelim(lines) {
    var sample = lines.slice(0, 40), need = Math.ceil(sample.length * 0.6);
    if (sample.filter(function (l) { return isFinite(cleanNum(l)); }).length >= Math.ceil(sample.length * 0.8)) return null;
    var cands = ['\t', ';', ','];
    for (var i = 0; i < cands.length; i++) {
      var counts = sample.map(function (l) { return splitLine(l, cands[i]).length; }), m = mode(counts);
      if (m >= 2 && counts.filter(function (c) { return c === m; }).length >= need) return cands[i];
    }
    return null;
  }

  function toRows(text) {
    var lines = String(text).split(/\r\n|\n|\r/).map(function (l) { return l.replace(/^[\uFEFF\u200B]+/, '').replace(/^ +| +$/g, ''); })
      .filter(function (l) { return l.trim().length; });
    var delim = lines.length ? chooseDelim(lines) : null;
    var rows = lines.map(function (l) {
      if (delim) return splitLine(l, delim).map(function (c) { return c.trim(); });
      l = l.trim().replace(/ +%/g, '%').replace(/([$\u00A3\u20AC]) +/g, '$1');             // "0.5 %", "$ 12"
      if (l[0] === '"' && l[l.length - 1] === '"') return [l];
      return l.split(/[ \t]+/);                                                              // a no-break space groups digits
    });
    return { rows: rows, delim: delim };
  }

  // Fund-style performance table: Year | Jan ... Dec | YTD.
  function fundTable(rows, delim) {
    for (var h = 0; h < Math.min(rows.length, 25); h++) {
      var cols = MONTHS.map(function (m) {
        for (var c = 0; c < rows[h].length; c++) if (new RegExp('^' + m + '[a-z]*\\.?$', 'i').test(rows[h][c])) return c;
        return -1;
      });
      if (cols.some(function (c) { return c < 0; })) continue;
      var byYear = {}, all = [], repeated = false;
      for (var r = h + 1; r < rows.length; r++) {
        var ym = /^((?:19|20)\d{2})\b/.exec(rows[r][0] || '');
        if (!ym) continue;
        if (byYear[ym[1]]) { repeated = true; continue; }
        var cells;
        if (!delim && rows[r].length < rows[h].length) {                  // pasted with spaces: blank months collapsed
          cells = rows[r].slice(1);
          if (rows[h].length > 13) cells = cells.slice(0, cells.length - (rows[h].length - 13));
        } else cells = cols.map(function (c) { return rows[r][c]; });
        byYear[ym[1]] = cells; all = all.concat(cells);
      }
      var years = Object.keys(byYear).sort();
      if (!years.length) continue;
      var euro = isEuro(all), out = [];
      years.forEach(function (y) { byYear[y].forEach(function (v) { var x = cleanNum(v, euro); if (isFinite(x)) out.push(x); }); });
      if (out.length < 2) continue;
      return { values: out, layout: 'fund-table', column: null, order: 'asc', from: years[0], to: years[years.length - 1], ppy: 12, repeated: repeated, tradeLog: false, skipped: 0 };
    }
    return null;
  }

  var NOT_THE_STRATEGY = /bench|s ?& ?p|\bspx?\b|\bspy\b|nasdaq|\bqqq\b|msci|russell|\bindex\b|risk ?free|\brf\b|alpha|\bbeta\b|cumul|\bcum\b|\bytd\b|\bitd\b|draw ?down|\bdd\b|volume|factor|\btrades?\b|\bcount\b|quantity|\bqty\b|\bfees?\b|commission|\bswap\b/;
  // Lower is better. Periodic returns beat profit amounts, which beat balances and prices.
  function columnRank(name) {
    if (!name) return 9;
    var ret = /return|\brets?\b|performance/.test(name), pct = /%|percent|pct|\bchange\b|\bchg\b|\bgain/.test(name);
    var rank = ret ? 2 : pct ? 3 : /pnl|p ?& ?l|p\/l|profit/.test(name) ? 4 :
      /adj.*close/.test(name) ? 5 : /equity|balance|\bnav\b|net liq|account value|total value/.test(name) ? 6 : /\bclose\b|\bprice\b/.test(name) ? 7 : 9;
    if (rank === 9) return NOT_THE_STRATEGY.test(name) ? 20 : 9;
    if (/\bnet|after fee/.test(name)) rank -= 0.5;
    if (ret && pct) rank -= 0.2;
    return NOT_THE_STRATEGY.test(name) ? rank + 20 : rank;
  }

  var BLANK = /^(|-+|\u2013|\u2014|\.|n\.?\/?a\.?|#n\/a|nan|null|none)$/i;
  var SUMMARY_ROW = /^(grand )?(total|sum|average|avg|mean|median|std|st\.? ?dev|ytd|cumulative|annuali[sz]ed|sharpe|min|max)\b/i;

  function parseInput(text) {
    var none = { values: [], layout: 'empty', column: null, order: null, from: null, to: null, ppy: null, tradeLog: false, skipped: 0 };
    var t = toRows(text), rows = t.rows;
    if (!rows.length) return none;
    var fund = fundTable(rows, t.delim);
    if (fund) return fund;

    var width = mode(rows.map(function (r) { return r.length; }));
    // Header = the last all-text row in the preamble. Rows above it are titles and account details.
    var head = -1, wide = t.delim !== null;
    for (var i = 0; i < Math.min(rows.length - 1, 25); i++) {
      var filled = rows[i].filter(function (c) { return c !== ''; });
      var texty = filled.length > 0 && filled.every(function (c) { return !isFinite(cleanNum(c)) && !looksLikeDate(c); });
      if (texty && (!wide || (rows[i].length === width && filled.length >= Math.min(2, width)))) head = i;
      else if (filled.some(looksLikeDate) && rows[i].length === width && filled.some(function (c) { return isFinite(cleanNum(c)); })) break;   // data started
    }
    if (head < 0 && rows[0].some(function (c) { return c !== '' && !isFinite(cleanNum(c)) && !looksLikeDate(c); })) head = 0;
    var header = head >= 0 && rows[head].length === width ? rows[head].map(function (c) { return c.toLowerCase().replace(/_/g, ' '); }) : null;
    var data = rows.slice(head + 1);
    while (data.length > 1 && SUMMARY_ROW.test(data[data.length - 1][0] || '')) data.pop();
    if (!data.length) return none;

    var ncol = data.reduce(function (n, r) { return Math.max(n, r.length); }, 0);
    function column(c) { return data.map(function (r) { return r[c]; }); }
    function ratio(c, ok) { var f = column(c).filter(function (v) { return v !== undefined && !BLANK.test(v); }); return f.length ? f.filter(ok).length / f.length : 0; }

    var dateCol = -1;
    for (var c = 0; c < ncol && dateCol < 0; c++) if (ncol > 1 && ratio(c, function (v) { return isFinite(parseDay(v, false)) || isFinite(parseDay(v, true)); }) > 0.8) dateCol = c;

    var col = -1, best = Infinity;
    for (c = ncol - 1; c >= 0; c--) {
      if (c === dateCol || ratio(c, function (v) { return isFinite(cleanNum(v)); }) <= 0.8) continue;
      var rk = header ? columnRank(header[c]) : 9;
      if (rk < best || (rk === best && rk < 9)) { best = rk; col = c; }   // named columns: first match; unnamed: last column
    }
    if (col < 0) col = ncol - 1;

    var cells = column(col), euro = isEuro(cells), pts = [], skipped = 0;
    for (var k = 0; k < data.length; k++) {
      var x = cleanNum(cells[k], euro);
      if (isFinite(x)) pts.push({ x: x, raw: dateCol >= 0 ? data[k][dateCol] : null });
      else skipped++;
    }
    var info = { values: pts.map(function (p) { return p.x; }), layout: 'column', column: header ? rows[head][col] || null : null, order: null, from: null, to: null, ppy: null, tradeLog: false, skipped: skipped };
    if (dateCol < 0 || pts.length < 2) return info;

    // Date order. Try month-first and day-first; keep the reading that runs in one direction.
    var readings = [false, true].map(function (dayFirst) {
      var days = pts.map(function (p) { return parseDay(p.raw, dayFirst); }), up = 0, down = 0, bad = 0;
      for (var j = 0; j < days.length; j++) {
        if (!isFinite(days[j])) { bad++; continue; }
        if (j && days[j] > days[j - 1]) up++; else if (j && days[j] < days[j - 1]) down++;
      }
      return { days: days, up: up, down: down, bad: bad, messy: bad * 2 + Math.min(up, down) };
    });
    var rd = readings[1].messy < readings[0].messy ? readings[1] : readings[0];
    if (rd.bad || rd.up + rd.down === 0) return info;
    if (rd.up && rd.down) { info.order = 'unsorted'; return info; }
    var days = rd.days;
    if (rd.down) { info.values.reverse(); days = days.slice().reverse(); info.order = 'reversed'; } else info.order = 'asc';
    info.from = new Date(days[0]).toISOString().slice(0, 10);
    info.to = new Date(days[days.length - 1]).toISOString().slice(0, 10);
    var gaps = [], same = 0;
    for (var g = 1; g < days.length; g++) { var gap = Math.round((days[g] - days[g - 1]) / DAY); if (gap === 0) same++; gaps.push(gap); }
    info.tradeLog = same / gaps.length > 0.1;
    if (gaps.length >= 4 && !info.tradeLog) {
      var med = gaps.sort(function (a, b) { return a - b; })[Math.floor(gaps.length / 2)];
      info.ppy = med <= 4 ? 252 : med >= 6 && med <= 8 ? 52 : med >= 28 && med <= 31 ? 12 : null;
    }
    return info;
  }

  function parseReturns(text) { return parseInput(text).values; }

  // Screener: every numeric column is one candidate, except dates and a running row number. A repeated
  // name gets a suffix: merging two candidates would understate how many were tried.
  function parseCandidates(text) {
    var rows = toRows(text).rows, cols = {};
    if (!rows.length) return cols;
    var named = rows[0].some(function (c) { return c !== '' && !isFinite(cleanNum(c)) && !looksLikeDate(c); });
    var data = rows.slice(named ? 1 : 0), ncol = data.reduce(function (n, r) { return Math.max(n, r.length); }, 0);
    for (var c = 0; c < ncol; c++) {
      var cells = data.map(function (r) { return r[c]; }), filled = cells.filter(function (v) { return v !== undefined && v !== ''; });
      if (!filled.length || filled.filter(function (v) { return isFinite(parseDay(v, false)) || isFinite(parseDay(v, true)); }).length / filled.length > 0.8) continue;
      var euro = isEuro(cells), vals = cells.map(function (v) { return cleanNum(v, euro); });
      if (vals.filter(isFinite).length / filled.length <= 0.8) continue;
      if (c === 0 && vals.length > 2 && vals.every(function (v, i) { return i === 0 || v - vals[i - 1] === 1; })) continue;
      var name = (named && rows[0][c]) || ('cfg_' + c), base = name, n = 2;
      while (Object.prototype.hasOwnProperty.call(cols, name)) name = base + ' (' + (n++) + ')';
      cols[name] = vals;
    }
    return cols;
  }

  // One sentence a person can check against their own file.
  function describe(info, ppy, converted) {
    var freq = { 252: 'daily', 52: 'weekly', 12: 'monthly' }, f = freq[ppy] ? freq[ppy] + ' ' : '';
    var s = 'We read ' + info.values.length.toLocaleString('en-US') + ' ' + f + 'returns';
    if (info.layout === 'fund-table') s += ' from your year-by-month table (' + info.from + ' to ' + info.to + '; yearly totals ignored)';
    else {
      if (info.column) s += ' from the column \u201c' + info.column + '\u201d';
      if (info.from) s += ', ' + info.from + ' to ' + info.to;
    }
    s += '.';
    if (converted) s += ' They were converted from the amounts in your file.';
    if (info.order === 'reversed') s += ' Your file lists the newest first, so we put it in date order.';
    if (info.order === 'unsorted') s += ' The dates are not in order. Sort your file by date and run it again: the test depends on the most recent data being last.';
    if (info.order === null) s += ' We assumed the oldest is first and the most recent is last.';
    if (info.tradeLog) s += ' Several rows share a date, so this looks like a list of trades. The Sharpe figures assume one row per period, so treat them as approximate, or total your results by day first.';
    if (info.repeated) s += ' Some years appear more than once; we used the first row for each.';
    if (info.skipped) s += ' ' + info.skipped + (info.skipped === 1 ? ' row had' : ' rows had') + ' no number and ' + (info.skipped === 1 ? 'was' : 'were') + ' skipped.';
    if (info.ppy && ppy && info.ppy !== ppy) s += ' Your dates look ' + freq[info.ppy] + ', but the return frequency is set to ' + (freq[ppy] || ppy) + '.';
    return s;
  }

  return { cleanNum: cleanNum, looksLikeDate: looksLikeDate, parseDay: parseDay, splitLine: splitLine, chooseDelim: chooseDelim,
    parseInput: parseInput, parseReturns: parseReturns, parseCandidates: parseCandidates, describe: describe };
});
