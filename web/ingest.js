/* OverfitGuard input reader. Turns pasted text / CSV into an ordered series of numbers, in the browser.
 *
 * The audit scores the LAST part of the series separately, so reading the wrong column, the wrong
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
  function hundredth(v) { return Number((v / 100).toPrecision(15)); }      // 2.01% is 0.0201, not 0.020099999999999996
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
    return pct ? hundredth(v) : v;
  }

  // Does this column use a decimal comma? Only when a cell can't be read any other way and none disagrees.
  function isEuro(cells) {
    var yes = false;
    for (var i = 0; i < cells.length; i++) {
      var s = String(cells[i] == null ? '' : cells[i]).replace(/[^\d.,]/g, ''); if (!/^\d*([.,]\d{3})*([.,]\d+)?$/.test(s)) continue;      // "0.4.6" and "n.a." say nothing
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
  /** Some cells with a percent sign and others without: 0.9 beside 1.2% is 0.9%, and 0.009 beside it is 0.9% too. { signed, by: what a cell without a sign is divided by }. */
  function oneUnit(cells, euro, headed) {
    var a = [], b = []; cells.forEach(function (c) { var x = cleanNum(c, euro); if (isFinite(x) && x) (hasPct(c) ? a : b).push(Math.abs(x)); }); if (!a.length || !b.length) return { signed: !!a.length, by: 1 };
    var mid = function (l) { return l.sort(function (x, y) { return x - y; })[Math.floor(l.length / 2)]; }, k = mid(b) / mid(a); return { signed: true, by: headed || Math.abs(Math.log(k / 100)) < Math.abs(Math.log(k)) ? 100 : 1 };
  }
  function hasPct(s) { return /\d\s*%/.test(String(s == null ? '' : s)); }

  // A return as people mark it: an estimate, or a note below the table. "-14.80% (e)", "1.2*", "0.4% est." and a date such as "Oct 2026 (e)".
  var MARK = /\s*(\*+|[\u2020\u2021\u00a7]+|[\u00b9\u00b2\u00b3\u2070-\u207f\u1d43-\u1d6a\u1d9c-\u1dbf]+|[(\[](?:est\.?|estimated?|prelim\.?|preliminary|[a-z]|\d{1,2})[)\]])$/i, WORD_MARK = /\s*\b(est\.?|estimated?|prelim\.?|preliminary)$/i, LETTER_MARK = /^(.*[.,]\d+%?\)?|.*%\)?)\s*(e)$/i;
  /** The cell without its mark, or null when it has none or is neither a number nor a date. */
  function unmark(c) {
    if (c.length > 80 || !/\d/.test(c) || !/[^\d%.,\-]$/.test(c) && !/est\.$|prelim\.$/i.test(c)) return null;
    var t = c.trim(), m, before = t; while ((m = MARK.exec(t)) && m.index) t = t.slice(0, m.index);
    if (t === before && (m = WORD_MARK.exec(t)) && m.index) t = t.slice(0, m.index); else if (t === before && (m = LETTER_MARK.exec(t))) t = m[1];
    if (t === before && (m = /^\((.*\d%?)[*\u2020\u2021]+\)$/.exec(t))) t = '(' + m[1] + ')';
    return t !== before && !/^(19|20)\d{2}$/.test(t) && (isFinite(cleanNum(t)) || looksLikeDate(t)) ? t : null;
  }
  // Words that say there is no return to read, like a blank cell.
  var NOTHING = /^(pending|tbd|tba|n\.?m\.?|inception|launch(ed)?|start(ed)?|closed|holiday|market closed|no trad(es?|ing)|not (yet )?(available|reported|launched|started)|unavailable)$/i;
  function said(v) { return v !== undefined && v !== null && !BLANK.test(v) && !NOTHING.test(v); }
  function numeric(v) { return v !== undefined && isFinite(cleanNum(v)) && !/^(19|20)\d{2}$/.test(v); }
  // Rows of figures about the record: "Average", "Best month", "Fund volatility". "Total return" and "Low volatility" can name a strategy.
  var STAT_CORE = 'total sum subtotal average avg mean median std stdev stddev deviation volatility vol annualized annualised cagr cumulative cum inception ytd itd sharpe sortino calmar treynor beta alpha correlation corr squared tracking skew skewness kurtosis best worst max maximum min minimum highest lowest largest smallest positive negative winning losing drawdown dd count aum assets fee fees'.split(' '), STAT_MORE = 'grand st dev standard annual annualy compound compounded since to date ratio information r error var high low up down win wins loss losses gain gains month months monthly quarter quarters year years yearly yr yrs number no of percent pct p s return returns ror for the in period periods rate risk free and under management net gross fund portfolio strategy composite index benchmark after before per end day days one three five ten current latest'.split(' ');
  function statistic(name) {
    var w = String(name || '').toLowerCase().match(/[a-z]+/g) || []; if (!w.length || /total returns?\W*$|^\W*(low|min(imum)?|managed) vol/i.test(name)) return false;
    return w.some(function (x) { return STAT_CORE.indexOf(x) >= 0; }) && w.every(function (x) { return STAT_CORE.indexOf(x) >= 0 || STAT_MORE.indexOf(x) >= 0; });
  }
  /** A column as Excel names it: 0 is A. */
  function letter(i) { var o = ''; for (i++; i > 0; i = Math.floor((i - 1) / 26)) o = String.fromCharCode(65 + (i - 1) % 26) + o; return o; }
  function rowText(row) { var t = row.filter(function (c) { return c !== '' && c !== undefined; }).slice(0, 4).join(', '); return t.length > 60 ? t.slice(0, 59) + '\u2026' : t; }
  // Everything that looks like data and wasn't used: { line, to, col: where it is, text: what it says, why, stop: a return may be missing, so no report }.
  function nameUnused(l, max) {
    var o = [], some = l.slice(0, max || 5), more = l.length - some.length;
    some.forEach(function (u, i) {
      var at = u.sheet ? 'the sheet \u201c' + u.text + '\u201d' : (u.cell ? 'cell ' + letter(u.col) + u.line : u.line ? (u.to ? 'rows ' + u.line + ' to ' + u.to : 'row ' + u.line) : 'column ' + letter(u.col)) + (u.text ? ' \u201c' + u.text + '\u201d' : '');
      if (i && some[i - 1].why === u.why) o[o.length - 1].at.push(at); else o.push({ at: [at], why: u.why });
    });
    return o.map(function (g) { return g.at.join(', ') + ' (' + g.why + ')'; }).join('; ') + (more ? '; and ' + more.toLocaleString('en-US') + ' more' : '');
  }
  /** Which column of dates was used when a file has several. w: { used: its heading or null, how: see endDates, others: [the headings of the rest] }. */
  function dateNote(w, you) {
    var q = function (h) { return h ? '\u201c' + h + '\u201d' : 'a column without a heading'; }, all = w.others.map(q), list = all.length < 2 ? all.join('') : all.slice(0, -1).join(', ') + ' and ' + all[all.length - 1], file = you ? 'Your file' : 'The file';
    return file + ' has ' + (all.length + 1) + ' columns of dates. ' + (w.how === 'chosen' ? (you ? 'You chose ' : 'The issuer chose ') + q(w.used) + '.' : 'The dates come from ' + q(w.used) + (w.how === 'later' ? ', which is one period later and so ends each period.' : '.')) + ' Not used: ' + list + '.';
  }
  function datesTold(read) { var w = read && read.when; if (!w || w.ask) return null; return { used: w.list.filter(function (x) { return x.col === w.col; })[0].head, how: w.how, others: w.list.filter(function (x) { return x.col !== w.col; }).map(function (x) { return x.head; }) }; }
  /** What a report must also be told: { aside: the rows left out without a date, notes: what the file writes about its returns, fiscal: what the person said about the first month of a table }. */
  function told(read) {
    var l = (read && read.unused || []).filter(function (u) { return u.aside; }).map(function (u) { return u.aside; }), g = (read && read.unused || []).filter(function (u) { return u.figure; }).map(function (u) { return u.may; }), f = read && read.table && read.table.fiscal;
    return Object.assign(datesTold(read) ? { when: datesTold(read) } : {}, l.length ? { aside: l } : {}, g.length ? { figures: g } : {}, read && read.notes && read.notes.length ? { notes: read.notes } : {}, f && !f.sure ? { fiscal: { row: f.row, month: f.month, start: f.start } } : {});
  }
  /** The rows without a date that a report says were left out. l: what stands first in each. */
  function asideNote(l, more) { return l.length ? (l.length + (more || 0) === 1 ? 'This row of the file has no date and isn\u2019t included: ' : 'These rows of the file have no date and aren\u2019t included: ') + l.map(function (x) { return '\u201c' + x + '\u201d'; }).join(', ') + (more ? ' and ' + more + ' more' : '') + '.' : ''; }
  /** The same for rows that the person called a figure about the record. */
  function figureNote(l) { return l.length ? 'The issuer says that ' + (l.length === 1 ? 'this row of the file is a figure about the record, not one of its returns: ' : 'these rows of the file are figures about the record, not returns of it: ') + l.map(function (x) { return '\u201c' + x + '\u201d'; }).join(', ') + '. ' + (l.length === 1 ? 'It isn\u2019t' : 'They aren\u2019t') + ' included.' : ''; }
  /** What the person is told about the parts of a file that weren't used: { stop: what must be put right, rest: what plainly isn't a return }. */
  function unusedNote(info) {
    var l = info && info.unused || [], stop = l.filter(function (u) { return u.stop; }), rest = l.filter(function (u) { return !u.stop; });
    var marks = markedNote(info.marked, info.ppy), rows = !marks && info.markedRows || []; if (rows.length) marks = 'Your file marks ' + (rows.length === 1 ? 'the return in row ' + rows[0] : rows.length.toLocaleString('en-US') + ' returns, the first in row ' + rows[0] + ',') + ' as an estimate or with a note.';
    return { marks: marks && marks + (/ (1|the) return/.test(marks) ? ' We used the number as it is.' : ' We used the numbers as they are.'), stop: stop.length ? 'We didn\u2019t use everything in your file that looks like a return: ' + nameUnused(stop) + '. The result leaves ' + (stop.length === 1 && !stop[0].to ? 'it' : 'them') + ' out. Correct your file, or remove what doesn\u2019t belong, and add it again.' : '',
      rest: rest.length ? 'Also in your file, and not used: ' + nameUnused(rest) + '.' : '' };
  }

  function looksLikeDate(s) {
    s = String(s).trim().replace(WEEKDAY, '');
    return /^\d{4}[-\/.]\d{1,2}([-\/.]\d{1,2}|$)/.test(s) && !/^\d+\.\d+$/.test(s) ||
           /^\d{1,2}([-\/.])\d{1,2}\1\d{2,4}(\D|$)/.test(s) ||
           /^\d{1,2}[-\/]\d{4}$/.test(s) ||
           /^\d{1,2}[-\/\s](jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)/i.test(s) ||
           /^(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?[-\/\s]*\d/i.test(s) ||
           /^(19|20)\d{2}(0[1-9]|1[0-2])([0-2]\d|3[01])$/.test(s) ||
           /^\d{4}[-\s]?q[1-4]$/i.test(s) || /^q[1-4][-\s']*\d{4}$/i.test(s) || !/^\d+(\.\d+)?$/.test(s) && (isFinite(parseDay(s, false)) || isFinite(parseDay(s, true)));
  }

  var YMON = new RegExp('^(\\d{4})[-\\/.\\s]*' + MON + '(?:[-\\/\\s]+(\\d{1,2}))?(?!\\d)', 'i'),
      DMON = new RegExp('^(\\d{1,2})[-\\/.\\s]*' + MON + "[-\\/\\s,']*(\\d{4}|\\d{2})(?!\\d)", 'i'),
      MOND = new RegExp('^' + MON + '\\s+(\\d{1,2}),?\\s+(\\d{4})(?!\\d)', 'i'),
      MONY = new RegExp('^' + MON + "[-\\/\\s,']*(\\d{4}|\\d{2})$", 'i');
  // Calendar day as ms (UTC), or NaN. dayFirst settles 03/04/2024.
  function parseDay(s, dayFirst) {
    s = String(s == null ? '' : s).trim().replace(WEEKDAY, '').replace(/^(\d{1,2}|[a-z]{3,9}\.?\s+\d{1,2})(st|nd|rd|th)\b( of\b)?/i, '$1');      // 31st of January, January 31st
    var m, y, mo, d = 1;
    if ((m = /^(\d{4})[-\s]?q([1-4])$/i.exec(s))) { y = +m[1]; mo = m[2] * 3; }
    else if ((m = /^q([1-4])[-\s']*(\d{4})$/i.exec(s))) { y = +m[2]; mo = m[1] * 3; }
    else if ((m = /^([1-4])[-\s]?q[-\s']*(\d{4}|\d{2})$/i.exec(s) || /^q([1-4])[-\s']+(\d{2})$/i.exec(s))) { y = +m[2]; mo = m[1] * 3; }
    else if ((m = /^(\d{4})[-\s]?w(\d{1,2})$/i.exec(s))) return isoWeek(+m[1], +m[2]);
    else if ((m = /^(\d{4})[-\s]?m(\d{1,2})$/i.exec(s))) { y = +m[1]; mo = +m[2]; }
    else if ((m = YMON.exec(s))) { y = +m[1]; mo = MONTHS.indexOf(m[2].toLowerCase()) + 1; d = +(m[3] || 1); }
    else if ((m = /^(\d{4})[-\/.](\d{1,2})(?:[-\/.](\d{1,2}))?(?!\d)/.exec(s))) { y = +m[1]; mo = +m[2]; d = +(m[3] || 1); }
    else if ((m = /^((?:19|20)\d{2})(\d{2})(\d{2})$/.exec(s))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else if ((m = /^(\d{1,2})([-\/.])(\d{1,2})\2(\d{4}|\d{2})(?!\d)/.exec(s))) { y = +m[4]; mo = +(dayFirst ? m[3] : m[1]); d = +(dayFirst ? m[1] : m[3]); }
    else if ((m = /^(\d{1,2})[-\/](\d{4})$/.exec(s))) { y = +m[2]; mo = +m[1]; }
    else if ((m = DMON.exec(s))) { d = +m[1]; mo = MONTHS.indexOf(m[2].toLowerCase()) + 1; y = +m[3]; }
    else if ((m = MOND.exec(s))) { mo = MONTHS.indexOf(m[1].toLowerCase()) + 1; d = +m[2]; y = +m[3]; }
    else if ((m = MONY.exec(s))) { mo = MONTHS.indexOf(m[1].toLowerCase()) + 1; y = +m[2]; }
    else return NaN;
    if (y < 100) y += y < 70 ? 2000 : 1900;
    if (mo < 1 || mo > 12 || d < 1 || d > 31) return NaN;
    if (d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) return NaN;           // February 30 is a typing mistake, not March 2
    return Date.UTC(y, mo - 1, d);
  }
  // The Friday of a numbered week.
  function isoWeek(y, w) { var j = Date.UTC(y, 0, 4); return w >= 1 && w <= 54 ? j - (new Date(j).getUTCDay() + 6) % 7 * DAY + (7 * (w - 1) + 4) * DAY : NaN; }

  // Styles that only a whole column can settle: 201801, 18-Jan (a year or a day?), 01/18 (which half is the year?), 180131, 01312018, and
  // 2018.1 for October where a spreadsheet dropped the zero. Two-digit styles are read only when that gives one row a month.
  function dateCells(cells) {
    var f = cells.filter(function (v) { return v !== undefined && !BLANK.test(v); }), share = function (re) { return f.length > 4 && f.filter(function (v) { return re.test(String(v).trim()); }).length > 0.8 * f.length; };
    var as = function (re, to) { return cells.map(function (v) { var m = re.exec(String(v == null ? '' : v).trim()); return m ? to(m) : v; }); };
    var good = function (o) { var r = readDays(o); return r.bad <= 0.2 * o.length && Math.min(r.up, r.down) === 0 && r.gap >= 28 * DAY && r.gap <= 31 * DAY; };
    var yy = function (n) { return (+n < 70 ? '20' : '19') + n; }, o, SPAN = /^(\S.*?\d)\s*(?:\bto\b|through|\u2013|\u2014| - )\s*(\S.*\d)$/i;
    if (f.length > 1 && f.filter(function (v) { var m = SPAN.exec(String(v).trim()); return m && isDay(m[1]) && isDay(m[2]); }).length > 0.8 * f.length) return as(SPAN, function (m) { return m[2]; });      // 1/1/2019 - 1/31/2019 is the return up to its last day
    if (share(/^(19|20)\d{2}(0[1-9]|1[0-2])$/)) return as(/^(\d{4})(\d{2})$/, function (m) { return m[1] + '-' + m[2]; });
    if (share(/^([0-2]\d|3[01]){2}(19|20)\d{2}$/) && !share(/^(19|20)\d{2}(0[1-9]|1[0-2])\d{2}$/)) return as(/^(\d{2})(\d{2})(\d{4})$/, function (m) { return m[1] + '/' + m[2] + '/' + m[3]; });
    if (share(/^\d{2}(0[1-9]|1[0-2])([0-2]\d|3[01])$/)) return as(/^(\d{2})(\d{2})(\d{2})$/, function (m) { return yy(m[1]) + '-' + m[2] + '-' + m[3]; });
    if (share(/^(19|20)\d{2}\.\d{1,2}$/) && f.some(function (v) { return /\.0\d$/.test(v); })) return as(/^(\d{4})\.1$/, function (m) { return m[1] + '-10'; });
    if (share(new RegExp('^\\d{2}[-\\/\\s]' + MON + '$', 'i'))) { o = as(new RegExp('^(\\d{2})[-\\/\\s]' + MON + '$', 'i'), function (m) { return m[2] + ' ' + yy(m[1]); }); if (good(o)) return o; }
    if (share(/^\d{1,2}[-\/]\d{1,2}$/)) for (var k = 0; k < 2; k++) { o = as(/^(\d{1,2})[-\/](\d{1,2})$/, function (m) { return yy(('0' + m[2 - k]).slice(-2)) + '-' + m[1 + k]; }); if (good(o)) return o; }
    return cells;
  }
  // A date that names no day: 2018-01, Jan 2018, 2018Q1, 2018W05. Several rows with the same one say nothing about their order or spacing.
  var NO_DAY = /^\d{4}[-\/.\s]?\d{1,2}$|^\d{1,2}[-\/]\d{4}$|\dq|q\d|\d{4}[-\s]?[mw]\d|^[a-z]+\W*\d{2,4}$|^\d{4}\W*[a-z]+\.?$/i;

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
  function easter(y) { return goodFriday(y) + 2 * DAY; }
  // The weekdays a market is closed in a year: { day: the name of its rule }. '?' marks a day that was moved or added once, or differs between
  // sources: a row there is neither missing nor too much. 'xmas' closes only for New Year's Day and Christmas, as futures markets and some reports do.
  var SHUTS = {};
  function shuts(market, y) {
    var k = market + y; if (SHUTS[k]) return SHUTS[k];
    var o = SHUTS[k] = {}, day = function (m, d) { return Date.UTC(y, m - 1, d); }, wd = function (t) { return new Date(t).getUTCDay(); }, put = function (name, t) { if (wd(t) % 6) o[t] = name; }, mon = function (m, n) { return nth(y, m - 1, 1, n); };
    var last = function (m) { var t = Date.UTC(y, m, 0); return t - (wd(t) + 6) % 7 * DAY; }, next = function (t) { return wd(t) === 6 ? t + 2 * DAY : wd(t) === 0 ? t + DAY : t; }, maybe = function (l) { l.split(' ').forEach(function (s) { if (+s.slice(0, 4) === y) put('?', Date.parse(s)); }); };
    var boxing = function () { var c = day(12, 25), w = wd(c); put('xmas', w === 6 || w === 0 ? c + 2 * DAY : c); put('boxing', w === 5 ? c + 3 * DAY : w === 6 ? c + 3 * DAY : c + DAY); };
    if (market === 'ny' || market === 'bond') {
      Object.keys(holidays(y)).forEach(function (t) { var x = new Date(+t); put(+t === goodFriday(y) ? 'good friday' : 'ny' + x.getUTCMonth() + (x.getUTCMonth() === 11 || x.getUTCDate() > 24 ? 'b' : ''), +t); });
      ONCE.forEach(function (t) { if (new Date(t).getUTCFullYear() === y) put('?', t); });      // a futures or bond record may have a row then
      if (market === 'bond') { var v = day(11, 11); put('columbus', mon(10, 2)); put('veterans', wd(v) === 0 ? v + DAY : v); if (wd(v) === 6) put('?', v - DAY); }
    } else if (market === 'xmas') {
      put('new year', day(1, 1)); put('xmas', day(12, 25)); [day(1, 1), day(12, 25)].forEach(function (t) { if (!(wd(t) % 6)) { put('?', t + DAY * (wd(t) ? 2 : 1)); put('?', t - DAY * (wd(t) ? 1 : 2)); } });
      if (wd(day(13, 1)) === 6) put('?', day(12, 31)); put('?', easter(y) - 2 * DAY); ONCE.forEach(function (t) { if (new Date(t).getUTCFullYear() === y) put('?', t); });      // futures markets rest on some of these
    } else if (market === 'london') {
      put('new year', next(day(1, 1))); put('good friday', easter(y) - 2 * DAY); put('easter', easter(y) + DAY); put('may', mon(5, 1)); put('spring', last(5)); put('summer', last(8)); boxing();
      maybe('1995-05-01 1995-05-08 1999-12-31 2002-05-27 2002-06-03 2002-06-04 2011-04-29 2012-05-28 2012-06-04 2012-06-05 2020-05-04 2020-05-08 2022-05-30 2022-06-02 2022-06-03 2022-09-19 2023-05-08');
    } else if (market === 'toronto') {
      put('new year', next(day(1, 1))); if (y >= 2008) put('family', mon(2, 3)); put('good friday', easter(y) - 2 * DAY); var q = day(5, 24); put('victoria', q - (wd(q) + 6) % 7 * DAY); put('canada', next(day(7, 1))); put('civic', mon(8, 1)); put('labour', mon(9, 1)); put('thanks', mon(10, 2)); boxing(); maybe('2001-09-11 2001-09-12');
    } else if (market === 'frankfurt') {
      [[1, 1], [5, 1], [12, 24], [12, 25], [12, 26], [12, 31]].forEach(function (x) { put('' + x, day(x[0], x[1])); }); put('good friday', easter(y) - 2 * DAY); put('easter', easter(y) + DAY); put('?', easter(y) + 50 * DAY); put('?', day(10, 3)); maybe('2017-10-31');
    } else if (market === 'tokyo') {
      var spring = Math.floor(20.8431 + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4)), autumn = Math.floor(23.2488 + 0.242194 * (y - 1980) - Math.floor((y - 1980) / 4)), fixed = [[2, 11], [2, 23], [3, spring], [4, 29], [5, 3], [5, 4], [5, 5], [9, autumn], [11, 3], [11, 23], [12, 23]], unsure = { 3: 1, 9: 1, 12: 1 }; if (y < 2020) unsure[2] = 1;
      if (y >= 2016) fixed.push([8, 11]); if (y < 2003) fixed.push([9, 15]); if (y >= 1996 && y < 2003) fixed.push([7, 20]); if (y < 2000) fixed.push([1, 15], [10, 10]);
      fixed.forEach(function (x) { put(unsure[x[0]] && x[1] !== 11 ? '?' : '' + x, day(x[0], x[1])); }); if (y >= 2000) { put('age', mon(1, 2)); put('sports', mon(10, 2)); } if (y >= 2003) { put('marine', mon(7, 3)); put('aged', mon(9, 3)); }
      fixed.forEach(function (x) { var t = day(x[0], x[1]); if (wd(t) === 0) { while (o[t] || wd(t) === 0) t += DAY; put('?', t); } }); var a = mon(9, 3), e = day(9, autumn); if (y >= 2003 && e - a === 2 * DAY) put('?', a + DAY);
      [[1, 1], [1, 2], [1, 3], [12, 31]].forEach(function (x) { put('new year' + x, day(x[0], x[1])); });
      maybe('2019-04-30 2019-05-01 2019-05-02 2019-10-22 2020-07-20 2020-07-23 2020-07-24 2020-08-10 2020-08-11 2020-10-12 2021-07-19 2021-07-22 2021-07-23 2021-08-09 2021-08-11 2021-10-11 2020-10-01'); if (wd(day(1, 1)) === 0 || wd(day(1, 2)) === 0) { put('?', day(1, 3)); put('?', day(1, 2)); }
    }
    return o;
  }
  /** What a daily record's own rows say about when its market was open: New York, the US bond market, London, Toronto, Frankfurt, Tokyo, another
   *  country, a row every weekday, every day of the week, or a week of its own such as Sunday to Friday. Which days of the week it trades is learned
   *  year by year, because markets change them. `R`, if given, is the return in each row: a row of 0 on a closed day means nothing.
   *  -> {sure: we know which days to expect, ny: it keeps New York's holidays, due(a, b): the days after a, up to and including b, when a row is
   *  expected, missed(a, b): those with no row, extra(a, b): the days, a and b included, whose return needs a word: at weekends in a record without
   *  weekend rows, or on holidays if they are far better than ordinary days. A few moves on a holiday are normal for an account} */
  function calendar(D, R) {
    var has = {}, live = {}, a = D[0], b = D[D.length - 1], y0 = new Date(a).getUTCFullYear(), y1 = new Date(b).getUTCFullYear(), tally = {}, all = blank(), d, w;
    var mid = R ? R.map(Math.abs).filter(Boolean).sort(function (x, y) { return x - y; }) : [], tiny = R ? 0.02 * (mid[Math.floor(mid.length / 2)] || 0) : 0;
    D.forEach(function (d, i) { has[d] = 1; if (!R || Math.abs(R[i]) > tiny) live[d] = R ? R[i] : 1; });
    function blank() { return { of: [0, 0, 0, 0, 0, 0, 0], on: [0, 0, 0, 0, 0, 0, 0], live: [0, 0, 0, 0, 0, 0, 0] }; }
    for (d = a; d <= b; d += DAY) { w = new Date(d).getUTCDay(); var t = tally[new Date(d).getUTCFullYear()] = tally[new Date(d).getUTCFullYear()] || blank(); [t, all].forEach(function (x) { x.of[w]++; if (has[d]) x.on[w]++; if (d in live) x.live[w]++; }); }
    var busy = 0, listed = 0; for (w = 1; w < 6; w++) { busy += all.live[w]; listed += all.on[w]; } busy = listed ? busy / listed : 1;      // how often a weekday row has a return at all
    // a weekend day trades when half of them have rows. A weekday is closed only where a weekend day trades and it never has one.
    var week = function (t) { var ends = [0, 6].filter(function (w) { return t.on[w] > t.of[w] / 2; }); return [0, 1, 2, 3, 4, 5, 6].map(function (w) { return w % 6 ? !(ends.length && t.of[w] > 3 && t.on[w] <= t.of[w] * 0.05) : ends.indexOf(w) >= 0; }); };
    var usual = week(all), weeks = {}; for (var y = y0; y <= y1; y++) weeks[y] = tally[y] && tally[y].of[1] > 3 ? week(tally[y]) : usual;
    var weekOf = function (d) { return weeks[Math.min(y1, Math.max(y0, new Date(d).getUTCFullYear()))]; }, trades = function (d) { return weekOf(d)[new Date(d).getUTCDay()]; }, every = usual.every(Boolean);
    // far fewer returns than a weekday's rows have, beyond chance
    var quiet = function (live, rows) { var e = busy * rows; return live < 0.9 * e - 2 * Math.sqrt(e * (1 - busy)); };
    // Which market's closed days fit best? New York, unless a few days say otherwise. Every weekday without a row that it calls open counts against it, and every return on a day it calls closed.
    var fits = {}, best = null, start = Math.max(a, Date.UTC(1986, 0, 1)), sleepy = Math.max(0, 1 - 5 * (1 - busy));
    ['ny', 'bond', 'none', 'xmas', 'london', 'toronto', 'frankfurt', 'tokyo'].forEach(function (m) {
      var f = fits[m] = { rules: {}, cost: m === 'ny' ? 0 : m === 'none' || m === 'xmas' ? 2.5 : 0.5, shut: 0, on: 0, open: {} }, y, k, rows = 0, lives = 0;
      if (m !== 'none') for (y = y0; y <= y1; y++) { var s = shuts(m, y); for (k in s) if (+k >= start && +k <= b && trades(+k) && !weekOf(+k).every(Boolean) && s[k] !== '?') { var u = f.rules[s[k]] = f.rules[s[k]] || { n: 0, on: 0, live: 0 }; u.n++; if (has[k]) u.on++; if (k in live) u.live++; } }
      // a holiday that has a return every time is a trading day here
      for (k in f.rules) { u = f.rules[k]; if (u.n > 1 && u.on === u.n && u.live && !quiet(u.live, u.n)) { f.open[k] = 1; f.cost += u.n; } else { rows += u.on; lives += u.live; } f.shut += u.n; }
      var shown = quiet(lives, rows); f.on = shown ? lives : rows; for (k in f.open) f.on += f.rules[k].on;      // rows of 0 on its holidays say nothing
      for (var d = start; d <= b; d += DAY) if (new Date(d).getUTCDay() % 6 && trades(d) && !weekOf(d).every(Boolean)) { var r = m === 'none' ? undefined : shuts(m, new Date(d).getUTCFullYear())[d]; if (r === '?' || f.open[r]) continue; if (r) { if (shown ? d in live : has[d]) f.cost++; } else if (!has[d]) f.cost++; else if (R && !(d in live)) f.cost += sleepy; }
      if (!best || f.cost < fits[best].cost) best = m;
    });
    var fit = fits[best], ny = best === 'ny' || best === 'bond', named = !every && best !== 'none' && best !== 'xmas' && fit.on <= fit.shut / 3;
    // Only the United States closes for these. A record without a return on any of them is from there, so a day it leaves out is missing, not a holiday.
    var own = []; if (ny && named) for (y = y0; y <= y1; y++) Object.keys(holidays(y)).forEach(function (t) { var x = new Date(+t), m = x.getUTCMonth(); if (+t >= start && +t <= b && trades(+t) && (m === 0 && x.getUTCDate() > 10 || m === 5 || m === 6 || m === 10)) own.push(+t); });
    var kept = own.filter(function (d) { return !(d in live); }).length, us = kept > 1 && own.length - kept <= Math.max(1, own.length / 10);      // one stray return doesn't make it another country
    // a day that never has a row on the same date, the same Monday of the month or the same day after Easter in other years is a holiday there
    var known = {}, never = function (d) {
      if (d in known) return known[d]; var x = new Date(d), y = x.getUTCFullYear(), w = x.getUTCDay(), n = Math.floor((x.getUTCDate() - 1) / 7) + 1, tail = x.getUTCDate() + 7 > new Date(Date.UTC(y, x.getUTCMonth() + 1, 0)).getUTCDate();
      var rules = [function (y) { return nth(y, x.getUTCMonth(), w, n); }, function (y) { return easter(y) + (d - easter(x.getUTCFullYear())); }].concat(tail ? function (y) { var t = nth(y, x.getUTCMonth(), w, 5); return new Date(t).getUTCMonth() === x.getUTCMonth() ? t : t - 7 * DAY; } : [], [0, 1, 2].map(function (s) { return function (y) { var z = new Date(d - s * DAY); return Date.UTC(y, z.getUTCMonth(), z.getUTCDate()); }; }));
      return known[d] = rules.some(function (rule) { var seen = 0; for (var k = y0; k <= y1; k++) { if (k === y) continue; var t = rule(k), wt = new Date(t).getUTCDay(); if (wt === 6) t += (has[t - DAY] ? 2 : -1) * DAY; else if (wt === 0) t += DAY; if (t < a || t > b || named && closed(t)) continue; if (has[t]) return false; seen++; } return seen > (us ? 1 : 0); });
    };
    var closed = function (d) { var r = best === 'none' ? undefined : shuts(best, new Date(d).getUTCFullYear())[d]; return r && !fit.open[r] ? r : ''; };
    var expected = function (d) {
      var x = new Date(d), iso = x.toISOString().slice(0, 10); if (!trades(d)) return false; if (weekOf(d).every(Boolean)) return true;
      if (/-(12-25|01-01)$/.test(iso) || x.getUTCDay() % 6 === 0 && /-(12-24|12-31)$/.test(iso)) return false;      // no market needs a row then
      return x.getUTCDay() % 6 === 0 || !closed(d) && (!!has[d] || !never(d)); };
    // Far better than the record's other returns, beyond chance: copies of good days, not an account that moves a little while its market rests.
    var moves = D.filter(function (d) { return d in live; }), m = 0, s2 = 0; moves.forEach(function (d) { m += live[d] / moves.length; }); moves.forEach(function (d) { s2 += (live[d] - m) * (live[d] - m) / moves.length; });
    var better = function (l) { return !!R && l.length > 0 && l.reduce(function (t, d) { return t + live[d] - m; }, 0) > 3.5 * Math.sqrt(s2 * l.length); };
    var rows = moves.filter(function (d) { return !weekOf(d).every(Boolean); }), odd = {}, mark = function (l) { l.forEach(function (d) { odd[d] = 1; }); }, group = function (l) { if (better(l)) mark(l); };
    group(rows.filter(function (d) { return d >= start && new Date(d).getUTCDay() % 6 > 0 && !tradingDay(d); })); group(rows.filter(function (d) { return new Date(d).getUTCDay() % 6 > 0 && !!closed(d); }));
    [6, 0].forEach(function (w) { group(moves.filter(function (d) { return new Date(d).getUTCDay() === w && trades(d); })); });
    // Rows on days of the week this record doesn't trade. A record kept to the last day of each month has those at month ends.
    var off = function (d) { return new Date(d + DAY).getUTCDate() === 1 && !trades(d); }, ends = D.filter(off), endless = 0; for (d = a; d <= b; d += DAY) if (off(d)) endless++;
    var monthly = ends.length >= endless * 0.9 && !better(ends.filter(function (d) { return d in live; })); mark(rows.filter(function (d) { return !trades(d) && !(monthly && off(d)); }));
    var due = function (from, to) { var o = []; for (var d = from + DAY; d <= to; d += DAY) if (expected(d)) o.push(d); return o; }, missed = function (from, to) { return due(from, to).filter(function (d) { return !has[d]; }); };
    return { sure: every || us || named && !missed(start, b).length, ny: ny && named, due: due, missed: missed, extra: function (from, to) { return D.filter(function (d) { return d >= from && d <= to && odd[d]; }); }, has: function (d) { return !!has[d]; } };
  }

  /** The days a daily record leaves out, and those with a return although its market was closed. D: days (ms, ascending), R: the return in each row.
   *  -> { missing: [days], extra: [days], sure: false when another country's holidays could explain them, so ask } */
  function dayCheck(D, R) {
    var cal = calendar(D, R), first = Math.max(D[0], Date.UTC(1986, 0, 1));      // New York's older holidays aren't in our calendar
    return { missing: cal.missed(D[0], D[D.length - 1]).filter(function (d) { return d >= first; }), extra: cal.extra(D[0], D[D.length - 1]), sure: cal.sure };
  }
  /** How many days a daily record leaves out before 1986, where we don't know each holiday and can only count: every weekday if it has rows on
   *  nearly all of today's holidays, else New York's days, give or take the old ones. 0: none that we can tell. */
  function earlyGap(D) {
    var end = Math.min(D[D.length - 1], Date.UTC(1985, 11, 31)), has = {}, rows = 0, week = 0, open = 0, held = 0; if (!(D[0] < end)) return 0;
    D.forEach(function (d) { if (d <= end && new Date(d).getUTCDay() % 6 && !has[d]) { has[d] = 1; rows++; } });
    for (var d = D[0]; d <= end; d += DAY) if (new Date(d).getUTCDay() % 6) { week++; if (tradingDay(d)) open++; else if (has[d]) held++; }
    var years = (end - D[0]) / (365.25 * DAY), every = held > (week - open) * 0.85, due = every ? week : open; return due - rows > (every ? 1 + years / 2 : 3 + 4.5 * years) ? due - rows : 0;
  }

  /** What a file really is, whatever its name says: 'pdf', 'book' (Excel), 'html', 'image', 'word' or 'text'. */
  function sniff(buf) {
    var b = new Uint8Array(buf), at = function (l, n) { return l.every(function (x, i) { return b[(n || 0) + i] === x; }); }, head = String.fromCharCode.apply(null, Array.prototype.slice.call(b, 0, 2000)).replace(/\u0000/g, '').replace(/^(\u00ef\u00bb\u00bf|\u00ff\u00fe|\u00fe\u00ff)/, '').trim();
    if (at([0x25, 0x50, 0x44, 0x46])) return 'pdf'; if (at([0x50, 0x4b, 3, 4])) return /word\/|mimetypeapplication\/vnd\.oasis\.opendocument\.text/.test(head) ? 'word' : 'book'; if (at([0xd0, 0xcf, 0x11, 0xe0]) || at([9, 8]) && b[3] === 0 || at([9, 4, 6, 0])) return 'book';
    if (at([0x89, 0x50, 0x4e, 0x47]) || at([0xff, 0xd8, 0xff]) || at([0x47, 0x49, 0x46])) return 'image'; if (/^<\?xml[^>]*>[\s\S]*<(\w+:)?Workbook/i.test(head)) return 'book'; return /^(<!doctype html|<html|<table|<meta|<head|<style|<div|<body)/i.test(head) ? 'html' : 'text';
  }
  // ---- MetaTrader statements ----
  // MT4 "Closed Transactions" (the layout is in MetaTrader's own templates/statement.htm), MT5 "Positions", or "Deals" when there are no positions.
  var MT4 = 'ticket|open time|type|size|item|price|s / l|t / p|close time|price|commission|taxes|swap|profit', MT5 = 'time|position|symbol|type|volume|price|s / l|t / p|time|price|commission|swap|profit', DEALS = 'time|deal|symbol|type|direction|volume|price|order|commission|fee|swap|profit|balance|comment';
  var MT_TIME = /^(19|20)\d\d\.\d\d\.\d\d( \d\d:\d\d(:\d\d)?)?$/, MT_NUMBER = /^-?\d[\d ]*(\.\d+)?$/;
  function htmlRows(html) {
    var o = [], text = function (s) { return s.replace(/<[^>]*>/g, ' ').replace(/&nbsp;|\u00a0/gi, ' ').replace(/&amp;/gi, '&').replace(/\s+/g, ' ').trim(); };
    html.replace(/<!--[\s\S]*?-->/g, '').split(/<tr\b[^>]*>/i).slice(1).forEach(function (r) { var c = []; r.split(/<\/tr>|<\/table>/i)[0].replace(/<t[dh]\b([^>]*)>([\s\S]*?)(?=<t[dh]\b|$)/gi, function (_, at, s) { if (!/class\s*=\s*["']?[^"'>]*\bhidden\b/i.test(at)) c.push(text(s)); }); o.push(c); });
    return o;
  }
  /** A MetaTrader statement, as a page, as text copied from one, or as rows of cells. -> null if it isn't one, { error } if its table of closed trades
   *  isn't exactly the one we know, or { csv, n, costs: what was added to the profits, start: the money paid in before the first trade, cash: [day, amount]
   *  for money that moved after that }. Totals, open trades, orders and deposits are never results. */
  function metaTrader(src) {
    var page = typeof src === 'string' && /<t[dr]\b/i.test(src), whole = typeof src === 'string' ? src : src.slice(0, 40).map(function (r) { return r.join(' '); }).join('\n');
    if (!/content="MetaQuotes|name="generator" content="(client terminal|strategy tester)"|<title>\s*Strategy Tester|^\W*(Closed Transactions:|Trade History Report|Strategy Tester Report)/im.test(page ? src + '\n' + htmlRows(src).slice(0, 40).map(function (r) { return r.join(' '); }).join('\n') : whole)) return null;
    var rows = (page ? htmlRows(src) : typeof src === 'string' ? src.split(/\r?\n/).map(function (l) { return l.split('\t'); }) : src).map(function (r) { r = r.map(function (c) { return String(c == null ? '' : c).replace(/[\s\u00a0]+/g, ' ').trim(); }); while (r.length && !r[r.length - 1]) r.pop(); return r; });
    var fail = function (why) { return { error: 'This is a MetaTrader statement, but ' + why + ' In MetaTrader 5, open Toolbox, History, right-click and choose Report, HTML. In MetaTrader 4, open Terminal, Account History, right-click and choose Save as Report. Use English as the language of the terminal. Your account\u2019s daily balance or equity works too.' }; };
    var title = function (t) { for (var i = 0; i < rows.length; i++) { var c = rows[i].filter(Boolean); if (c.length === 1 && c[0].toLowerCase().replace(/:$/, '') === t) return i; } return -1; };
    var head = function (i) { return (rows[i] || []).map(function (c) { return c.toLowerCase(); }).join('|'); }, dated = function (r) { return r && MT_TIME.test(r[0]) && /^\d+$/.test(r[1] || ''); }, num = function (s) { return MT_NUMBER.test(s) ? +s.replace(/ /g, '') : NaN; };
    var trades = [], cash = [], costs = {}, i, r, kind, odd = 0, book = function (when, profit, more) {
      var t = num(profit); for (var k in more) { var x = more[k] === '' ? 0 : num(more[k]); costs[k] = (costs[k] || 0) + x; t += x; } if (isFinite(t) && MT_TIME.test(when)) trades.push([when, t]); else odd++; };
    if ((i = title('closed transactions')) >= 0) {
      if (head(i + 1) !== MT4) return fail('the table \u201cClosed Transactions\u201d doesn\u2019t have the columns we know.');
      for (i += 2; (r = rows[i]) && /^\d+$/.test(r[0] || '') && MT_TIME.test(r[1] || ''); i++) {
        kind = r[2].toLowerCase(); if (kind === 'balance' || kind === 'credit') cash.push([r[1], num(r[r.length - 1])]); else if (/^(buy|sell) (limit|stop)/.test(kind)) continue;      // an order that was never filled
        else if (/^(buy|sell)$/.test(kind) && r.length === 14) book(r[8], r[13], { commission: r[10], taxes: r[11], swap: r[12] }); else odd++;
      }
    } else if ((i = title('positions')) >= 0 && (head(i + 1) !== MT5 || dated(rows[i + 2]) || title('deals') < 0)) {
      if (head(i + 1) !== MT5) return fail('the table \u201cPositions\u201d doesn\u2019t have the columns we know.');
      for (i += 2; dated(r = rows[i]); i++) if (/^(buy|sell)$/i.test(r[3]) && r.length === 13) book(r[8], r[12], { commission: r[10], swap: r[11] }); else odd++;
      if ((i = title('deals')) >= 0) for (i += 2; dated(r = rows[i]); i++) if (/^(balance|credit)$/i.test(r[3])) cash.push([r[0], num(r[head(title('deals') + 1).split('|').indexOf('profit')])]);
    } else if ((i = title('deals')) >= 0) {
      var h = head(i + 1), fee = h === DEALS, c = h.split('|'), at = function (k) { return r[c.indexOf(k)]; }; if (!fee && h !== DEALS.replace('fee|', '')) return fail('the table \u201cDeals\u201d doesn\u2019t have the columns we know.');
      for (i += 2; dated(r = rows[i]); i++) {
        kind = r[3].toLowerCase(); if (/^(balance|credit|bonus|correction)$/.test(kind)) cash.push([r[0], num(at('profit'))]);
        else if (/^(buy|sell|charge|interest|dividend|tax|commission.*)$/.test(kind)) { var bits = { commission: at('commission'), swap: at('swap') }; if (fee) bits.fees = at('fee'); if (/^(buy|sell)$/.test(kind)) { if (!/^(in|out|in\/out|out by)$/.test(r[4])) { odd++; continue; } book(r[0], at('profit'), bits); trades[trades.length - 1][2] = r[4] === 'in'; } else { bits.charges = at('profit'); book(r[0], '0', bits); trades[trades.length - 1][2] = true; } }
        else odd++;
      }
    } else return fail(/strategy tester/i.test(whole) || page && /strategy tester/i.test(src.slice(0, 3000)) ? 'a Strategy Tester report from MetaTrader 4 doesn\u2019t list its trades in a way we can read.' : 'we found no table of closed trades in it.');
    // The Balance column says what the account held before the first line, which a deposit alone doesn't: the statement may cover a part of its life.
    var held = 0, D = title('deals'); if (D >= 0) {
      var cols = head(D + 1).split('|'), rowOf = function (k) { var q = rows[D + 2 + k], get = function (n) { var j = cols.indexOf(n), s = j < 0 ? '' : q[j] || ''; return s === '' ? 0 : num(s); }; return dated(q) && cols.indexOf('balance') >= 0 && isFinite(num(q[cols.indexOf('balance')])) ? { left: get('balance'), move: get('profit') + get('commission') + get('swap') + get('fee') } : null; }, one = rowOf(0), next = rowOf(1);
      if (one && Math.abs(one.left - one.move) > 0.02) held = !next || Math.abs(one.left + next.move - next.left) < 0.02 ? one.left - one.move : NaN;
    }
    if (odd) return fail(odd === 1 ? 'we can\u2019t read one of its closed trades.' : 'we can\u2019t read ' + odd + ' of its closed trades.');
    trades = trades.filter(function (t) { return !t[2] || t[1]; }); var n = trades.filter(function (t) { return !t[2]; }).length; if (!n) return fail('it lists no closed trades.');
    trades.sort(function (a, b) { return a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0; }); var first = trades[0][0], sum = 0, later = []; cash.forEach(function (m) { if (m[0].slice(0, 10) <= first.slice(0, 10)) sum += m[1]; else later.push([Date.parse(m[0].slice(0, 10).replace(/\./g, '-')), m[1]]); });
    return { csv: 'Close time,' + MT_PROFIT + '\n' + trades.map(function (t) { return t[0] + ',' + +t[1].toFixed(8); }).join('\n'), n: n, costs: costs, start: sum + held > 0.005 ? +(sum + held).toFixed(2) : null, cash: later };
  }
  /** Profit amounts -> the return of each period on the account value at its start. `cash`: [day, amount] paid in (+) or out (-) later, when the profits
   *  were added up by weekday from `from`. Money in counts from its day, money out from the next.
   *  -> { values }, or { broke: the period in which the losses reach the whole account value, day }: no return can be worked out from there. */
  function profitsToReturns(profits, start, cash, from) {
    var put = {}, took = {}, value = start, out = [], day = from ? Date.parse(from) : NaN, i;
    (cash || []).forEach(function (m) { var d = m[0]; while (new Date(d).getUTCDay() % 6 === 0) d += DAY; var t = m[1] > 0 ? put : took; t[d] = (t[d] || 0) + m[1]; });
    for (i = 0; i < profits.length; i++) {
      if (day) { while (i && new Date(day).getUTCDay() % 6 === 0) day += DAY; value += put[day] || 0; }
      if (profits[i] && !(value > 0 && profits[i] / value > -1)) return { broke: i, day: day || null };
      out.push(profits[i] ? profits[i] / value : 0); value += profits[i];
      if (day) { value += took[day] || 0; day += DAY; }
    }
    return { values: out };
  }
  var MT_PROFIT = 'Profit after costs';
  /** What was done with a statement, in words. */
  function metaTraderNote(m) {
    var o = [], k, money = function (x) { return x.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }; for (k in m.costs) if (Math.abs(m.costs[k]) > 0.004) o.push(k + ' (' + money(m.costs[k]) + ')');
    return ' We read the ' + m.n.toLocaleString('en-US') + ' closed trades of your MetaTrader statement' + (o.length ? ', and added ' + (o.length < 2 ? o[0] : o.slice(0, -1).join(', ') + ' and ' + o[o.length - 1]) + ' to their profit' : '') + '. Deposits, orders and open trades are left out.'
      + (m.cash.length ? ' Money was paid in or out ' + (m.cash.length === 1 ? 'once' : m.cash.length.toLocaleString('en-US') + ' times') + ' after the first trade. The account value takes that into account from its date on.' : '');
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
    if (sample.filter(function (l) { return !/\S\t\s*\S/.test(l) && isFinite(cleanNum(l)); }).length >= Math.ceil(sample.length * 0.8)) return null;
    var cands = ['\t', ';', ','], table = cands.filter(function (d) { return sample.some(function (l) { return splitLine(l, d).map(monthOf).filter(function (m, i, all) { return m && all.indexOf(m) === i; }).length === 12; }); })[0]; if (table) return table;      // Jan to Dec, whatever stands below
    for (var i = 0; i < cands.length; i++) {
      var counts = sample.map(function (l) { return splitLine(l, cands[i]).length; }), m = mode(counts);
      if (m >= 2 && counts.filter(function (c) { return c === m; }).length >= need) return cands[i];
    }
    // A small table among titles and notes: many lines of one width, with numbers or dates after the first cell.
    for (i = 0; i < cands.length; i++) {
      var split = sample.map(function (l) { return splitLine(l, cands[i]); }).filter(function (r) { return r.length > 1; }), w = mode(split.map(function (r) { return r.length; }));
      if (split.filter(function (r) { return r.length === w && r.slice(1).some(function (c) { return isFinite(cleanNum(c)) || looksLikeDate(c); }); }).length >= Math.max(w > 12 ? 1 : 4, (w > 12 ? 0.12 : 0.35) * sample.length)) return cands[i];
    }
    return null;
  }

  function toRows(text) {
    var at = [], lines = String(text).split(/\r\n|\n|\r/).map(function (l) { return l.replace(/^[\uFEFF\u200B]+/, '').replace(/^ +| +$/g, ''); })
      .filter(function (l, i) { if (l.trim().length) at.push(i + 1); return l.trim().length; });      // each row knows its line in the file
    var delim = lines.length ? chooseDelim(lines) : null;
    var rows = lines.map(function (l) {
      if (delim) return splitLine(l, delim).map(function (c) { return c.trim(); });
      l = l.trim().replace(/ +%/g, '%').replace(/([$\u00A3\u20AC]) +/g, '$1').replace(/([\d%)]) +(\*+|[\u2020\u2021]+|\((?:e|est\.?|estimated?|p|prelim\.?|preliminary)\)|est\.?|prelim\.?|e)(?=\s|$)/gi, '$1$2');             // "0.5 %", "$ 12"
      if (l[0] === '"' && l[l.length - 1] === '"') return [l];
      return l.split(/[ \t]+/);                                                              // a no-break space groups digits
    });
    rows.forEach(function (r, i) { r.line = at[i]; r.forEach(function (c, k) { var a = /^\(?[-+\u2212]?\d[\d.,]*\s?%?\)?%?\s?A$/.test(c); if (a) c = r[k] = c.slice(0, -1).trim(); var t = unmark(c); if (t !== null) { r[k] = t;      // A: actual, not an estimate
      (r.marks = r.marks || {})[k] = c.slice(t.length).trim() || 1; } }); });
    return { rows: rows, delim: delim };
  }

  // Dates that don't look like dates: Excel day numbers, Unix timestamps, and a year with or without a
  // month in the next column. Returns { cols: the columns used, raw: one date string per row }, or null.
  function hiddenDates(data, header, ncol) {
    if (!header || ncol < 2) return null;
    var find = function (re) { for (var i = 0; i < ncol; i++) if (re.test((header[i] || '').trim())) return i; return -1; };
    var cells = function (c) { return data.map(function (r) { return String(r[c] == null ? '' : r[c]).trim(); }); };
    // Notes and figures below the record, and lines without a number, say nothing about the dates.
    var most = function (v, ok) { var l = v.map(ok).lastIndexOf(true), w = v.filter(function (x, i) { return i <= l && data[i].some(function (c, k) { return isFinite(cleanNum(c)) && c !== x; }); }); return w.length > 1 && w.filter(ok).length / w.length > 0.8 && v.filter(ok).length > 0.4 * v.length; };
    var NO = '( ?(no\\.?|num|number))?$', yc = find(/^(fiscal |calendar )?(year|yr|yyyy)$/), mc = find(new RegExp('^(month|mon|mo|mm|mth)( name)?' + NO)), qc = find(new RegExp('^(quarter|qtr|q)' + NO)), wc = find(new RegExp('^(iso )?(week|wk|ww)( of year)?' + NO)), pc = find(new RegExp('^(period|per)' + NO)), dc = find(/^(day|dd|dom)( of (the )?(month|year))?$/);
    if (yc >= 0 && most(cells(yc), function (v) { return /^(19|20)\d{2}$/.test(v); })) {
      var ys = cells(yc), num = function (c) { return cells(c).map(function (v) { var m = /^[mqwp]?\s*(\d{1,3})$/i.exec(v); return m ? +m[1] : NaN; }); }, top = function (v) { return v.reduce(function (a, x) { return x > a ? x : a; }, 0); };
      var part = function (c, mark) { var v = num(c); return { cols: [yc, c], raw: v.map(function (x, i) { return isFinite(x) ? ys[i] + mark + x : ''; }) }; };
      if (mc < 0 && qc < 0 && wc < 0 && pc >= 0) { var t = top(num(pc)); if (t > 12) wc = pc; else if (t > 4) mc = pc; else qc = pc; }
      if (mc >= 0) {
        var ms12 = cells(mc).map(monthOf12), dd = dc >= 0 ? num(dc) : null, full = dd && most(dd, function (x) { return x >= 1 && x <= 31; });
        return { cols: [yc, mc].concat(full ? [dc] : []), raw: ms12.map(function (m, i) { return m ? ys[i] + '-' + m + (full ? '-' + dd[i] : '') : ''; }) };
      }
      if (wc >= 0) return part(wc, 'W');
      if (qc >= 0) return part(qc, 'Q');
      if (dc >= 0 && top(num(dc)) > 31) return { cols: [yc, dc], raw: num(dc).map(function (x, i) { return x >= 1 && x <= 366 ? new Date(Date.UTC(+ys[i], 0, x)).toISOString().slice(0, 10) : ''; }) };
      return { cols: [yc], raw: ys.map(function (y) { return y + '-01'; }) };
    }
    var all = []; for (var c = 0; c < ncol; c++) {
      if (!/date|time|\bday\b|\bts\b/.test(header[c] || '') || columnRank(header[c]) < 9) continue;
      var v = cells(c), kinds = [[20000, 80000, function (x) { return (Math.floor(x) - 25569) * DAY; }],
        [3e8, 4e9, function (x) { return x * 1000; }], [3e11, 4e12, function (x) { return x; }]];
      for (var k = 0; k < kinds.length; k++) {
        var lo = kinds[k][0], hi = kinds[k][1], ms = kinds[k][2];
        var ok = function (s) { return /^\d+(\.\d+)?$/.test(s) && +s >= lo && +s < hi; };
        if (most(v, ok)) { all.push({ c: c, cells: v.map(function (s) { return ok(s) ? new Date(ms(+s)).toISOString().slice(0, 10) : ''; }) }); break; }
      }
    }
    return all.length ? { cols: all.map(function (x) { return x.c; }), raw: all[0].cells, all: all } : null;
  }

  function monthOf12(v) { return monthOf(String(v).replace(/^m(?=\d)/i, '')); }

  // A heading that can only mean a date. Its column is never a return, and a file that has one but no dates we can use says so.
  var DATE_HEAD = /^\W*((as of|trade|trading|value|valuation|pricing|price|nav|settle(ment)?|effective|reporting|report|performance|month|period|quarter|week|year|fiscal|calendar|start|end|begin(ning)?|close|exit|transaction|posting|record|ending|iso)\W+)*(dates?|datum|datetime|month|mth|period|week|wk|day|time|timestamp|year|yr|quarter|qtr|yyyymm(dd)?|yearmonth|yearmo|caldt)(\W*(end(ing|ed)?|no\.?|num|number|#|of (the )?(month|year)))*\W*$/;
  var BPS = /\bbps?\b|basis points?/;
  function dateHead(name) { return DATE_HEAD.test(name || ''); }
  // ---- Several columns of dates: which one holds the day a return ends? ----
  // The numbers decide, or the person. A heading may only suggest the first choice, and a heading that speaks against the numbers means a question.
  var CLOSES = /exit|clos|\bend(ing)?\b|end ?dates?\b|\bto\b|through|\bthru\b/, OPENS = /begin|start|from|prior|prev|open|since|first|last/, PLAIN_DAY = /^\W*((as of|month|quarter|period|week|year|valuation|value|pricing|price|nav|performance|returns?|reporting)\W*)*(dates?|end(ing|ed)?( date)?|day|month|datum)\W*$/, ELSE_DAY = /next|settl|publi|report|paid|\bpay|post|\bdue\b|print|creat|updat|receiv|entered|expir|matur/;
  /** Does each stretch from a to b end where the next begins? Then b is its end: the same column moved by one row, or the start and the end of each period. */
  function endsAt(a, b) {
    var to = {}, clash = 0, n = 0; a.forEach(function (x, i) { if (!isFinite(x) || !isFinite(b[i])) return; n++; if (to[x] === undefined) to[x] = b[i]; else if (to[x] !== b[i]) clash++; }); var l = Object.keys(to).map(Number).sort(function (x, y) { return x - y; }), over = 0, near = 0, long = 0;
    if (l.length < 3 || clash > 0.02 * n) return false;
    l.forEach(function (x, i) {
      var e = to[x], y = l[i + 1]; if (e < x) over++; if (e > x) long++; if (y === undefined) return; if (e > y) { over++; return; }
      for (var d = e + DAY, free = true; d < y && free; d += DAY) if (tradingDay(d) || d - e > 7 * DAY) free = false; if (free) near++;      // nothing between them but a weekend or a holiday
    });
    return over <= 0.02 * l.length && near >= 0.8 * (l.length - 1) && long > 0.5 * l.length;
  }
  /** cand: [{ c: the column, cells }] -> { c, how: 'later' (one period after another), 'same' (each says the same), 'named' (an end by its heading that never comes before the others), or null: ask }. */
  function endDates(cand, header) {
    var name = function (x) { return header && header[x.c] || ''; }, l = cand.map(function (x) { var d = readDays(x.cells.map(function (s) { return isDay(s) ? s : ''; })).days, u = {}; d.forEach(function (y) { if (isFinite(y)) u[y] = 1; }); return { c: x.c, d: d, name: name(x), month: x.cells.every(function (s) { return !isDay(s) || NO_DAY.test(String(s).trim()); }), n: Object.keys(u).length }; }), most = Math.max.apply(null, l.map(function (x) { return x.n; }));
    l = l.filter(function (x) { return x.n >= 0.5 * most && (x.n > 1 || most < 2); });      // the quarter of each month, or the day the fund began, isn't the day of a return
    var both = function (a, b, ok) { var n = 0, k = 0; a.d.forEach(function (x, i) { if (isFinite(x) && isFinite(b.d[i])) { n++; if (ok(x, b.d[i])) k++; } }); return n > 2 && k >= 0.98 * n; }, ym = function (x) { return new Date(x).toISOString().slice(0, 7); }, first = l.filter(function (x) { return CLOSES.test(x.name); })[0] || l[0];
    var monthly = spacingOf(l[0].d.filter(function (x, i) { return l[0].d.indexOf(x) === i; })).ppy === 12, same = function (a, b) { return both(a, b, function (x, y) { return x === y || (monthly || a.month || b.month) && ym(x) === ym(y); }); };
    var finer = l.filter(function (x) { return !x.month || !l.some(function (y) { return !y.month && same(x, y); }); }); if (finer.length === 1) return { c: finer[0].c, how: 'same' }; l = finer;
    var end = l.filter(function (b) { return l.every(function (a) { return a === b || endsAt(a.d, b.d) || same(a, b); }); }), last = end.filter(function (b) { return !end.some(function (x) { return x !== b && endsAt(b.d, x.d); }); })[0];
    if (last) { var before = l.filter(function (a) { return a !== last && endsAt(a.d, last.d); }); if (!before.length) return { c: last.c, how: 'same' };
      if (!ELSE_DAY.test(last.name) && !(before.some(function (a) { return PLAIN_DAY.test(a.name) && !OPENS.test(a.name); }) && !PLAIN_DAY.test(last.name) && !CLOSES.test(last.name)) || before.every(function (a) { return same(a, last); })) return { c: last.c, how: 'later', after: before.map(function (a) { return a.c; }) }; return { c: first.c, how: null }; }
    if (CLOSES.test(first.name) && l.every(function (a) { return a === first || !CLOSES.test(a.name) && both(a, first, function (x, y) { return y >= x; }); })) return { c: first.c, how: 'named' };
    return { c: first.c, how: null };
  }
  // Where the dates are: { cols: the columns they take up, raw: one date string per row }, or { cols: [], raw: null, unread } when a heading
  // promises dates that can't be used. A trade's result belongs to the day it closed. `when`: the column the person chose. With several
  // columns of dates, `of` says which was used: { c, how: see endDates, or 'chosen', all: [{ c, cells }] }.
  function findDates(data, header, ncol, when) {
    var o = { cols: [], raw: null, unread: null }, all = [], c, choose = function (l) { var k = l.filter(function (x) { return x.c === when; })[0]; o.of = Object.assign(l.length < 2 ? { c: l[0].c, how: 'only' } : k ? { c: k.c, how: 'chosen' } : endDates(l, header), { all: l }); o.raw = l.filter(function (x) { return x.c === o.of.c; })[0].cells; return o; };
    var column = function (c) { return data.map(function (r) { return r[c]; }); }, said = function (v) { return v.filter(function (x) { return x !== undefined && !BLANK.test(x); }); };
    if (ncol < 2) return o;
    for (c = 0; c < ncol; c++) {
      var plain = said(column(c)), cells = dateCells(column(c)), f = said(cells), is = cells.map(isDay), days = is.filter(Boolean).length, top = said(cells.slice(0, is.lastIndexOf(true) + 1)).length;
      if (!f.length || days <= 0.8 * top || days <= 0.4 * f.length) continue;
      var whole = header && plain.every(function (x) { return /^\d+$/.test(x); }), dates = /\b(dates?|months?|period|days?|week|quarter|year|time)\b/.test(header && header[c] || '') && !/number of|\$/.test(header[c]);
      if (whole && !dates) { var rises = plain.length > 3 && plain.every(function (x, i) { return !i || (x - plain[i - 1]) * (plain[1] - plain[0]) > 0; }); dates = rises && plain.every(function (x) { return x.length === 8; }); if (!rises && (CODE.test(header[c]) || NAMED.test(header[c]))) continue; }      // an account 20190131 is no day
      if (header && columnRank(header[c]) < 9 && !dateHead(header[c]) && !(whole && dates) && plain.every(function (v) { return isFinite(cleanNum(v)); })) continue;      // a balance of 201,801 is not January 2018
      o.cols.push(c); all.push({ c: c, cells: cells });
    }
    if (all.length) return choose(all);
    var hidden = hiddenDates(data, header, ncol); if (hidden) { o.cols = hidden.cols; o.raw = hidden.raw; return hidden.all ? choose(hidden.all) : o; }
    if (header) for (c = 0; c < ncol; c++) {
      var v = said(column(c)), strict = dateHead(header[c]); if (strict) o.cols.push(c);
      if (o.unread || v.length <= 0.5 * data.length || columnRank(header[c]) < 9) continue;
      if (strict || /\b(date|month|period|week|day|year|quarter|datum)\b/.test(header[c] || '') && v.filter(function (x) { return isFinite(cleanNum(x)); }).length < 0.2 * v.length) o.unread = { n: v.length, eg: v[0] };
    }
    if (o.cols.length === ncol) o.cols = [];
    return o;
  }
  /** The same for a table that another tool has read. head: the headings, rows: the cells of each row. -> null with fewer than two columns of dates, or { c, how, used, others: see dateNote, cols }. */
  function whichDates(head, rows, when) {
    var f = findDates(rows, head.map(function (h) { return String(h || '').toLowerCase().trim(); }), head.length, when).of; if (!f || f.all.length < 2) return null; var cols = f.all.map(function (x) { return x.c; });
    return { c: f.c, how: f.how, cols: cols, used: head[f.c] || '', others: cols.filter(function (c) { return c !== f.c; }).map(function (c) { return head[c] || ''; }) };
  }
  // How often the dates come round, whatever their order: 252, 52, 12, 4, or the days between them.
  function spacingOf(days) {
    var s = days.filter(isFinite).sort(function (a, b) { return a - b; }), gaps = [];
    for (var i = 1; i < s.length; i++) gaps.push(Math.round((s[i] - s[i - 1]) / DAY));
    if (gaps.length < 4) return { ppy: null, days: null };
    var med = gaps.sort(function (a, b) { return a - b; })[Math.floor(gaps.length / 2)], ppy = med < 1 ? null : med <= 4 ? 252 : med >= 6 && med <= 8 ? 52 : med >= 28 && med <= 31 ? 12 : med >= 88 && med <= 93 ? 4 : null;
    return { ppy: ppy, days: ppy ? null : med };
  }

  // What an honest record shouldn't have: stretches with no returns, periods listed twice, dates still to
  // come. `days` ascends. Leaving out bad months flatters a record, so silence here would be a false clean bill.
  function checkDates(info, days) {
    var gaps = [], i;
    for (i = 1; i < days.length; i++) gaps.push(Math.round((days[i] - days[i - 1]) / DAY));
    // One wrong year: say so, instead of looking at every day in between.
    var OLD = Date.UTC(1900, 0, 1), soon = Date.now() + 31 * DAY, wild = days[0] < OLD || days[days.length - 1] > soon || gaps.some(function (g) { return g > 400; }), cut = Date.UTC(1986, 0, 1);
    var kinds = ['levels', 'cumulative', 'total'], v = info.values, step = { 252: [0.5, 12, 1.4], 52: [4, 11, 7], 12: [15, 45, 30.44], 4: [60, 115, 91.3] }[info.ppy], check = info.ppy === 252 && !wild ? dayCheck(days, info.basis === 'cum' || info.basis === 'cumpnl' || kinds.indexOf(analyzeInput(v).kind) >= 0 ? v.map(function (x, i) { return i ? x - v[i - 1] : 0; }) : v) : { missing: [], extra: [], sure: true }, gone = check.missing, certain = false, after = function (t) { info.gapAfter = new Date(t).toISOString().slice(0, 10); };   // [repeat below, gap above, days per period]
    if (step) gaps.forEach(function (g, j) {
      if (g < step[0]) info.repeats++;
      else if (g > step[1] && !(info.ppy === 252 && !wild && days[j] >= cut)) {
        info.missing += Math.max(1, Math.round(g / step[2]) - 1); certain = true;
        if (!info.gapAfter) after(days[j]);
      }
    });
    if (info.ppy === 252 && !wild && (i = earlyGap(days)) > info.missing) { info.missing = i; info.early = certain = true; }
    if (gone.length && !certain) { info.missing = gone.length; info.missingDays = gone; after(days.filter(function (d) { return d < gone[0]; }).pop()); }
    else info.missing += gone.length;
    info.years = (days[days.length - 1] - days[0]) / (365.25 * DAY); info.extra = check.extra.length; info.extraDays = check.extra; info.unsure = !check.sure && !certain;
    info.old = days.filter(function (d) { return d < OLD; }).length; info.future = closing(days, info.ppy).filter(function (d) { return stillOpen(d, info.ppy); }).length;
  }

  // ---- Which period hasn't ended yet, and which audits can become a Verified Report: one rule each for the page and the server ----
  /** Which month each date stands for, counted from year 0. A month's return may be dated a day or three late, or before the first of the next month,
   *  because that day was a weekend: the file's other dates show the habit. */
  function monthsOf(days) {
    var starts = 0, ends = 0, at = days.map(function (d) { var x = new Date(d), y = x.getUTCFullYear(), m = x.getUTCMonth(), k = x.getUTCDate(), o = { m: y * 12 + m, b: y * 12 + m + (k > 3 ? 1 : 0), near: k < 4 || k > new Date(Date.UTC(y, m + 1, 0)).getUTCDate() - 3 }; if (o.near) { if (k < 4) starts++; else ends++; } return o; });
    if (!starts || !ends || starts + ends < 0.8 * days.length) return at.map(function (o) { return o.m; });
    var closes = ends >= 0.1 * (starts + ends); return at.map(function (o) { return o.near ? o.b - (closes ? 1 : 0) : o.m; });
  }
  /** The day that says whether each period has ended: for months, the end of the month the date stands for. */
  function closing(days, ppy) { return ppy === 12 ? monthsOf(days).map(function (m) { return Date.UTC(Math.floor(m / 12), m % 12 + 1, 0); }) : days; }
  function monthText(m) { return new Date(Date.UTC(Math.floor(m / 12), m % 12, 1)).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' }); }
  /** The month of a return, or its day, in words: for a month its name, even when its date is the 1st of the next. */
  function whenText(days, i, ppy) { return !days || !isFinite(days[i]) ? '' : ppy === 12 || ppy === 4 ? monthText(monthsOf(days)[i]) : new Date(days[i]).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' }); }
  /** Returns so much larger than the others that they may be a slip: above 50%, and more than ten times the typical size. -> [{at, value, typical}] */
  function large(v) {
    var some = v.map(Math.abs).filter(function (x) { return x > 0; }).sort(function (a, b) { return a - b; }); if (some.length < 12) return []; var mid = some.length % 2 ? some[some.length >> 1] : (some[some.length / 2] + some[some.length / 2 - 1]) / 2;
    return v.map(function (x, i) { return { at: i, value: x, typical: mid }; }).filter(function (o) { return Math.abs(o.value) > 0.5 && Math.abs(o.value) > 10 * mid; });
  }
  function signedPct(x) { return (x < 0 ? '\u2212' : '+') + Math.abs(x * 100).toFixed(1) + '%'; }
  /** The same as a list: "March 2021: +312.5%". */
  function largeList(l, days, ppy) { return l.slice(0, 5).map(function (o) { return (whenText(days, o.at, ppy) || 'return ' + (o.at + 1).toLocaleString('en-US')) + ': ' + signedPct(o.value); }).join('; ') + (l.length > 5 ? '; and ' + (l.length - 5) + ' more' : ''); }
  function largeAsk(l, days, ppy) { return (l.length === 1 ? 'One return is' : l.length.toLocaleString('en-US') + ' returns are') + ' far larger than the others, which are usually around ' + (l[0].typical * 100).toFixed(1) + '%. ' + largeList(l, days, ppy) + '.'; }
  /** Every month or week once, or what is wrong. One rule for the page and the server. */
  function periodProblem(days, ppy) {
    var iso = function (d) { return new Date(d).toISOString().slice(0, 10); }, i;
    if (ppy === 12) for (var m = monthsOf(days), k = 1; k < m.length; k++) {
      if (m[k] === m[k - 1]) return 'Your file has two returns for ' + monthText(m[k]) + ', dated ' + iso(days[k - 1]) + ' and ' + iso(days[k]) + '. Keep one for each month.';
      if (m[k] !== m[k - 1] + 1) return 'Your file has no return for ' + monthText(m[k - 1] + 1) + ': it goes from ' + iso(days[k - 1]) + ' to ' + iso(days[k]) + '. Include every month, and enter 0 for a month with no trading.';
    }
    // A month to date, added after the month ended: the other dates stand at the end of their months.
    if (ppy === 12 && days.length > 3) { var early = days.map(function (d) { var x = new Date(d); return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + 1, 0)).getUTCDate() - x.getUTCDate(); }), at = early.pop(); i = days[days.length - 1]; if (at > 3 && early.filter(function (x) { return x < 4; }).length > 0.9 * early.length) return 'The last date in your file, ' + iso(i) + ', is before the end of its month. The other dates are at the end of theirs. If the return is for the whole month, date it ' + iso(i + at * DAY) + '. If it covers only part of the month, remove that row.'; }
    if (ppy === 52) for (i = 1; i < days.length; i++) if (!(days[i] - days[i - 1] >= 4 * DAY && days[i] - days[i - 1] <= 10 * DAY)) return 'Your weekly returns go from ' + iso(days[i - 1]) + ' to ' + iso(days[i]) + '. Include every week once, and enter 0 for a week with no trading.';
    return '';
  }
  /** Is the period this date stands for still running? A month or quarter has ended on its last weekday. A week dated Monday runs to its Friday, and one dated Sunday ends that day. */
  function stillOpen(day, ppy, now) {
    var today = Math.floor((now || Date.now()) / DAY) * DAY, x = new Date(day), end = day, m = x.getUTCMonth(), w = x.getUTCDay();
    if (ppy === 252) return day > today + DAY;
    if (ppy === 52) end += (w === 1 ? 4 : w === 6 ? -1 : 0) * DAY;
    else for (end = Date.UTC(x.getUTCFullYear(), m + (ppy === 4 && x.getUTCDate() === 1 && m % 3 === 0 ? 3 : 1), 0); new Date(end).getUTCDay() % 6 === 0;) end -= DAY;
    return today < end;
  }
  /** Leaves out the last row when its month, week or quarter hasn't ended, and says so in `left`. `days` ascends beside info.values. */
  function leaveOpen(info, days) {
    var n = days.length, ends = closing(days, info.ppy), d = ends[n - 1]; if (n < 3 || !(info.ppy < 252) || !stillOpen(d, info.ppy) || stillOpen(ends[n - 2], info.ppy)) return days;
    info.values = info.values.slice(0, -1); if (info.lines) info.lines = info.order === 'reversed' ? info.lines.slice(1) : info.lines.slice(0, -1);
    info.left = info.ppy === 52 ? 'the week of ' + new Date(d).toISOString().slice(0, 10) : (info.ppy === 4 ? 'the quarter of ' : '') + new Date(d).toLocaleDateString('en-US', { timeZone: 'UTC', month: 'long', year: 'numeric' });
    return days.slice(0, -1);
  }
  var OFTEN = { 252: 'daily', 52: 'weekly', 12: 'monthly', 4: 'quarterly' };
  /** Numbers that no report is signed for, whatever the person said about them. */
  function numbersProblem(v) {
    var kind = analyzeInput(v).kind;
    if (kind === 'levels' || kind === 'cumulative' || kind === 'total') return 'These numbers look like account balances, prices or a running total, not the return of each period. Convert them to returns and run the audit again before issuing.';
    if (kind === 'factor') return 'These numbers look like growth factors, such as 1.004 for a gain of 0.4%. Subtract 1 from each (if they are near 100, divide by 100 first), and run the audit again. If 1.004 means 1.004%, divide each number by 100.';
    return v.some(function (x) { return x <= -1; }) ? 'A return of \u2212100% or worse means that nothing was left. If your numbers are percentages, such as \u22121.5 for a loss of 1.5%, write them with a percent sign and run the audit again. Otherwise check that they are the return of each period.' : '';
  }
  /** Money added or taken out makes returns from balances or profits wrong. `flows`: the person's answer, 'none', or 'unit' for a value per share or an index. */
  function flowsProblem(from, flows) {
    if (flows || from !== 'balances' && from !== 'profits') return '';
    return from === 'profits' ? 'Your returns were worked out from profit amounts, and money added or taken out would make them wrong. A Verified Report needs your statement that there was none. If there was, use a file with the return of each period.'
      : 'Your returns were worked out from balances or values. A Verified Report needs your statement that they are values per share or an index, or that no money was added or taken out. If neither is true, use a file with the return of each period.';
  }
  /** Can this audit become a Verified Report? '' if it can, or why not and what would make it possible. o: { trades, several, ppy, dated, order, often, values, tooGood, days, from, flows, unused, units, list: the days }.
   *  often: how often the dates come. days: what is wrong with them (dateProblem). The page asks before it offers anything, the server before it signs. */
  function reportProblem(o) {
    var left = (o.unused || []).filter(function (u) { return u.stop; });
    if (o.trades) return 'This file is a list of trades, which hides losses on trades still open. A Verified Report needs the daily, weekly or monthly returns of the account, with the date of each. Your broker or platform can often export them.';
    if (o.several) return 'Your file has several rows per day. A Verified Report needs one return for each day, week or month.';
    if (OFTEN[o.ppy] === undefined || o.ppy === 4) return 'A Verified Report needs daily, weekly or monthly returns.' + (o.ppy === 4 ? ' Yours are quarterly.' : '');
    if (o.order === 'unsorted') return 'The dates in your file are not in order. Sort it by date and run the audit again before issuing.';
    if (!o.dated && o.pasted) return 'A Verified Report needs the month of each return. Some years in your table have fewer than twelve cells, so we can\u2019t tell which months they are. Add the file itself, or copy the table from a spreadsheet, so that blank months keep their place.';
    if (!o.dated) return 'A Verified Report needs the date of each return, so that a reader can check that no period was left out. Add a column with the date of each return and run the audit again.';
    if (o.often && o.often !== o.ppy) return 'Your dates and the return frequency don\u2019t match. Correct the frequency and run the audit again before issuing.';
    if (left.length) return 'We didn\u2019t use everything in your file that looks like a return: ' + nameUnused(left) + '. A Verified Report can\u2019t leave that out. Correct your file, or remove what doesn\u2019t belong, and add it again.';
    return unitsProblem(o) || o.values && numbersProblem(o.values) || (o.tooGood ? 'These numbers give a Sharpe ratio far above almost any real record, so we can\u2019t sign a report for them. Check that they are the return of each period, not a win rate, a price or a score.' : '') || o.days || o.list && periodProblem(o.list, o.ppy) || flowsProblem(o.from, o.flows);
  }

  // Which month a heading names: 1 for "Jan", "January" or "1"; 0 for none.
  function monthOf(s) {
    s = String(s == null ? '' : s).trim().replace(/[*\u2020\u2021]+$/, ''); var m = new RegExp('^' + MON + '$', 'i').exec(s);
    return m ? MONTHS.indexOf(m[1].toLowerCase()) + 1 : /^(0?[1-9]|1[0-2])$/.test(s) ? +s : 0;
  }
  // ---- Tables with a row for each year and a column for each month ----
  // A file may hold several, gross above net or an index above the fund. Each is { title, turned, years: { 2019: its twelve cells }, rows }.
  function yearOf(c) { var m = /^((?:19|20)\d{2})\b/.exec(c || ''); return m ? m[1] : null; }
  /** The text just above row `i`, back to row `from`: what the table is called. `a` to `b`: only those columns, when tables stand side by side. */
  function cellsAbove(rows, i, from, a, b, two) {
    var l = [];
    for (var r = i - 1; r >= from && l.length < (two ? 2 : 1); r--) {
      var c = rows[r].slice(a, b).filter(function (v) { return v !== ''; }); if (!c.length || /^[^:]{2,30}: *\S/.test(c[0]) && !/\b(net|gross|returns?)\b/i.test(c[0]) || /^\W*confidential\b/i.test(c[0])) continue;      // "Currency: USD" is no title
      if (c.some(function (v) { return isFinite(cleanNum(v)) || yearOf(v) || monthOf(v); })) break;
      l.unshift(c);
    }
    return l;
  }
  function flat(l) { return [].concat.apply([], l); }
  /** What tells a table from the others: its name for the list, `above`: the cells above it, `names`: the names of its rows, each a list of cells. */
  function called(above, names) { return { title: [above.map(function (c) { return c.join(' '); }).join(', '), names.slice(0, 3).map(function (n) { return n.join(' '); }).join(' / ')].filter(Boolean).join(', '), above: flat(above), names: names }; }
  /** The same in a sentence, quoting only what stands in the file: "titled X, in the rows named Y". */
  function tableWords(above, names) {
    var q = function (l) { l = l.map(function (x) { return '\u201c' + x + '\u201d'; }); return l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]; }, some = names.slice(0, 5);
    return (above.length ? (above.length === 1 ? ', titled ' : ', under the headings ') + q(above) : '') + (!names.length ? '' : names.length === 1 && names[0].length > 1 ? ', in the rows that say ' + q(names[0]) : ', in the rows named ' + (some.some(function (n) { return n.length > 1; }) ? some.map(q).join('; ') : q(flat(some))) + (names.length > 5 ? ', and ' + (names.length - 5) + ' more names' : ''));
  }
  // A note in the year's cell, "2024 YTD" or "2019 (partial)", names no series. A mark on a row's name doesn't make it another one.
  var YEAR_NOTE = /^\W*(ytd|to date|partial|part|since|from|as of|through|est|e|p|prelim|cont|final|audited|unaudited|total|year|calendar|fiscal|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z']*\b/i;
  function besideYear(c) { var s = c.slice(4).replace(/^[^A-Za-z(]+/, '').replace(/^\(([^()]*)\)?$/, '$1').trim(); return /[A-Za-z]/.test(s) ? s : ''; }
  /** The years of a list in words: "2019 to 2022", or "2019, 2021 to 2022". */
  function spans(years) { var y = years.map(Number).filter(function (x, i, l) { return l.indexOf(x) === i; }).sort(), o = []; y.forEach(function (x) { var l = o[o.length - 1]; if (l && x === l[1] + 1) l[1] = x; else o.push([x, x]); }); return o.map(function (l) { return l[0] === l[1] ? String(l[0]) : l[0] + ' to ' + l[1]; }).join(', '); }
  // Words that change what a record is, and words for the opposite. Each is tied to the returns it stands beside or above; a loose line is only quoted.
  var UNREAL = /hypothetic|back-?\s?test|simulat|pro[ -]?forma|\bpaper[ -](trad|accounts?\b|portfolio|record|return|performance)|\btheoretical (return|performance|result|record|portfolio)/i, LIVE = /\b(live|actual|real[ -](money|time|account|trading))\b/i, NOT_LIVE = /^\W*(model(l?ed)?|demo|sim|test(ing)?|practice)\W*$/i;
  var DENIED = new RegExp('\\b(no|not|never|non|none|nothing|without|nor|neither|exclud\\w+|(is|are|was|were|does|do|did)n\'t)\\b((\\W+(a|an|any|the|of|or|and|nor|on|in|by|from|be|been|is|are|was|were|it|this|these|those|our|other|such|as|us(e|es|ed|ing)|includ\\w*|contain\\w*|show\\w*|present\\w*|based|represent\\w*|reflect\\w*|consist\\w*|derived|months?|returns?|results?|performance|records?|data|figures?|numbers?|here|above|below|file|table))*)\\W*$');
  // "Simulated fee", "pro forma advisory fees", "fees are hypothetical": the word is about what was taken off, not about the returns.
  var FEE_IS = '(?:pro[ -]?forma|simulated|hypothetical|model(?:l?ed)?)', FEE_A = new RegExp('\\b' + FEE_IS + '[\\s-]+(?:(?:' + FEE_IS + '|management and performance|highest|maximum|max|annual|yearly|quarterly|monthly|management|advisory|advis[eo]r|investment|performance|incentive|wrap|total|client|fund|all-in|percent|bps|basis|points?|an?|the|\\d[\\d.]*%?)\\s+){0,5}(?:fees?|expenses?|charges?)\\b', 'gi'), FEE_B = new RegExp('((?:before|after|gross of|net of|excluding)\\s+(?:\\w+\\s+){0,2})?\\b(?:fees?|expenses?)(?:\\s+(?:is|are|was|were)\\s+(?:an?\\s+)?|\\s*[(:]\\s*)' + FEE_IS + '\\b(?!\\s+(?:returns?|perf|results?|record|port))', 'gi');
  function feeWords(s) { return s.replace(FEE_A, ' ').replace(FEE_B, function (m, other) { return other ? m : ' '; }); }
  /** Does it say that a fee is a model fee? Actual returns less a model fee may be shown, so this doesn't make them unreal. */
  function modelFee(s) { s = String(s || ''); return feeWords(s) !== s && !/\b(no|not|never)\b/i.test(s); }
  /** "Pro Forma Net Return" beside "Gross Return": only the fee is worked out. others: the other headings. */
  function netOnly(h, others) { return new RegExp('\\b' + FEE_IS + '\\b', 'i').test(h) && /\bnet\b|\bafter[ -](\w+ )?fees?/i.test(h) && !/back-?\s?test|paper|theoretical/i.test(h) && others.some(function (o) { return /\bgross\b|\bbefore[ -](\w+ )?fees?/i.test(o || '') && !unreal(o) && !/\bmodel/i.test(o); }); }
  /** Does this text say that returns weren't earned in a real account? Not when it denies it, and not for the growth of a hypothetical $10,000. `live`: other cells of its column say "Live", so "Model" says the opposite. */
  function unreal(s, live) {
    s = feeWords(String(s || '').toLowerCase()).replace(/[\u2018\u2019]/g, '\'').replace(/,\s*(in any (way|case|sense)|by any means|at all|of course|however|in fact)\s*,/g, ' '); if (/^\W*paper\W*$/.test(s) || live && NOT_LIVE.test(s)) return true; if (!UNREAL.test(s)) return false;
    return s.split(/[.!?](?=\s|$)|;/).some(function (p) {
      p = p.replace(/\b(growth|value) (of|in)\b[^;]{0,40}?\bhypothetical\b/g, ' ').replace(/\bhypothetical (?:(?!return|perform|result|record|trad|back|simul)[a-z-]+ ){0,4}(?:(?:us|usd)? ?[$\u20ac\u00a3] ?\d|usd ?\d|\d{1,3},\d{3}|10{3,}\b)/g, ' ')
        .replace(/\bhypothetical ((initial|starting|original|single|one-time|lump[ -]sum) )*(investments?|investors?|dollars?|shareholders?|clients?)\b(?! (return|perform|result|record))/g, ' ').replace(/\bwhether\b[^,]*/g, ' ').replace(/\b(no|not|never|non|nor)[ -](yet )?(an? )?(live|actual|real)( (money|trading|accounts?|returns?|performance|results?))*\b/g, ' ');
      var re = new RegExp(UNREAL.source, 'g'), m, end = 0, no = false;
      while ((m = re.exec(p))) {
        var before = p.slice(0, m.index).split(/[,:]|\b(?:but|only|while|although)\b/).pop(), after = p.slice(re.lastIndex), between = p.slice(end, m.index);
        no = no && /^[a-z]*([\s,\/]+(?!but|only|is\b|are\b)[a-z]+){0,3}[\s,\/]*$/.test(between) || DENIED.test(before) || /^[\w-]*( [\w-]+){0,3}? (((is|are|was|were|has been|have been) )(not|never) (included|shown|presented|used|part|in)|((is|are|was|were|has been|have been) )?(excluded|omitted|removed))\b/.test(after);
        if (!no) return true; end = re.lastIndex;
      }
      return false;
    });
  }
  /** At most three of the texts of a column are quoted, with how many more there are. */
  function quote(n, texts) { n.texts = texts.slice(0, 3); if (texts.length > 3) n.more = texts.length - 3; return n; }
  var SIGN = /^([*\u2020\u2021\u00a7]+|[\u00b9\u00b2\u00b3]|[(\[]\w{1,2}[)\]])/;      // what a note below the record begins with
  /** Is a line the title of what stands below it, and not a sentence about something else? "Simulated Strategy Returns", not "Returns before 2024 are hypothetical". */
  function titled(s) { return s.length <= 90 && s.split(/\s+/).length < 13 && !/[.;!?](\s|$)/.test(s) && !LIVE.test(s) && !/\b(is|are|was|were|has|have|had|does|do|did|may|might|should|will|would|can|see|refer|begins?|starts?|ends?|before|after|until|prior|through)\b/i.test(s.replace(/\b(before|after)( \w+){0,2} (fees?|tax(es)?|expenses?)\b/gi, '')); }
  function dayText(d) { return new Date(d.length === 7 ? d + '-01' : d).toLocaleDateString('en-US', d.length === 7 ? { timeZone: 'UTC', month: 'long', year: 'numeric' } : { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' }); }
  /** "60 returns, from January 2019 to December 2023". c: { n, of: 'returns', 'rows' or 'trades', from, to: days, months or numbers of rows, gaps: others stand in between }. */
  function countText(c) {
    var one = c.n === 1, row = /^\d+$/.test(c.from), at = function (d) { return row ? Number(d).toLocaleString('en-US') : dayText(d); }; return c.n.toLocaleString('en-US') + ' ' + (one ? c.of.slice(0, -1) : c.of) + (!c.from ? '' : one ? (row ? ', in row ' : ': ') + at(c.from) : c.gaps ? ' between ' + (row ? 'rows ' : '') + at(c.from) + ' and ' + at(c.to) : ', ' + (row ? 'in rows ' : 'from ') + at(c.from) + ' to ' + at(c.to));
  }
  /** What the file writes about its returns, as it stands there: l: [{ at, text, and where }]. 'column': the cells of a column beside them, head: its heading, texts; 'above' and 'beside': a title, a heading or a name; 'mark';
   *  each with the years of a table, or with a count (see countText), and rest: how many returns have nothing beside them. 'line': what a mark means. 'loose': a line that may be about something else. `you`: said to the person who added the file. */
  /** The name of a sheet is a title above what stands in it. Sheet1 or Returns says nothing. */
  function sheetNote(name) { return unreal(name) ? [{ at: 'sheet', text: String(name).trim(), unreal: true }] : []; }
  function fileNotes(l, you) {
    var q = function (x) { return '\u201c' + x + '\u201d'; }, stop = function (x) { return /[.!?]$/.test(x) ? q(x) : q(x) + '.'; };
    return l.map(function (n) {
      if (n.at === 'sheet') return 'The sheet is named ' + q(n.text) + '.'; if (n.at === 'line') return 'The file says: ' + stop(n.text); if (n.at === 'loose') return 'The file says: ' + stop(n.text) + ' ' + (you ? 'Check whether it is about these returns.' : 'It may not be about these returns.');
      var rest = n.rest ? n.rest.toLocaleString('en-US') : '', what = n.years ? n.years + (n.first ? ', the first row of the table.' : ' in the table.') + (n.n ? ' That is ' + countText(n) + '.' : '') : countText(n) + (!rest ? '' : n.at === 'column' ? ', and nothing beside the other ' + rest : ', and not above the other ' + rest) + '.';
      return n.at === 'column' ? (n.head ? 'The column ' + q(n.head) : 'A column without a heading') + ' says ' + n.texts.map(q).join(' or ') + (n.more ? ', or one of ' + n.more.toLocaleString('en-US') + ' other text' + (n.more > 1 ? 's' : '') + ',' : '') + ' beside ' + what : n.at === 'mark' ? 'The file puts a mark beside ' + what : q(n.text) + ' stands ' + (n.at === 'above' ? 'above' : 'beside') + ' ' + what;
    }).join(' ');
  }
  /** Which of these returns: k: their places among all of them, in order of date. at: the day of each, or the number of its row. */
  function counted(k, at, of) { return { n: k.length, of: of, from: String(at[k[0]]), to: String(at[k[k.length - 1]]), gaps: k[k.length - 1] - k[0] + 1 > k.length || undefined }; }
  /** A line of the file as it was written: splitting it at its commas can cut a sentence in two. */
  function lineText(r, all) { var c = r.filter(Boolean), s = r.line && c.length > 1 ? all[r.line - 1] || '' : ''; return s && s.indexOf('"') < 0 ? s.replace(/^[\s,;|\uFEFF]+|[\s,;|]+$/g, '') : c.join(', '); }
  function rowNames(row, yc, lo, delim, before) {
    var c = row[yc] || '', own = yearOf(c) ? besideYear(c) : BLANK.test(c) || isFinite(cleanNum(c)) ? '' : c; if (yearOf(c) && (YEAR_NOTE.test(own) || unreal(own) && row.slice(yc + 1, lo).some(function (x) { return !BLANK.test(x) && !isFinite(cleanNum(x)); }))) own = '';
    return (before || []).concat(own, delim ? row.slice(yc + 1, lo).filter(function (v) { return !!v && !isFinite(cleanNum(v)) && !BLANK.test(v); }) : []).filter(Boolean).map(function (v) { return v.replace(/\s*[*\u2020\u2021\u00b9\u00b2\u00b3]+$/, ''); }).filter(Boolean);
  }
  var REMARK = /\b(notes?|comments?|remarks?|events?)\b/i, AUDITED = /\b(un-?)?audited\b/i, YES = /^\W*(y|yes|true|t|x|1|\u2713|\u2714)\W*$/i, NO = /^\W*(n|no|false|f|0)\W*$/i, plainText = function (v) { return v.replace(/\s*[*\u2020\u2021\u00b9\u00b2\u00b3]+$/, ''); };
  /** The cells of text beside a year, each in its column: v: what stands there, c: what stands there or was typed once above it, before the years. */
  function textCells(row, yc, from, lo, hi, own, carry) {
    var o = {}; row.forEach(function (v, k) { if (k >= from && k !== yc && (k < lo || k > hi) && v && !numeric(v) && !BLANK.test(v) && plainText(v)) o[k] = { v: plainText(v) }; }); if (own) o[yc] = { v: plainText(own) };
    if (carry) Object.keys(carry).forEach(function (i) { var k = from + +i; if (carry[i]) (o[k] = o[k] || { v: '' }).c = plainText(carry[i]); }); return o;
  }
  /** Rows of one heading, as one or more tables: a year that comes twice starts another. `list`: { y, cells, texts, own, i, row, at }. A text in every row, such as "Net" or "S&P 500", is part of the table's name, and so is
   *  what tells two rows of a year apart. Any other text says something about the years where it stands, and about no others. `title`: the cells above a row. `head`: the headings. `part`: which table of the file it is, whatever the rows are named. */
  function apart(list, title, head, yc) {
    var seen = {}, twice = false, cols = [], answers = {}; list.forEach(function (r) { if (seen[r.y]) twice = true; seen[r.y] = 1; Object.keys(r.texts).forEach(function (k) { if (cols.indexOf(+k) < 0) cols.push(+k); }); });
    // A column of Yes and No is about its heading.
    (head || []).forEach(function (h, k) { var v = list.map(function (r) { return r.row[k] || ''; }).filter(function (c) { return c && !BLANK.test(c); }), about = unreal(h) || LIVE.test(h) || AUDITED.test(h); if (k !== yc && v.length && h && (about ? !/return|perf|%/i.test(h) : !v.some(numeric) && v.some(function (c) { return c.length > 1; })) && v.every(function (c) { return YES.test(c) || NO.test(c); })) { answers[k] = about ? h : ''; cols = cols.filter(function (c) { return c !== k; }); } }); cols.sort(function (a, b) { return a - b; });
    var text = function (r, k) { var t = r.texts[k]; return !t ? '' : twice && !r.plain && t.c || t.v; }, by = function (keys) { var g = {}, o = []; list.forEach(function (r) { var n = keys.map(function (k) { return text(r, k); }).join('\n'); if (!g[n]) o.push(g[n] = []); g[n].push(r); }); return o; };
    var once = function (g) { return g.every(function (l) { return l.every(function (r, i) { return !l.some(function (x, j) { return j < i && x.y === r.y; }); }); }); }, varies = function (g, k) { return g.some(function (l) { return l.some(function (r) { return text(r, k) !== text(l[0], k); }); }); };
    var out = [], make = function (l, part, over, sub) {
      var names = [], notes = [], put = function (n, r) { var s = notes.filter(function (x) { return x.col === n.col && (n.at === 'column' || x.text === n.text); })[0]; if (!s) notes.push(s = Object.assign(n, { years: [], rows: [] })); if (n.texts && s.texts.indexOf(n.texts[0]) < 0) s.texts.push(n.texts[0]); s.years.push(r.y); s.rows.push(r.row); };
      cols.forEach(function (k) {
        var v = l.map(function (r) { return sub ? text(r, k) : (r.texts[k] || {}).v || ''; }), same = v[0] && v.every(function (x) { return x === v[0]; }), first = v[0] && k !== yc && !REMARK.test(head[k] || '') && !v.slice(1).some(Boolean);      // a name typed once, in the first row
        if (same || first || sub && sub.indexOf(k) >= 0) { if (v[0]) names.push(v[0]); } else l.forEach(function (r, i) { var s = (r.texts[k] || {}).v; if (s) put({ at: 'beside', col: k, text: k === yc && r.own || s }, r); });
      });
      Object.keys(answers).forEach(function (k) { var h = answers[k], no = !unreal(h) && LIVE.test(h), re = no ? NO : YES; if (h) l.forEach(function (r) { var c = r.row[k] || ''; if (c && !BLANK.test(c) && re.test(c)) put({ at: 'column', col: +k, head: h, texts: [c], unreal: no || unreal(h) }, r); }); });
      var t = Object.assign(sub && names.length ? called([], [names]) : called(over, names.length ? [names] : []), { part: part, head: sub && names.length && over, years: {}, rows: [], at: {}, notes: notes, mute: Object.keys(answers).filter(function (k) { return !answers[k]; }).map(Number) });
      l.forEach(function (r) { t.years[r.y] = r.cells; t.at[r.y] = r.at; t.rows.push(r.row); }); out.push(t);
    };
    if (twice && cols.length && once(by(cols))) {      // 2020 Gross, 2020 Net, 2021 Gross
      var keys = cols; cols.slice().reverse().forEach(function (k) { var less = keys.filter(function (x) { return x !== k; }), g = by(less); if (once(g) && varies(g, k)) keys = less; });
      by(keys).forEach(function (l) { make(l, 0, title(list[0].i, true), keys); }); return out;
    }
    if (twice && list.some(function (r, i) { return i && r.y === list[i - 1].y; })) { var count = {}, rounds = []; list.forEach(function (r) { var n = count[r.y] = (count[r.y] || 0) + 1; (rounds[n - 1] = rounds[n - 1] || []).push(r); }); rounds.forEach(function (l, i) { make(l, i + 1, []); }); return out; }
    var up = list.length > 1 && list[1].y > list[0].y, parts = [[]]; list.forEach(function (r, i) { if (twice && i && (r.y > list[i - 1].y) !== up) { parts.push([]); up = list[i + 1] ? list[i + 1].y > r.y : up; } parts[parts.length - 1].push(r); });
    parts.forEach(function (l, k) { make(l, k, title(l[0].i, !k)); }); return out;
  }
  /** Does another table begin in row `r`? Two or more headings that aren't months, above the numbers of the row that comes next: "1 Month, 3 Month, YTD". */
  function otherHeads(rows, r, end, delim, yc) {
    var row = rows[r], text = function (c) { return !!c && /[a-z0-9]/i.test(c) && !numeric(c) && !BLANK.test(c); };
    if (!delim) return !/%|\d\.\d/.test(row.join(' ')) && (row.join(' ').match(/\b(ytd|itd|qtd|mtd|inception|annuali[sz]ed|cumulative|trailing|years?|yrs?|months?|mos?|\d+[my])\b/gi) || []).length > 1;
    if (row.filter(function (c) { return /^(19|20)\d{2}$/.test(c); }).length > 1 && !row.some(numeric)) return true;      // figures for whole years
    if (row.some(numeric) || /^(19|20)\d{2}$/.test(row[yc] || '') || row.filter(text).length < 2) return false;
    for (var k = r + 1; k < end && k < r + 4; k++) { var at = []; rows[k].forEach(function (c, i) { if (numeric(c)) at.push(i); }); if (at.length) return at.filter(function (i) { return text(row[i]); }).length > at.length / 2; }
    return false;
  }
  var TOTALS = /^\W*((ytd|fytd|financial|year|yr|annual|yearly|total|full|calendar|fiscal|cy|fy|q|qtr|quarter|h|half|[1-4]q|[12]h|\d+|return|returns|net|gross|fund|to|date|end|itd|since|inception|cum|cumulative|%)\W*)+$/i;
  /** What stands between the rows of a table, or beside its years: "Hypothetical" above 2019, "2019 (backtest)", "2019*". */
  function aboutYears(t, list, inner, yc) {
    var mine = list.filter(function (x) { return t.rows.indexOf(x.row) >= 0; }), put = function (at, text, l) { return { at: at, text: text, years: spans(l.map(function (x) { return x.y; })), rows: l.map(function (x) { return x.row; }) }; }, o = (t.notes || []).map(function (n) { return Object.assign({}, n, { years: spans(n.years) }); }), marks = {}, last = mine.length ? mine[mine.length - 1].i : -1;
    inner.forEach(function (l, k) { if (l.i > last || t.above.indexOf(l.text) >= 0 || t.head && flat(t.head).indexOf(l.text) >= 0) return; var next = inner[k + 1] ? inner[k + 1].i : Infinity, under = mine.filter(function (x) { return x.i > l.i && x.i < next; }); if (under.length) o.push(put('above', l.text, under)); });
    mine.forEach(function (x) { var c = x.row[yc] || '', own = yearOf(c) && besideYear(c), m = yearOf(c) && /^\s*([*\u2020\u2021\u00a7]+|[\u00b9\u00b2\u00b3])/.exec(c.slice(4)), s = m ? m[1] : own && /^(est(imated?)?|e|p|prelim(inary)?|final|(un)?audited)\b/i.test(own) || own && unreal(own) && !o.some(function (n) { return n.text === c.slice(4).trim(); }) ? c.slice(4).trim() : ''; if (s) (marks[s] = marks[s] || []).push(x); });
    Object.keys(marks).forEach(function (m) { var n = put(/[a-z]/i.test(m) ? 'beside' : 'mark', /[a-z]/i.test(m) ? m : '', marks[m]); o.push(n); inner.forEach(function (l) { if (!/^[a-z]/i.test(m) && l.i > last && l.text.indexOf(m) === 0 && l.text.charAt(m.length) !== m) { o.push({ at: 'line', text: l.text }); n.unreal = n.unreal || unreal(l.text); } }); });
    return o;
  }
  /** Tables with a row for each year and a column for each month. `loose`, if given, is filled with the rows of the file that belong to none:
   *  { r: its place in `rows`, months: it holds the returns of months, why }. */
  function yearTables(rows, delim, loose) {
    var out = [], heads = [], used = {}, miss = {}, filledOf = function (row, cols) { return cols.filter(function (c) { return said(row[c]); }); };
    rows.forEach(function (row, h) {
      var twelve = row.filter(function (c) { return /^\d{1,2}$/.test(c); }).map(Number), numbered = twelve.length === 12 && twelve.every(function (x, i) { return x === i + 1; }) && rows.slice(h + 1, h + 4).some(function (r) { return r.some(function (c, i) { return i < 4 && yearOf(c) && !monthOf(row[i] || ''); }); }), sets = [];
      row.forEach(function (c, i) {
        var m = monthOf(c); if (!m || !numbered && /^\d/.test(c)) return;
        var s = sets.filter(function (x) { return x[m - 1] === undefined; })[0]; if (!s) sets.push(s = []); s[m - 1] = i;
      });
      sets = sets.filter(function (s) { for (var m = 0; m < 12; m++) if (s[m] === undefined) return false; return true; }); if (sets.length) heads.push({ h: h, sets: sets, turned: false });
    });
    // The same turned on its side: years across the top, months down.
    if (!heads.length) rows.forEach(function (row, h) {
      var at = []; row.forEach(function (c, i) { if (i && c !== '') at.push(i); });
      if (at.length > 2 && !/^(19|20)\d{2}$/.test(row[at[0]])) at.shift();      // the heading of the months, after a blank column
      for (var mc = 0; mc < at[0]; mc++) if (at.length > 1 && at.every(function (i) { return /^(19|20)\d{2}$/.test(row[i]); }) && rows.slice(h + 1, h + 4).some(function (r) { return monthOf(r[mc] || ''); })) { heads.push({ h: h, cols: at, turned: true, mc: mc }); break; }
    });
    if (!heads.length || heads[0].h > 24) return out;
    var start = 0;
    heads.forEach(function (H, n) {
      var end = heads[n + 1] ? heads[n + 1].h : rows.length, naming = function (c) { return c && !/^\W*((year|yr|month|mon|period|date|fiscal|financial|calendar|return|monthly|time|series|class|type|name|by|and)s?\b\W*)+$/i.test(c) ? c : ''; }, named = H.turned ? naming(rows[H.h][H.mc]) : '', last = H.h, blocks = []; used[H.h] = 1;
      if (H.turned) {
        var months = [], parts = [months]; for (var r = H.h + 1; r < end; r++) { var m = monthOf(rows[r][H.mc] || ''); if (!m) continue; if (months[m - 1]) parts.push(months = []); months[m - 1] = r; if (!months.first) months.first = r; last = r; used[r] = 1; }
        parts.forEach(function (p, k) {
          var t = Object.assign(called(k ? cellsAbove(rows, p.first, H.h + 1, 0) : named ? [[named]] : cellsAbove(rows, H.h, start, 0), []), { part: k, years: {}, rows: [], at: {}, cols: H.cols, lo: 1 });
          H.cols.forEach(function (c) { var cells = [], at = []; for (var m = 0; m < 12; m++) { cells.push(p[m] === undefined ? '' : rows[p[m]][c] || ''); at.push(p[m] === undefined ? null : [rows[p[m]], c]); } t.years[rows[H.h][c]] = cells; t.at[rows[H.h][c]] = at; }); p.forEach(function (r) { t.rows.push(rows[r]); }); blocks.push(t);
        });
      } else H.sets.forEach(function (cols, s) {
        var lo = Math.min.apply(null, cols), hi = Math.max.apply(null, cols), from = s ? Math.max.apply(null, H.sets[s - 1].filter(function (c) { return c < lo; }).concat(-1)) + 1 : 0, yc = from, best = 0, carry = [], many = H.sets.length > 1, list = [], inner = [], over = 0, orphan = false;
        // The column of the years: the one before the months with the most of them. A blank column, or the names of the rows, may stand before it.
        for (var k = from; k < lo; k++) { var has = rows.slice(H.h + 1, end).filter(function (r) { return yearOf(r[k]) && (twoYears(r[k]) || !/^\d{4}[-\/.]\d/.test(r[k])) && cols.some(function (c) { return numeric(r[c]); }); }).length; if (has > best) { best = has; yc = k; } } if (!best) yc = s ? 0 : from; named = naming(rows[H.h][yc]);
        for (var r = H.h + 1; r < end; r++) {
          var row = rows[r], y = yearOf(row[yc]), prev = list[list.length - 1], before = delim ? row.slice(from, yc).map(function (v, i) { return y && v && !numeric(v) && !BLANK.test(v) ? carry[i] = v : y && carry[i] || ''; }).filter(Boolean) : [], parts = rowNames(row, yc, lo, delim, before), label = parts.join(' '), nums = cols.filter(function (c) { return numeric(row[c]); }), cells, at;
          if (!over && !row.some(numeric) && !y) { var line = delim ? row.filter(Boolean) : [row.join(' ')]; if (line.length === 1 && /[a-z]{2}/i.test(line[0]) && !monthOf(line[0])) inner.push({ i: r, text: line[0] }); }
          // Another table begins: figures for whole years, or months in other columns.
          var heading = row.filter(function (c, i) { return monthOf(c) && !/^\d/.test(c); }).length;
          if (heading > 2 && !row.every(function (c, i) { return !monthOf(c) || /^\d/.test(c) || cols[monthOf(c) - 1] === i; })) { over = 2; continue; } if (heading > 2) continue;
          if (!nums.length && otherHeads(rows, r, end, delim, yc)) { over = 1; continue; }
          if (over) { if (!s && row.some(numeric)) miss[r] = over > 1 && (y || nums.length > 1) ? 'under months in other columns' : y && nums.length > 3 && !list.some(function (x) { return x.y === y; }) ? 'a year below other headings' : 1; continue; }
          if (!y) {
            // The year is typed once, for the fund and its benchmark: a row without one belongs to the year above.
            if (!delim) { nums = row.filter(numeric); if (nums.length && !s) miss[r] = nums.length > 5 && !statistic(row.filter(function (c) { return !numeric(c); }).join(' ')) ? 'no year in the row' : 1; continue; }
            if (!nums.length) { if (said(row[yc]) || filledOf(row, cols).length < 6) continue; }
            if (statistic(label) || label && !MARKET.test(label.toLowerCase()) && OTHER.test(label.toLowerCase()) && !isReturn(label.toLowerCase())) { miss[r] = 'figures about the record'; continue; }
            var blank = !said(row[yc]), like = prev && filledOf(prev.row, cols), here = filledOf(row, cols), apartFrom = prev && row.line - rows[r - 1].line > 1 && !list.some(function (x) { return x.label === label; });
            var fits = prev && !apartFrom && !orphan && (blank || !like.length || here.length > 5 || here.join() === like.join());
            if (!prev && blank) orphan = true;      // the year stands below its rows, or nowhere
            if (statistic(row.filter(Boolean)[0])) { miss[r] = 'figures about the record'; continue; }
            if (!fits) { if ((blank || here.length > 5) && !/trailing|annuali[sz]ed|since inception|period returns?|summary|statistics/i.test(flat(cellsAbove(rows, r, H.h + 1, 0)).join(' '))) miss[r] = 'no year in the row'; else miss[r] = 1; continue; }
            y = prev.y; var carried = { same: here.length > 2 && here.join() === like.join(), why: blank || here.length > 5 ? 'no year in the row' : 1 };
          } else carried = null;
          if (!delim && row.length < rows[H.h].length) { cells = row.slice(1); if (rows[H.h].length > 13) cells = cells.slice(0, cells.length - (rows[H.h].length - 13)); at = cells.map(function (_, i) { return [row, i + 1]; }); }      // pasted with spaces: blank months collapsed
          else { cells = cols.map(function (c) { return row[c]; }); at = cols.map(function (c) { return [row, c]; }); }
          last = Math.max(last, r); list.push({ y: y, cells: cells, at: at, i: r, row: row, label: label, parts: parts, carried: carried, own: y && !carried && yearOf(row[yc]) && besideYear(row[yc]) ? row[yc].slice(4).trim() : undefined, texts: delim ? textCells(row, yc, from, lo, s === H.sets.length - 1 ? hi : Infinity, rowNames(row, yc, yc + 1, delim)[0], y && !carried && carry.slice()) : {} });
        }
        // A row without a year belongs to the year above when its name comes back under other years, or it fills exactly the same months.
        list = list.filter(function (x) { if (!x.carried || x.carried.same || list.some(function (z) { return z.label === x.label && z.y !== x.y; })) return true; miss[x.i] = x.carried.why; return false; });
        // Names before the years, typed once: they go down to the next one, unless that would give one name two rows for a year.
        var once = {}; if (yc > from && list.some(function (x) { var k = x.y + '\n' + x.label, was = once[k]; once[k] = 1; return was; })) list.forEach(function (x) { x.parts = rowNames(x.row, yc, lo, delim, x.row.slice(from, yc).filter(function (v) { return v && !numeric(v) && !BLANK.test(v); })); x.label = x.parts.join(' '); x.plain = true; });
        // Figures for whole years below the table: the same years again with one or two numbers each.
        var full = {}, count = function (x) { return x.cells.filter(said).length; }; list = list.filter(function (x) { if (!x.label && full[x.y] > 5 && count(x) < 4 && full[x.y] > count(x) + 3) { miss[x.i] = 1; return false; } full[x.y] = Math.max(full[x.y] || 0, count(x)); return true; });
        list.forEach(function (x) { used[x.i] = 1; });
        if (list.length) apart(list, function (i, first) { return first || many ? cellsAbove(rows, H.h, start, many ? yc : 0, many ? hi + 1 : undefined).concat(!many && named ? [[named]] : []) : cellsAbove(rows, i, H.h + 1, 0); }, delim ? rows[H.h] : [], yc).forEach(function (t) {
          t.part += '/' + s; t.cols = cols; t.lo = lo; t.sets = H.sets; t.yc = yc; t.notes = aboutYears(t, list, inner, yc); blocks.push(t);
        });
      });
      // The same table going on under a repeated heading, on the next page of a statement.
      var plain = function (t) { return t.toLowerCase().replace(/\(?\bcont(inued|'d|d|\.)?\)?/g, '').replace(/[^a-z0-9]+/g, ' ').trim(); }, before = out[out.length - 1];
      if (before && blocks.length === 1 && !!before.turned === H.turned && (!blocks[0].title || plain(blocks[0].title) === plain(before.title)) && !Object.keys(blocks[0].years).some(function (y) { return before.years[y]; })) {
        Object.keys(blocks[0].years).forEach(function (y) { before.years[y] = blocks[0].years[y]; before.at[y] = blocks[0].at[y]; }); before.rows = before.rows.concat(blocks[0].rows); before.notes = (before.notes || []).concat(blocks[0].notes || []);
      } else blocks.forEach(function (t) { t.turned = H.turned; t.h = H.h; t.from = start; out.push(t); });
      start = last + 1;
    });
    // Two with one name: the line above it may tell them apart ("Fund A", then "Monthly returns").
    out.forEach(function (t) { if (t.title && out.some(function (x) { return x !== t && x.title === t.title; })) t.longer = t.head ? called(t.head, t.names) : called(cellsAbove(rows, t.h, t.from, 0, undefined, true), t.names); }); out.forEach(function (t) { if (t.longer && t.longer.title) Object.assign(t, t.longer); });
    if (loose) rows.forEach(function (row, r) { if (!used[r] && row.some(numeric)) loose.push({ r: r, row: row, months: typeof miss[r] === 'string' && miss[r] !== 'figures about the record', why: typeof miss[r] === 'string' ? miss[r] : '', above: r < heads[0].h }); });
    return out;
  }
  /** 2019/20 or 2019-2020: the year it begins in, or ''. */
  function twoYears(c) { var m = /^(\d{4})\s?[-\/\u2013]\s?(\d{2}|\d{4})$/.exec(c || ''); return m && (+m[1] + 1) % 100 === m[2] % 100 ? m[1] : ''; }
  /** The first month of a table whose months begin elsewhere than January, such as July, when they run on from there; or 0. */
  function firstMonth(t) { if (!t.cols || t.turned) return 0; var l = t.cols.map(function (c, m) { return { c: c, m: m }; }).sort(function (a, b) { return a.c - b.c; }); return l[0].m && l.every(function (x, i) { return x.m === (l[0].m + i) % 12; }) ? l[0].m : 0; }
  /** Puts such a table in calendar years. `start`: 'before' when the row 2020 begins in 2019, 'same' when it begins in 2020. The file says which if it writes 2019/20, or if the other way its
   *  last months are still to come. Otherwise t.fiscal is the question: { row, month, before, same }. */
  function calendarYears(t, start) {
    var m0 = firstMonth(t), years = Object.keys(t.years).sort(); if (!m0 || !years.length) return;
    var two = years.every(function (y) { return t.rows.some(function (r) { return twoYears(r[t.yc]) === y; }); });
    var ahead = function (add) { return years.some(function (y) { return t.years[y].some(function (v, m) { return isFinite(cleanNum(v)) && stillOpen(Date.UTC(+y + add + (m < m0 ? 1 : 0), m + 1, 0), 12); }); }); };
    var said = two || ahead(-1) && !ahead(0) ? 'same' : ahead(0) && !ahead(-1) ? 'before' : '', row = years[years.length - 1]; t.fiscal = { row: row, month: m0, sure: !!said, start: said || start || '' };
    var add = t.fiscal.start === 'same' ? 0 : -1, v = {}, at = {}; years.forEach(function (y) { t.years[y].forEach(function (x, m) { var to = String(+y + add + (m < m0 ? 1 : 0)); if (!v[to]) { v[to] = Array(12).fill(''); at[to] = Array(12).fill(null); } v[to][m] = x; at[to][m] = t.at[y][m]; }); });
    Object.keys(v).forEach(function (y) { if (!v[y].some(function (x) { return x !== undefined && x !== ''; })) { delete v[y]; delete at[y]; } }); t.years = v; t.at = at;
  }
  /** What the person, or the issuer of a report, says about the first month of a row. f: { row, month: 6 for July, start }. */
  function fiscalNote(f, who) { return (who || 'You told us') + ' that the row \u201c' + f.row + '\u201d begins with ' + monthText((f.row - (f.start === 'same' ? 0 : 1)) * 12 + f.month) + '.'; }
  /** FY2020 or FY20 before months that begin with July, say, is the year 2020: which months it holds is asked. */
  function fiscalNames(rows, copy) {
    var FY = /^(?:FY|F\.Y\.|fiscal(?: year)?) ?['\u2019]?((?:20|19)?\d{2})$/i, h = rows.slice(0, 25).findIndex(function (r) { var l = r.map(monthOf).filter(Boolean); return l.length > 11 && l[0] !== 1 && r.some(function (c) { return /[a-z]/i.test(c) && monthOf(c); }); }); if (h < 0) return rows;
    var first = rows[h].findIndex(monthOf); return rows.map(function (r, i) { if (i <= h || !r.slice(0, first).some(function (c) { return FY.test(c); })) return r; r = copy(r); for (var k = 0; k < first; k++) { var m = FY.exec(r[k] || ''); if (m) r[k] = m[1].length > 2 ? m[1] : (+m[1] > 69 ? '19' : '20') + m[1]; } return r; });
  }
  /** The months of a table, or its years, as real dates: 2019-01-01 to 2019-12-01 above the columns, 2019-12-31 before the row. Written as Jan and 2019, as the sheet shows them. */
  function plainHeads(rows) {
    var ISO = /^((?:19|20)\d{2})-(\d{2})-(\d{2})/, copy = function (r) { var c = r.slice(); c.line = r.line; c.marks = r.marks; return c; };
    rows = fiscalNames(rows, copy); var h = rows.slice(0, 25).findIndex(function (r) { var d = r.filter(function (c) { return ISO.test(c); }); return d.length === 12 && d.every(function (c, i) { var m = ISO.exec(c); return +m[2] === i + 1 && m[1] === d[0].slice(0, 4); }); });
    var head = h >= 0 ? h : rows.slice(0, 25).findIndex(function (r) { var n = 0; r.forEach(function (c) { if (/[a-z]/i.test(c) && monthOf(c)) n++; }); return n > 11; }); if (head < 0) return rows;
    var first = rows[head].findIndex(function (c) { return h >= 0 ? ISO.test(c) : monthOf(c); }), yc = -1; for (var c = 0; c < first && yc < 0; c++) { var v = rows.slice(head + 1).map(function (r) { return r[c] || ''; }).filter(function (x) { return ISO.test(x) || /^(19|20)\d{2}$/.test(x); }); if (v.length > 1 && v.every(function (x) { return x.slice(4) === v[0].slice(4); })) yc = c; } if (yc < 0) return rows;
    return rows.map(function (r, i) { if (i < head) return r; var c = copy(r); if (i === head) { if (h >= 0) r.forEach(function (x, k) { if (ISO.test(x)) c[k] = 'Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec'.split(' ')[ISO.exec(x)[2] - 1]; }); } else if (ISO.test(r[yc] || '')) c[yc] = r[yc].slice(0, 4); return c; });
  }
  function readTable(t) {
    var byYear = t.years, years = Object.keys(byYear).sort(), all = [].concat.apply([], years.map(function (y) { return byYear[y]; })), euro = isEuro(all), unit = oneUnit(all, euro), out = [], eg = '', unread = [], marks = [];
    var cellOf = function (y, m) { return t.at[y] && t.at[y][m]; }, open = function (y, m) { return byYear[y].length === 12 && stillOpen(Date.UTC(+y, m + 1, 0), 12); };
    years.forEach(function (y) { byYear[y].forEach(function (v, m) {
      var x = cleanNum(v, euro), at = cellOf(y, m); if (isFinite(x)) { if (!out.length) eg = v; out.push(unit.by > 1 && !hasPct(v) ? Number((x / unit.by).toPrecision(15)) : x); marks.push(!!(at && at[0].marks && at[0].marks[at[1]])); return; }
      if (said(v) && (/\d/.test(v) || !open(y, m))) unread.push({ y: +y, m: m, line: at && at[0].line, col: at && at[1], cell: !!at && byYear[y].length === 12, text: v, why: 'not a number we can read', stop: true });
    }); });
    if (out.length < 2) return null;
    // A fund that is younger than its index has empty rows first.
    var full = function (y) { return byYear[y].some(said); }; while (years.length > 1 && !full(years[0])) years = years.slice(1); while (years.length > 1 && !full(years[years.length - 1])) years = years.slice(0, -1);
    // Blank months before the first return or after the last are normal. In between, they are missing. A cell we can't read isn't missing: it is named.
    var missing = 0, first = +years[0], last = +years[years.length - 1];
    for (var yr = first; yr <= last; yr++) {
      var has = (byYear[yr] || []).slice(0, 12).map(function (v) { return isFinite(cleanNum(v, euro)); });
      var lo = 0, hi = 12, n = has.filter(Boolean).length;
      if (has.length === 12) { if (yr === first) lo = has.indexOf(true); if (yr === last) hi = has.lastIndexOf(true) + 1; }
      else if (byYear[yr] && (yr === first || yr === last)) continue;    // blanks collapsed: can't tell which months
      missing += Math.max(0, hi - lo - n - unread.filter(function (u) { return u.y === yr && u.m >= lo && u.m < hi; }).length);
    }
    var edge = function (y, end) { var l = byYear[y]; if (l.length < 12) return y; var on = l.map(function (v) { return isFinite(cleanNum(v, euro)); }), m = end ? on.lastIndexOf(true) + 1 : on.indexOf(true); return m < 0 || end && !m ? y : new Date(Date.UTC(+y, m, end ? 0 : 1)).toISOString().slice(0, 10); };
    var ends = years.every(function (y) { return byYear[y].length === 12; }) ? [].concat.apply([], years.map(function (y) { return byYear[y].map(function (v, m) { return isFinite(cleanNum(v, euro)) ? Date.UTC(+y, m + 1, 0) : null; }).filter(function (d) { return d !== null; }); })) : undefined;
    var info = { ppy: 12, values: out }, kept = ends && leaveOpen(info, ends); if (ends && kept.length < ends.length) { var to = new Date(kept[kept.length - 1]).toISOString().slice(0, 10); ends = kept; out = info.values; }
    return { values: out, days: ends, left: info.left, layout: 'fund-table', column: null, order: 'asc', rank: 2, from: edge(years[0]), to: to || edge(years[years.length - 1], true), ppy: 12, tradeLog: false, skipped: 0, spacing: null, missing: missing, next: ends && ends.length > 1 ? new Date(ends[1]).toISOString().slice(0, 8) + '01' : undefined, gapAfter: null, repeats: 0, future: ends ? ends.filter(function (d) { return stillOpen(d, 12); }).length : 0, signed: unit.signed,
      eg: eg, years: years, unused: unread, marked: ends ? ends.filter(function (d, i) { return marks[i]; }) : [], lines: t.rows.filter(function (r) { return r.slice(1).some(function (v) { return isFinite(cleanNum(v, euro)); }); }).map(function (r) { return r.line; }) };
  }
  /** Dated rows beside the table that say the same: the value after each month, growing by the table's returns. */
  function growthOf(read, dated) {
    var by = {}, month = function (d) { return new Date(d).toISOString().slice(0, 7); }, v = {}, places = 0, all = 0, fit = 0, scale = !read.signed && looksPercent(read.values, 12) ? 100 : 1; if (!read.days) return false; read.days.forEach(function (d, i) { by[month(d)] = read.values[i] / scale; });
    dated.forEach(function (x) { var n = x.l.row.slice(1).filter(numeric); if (n.length === 1 && !hasPct(n[0])) { v[month(x.d)] = cleanNum(n[0]); places = Math.max(places, (/\.(\d+)$/.exec(n[0]) || ['', ''])[1].length); } }); var k = Object.keys(v).sort(); if (k.length < dated.length || k.some(function (m) { return !(v[m] > 0); })) return false;
    k.forEach(function (m, i) { if (!(m in by)) all += 9; else if (i) { all++; var near = 2e-4 + Math.pow(10, -places) / Math.min(v[m], v[k[i - 1]]); if (near < 0.006 && Math.abs(v[m] / v[k[i - 1]] - 1 - by[m]) < near) fit++; } }); return all > 9 && fit === all;
  }
  /** What else the file holds beside this table: rows of returns that have no place in it, a second set of months, figures for whole years. */
  function besideTable(rows, delim, t, read, loose) {
    var o = [], end = read.days ? read.days[read.days.length - 1] : NaN, dated = [], day = function (row) { var c = row.filter(Boolean)[0] || '', d = looksLikeDate(c) ? parseDay(c, false) : NaN; return isFinite(d) ? d : looksLikeDate(c) ? parseDay(c, true) : NaN; };
    loose.forEach(function (l) { var d = day(l.row); if (isFinite(d)) dated.push({ d: d, l: l }); });
    // A record of its own beside the table, or one more month below it. The dates of a table of losses come in no order.
    var gaps = dated.slice(1).map(function (x, i) { return x.d - dated[i].d; }), run = dated.length > 11 && (gaps.every(function (g) { return g > 0; }) || gaps.every(function (g) { return g < 0; })) && spacingOf(dated.map(function (x) { return x.d; })).ppy; if (run) o.push(growthOf(read, dated) ? { line: dated[0].l.row.line, to: dated[dated.length - 1].l.row.line, text: rowText(dated[0].l.row), why: 'the same record as a value for each month' } : { line: dated[0].l.row.line, to: dated[dated.length - 1].l.row.line, text: rowText(dated[0].l.row), why: 'rows with dates, beside the table', stop: true });
    loose.forEach(function (l) {
      var d = day(l.row), later = isFinite(d) && new Date(d).toISOString().slice(0, 7) > new Date(end).toISOString().slice(0, 7) && l.row.filter(Boolean).length > 1; if (run && isFinite(d)) return;
      if (!l.months && !later && TOTALS.test(l.row.filter(Boolean)[0]) && !numeric(l.row.filter(Boolean)[0]) && !/^\W*((net|gross|fund|returns?)\W*)+$/i.test(l.row.filter(Boolean)[0])) return;      // yearly totals
      if (l.months || later) o.push({ line: l.row.line, text: rowText(l.row), why: l.why || 'a month outside the table', stop: true }); else if (!l.above) o.push({ line: l.row.line, text: rowText(l.row), why: l.why || 'outside the table' });
    });
    if (delim && !t.turned) rows[t.h].concat(new Array(40)).forEach(function (_, c) {
      var head = rows[t.h][c] || '', inSet = t.sets.some(function (s) { return s.indexOf(c) >= 0; }), vals = t.rows.filter(function (r) { return numeric(r[c]); }); if (inSet || c === t.yc || !vals.length || t.sets.some(function (s) { return c === Math.min.apply(null, s) - 1; }) && vals.every(function (r) { return yearOf(r[c]); })) return;
      if (monthOf(head) && !/^\d/.test(head)) { o.push({ col: c, text: head, why: 'months of a second table without all twelve', stop: true }); return; }
      var whole = vals.filter(function (r) { var p = 1, n = 0; t.cols.forEach(function (k) { var x = cleanNum(r[k]); if (isFinite(x)) { n++; p *= 1 + x; } }); return n && Math.abs(p - 1 - cleanNum(r[c])) < 0.006; }).length;
      // "0.04" in January and 1.38 for the year: only percents add up to that.
      if (!read.signed && head && TOTALS.test(head)) { var plain = 0, fit = vals.filter(function (r) { var p = 1, w = 1; t.cols.forEach(function (k) { var x = cleanNum(r[k]); if (isFinite(x)) { p *= 1 + x / 100; w *= 1 + x; } }); var y = cleanNum(r[c]); if (Math.abs(w - 1 - y) <= 0.02) plain++; return Math.abs((p - 1) * 100 - y) < 0.06; }).length; if (fit > 1 && fit > 0.8 * vals.length && plain < 0.5 * vals.length) read.inPercent = true; }
      if (head && TOTALS.test(head) || whole > vals.length / 2 || AUDITED.test(head) || yesNo(head, t.rows.map(function (r) { return r[c]; }))) return; o.push({ col: c, text: head, why: 'figures beside the months' });
    });
    (t.mute || []).forEach(function (c) { o.push({ col: c, text: rows[t.h][c], why: 'text beside the months' }); });
    return o;
  }
  /** What the file writes about the returns of this table: in its title and the names of its rows, beside and above its years, and in loose lines. The title of another table says nothing about it. */
  function STATUS(s) { return unreal(s) || LIVE.test(s || '') || AUDITED.test(s || ''); }
  function tableNotes(rows, delim, read, tables, all) {
    var t = read.t, at = [], of = [], sign = [], end = read.days ? read.days[read.days.length - 1] : Infinity; Object.keys(t.years).sort().forEach(function (y) { t.years[y].forEach(function (v, m) { var d = Date.UTC(+y, m + 1, 0); if (isFinite(cleanNum(v)) && d <= end) { at.push(read.days ? new Date(d).toISOString().slice(0, 7) : ''); var c = t.at[y][m]; of.push(c && c[0]); sign.push(c && c[0].marks && c[0].marks[c[1]]); } }); });
    var some = function (l) { return counted(at.map(function (_, i) { return i; }).filter(function (i) { return !l || l.indexOf(of[i]) >= 0; }), at, 'returns'); }, live = (t.notes || []).some(function (n) { return LIVE.test(n.text || '') && !unreal(n.text); }), out = [], said = [], tell = function (where, text) { var fee = modelFee(text) && !unreal(text) || netOnly(text, flat(tables.filter(function (x) { return x !== t; }).map(function (x) { return x.above; }))); if (said.indexOf(text) >= 0 || !fee && !unreal(text)) return; said.push(text); out.push(Object.assign(titled(text) ? Object.assign({ at: where, text: text }, some()) : { at: 'loose', text: text }, fee ? { fee: true } : titled(text) ? { unreal: true } : {})); };
    var notes = (t.notes || []).map(function (n) { var x = { at: n.at, text: n.text, years: n.years }, bad = n.unreal || n.at !== 'line' && unreal(n.text, live); if (n.texts) quote(x, n.texts); if (n.texts) Object.assign(x, { head: n.head, texts: n.texts }); else said.push(n.text); if (bad) x.unreal = true; else if (modelFee(n.text)) x.fee = true; if (n.rows && (bad || n.texts || STATUS(n.text))) Object.assign(x, some(n.rows)); return x; });
    flat([t.above].concat(t.head || [])).forEach(function (c) { tell('above', c); }); // A word such as "Audited" or "Backtest" beside the first year only, where a name would stand, is quoted with its place.
    read.table.names = t.names.map(function (l) { return l.filter(function (c) {
      var on = t.rows.filter(function (r) { return r.some(function (x) { return x.indexOf(c) >= 0; }); }), ys; if (!STATUS(c) || !on.length || on.length === t.rows.length) { tell('beside', c); return true; }
      ys = spans(Object.keys(t.years).filter(function (y) { return t.at[y].some(function (x) { return x && on.indexOf(x[0]) >= 0; }); })); if (said.indexOf(c) < 0) { said.push(c); notes.push(Object.assign({ at: 'beside', text: c, years: ys }, on.length === 1 && on[0] === t.rows[0] ? { first: true } : {}, unreal(c, live) ? { unreal: true } : {}, some(on))); } return false;
    }); }).filter(function (l) { return l.length; });
    var says = function (x) { return unreal(x) || modelFee(x); }, place = function (x) { return x.h + '/' + x.part; }, h0 = Math.min.apply(null, tables.map(function (x) { return x.h; })), one = tables.every(function (x) { return x.h === t.h; }), filled = rows.map(function (r, i) { return r.some(Boolean) ? i : -1; }).filter(function (i) { return i >= 0; }), near = filled.filter(function (i) { return i < h0; }).pop();
    filled.forEach(function (i) {
      var r = rows[i], c = (delim ? r : [r.join(' ')]).filter(says), whole = delim ? lineText(r, all) : r.join(' '); if (!c.length || r.filter(numeric).length && r.filter(Boolean)[0].split(' ').length < 4 || c.some(function (x) { return said.indexOf(x) >= 0; }) || !says(whole)) return;
      if (i === t.h) return (delim ? [r[t.yc] || ''] : c.filter(titled)).forEach(function (x) { tell('above', x); });      // the heading of a column beside the months is no title
      if (i < h0 && c.every(titled)) { if (one) return c.forEach(function (x) { tell('above', x); }); if (i === near) return; }
      else if (i >= h0 && c.every(titled)) { var next = filled.filter(function (k) { return k > i; }), b = next.filter(function (k) { return rows[k].some(numeric); })[0]; if (b !== undefined) return; }
      if (said.indexOf(whole) >= 0) return; said.push(whole); var m = SIGN.exec(whole), k = m ? at.map(function (_, i) { return i; }).filter(function (i) { return sign[i] === m[1]; }) : [];
      if (k.length) out.push(Object.assign({ at: 'mark', text: '', unreal: unreal(whole) }, counted(k, at, 'returns')), { at: 'line', text: whole, fee: !unreal(whole) || undefined }); else out.push({ at: 'loose', text: whole, fee: !unreal(whole) || undefined });
    });
    return notes.concat(out);
  }
  /** `pick`: the table the person chose. With several, `ask`: gross and net look alike to us. */
  function fundTable(rows, delim, pick, start, all) {
    if (delim) rows = plainHeads(rows); var loose = [], short = [], tables = yearTables(rows, delim, loose), odd = tables.some(firstMonth) && tables.some(function (t) { return Object.keys(t.years).some(function (y) { return t.years[y].length < 12; }); }); if (odd) return { values: [], unused: [], marked: [], hint: 'The months of your table don\u2019t begin with January, and some rows have fewer than twelve cells, so we can\u2019t tell which months they are. Add the file itself, or copy the table from a spreadsheet' + AGAIN };
    tables.forEach(function (t) { calendarYears(t, start); }); var list = tables.map(function (t) { var r = readTable(t); if (r) { r.table = { title: t.title, own: !!t.head, head: t.head || [], above: t.above, names: t.names, turned: !!t.turned, notes: t.notes || [], fiscal: t.fiscal }; r.t = t; } else t.rows.forEach(function (row) { if (row.some(numeric)) short.push({ line: row.line, text: rowText(row), why: 'only one return under this name', stop: true }); }); return r; }).filter(Boolean); if (!list.length) return null;
    var names = {}, choices = list.map(function (r, i) { var n = r.table.title || 'Table ' + (i + 1); if (names[n]) n += ' (' + (i + 1) + ')'; names[n] = 1; return { col: i, name: n, eg: r.eg, span: r.years[0] + ' to ' + r.years[r.years.length - 1] }; });
    var one = list[pick] || list[0], t = one.t, place = function (r) { return r.t.h + '/' + r.t.part; }, same = list.filter(function (r) { return place(r) === place(one); });
    // How many tables the file really has: a gross and a net row for each year are one table, and a few numbers of one year are none.
    one.table.of = list.filter(function (r) { return r.years.length > 1 || r.values.length > 11; }).map(place).filter(function (p, i, l) { return l.indexOf(p) === i; }).length; one.table.others = same.filter(function (r) { return r !== one; }).map(function (r) { return r.table.names[0] || []; });     one.unused = one.unused.concat(besideTable(rows, delim, t, one, loose), short.filter(function (u) { return u.line && !one.unused.some(function (x) { return x.line === u.line; }); }));
    one.notes = one.table.notes = tableNotes(rows, delim, one, tables, all || []); list.forEach(function (r) { delete r.t; });
    return Object.assign(one, { choices: choices, col: list[pick] ? pick : 0, ask: list.length > 1, clear: false, fiscal: one.table.fiscal && !one.table.fiscal.start ? one.table.fiscal : null });
  }
  /** The marked returns as dates of the report, 2026-10-31, or undefined for none. */
  function markedDates(read, dates) { var l = (read.marked || []).map(function (d) { return new Date(d).toISOString().slice(0, 10); }).filter(function (d) { return dates && dates.indexOf(d) >= 0; }); return l.length ? l : undefined; }
  /** "October 2026", or how many and the first few: the returns the file marks. `days`: their dates. */
  function markedNote(days, ppy, who) {
    if (!days || !days.length) return ''; var n = days.length, max = 6;
    var l = days.slice(0, max).map(function (d) { return new Date(d).toLocaleDateString('en-US', ppy === 12 ? { timeZone: 'UTC', month: 'long', year: 'numeric' } : { timeZone: 'UTC', month: 'long', day: 'numeric', year: 'numeric' }); });
    return (who || 'Your') + ' file marks ' + n.toLocaleString('en-US') + (n === 1 ? ' return as an estimate or with a note: ' : ' returns as estimates or with a note: ') + l.join('; ') + (n > max ? '; and ' + (n - max).toLocaleString('en-US') + ' more' : '') + '.';
  }

  // These words only sort the columns and pick the one we suggest. They never leave a column out: no list of words is ever complete.
  // Benchmarks, rates, and returns measured against one: never suggested.
  var MARKET = /bench|s ?& ?p|\bspx?\b|\bspy\b|nasdaq|\bqqq\b|msci|russell|\bindex\b|risk ?free|\brf\b|bloomberg|barclays|aggregate|\bagg\b|\bblend|\bacwi\b|\beafe\b|ftse|\bdow\b|\bdjia\b|\bvix\b|stoxx|nikkei|topix|\bdax\b|hang seng|wilshire|\bcrsp\b|t ?bills?\b|libor|\bsofr\b|\b(iwm|vti|voo|ivv|bnd|eem|efa|tlt)\b|\d\d ?\/ ?\d\d\b|\bexcess\b|\b(active|relative) (return|performance)|\bvs\b|\bversus\b|buy ?(and|&|n) ?hold/;
  // What else stands beside a strategy: accounts and assets, risk figures, the rest of a price or trade list. A heading that says it is a return is one.
  var OTHER = /\balpha\b|\bbeta\b|cumul|\bcum\b|\bytd\b|\bitd\b|draw ?down|\bdd\b|volume|factor|\btrades?\b|\bcount\b|quantity|\bqty\b|\bfees?\b|commission|\bswap\b|treasur|\baccounts\b|\bassets\b|\baum\b|\bflows?\b|deposits?\b|withdraw|contribut|dispersion|std\b|deviation|volatil|sharpe|\bweight|exposure|turnover|leverage|\bshares?\b|\bunits?\b|\blots?\b|\btax|dividend|^(open|high|low)( price)?$|\border\b|ticket|\bs ?\/ ?l\b|\bt ?\/ ?p\b|\bstop\b|\btarget\b|\bmae\b|\bmfe\b|run ?up|duration|\bbars\b|\bwin ?rate|\brolling\b/;
  function isReturn(name) { return /returns?\b|\brets?\b|\btwrr?\b|time[ -]weighted|performance(?! fee)|\bnav\b|\b(net|gross)( of( all| advisory| management)* fees?)?( ?\(?%\)?)?$/.test(name); }
  function beside(name) { return MARKET.test(name) || BENCHMARK.test(name.trim()) || OTHER.test(name.replace(/\b(net|gross|after|before)( of)?( all| advisory| management)* fees?\b/g, '$1')) && !isReturn(name); }
  // "Net", "Composite Net", "Net of fees", "Dividend Growth Net": what clients earned. Not net assets, net flows or net profit in money.
  var NO_RETURN = /asset|liq|flow|exposure|position|income|worth|value|p ?& ?l|pnl|profit|contribut|sales|dividend|addition|withdraw|deposit|transfer/;
  function isNet(name) { return (/\bnet( of( all| advisory| management)* fees?)?( ?\(?%\)?)?$/.test(name) || /\bnet\b|after( all| advisory| management)* fees?/.test(name) && !NO_RETURN.test(name)) && !basisOf(name) && !beside(name); }
  // Does a heading say the column is a running total? 'cum' since the start, 'cumpnl' the same in money, 'ytd', 'qtd'
  // or 'mtd' for the year, quarter or month so far. Only a month-end 'mtd' figure is a period's own return.
  function basisOf(name) {
    name = String(name || '').toLowerCase().replace(/[_-]/g, ' ');
    if (/cumul|\bcum\b|inception|\bitd\b|\brunning\b/.test(name)) return /pnl|p ?& ?l|p\/l|profit/.test(name) && !/%|percent|pct|return/.test(name) ? 'cumpnl' : 'cum';
    return /\bytd\b|year to date/.test(name) ? 'ytd' : /\bqtd\b|quarter to date/.test(name) ? 'qtd' : /\bmtd\b|month to date/.test(name) ? 'mtd' : null;
  }
  // Lower is better. Periodic returns beat profit amounts, which beat balances and prices.
  function columnRank(name) {
    if (!name) return 9;
    var basis = basisOf(name);
    if (basis === 'mtd') return 3.7;
    if (/\b(advisory|management|performance|incentive|manager|custody|total) fees?$/.test(name) && !/\b(of|after|before|less)\b/.test(name)) return 20; if (/^gross (loss|profit)(es|s)?$|% ?(profitable|winning|winners|wins)/.test(name)) return 20;      // what was charged, and half of a profit
    if (isNet(name)) return /%|percent|pct/.test(name) ? 1.3 : 1.5;
    if (/total return/.test(name) && !basis && !beside(name)) return 3.5;      // often the total since the start, so a daily or monthly column wins
    if (basis && !beside(name)) return 22;
    if (/\b(price|income|principal|capital) returns?\b/.test(name) && !beside(name)) return 3.6;      // a part of the whole
    var ret = /return|\brets?\b|performance|\btwrr?\b|time[ -]weighted/.test(name), pct = /%|percent|pct|\bchange\b|\bchg\b|\bgain/.test(name);
    var rank = ret ? 2 : pct ? 3 : /pnl|p ?& ?l|p\/l|profit/.test(name) ? 4 :
      /adj.*close/.test(name) ? 5 : /equity|balance|\bnav\b|net asset value|net liq|account value|total value/.test(name) ? 6 : /\bclose\b|\bprice\b/.test(name) ? 7 : 9;
    if (rank === 9 && /\bgross\b|before( all| advisory| management)* fees?/.test(name) && !NO_RETURN.test(name)) rank = 2.7;
    if (rank === 9) return beside(name) ? 20 : /\bstrateg|\bfund\b|portfolio|composite|\bmodel\b/.test(name) ? 8.5 : 9;
    if (/\bnet|after fee/.test(name)) rank -= 0.5;
    if (ret && pct) rank -= 0.2;
    return beside(name) && !/account|adj.*close/.test(name) ? rank + 20 : rank;
  }
  // Does every word of this heading say that it isn't a strategy's own return? One other word ("Lakeside Core Equity") may be a strategy's name.
  // `best`: the heading we would suggest. `trades`: a list of trades, where costs, prices and running totals stand beside each result.
  function wordSet(s) { var o = {}; s.split(' ').forEach(function (w) { o[w] = 1; }); return o; }
  var OF_RETURN = wordSet('my the daily weekly monthly quarterly strategy portfolio fund composite model account time weighted net of after all advisory management fee fees return returns ret rets performance twr twrr pct percent %');
  var OWNER = wordSet('account portfolio fund strategy composite model starting beginning ending end closing opening total market of net adj adjusted $ usd daily weekly monthly'), BALANCE = wordSet('value balance equity nav'), AMOUNT = wordSet('value balance equity nav assets aum cash volume vol qty quantity open high low close price drawdown dd accounts deposits withdrawals flows contributions number');
  var TO_DATE = wordSet('cumulative cum ytd qtd mtd itd inception since to date year month quarter'), RESULT = wordSet('p l pnl profit loss exposure turnover sharpe positions holdings');
  var OF_TRADE = wordSet('entry exit time commission commissions fee fees clearing exchange ip nfa swap tax taxes mae mfe etd bars duration run up runup % trade trades no order id ticket deal position size lots contracts shares stop take target s t p l tp sl cum cumulative net profit pnl');
  function noStrategy(name, best, trades) {
    var words = name.match(/[a-z$%]+/g) || [], all = function () { var l = arguments; return words.every(function (w) { for (var i = 0; i < l.length; i++) if (l[i][w] === 1) return true; return false; }); }, some = function (l) { return words.some(function (w) { return l[w] === 1; }); };
    if (!words.length) return false; if (BENCHMARK.test(name.trim()) || /^(excess|active|relative)( net| gross)? returns?$/.test(name)) return true;
    if (basisOf(name) && all(OF_RETURN, TO_DATE)) return true; if (/\bgross\b|\bbefore\b/.test(name) && isNet(best) && (all(OF_RETURN, { gross: 1, before: 1 }) || name.replace('gross', 'net') === best)) return true;
    if (trades) return all(OWNER, AMOUNT, OF_TRADE) && (columnRank(name) >= 5 || !!basisOf(name));
    // "Policy Return" beside "NAV": the balance may be all the file has of the strategy
    if (some(BALANCE) && !(best.match(/[a-z$%]+/g) || []).every(function (w) { return OF_RETURN[w] === 1 || w === 'total'; })) return false;
    return all(OWNER, AMOUNT, RESULT) && (some(AMOUNT) || some(RESULT)) && !(words.indexOf('value') >= 0 && words.indexOf('equity') >= 0);
  }
  // Which of these columns ({ i, name }) is the strategy? { col: our best guess, clear: good enough to suggest, order: the columns, likeliest
  // first }. A column is suggested only when it is plainly a return and every other one plainly isn't a strategy. With more than one column the person always chooses: a guess could audit, and sign, the wrong one.
  function strategyColumn(list, trades) {
    var close = list.some(function (x) { return /adj.*close/.test(x.name); });
    var all = list.map(function (x, k) { return { i: x.i, name: x.name, k: k, r: columnRank(x.name) + (close && /^close$/.test(x.name) ? 20 : 0) }; }).sort(function (a, b) { return a.r - b.r || a.k - b.k; });
    if (!all.length) return { col: -1, rank: Infinity, clear: false, order: [] };
    var one = all[0], best = one.r >= 9 ? all.filter(function (x) { return x.r === one.r; }).pop() : one;      // named columns: the first; unnamed: the last
    return { col: best.i, rank: best.r, clear: all.slice(1).every(function (x) { return x.r > one.r && noStrategy(x.name, one.name, trades); }) && (one.r < 8 && isReturn(one.name) && !beside(one.name) && basisOf(one.name) !== 'cum' || one.r < 4 && isNet(one.name) || !!trades && one.r < 5), order: all.map(function (x) { return x.i; }) };
  }

  // Rows of a trade list or account statement that aren't results: the opening half of a trade (TradingView
  // repeats the profit on it), and deposits or withdrawals (MetaTrader books them in the Profit column).
  function tradeRows(data, ncol, header) {
    if (header && !header.some(function (h) { return TRADE_WORDS.test(h); })) return null; var when = null;
    for (var c = 0; c < ncol; c++) {
      var v = data.map(function (r) { return String(r[c] == null ? '' : r[c]).trim(); });
      var open = v.filter(function (x) { return OPENING.test(x); }).length, close = v.filter(function (x) { return CLOSING.test(x); }).length;
      if (open && close && open + close > 0.8 * v.length) { when = when || findDates(data, header, ncol); if (when.raw && onePerPeriod(readDays(when.raw).days)) return null; }      // a signal beside each month's return
      if (open && close && open + close > 0.8 * v.length) return { rows: data.filter(function (r, i) { return !OPENING.test(v[i]) && !CASH_MOVE.test(v[i]); }), pairs: true };
    }
    return null;
  }
  /** One row for each day, week, month or quarter, hardly any left out: a record of returns, not a list of trades. */
  function onePerPeriod(days) {
    var d = days.filter(isFinite).sort(function (a, b) { return a - b; }), ppy = spacingOf(d).ppy; if (!ppy || d.length < 0.9 * days.length || d.some(function (x, i) { return i && Math.floor(x / DAY) === Math.floor(d[i - 1] / DAY); })) return false;
    return (d[d.length - 1] - d[0]) / DAY / 365.25 * (ppy === 252 ? 261 : ppy) < 1.3 * d.length;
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

  var OPENING = /^(entry|open|in)( (long|short|buy|sell|trade|position))?$/i, CLOSING = /^(exit|close|out|in\/out)( (long|short|buy|sell|trade|position))?$/i, TRADE_WORDS = /#|\b(trades?|deals?|ticket|order|symbol|ticker|instrument|market|asset|contracts?|price|qty|quantity|lots?|size|shares|volume|commission|swap|type|p ?& ?l|pnl|profit)\b/, CASH_MOVE = /^(balance|credit|deposit|withdrawal)\b/i;
  var BLANK = /^(|-+|[*\u2022\u00b7\u2219\u25cf]|\u2013|\u2014|\.|n\.?\/?a\.?|#n\/a|nan|null|none)$/i;
  var SUMMARY_ROW = /^(grand )?(total|sum|average|avg|mean|median|std|st\.? ?dev|ytd|cumulative|annuali[sz]ed|sharpe|min|max)\b/i;

  var LATEST = /\b(mtd|to date|current|this|latest|recent|newest|stub|partial|est|estimated?|flash|prelim|preliminary|provisional|(un)?audited|jan|feb|mar|apr|may|jun|jul|aug|sept?|oct|nov|dec|january|february|march|april|june|july|august|september|october|november|december)\b|\d{4}|\d[-\/.]\d|^\W*((final|last|new) )?(month|week|day|quarter|period)\W*$/i;

  /** A month or a day with its year, inside other words. */
  var DATED = /\b(\d{1,4}[-\/.]\d{1,2}[-\/.]\d{2,4}|(\d{1,2}[- ])?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?[- ](\d{1,2},? )?\d{4}|\d{1,2}[-\/]\d{4}|\d{4}-\d{2})\b/gi;

  function isDay(v) { return !!v && (isFinite(parseDay(v, false)) || isFinite(parseDay(v, true))); }

  /** The quarter, half or year that a total is of: "2019 Total", "FY2019", "Q1 2019". { from, to: months counted from year 0 }, or null. */
  function periodOf(s) {
    var t = String(s || '').toLowerCase().replace(/\b(sub-?total|total|ytd|year|annual|yearly|full|calendar|fiscal|quarter|quarterly|half|returns?|to date|average|avg|cumulative|sum|for|of|the)\b/g, ' ').replace(/[^a-z0-9]+/g, ' ').trim(), m;
    if ((m = /^(?:fy|cy)? ?((?:19|20)\d{2})$/.exec(t))) return { from: m[1] * 12, to: m[1] * 12 + 11 };
    if ((m = /^q([1-4]) ?((?:19|20)\d{2})$/.exec(t))) return { from: m[2] * 12 + m[1] * 3 - 3, to: m[2] * 12 + m[1] * 3 - 1 }; if ((m = /^((?:19|20)\d{2}) ?q([1-4])$/.exec(t)) || (m = /^([1-4]) ?q ?((?:19|20)\d{2})$/.exec(t)) && (m = [0, m[2], m[1]])) return { from: m[1] * 12 + m[2] * 3 - 3, to: m[1] * 12 + m[2] * 3 - 1 };
    if ((m = /^h([12]) ?((?:19|20)\d{2})$/.exec(t))) return { from: m[2] * 12 + m[1] * 6 - 6, to: m[2] * 12 + m[1] * 6 - 1 }; return null;
  }
  /** The rows with a number that are no part of the record: for each row { why, stop }, or nothing. */
  function figures(data, found) {
    var raw = found.raw, whole = raw.map(function (v, i) { var c = data[i], own = found.cols.map(function (k) { return c[k]; }).filter(Boolean).join(' '), at = c.filter(Boolean)[0]; return isDay(v) && !/q/i.test(v) ? null : periodOf(own) || !isDay(v) && periodOf(at); }), days = readDays(raw.map(function (v, i) { return isDay(v) && !whole[i] ? v : ''; })).days, there = {}, fine = 0, last = -1;
    days.forEach(function (d, i) { if (!isFinite(d)) return; var x = new Date(d); there[x.getUTCFullYear() * 12 + x.getUTCMonth()] = 1; fine++; last = i; });
    if (fine < 4 || fine < whole.filter(Boolean).length) return [];
    var monthly = Object.keys(there).length > 0.9 * fine;
    return data.map(function (r, i) {
      if (isFinite(days[i]) || !r.some(numeric)) return null; var p = whole[i], w = r.filter(Boolean)[0] || '';
      if (p) { for (var m = p.from; m <= p.to; m++) if (there[m]) return { why: 'a total of months that are in the file' }; return { why: 'a total of months that aren\u2019t in the file', stop: true }; }
      if (w.split(' ').length > 3 && r.some(function (c, k) { return k && /^\d{3}\b/.test(c) && /\d$/.test(r[k - 1]); })) return { why: 'a line of text', line: true };      // cut at the comma of $10,000
      // "Best Month (Mar 2020)", "Growth of $10000": what is left without the date and the amount says what the figure is.
      var said = w.match(DATED) || [], bare; w = w.replace(/\$\s?[\d,.]+ ?[km]?\b/gi, '$'); bare = w.replace(DATED, ' ');
      if (SUMMARY_ROW.test(w) || statistic(bare) || /^\W*((life|year) to date|((current|latest) )?nav)\b/i.test(w)) return { why: 'figures about the record' };
      // Below the record: a row that may be the last return ("November", "Estimate", "Most recent") stops a report. Any other is named, to the person and in the report.
      if (i < last || !/[a-z]{2}/i.test(w) || numeric(w) && !/^(19|20)/.test(w)) return null;
      var here = said.length > 0 && said.every(function (t) { return [false, true].some(function (f) { var d = parseDay(t, f), x = new Date(d); return isFinite(d) && (monthly ? there[x.getUTCFullYear() * 12 + x.getUTCMonth()] : days.indexOf(d) >= 0); }); });
      if (here && /^\W*(mtd|month[ -]to[ -]date|(this|current|latest|last) month)\W*$/i.test(bare)) return { why: 'figures about the record' };      // that month is in the file
      return LATEST.test(here ? bare : w) ? { why: 'a row without a date we can read', stop: true, may: rowText(r) } : { why: 'a row without a date', aside: r.filter(Boolean)[0] };
    });
  }

  /** Which rows a column of its own marks as estimates: "Status: Estimate", or E beside F under "Est/Final". One boolean per row, or null. */
  function estimates(data, header, ncol) {
    for (var c = 0; c < ncol; c++) {
      var v = data.map(function (r) { return r[c] || ''; }), f = v.filter(function (x) { return x && !BLANK.test(x); }), est = function (x) { return /^\W*(e|est|estimated?|p|prelim|preliminary|provisional|flash)\W*$/i.test(x); }, word = f.some(function (x) { return /\w{3}/.test(x); });
      if (f.some(est) && f.every(function (x) { return est(x) || /^\W*(f|a|final|actual|confirmed|official)\W*$/i.test(x); }) && (word || header && /\b(stat(us|e)?|est(imated?)?|final|prelim(inary)?|actual|flag)\b/.test(header[c] || ''))) return v.map(est);
    }
    return null;
  }
  /** A line with only a year above the months it covers: "2019", then "January, 0.46%". The year goes to each month, and its line goes away. */
  function yearLines(rows) {
    var at = rows.map(function (r) { var f = r.filter(Boolean); return f.length === 1 && /^(19|20)\d{2}$/.test(f[0]) ? f[0] : ''; }), first = at.findIndex(Boolean); if (first < 0) return rows;
    var mc = rows.slice(first).map(function (r) { return r.findIndex(function (c) { return /[a-z]/i.test(c) && monthOf(c); }); }).filter(function (c) { return c >= 0; })[0], y = '', last = 0, seen = {}, named = 0, ok = true, stray = false;      // stray: figures below the last month are not part of it
    if (mc === undefined) return rows;
    var out = rows.map(function (r, i) {
      if (at[i]) { if (seen[at[i]] || stray) ok = false; seen[at[i]] = 1; y = at[i]; last = 0; return null; } var m = /[a-z]/i.test(r[mc] || '') && monthOf(r[mc]); if (!m || !y) { if (y && r.some(numeric) && !SUMMARY_ROW.test(r.filter(Boolean)[0])) stray = true; return r; }
      if (stray || last && (m - last) * (named || m - last) <= 0) ok = false; if (last) named = m - last; last = m; var c = r.slice(); c[mc] = r[mc] + ' ' + y; c.line = r.line; c.marks = r.marks; return c;
    });
    return ok && named ? out.filter(Boolean) : rows;
  }

  // ---- Rows for several names in one list: the accounts of a household, a fund and its index, a composite that was renamed ----
  // Headings of what was traded, whose rows add up; of facts that aren't names; and of names.
  var TRADED = /\b(symbol|ticker|instrument|market|contract|security|cusip|isin|sedol|sector|asset class|side|direction|action|order|trade|currency|ccy|exchange)\b/, FACT = /\b(status|state|notes?|comments?|remarks?|flag|custodian|broker|administrator|auditor|manager|source|currency|ccy|final|estimated?|benchmark name|as of)\b|\best\b/;
  var NAMED = /\b(accounts?|acct|a\/c|portfolio|composite|fund|strategy|client|household|family|entity|partnership|sleeve|mandate|program(me)?|product|model|series|vehicle|class|name|investor|owner)\b/, STATE = /^\W*(final|actual|estimated?|est|prelim(inary)?|audited|unaudited|revised|confirmed|pending|live|open|closed|yes|no|y|n|f|e|p|a|true|false|x|buy|sell|long|short|bought|sold|usd|eur|gbp|chf|cad|aud|jpy)\W*$/i;
  var CALENDAR = /^\W*((fiscal|calendar|year|quarter|qtr|month|week|half|day|fy|cy|ye|yr|q[1-4]|[1-4]q|[hw]\d{1,2}|mon|tue|wed|thu|fri|sat|sun|(mon|tues|wednes|thurs|fri|satur|sun)day|jan[a-z]*|feb[a-z]*|mar(ch)?|apr(il)?|may|june?|july?|aug(ust)?|sep[a-z]*|oct(ober)?|nov[a-z]*|dec[a-z]*|\d{1,2}|(fy|cy|ye|q[1-4])?(19|20)?\d{2}([hq][1-4])?|(19|20)\d{2})(\W+|$))+$/i;
  /** Which rows belong to which name: { heads: the headings of the columns with the names, list: [{ name, cells, n, from, to, rows }], renamed: no date comes twice, so it may be one record }, or null.
   *  `title`: the text above the first part, when the names stand on lines of their own. */
  /** How many accounts there are, and not their numbers. */
  var COUNTED = /\b(number|no\.?|num|count|#) of\b|# of\b|\bcount\b|^\W*(accounts|accts|portfolios|composites|funds|clients|households|families)\W*$/;
  var CODE = /^(?!.*(\b(number|no\.?) of|# of)\b)(.*\b(account|acct|a\/c|portfolio|composite|fund|client|household|entity|series|class|trade|order|row|deal|ticket) ?(number|no\b\.?|num|nbr|ids?|code|#).*|.*(\b(number|no\.?|num|nbr|ids?|code)|#)\W*)$/;
  /** Do these whole numbers say whose row it is, as account numbers do? Its heading says number, code or ID; or, under a heading that names something, each comes back once for each date, or stands in
   *  one block. A value moves from row to row. f: the cells, '' for a blank; days: the date of each row, or nothing. */
  function idColumn(f, h, days) {
    var at = [], n = {}, per = {}, pairs = {}, most = 0, twice = 0, runs = 0; f.forEach(function (x, i) { if (x) at.push(i); }); if (!at.length || !at.every(function (i) { return /^\d+$/.test(f[i]); })) return false;
    at.forEach(function (i, k) { var d = String(days && days[i] || '').trim(), p = d + '\n' + f[i]; n[f[i]] = 1; if (!k || f[i] !== f[at[k - 1]]) runs++; if (!d) return; per[d] = (per[d] || 0) + 1; most = Math.max(most, per[d]); if (pairs[p]) twice++; pairs[p] = 1; });
    var k = Object.keys(n).length, blocks = k === 1 || (most > 1 ? k <= 2 * most && twice <= 0.05 * at.length : runs === k && k <= at.length / 6);
    return CODE.test(h) ? blocks || !(NAMED.test(h) && k > 0.5 * at.length && at.length > 3) : blocks;
  }
  /** Whole numbers in date order that stay for a while and then move a little are a count, such as 5, 6 and 7 accounts, whatever the heading. Numbers of accounts jump. 'count', 'ask' when it could be either, or ''. */
  var ONE_NAME = /^\W*(the )?(account|acct|a\/c|portfolio|composite|fund|client|strategy|mandate|sleeve|program(me)?|vehicle|entity)\W*$/;
  function counting(v, h) {
    var d = {}, runs = 0, small = 0, moves = 0; v = v.filter(Boolean); if (v.length < 4 || !v.every(function (x) { return /^\d{1,5}$/.test(x) && !/^0\d/.test(x); })) return '';
    v.forEach(function (x, i) { d[x] = 1; if (i && x === v[i - 1]) return; runs++; if (!i) return; moves++; if (Math.abs(x - v[i - 1]) <= Math.max(5, 0.25 * Math.max(x, v[i - 1]))) small++; });
    var k = Object.keys(d).length; if (k < 2 || runs > 0.6 * v.length || small < 0.8 * moves || runs === 2 && CODE.test(h)) return ''; return COUNTED.test(h) || (k > 2 || runs > k) && !CODE.test(h) && !ONE_NAME.test(h) ? 'count' : 'ask';
  }
  /** `count`: what the person said about the column in `found.count`. */
  function namesIn(data, header, heads, found, ncol, title, count) {
    var raw = found.raw, n = data.length, at = []; if (!raw || n < 4) return null;
    data.forEach(function (r, i) { if (isDay(raw[i])) at.push(i); }); if (at.length < 4) return null;
    var repeats = function (key) { var seen = {}, k = 0; at.forEach(function (i) { var x = String(raw[i]).trim() + '\n' + key(i); if (seen[x]) k++; seen[x] = 1; }); return k; }, twice = repeats(function () { return ''; }), slack = Math.floor(0.05 * at.length), labels = [];
    var add = function (v, head, c, strong, poor, code) { var d = {}, plain = at.filter(function (i) { return v[i]; }).map(function (i) { return v[i]; }); at.forEach(function (i) { d[v[i]] = 1; }); var k = Object.keys(d).length;
      if (k < 2 || k > 0.6 * at.length || plain.every(looksLikeDate)) return; poor = poor || !strong && k > 0.2 * at.length && Object.keys(d).filter(statistic).length > 0.5 * k || !(code && CODE.test(head.toLowerCase())) && plain.every(function (x) { return STATE.test(x); }) || !code && plain.every(function (x) { return CALENDAR.test(x) || looksLikeDate(x); });
      labels.push({ v: v, d: k, head: head, col: c, strong: strong, poor: !!poor, code: !!code, words: plain.some(function (x) { return /[a-z]{2}/i.test(x); }), whole: plain.length >= 0.95 * at.length }); };
    var days0 = readDays(raw.map(function (x) { return isDay(x) ? x : ''; })).days, byDate = at.slice().sort(function (a, b) { return days0[a] - days0[b]; }), inOrder = function (v) { return byDate.map(function (i) { return v[i]; }); };
    for (var c = 0; c < ncol; c++) {
      var h = header && header[c] || ''; if (found.cols.indexOf(c) >= 0) continue; var poor = TRADED.test(h) || FACT.test(h);
      var v = data.map(function (r) { var x = r[c] === undefined || BLANK.test(r[c]) ? '' : String(r[c]).trim(); return x.replace(/\s*[*\u2020\u2021]+$/, ''); }), f = v.filter(Boolean), num = f.filter(function (x) { return isFinite(cleanNum(x)); }).length; if (!f.length) continue;
      var strong = !header || !h || NAMED.test(h) && !/benchmark|index|\b(number|no\.?) of|# of|\btype\b/.test(h); if (num > 0.5 * f.length) { if (!idColumn(v, h, raw)) continue; var is = !twice && header ? counting(inOrder(v), h) : ''; if (is === 'ask' && !found.count && count !== 'id' && (NAMED.test(h) || CODE.test(h))) { var q = inOrder(v).filter(Boolean); found.count = { col: c, head: heads[c] || '', from: q[0], to: q[q.length - 1], ask: count !== 'count' }; } if (is === 'count' || found.count && found.count.col === c) { (found.counted = found.counted || []).push(c); continue; } if (!NAMED.test(h) && !CODE.test(h)) poor = true; }
      add(v, header && heads[c] || '', c, strong, poor, NAMED.test(h) && !COUNTED.test(h));      // 8123-4567, U1234567, C01 or ****1234 under \u201cAccount\u201d is a name too
      if (strong && h && f.length < v.length && v[at[0]]) { var last = '', down = v.map(function (x) { return last = x || last; }); add(down, header && heads[c] || '', c, strong, poor, NAMED.test(h) && !COUNTED.test(h)); }      // typed once, above its other rows
    }
    var part = title || '', starts = 0, own = data.map(function (r, i) { var t = r.filter(function (x) { return x !== '' && x !== undefined; }); if (!isDay(raw[i]) && t.length === 1 && !numeric(t[0]) && t[0].length < 80 && at[at.length - 1] > i) { part = t[0]; starts++; } return part; }); if (starts) add(own, null, -1, true);
    var every = {}, pick = null, tell = function (labels) {
      var pick = null, key = function (ls) { return function (i) { return ls.map(function (l) { return l.v[i]; }).join('\n'); }; }, fine = labels.filter(function (l) { return repeats(key([l])) <= Math.min(slack, twice / 4); }).sort(function (a, b) { return a.d - b.d || b.words - a.words || b.strong - a.strong; });
      if (fine.length) pick = [fine[0]];
      else { var all = labels.filter(function (l, i) { return !labels.some(function (x, j) { return j > i && x.col === l.col; }); }); if (all.length > 1 && repeats(key(all)) <= Math.min(slack, twice / 4)) { all.slice().sort(function (a, b) { return a.strong - b.strong || b.d - a.d; }).forEach(function (l) { var less = all.filter(function (x) { return x !== l; }); if (less.length && repeats(key(less)) <= Math.min(slack, twice / 4)) all = less; }); pick = all; } }
      return pick;
    }, good = labels.filter(function (l) { return !l.poor; }), panel = function (ls) { var names = {}; at.forEach(function (i) { names[ls.map(function (l) { return l.v[i]; }).join('\n')] = 1; }); return at.length > 0.9 * Object.keys(names).length * Object.keys(every).length; };
    at.forEach(function (i) { every[String(raw[i]).trim()] = 1; });
    // Has each name one row for each day from its first to its last, as a fund has? The trades of a day come and go.
    var steady = function (ls) {
      var dates = Object.keys(every), place = {}, by = {}, fine = 0; dates.forEach(function (d, i) { place[d] = i; }); at.forEach(function (i) { var k = ls.map(function (l) { return l.v[i]; }).join('\n'), x = place[String(raw[i]).trim()], b = by[k] = by[k] || { n: 0, lo: x, hi: x }; b.n++; b.lo = Math.min(b.lo, x); b.hi = Math.max(b.hi, x); });
      Object.keys(by).forEach(function (k) { var b = by[k]; if (b.n > 19 && b.n > 0.9 * (b.hi - b.lo + 1)) fine += b.n; }); return fine > 0.9 * at.length;
    };
    if (twice > slack || twice && good.some(function (l) { return l.strong; })) {
      pick = tell(good);
      // A column of tickers, or of anything else, still says which rows belong together, unless they are the trades of some days.
      if (!pick && twice > slack) { var order = readDays(at.map(function (i) { return raw[i]; })); pick = tell(labels); if (pick && spacingOf(order.days.filter(function (d, i) { return order.days.indexOf(d) === i; })).ppy === 252 && !(order.up && order.down) && !panel(pick) && !steady(pick)) pick = null; }
    } else if (!twice) {
      var rd = readDays(at.map(function (i) { return raw[i]; })).days, inTime = at.map(function (i, k) { return { i: i, d: rd[k] }; }).sort(function (a, b) { return a.d - b.d; }), runs = function (l) { var k = 0; inTime.forEach(function (x, j) { if (!j || l.v[x.i] !== l.v[inTime[j - 1].i]) k++; }); return k; };
      pick = good.filter(function (l) { return l.whole && (l.words || l.code) && (l.strong || runs(l) === l.d && l.d < 7); }).sort(function (a, b) { return b.strong - a.strong || a.d - b.d; }).slice(0, 1); if (!pick.length) pick = null;
    }
    if (!pick) return null;
    var by = {}, list = []; data.forEach(function (r, i) { if (!isDay(raw[i])) return; var cells = pick.map(function (l) { return l.v[i]; }), k = cells.join('\n'); if (!by[k]) list.push(by[k] = { cells: cells, name: cells.filter(Boolean).join(', ') || 'Rows without a name', at: [], rows: {} }); by[k].at.push(i); by[k].rows[i] = 1; });
    var rd2 = readDays(raw.map(function (x) { return isDay(x) ? x : ''; })).days; list.forEach(function (x) { var d = x.at.map(function (i) { return rd2[i]; }).filter(isFinite).sort(function (a, b) { return a - b; }), iso = function (y) { return isFinite(y) ? new Date(y).toISOString().slice(0, 10) : ''; }; x.n = x.at.length; x.from = iso(d[0]); x.to = iso(d[d.length - 1]); delete x.at; });
    if (!twice) list.sort(function (a, b) { return a.from < b.from ? -1 : 1; });
    return { heads: pick.map(function (l) { return l.head; }), cols: pick.map(function (l) { return l.col; }), list: list, renamed: !twice, fact: !twice && !pick[0].strong, panel: panel(pick), twice: repeats(function (i) { return pick.map(function (l) { return l.v[i]; }).join('\n'); }) > 0.02 * at.length, gaps: !steady(pick), rowOf: pick.map(function (l) { return l.v; }) };
  }
  var OWNED = /\b(accounts?|acct|portfolios?|composites?|funds?|clients?|households?|family|entity|partnership|ticker|class|series)\b/i, PROFIT = /pnl|p ?& ?l|p\/l|profit/, RESULTS = /\breturns?\b|\brets?\b|performance|%|percent|\bpct\b|pnl|p ?& ?l|p\/l|profit|\bresults?\b|\bgains?\b|\bloss\b|\bamount\b/;
  /** A price, a NAV or the value of an account: never added up, whatever the rows are. */
  function isValue(h) { var r = columnRank(h); return r >= 5 && r < 8 || /\b(market|ending|closing|opening|beginning) value\b/.test(h); }
  /** Are the rows of these names the trades of some days, and not one result for each day? Headings say it (entry, quantity, setup), or several rows of one name on a day, or what was traded, unless each name has its own, as a fund has its ticker. */
  function journal(names, header, data) {
    if (names.twice || header.some(function (h) { return /\b(entry|exit|qty|quantity|contracts|lots?|commissions?|setups?|playbook|patterns?|sessions?|tags?)\b|^(side|direction|action|shares)$|^(opened|closed?|open) (date|time|price)$|^trade (#|no\.?|number|id|time|price)$/.test(h); })) return true;
    return header.some(function (h, c) {
      if (names.cols.indexOf(c) >= 0 || /date|time/.test(h) || !TRADED.test(h) || /\b(currency|ccy|sector|asset class|exchange|market)\b/.test(h) || names.panel && !header.some(function (x) { return PROFIT.test(x); })) return false;
      var of = {}, owner = {}, own = true; data.forEach(function (r, i) { var k = names.rowOf.map(function (v) { return v[i]; }).join('\n'), x = r[c] || ''; if (!x) return; if (of[k] !== undefined && of[k] !== x || owner[x] !== undefined && owner[x] !== k) own = false; of[k] = x; owner[x] = k; }); return !own;
    });
  }
  /** In a sentence, quoting only what stands in the file: where “Portfolio” is “Smith IRA”. */
  function nameWords(heads, cells) {
    var q = function (x) { return '\u201c' + x + '\u201d'; }; if (heads.length === 1 && heads[0] === null) return cells[0] ? 'under ' + q(cells[0]) : 'above the first name';
    return heads.some(Boolean) ? 'where ' + heads.map(function (h, i) { return (h ? q(h) : 'the next column') + ' is ' + (cells[i] ? q(cells[i]) : 'blank'); }).join(' and ') : cells.some(Boolean) ? 'named ' + cells.filter(Boolean).map(q).join(' and ') : 'without a name';
  }
  function nameList(list, max, extra) { var l = list.slice(0, max || 5).map(function (c) { return c.filter(Boolean).length ? c.filter(Boolean).map(function (x) { return '\u201c' + x + '\u201d'; }).join(' and ') : 'rows without a name'; }), more = list.length - l.length + (extra || 0); if (more) l.push(more.toLocaleString('en-US') + ' more'); return l.length < 2 ? l.join('') : l.slice(0, -1).join('; ') + (more || l.length > 2 || /and/.test(l.join('')) ? '; and ' : ' and ') + l[l.length - 1]; }
  /** Do the rows tell returns before fees from returns after fees, and nothing else? l: the cells of each name. */
  function feeRows(l) { var a = l.map(function (c) { c = [].concat(c).filter(Boolean); return c.length === 1 ? (/^\W*(?:(?:returns? )?(before|after)[ -]fees?|(gross|net)(?: of fees?| returns?| performance)?)\W*$/i.exec(c[0]) || []).slice(1).join('').toLowerCase().replace('before', 'gross').replace('after', 'net') : ''; }); return a.length === 2 && a.indexOf('gross') >= 0 && a.indexOf('net') >= 0; }
  /** What the rows are named, for the person and for the reader of a report. n: { fact: a column beside the record, which changes over time, sums: all of them, added up by day, heads, chosen: the cells of the name, or null for all of them, others: the cells of the rest, `more`: how many beyond those }. */
  function nameNote(n, you) {
    if (n.chosen && !n.more && feeRows(n.others.concat([n.chosen]))) return (you ? 'Your file' : 'The file') + ' has rows for returns before fees and rows for returns after fees. ' + (you ? 'We used the rows ' : 'The issuer chose the rows ') + nameWords(n.heads, n.chosen) + '. Not included: ' + nameList(n.others, 5, 0) + '.';
    if (n.fact) return (n.heads[0] ? 'The column \u201c' + n.heads[0] + '\u201d' : 'A column without a heading') + ' changes over time' + (n.others.length === 2 && !n.more ? ', from \u201c' + n.others[0].join(' ') + '\u201d to \u201c' + n.others[1].join(' ') + '\u201d.' : ': ' + nameList(n.others, 12, n.more) + '.');
    if (n.sums && !n.chosen) return 'Your file has rows for several names: ' + nameList(n.others, 12, n.more) + '. We used all of them, added up by day, as you told us.';
    if (!n.chosen) return (you ? 'The rows of your file' : 'The rows of the file') + ' have more than one name, one after the other: ' + nameList(n.others, 12, n.more) + '. ' + (you ? 'You told us that they are one record.' : 'The issuer says that they are one record.');
    return (you ? 'Your file has rows for ' : 'The file has rows for ') + (n.others.length + (n.more || 0) + 1).toLocaleString('en-US') + ' names. ' + (you ? 'We used the rows ' : 'The issuer chose the rows ') + nameWords(n.heads, n.chosen) + '. Not included: ' + nameList(n.others, 5, n.more) + '.';
  }

  /** Whole numbers that count the rows: each the same step from the last, or a clock that runs on. A value that only ever rises is no row number. */
  function rowNumber(v, h) {
    return v.length > 2 && v.every(function (x, i) { return x % 1 === 0 && (i === 0 || (x - v[i - 1]) * (v[1] - v[0]) > 0); }) && (!/[a-z]{2}/i.test(h) || v[0] > 1e9 || CODE.test(h) || /^\W*(index|row|rows|sr|line|obs(ervation)?|trades?|bars?|timestamp|time|unix|epoch|seq(uence)?|step)\W*$/i.test(h) || v.every(function (x, i) { return !i || Math.abs(x - v[i - 1]) === 1; }));
  }

  /** Headings in two rows, "Class A" over "Gross" and "Net": each column gets both, "Class A Gross". Not for a line of text above the table, which begins in the first column. */
  function twoHeads(rows, head, width) {      // true when it did
    var h = rows[head], up = head > 0 && rows[head - 1]; if (!up || h.both || h.length !== width || up.length !== width || up.filter(Boolean).length < 2 || up.some(function (c) { return isFinite(cleanNum(c)) || looksLikeDate(c) || /:/.test(c); })) return; var seen = {}, twice = h.slice(1).some(function (c) { var k = '$' + c.toLowerCase(), was = c && seen[k]; seen[k] = 1; return was; });
    var at = !h[0] && !(rows[head + 1] || [''])[0] ? 1 : 0;      // an empty column may stand before everything
    if (up[at] && !twice || up.some(function (c, i) { return c && !h[i]; })) return; var over = ''; h.both = 1;
    h.forEach(function (c, i) { if (up[i]) over = up[i]; if (i && c && over && (up[i] || !beside(c.toLowerCase())) && c.toLowerCase().indexOf(over.toLowerCase()) < 0) h[i] = over + ' ' + c; }); return true;
  }
  function headAndData(rows, wide) {
    var width = mode(rows.map(function (r) { return r.length; }));
    // Header = the last all-text row in the preamble. Rows above it are titles and account details.
    var head = -1, i;
    // The record has begun: three rows with a number under the same heading. Headings further down are those of another part.
    var begun = function (i) { return rows[head].some(function (h, c) { return h && [0, 1, 2].every(function (k) { return rows[i + k] && rows[i + k].length === width && numeric(rows[i + k][c]); }); }); };
    for (i = 0; i < Math.min(rows.length - 1, 25); i++) {
      if (wide && head >= 0 && begun(i)) break;
      var filled = rows[i].filter(function (c) { return c !== ''; });
      var texty = filled.length > 0 && filled.every(function (c) { return !isFinite(cleanNum(c)) && !looksLikeDate(c); });
      if (texty && (!wide || (rows[i].length === width && filled.length >= Math.min(2, width)))) head = i;
      else if (filled.some(looksLikeDate) && rows[i].length === width && filled.some(function (c) { return isFinite(cleanNum(c)); })) break;   // data started
    }
    if (head < 0 && rows[0].some(function (c) { return c !== '' && !isFinite(cleanNum(c)) && !looksLikeDate(c); })) head = 0; if (wide) twoHeads(rows, head, width);
    var header = head >= 0 && rows[head].length === width ? rows[head].map(function (c) { return c.toLowerCase().replace(/_/g, ' '); }) : null;
    var data = rows.slice(head + 1), tail = [], ncol = data.reduce(function (n, r) { return Math.max(n, r.length); }, 0), found = wide ? findDates(data, header, ncol) : {}, first = {};
    var lead = function (r) { return r.filter(Boolean)[0] || ''; }; data.forEach(function (r) { first[lead(r)] = (first[lead(r)] || 0) + 1; });      // a sheet may begin with an empty column
    // Below the record: totals, statistics and notes. A row with a date where the others have theirs is a row of the record, whatever it is called: "Total Portfolio", "Max Growth".
    while (data.length > 1) {
      var r = data[data.length - 1], w = lead(r); if (found.raw && isDay(found.raw[data.length - 1]) && !(first[w] === 1 && data.length > 12 && statistic(w) && found.raw.indexOf(found.raw[data.length - 1]) < data.length - 1)) break;
      var sum = SUMMARY_ROW.test(w) || wide && !looksLikeDate(w) && statistic(w), note = wide && w && !r.some(function (c) { return isFinite(cleanNum(c)) || looksLikeDate(c); });
      if (!sum && !note) break; data.pop(); if (sum && r.some(numeric)) { r.figure = true; tail.unshift(r); }
    }
    return { head: head, header: header, names: head >= 0 ? rows[head] : null, data: data, tail: tail };
  }
  // Date order. Try month-first and day-first; keep the reading that runs in one direction. If both do (01/01, 01/02,
  // 01/03), day-first wins only when it spaces the dates evenly and month-first doesn't.
  function readDays(raw) {
    var r = [false, true].map(function (dayFirst) {
      var days = raw.map(function (x) { return parseDay(x, dayFirst); }), up = 0, down = 0, bad = 0, first = -1, gaps = [];
      for (var j = 0; j < days.length; j++) {
        if (!isFinite(days[j])) { if (!bad++) first = j; continue; }
        if (j && days[j] > days[j - 1]) up++; else if (j && days[j] < days[j - 1]) down++;
        if (j && isFinite(days[j - 1])) gaps.push(Math.abs(days[j] - days[j - 1]));
      }
      gaps.sort(function (a, b) { return a - b; });
      return { days: days, up: up, down: down, bad: bad, firstBad: first, messy: bad * 2 + Math.min(up, down), gap: gaps[Math.floor(gaps.length / 2)] || 0, uneven: gaps.length ? gaps[gaps.length - 1] / (gaps[Math.floor(gaps.length / 2)] || DAY) : 0 };
    });
    return r[1].messy < r[0].messy || (r[1].messy === r[0].messy && r[1].uneven * 2 < r[0].uneven) ? r[1] : r[0];
  }

  var AGAIN = ' and add it again.', ACROSS = 'Your file has a column for each month. Put the dates in one column and the returns beside them, one row for each month,' + AGAIN;
  /** A file of Interactive Brokers: each row begins with its section, then Header, Data, SubTotal or Total. Its rows are those of the one section with a dated list of returns, or of values. null for any other file. */
  function brokerRows(rows) {
    if (rows.length && rows.every(function (r) { return !r[0]; })) rows = rows.map(function (r) { var c = r.slice(1); c.line = r.line; return c; });
    var kind = function (r) { return r.length > 2 ? r[1].toLowerCase() : ''; }, of = function (k) { return rows.filter(function (r) { return k.test(kind(r)); }).length; };
    if (rows.length < 5 || !of(/^header$/) || !of(/^data$/) || of(/^(header|data|subtotal|total|notes)$/) <= 0.6 * rows.length) return null;
    var parts = [], cut = function (r) { var c = r.slice(2); c.line = r.line; return c; };
    rows.forEach(function (r) { var l = parts[parts.length - 1]; if (kind(r) === 'header') parts.push({ name: r[0], rows: [cut(r)] }); else if (kind(r) === 'data' && l && l.name === r[0]) l.rows.push(cut(r)); });
    var listed = function (re) { return parts.filter(function (p) { var h = p.rows[0], at = h.findIndex(function (c) { return /^(date|month|period)$/i.test(c); }), d = p.rows.slice(1).map(function (r) { return r[at]; }); return at >= 0 && h.some(function (c) { return re.test(c); }) && d.length > 2 && d.every(function (c, i) { return isDay(c) && d.indexOf(c) === i; }); }); };
    var found = listed(/returns?\b|\btwr\b|\bmwr\b/i); if (!found.length) found = listed(/\bnav\b|net asset value/i); if (found.length !== 1) return []; found[0].rows.sums = /cumulative/i.test(found[0].name); return found[0].rows;
  }
  /** Files that hold no single record of returns in their rows: what to do instead, or ''. */
  // The name of a month in German, French, Spanish, Italian, Portuguese or Dutch.
  var ABROAD = /^(jan|ene|gen|janv|janvier|januar[iy]?|janeiro|enero|genn?aio|feb|febr|fev|fevr|fevrier|februar[iy]?|febrero|febbraio|fevereiro|mar|mars|marz|maerz|maart|mrt|marzo|marco|apr|abr|avr|avril|abril|aprile?|mai|may|mayo|mei|mag|maggio|maio|jun|juni|juin|june|junio|giu|giugno|junho|jul|juli|juil|juillet|julio|july|lug|luglio|julho|aug|ago|aout|august(us)?|agosto|sep|sept|set|sett|settembre|septembre|septiembre|september|setembro|okt|oct|ott|out|oktober|october|octobre|octubre|ottobre|outubro|nov|novembre|noviembre|november|novembro|dez|dec|dic|dezember|december|decembre|diciembre|dicembre|dezembro)$/;
  /** What to do when the names of the months, above the columns or in the dates, aren't English. '' when they are. rows: lists of cells. */
  function abroad(rows) {
    var name = function (c) { return String(c || '').toLowerCase().replace(/[\d\s.,;:\/'\u2019()-]+/g, ' ').trim(); }, month = function (c) { return ABROAD.test(c.normalize ? c.normalize('NFD').replace(/[\u0300-\u036f]/g, '') : c); }, own = new RegExp('^' + MON + '$', 'i');
    var bad = function (l, least) { l = l.map(name); var m = l.filter(month); return m.length >= least && m.length >= 0.7 * l.filter(Boolean).length && m.some(function (c, i) { return !own.test(c) && m.indexOf(c) === i; }) && m.filter(function (c, i) { return m.indexOf(c) === i; }).length > 3; };
    return rows.slice(0, 25).some(function (r) { return r.filter(Boolean).length > 9 && bad(r, 10); }) || [0, 1].some(function (k) { return bad(rows.map(function (r) { return r[k] || ''; }), 4); }) ? 'The names of the months must be in English: Jan, Feb, Mar and so on. Change them in your file' + AGAIN : '';
  }
  function cannotRead(rows) {
    if (!rows.length) return 'This looks like a statement of Interactive Brokers with many small tables, and we can\u2019t find one list of returns in it. In Interactive Brokers, open PortfolioAnalyst, make a report with only the daily or monthly returns of the account, save it as CSV' + AGAIN;
    var dates = function (r) { return r.map(function (c) { var m = /\b(19|20)\d{2}[-\/.](0[1-9]|1[0-2])\b/.exec(c); return m && /[a-z]/i.test(c) ? m[0] : c; }).filter(function (c) { return /[a-z]|[-\/]/i.test(c) && isDay(c) || /^(19|20)\d{2}(0[1-9]|1[0-2])$/.test(c); }); };
    return rows.slice(0, 25).some(function (r, i) { var d = dates(r); return d.length > 5 && d.length > 0.6 * r.filter(Boolean).length && d.every(function (c, k) { return d.indexOf(c) === k; }) && rows.slice(i + 1, i + 4).some(function (b) { return b.filter(numeric).length > 0.5 * d.length && !b.slice(0, 2).some(function (c) { return /^(19|20)\d{2}$/.test(c); }); }); }) ? ACROSS : '';
  }
  /** `pick`: the column the person chose, when the file has several that could be the strategy (see `choices` and `ask`). `who`: the name the person chose, by its place in `names.list`,
   *  or 'all' for one record under several names (see `names`). `start`: what the person said about a year that begins in July (see calendarYears).
   *  `more`: { when: the column of dates the person chose, count: 'count' or 'id', what a column of whole numbers is (see `counts`) }. */
  function parseInput(text, pick, who, start, more) {
    var info = readInput(text, pick, who, start, more || {}), how = info.how; delete info.how; if (!how) return info; info.notes = listNotes(info, how);
    if (info.names && info.names.fact && info.notes.some(function (n) { return n.unreal && n.col === info.names.cols[0]; })) info.names = null;      // said better: how many, and from when to when
    info.notes.forEach(function (n) { delete n.col; }); return info;
  }
  /** Does this column say with 1 and 0 which returns are hypothetical, or live? */
  function yesNo(head, cells) { var v = cells.filter(function (c) { return c !== undefined && !BLANK.test(c); }); return !!v.length && (unreal(head) || LIVE.test(head || '')) && !/return|perf|%/i.test(head) && v.every(function (c) { return /^[01]$/.test(c); }); }
  /** What a list writes about the returns that are used: in the cells beside them, in a line above some of them, in the title and the heading of their column, with a mark; and in loose lines. Words in other columns' headings and above other rows say nothing about them. */
  function listNotes(info, how) {
    var rows = how.rows, head = how.head, header = how.header, names = header ? rows[head] : [], text = how.text, pts = how.pts.slice(), d = how.pts[0] && how.pts[0].raw !== null ? readDays(pts.map(function (p) { return p.raw; })).days : [], dated = d.length > 1 && d.every(isFinite), month = info.ppy === 12 || info.ppy === 4 || pts.every(function (p) { return NO_DAY.test(String(p.raw).trim()); });
    if (dated) { pts.forEach(function (p, i) { p.day = d[i]; }); pts.sort(function (a, b) { return a.day - b.day; }); if (info.left) pts.pop(); }
    var at = pts.map(function (p) { return !dated ? p.line : new Date(p.day).toISOString().slice(0, month ? 7 : 10); }), of = info.trades ? 'trades' : info.rank < 4 ? 'returns' : 'rows', out = [], said = [], used = pts.map(function (p) { return p.row; });
    var tell = function (note, ok, rest) { var k = []; pts.forEach(function (p, i) { if (ok(p, i)) k.push(i); }); if (k.length) out.push(Object.assign(note, counted(k, at, of), rest && k.length < pts.length ? { rest: pts.length - k.length } : {})); return k.length; };
    var lines = [], codes = {}, clean = function (c) { c = c === undefined || BLANK.test(c) ? '' : c.replace(/\s*[*\u2020\u2021]+$/, ''); return c; };
    // The lines of text between the rows: each stands above the rows that come next.
    var over = [], open = false; rows.forEach(function (r, i) { var c = r.filter(Boolean); if (i <= head && header || !c.length || r.figure) return; if (r.some(numeric) && c[0].split(' ').length < 4 || c.some(looksLikeDate)) { open = true; over.forEach(function (l) { l.under = true; }); r.over = over; return; } var l = { i: i, text: how.split ? lineText(r, text) : r.join(' '), cells: how.split ? c : [r.join(' ')], col: c.length > 1 ? clean(r[info.col]) : '' }; lines.push(l); over = open ? [l] : over.concat(l); open = false; });
    var placed = function (row) { return row.over || []; };
    lines.forEach(function (l) { var m = /^\W*([a-z]{1,3})\W*(=|:|-|\u2013|means|denotes|indicates|is)\W*(.+)$/i.exec(l.text); if (m && unreal(m[3]) && !/^(a|an|the|no|all)$/i.test(m[1])) codes[m[1].toLowerCase()] = l; });
    for (var c = 0; c < how.ncol; c++) {
      if (c === info.col || how.cols.indexOf(c) >= 0) continue; var h = header && names[c] || '', all = how.data.map(function (r) { return clean(r[c]); }), full = all.filter(Boolean); if (!full.length) continue;
      var bad = unreal(h), good = LIVE.test(h), both = bad && good || UNREAL.test(h) && good, first = ((UNREAL.exec(h) || [''])[0][0] || '').toLowerCase(); if (full.filter(numeric).length > 0.5 * full.length && !yesNo(h, full)) continue;
      var v = used.map(function (r) { return clean(r[c]); }), live = full.some(function (x) { return LIVE.test(x) && !unreal(x); }), is = function (x) { var w = x.toLowerCase().replace(/\W/g, ''); return !!x && (unreal(x, live) || bad && !both && YES.test(x) || good && !both && NO.test(x) || (bad || both) && w.length === 1 && w === first && !NO.test(x) || !!codes[w] && (bad || both || w.length < 3 && full.every(function (y) { return y.length < 4; }))); };
      // Typed once, above the rows it is for: "Backtest", blanks, "Live", blanks.
      if (v[0] && live && v.some(is) && v.some(function (x) { return !x; }) && v.every(function (x, i) { return !i || !x || !v[i - 1]; })) { var last = ''; v = v.map(function (x) { return last = x || last; }); }
      var texts = v.filter(function (x, i) { return is(x) && v.indexOf(x) === i; }), fees = v.filter(function (x, i) { return !(info.names && info.names.fact && info.names.cols[0] === c) && modelFee(x) && !is(x) && v.indexOf(x) === i; });
      if (fees.length) tell(quote({ at: 'column', head: h, fee: true, col: c }, fees), function (p, i) { return fees.indexOf(v[i]) >= 0; });
      if (texts.length) { tell(quote({ at: 'column', head: h, unreal: true, col: c }, texts), function (p, i) { return is(v[i]); }); texts.forEach(function (x) { var l = codes[x.toLowerCase().replace(/\W/g, '')]; if (l && said.indexOf(l.text) < 0) { said.push(l.text); out.push({ at: 'line', text: l.text }); } }); }
      else if (!fees.length) { var on = v.filter(Boolean); if (on.length && on.length < v.length && on.every(function (x) { return /^\W*(live|actual|real)\b/i.test(x) && x.split(' ').length < 4 || good && YES.test(x); })) tell(quote({ at: 'column', head: h, col: c }, on.filter(function (x, i) { return on.indexOf(x) === i; })), function (p, i) { return !!v[i]; }, true); }
    }
    // The title, the headings and the lines above.
    var cells = [], up = header && rows[head - 1], group = up && up.length === rows[head].length && up.filter(Boolean).length > 1 && (!up[0] || up.filter(Boolean).length > 2); rows.slice(0, header ? head : 0).forEach(function (r) { if (r === up && group) { for (var k = info.col; k >= 0 && !r[k];) k--; if (k >= 0 && (names[info.col] || '').indexOf(r[k]) < 0) cells.push(r[k]); } else { var whole = how.split ? lineText(r, text) : r.join(' '); if (r.some(numeric)) return; if (titled(whole)) cells = cells.concat((how.split ? r.filter(Boolean) : [whole]).filter(function (x) { return !UNREAL.test(x) || unreal(whole) || modelFee(whole); })); else if (whole) lines.push({ text: whole, cells: [], loose: true }); } });
    var own = header && names[info.col] || ''; if (own) cells.push(own); cells.forEach(function (x) { var bad = unreal(x), fee = bad ? x === own && netOnly(x, names) : x !== own && modelFee(x); if ((bad || fee) && said.indexOf(x) < 0) { said.push(x); tell(Object.assign({ at: 'above', text: x }, fee ? { fee: true } : { unreal: true }), function () { return true; }); } });
    lines.forEach(function (l, k) {
      var has = function (p) { return placed(p.row).indexOf(l) >= 0; }, mine = function (x) { if (said.indexOf(x) < 0) { said.push(x); tell({ at: 'above', text: x, unreal: true }, has); } };
      if (said.indexOf(l.text) >= 0) return; if (!l.loose && l.cells.length > 1 && l.under) { if (unreal(l.col)) mine(l.col); return; }      // the headings of another part
      if (!l.loose && titled(l.text) && l.under) { if (unreal(l.text)) mine(l.text); return; }
      if (!l.loose && LIVE.test(l.text) && !unreal(l.text) && l.text.split(' ').length < 13 && pts.some(has) && pts.some(function (p) { return !placed(p.row).length; }) && !/\b(no|not|never)\b/i.test(l.text)) { said.push(l.text); tell({ at: 'above', text: l.text }, has, true); return; }
      var bad = unreal(l.text), fee = !bad && modelFee(l.text) || undefined; if (!bad && !fee) return; said.push(l.text); var m = SIGN.exec(l.text), marked = function (p) { var k = p.row.marks; return !!k && [info.col].concat(how.cols).some(function (c) { return k[c] === m[1]; }); };
      if (m && tell({ at: 'mark', text: '', unreal: bad }, marked)) out.push({ at: 'line', text: l.text, fee: fee }); else out.push({ at: 'loose', text: l.text, fee: fee });
    });
    return out;
  }
  function readInput(text, pick, who, start, more) {
    var none = { values: [], rank: 99, layout: 'empty', column: null, order: null, from: null, to: null, ppy: null, tradeLog: false, skipped: 0, spacing: null, missing: 0, gapAfter: null, repeats: 0, future: 0, unused: [], marked: [] };
    var t = toRows(text), rows = t.rows;
    if (!rows.length) return none;
    var fund = fundTable(rows, t.delim, pick, start, String(text).split(/\r\n|\n|\r/)); if (fund) return fund.hint ? Object.assign(none, { hint: fund.hint }) : fund;

    if (t.delim !== null) rows = yearLines(brokerRows(rows) || rows);
    var hint = t.delim === null ? '' : cannotRead(rows) || abroad(rows); if (hint) return Object.assign(none, { hint: hint });
    var parts = headAndData(rows, t.delim !== null), head = parts.head, header = parts.header, data = parts.data;
    if (!data.length) return none; var data0 = data;

    var ncol = data.reduce(function (n, r) { return Math.max(n, r.length); }, 0);
    var pairs = tradeRows(data, ncol, header), listed = !!header && header.some(function (h) { return /^(trade ?(#|no\.?|num|number)|ticket|deal|exit (time|price|date)|close (time|price))$/.test(h || ''); });
    var whole = pairs ? pairs.rows : data, unused = []; data = cashMoves(whole, ncol);
    if (!data.length) return none;
    whole.forEach(function (r) { if (data.indexOf(r) < 0) unused.push({ line: r.line, text: rowText(r), why: 'money in or out, not a result' }); });
    // Totals and averages between the rows of the record or below it, without a date, and totals of a quarter or a year among months.
    var datesIn = function (data) { return findDates(data, header, ncol, more.when); }; if (t.delim !== null) { var when = datesIn(data), drop = when.raw ? figures(data, when) : []; data = data.filter(function (r, i) { r.figure = !!drop[i] && !drop[i].line; if (drop[i]) unused.push({ line: r.line, text: rowText(r), why: drop[i].why, stop: drop[i].stop, may: drop[i].may, aside: drop[i].aside }); return !drop[i]; }); }
    var names = null, dated0 = null, perTrade = !!(pairs || listed); if (!perTrade && t.delim !== null) {
      var above = rows.slice(0, Math.max(0, head)).filter(function (r) { return r.some(Boolean); }).pop(); above = above ? above.filter(Boolean) : [];
      names = namesIn(data, header, head >= 0 ? rows[head] : [], dated0 = datesIn(data), ncol, above.length === 1 ? above[0] : '', more.count);
    }
    // A journal of trades with a name for each, such as its setup: the results of a day add up, and losses on open trades are hidden whichever name is chosen.
    if (names && !names.renamed && header) {
      var each = readDays(datesIn(data).raw).days, often = spacingOf(each.filter(function (d, i) { return isFinite(d) && each.indexOf(d) === i; })).ppy, trades = journal(names, header, data);
      names.sums = (often === 252 || often === null) && header.some(function (h) { return RESULTS.test(h) && !isValue(h); }) && (trades || names.gaps && !OWNED.test(names.heads.join(' ')) || header.some(function (h) { return PROFIT.test(h) && !/%|percent|pct/.test(h); }) && !header.some(function (h) { return isReturn(h) || columnRank(h) < 5 && /%|percent|pct/.test(h); }));
      if (names.sums && trades && !(names.panel && OWNED.test(names.heads.join(' ')))) listed = true;
    }
    if (names) {
      var one = who === 'all' && (names.renamed || names.sums) || names.fact ? null : names.list[who] || (names.renamed ? null : names.list[0]), all = names.list, days = one ? null : readDays(datesIn(data).raw).days;
      if (one) data = data.filter(function (r, i) { return one.rows[i] || !all.some(function (x) { return x.rows[i]; }) && r.some(numeric); });
      else if (!names.fact) data = data.map(function (r, i) { return { r: r, i: i, d: days[i] }; }).filter(function (x) { return isFinite(x.d) || x.r.some(numeric); }).sort(function (a, b) { return isFinite(a.d) && isFinite(b.d) ? a.d - b.d || a.i - b.i : a.i - b.i; }).map(function (x) { return x.r; });
      names = { heads: names.heads, cols: names.cols, renamed: names.renamed, fact: names.fact, sums: !!names.sums, list: all.map(function (x) { return { name: x.name, cells: x.cells, n: x.n, from: x.from, to: x.to }; }), ask: !names.fact && !(all[who] || who === 'all' && (names.renamed || names.sums)), chosen: one ? one.cells : null, others: all.filter(function (x) { return x !== one; }).map(function (x) { return x.cells; }) };
    }
    parts.tail.forEach(function (r) { unused.push({ line: r.line, text: rowText(r), why: 'figures about the record' }); });
    function column(c) { return data.map(function (r) { return r[c]; }); }
    function ratio(c, ok) { var f = column(c).filter(function (v) { return v !== undefined && !BLANK.test(v); }); return f.length ? f.filter(ok).length / f.length : 0; }

    var found = datesIn(data), dates = found.raw, notReturns = found.cols;

    var c, list = [], choices = [], counts = function (c) { return rowNumber(column(c).filter(function (x, i) { return x && (isFinite(cleanNum(x)) || data[i].filter(Boolean).length > 1); }).map(cleanNum), header && header[c] || ''); }, tell = function (c, why) { unused.push({ col: c, text: header && rows[head][c] || '', why: why }); };
    var added = !!names && names.sums && !names.ask && !names.chosen, edge = 0; while (edge < ncol - 1 && !column(edge).some(Boolean)) edge++;      // a sheet may begin with empty columns
    for (c = 0; c < ncol; c++) {
      if (notReturns.indexOf(c) >= 0 || names && names.cols.indexOf(c) >= 0 || added && header && isValue(header[c] || '')) continue;
      if (dated0 && (dated0.counted || []).indexOf(c) >= 0) { tell(c, 'a count, not returns'); continue; }
      if (c === edge && ncol > edge + 1 && counts(c)) { tell(c, 'row numbers'); continue; }
      if (ncol > 2 && (header && NAMED.test(header[c] || '') || CODE.test(header && header[c] || '')) && idColumn(column(c).map(function (v) { return v === undefined || BLANK.test(v) ? '' : v; }), header[c] || '', dates)) { tell(c, COUNTED.test(header && header[c] || '') && column(c).every(function (v) { return !(Math.abs(cleanNum(v)) >= 1e5); }) ? 'a count, not returns' : 'account numbers or codes, not returns'); continue; }
      if (yesNo(header && rows[head][c], column(c))) continue;      // a flag beside each return
      if (ratio(c, function (v) { return isFinite(cleanNum(v)); }) <= 0.5) { if (column(c).filter(numeric).length > 1) unused.push({ col: c, text: header && rows[head][c] || '', why: 'fewer than half of its cells are numbers' }); continue; }
      list.push({ i: c, name: header && header[c] || '' });
      choices.push({ col: c, name: header && rows[head][c] || 'Column ' + (c + 1), eg: column(c).filter(function (v) { return v !== undefined && !BLANK.test(v); })[0] });
    }
    // Months across the top, in a form we can't place: say how to write the table instead of asking which month is the strategy.
    var heads = choices.map(function (x) { return x.name; }), across = header ? heads.filter(function (n) { return !/^\d{1,2}$/.test(n) && (monthOf(n) || looksLikeDate(n) && isFinite(parseDay(n, false))); }).length : 0;
    if (across > 13) hint = ACROSS;
    else if (across > 9) hint = 'This looks like a table with a row for each year and a column for each month, but we can\u2019t read which years or months they are. Write each year as 2019 and each month as Jan,' + AGAIN;
    else if (header && ['q1', 'q2', 'q3', 'q4'].every(function (q) { return header.some(function (x) { return new RegExp('^\\W*(' + q + '|' + q.split('').reverse().join('') + '|' + { q1: '1st', q2: '2nd', q3: '3rd', q4: '4th' }[q] + ' (quarter|qtr))\\W*$').test(x); }); }) && column(0).filter(yearOf).length > 1) hint = 'This looks like a table with a row for each year and a column for each quarter. Put the quarters in one column, such as 2019 Q1, and the returns beside them, one row for each quarter,' + AGAIN;
    else if (header && heads.length > 1 && heads.every(function (n) { return /^\W*(fy|cy|ye|(fiscal|calendar) year|year)\W*(19|20)?\d{2}\W*$/i.test(n); }) && column(0).filter(monthOf).length > 9) hint = 'This looks like a table with a column for each year and a row for each month, but we can\u2019t read which years they are. Write each year as 2019' + AGAIN;
    var guess = strategyColumn(list, !!(pairs || listed)), ask = list.length > 1; choices.sort(function (a, b) { return guess.order.indexOf(a.col) - guess.order.indexOf(b.col); });
    var best = guess.rank, col = guess.col, chosen = choices.some(function (x) { return x.col === pick; });
    if (chosen) { col = pick; best = header ? columnRank(header[col]) : 9; }
    if (col < 0) col = ncol - 1;

    var cells = column(col), euro = isEuro(cells), headed = !!header && /%|percent|\bpct\b/.test(header[col] || ''), unit = oneUnit(cells, euro, headed), early = header ? estimates(data, header, ncol) : null, pts = [], skipped = 0;
    for (var k = 0; k < data.length; k++) {
      var x = cleanNum(cells[k], euro);
      if (isFinite(x)) { if (unit.by > 1 && !hasPct(cells[k])) x = Number((x / unit.by).toPrecision(15)); pts.push({ x: x, raw: dates ? dates[k] : null, line: data[k].line, row: data[k], mark: !!early && early[k] || !!data[k].marks && (!!data[k].marks[col] || found.cols.some(function (c) { return data[k].marks[c]; })) }); continue; }
      skipped++; if (!said(cells[k])) continue;
      // Text where a return should be. Without a date and without a digit it is a note.
      var dated = dates && dates[k] && (isFinite(parseDay(dates[k], false)) || isFinite(parseDay(dates[k], true)));
      if (dated || /\d/.test(cells[k]) && (!dates || data[k].some(numeric))) unused.push(ncol > 1 ? { line: data[k].line, col: col, cell: t.delim !== null, text: cells[k], why: 'not a number we can read', stop: true } : { line: data[k].line, text: cells[k], why: 'not a number we can read', stop: true });
    }
    // Rows with a date and a number above the headings.
    if (dates) rows.slice(0, Math.max(0, head)).forEach(function (r) { if (r.length > col && numeric(r[col]) && found.cols.some(function (c) { return looksLikeDate(r[c] || ''); })) unused.push({ line: r.line, text: rowText(r), why: 'above the headings', stop: true }); });
    var info = { values: pts.map(function (p) { return p.x; }), lines: pts.map(function (p) { return p.line; }), rank: best, layout: 'column', column: header ? rows[head][col] || null : null, order: null, from: null, to: null, ppy: null, tradeLog: false, skipped: skipped, unused: unused, marked: [], spacing: null, missing: 0, gapAfter: null, repeats: 0, future: 0, choices: choices, hint: hint, how: { rows: rows, head: head, header: header, data: data0, ncol: ncol, cols: found.cols, pts: pts.slice(), split: t.delim !== null, text: String(text).split(/\r\n|\n|\r/) }, col: col, ask: ask, names: names, clear: guess.clear, perTrade: !!(pairs || listed), dated: !!(dates || found.unread), unread: found.unread && { n: found.unread.n, eg: found.unread.eg, why: 'unused' }, weekends: false, money: !!header && header[col] === MT_PROFIT.toLowerCase(), basis: rows.sums ? 'cum' : header ? basisOf(header[col]) : null,
      signed: unit.signed, percent: headed && !unit.signed, points: !!header && BPS.test(header[col] || '') && !unit.signed, decimal: !!header && /\bdecimals?\b|\bfraction/.test(header[col] || '') };
    if (found.of && found.of.all.length > 1) info.when = { col: found.of.c, how: found.of.how, ask: !found.of.how, list: found.of.all.map(function (x) { var f = x.cells.filter(function (s) { return s !== undefined && isDay(s); }), name = header && rows[head][x.c] || ''; return { col: x.c, head: name, name: name || 'Column ' + (x.c + 1), from: f[0], to: f[f.length - 1], after: (found.of.after || []).indexOf(x.c) >= 0 || undefined }; }) };
    if (dated0 && dated0.count) info.counts = dated0.count;
    info.markedRows = pts.filter(function (p) { return p.mark; }).map(function (p) { return p.line; });
    if (!dates || pts.length < 2) return info;

    var rd = readDays(pts.map(function (p) { return p.raw; })), flat = rd.days.length - 1 - rd.up - rd.down - rd.bad, some = flat > 0.1 * (rd.days.length - 1);
    if (rd.bad) info.unread = { n: rd.bad, eg: String(pts[rd.firstBad].raw || '') };
    // Rows that share a month, a quarter or a year aren't several trades on one day: their dates just don't say enough.
    else if (some && pts.every(function (p) { return NO_DAY.test(String(p.raw).trim()); })) info.unread = { n: pts.length, eg: String(pts[0].raw), why: 'shared' };
    if (info.unread) {
      if (info.unread.why !== 'shared') info.ppy = spacingOf(rd.days).ppy;
      if (rd.down && !rd.up) { info.values.reverse(); info.order = 'reversed'; } else if (rd.up && !rd.down) info.order = 'asc'; else if (rd.up) info.order = 'unsorted';
      return info;
    }
    // Months or weeks that come several times are several records, not trades to add up, and nothing says which is which.
    var met = {}, again = null, once = rd.days.filter(function (d) { if (met[d]) { again = again || d; return false; } return met[d] = true; }), wide = spacingOf(once);
    if (!perTrade && once.length > 3 && pts.length - once.length > 0.05 * pts.length && (wide.ppy !== 252 || rd.up && rd.down)) { info.hint = 'Your file has more than one return for the same date, such as ' + new Date(again).toISOString().slice(0, 10) + ', and we can\u2019t tell which belong together. Keep one record, or add a column that names the record of each row, and add the file again.'; return info; }
    if (pairs || listed || some || added) {
      if (rd.down && !rd.up) { pts.reverse(); rd.days = rd.days.slice().reverse(); }                 // same-day rows are newest first too
      var kind = analyzeInput(info.values).kind, day = byDay(pts, rd.days, kind === 'levels' || kind === 'cumulative' || kind === 'total' || info.basis === 'cum' || info.basis === 'cumpnl' || !!header && isValue(header[col] || ''));
      info.values = day.values; info.tradeLog = true; info.trades = pairs || listed ? pts.length : 0; info.rows = pts.length; info.ppy = 252; info.order = 'asc';
      info.from = new Date(day.from).toISOString().slice(0, 10); info.to = new Date(day.to).toISOString().slice(0, 10);
      return info;
    }
    var often = spacingOf(rd.days); info.ppy = often.ppy;
    if (rd.up && rd.down) { info.order = 'unsorted'; return info; }
    var days = rd.days;
    if (rd.down) { info.values.reverse(); days = days.slice().reverse(); info.order = 'reversed'; } else info.order = 'asc';
    var marks = pts.map(function (p) { return p.mark; }); if (rd.down) marks.reverse();
    days = leaveOpen(info, days);
    info.from = new Date(days[0]).toISOString().slice(0, 10);
    info.to = new Date(days[days.length - 1]).toISOString().slice(0, 10);
    info.next = new Date(days[1]).toISOString().slice(0, 10); info.spacing = often.days; info.days = days;
    if ((info.ppy === 12 || info.ppy === 4) && pts.every(function (p) { return NO_DAY.test(String(p.raw).trim()); })) {      // "Nov 2026" is all of November
      var month = function (d, n, day) { var x = new Date(d); return new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + n, day)).toISOString().slice(0, 10); }, back = info.ppy === 4 ? -2 : 0;
      info.from = month(days[0], back, 1); info.next = month(days[1], back, 1); info.to = month(days[days.length - 1], 1, 0); info.days = days.map(function (d) { return Date.parse(month(d, 1, 0)); });
    }
    info.marked = info.days.filter(function (d, i) { return marks[i]; });
    if (days.length > 4) {
      checkDates(info, days);
      info.weekends = info.ppy === 252 && days.filter(function (d) { return new Date(d).getUTCDay() % 6 === 0; }).length > 0.2 * days.length;
      if (info.basis === 'mtd' && info.ppy === 12 || info.basis === 'qtd' && info.ppy === 4) info.basis = null;      // the month so far, read at month end, is the month's return
    }
    return info;
  }

  function parseReturns(text) { return parseInput(text).values; }

  /** The date of each of these returns (2024-01-31), or undefined when the file didn't have them. */
  function datesFor(read, returns) { return read && read.days && read.days.length === returns.length ? read.days.map(function (d) { return new Date(d).toISOString().slice(0, 10); }) : undefined; }

  /** Is this typed date the first, or last, of the record? The day itself; for weekly returns within the week, for monthly ones within the month. */
  function fitsPeriod(typed, day, ppy) { var t = Date.parse(typed); return ppy === 252 ? t === day : ppy === 52 ? Math.abs(t - day) < 7 * DAY : new Date(t).toISOString().slice(0, 7) === new Date(day).toISOString().slice(0, 7); }

  /** The same check for returns that come with their days (ms, ascending) and the person's answers: { ppy, problem, stated }. */
  function checkDays(days, values, said) {
    var often = spacingOf(days), info = { values: values, ppy: often.ppy, spacing: often.days, basis: null, missing: 0, repeats: 0, gapAfter: null };
    checkDates(info, days); return { ppy: often.ppy, problem: dateProblem(info, said), stated: dayStatements(info, said), asked: dayQuestions(info), said: answered(info, said) };
  }
  /** What was read, with the days judged on the returns that are audited, so that the page and the server count the same. */
  function judged(read, returns) {
    if (!datesFor(read, returns) || returns.length < 5 || read.layout === 'fund-table') return read;
    var info = Object.assign({}, read, { values: returns, basis: null, missing: 0, repeats: 0, gapAfter: null, early: false, missingDays: null }); checkDates(info, read.days); return info;
  }

  // Screener: every numeric column is one candidate, except dates and a running row number. A repeated
  // name gets a suffix: merging two candidates would understate how many were tried. Rows come back oldest first;
  // `seen`, if given, is told the order found and which columns show percent signs.
  function parseCandidates(text, seen) {
    var t = toRows(text), cols = {}; seen = seen || {}; seen.order = null; seen.signed = {}; seen.dropped = []; seen.days = null;
    if (!t.rows.length) return cols;
    var parts = headAndData(t.rows, t.delim !== null), names = parts.names, data = parts.data, ncol = data.reduce(function (n, r) { return Math.max(n, r.length); }, 0);
    var found = findDates(data, parts.header, ncol), raw = found.raw;
    for (var c = 0; c < ncol; c++) {
      var cells = data.map(function (r) { return r[c]; }), filled = cells.filter(function (v) { return v !== undefined && !BLANK.test(v); });
      if (!filled.length || found.cols.indexOf(c) >= 0) continue;
      var euro = isEuro(cells), vals = cells.map(function (v) { return cleanNum(v, euro); });
      var share = vals.filter(isFinite).length / filled.length; if (share <= 0.8) { if (share > 0.5) seen.dropped.push([names && names[c] || 'Column ' + (c + 1), 'too many of its cells are not numbers']); continue; }
      if (names && ncol > 1 && /^(volume|vol|qty|quantity|trades?|count|# ?trades)$/i.test(names[c])) { seen.dropped.push([names[c], 'it is not a return']); continue; }
      // Whole numbers that only ever climb (or fall) are a row number or a timestamp, never returns.
      if (c === 0 && rowNumber(vals, names && names[c] || '')) continue;
      var name = (names && names[c]) || ('cfg_' + c), base = name, n = 2;
      while (Object.prototype.hasOwnProperty.call(cols, name)) name = base + ' (' + (n++) + ')';
      cols[name] = vals; seen.signed[name] = cells.some(function (v, i) { return hasPct(v) && isFinite(vals[i]); });
    }
    if (found.unread) seen.order = 'unread';
    if (raw && data.length > 1) {
      var rd = readDays(raw);
      seen.order = rd.bad ? 'unread' : rd.up && rd.down ? 'unsorted' : rd.down ? 'reversed' : 'asc';
      seen.monthly = !rd.bad && rd.gap >= 28 * DAY; if (!rd.bad && !(rd.up && rd.down)) { seen.days = rd.down ? rd.days.slice().reverse() : rd.days; seen.ppy = spacingOf(rd.days).ppy; }
      if (rd.down && !rd.up) Object.keys(cols).forEach(function (k) { cols[k].reverse(); });
    }
    return cols;
  }

  // Only the person knows whether their market was closed on the days without a row, and their account open on the days that look closed.
  // { closed, open }: what is asked, as { n: how many days, first: the first of them }, or null. An answer is that same thing, sent back. It counts
  // only while the question is still exactly the same: another column or another file asks again.
  function dayQuestions(info) {
    var q = function (n, l) { return n && l && l.length ? { n: n, first: new Date(l[0]).toISOString().slice(0, 10) } : null; };
    return { closed: info.unsure && info.ppy === 252 ? q(info.missing, info.missingDays) : null, open: q(info.extra, info.extraDays) };
  }
  function answered(info, said) {
    var ask = dayQuestions(info), same = function (k) { var a = said && said[k]; return !!ask[k] && !!a && a.n === ask[k].n && a.first === ask[k].first; };
    return { closed: same('closed') && !tooManyClosed(info), open: same('open') };
  }
  // More days than the holidays of any market could explain, on top of the ones its own calendar already allows. Of 71 exchanges the most were
  // 32 in one year (Athens, shut for five weeks in 2015), 82 in five and 154 in ten (Tel Aviv).
  function tooManyClosed(info) { return info.missing > 18 + 15 * (info.years || 0); }
  function longDay(d) { return new Date(d).toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }); }
  function extraDays(info) {
    var one = info.extra === 1, n = info.extra.toLocaleString('en-US');
    return 'Your file has a return on ' + (one ? 'a day when its market looks closed: ' : n + ' days when its market looks closed, such as ') + longDay(info.extraDays[0]) + '. Was your account open ' + (one ? 'that day? If not, correct the date, or remove that row if it was copied.' : 'on those days? If not, correct the dates, or remove those rows if they were copied.');
  }
  /** What the file shows about its days, and what the person answered, for whoever reads the report. `you`: said to the person, not to a reader. */
  function dayStatements(info, said, you) {
    var ok = answered(info, said), o = [], n = function (k, w) { return k.toLocaleString('en-US') + ' ' + w + (k === 1 ? '' : 's'); };
    var max = you ? 10 : 60, list = function (l, week) { return l.slice(0, max).map(function (d) { return new Date(d).toLocaleDateString('en-US', { weekday: week ? 'short' : undefined, year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }); }).join('; ') + (l.length > max ? '; and ' + (l.length - max).toLocaleString('en-US') + ' more' : ''); };
    if (ok.closed) {
      var ny = info.missingDays.filter(tradingDay).length;
      o.push('The file has no return on ' + n(info.missing, 'weekday') + (ny === info.missing ? ' when New York was open' : ny ? ', ' + ny.toLocaleString('en-US') + ' of them when New York was open' : '') + ', besides its usual holidays: ' + list(info.missingDays) + '. ' + (you ? 'You told us that your' : 'The issuer says its') + ' market was closed then.'
        + (info.missing > 3 + 12 * info.years ? ' That is a high number: of 71 exchanges we compared, about 9 in 10 have fewer such days over as long a period.' : ''));      // from their real calendars, for half a year to 15 years
    }
    if (ok.open) o.push('The file has a return on ' + n(info.extra, 'day') + ' when its market looks closed: ' + list(info.extraDays, true) + '. ' + (you ? 'You told us that your' : 'The issuer says the') + ' account was open then.');
    return o;
  }
  // The one thing to fix first in the dates, or ''. A signed report is refused while this says anything. `said`: the person's answers.
  function dateProblem(info, said) {
    var unit = { 252: 'trading day', 52: 'week', 12: 'month', 4: 'quarter' }[info.ppy], many = function (n, w) { return n.toLocaleString('en-US') + ' ' + w + (n === 1 ? '' : 's'); };
    if (info.unread && info.unread.why === 'shared') return 'Several rows have the same date (such as \u201c' + info.unread.eg + '\u201d), so the dates don\u2019t show how often your returns are measured. Give each row its full date. Until then, check that the oldest row is first.';
    if (info.unread) return 'We could not read ' + (info.unread.n === 1 ? 'one of your dates' : info.unread.n + ' of your dates') + (info.unread.eg ? ' (\u201c' + info.unread.eg + '\u201d)' : '') + '. Correct ' + (info.unread.n === 1 ? 'it' : 'them')
      + ' (2024-01-31 always works) and run it again. Until then, check that the return frequency is right and that the oldest row is first.';
    if (info.old) return many(info.old, 'date') + (info.old === 1 ? ' is' : ' are') + ' before 1900. Correct the dates, and run it again.';
    if (info.future) return many(info.future, 'date') + (info.future === 1 ? ' is' : ' are') + ' in the future. Check the dates, and leave out any projected returns.';
    var ask = dayQuestions(info), ok = answered(info, said), one = info.missing === 1, more = ask.open && !ok.open ? ' ' + extraDays(info) : '', better = ' can make a record look better than it was.';
    if (info.early) return 'About ' + many(info.missing, 'trading day') + (one ? ' is' : ' are') + ' missing, most of them before 1986. Add the missing returns, or enter 0 for any day with no trading. Leaving days out' + better + more;
    if (ask.closed && tooManyClosed(info)) return 'Your file has no row for ' + many(info.missing, 'weekday') + ', the first after ' + info.gapAfter + '. That is more than the holidays of any market we know. Add the missing returns, or enter 0 for any day with no trading. Leaving days out' + better + more;
    if (ask.closed && !ok.closed) return 'Your file has no row for ' + many(info.missing, 'weekday') + (one ? ', after ' : ', the first after ') + info.gapAfter + '. Was your market closed ' + (one ? 'that day' : 'on those days') + '? If not, add the missing return'
      + (one ? '' : 's') + ': leaving days out' + better + more;
    if (info.missing && !ask.closed) return many(info.missing, unit) + (one ? ' is' : ' are') + ' missing'
      + (info.gapAfter ? (one ? ' after ' : ', starting after ') + info.gapAfter : ' from the middle of your record') + '. Add the missing returns, or enter 0 for any ' + unit
      + ' with no trading. Leaving periods out' + better + more;
    if (more) return more.slice(1);
    if (info.repeats) return many(info.repeats, unit) + (info.repeats === 1 ? ' appears' : ' appear') + ' more than once. Keep one return for each ' + unit + '.';
    if (info.spacing) return 'Your dates are ' + (info.spacing >= 360 && info.spacing <= 370 ? 'yearly' : 'about ' + many(info.spacing, 'day') + ' apart')
      + '. This test needs one return per day, week, month or quarter, so the yearly figures below will be wrong.';
    if (info.ppy === 4) return 'Your dates are quarterly. A Verified Report needs one return per day, week or month.';
    return '';
  }

  // Are these returns, or balances / a growth curve / a running total / money amounts / whole percents?
  function analyzeInput(v){
    var n=v.length; if(n<3) return {kind:'ok'};
    var pos=0, absv=[], mn=Infinity, m=0, size=0, i;
    for(i=0;i<n;i++){ if(v[i]>0) pos++; if(v[i]) absv.push(Math.abs(v[i])); if(v[i]<mn) mn=v[i]; m+=v[i]/n; size+=Math.abs(v[i])/n; }
    absv.sort(function(a,b){ return a-b; });
    var med = absv[Math.floor(absv.length/2)] || 0, posFrac = pos/n, dev=0, turn=0, steps=[];
    for(i=0;i<n;i++){ dev+=(v[i]-m)*(v[i]-m); if(i){ steps.push(Math.abs(v[i]-v[i-1])); turn+=(v[i]-v[i-1])*(v[i]-v[i-1]); } }
    // A balance or a running total starts each period where the last one ended, so its steps are small beside its
    // range. `loose` counts how far a series is from that: a few units for any such curve, about n for real returns.
    var loose = dev>0 ? n*turn/dev/2 : n, free = n>=30 && loose>25;      // free: a fund that gains every month, not a curve
    // 1.004 for a gain of 0.4%, or 100.4: every value sits near 1 or 100, and none depends on the one before.
    if(free && posFrac >= 0.98 && (Math.abs(med-1) <= 0.02 || Math.abs(med-100) <= 2)) return {kind:'factor', base: med > 50 ? 100 : 1};
    if(!free && posFrac >= 0.98 && med > 1.5) return {kind:'levels'};                                // account balances / prices
    if(!free && posFrac >= 0.99 && med >= 0.5 && med <= 1.8 && mn > 0.2) return {kind:'cumulative'};  // growth-of-$1 / cumulative return curve
    steps.sort(function(a,b){ return a-b; });
    if(n>=30 && loose<(n>=200?25:14) && size>=0.02 && (n>=200 || Math.abs(v[0])<=5*steps[Math.floor(steps.length/2)])) return {kind:'total'};   // a return added up since the start
    if(med > 5) return {kind:'dollar'};                                                      // absolute $ profit/loss amounts
    if(med > 0.2) return {kind:'bigpct'};                                                    // returns typed as whole percents
    return {kind:'ok'};
  }

  /** Do these numbers start afresh each January, each quarter, each month or with a fiscal year, and add up in between, as \u201cYTD\u201d does? Whatever the heading says: each way of adding up is measured against
   *  ordinary returns, in which one month may also lean on the last. days: the day of each, ascending. -> 'January', 'quarter', 'month', or the month a fiscal year begins in; '' when nothing speaks for it.
   *  `many`: one column among many, where chance has as many tries. Of 1,000 ordinary records fewer than one is taken for a total; see check_audit13.mjs. */
  var MONTH_NAMES = 'January February March April May June July August September October November December'.split(' ');
  function startsAgain(v, days, ppy, many) {
    var n = v.length, m = n - 1, a = 0, b = 0, c = 0, x = 0, y = 0, i, best = { g: 0 }; if (n < 12 || !days || days.length !== n || !v.every(isFinite) || !days.every(isFinite)) return '';
    var at = (ppy === 12 ? monthsOf(days) : days.map(function (d) { var t = new Date(d); return t.getUTCFullYear() * 12 + t.getUTCMonth(); }));
    for (i = 1; i < n; i++) { x += v[i - 1] / m; y += v[i] / m; } for (i = 1; i < n; i++) { a += (v[i - 1] - x) * (v[i - 1] - x); b += (v[i - 1] - x) * (v[i] - y); c += (v[i] - y) * (v[i] - y); }
    var plain = a ? c - b * b / a : 0, test = function (name, part) { var s = 0, q = 0, r = 0, e; for (i = 1; i < n; i++) { e = part(at[i]) !== part(at[i - 1]) ? (r++, v[i]) : v[i] - v[i - 1]; s += e; q += e * e; } var left = q - s * s / m, g = plain > 0 ? m / 2 * Math.log(plain / Math.max(left, 1e-12 * plain)) : 0; if (r && r < m && g > best.g) best = { g: g, name: name }; };
    for (var k = 0; k < 12; k++) if (ppy !== 4 || k % 3 === 0) test(MONTH_NAMES[k], function (z) { return Math.floor((z - k) / 12); });
    if (ppy !== 4) for (k = 0; k < 3; k++) test('quarter', function (z) { return Math.floor((z - k) / 3); }); if (ppy !== 4 && ppy !== 12) test('month', function (z) { return z; });
    return best.g > (many ? 14 : n < 48 ? 5 : n < 72 ? 4 : 3) ? best.name : '';
  }
  /** What the person is asked about such a column, in the words of each tool. */
  function againText(name, each) { return 'The numbers' + (name ? ' under \u201c' + name + '\u201d' : '') + ' look like a running total that starts again each ' + each + ', not the return of each period.'; }
  function againNote(name, each) { return againText(name, each) + ' The issuer says that each number is the return of its own period.'; }

  /** Growth factors to returns: 1.004 is 0.004, and 100.4 is 0.004. */
  function factorToReturns(v) { var b = analyzeInput(v).base || 1; return v.map(function (x) { return x / b - 1; }); }

  // What a running total may mean: 'level' (1.05 times the start), 'decimal' (0.05 is up 5%), 'percent' (5 is up 5%).
  // More than one: the numbers alone can't settle it, so ask. `signed`: the cells carry percent signs.
  function totalUnits(v, signed, always) {
    var lo = Infinity, hi = 0; v.forEach(function (x) { lo = Math.min(lo, x); hi = Math.max(hi, Math.abs(x)); });
    var near = v[0] > 0 && [1, 100].some(function (b) { return Math.abs(v[0] / b - 1) <= 0.2; }) && lo > v[0] / 5;
    if (v[0] === 1 && lo > 0 || v[0] === 100 && lo > 20) return ['level'];
    var out = near || lo > 5 || always && lo > 0 ? ['level'] : [];
    if (signed || hi <= 1) return lo > -1 ? out.concat('decimal') : out;
    if (lo > -1 && hi <= 50) out.push('decimal');
    return lo > -100 ? out.concat('percent') : out;
  }
  // `whole`: a record that begins with its first period keeps that period, whose return is the total so far. A total
  // that starts at 0, or far above anything one period earned, began earlier: its first row is only where we start.
  function totalToReturns(v, unit, whole) {
    var w = v.map(function (x) { return unit === 'level' ? x : unit === 'percent' ? 1 + x / 100 : 1 + x; });
    var out = w.slice(1).map(function (x, i) { return w[i] > 0 ? x / w[i] - 1 : NaN; });
    var size = out.map(Math.abs).sort(function (a, b) { return a - b; })[Math.floor(out.length / 2)], first = w[0] - 1;
    return whole && unit !== 'level' && first && Math.abs(first) <= 8 * size ? [Number(first.toPrecision(12))].concat(out) : out;
  }

  /** Could these be percents written without a sign? Their size says so: typically above 20% a period, or more than 100% of gain or movement a year. */
  /** `any`: whatever else they look like. */
  function looksPercent(v, ppy, any) {
    var kind = analyzeInput(v).kind, n = v.length, m = 0, s = 0; if (kind === 'bigpct') return true; if (kind !== 'ok' && !any || n < 3) return false;
    v.forEach(function (x) { m += x / n; }); v.forEach(function (x) { s += (x - m) * (x - m) / n; }); return m * ppy > 1 || Math.sqrt(s * ppy) > 0.6 || v.some(function (x) { return x <= -0.5; });
  }
  /** A question to settle before a report: '' when it is. `units`: 'percent' or 'decimal', the person's answer, or 'signed' when the file's own cells or heading say percent. */
  function unitsProblem(o) { return (o.from || 'returns') !== 'returns' || o.units || !o.values || !looksPercent(o.values, o.ppy) ? '' : 'Your returns have no percent sign, and they look like percents. Say whether 0.5 means 0.5% or 50%, and run the audit again before issuing.'; }

  // What must happen before this file's column can be audited: { kind, values, units }. Values under a heading with a
  // percent sign ("Return %") become decimals, unless that would leave less than 1% of movement a year.
  function prepare(info, ppy) {
    var v = info.values, b = info.basis, sizes = v.filter(Boolean).map(Math.abs).sort(function (x, y) { return x - y; }), mid = sizes[Math.floor(sizes.length / 2)] || 0;      // days without a trade say nothing about the unit
    var by = info.points ? 10000 : info.percent && (b === 'cum' || mid * (ppy || 252) >= 1) ? 100 : 1, scale = by > 1; if (scale) v = v.map(function (x) { return Number((x / by).toPrecision(15)); });
    var kind = info.money && !info.converted ? 'dollar' : b === 'cum' ? 'total' : b || analyzeInput(v).kind;
    var curve = (kind === 'cumulative' || kind === 'levels') && !/close|price|equity|balance|\bnav\b|value|index/i.test(info.column || '') && v.reduce(function (a, x) { return Math.max(a, x); }, 0) < 1000;      // nothing says it is a balance
    if ((kind === 'ok' || kind === 'bigpct') && !b) kind = info.signed || scale || info.converted || info.decimal ? 'ok' : info.inPercent || looksPercent(v, ppy || 252) ? 'bigpct' : 'ok';
    return { kind: curve ? 'total' : kind, values: v, scaled: scale, by: by, units: kind === 'total' || curve ? totalUnits(v, info.signed || scale, curve) : [], again: !b && !info.converted && kind !== 'levels' && kind !== 'cumulative' && kind !== 'factor' && info.order !== 'unsorted' && !info.tradeLog ? startsAgain(v, info.days, info.ppy) : '' };
  }

  // What is known about the text in a box: how it was read, the frequency the person chose, the column, the file it came from. All of it
  // belongs to that text. Converting the numbers keeps it; any other change drops it.
  function memory() {
    var m = { text: '', read: null, freq: null, sure: false, col: null, who: null, start: null, more: {}, file: null, seen: false, said: {}, flows: null, figures: false, large: false, own: false }, next = null, mine = false, wrote = null;      // wrote: the frequency the page last put in the list
    function at(text) {
      if (m.text !== text) m = { text: text, read: null, freq: null, sure: false, col: null, who: null, start: null, more: {}, file: next && next.text === text ? next : null, seen: false, said: {}, flows: null, figures: false, large: false, own: false };
      return m;
    }
    // Rows without a date that the person calls figures about the record: no return is missing.
    function figures(r, k) { (r.unused || []).forEach(function (u) { if (!u.may) return; u.stop = !k.figures; u.figure = k.figures; u.why = k.figures ? 'you told us it is a figure about the record' : 'a row without a date we can read'; }); return r; }
    return {
      at: at,
      figures: function (text, yes) { at(text).figures = yes; },
      // A file starts afresh, also the same one again. So does another column: answers given for the old one say nothing about it.
      loaded: function (text, file) { next = Object.assign({}, file, { text: text }); m.text = null; return at(text); },
      column: function (text, col) { var k = at(text); k.col = col; k.said = {}; k.sure = false; k.large = false; k.own = false; k.flows = null; k.seen = false; },
      name: function (text, who) { this.column(text, null); at(text).who = who; },
      // `when`: the column of dates, `count`: 'count' or 'id'. The names of the rows are asked afresh after either.
      settle: function (text, key, value) { var k = at(text), m = Object.assign({}, k.more); m[key] = value; this.column(text, k.col); k.more = m; k.who = null; },
      fiscal: function (text, start) { at(text).start = start; },
      // `left`: how many empty columns stand before the first one, so that a cell is named as the sheet names it.
      read: function (text) { var k = at(text); if (k.read) return figures(Object.assign({}, k.read, { values: parseInput(text).values }), k); var r = parseInput(text, k.col, k.who, k.start, k.more), left = k.file && k.file.left || 0; if (left) r.unused.forEach(function (u) { if (u.col !== undefined) u.col += left; }); r.unused = (r.unused || []).concat((k.file && k.file.rest || []).map(function (n) { return { sheet: true, text: n, why: 'another sheet with numbers' }; })); var tab = sheetNote(k.file && k.file.tab); if (tab.length && !(r.notes || []).some(function (n) { return n.text === tab[0].text; })) r.notes = (r.notes || []).concat(tab); return figures(r, k); },
      // The same record in another form. `later`: the first row was only the start, so the first return belongs to the next date.
      // `how`: 'balances', 'totals' (a running total of returns), or the account value that profits were put on. Nothing: only written another way.
      replace: function (from, text, read, later, how) {
        m = Object.assign({}, at(from), { source: at(from).source || from, text: text, sure: false, read: Object.assign({}, read, { basis: null, percent: false, points: false, signed: false, converted: how > 0 ? 'profits' : how || read.converted || true, start: how > 0 ? how : read.start }, later && read.next ? { from: read.next, days: (read.days || []).slice(1) } : {}) });
      },
      choose: function (text, freq) { var k = at(text); k.freq = freq || null; k.instead = null; mine = !!freq; },
      // Did the person set the list? A value the page put there belongs to the numbers it was worked out from, not to the next ones.
      mine: function () { return mine; },
      // Periods a year. `shown`: what the list shows when Run is pressed. That decides, unless the numbers have dates that say otherwise and the person
      // chose it for something else. `instead`: a choice the dates overruled, to be said. null: ask. Never daily unless something says so.
      frequency: function (text, read, shown) {
        var k = at(text); shown = Number(shown) || null; if (k.freq) return k.freq;
        if (!read.ppy) return shown;
        if (shown && shown !== read.ppy && (mine || shown !== wrote)) k.instead = shown; if (k.instead) mine = false;
        return wrote = read.ppy;
      },
      sample: function (text) { at(text).freq = wrote = 252; mine = false; }
    };
  }

  // The screener compares columns, so a balance or price column would win every
  // time. Convert what can be converted, say so, and refuse money amounts, which need an account size.
  // "S&P 500", "Benchmark", "Russell 2000 TR": a column with only a benchmark's name isn't one of the versions tried. "SPY" may be, beside other tickers.
  var BENCHMARK = /^(the )?(bench(mark)?|index|market|risk ?free|rf|s ?& ?p( ?500)?|sp ?500|nasdaq([ -]?100| composite)?|(msci )?(acwi|eafe)|msci( all country)? (world|em|emerging markets|usa)|russell ?[123],?000|dow( jones)?( industrial average)?|djia|ftse ?(100|all[ -]share)|(bloomberg )?(barclays )?(us )?agg(regate)?( bond)?|t[ -]?bills?|vix|spx|spy|qqq)( index)?( (total|net|price))?( (return|ret)s?| tr| %| \(%\))*$/;
  function benchmarks(names) {
    var plain = function (n) { return n.toLowerCase().replace(/_/g, ' ').trim(); }, known = names.filter(function (n) { return BENCHMARK.test(plain(n)); }), rest = names.filter(function (n) { return known.indexOf(n) < 0; });
    if (rest.some(function (n) { return /^[A-Z]{2,5}$/.test(n.trim()); })) known = known.filter(function (n) { return !/^[A-Z]{2,5}$/.test(n.trim()); });
    return rest.length ? known : [];
  }

  function candidatesAsReturns(cols, seen) {
    var left = benchmarks(Object.keys(cols)), rest = {}; Object.keys(cols).forEach(function (n) { if (left.indexOf(n) < 0) rest[n] = cols[n]; });
    var r = toReturns(rest, seen); if (r.error) return r;
    (seen && seen.dropped || []).forEach(function (d) { r.note = 'We left out \u201c' + d[0] + '\u201d, because ' + d[1] + '.' + (r.note ? ' ' + r.note : ''); });
    if (!left.length) return r;
    r.note = 'We left out ' + left.map(function (n) { return '\u201c' + n + '\u201d'; }).join(' and ') + ', because ' + (left.length === 1 ? 'it is a benchmark' : 'they are benchmarks') + ' and not a version you tried. If you did try ' + (left.length === 1 ? 'it, give the column' : 'them, give the columns') + ' another name.' + (r.note ? ' ' + r.note : '');
    return r;
  }
  function toReturns(cols, seen) {
    var out = {}, done = {}, levels = 0, totals = 0, money = 0, big = 0, names = Object.keys(cols), error = '', signed = seen && seen.signed || {}, order = seen && seen.order, given = cols;
    if (names.some(function (n) { return BPS.test(n.toLowerCase()) && !signed[n]; })) { cols = Object.assign({}, cols); signed = Object.assign({}, signed); names.forEach(function (n) { if (BPS.test(n.toLowerCase()) && !signed[n]) { cols[n] = cols[n].map(function (x) { return x / 10000; }); signed[n] = true; } }); }
    var fail = function (e) { return { cols: given, note: '', error: e }; };
    names.forEach(function (n) {
      var v = cols[n], nums = v.filter(isFinite), b = basisOf(n) === 'mtd' && seen && seen.monthly ? null : basisOf(n), kind = b === 'cum' ? 'total' : b ? 'todate' : analyzeInput(nums).kind;
      if (kind === 'todate') error = error || 'The column \u201c' + n + '\u201d is a running total. Leave it out, or replace it with each period\u2019s own return.';
      else if (!b && seen && seen.days && seen.days.length === v.length && kind !== 'levels' && kind !== 'cumulative' && startsAgain(v, seen.days, seen.ppy, true)) error = error || 'The column \u201c' + n + '\u201d looks like a running total that starts again each ' + startsAgain(v, seen.days, seen.ppy, true) + '. Leave it out, or replace it with each period\u2019s own return.';
      else if (kind === 'total') {
        var units = totalUnits(nums, signed[n] || /%|percent/i.test(n));
        if (units.length !== 1) error = error || 'The column \u201c' + n + '\u201d looks like a return added up since the start. Replace it with each period\u2019s own return.';
        else { totals++; done[n] = 1; out[n] = totalToReturns(!signed[n] && /%|percent/i.test(n) ? v.map(function (x) { return x / 100; }) : v, units[0]); }
      } else if (kind === 'factor') error = error || 'The column \u201c' + n + '\u201d looks like growth factors, such as 1.004 for a gain of 0.4%. Subtract 1 from each value (if they are near 100, divide by 100 first), and add the file again. If 1.004 means 1.004%, add percent signs.';
      else if (kind === 'levels' || kind === 'cumulative') { levels++; done[n] = 1; out[n] = totalToReturns(v, 'level'); }      // rows stay aligned
      else { out[n] = v; if (kind === 'dollar') money++; if (kind === 'bigpct') big++; }
    });
    if (error) return fail(error);
    if (money) return fail('These look like profit and loss in money, not returns. Divide each amount by the account value at the time, and paste the results.');
    var changed = levels + totals;
    if (changed && (order === 'unsorted' || order === 'unread')) return fail((order === 'unread' ? 'We could not read some of your dates' : 'The dates are not in order') + ', and your columns hold balances or running totals. Turning those into returns depends on the order of the rows. Sort your file by date and run it again.');
    if (changed && changed < names.length) names.forEach(function (n) { if (out[n] === cols[n]) out[n] = cols[n].slice(1); });
    if (big > names.length / 2) names.forEach(function (n) { if (!done[n]) out[n] = out[n].map(function (x) { return x / 100; }); });
    var what = totals ? levels ? 'balances or running totals' : 'returns added up since the start' : 'balances or prices';
    return { cols: out, error: '', note: changed ? (changed === names.length ? 'Your columns hold ' + what : changed + ' of your columns hold ' + what)
      + ', so we converted ' + (changed === 1 ? 'it' : 'them') + ' to the percent change each period first.' + (levels ? ' Deposits and withdrawals count as gains and losses.' : '') + (order === 'reversed' ? ' Your file lists the newest first, so we put it in date order.' : '') : big > names.length / 2 ? 'We read your numbers as percents (0.4 means 0.4%).' : '' };
  }

  // Workbook -> { csv, sheet, others }. Excel cells carry two values: the number, and the text shown after
  // formatting. Take the number ("2%" on screen may be 0.0189) and write dates so they can't be misread.
  // `candidates` is for the screener, which wants the sheet with the most columns to compare. `signs` keeps the sign of a currency other
  // than the dollar: "€200000" where the cell shows € 200,000.
  var CODES = { 'C$': 'CAD', 'CA$': 'CAD', 'A$': 'AUD', 'AU$': 'AUD', 'NZ$': 'NZD', 'HK$': 'HKD', 'S$': 'SGD', 'R$': 'BRL', 'NT$': 'TWD', 'MX$': 'MXN' }, SIGNS = { '\u00A3': 'GBP', '\u20AC': 'EUR', '\u00A5': 'JPY', '\u20B9': 'INR', '\u20A9': 'KRW', '\u20BD': 'RUB', '\u20BA': 'TRY', '\u20AB': 'VND', '\u0E3F': 'THB', '\u20AA': 'ILS', '\u20B1': 'PHP', '\u20A6': 'NGN' }, WORDS = { 'z\u0142': 'PLN', 'K\u010d': 'CZK', Ft: 'HUF', Rp: 'IDR', RM: 'MYR', Fr: 'CHF' };
  function currency(z) {
    z = String(z || '').split(';')[0]; var m = /\[\$([^\]-]*)/.exec(z), t = (m ? m[1] + ' ' : '') + z.replace(/\[[^\]]*\]/g, ' ').replace(/[_*]./g, ' ').replace(/[\\"]/g, ''), q;
    if ((q = /[\u00A3\u20AC\u00A5\u20B9\u20A9\u20BD\u20BA\u20AB\u0E3F\u20AA\u20B1\u20A6]/.exec(t))) return SIGNS[q[0]] || q[0]; if ((q = /(?:^|[^A-Z])((?:CA?|AU?|NZ|HK|S|R|NT|MX)\$)/.exec(t))) return CODES[q[1]] || q[1];
    q = /\b(?!USD?\b|MM?\b|K\b|BN?\b|T\b)([A-Z]{3})\b/.exec(t.replace(/\b(GENERAL|YYY|MMM|DDD|HHH|SSS)\b/gi, ' ')) || /(?:^|[^A-Za-z])(z\u0142|kr|K\u010d|Ft|lei|Rp|RM|Fr)(?![A-Za-z])/.exec(t); return q ? WORDS[q[1]] || q[1] : '';
  }
  // One number in a cell merged down several rows: an amount for all of them together, or the same for each? A date, a rate, a year or an
  // account number is the same for each. An amount could be either, so its rows get words that no reader takes for a number.
  function shared(ws, XLSX, m, top) {
    if (top.t === 's' ? !isFinite(cleanNum(top.v)) || /%/.test(top.v) : top.t !== 'n' || typeof top.v !== 'number' || /%/.test(String(top.z || '')) || top.z && XLSX.SSF.is_date(String(top.z))) return false; var any = false;
    for (var r = m.s.r - 1; r >= 0; r--) {      // the nearest heading above it that says what the column holds
      var x = ws[XLSX.utils.encode_cell({ r: r, c: m.s.c })], h = x && x.t === 's' ? String(x.v) : ''; if (!/[a-z]/i.test(h)) continue; any = true;
      if (/\brates?\b|%|percent|\bpct\b|\bbps\b|discount/i.test(h)) return false; if (/value|balance|asset|amount|\bfees?\b|charge|cash|bond|equity|exclu|flat|retainer|minimum|maximum|smallest|largest|total|\baum\b|\$/i.test(h)) return true;
      if (/\b(year|month|quarter|date)\b|period|open|clos|since|effective|account|acct|client|household|family|relationship|custod|group|number|cusip|symbol|\bno\b|\bids?\b|#/i.test(h)) return false;
    }
    return any || !(top.v % 1 === 0 && top.v > 1899 && top.v < 2101);
  }
  /** Records with a sheet for each year. Sheets go together when each holds one year and their returns stand under the same heading; "Returns" and "Return" are the same, and a further column or a line above the headings doesn\u2019t
   *  keep a sheet out. Where the headings say different things about fees, each kind is one record of its own. Every other sheet is listed in `out` with what sets it apart. sheets: [{name, csv}]
   *  -> [{name, names, csv, out: [{name, why, head}], heads: [{head, names}], above: [{name, text}]}], with the years in order. */
  function joins(sheets) {
    var line = function (c) { return c.map(function (x) { return /[",\n]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x; }).join(','); }, plain = function (h) { return h.toLowerCase().replace(/[()%]/g, ' ').replace(/\s+/g, ' ').trim().replace(/(\w{3})s\b/g, '$1'); }, bare = function (h) { return plain(h).replace(/\b(net|gros|gross|of|before|after|fee)\b/g, ' ').replace(/\s+/g, ' ').trim(); };
    var all = (sheets || []).map(function (s) {
      var o = { name: s.name, why: 'apart', above: [] }, rows = s.csv.split('\n').map(function (x) { return (toRows(x.replace(/\r$/, '')).rows[0] || []).map(function (c) { return String(c).trim(); }); }).filter(function (r) { return r.some(Boolean); }), at = rows.findIndex(function (r) { return r.filter(Boolean).length > 1; }); if (s.off) { o.why = 'hidden'; return o; } if (s.tucked) { o.why = 'rows'; return o; }
      if (at < 0 || at > 5 || !/[a-z]/i.test(rows[at].join(''))) return o; o.cells = rows[at]; o.rows = rows.slice(at + 1); if (!o.rows.length) return o; o.above = rows.slice(0, at).map(function (r) { return { name: s.name, text: r.filter(Boolean).join(' ') }; });
      var months = o.cells.some(monthOf), fit = function (c) { return looksLikeDate(c) || yearOf(c) && months; }, cols = o.cells.map(function (_, k) { return k; }), share = function (k) { return o.rows.filter(function (r) { return fit(r[k] || ''); }).length; }, d = cols.reduce(function (b, k) { return share(k) > share(b) ? k : b; }, 0); if (share(d) < o.rows.length) { if (share(d) > o.rows.length / 2) o.why = 'undated'; return o; }
      var y = o.rows.map(function (r) { return (/(19|20)\d\d/.exec(r[d]) || [''])[0]; }); if (!y[0] || y.some(function (x) { return x !== y[0]; })) { o.why = 'years'; return o; }
      var r = parseInput(rows.slice(at).map(line).join('\n') + '\n'); o.head = r.col == null || r.table ? o.cells.map(plain).join('|') : o.cells[r.col] || ''; o.wide = r.col == null || !!r.table; if (!r.values.length) return o; o.y = y[0]; o.keys = o.cells.map(plain); o.why = unreal(s.name) ? 'name' : ''; return o;
    }), fit = all.filter(function (o) { return !o.why; }), groups = [], fees = function (h) { return /\bnet\b|\bafter\b/i.test(h) ? 'net' : /\bgross\b|\bbefore\b/i.test(h) ? 'gross' : ''; }, put = function (key, l) { if (l.length > 1 && !l.some(function (o, i) { return l.some(function (p, k) { return k < i && p.y === o.y; }); }) && !groups.some(function (g) { return g.length === l.length && g.every(function (o) { return l.indexOf(o) >= 0; }); })) groups.push(l); };
    if (fit.some(function (o) { return !o.wide && new Set(o.keys).size < o.keys.length; })) return [];
    var by = function (f) { var k = {}; fit.forEach(function (o) { var h = o.wide ? o.head : f(o.head); (k[h] = k[h] || []).push(o); }); return Object.keys(k).map(function (h) { return k[h]; }); };
    by(plain).forEach(function (l) { put('', l); }); by(bare).forEach(function (l) { var f = l.map(function (o) { return fees(o.head); }); if (f.indexOf('net') < 0 || f.indexOf('gross') < 0) put('', l); });
    var mixed = function (l) { return new Set(l.map(function (o) { return plain(o.head); })).size > 1; }; return groups.sort(function (a, b) { return mixed(a) - mixed(b) || b.length - a.length; }).map(function (l) {
      l = l.slice().sort(function (a, b) { return a.y - b.y; }); var one = plain(l[0].head), heads = [], keys = l[0].keys.slice(), names = l[0].cells.slice(), mine = function (o) { return o.keys.map(function (k, i) { return o.wide || k !== plain(o.head) ? k : one; }); };
      l.forEach(function (o) { mine(o).forEach(function (k, i) { if (keys.indexOf(k) < 0) { keys.push(k); names.push(o.cells[i]); } }); if (o.wide) return; var h = heads.filter(function (x) { return plain(x.head) === plain(o.head); })[0]; if (h) h.names.push(o.name); else heads.push({ head: o.head, names: [o.name] }); });
      return { name: 'One record, in ' + l.length + ' sheets', names: l.map(function (o) { return o.name; }), heads: heads, above: flat(l.map(function (o) { return o.above; })), out: all.filter(function (o) { return l.indexOf(o) < 0; }).map(function (o) { return { name: o.name, why: o.why || (l.some(function (p) { return p.y === o.y; }) ? 'twice' : 'head'), head: o.why || o.wide ? undefined : o.head }; }),
        csv: [names].concat(flat(l.map(function (o) { var k = mine(o); return o.rows.map(function (r) { return keys.map(function (x) { var i = k.indexOf(x); return i < 0 ? '' : r[i] || ''; }); }); }))).map(line).join('\n') + '\n' };
    });
  }
  /** The one record all of these sheets make, or null. */
  function oneRecord(sheets) { var l = joins(sheets); return l.length === 1 && !l[0].out.length ? l[0] : null; }
  var APART = { hidden: 'it is hidden in Excel', rows: 'it has rows hidden in Excel', undated: 'it has rows without a date', years: 'it covers more than one year', twice: 'another sheet has the same year', name: 'its name sets it apart', apart: '' };
  /** What the joined sheets say, and which sheets with numbers were left out and why. said: {joined: [name], heads, above, out}. */
  function joinNote(said) {
    var q = function (x) { return '\u201c' + x + '\u201d'; }, and = function (l) { return l.length > 1 ? l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1] : l[0]; }, out = said.out || [], t = [], h = said.heads || [];
    if (h.length > 1) t.push('Their returns don\u2019t all stand under the same heading: ' + h.map(function (x) { return q(x.head) + ' on ' + and(x.names.length > 3 ? [x.names.length + ' sheets'] : x.names.map(q)); }).join(', ') + '.');
    var group = function (l, key) { var o = [], k = {}; l.forEach(function (x) { var w = key(x); if (!k[w]) o.push(k[w] = { x: x, n: [] }); k[w].n.push(x.name); }); return o; }, some = function (n) { return and(n.length > 6 ? n.slice(0, 5).map(q).concat([(n.length - 5) + ' more']) : n.map(q)); }, up = group(said.above || [], function (x) { return x.text; });
    up.slice(0, 4).forEach(function (g) { t.push('Above the returns on ' + some(g.n) + ' the file says: ' + quoteIt(g.x.text)); }); if (up.length > 4) t.push((up.length - 4) + ' more such lines aren\u2019t quoted.');
    if (out.length) t.push((out.length === 1 ? 'One sheet with numbers isn\u2019t in this record: ' : out.length + ' sheets with numbers aren\u2019t in this record: ') + group(out, function (o) { return o.why + '|' + (o.head || ''); }).map(function (g) { var w = APART[g.x.why] || '', m = g.n.length > 1; return some(g.n) + (w || g.x.head ? ' (' + (g.x.why === 'head' ? (m ? 'their' : 'its') + ' returns are headed ' + q(g.x.head) : m ? w.replace(/^it is /, 'they are ').replace(/^it has/, 'they have').replace(/^it covers/, 'they cover').replace(/^its name sets it/, 'their names set them') : w) + ')' : ''); }).join('; ') + '.');
    return t.join(' ');
  }
  /** Words of the file in quotes, as the end of a sentence: no second full stop after one of its own. */
  function quoteIt(t) { t = String(t).trim(); return '\u201c' + t + '\u201d' + (/[.!?\u2026]$/.test(t) ? '' : '.'); }
  function readWorkbook(XLSX, wb, candidates, signs) {
    var shift = wb.Workbook && wb.Workbook.WBProps && wb.Workbook.WBProps.date1904 ? 1462 : 0;
    var two = function (n) { return (n < 10 ? '0' : '') + n; };
    var stale = {}, tucked = {}, hid = {}, cols0 = {}, sheets = wb.SheetNames.map(function (name, i) {
      var ws = wb.Sheets[name];
      if (ws['!rows'] && ws['!ref']) { var box = XLSX.utils.decode_range(ws['!ref']); ws['!rows'].forEach(function (h, q) { if (!h || !h.hidden) return; for (var c = box.s.c; c <= box.e.c; c++) { var x = ws[XLSX.utils.encode_cell({ r: q, c: c })]; if (x && x.v != null && String(x.v).trim()) { tucked[i] = (tucked[i] || 0) + 1; (hid[i] = hid[i] || []).push(q + 1); return; } } }); }      // rows hidden by hand or by a filter are still read, so the person is told
      if (ws['!cols'] && ws['!ref']) { var b2 = XLSX.utils.decode_range(ws['!ref']); ws['!cols'].forEach(function (h, c) { if (!h || !h.hidden || c < b2.s.c || c > b2.e.c) return; for (var q = b2.s.r; q <= b2.e.r; q++) { var x = ws[XLSX.utils.encode_cell({ r: q, c: c })]; if (x && x.v != null && String(x.v).trim()) { (cols0[i] = cols0[i] || []).push({ at: c - b2.s.c, name: XLSX.utils.encode_col(c), head: x.t === 's' ? String(x.v).trim() : '' }); return; } } }); }      // and hidden columns
      (ws['!merges'] || []).forEach(function (m) { if (m.e.r === m.s.r) return; var top = ws[XLSX.utils.encode_cell(m.s)]; if (top && shared(ws, XLSX, m, top)) { var w = String(top.v) + ' (one merged cell over ' + (m.e.r - m.s.r + 1) + ' rows)'; for (var k = m.s.r; k <= m.e.r; k++) ws[XLSX.utils.encode_cell({ r: k, c: m.s.c })] = { t: 's', v: w, w: w }; return; } if (top && m.s.c === m.e.c) for (var q = m.s.r + 1; q <= m.e.r; q++) ws[XLSX.utils.encode_cell({ r: q, c: m.s.c })] = Object.assign({}, top); });      // a name merged down several rows belongs to all of them
      Object.keys(ws).forEach(function (k) {
        var c = ws[k]; if (k[0] !== '!' && c && c.f && c.t === 'z') stale[i] = (stale[i] || 0) + 1;      // a formula that no one has opened in Excel yet has no value
        if (k[0] !== '!' && c && c.t === 's' && /[\r\n]/.test(c.v)) { c.v = String(c.v).replace(/\s*[\r\n]+\s*/g, ' '); c.w = c.v; }      // one line for each row of the sheet
        if (k[0] === '!' || !c || c.t !== 'n' || typeof c.v !== 'number') return;
        if (/^(?=.*0.*0.*0)0+([-\s]0+)*$/.test(String(c.z || '').replace(/[\\"]/g, ''))) { c.w = XLSX.SSF.format(String(c.z), c.v); return; }                       // an account number shown as 01234567
        if (c.z && XLSX.SSF.is_date(String(c.z))) {
          var d = c.v >= 1 ? XLSX.SSF.parse_date_code(c.v + shift) : null;
          if (d) c.w = d.y + '-' + two(d.m) + '-' + two(d.d) + (d.H || d.M ? ' ' + two(d.H) + ':' + two(d.M) : '');
        } else c.w = /%/.test(String(c.z || '').replace(/"[^"]*"/g, '')) ? Number((c.v * 100).toPrecision(15)) + '%' : String(c.v) + (signs && currency(c.z) ? ' (in ' + currency(c.z) + ')' : '');      // the sign settles what 0.0125 means
      });
      // Blank rows stay, as empty lines, and so do rows above the first one filled: a line here is a row of the sheet, which is how messages name it.
      var used = { r: -1, c: 0 }, box = ws['!ref'] && XLSX.utils.decode_range(ws['!ref']); Object.keys(ws).forEach(function (k) { if (k[0] === '!' || !ws[k] || ws[k].v == null) return; var a = XLSX.utils.decode_cell(k); used.r = Math.max(used.r, a.r); used.c = Math.max(used.c, a.c); });
      if (box) ws['!ref'] = XLSX.utils.encode_range({ s: { r: 0, c: box.s.c }, e: { r: Math.max(0, used.r), c: Math.max(box.s.c, used.c) } });      // formats alone can reach to the last row and column of Excel
      var csv = box && used.r >= 0 ? XLSX.utils.sheet_to_csv(ws, { blankrows: true }).replace(/^,+$/gm, '').replace(/\s+$/, '\n') : '', cols = {}, r = candidates ? null : parseInput(csv);
      if (candidates) cols = parseCandidates(csv);
      var names = Object.keys(cols), n = r ? r.values.length : names.length ? cols[names[0]].length : 0;
      return { name: name, csv: csv, n: n, i: i, hint: r && r.hint, left: box ? box.s.c : 0, long: n >= 12, width: names.length, rank: r ? Math.floor(r.rank) : 0, dated: !!(r && r.from), trades: !!(r && r.tradeLog), off: !!(wb.Workbook && wb.Workbook.Sheets && wb.Workbook.Sheets[i] && wb.Workbook.Sheets[i].Hidden),
        eg: r && n ? r.eg || (r.choices || []).filter(function (c) { return c.col === r.col; }).map(function (c) { return c.eg; })[0] || String(r.values[0]) : '', span: r && r.from ? r.from + ' to ' + r.to : '' };
    });
    // A cover or summary sheet often has a few numbers of its own, so the first sheet that parses isn't enough.
    var usable = sheets.filter(function (s) { return s.n >= 2; }).sort(function (a, b) {
      return b.long - a.long || !candidates && a.off - b.off || b.width - a.width || a.rank - b.rank || b.dated - a.dated || b.n - a.n || a.i - b.i;
    });
    // Several sheets with a whole record, such as gross and net: ask which. A sheet of balances beside one of returns is the same record again.
    var top = usable[0], full = candidates || !top ? [] : usable.filter(function (s) { return s === top || s.long && s.dated === top.dated && !s.off && s.trades === top.trades && s.rank < 20 && !(top.rank < 4 && s.rank > 3 && s.rank < 8); }).sort(function (a, b) { return a.i - b.i; });
    // A sheet for each year, the last one perhaps with a few months only: offered as one record. Headings that differ about fees make several of them, side by side.
    var some = !top || candidates ? [] : sheets.filter(function (s) { return s.n; }), many = joins(some.map(function (s) { return { name: s.name, csv: s.csv, off: s.off, tucked: !!hid[s.i] }; })).map(function (o) { o.all = parseInput(o.csv); return o; }).filter(function (o) { return o.all.from && !o.all.hint && o.all.values.length >= some.filter(function (s) { return o.names.indexOf(s.name) >= 0; }).reduce(function (n, s) { return n + s.n; }, 0); });
    many.forEach(function (o) { full = full.concat(some.filter(function (s) { return o.names.indexOf(s.name) >= 0 && full.indexOf(s) < 0; })); }); full.sort(function (a, b) { return a.i - b.i; });
    var ask = full.length > 1 ? full.map(function (s) { return { name: s.name, csv: s.csv, eg: s.eg, span: s.span, left: s.left, hidden: hid[s.i] || [], hiddenCols: cols0[s.i] || [], out: usable.filter(function (o) { return o !== s; }).map(function (o) { return { name: o.name, why: o.off ? 'hidden' : 'apart' }; }) }; }) : null;
    many.slice().reverse().forEach(function (o) { var of = full.filter(function (s) { return o.names.indexOf(s.name) >= 0; }); ask.unshift({ name: o.name, parts: o.names, heads: o.heads, above: o.above, out: o.out, csv: o.csv, eg: some.filter(function (s) { return s.name === o.names[0]; })[0].eg, span: o.all.from + ' to ' + o.all.to, left: 0, hidden: [], hiddenCols: flat(of.map(function (s) { return cols0[s.i] || []; })).filter(function (c, i, l) { return l.findIndex(function (x) { return x.at === c.at; }) === i; }) }); });
    var pick = usable[0] || sheets.filter(function (s) { return s.hint; })[0] || sheets.filter(function (s) { return s.csv.trim(); })[0];
    return { csv: pick ? pick.csv : '', sheet: pick ? pick.name : null, title: pick ? pick.name : '', others: usable.length > 1, ask: ask,
      out: pick && !candidates ? usable.filter(function (s) { return s !== pick; }).map(function (s) { return { name: s.name, why: s.off ? 'hidden' : 'apart' }; }) : [],
      rest: candidates ? [] : usable.filter(function (s) { return s !== pick && full.indexOf(s) < 0; }).map(function (s) { return s.name; }), left: pick && pick.left || 0, tucked: pick && tucked[pick.i] || 0, hidden: pick && hid[pick.i] || [], hiddenCols: pick && cols0[pick.i] || [],
      all: sheets.map(function (s, i) { return { name: s.name, csv: s.csv, hidden: !!(wb.Workbook && wb.Workbook.Sheets && wb.Workbook.Sheets[i] && wb.Workbook.Sheets[i].Hidden), stale: stale[i] || 0, tucked: tucked[i] || 0, hiddenCols: cols0[i] || [] }; }) };
  }

  /** How many rows hidden in Excel gave one of the numbers used. `hidden`: their rows, as readWorkbook gives them. */
  function hiddenUsed(info, hidden) { return hidden && info && info.lines ? hidden.filter(function (l) { return info.lines.indexOf(l) >= 0; }).length : 0; }

  /** The columns hidden in Excel that gave numbers used here: the one of the returns, or the months of a year table. */
  function hiddenCols(info, cols) { return (cols || []).filter(function (c) { return info && (info.table ? monthOf(c.head) : c.at === info.col); }); }
  /** The same in words. cols: as readWorkbook gives them. */
  function hiddenColsNote(cols) { return !cols.length ? '' : ' Column' + (cols.length > 1 ? 's ' : ' ') + cols.map(function (c) { return c.name + (c.head ? ' \u201c' + c.head + '\u201d' : ''); }).join(', ').replace(/, ([^,]*)$/, ' and $1') + (cols.length > 1 ? ' are hidden in Excel, and we used them.' : ' is hidden in Excel, and we used it.'); }
  // A value per unit falls when the fund pays something out.
  var UNIT = /\bnavs?\b|net asset value|\b(unit|share)s? (value|price)|price per (unit|share)|value per (unit|share)/i, PAYOUT = 'If the values leave out distributions that were paid, so do the returns.';
  // One sentence a person can check against their own file.
  function describe(info, ppy, converted, scaled, said) {
    var freq = { 252: 'daily', 52: 'weekly', 12: 'monthly', 4: 'quarterly' }, f = freq[ppy] && !info.spacing && (info.ppy !== 4 || ppy === 4) ? freq[ppy] + ' ' : '';
    var s = 'We read ' + info.values.length.toLocaleString('en-US') + ' ' + f + 'returns';
    if (info.layout === 'fund-table') s += ' from your year-by-month table' + (info.table && (info.table.above.length || info.table.names.length) ? tableWords(info.table.above, info.table.names).replace(/^, titled /, ' ') : info.table && info.table.of > 1 ? ' ' + (info.col + 1) + ' of ' + info.table.of : '') + ' (' + info.from + ' to ' + info.to + '; yearly totals ignored)';
    else {
      if (info.column) s += ' from the column \u201c' + info.column + '\u201d';
      if (info.from) s += ', ' + info.from + ' to ' + info.to;
    }
    s += '.'; if (datesTold(info)) s += ' ' + dateNote(datesTold(info), true); if (info.names) s += ' ' + nameNote(info.names, true); if (info.table && info.table.fiscal && info.table.fiscal.start && !info.table.fiscal.sure) s += ' ' + fiscalNote(info.table.fiscal); if (info.notes && info.notes.length) s += ' ' + fileNotes(info.notes, true).replace(/The file (says|puts)/g, 'Your file $1');
    if (converted || info.converted) s += info.converted === 'balances' ? ' They were converted from the balances or values in your file. If they are account balances, deposits and withdrawals count as gains and losses.' + (UNIT.test(info.column || '') ? ' ' + PAYOUT : '') : info.converted === 'profits' ? ' They were worked out from the profit amounts in your file on a starting value of ' + Number(info.start).toLocaleString('en-US') + '.' + (info.moved ? '' : ' If money was added or taken out after that, the result is wrong.') : info.converted === 'totals' ? ' They were converted from the running total in your file.' : info.converted === 'percents' ? ' We read the numbers as percents, as you told us (0.4 means 0.4%).' : info.converted === 'factors' ? ' They were converted from the growth factors in your file.' : ' They were converted from the amounts in your file.';
    if (scaled) s += info.points ? ' We read the numbers as basis points (40 means 0.4%).' : ' We read the numbers as percents (0.4 means 0.4%).';
    if (info.left) s += ' We left out ' + info.left + ', because it hasn\u2019t ended yet.';
    if (info.order === 'reversed') s += ' Your file lists the newest first, so we put it in date order.';
    if (info.order === 'unsorted') s += ' The dates are not in order. Sort your file by date and run it again: the test depends on the most recent data being last.';
    if (info.money) return s.replace(/^We read .*? returns/, 'We read ' + info.values.length.toLocaleString('en-US') + ' weekdays') + ' Days when no trade closed count as 0. A statement of closed trades hides losses on trades still open, so your account\u2019s own daily returns are a fairer test.';
    if (info.tradeLog) return s.replace(/^We read .*? returns/, 'We read ' + info.rows.toLocaleString('en-US') + (info.trades ? ' trades' : ' rows'))
      + ' Added up by day, that is ' + info.values.length.toLocaleString('en-US') + ' weekdays' + (info.trades ? ', and days when no trade closed count as 0. A trade list hides losses on trades still open, so your account\u2019s own daily returns are a fairer test.' : '.')
      + (info.trades && /%|percent|pct/i.test(info.column || '') ? ' Each trade\u2019s percent is taken as a percent of the whole account.' : '');
    if (info.order === null && !info.unread) s += ' We assumed the oldest is first and the most recent is last.';
    var bad = dateProblem(info, said);
    if (bad) s += ' ' + bad;
    if (info.weekends && ppy === 252) s += ' Your file has returns at weekends too. The yearly figures count 252 days a year, so for a market that never closes the Sharpe shown is about 17% too low. The verdict is the same.';
    if (info.ppy && ppy && info.ppy !== ppy) s += ' Your dates look ' + freq[info.ppy] + ', but the return frequency is set to ' + (freq[ppy] || ppy) + '.';
    return s;
  }

  return { cleanNum: cleanNum, tableWords: tableWords, nameNote: nameNote, fileNotes: fileNotes, fiscalNote: fiscalNote, twoHeads: twoHeads, unmark: unmark, monthsOf: monthsOf, closing: closing, monthText: monthText, periodProblem: periodProblem, looksPercent: looksPercent, unitsProblem: unitsProblem, unusedNote: unusedNote, asideNote: asideNote, figureNote: figureNote, told: told, dateNote: dateNote, whichDates: whichDates, nameUnused: nameUnused, markedNote: markedNote, markedDates: markedDates, statistic: statistic, isEuro: isEuro, commaIsPoint: commaIsPoint, tradingDay: tradingDay, calendar: calendar, spacingOf: spacingOf, checkDays: checkDays, datesFor: datesFor, fitsPeriod: fitsPeriod, judged: judged, answered: answered, metaTrader: metaTrader, metaTraderNote: metaTraderNote, profitsToReturns: profitsToReturns, dayQuestions: dayQuestions, dayStatements: dayStatements, shuts: shuts, looksLikeDate: looksLikeDate, parseDay: parseDay, sniff: sniff, decode: decode, splitLine: splitLine, chooseDelim: chooseDelim,
    parseInput: parseInput, parseReturns: parseReturns, parseCandidates: parseCandidates, describe: describe, dateProblem: dateProblem, readWorkbook: readWorkbook, sheetNote: sheetNote, whenText: whenText, large: large, largeList: largeList, largeAsk: largeAsk, BPS: BPS, UNIT: UNIT, PAYOUT: PAYOUT, feeRows: feeRows, modelFee: modelFee, abroad: abroad, oneRecord: oneRecord, joins: joins, joinNote: joinNote, quoteIt: quoteIt, hiddenCols: hiddenCols, hiddenColsNote: hiddenColsNote,
    analyzeInput: analyzeInput, startsAgain: startsAgain, againText: againText, againNote: againNote, candidatesAsReturns: candidatesAsReturns, prepare: prepare, totalUnits: totalUnits, totalToReturns: totalToReturns, factorToReturns: factorToReturns, basisOf: basisOf, memory: memory, stillOpen: stillOpen, numbersProblem: numbersProblem, flowsProblem: flowsProblem, reportProblem: reportProblem, hiddenUsed: hiddenUsed, dateCells: dateCells, dayCheck: dayCheck };
});
