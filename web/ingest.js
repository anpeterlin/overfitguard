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
  var WEEKDAY = /^(mon|tue|wed|thu|fri|sat|sun)[a-z]*\.?,?\s+(?=\S)/i;   // "Mon, 01 Jan 2024"

  // Tolerates %, currency, thousands separators, (accounting) and trailing-minus negatives, unicode
  // dashes. `euro` says the column uses a decimal comma, which settles cells like "1,234".
  function cleanNum(s, euro) {
    if (s == null) return NaN;
    s = String(s).replace(/^[\uFEFF\u200B]+/, '').trim();
    if (s.length >= 2 && s[0] === '"' && s[s.length - 1] === '"') s = s.slice(1, -1).replace(/""/g, '"').trim();
    if (!s) return NaN;
    var pct = /%/.test(s);
    s = s.replace(/[\u2212\u2012\u2013\u2014]/g, '-').replace(/^(usd|eur|gbp|chf|cad|aud|nzd|hkd|sgd|jpy|inr|sek|nok|dkk|mxn|ils|zar)\s*/i, '').replace(/[%\s$\u00A3\u20AC\u00A5\u20B9'\u2019]/g, '');
    var neg = false;
    if (/^\(.*\)$/.test(s)) { neg = true; s = s.slice(1, -1); }          // (123) and (0.40%)
    else if (/^[\d.,]+-$/.test(s)) { neg = true; s = s.slice(0, -1); }    // 123.45-
    var c = s.lastIndexOf(','), d = s.lastIndexOf('.');
    if (c >= 0 && d >= 0) {
      // Both marks: one must group digits. Otherwise it's two cells, e.g. "-0.004,20160131".
      if (!/^[-+]?[1-9]\d{0,2}((,\d{2,3})*,\d{3}(\.\d*)?|(\.\d{3})+,\d*)$/.test(s)) return NaN;
      s = c > d ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');   // the last mark is the decimal
    } else if (c >= 0) {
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

  /** The same question for a column of returns. "1,234%" can only be 1.234%, and so is "1,234" in a file split by semicolons when no cell says otherwise. */
  function commaIsPoint(cells, semicolons) {
    if (isEuro(cells)) return true;
    var f = cells.map(function (c) { return String(c == null ? '' : c).replace(/[^\d.,]/g, ''); }).filter(Boolean);
    return (semicolons || cells.some(function (c) { return /%/.test(c); })) && f.some(function (s) { return /,/.test(s); }) && f.every(function (s) { return /^([1-9]\d{0,2},\d{3}|\d+)$/.test(s); });
  }

  function looksLikeDate(s) {
    s = String(s).trim().replace(WEEKDAY, '');
    return /^\d{4}[-\/.]\d{1,2}([-\/.]\d{1,2}|$)/.test(s) && !/^\d+\.\d+$/.test(s) ||
           /^\d{1,2}([-\/.])\d{1,2}\1\d{2,4}(\D|$)/.test(s) ||
           /^\d{1,2}[-\/]\d{4}$/.test(s) ||
           /^\d{1,2}[-\/\s](jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(s) ||
           /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?[-\/\s]*\d/i.test(s) ||
           /^\d{8}$/.test(s) ||
           /^\d{4}[-\s]?q[1-4]$/i.test(s) || /^q[1-4][-\s']*\d{4}$/i.test(s);
  }

  // Calendar day as ms (UTC), or NaN. dayFirst settles 03/04/2024.
  function parseDay(s, dayFirst) {
    s = String(s == null ? '' : s).trim().replace(WEEKDAY, '');
    var m, y, mo, d = 1;
    if ((m = /^(\d{4})[-\s]?q([1-4])$/i.exec(s))) { y = +m[1]; mo = m[2] * 3; }
    else if ((m = /^q([1-4])[-\s']*(\d{4})$/i.exec(s))) { y = +m[2]; mo = m[1] * 3; }
    else if ((m = /^(\d{4})[-\/.](\d{1,2})(?:[-\/.](\d{1,2}))?(?!\d)/.exec(s))) { y = +m[1]; mo = +m[2]; d = +(m[3] || 1); }
    else if ((m = /^((?:19|20)\d{2})(\d{2})(\d{2})$/.exec(s))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else if ((m = /^(\d{1,2})([-\/.])(\d{1,2})\2(\d{4}|\d{2})(?!\d)/.exec(s))) { y = +m[4]; mo = +(dayFirst ? m[3] : m[1]); d = +(dayFirst ? m[1] : m[3]); }
    else if ((m = /^(\d{1,2})[-\/](\d{4})$/.exec(s))) { y = +m[2]; mo = +m[1]; }
    else if ((m = new RegExp('^(\\d{1,2})[-\\/\\s]+' + MON + '[-\\/\\s,]+(\\d{4}|\\d{2})(?!\\d)', 'i').exec(s))) { d = +m[1]; mo = MONTHS.indexOf(m[2].toLowerCase()) + 1; y = +m[3]; }
    else if ((m = new RegExp('^' + MON + '\\s+(\\d{1,2}),?\\s+(\\d{4})(?!\\d)', 'i').exec(s))) { mo = MONTHS.indexOf(m[1].toLowerCase()) + 1; d = +m[2]; y = +m[3]; }
    else if ((m = new RegExp('^' + MON + "[-\\/\\s,']*(\\d{4}|\\d{2})$", 'i').exec(s))) { mo = MONTHS.indexOf(m[1].toLowerCase()) + 1; y = +m[2]; }
    else return NaN;
    if (y < 100) y += y < 70 ? 2000 : 1900;
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return NaN;
    if (d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) return NaN;           // February 30 is a typing mistake, not March 2
    return Date.UTC(y, mo - 1, d);
  }

  // ---- the days a market is closed ----
  // New York's holidays, and the days it closed for a funeral, an attack or a storm. A New Year's Day on a Saturday is not made up.
  var ONCE = '1985-09-27 1994-04-27 2001-09-11 2001-09-12 2001-09-13 2001-09-14 2004-06-11 2007-01-02 2012-10-29 2012-10-30 2018-12-05 2025-01-09'.split(' ').map(function (s) { return Date.parse(s); }), SHUT = {};
  function nth(y, m, wd, n) { var d = new Date(Date.UTC(y, m, 1)).getUTCDay(); return Date.UTC(y, m, 1 + (wd - d + 7) % 7 + 7 * (n - 1)); }
  function goodFriday(y) { var a = y % 19, b = Math.floor(y / 100), c = y % 100, h = (19 * a + b - (b >> 2) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30, l = (32 + 2 * (b % 4) + 2 * (c >> 2) - h - c % 4) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), n = h + l - 7 * m + 114; return Date.UTC(y, Math.floor(n / 31) - 1, n % 31 + 1) - 2 * DAY; }
  function holidays(y) {
    if (SHUT[y]) return SHUT[y]; var o = SHUT[y] = {}, near = function (m, d) { var t = Date.UTC(y, m, d), w = new Date(t).getUTCDay(); return w === 6 ? t - DAY : w === 0 ? t + DAY : t; }, may = Date.UTC(y, 4, 31);
    [near(6, 4), near(11, 25), nth(y, 1, 1, 3), goodFriday(y), may - (new Date(may).getUTCDay() + 6) % 7 * DAY, nth(y, 8, 1, 1), nth(y, 10, 4, 4)].concat(new Date(Date.UTC(y, 0, 1)).getUTCDay() === 6 ? [] : near(0, 1), y >= 1998 ? nth(y, 0, 1, 3) : [], y >= 2022 ? near(5, 19) : []).forEach(function (d) { o[d] = 1; });
    return o;
  }
  /** Was New York open? */
  function tradingDay(d) { var x = new Date(d); return x.getUTCDay() % 6 > 0 && !holidays(x.getUTCFullYear())[d] && ONCE.indexOf(d) < 0; }
  /** What a daily record's own rows say about when its market was open. Works for New York, for other countries, for a row every weekday and for every day of the week.
   *  -> {sure: we know which days to expect, due(a, b): the days after a, up to and including b, when a row is expected, missed(a, b): those with no row} */
  function calendar(D) {
    var has = {}, a = D[0], b = D[D.length - 1], n = 0, hol = 0, bonds = 0, open = 0, week = function (d) { return new Date(d).getUTCDay() % 6 > 0; }; D.forEach(function (d) { has[d] = 1; if (!week(d)) n++; });
    var every = n > D.length / 7, bond = function (d) { var x = new Date(d), y = x.getUTCFullYear(); return d === nth(y, 9, 1, 2) || d === Date.UTC(y, 10, 11); };        // Columbus Day and Veterans Day close the bond market only
    n = 0; for (var d = a; d <= b; d += DAY) if (week(d)) { if (!tradingDay(d)) { n++; if (has[d]) hol++; } if (bond(d)) { bonds++; if (has[d]) open++; } }
    var ny = hol <= n / 4, noBonds = ny && bonds > 1 && !open;
    // elsewhere, a date that never has a row in any other year is a holiday there
    var never = function (d) { var x = new Date(d), seen = 0; for (var y = new Date(a).getUTCFullYear(); y <= new Date(b).getUTCFullYear(); y++) { var t = Date.UTC(y, x.getUTCMonth(), x.getUTCDate()); if (t === d || t < a || t > b || !week(t)) continue; if (has[t]) return false; seen++; } return seen > 0; };
    var expected = function (d) { return every || tradingDay(d) && !(noBonds && bond(d)) && (ny || !!has[d] || !never(d)); }, due = function (from, to) { var o = []; for (var d = from + DAY; d <= to; d += DAY) if (expected(d)) o.push(d); return o; };
    return { sure: every || ny, ny: ny && !every, due: due, missed: function (from, to) { return due(from, to).filter(function (d) { return !has[d]; }); }, has: function (d) { return !!has[d]; } };
  }

  /** What a file really is, whatever its name says: 'pdf', 'book' (Excel), 'html', 'image', 'word' or 'text'. */
  function sniff(buf) {
    var b = new Uint8Array(buf), at = function (l, n) { return l.every(function (x, i) { return b[(n || 0) + i] === x; }); }, head = String.fromCharCode.apply(null, Array.prototype.slice.call(b, 0, 2000)).replace(/\u0000/g, '').replace(/^(\u00ef\u00bb\u00bf|\u00ff\u00fe|\u00fe\u00ff)/, '').trim();
    if (at([0x25, 0x50, 0x44, 0x46])) return 'pdf'; if (at([0x50, 0x4b, 3, 4])) return /word\/|mimetypeapplication\/vnd\.oasis\.opendocument\.text/.test(head) ? 'word' : 'book'; if (at([0xd0, 0xcf, 0x11, 0xe0]) || at([9, 8]) && b[3] === 0 || at([9, 4, 6, 0])) return 'book';
    if (at([0x89, 0x50, 0x4e, 0x47]) || at([0xff, 0xd8, 0xff]) || at([0x47, 0x49, 0x46])) return 'image'; if (/^<\?xml[^>]*>[\s\S]*<(\w+:)?Workbook/i.test(head)) return 'book'; return /^(<!doctype html|<html|<table|<meta|<head|<style|<div|<body)/i.test(head) ? 'html' : 'text';
  }
  /** Text in whatever alphabet Excel saved it: Unicode, or the older Windows one that \u201cCSV (Comma delimited)\u201d still uses for names such as Mu\u00f1oz. */
  function decode(buf) {
    var b = new Uint8Array(buf), n = Math.min(b.length, 2000), even = 0, odd = 0, i; if (b[0] === 0xff && b[1] === 0xfe) return new TextDecoder('utf-16le').decode(buf); if (b[0] === 0xfe && b[1] === 0xff) return new TextDecoder('utf-16be').decode(buf);
    for (i = 0; i < n; i++) if (!b[i]) { if (i % 2) odd++; else even++; } if (n > 3 && (odd > n * 0.3 || even > n * 0.3)) return new TextDecoder(odd > even ? 'utf-16le' : 'utf-16be').decode(buf);
    try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch (e) { return new TextDecoder('windows-1252').decode(buf); }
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

  // Dates that don't look like dates: Excel day numbers, Unix timestamps, and a year with or without a
  // month in the next column. Returns { cols: the columns used, raw: one date string per row }, or null.
  function hiddenDates(data, header, ncol) {
    if (!header || ncol < 2) return null;
    var find = function (re) { for (var i = 0; i < ncol; i++) if (re.test((header[i] || '').trim())) return i; return -1; };
    var cells = function (c) { return data.map(function (r) { return String(r[c] == null ? '' : r[c]).trim(); }); };
    var most = function (v, ok) { return v.length > 1 && v.filter(ok).length / v.length > 0.8; };
    var yc = find(/^(year|yr)$/), mc = find(/^(month|mon|mo)$/);
    if (yc >= 0 && most(cells(yc), function (v) { return /^(19|20)\d{2}$/.test(v); })) {
      var ys = cells(yc);
      if (mc < 0) return { cols: [yc], raw: ys.map(function (y) { return y + '-01'; }) };
      return { cols: [yc, mc], raw: cells(mc).map(function (m, i) { return /^\d+$/.test(m) ? ys[i] + '-' + m : m + ' ' + ys[i]; }) };
    }
    for (var c = 0; c < ncol; c++) {
      if (!/date|time|\bday\b|\bts\b/.test(header[c] || '') || columnRank(header[c]) < 9) continue;
      var v = cells(c), kinds = [[20000, 80000, function (x) { return (Math.floor(x) - 25569) * DAY; }],
        [3e8, 4e9, function (x) { return x * 1000; }], [3e11, 4e12, function (x) { return x; }]];
      for (var k = 0; k < kinds.length; k++) {
        var lo = kinds[k][0], hi = kinds[k][1], ms = kinds[k][2];
        var ok = function (s) { return /^\d+(\.\d+)?$/.test(s) && +s >= lo && +s < hi; };
        if (most(v, ok)) return { cols: [c], raw: v.map(function (s) { return ok(s) ? new Date(ms(+s)).toISOString().slice(0, 10) : ''; }) };
      }
    }
    return null;
  }

  // What an honest record shouldn't have: stretches with no returns, periods listed twice, dates still to
  // come. `days` ascends. Leaving out bad months flatters a record, so silence here would be a false clean bill.
  function checkDates(info, days) {
    var gaps = [], i;
    for (i = 1; i < days.length; i++) gaps.push(Math.round((days[i] - days[i - 1]) / DAY));
    var step = { 252: [0.5, 12, 1.4], 52: [4, 11, 7], 12: [15, 45, 30.44] }[info.ppy];   // [repeat below, gap above, days per period]
    if (step) gaps.forEach(function (g, j) {
      if (g < step[0]) info.repeats++;
      else if (g > step[1]) {
        info.missing += Math.max(1, Math.round(g / step[2]) - 1);
        if (!info.gapAfter) info.gapAfter = new Date(days[j]).toISOString().slice(0, 10);
      }
    });
    info.future = days.filter(function (d) { return d > Date.now() + 31 * DAY; }).length;   // a month-end label for the current month is fine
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
      // Blank months before the first return or after the last are normal. In between, they are missing.
      var missing = 0, first = +years[0], last = +years[years.length - 1];
      for (var yr = first; yr <= last; yr++) {
        var has = (byYear[yr] || []).slice(0, 12).map(function (v) { return isFinite(cleanNum(v, euro)); });
        var lo = 0, hi = 12, n = has.filter(Boolean).length;
        if (has.length === 12) { if (yr === first) lo = has.indexOf(true); if (yr === last) hi = has.lastIndexOf(true) + 1; }
        else if (byYear[yr] && (yr === first || yr === last)) continue;    // blanks collapsed: can't tell which months
        missing += hi - lo - n;
      }
      return { values: out, layout: 'fund-table', column: null, order: 'asc', rank: 2, from: years[0], to: years[years.length - 1], ppy: 12, repeated: repeated, tradeLog: false, skipped: 0, spacing: null, missing: missing, gapAfter: null, repeats: 0, future: 0 };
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

  // Rows of a trade list or account statement that aren't results: the opening half of a trade (TradingView
  // repeats the profit on it), and deposits or withdrawals (MetaTrader books them in the Profit column).
  function tradeRows(data, ncol) {
    for (var c = 0; c < ncol; c++) {
      var v = data.map(function (r) { return String(r[c] == null ? '' : r[c]).trim(); });
      var open = v.filter(function (x) { return OPENING.test(x); }).length, close = v.filter(function (x) { return CLOSING.test(x); }).length;
      if (open && close && open + close > 0.8 * v.length) return { rows: data.filter(function (r, i) { return !OPENING.test(v[i]) && !CASH_MOVE.test(v[i]); }), pairs: true };
    }
    return null;
  }
  function cashMoves(data, ncol) {
    for (var c = 0; c < ncol; c++) {
      var is = function (r) { return CASH_MOVE.test(String(r[c] == null ? '' : r[c]).trim()); }, n = data.filter(is).length;
      if (n && n < 0.5 * data.length && data.some(function (r) { return /^(buy|sell|long|short)\b/i.test(String(r[c] || '').trim()); })) return data.filter(function (r) { return !is(r); });
    }
    return data;
  }

  // Several rows per day -> one per weekday. Results add up; a balance keeps its last value of the day. Days
  // without a row count as 0 (or an unchanged balance), and weekend results move to Monday.
  function byDay(pts, days, levels) {
    var sum = {}, d, lo = Infinity, hi = -Infinity;
    pts.map(function (p, i) { return i; }).sort(function (a, b) { return days[a] - days[b] || a - b; }).forEach(function (i) {
      d = days[i]; while (new Date(d).getUTCDay() % 6 === 0) d += DAY;
      sum[d] = levels ? pts[i].x : (sum[d] || 0) + pts[i].x; lo = Math.min(lo, d); hi = Math.max(hi, d);
    });
    var values = [], last = 0;
    for (d = lo; d <= hi; d += DAY) if (new Date(d).getUTCDay() % 6 !== 0) { if (sum[d] !== undefined) last = sum[d]; else if (!levels) last = 0; values.push(last); }
    return { values: values, from: lo, to: hi };
  }

  var OPENING = /^(entry|open|in)\b/i, CLOSING = /^(exit|close|out|in\/out)\b/i, CASH_MOVE = /^(balance|credit|deposit|withdrawal)\b/i;
  var BLANK = /^(|-+|\u2013|\u2014|\.|n\.?\/?a\.?|#n\/a|nan|null|none)$/i;
  var SUMMARY_ROW = /^(grand )?(total|sum|average|avg|mean|median|std|st\.? ?dev|ytd|cumulative|annuali[sz]ed|sharpe|min|max)\b/i;

  function parseInput(text) {
    var none = { values: [], rank: 99, layout: 'empty', column: null, order: null, from: null, to: null, ppy: null, tradeLog: false, skipped: 0, spacing: null, missing: 0, gapAfter: null, repeats: 0, future: 0 };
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
    var pairs = tradeRows(data, ncol), listed = !!header && header.some(function (h) { return /^(trade ?(#|no\.?|num|number)|ticket|deal|exit (time|price|date)|close (time|price))$/.test(h || ''); });
    data = cashMoves(pairs ? pairs.rows : data, ncol);
    if (!data.length) return none;
    function column(c) { return data.map(function (r) { return r[c]; }); }
    function ratio(c, ok) { var f = column(c).filter(function (v) { return v !== undefined && !BLANK.test(v); }); return f.length ? f.filter(ok).length / f.length : 0; }

    var dateCol = -1;
    var c, closes = function (c) { return header && /exit|clos/.test(header[c] || ''); };        // a trade's result belongs to the day it closed
    for (c = 0; c < ncol; c++) if (ncol > 1 && (dateCol < 0 || (closes(c) && !closes(dateCol))) && ratio(c, function (v) { return isFinite(parseDay(v, false)) || isFinite(parseDay(v, true)); }) > 0.8) dateCol = c;

    var hidden = dateCol < 0 ? hiddenDates(data, header, ncol) : null, notReturns = hidden ? hidden.cols : [dateCol];

    var col = -1, best = Infinity;
    for (c = ncol - 1; c >= 0; c--) {
      if (notReturns.indexOf(c) >= 0 || ratio(c, function (v) { return isFinite(cleanNum(v)); }) <= 0.8) continue;
      var rk = header ? columnRank(header[c]) : 9;
      if (rk < best || (rk === best && rk < 9)) { best = rk; col = c; }   // named columns: first match; unnamed: last column
    }
    if (col < 0) col = ncol - 1;

    var cells = column(col), euro = isEuro(cells), pts = [], skipped = 0;
    for (var k = 0; k < data.length; k++) {
      var x = cleanNum(cells[k], euro);
      if (isFinite(x)) pts.push({ x: x, raw: hidden ? hidden.raw[k] : dateCol >= 0 ? data[k][dateCol] : null });
      else skipped++;
    }
    var info = { values: pts.map(function (p) { return p.x; }), rank: best, layout: 'column', column: header ? rows[head][col] || null : null, order: null, from: null, to: null, ppy: null, tradeLog: false, skipped: skipped, spacing: null, missing: 0, gapAfter: null, repeats: 0, future: 0 };
    if ((dateCol < 0 && !hidden) || pts.length < 2) return info;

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
    var flat = rd.days.length - 1 - rd.up - rd.down;
    if (pairs || listed || flat > 0.1 * (rd.days.length - 1)) {
      if (rd.down && !rd.up) { pts.reverse(); rd.days = rd.days.slice().reverse(); }                 // same-day rows are newest first too
      var kind = analyzeInput(info.values).kind, day = byDay(pts, rd.days, kind === 'levels' || kind === 'cumulative');
      info.values = day.values; info.tradeLog = true; info.trades = pairs || listed ? pts.length : 0; info.rows = pts.length; info.ppy = 252; info.order = 'asc';
      info.from = new Date(day.from).toISOString().slice(0, 10); info.to = new Date(day.to).toISOString().slice(0, 10);
      return info;
    }
    if (rd.up && rd.down) { info.order = 'unsorted'; return info; }
    var days = rd.days;
    if (rd.down) { info.values.reverse(); days = days.slice().reverse(); info.order = 'reversed'; } else info.order = 'asc';
    info.from = new Date(days[0]).toISOString().slice(0, 10);
    info.to = new Date(days[days.length - 1]).toISOString().slice(0, 10);
    var gaps = [];
    for (var g = 1; g < days.length; g++) { var gap = Math.round((days[g] - days[g - 1]) / DAY); gaps.push(gap); }
    if (gaps.length >= 4) {
      var med = gaps.slice().sort(function (a, b) { return a - b; })[Math.floor(gaps.length / 2)];
      info.ppy = med <= 4 ? 252 : med >= 6 && med <= 8 ? 52 : med >= 28 && med <= 31 ? 12 : null;
      if (!info.ppy) info.spacing = med;   // days between returns, when that is none of the three we handle
      checkDates(info, days);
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
    var hidden = hiddenDates(data, named ? rows[0].map(function (c) { return c.toLowerCase().replace(/_/g, ' '); }) : null, ncol);
    for (var c = 0; c < ncol; c++) {
      var cells = data.map(function (r) { return r[c]; }), filled = cells.filter(function (v) { return v !== undefined && v !== ''; });
      if (!filled.length || filled.filter(function (v) { return isFinite(parseDay(v, false)) || isFinite(parseDay(v, true)); }).length / filled.length > 0.8) continue;
      var euro = isEuro(cells), vals = cells.map(function (v) { return cleanNum(v, euro); });
      if (vals.filter(isFinite).length / filled.length <= 0.8) continue;
      if (hidden && hidden.cols.indexOf(c) >= 0) continue;
      if (named && ncol > 1 && /^(volume|vol|qty|quantity|trades?|count|# ?trades)$/i.test(rows[0][c])) continue;
      // Whole numbers that only ever climb (or fall) are a row number or a timestamp, never returns.
      if (c === 0 && vals.length > 2 && vals.every(function (v, i) { return v % 1 === 0 && (i === 0 || (v - vals[i - 1]) * (vals[1] - vals[0]) > 0); })) continue;
      var name = (named && rows[0][c]) || ('cfg_' + c), base = name, n = 2;
      while (Object.prototype.hasOwnProperty.call(cols, name)) name = base + ' (' + (n++) + ')';
      cols[name] = vals;
    }
    return cols;
  }

  // The one thing to fix first in the dates, or ''. A signed report is refused while this says anything.
  function dateProblem(info) {
    var unit = { 252: 'trading day', 52: 'week', 12: 'month' }[info.ppy], many = function (n, w) { return n.toLocaleString('en-US') + ' ' + w + (n === 1 ? '' : 's'); };
    if (info.missing) return (info.ppy === 252 ? 'About ' : '') + many(info.missing, unit) + (info.missing === 1 ? ' is' : ' are') + ' missing'
      + (info.gapAfter ? (info.missing === 1 ? ' after ' : ', starting after ') + info.gapAfter : ' from the middle of your record') + '. Add the missing returns, or enter 0 for any ' + unit
      + ' with no trading. Leaving periods out can make a record look better than it was.';
    if (info.repeats) return many(info.repeats, unit) + (info.repeats === 1 ? ' appears' : ' appear') + ' more than once. Keep one return for each ' + unit + '.';
    if (info.future) return many(info.future, 'date') + (info.future === 1 ? ' is' : ' are') + ' in the future. Check the dates, and leave out any projected returns.';
    if (info.spacing) return 'Your dates are ' + (info.spacing >= 88 && info.spacing <= 93 ? 'quarterly' : info.spacing >= 360 && info.spacing <= 370 ? 'yearly' : 'about ' + many(info.spacing, 'day') + ' apart')
      + '. This test needs one return per day, week or month, so the yearly figures below will be wrong.';
    return '';
  }

  // Are these returns, or balances / a growth curve / money amounts / whole percents?
  function analyzeInput(v){
    var n=v.length; if(n<3) return {kind:'ok'};
    var pos=0, absv=[], mn=Infinity;
    for(var i=0;i<n;i++){ if(v[i]>0) pos++; if(v[i]) absv.push(Math.abs(v[i])); if(v[i]<mn) mn=v[i]; }
    absv.sort(function(a,b){ return a-b; });
    var med = absv[Math.floor(absv.length/2)] || 0, posFrac = pos/n;
    if(posFrac >= 0.98 && med > 1.5) return {kind:'levels'};                                // account balances / prices
    if(posFrac >= 0.99 && med >= 0.5 && med <= 1.8 && mn > 0.2) return {kind:'cumulative'};  // growth-of-$1 / cumulative return curve
    if(med > 5) return {kind:'dollar'};                                                      // absolute $ profit/loss amounts
    if(med > 0.2) return {kind:'bigpct'};                                                    // returns typed as whole percents
    return {kind:'ok'};
  }

  // The screener asks which column has the best average return, so a balance or price column would win every
  // time. Convert what can be converted, say so, and refuse money amounts, which need an account size.
  function candidatesAsReturns(cols) {
    var out = {}, levels = 0, money = 0, big = 0, names = Object.keys(cols);
    names.forEach(function (n) {
      var v = cols[n], kind = analyzeInput(v.filter(isFinite)).kind;
      if (kind === 'levels' || kind === 'cumulative') {
        levels++;
        out[n] = v.slice(1).map(function (x, i) { return v[i] !== 0 ? x / v[i] - 1 : NaN; });     // rows stay aligned
      } else { out[n] = v; if (kind === 'dollar') money++; if (kind === 'bigpct') big++; }
    });
    if (money) return { cols: cols, note: '', error: 'These look like profit and loss in money, not returns. Divide each amount by the account value at the time, and paste the results.' };
    if (levels && levels < names.length) names.forEach(function (n) { if (out[n] === cols[n]) out[n] = cols[n].slice(1); });
    if (big > names.length / 2) names.forEach(function (n) { out[n] = out[n].map(function (x) { return x / 100; }); });
    return { cols: out, error: '', note: levels ? (levels === names.length ? 'Your columns hold balances or prices' : levels + ' of your columns hold balances or prices')
      + ', so we converted ' + (levels === 1 ? 'it' : 'them') + ' to the percent change each period first.' : big > names.length / 2 ? 'We read your numbers as percents (0.4 means 0.4%).' : '' };
  }

  // Workbook -> { csv, sheet, others }. Excel cells carry two values: the number, and the text shown after
  // formatting. Take the number ("2%" on screen may be 0.0189) and write dates so they can't be misread.
  // `candidates` is for the screener, which wants the sheet with the most columns to compare. `signs` keeps the sign of a currency other
  // than the dollar: "€200000" where the cell shows € 200,000.
  var CODES = { 'C$': 'CAD', 'CA$': 'CAD', 'A$': 'AUD', 'AU$': 'AUD', 'NZ$': 'NZD', 'HK$': 'HKD', 'S$': 'SGD' };
  function currency(z) {
    z = String(z || '').split(';')[0]; var m = /\[\$([^\]-]*)/.exec(z), t = (m ? m[1] + ' ' : '') + z.replace(/\[[^\]]*\]/g, ' ').replace(/[_*]./g, ' ').replace(/[\\"]/g, ''), q;
    if ((q = /[\u00A3\u20AC\u00A5\u20B9]/.exec(t))) return q[0]; if ((q = /\b(EUR|GBP|CHF|JPY|CAD|AUD|NZD|HKD|SGD|SEK|NOK|DKK|MXN|INR|CNY|ILS|ZAR)\b/.exec(t))) return q[1] + ' '; q = /(?:^|[^A-Z])((?:CA?|AU?|NZ|HK|S)\$)/.exec(t); return q ? CODES[q[1]] + ' ' : '';
  }
  // One number in a cell merged down several rows: an amount for all of them together, or the same for each? A date, a rate, a year or an
  // account number is the same for each. An amount could be either, so its rows get words that no reader takes for a number.
  function shared(ws, XLSX, m, top) {
    if (top.t !== 'n' || typeof top.v !== 'number' || /%/.test(String(top.z || '')) || top.z && XLSX.SSF.is_date(String(top.z))) return false; var any = false;
    for (var r = m.s.r - 1; r >= 0; r--) {      // the nearest heading above it that says what the column holds
      var x = ws[XLSX.utils.encode_cell({ r: r, c: m.s.c })], h = x && x.t === 's' ? String(x.v) : ''; if (!/[a-z]/i.test(h)) continue; any = true;
      if (/\brates?\b|percent|\bbps\b/i.test(h)) return false; if (/value|balance|asset|amount|\bfees?\b|charge|cash|bond|equity|exclu|flat|retainer|minimum|maximum|smallest|largest|total|\baum\b|\$/i.test(h)) return true;
      if (/\b(year|month|quarter|date)\b|period|open|clos|since|effective|account|acct|client|household|family|relationship|custod|group|number|cusip|symbol|\bno\b|\bids?\b|#/i.test(h)) return false;
    }
    return any || !(top.v % 1 === 0 && top.v > 1899 && top.v < 2101);
  }
  function readWorkbook(XLSX, wb, candidates, signs) {
    var shift = wb.Workbook && wb.Workbook.WBProps && wb.Workbook.WBProps.date1904 ? 1462 : 0;
    var two = function (n) { return (n < 10 ? '0' : '') + n; };
    var stale = {}, tucked = {}, sheets = wb.SheetNames.map(function (name, i) {
      var ws = wb.Sheets[name];
      if (ws['!rows'] && ws['!ref']) { var box = XLSX.utils.decode_range(ws['!ref']); ws['!rows'].forEach(function (h, q) { if (!h || !h.hidden) return; for (var c = box.s.c; c <= box.e.c; c++) { var x = ws[XLSX.utils.encode_cell({ r: q, c: c })]; if (x && x.v != null && String(x.v).trim()) { tucked[i] = (tucked[i] || 0) + 1; return; } } }); }      // rows hidden by hand or by a filter are still read, so the person is told
      (ws['!merges'] || []).forEach(function (m) { if (m.e.r === m.s.r) return; var top = ws[XLSX.utils.encode_cell(m.s)]; if (top && shared(ws, XLSX, m, top)) { var w = String(top.v) + ' (one merged cell over ' + (m.e.r - m.s.r + 1) + ' rows)'; for (var k = m.s.r; k <= m.e.r; k++) ws[XLSX.utils.encode_cell({ r: k, c: m.s.c })] = { t: 's', v: w, w: w }; return; } if (top && m.s.c === m.e.c) for (var q = m.s.r + 1; q <= m.e.r; q++) ws[XLSX.utils.encode_cell({ r: q, c: m.s.c })] = Object.assign({}, top); });      // a name merged down several rows belongs to all of them
      Object.keys(ws).forEach(function (k) {
        var c = ws[k]; if (k[0] !== '!' && c && c.f && c.t === 'z') stale[i] = (stale[i] || 0) + 1;      // a formula that no one has opened in Excel yet has no value
        if (k[0] === '!' || !c || c.t !== 'n' || typeof c.v !== 'number') return;
        if (/^(?=.*0.*0.*0)0+([-\s]0+)*$/.test(String(c.z || '').replace(/[\\"]/g, ''))) { c.w = XLSX.SSF.format(String(c.z), c.v); return; }                       // an account number shown as 01234567
        if (c.z && XLSX.SSF.is_date(String(c.z))) {
          var d = c.v >= 1 ? XLSX.SSF.parse_date_code(c.v + shift) : null;
          if (d) c.w = d.y + '-' + two(d.m) + '-' + two(d.d) + (d.H || d.M ? ' ' + two(d.H) + ':' + two(d.M) : '');
        } else c.w = /%/.test(String(c.z || '').replace(/"[^"]*"/g, '')) ? Number((c.v * 100).toPrecision(15)) + '%' : (signs ? currency(c.z) : '') + String(c.v);      // the sign settles what 0.0125 means
      });
      var csv = XLSX.utils.sheet_to_csv(ws, { blankrows: false }), cols = {}, r = candidates ? null : parseInput(csv);
      if (candidates) cols = parseCandidates(csv);
      var names = Object.keys(cols), n = r ? r.values.length : names.length ? cols[names[0]].length : 0;
      return { name: name, csv: csv, n: n, i: i, long: n >= 12, width: names.length, rank: r ? Math.floor(r.rank) : 0, dated: !!(r && r.from) };
    });
    // A cover or summary sheet often has a few numbers of its own, so the first sheet that parses isn't enough.
    var usable = sheets.filter(function (s) { return s.n >= 2; }).sort(function (a, b) {
      return b.long - a.long || b.width - a.width || a.rank - b.rank || b.dated - a.dated || b.n - a.n || a.i - b.i;
    });
    var pick = usable[0] || sheets.filter(function (s) { return s.csv.trim(); })[0];
    return { csv: pick ? pick.csv : '', sheet: pick ? pick.name : null, others: usable.length > 1,
      all: sheets.map(function (s, i) { return { name: s.name, csv: s.csv, hidden: !!(wb.Workbook && wb.Workbook.Sheets && wb.Workbook.Sheets[i] && wb.Workbook.Sheets[i].Hidden), stale: stale[i] || 0, tucked: tucked[i] || 0 }; }) };
  }

  // One sentence a person can check against their own file.
  function describe(info, ppy, converted) {
    var freq = { 252: 'daily', 52: 'weekly', 12: 'monthly' }, f = freq[ppy] && !info.spacing ? freq[ppy] + ' ' : '';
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
    if (info.tradeLog) return s.replace(/^We read .*? returns/, 'We read ' + info.rows.toLocaleString('en-US') + (info.trades ? ' trades' : ' rows'))
      + ' Added up by day, that is ' + info.values.length.toLocaleString('en-US') + ' weekdays' + (info.trades ? ', and days when no trade closed count as 0. A trade list hides losses on trades still open, so your account\u2019s own daily returns are a fairer test.' : '.')
      + (info.trades && /%|percent|pct/i.test(info.column || '') ? ' Each trade\u2019s percent is taken as a percent of the whole account.' : '');
    if (info.order === null) s += ' We assumed the oldest is first and the most recent is last.';
    if (info.repeated) s += ' Some years appear more than once; we used the first row for each.';
    if (info.skipped) s += ' ' + info.skipped + (info.skipped === 1 ? ' row had' : ' rows had') + ' no number and ' + (info.skipped === 1 ? 'was' : 'were') + ' skipped.';
    var bad = dateProblem(info);
    if (bad) s += ' ' + bad;
    if (info.ppy && ppy && info.ppy !== ppy) s += ' Your dates look ' + freq[info.ppy] + ', but the return frequency is set to ' + (freq[ppy] || ppy) + '.';
    return s;
  }

  return { cleanNum: cleanNum, isEuro: isEuro, commaIsPoint: commaIsPoint, tradingDay: tradingDay, calendar: calendar, looksLikeDate: looksLikeDate, parseDay: parseDay, sniff: sniff, decode: decode, splitLine: splitLine, chooseDelim: chooseDelim,
    parseInput: parseInput, parseReturns: parseReturns, parseCandidates: parseCandidates, describe: describe, dateProblem: dateProblem, readWorkbook: readWorkbook,
    analyzeInput: analyzeInput, candidatesAsReturns: candidatesAsReturns };
});
