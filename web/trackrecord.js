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

  // Returns over several years ("Gross 1 Year", "Net 3 Yr Annualized"). Only a preference: "1-3 Year Bond" names a strategy.
  var MANY = /annual|rolling|trailing|(^|[^-\d])\b((\d{1,2}|one|two|three|five|seven|ten)[ -]?(y|yrs?|years?)|([2-9]|1[0-9]|24|36|60|two|three|six|nine|twelve)[ -]?(m|mos?|mths?|months?))\b/;
  /** \u201cNet Assets\u201d, \u201cNet Income\u201d, \u201cGross Exposure\u201d: not returns. \u201cNet of fees\u201d is. */
  var NOTRET = 'bench|index|asset|flow|contrib|deposit|withdraw|transfer|income|dividend|exposure|position|expense|leverage|\\baum\\b|\\bcash\\b|accounts?\\b|\\bcount\\b|\\bshares?\\b|addition|activity|\\binvest(ed|ment|ments)?\\b(?!.*(return|perf))|\\bmoney\\b|\\badds?\\b|\\bnew\\b', OWN = [/\b(1|one)[ -]?(m|mo|mth|month)\b|\bmonthly\b|\bmtd\b|\bdaily\b/];
  /** \u201cDividend Growth Net\u201d, \u201cAsset Allocation (Gross of Fees)\u201d: a strategy's name, then what the column is. \u201cTotal Assets Net\u201d isn't one. */
  var LAST_WORD = /\b(gross|net)( of( all| advisory| management)? fees?)?( (total )?(returns?|twr|performance|perf))?\W*$/, notReturn = function (no) { var re = new RegExp(no + NOTRET), hard = new RegExp(no + 'bench|\\bindex\\b|((assets|flows?|expenses?|contributions?|deposits|shares|accounts|exposure)\\W+|(income|dividends?|cash),\\s*)(gross|net)\\b(?! (of|return|total|twr|perf))'); return { test: function (h) { return LAST_WORD.test(h) && !/^\W*(gross|net)\b/.test(h) ? hard.test(h) : re.test(h); } }; };
  /** An index, whatever else its name says: never the fund, and \u201c(Net)\u201d in it is about its dividends. */
  var INDEX = /bench|\bindex|s ?& ?p|\bspx\b|russell|msci|bloomberg|\bacwi\b|\beafe\b|nasdaq|\bftse\b|stoxx|wilshire|\bdjia\b|dow jones/, AROUND = '(return|ret|rtn|performance|perf|twrr?|irr|ror|roi|rate|total|monthly|quarterly|daily|weekly|annual|annuali[sz]ed|cumulative|rolling|trailing|calendar|month|quarter|day|week|year|yr|mth|mo|m|q|y|d|mtd|qtd|ytd|itd|one|two|three|five|seven|ten|since|inception|to|date|of|for|in|the|all|any|and|our|fee|fees|expenses?|advisory|management|mgmt|wrap|pure|supplemental|investment|performance|based|model|modell?ed|actual|fund|composite|portfolio|account|strategy|pooled|time|money|weighted|tw|value|values|nav|growth|balance|level|index|us|usd|eur|gbp|cad|pct|percent|ann|class|series|share|institutional|retail|investor|[a-z]|\\d+[a-z]?)s?';
  /** Before or after fees: 'gross', 'net' or ''. Only a label says it: the whole heading, a part of it that stands on its own (in brackets, or after a dash or comma), its last word (not with `strict`), or
   *  \u201cnet of fees\u201d and \u201cnet returns\u201d written out. \u201cNet\u201d inside a name, such as \u201cNet Zero Equity\u201d, says nothing. */
  function side(head, strict) {
    var h = String(head || '').toLowerCase().replace(/_+/g, ' ').replace(/\b(pre|before|after)[ -](all )?tax(es)?\b/g, ' ').replace(/\bgof\b/g, 'gross of fees').replace(/\bnof\b/g, 'net of fees').replace(/\b(net|gross)(returns?|twr|performance|perf|of ?fees?)\b/g, '$1 $2').replace(/\b(pre|post)[ -]?(?=((all|advisory|management|mgmt|wrap|performance)[ -])*fees?\b)/g, function (_, w) { return w === 'pre' ? 'before ' : 'after '; }).replace(/\bnet[ -]of[ -]((all|any|estimated|actual) )?(transaction|trading|brokerage|withholding|dividend)[a-z ]*/g, ' ').split(/\b(?:vs|versus|against|compared)\b/)[0].trim(); if (INDEX.test(h)) return '';
    var got = {}, say = function (w) { got[/gross|before/.test(w) ? 'gross' : 'net'] = 1; }, words = function (s) { return s.replace(/[^a-z0-9&]+/g, ' ').trim(); }, all = new RegExp('^(' + AROUND + ' )*(gross|net|before|after)( ' + AROUND + ')*$'), m, re = /\b(gross|net|before|after)[ -](of[ -])?((all|any|advisory|management|mgmt|wrap|investment|performance|our|the|model|actual|and|annual|maximum|highest)[ -])*(fees?|expenses)\b|\b(gross|net)[ -](total[ -])?(returns?|twrr?|performance|perf)\b/g;
    while ((m = re.exec(h))) say(m[0]); [h].concat(h.split(/\s[-\u2013\u2014]+\s?|[\u2013\u2014:|,;/()[\]]/)).forEach(function (s) { s = words(s); if ((m = all.exec(s))) say(m[m.length - 3] || s); }); if (!strict && !(/\bgross\b/.test(h) && /\bnet\b/.test(h)) && (m = /\b(gross|net)\W*$/.exec(h))) say(m[1]);
    return got.gross && got.net ? '' : got.gross ? 'gross' : got.net ? 'net' : '';
  }
  var says = function (s) { return { test: function (h) { return side(h) === s; } }; };
  /** Days between rows, as rows a year: 252, 12, 4, or 0 when it is none of these. */
  function pace(D) { var g = D.slice(1).map(function (d, i) { return (d - D[i]) / DAY; }).sort(function (a, b) { return a - b; }), med = g[g.length >> 1]; return med <= 4 ? 252 : med >= 26 && med <= 32 ? 12 : med >= 85 && med <= 95 ? 4 : 0; }
  /** Reads a table, never choosing a running total for a column of returns. `what` names the file. g.totals = [{j, head, is}], the running totals in it. */
  /** The file with dates such as 201801 or 18-Jan written out, which only a whole column can settle. Every other cell and line stays where it was. */
  /** A table with a row for each year and a column for each month becomes one row a month. Its name, or the line above it, says whether fees were taken out. */
  var GRID = 'Monthly returns', MONTHS = /^\W*(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*\W*$/i;
  function fromGrid(text, about) {
    var R = G.records(text), h = R.slice(0, 40).findIndex(function (r) { return r.c.filter(function (x) { return MONTHS.test(x); }).length > 9; }); if (h < 0) return text; var one = function (i) { return I.parseInput(text, i); }, a; try { a = one(); } catch (e) { return text; } if (a.layout !== 'fund-table' || !a.days) return text;
    if (a.fiscal) fail('The months of your table don\u2019t begin with January, and we can\u2019t tell whether the row \u201c' + a.fiscal.row + '\u201d begins in ' + (a.fiscal.row - 1) + ' or in ' + a.fiscal.row + '. Write each year as ' + (a.fiscal.row - 1) + '/' + String(a.fiscal.row).slice(2) + ', with the year it begins in first, and add the file again.');
    // Every table, or row of a table, becomes a column under its own name. Words above the table, such as \u201cNet of fees\u201d, hold for each of them that isn\u2019t an index.
    var T1 = a.choices.length > 1 ? a.choices.map(function (c, i) { return one(i); }) : [a], low = function (s) { return s.toLowerCase(); }, names = T1.map(function (r) { var t = r.table, own = (t.title || '').replace(/"/g, ''), lines = [].concat(t.head || [], T1.length === 1 || t.own ? t.above || [] : []).concat(T1.length === 1 ? t.names[0] || [] : []), s = lines.reduce(function (s, l) { return s || side(l, true); }, ''), by = { gross: 'Gross', net: 'Net' }[s];
      return INDEX.test(low(own)) ? own : side(own) ? t.own || !side(own, true) ? own : { gross: 'Gross', net: 'Net' }[side(own)] + ' returns' : by ? t.own ? own + ' (' + by + ' of fees)' : by + ' returns' : own || (T1.length === 1 ? GRID : ''); });
    if (T1.length === 1 && !T1[0].table.own && !side(names[0]) && !INDEX.test(low(names[0]))) names = [GRID];
    if (names.some(function (n, i) { return !n || names.indexOf(n) !== i; })) fail('Your file holds ' + T1.length + ' tables with a row for each year, and we can\u2019t tell which returns are before fees and which are after. Write \u201cGross\u201d or \u201cNet\u201d above each table, or make one table with a row for each month and columns named Date, Gross and Net.');
    var stop = T1.reduce(function (l, r) { return l.concat(r.unused.filter(function (u) { return u.stop; })); }, [])[0]; if (stop) fail('We couldn\u2019t read all of the table of months in your file. ' + (stop.line ? 'Line ' + stop.line + (stop.text && stop.text.length < 40 ? ' has \u201c' + stop.text + '\u201d' : '') : '\u201c' + stop.text + '\u201d') + (stop.why ? ': ' + stop.why : '') + '. Correct it, or use one row for each month with columns named Date, Gross and Net.');
    if (T1.some(function (r) { return r.left; })) fail('The table of months in your file has a return for a month that isn\u2019t over yet. Take it out.');
    var at = {}, pc = /%/.test(T1.map(function (r) { return r.eg; }).join('')); T1.forEach(function (r, i) { r.days.forEach(function (d, k) { (at[d] = at[d] || [])[i] = pc ? +(r.values[k] * 100).toFixed(8) + '%' : r.values[k]; }); }); about.marked = {}; about.notes = {}; T1.forEach(function (r, i) { if ((r.marked || []).length) about.marked[low(names[i])] = r.marked.length; about.notes[low(names[i])] = r.notes || []; }); return 'Date,' + names.map(function (n) { return '"' + n + '"'; }).join(',') + '\n' + Object.keys(at).map(Number).sort(function (p, q) { return p - q; }).map(function (d) { return new Date(d).toISOString().slice(0, 10) + ',' + names.map(function (_, i) { return at[d][i] == null ? '' : at[d][i]; }).join(','); }).join('\n') + '\n';
  }
  /** Rows named Gross and rows named Net under one column of returns: a column for each. */
  function fromRows(text, about) {
    var n = several(text), two; if (!n || n.cols.length !== 1 || !I.feeRows(n.list.map(function (x) { return x.name; }))) return text; try { two = n.list.map(function (_, i) { return I.parseInput(text, null, i); }); } catch (e) { return text; }
    if (two.some(function (r) { return r.hint || !r.days || r.rank > 3 || r.left || r.converted || (r.choices || []).length > 1 || r.unused.some(function (u) { return u.stop; }); })) return text; var at = {}, pc = /%/.test(text); about.marked = {}; about.notes = {};
    two.forEach(function (r, i) { var h = /before|gross/i.test(n.list[i].name) ? 'gross returns' : 'net returns'; r.days.forEach(function (d, k) { (at[d] = at[d] || {})[h] = pc ? +(r.values[k] * 100).toFixed(8) + '%' : r.values[k]; }); about.marked[h] = (r.marked || []).length; about.notes[h] = r.notes || []; });
    return 'Date,Gross returns,Net returns\n' + Object.keys(at).map(Number).sort(function (p, q) { return p - q; }).map(function (d) { return [new Date(d).toISOString().slice(0, 10)].concat(['gross returns', 'net returns'].map(function (h) { return at[d][h] == null ? '' : at[d][h]; })).join(','); }).join('\n') + '\n';
  }
  /** One row for each year can't give the returns to a quarter's end, nor show what a year hides. */
  function notYearly(text, what) {
    var R = G.records(text), names = I.abroad(R.map(function (r) { return r.c; })); if (names) fail(names); var h = R.slice(0, 40).findIndex(function (r) { return r.c.length > 1 && r.c.some(function (x) { return /^\W*((calendar|fiscal) )?(year|period|date)( ?end(ed|ing)?)?\W*$/i.test(x); }); }); if (h < 0 || R[h].c.some(function (x) { return /month|quarter|\bqtr\b/i.test(x); })) return; var j = R[h].c.findIndex(function (x) { return /year|period|date/i.test(x); }), seen = {}, l = R.slice(h + 1).map(function (r) { return (r.c[j] || '').trim(); }).filter(Boolean), y = l.filter(function (x) { return /^((fy|cy) ?)?(19|20)\d\d\*?$/i.test(x); });
    if (['1', '2', '3', '4'].every(function (q) { return R[h].c.some(function (x) { return new RegExp('^\\W*(q' + q + '|' + q + 'q)\\W*$', 'i').test(x); }); })) fail('Your ' + what + ' file has a row for each year and a column for each quarter. Put the quarters in one column, such as 2019 Q1, and the returns beside them, one row for each quarter.');
    if (y.length < 2 || y.length < l.length * 0.6 || y.some(function (x) { var again = seen[x]; seen[x] = 1; return again; })) return; fail('Your ' + what + ' file has one row for each year. We need a return for each month or each quarter, with its date, so that we can work out the returns to a quarter\u2019s end. Export it by month, with columns named Date' + (what === 'benchmark' ? ' and Return.' : ', Gross and Net.'));
  }
  var kept = []; function dated(text) {
    var hit = kept.filter(function (k) { return k.of === text; })[0]; if (hit) return hit.to; var was0 = text, about = {}; text = fromGrid(text, about); if (text === was0) text = fromRows(text, about); var R = G.records(text), h = R.slice(0, 40).findIndex(function (r) { return r.c.filter(Boolean).length > 1 && r.c.some(function (x) { return WHEN.test(x) && !/\d/.test(x); }); }); if (h < 0) h = R.slice(0, 40).findIndex(function (r) { return r.c.filter(Boolean).length > 1 && !r.c.some(function (x) { return isFinite(I.cleanNum(x)) || I.looksLikeDate(x); }); }); var done = h > 0 && !!I.twoHeads(R.map(function (r) { return r.c; }), h, R[h].c.length);
    if (h >= 0 && P.joinYear(R[h].c, R.slice(h + 1).map(function (r) { return r.c; }))) done = true; if (h >= 0) R[h].c.forEach(function (x, j) { if (!WHEN.test(x) && !NAMED.test(x)) return; var body = R.slice(h + 1), was = body.map(function (r) { return r.c[j] || ''; }), to = I.dateCells(was); body.forEach(function (r, i) { if (to[i] !== was[i]) { r.c[j] = to[i]; done = true; } }); });
    var line = 1, out = !done ? text : R.map(function (r) { var s = ''; for (; line < r.line; line++) s += '\n'; return s + r.c.map(function (x) { return '"' + x.replace(/"/g, '""') + '"'; }).join(R.mark); }).join(''); if (done) out += '\n'; kept = kept.slice(-5).concat([{ of: was0, to: out, about: about }]); return out;
  }
  /** Returns worked out from a value per unit leave out what the fund paid. */
  function payouts(R) { var g = R && R.converted && R.grid, h = g && ['gross', 'net'].map(function (k) { return g.map[k] >= 0 && g.head[g.map[k]] || ''; }).filter(function (x) { return I.UNIT.test(x); })[0]; return h ? [{ id: 'payouts', level: 'check', title: 'Did the fund pay distributions?', text: 'We worked out the returns from \u201c' + h + '\u201d. ' + I.PAYOUT + ' Use returns that include them, or say on the page that they don\u2019t.' }] : []; }
  /** Several columns of dates: which one was used. */
  function daysNote(g, bench) { return g && g.days ? [{ id: 'dates', level: 'check', title: (bench ? 'The benchmark' : 'Your') + ' file has more than one column of dates', text: I.dateNote(g.days, true).replace(/^Your file has \d+ columns of dates\. /, '') }] : []; }
  /** What else a file says about the columns that are used: returns it marks as estimates, and words such as \u201cHypothetical\u201d beside or above some of them. Only those make it something to fix: a loose line may be about something else. -> [{id, level, title, text}]
   *  `bench`: the file holds only a benchmark. `tab`: the name of its sheet. `page`: 'ad' or 'sheet'; kind: the fee the person chose, 'paid' or 'model'. */
  function aside(text, g, bench, tab, page, kind) {
    dated(text); var k = kept.filter(function (k) { return k.of === text; })[0], A = k && k.about || {}, n = 0, out = [], own = [], fees = [], rest = [], other = [], seen = {}; ['gross', 'net', 'bench'].forEach(function (r) { if (g && g.map[r] >= 0) n += (A.marked || {})[(g.head[g.map[r]] || '').toLowerCase()] || 0; });
    if (n) out.push({ id: 'marked', title: 'Your file marks ' + (n === 1 ? 'a return' : n + ' returns') + ' as an estimate or with a note', text: 'We used the number' + (n === 1 ? ' as it is' : 's as they are') + '. Check that ' + (n === 1 ? 'it is' : 'they are') + ' final.' });
    ['gross', 'net', 'bench'].forEach(function (r) {
      var j = g ? g.map[r] : -1, l = null, to; if (!(j >= 0)) return; if (A.notes) l = A.notes[(g.head[j] || '').toLowerCase()]; else try { l = I.parseInput(text, j, g.who); l = l.col === j ? l.notes : null; } catch (e) { l = null; }
      (l || []).forEach(function (x) { var s = I.fileNotes([x]); if (x.at !== 'line' || !to) to = bench || r === 'bench' && x.at !== 'loose' ? other : x.unreal ? own : x.fee ? fees : rest; if (seen[s]) return; seen[s] = 1; to.push(x); });
    });
    var turn = null; if (g && ['gross', 'net'].some(function (k) { return g.map[k] >= 0; }) || bench) try { turn = I.parseInput(text).names; } catch (e) { turn = null; }
    if (turn && turn.renamed && turn.list && turn.list.length > 1) { var L = turn.list, called = function (x) { return '\u201c' + x.name + '\u201d'; }; out.push({ id: 'renamed', level: 'check', title: 'Check that these returns are one record', text: (turn.heads[0] ? 'The column \u201c' + turn.heads[0] + '\u201d' : 'The name beside the returns') + ' changes over time: ' + L.slice(0, 4).map(function (x) { return called(x) + ' to ' + x.to; }).join(', then ') + (L.length > 4 ? ', and ' + (L.length - 4) + ' more' : '') + '. If the account was only renamed or moved, nothing needs to change. If these are different accounts, use the returns of one of them.' }); }
    I.sheetNote(tab).forEach(function (x) { (bench ? other : own).push(x); });
    var say = function (l) { return I.fileNotes(l, true).replace(/The file (says|puts)/g, (bench ? 'The' : 'Your') + ' file $1'); }, more = function (l) { return l.some(function (x) { return x.at !== 'loose'; }) ? ' Check that it changes nothing for the reader.' : ''; };
    if (own.length) out.push({ id: 'filenotes', level: 'fix', title: 'Your file says some of these returns aren\u2019t real', text: say(own) + ' These pages are for returns of real accounts. Take out any that aren\u2019t.' });
    var netHead = !bench && g && g.map.net >= 0 && g.head[g.map.net] || '', named = netHead && I.modelFee(netHead) && !fees.some(function (x) { return x.text === netHead; }), it = page || 'ad';
    if (fees.length || named) out.push({ id: 'feenote', level: kind === 'paid' ? 'fix' : 'check', title: 'Your file says the fee is a model fee', text: (named ? 'Your file has a column \u201c' + netHead + '\u201d. ' : '') + say(fees) + (fees.length ? ' ' : '') + 'The ' + it + ' must say so, and the fee must meet the rule: it gives returns no higher than your actual fees would, or it equals the highest fee charged to the people who will see the ' + it + '.' + (kind === 'paid' ? ' You chose \u201cThe fees clients paid\u201d. If your file is right, choose \u201cA model fee\u201d.' : kind === 'model' && it === 'sheet' ? ' The notes of the sheet say that a model fee was taken out.' : '') });
    out = out.concat(daysNote(g, bench)); if (rest.length) out.push({ id: 'fileline', level: 'check', title: 'Your file says something about these returns', text: say(rest) + more(rest) });
    if (other.length) out.push({ id: 'benchline', level: 'check', title: bench ? 'Your file says something about these returns' : 'Your file says something about the benchmark\u2019s returns', text: say(other) + more(other) }); return out;
  }
  /** What a column of dates may be called, when it isn\u2019t \u201cDate\u201d. */
  var NAMED = /^\W*(unnamed\W*\d+|index|((week|month|quarter|period|year)\W*)?(end|ending|ended|closing)|week( of)?|(return|performance|valuation) date|time ?stamp|date ?time|datum|time|when)?\W*$/i;
  var WHEN = /\b(date|month|quarter|period|day|as.?of)\b|_date/i;
  function pick(text, roles, what, o) {
    text = dated(text); notYearly(text, what); o = o || {}; var g = settled(text, roles, what, o.map), cells = g.rows.map(function (r) { return r.c; }), said = o.map && o.map.when >= 0 ? o.map.when : undefined, w = I.whichDates(g.head, cells, said);
    if (w && w.how && w.c !== g.map.when) { o = Object.assign({}, o, { map: Object.assign({}, o.map, { when: w.c }) }); g = settled(text, roles, what, o.map); } var a = !o.map ? g : (function () { try { return settled(text, roles, what, o.map.when >= 0 ? { when: o.map.when } : null); } catch (e) { if (e instanceof P.ProofError) return g; throw e; } })(), wide = function (r) { return a.map[r.key] >= 0 && r.avoid && r.avoid.indexOf(MANY) >= 0 && MANY.test(a.head[a.map[r.key]].toLowerCase()); };
    // two columns that could fill one role, or only a rolling one: the person says
    g.days = w && w.how ? w : null; g.open = w && !w.how ? [{ key: 'when', label: 'Date', guess: w.c, from: w.cols }] : []; roles.forEach(function (r) { var d = a.doubts.filter(function (d) { return d.key === r.key; })[0], m = o.map && o.map[r.key]; if (r.kind !== 'ret' || !(d && (r.any || d.close)) && !wide(r)) return; if (m != null) return; g.open.push({ key: r.key, label: r.label, guess: wide(r) ? -1 : a.map[r.key], from: [a.map[r.key]].concat(d ? d.other : []) }); });
    return g;
  }
  function settled(text, roles, what, map) {
    var g = G.read(text, roles, what, map), ds = (g.map.when < 0 ? [] : G.dates(g, 'when')).filter(function (d) { return d !== null && isFinite(d); }).sort(function (a, b) { return a - b; }), ppy = pace(ds), was = {};
    var is = function (h, j) { return h && j !== g.map.when ? P.running(h, ppy, g.rows.map(function (r) { return r.c[j] || ''; })) : ''; }, tot = g.head.map(function (h, j) { return { j: j, head: h, is: is(h, j) }; }).filter(function (t) { return t.is; }); if (!tot.length) { g.totals = []; return g; }
    tot.forEach(function (t) { was[t.head.toLowerCase()] = 1; }); var q = G.read(text, roles.map(function (r) { return r.kind !== 'ret' ? r : Object.assign({}, r, { not: { test: function (h) { return was[h] || !!r.not && r.not.test(h); } } }); }), what, map); q.totals = tot;
    roles.forEach(function (r) { var t = r.kind === 'ret' && tot.filter(function (t) { return t.j === q.map[r.key]; })[0]; if (t) notTotal([t], ppy, what, q); }); return q;
  }
  function notTotal(tot, ppy, what, g) { var per = { 252: 'day', 4: 'quarter' }[ppy] || 'month'; G.fail('\u201c' + tot[0].head + '\u201d in the ' + what + ' file is ' + tot[0].is + ', not the return of each ' + per + '. Add a column with each ' + per + '\u2019s own return, or one with account values.', g); }

  /** How many there are: never a return. */
  var COUNT = /^\W*((number|no\.?|#) of )?(accounts|portfolios|clients|shares|volume)\W*$|\bcount\b/i;
  var COLS = [{ key: 'when', label: 'Date', kind: 'date', need: true, first: 9, found: NAMED, re: /date|month|quarter|period|day|as.?of/, not: /to date|return|value/ }, { key: 'gross', label: 'Returns before fees', kind: 'ret', show: true, any: true, re: says('gross'), not: notReturn(''), prefer: OWN, avoid: [MANY] }, { key: 'net', label: 'Returns after fees', kind: 'ret', show: true, any: true, re: says('net'), not: notReturn('gross|'), prefer: OWN, avoid: [MANY] }, { key: 'bench', label: 'Benchmark', kind: 'ret', show: true, any: true, re: INDEX }];
  /** The columns of a returns file. One unnamed column of numbers is taken as returns before fees, and said so. */
  function columns(text, o, what) {
    var map = o.map, g = pick(text, COLS, what || 'returns', o), m = g.map, isTot = function (i) { return g.totals.some(function (t) { return t.j === i; }); }; if (m.gross < 0 && m.net < 0) {
      var rest = g.head.map(function (_, i) { return i; }).filter(function (i) { return g.head[i] && i !== m.when && i !== m.bench && !isTot(i) && g.rows.filter(function (r) { return isFinite(I.cleanNum(r.c[i])); }).length > g.rows.length * 0.8; });
      if (!rest.length && g.totals.length && !(map && map.gross === -1)) { var ds = G.dates(g, 'when').filter(isFinite).sort(function (a, b) { return a - b; }); notTotal(g.totals, pace(ds), what || 'returns', g); }
      var some = rest.filter(function (i) { return !COUNT.test(g.head[i]); }); if (some.length) rest = some; g.unsure = rest; if (rest.length === 1 && g.head[rest[0]] === GRID) G.fail('Are the returns in your table of years and months before or after fees? Choose it below, or write \u201cGross\u201d or \u201cNet\u201d above the table.', g); if (rest.length !== 1 || map && map.gross === -1) G.fail('Tell us which column holds returns before fees and which holds returns after fees, or name them \u201cGross\u201d and \u201cNet\u201d.', g); m.gross = rest[0]; g.guessed = g.head[rest[0]]; if (MANY.test(g.guessed.toLowerCase())) g.open.push({ key: 'gross', label: 'Returns for each period', guess: -1, from: [rest[0]] });
    } return g;
  }
  /** What the numbers are: 'percent' (1.2 = 1.2%), 'fraction' (0.012 = 1.2%), 'value' (an account value or index) or 'factor' (1.012 = 1.2%).
   *  `v` = the numbers in date order. sure = the file says so itself. ask = it could be either, so the person must say. */
  function units(cells, ppy, v, head) {
    if (cells.some(function (s) { return /%/.test(s); })) return { is: 'percent', sure: true }; if (I.BPS.test(String(head || '').toLowerCase())) return { is: 'points', sure: true }; var a = v.map(Math.abs).sort(function (x, y) { return x - y; }), mid = a[a.length >> 1] || 0, big = a[a.length - 1], line = ppy === 252 ? 0.03 : ppy === 4 ? 0.15 : 0.1, level = P.LEVEL.test(head || ''), named = !level && /return|perf/i.test(head || ''), n = v.length;
    if (v.every(function (x) { return x > 0; }) && big >= 0.2) {
      if (mid >= 50 || level) return { is: 'value', sure: mid >= 50 };
      var r = v.slice(1).map(function (x, i) { return Math.abs(x / v[i] - 1); }).sort(function (x, y) { return x - y; }), smooth = r.length && r[r.length >> 1] < 0.12, mean = v.reduce(function (s, x) { return s + x; }, 0) / n, sq = function (f) { return v.reduce(function (s, x, i) { return s + f(x, i) * f(x, i); }, 0); };
      // An account value moves on from where it was, so its steps are small beside its range. Returns jump about their average: for them this is near 2.
      var jumpy = sq(function (x, i) { return i ? x - v[i - 1] : 0; }) / (sq(function (x) { return x - mean; }) || 1), base = [1, 10].some(function (b) { return Math.abs(v[0] / b - 1) < 0.05; });
      if (smooth && mid >= 5) return { is: 'value', sure: false, ask: named || jumpy > 1 };
      if (smooth && jumpy < 1 && !(named && !base)) return { is: base || v[n - 1] > v[0] * 1.6 ? 'value' : 'percent', sure: false, ask: true };
      if (smooth && Math.abs(mid - 1) < 0.03) return { is: v[0] === 1 ? 'value' : 'percent', sure: false, ask: true };                    // 1.012, 0.991: percents, or growth factors
    }
    var is = mid > line ? 'percent' : 'fraction', grown = v.reduce(function (p, x) { return p * Math.max(0, 1 + x); }, 1), yearly = Math.pow(grown, ppy / n) - 1, up = n >= 24 && v.filter(function (x) { return x < 0; }).length < n * 0.05;
    // Read as fractions these would be impossible: more than everything lost, or a steady gain of over 150% a year.
    if (is === 'fraction' && (v.some(function (x) { return x <= -1; }) || up && yearly > 1.5)) return { is: 'percent', sure: false, close: true };
    return { is: is, sure: false, close: mid > line / 4 && mid < line * 4, ask: n >= 12 && (mid > line / 1.5 && mid < line * (ppy === 252 ? 2 : 1.5) && big < 1 && !(up && yearly > 1.5) || is === 'fraction' && up && yearly > 0.4) };
  }
  // ---- the table of columns under a file box (OGGrid.table, through fileslot.js) ----
  var WORDS = { when: /^(as|of|date|month|quarter|period|end|ending)$/, gross: /^(gross|returns?|before|fees?|of|total|monthly|quarterly|daily|twr|composite|portfolio|strategy|fund)$/, net: /^(net|after|returns?|fees?|of|total|monthly|quarterly|daily|twr|composite|portfolio|strategy|fund)$/, bench: /^(adj|adjusted|close|price|value|level|index|returns?|total|monthly|daily|benchmark)$/ };
  /** The functions fileslot.js works with, for one kind of file. roles = every use a column can have; lack(uses) = what is still missing, or ''. */
  function colTable(roles, lack) {
    var label = {}, made = function (q) { return q.need ? '?' : (q.use || '') + (q.fixed ? '!' + q.fixed : ''); }; roles.forEach(function (r) { label[r.key] = r.label; });
    /** What is in a column, over every row: the lowest and highest number, the first and last date, or each different entry with its count. */
    function within(v, n, when) {
      var isDay = function (x) { return G.LOOKS.date(x) && (when || !/^\d+(\.\d+)?$/.test(x)); }, Q = function (x) { return '\u201c' + (x.length > 40 ? x.slice(0, 40) + '\u2026' : x) + '\u201d'; }, num = v.map(function (x) { var y = G.number(x.replace(/%\s*$/, '')); return typeof y === 'number' ? y : NaN; }), lo = -1, hi = -1, m = 0, d = v.filter(isDay).length, k = {}, by = {}, words = [], top;
      num.forEach(function (x, i) { if (!isFinite(x)) return; m++; if (lo < 0 || x < num[lo]) lo = i; if (hi < 0 || x > num[hi]) hi = i; }); var date = d >= v.length * 0.8 && d >= m, amount = !date && m >= v.length * 0.8;
      v.forEach(function (x, i) { var is = isDay(x) && (date || !isFinite(num[i])) ? 'date' : isFinite(num[i]) ? /%/.test(x) ? 'percent' : 'number' : 'words'; k[is] = 1; if (date && is === 'date' || amount && isFinite(num[i])) return; if (!by['$' + x]) { by['$' + x] = { x: x, n: 0 }; words.push(by['$' + x]); } by['$' + x].n++; });
      words = words.sort(function (p, q) { return q.n - p.n; }).map(function (w) { return Q(w.x) + (w.n > 1 ? ' ' + w.n.toLocaleString('en-US') + ' times' : ''); }); top = !v.length ? [] : date ? ['First ' + Q(v.filter(isDay)[0]), 'last ' + Q(v.filter(isDay).pop())] : amount ? ['Lowest ' + Q(v[lo]), 'highest ' + Q(v[hi])] : [];
      return { seen: { top: top.concat(words.slice(0, 4)), more: words.slice(4), empty: n - v.length }, k: Object.keys(k).sort() }; }
    /** One entry for each column: {j, h, name, eg, seen, k (kinds of entry), use (null = the person must say), need, only, fixed, note}. l = the list as it stands. */
    function columns(g, l) {
      var by = {}, ask = {}, seen = {}, W = g.rows.reduce(function (n, r) { return Math.max(n, r.c.length); }, g.head.length), out = []; roles.forEach(function (r) { if (g.map[r.key] >= 0) by[g.map[r.key]] = r.key; });
      (g.open || []).forEach(function (q) { q.from.forEach(function (j) { ask[j] = { only: q.key, why: q.from.length > 1 ? 'More than one column could be \u201c' + (label[q.key] || q.label) + '\u201d. Choose it for one of them.' : 'Its heading suggests more than one month in each figure. Choose \u201cNot used\u201d if so.' }; }); }); (g.unsure || []).forEach(function (j) { ask[j] = { only: '', why: 'Is this before or after your fees?' }; });
      for (var j = 0; j < W; j++) (function (j) {
        var h = g.head[j] || '', v = g.rows.map(function (r) { return r.c[j] || ''; }).filter(function (x) { return !nothing(x); }); if (!h && !v.length) return; var k = h.toLowerCase(), n = seen[k] = (seen[k] || 0) + 1, old = l && l.filter(function (q) { return q.j === j; })[0], need = old ? old.need : !!ask[j], use = old ? old.use : ask[j] ? null : by[j] || '', fixed = (P.YEAR.test(h) || P.DAYS.test(h)) && P.JOINED.test(g.rows.map(function (r) { return g.map.when >= 0 ? r.c[g.map.when] || '' : ''; })[0] || '') && g.map.when !== j ? 'Part of the date' : '', note = [];
        var q = { j: j, h: k + (n > 1 ? '#' + n : ''), name: h ? h + (g.head.indexOf(h) !== g.head.lastIndexOf(h) ? ' (column ' + (j + 1) + ')' : '') : 'Column ' + (j + 1) + ', no heading', eg: v.filter(function (x) { return !/^\W*0*(\.0+)?\W*$/.test(x); })[0] || v[0] || '', use: fixed ? '' : use, need: need, only: old ? old.only : (ask[j] || {}).only || '', why: old ? old.why : (ask[j] || {}).why || '', fixed: fixed, per: null, every: null }, t = (g.totals || []).filter(function (t) { return t.j === j; })[0], r = roles.filter(function (r) { return r.key === use; })[0];
        if (use === null) note.push(q.why); else if (t) note.push('It is ' + t.is + ', not each period\u2019s own return' + (use ? '. Choose another column.' : '.')); else if (r) { if (r.avoid && r.avoid.indexOf(MANY) >= 0 && MANY.test(k)) note.push('Its heading suggests more than one month in each figure.'); var odd = r.kind !== 'text' && !P.JOINED.test(v[0] || '') ? v.filter(function (x) { return !G.LOOKS[r.kind](x); }) : []; if (odd.length) note.push((odd.length === 1 ? '1 entry isn\u2019t' : odd.length.toLocaleString('en-US') + ' entries aren\u2019t') + ' what we expect here, such as \u201c' + odd[0].slice(0, 30) + '\u201d.'); }
        else if (old && old.gave) note.push('Only one column can be \u201c' + label[old.gave] + '\u201d.'); if (!v.length) note.push('It is empty.'); if (old && old.gave) q.gave = old.gave; if (old && old.fresh) q.fresh = old.fresh; Object.assign(q, within(v, g.rows.length, use === 'when')); q.note = note.join(' '); out.push(q);
      })(j);
      out.roles = roles.map(function (r) { return { key: r.key, label: r.label, need: !!r.need }; }); return out;
    }
    var T = { columns: columns,
      choose: function (l, j, use) { return Object.assign(l.map(function (q) { var o = Object.assign({}, q); if (q.j === j) { o.use = use; delete o.gave; } else if (use && (q.use === use || q.use === null && q.only === use)) { o.use = ''; o.gave = use; } return o; }), { roles: l.roles }); },
      unsaid: function (l) { var open = l.filter(function (q) { return q.use === null; }), has = {}; l.forEach(function (q) { if (q.use) has[q.use] = 1; }); return open.length ? 'Choose a use for ' + (open.length === 1 ? '\u201c' + open[0].name + '\u201d' : 'the ' + open.length + ' marked columns') + ' first.' : !has.when ? 'Choose which column is \u201cDate\u201d first.' : lack(has); },
      mapOf: function (l) { var m = {}; roles.forEach(function (r) { m[r.key] = -1; }); l.forEach(function (q) { if (q.use) m[q.use] = q.j; }); return m; },
      confirmed: function (l, auto) { return l.map(function (q) { var a = auto.filter(function (z) { return z.j === q.j; })[0]; return { h: q.h, u: q.use || '', a: a ? made(a) : '', n: q.name, f: q.fixed || '', k: q.k }; }); },
      /** An earlier answer holds for the same headings, uses and kinds of entry in the columns that are used. */
      recall: function (auto, kept) { var old = {}, hit = 0, seen = {}; (kept || []).forEach(function (q) { old['$' + q.h] = q; }); var l = auto.map(function (q) { var o = old['$' + q.h]; if (!o || o.a !== made(q) || o.u && !label[o.u]) return Object.assign({}, q); var odd = !o.u ? [] : !o.k ? null : q.k.filter(function (x) { return o.k.indexOf(x) < 0; }); if (odd && !odd.length) hit++; return Object.assign({}, q, { use: o.u }, odd && odd.length ? { fresh: 'New since last time: ' + odd.map(function (x) { return { date: 'dates', percent: 'percentages', number: 'numbers without a percent sign', words: 'entries that aren\u2019t numbers' }[x]; }).join(' and ') + '.' } : {}); }); l.forEach(function (q) { if (!q.use) return; if (seen[q.use]) [seen[q.use], q].forEach(function (z) { z.only = q.use; z.need = true; z.why = 'More than one column could be \u201c' + label[z.only] + '\u201d. Choose it for one of them.'; }); else seen[q.use] = q; }); Object.keys(seen).forEach(function (u) { var two = l.filter(function (q) { return q.use === u; }); if (two.length > 1) two.forEach(function (q) { q.use = null; }); }); l.roles = auto.roles; return { l: l, same: !!(kept && kept.length) && hit === auto.length && kept.length === auto.length }; },
      /** A date and one or two columns whose names leave no doubt (Date, Gross, Net): nothing to confirm. */
      plain: function (l) { var all = l; l = l.filter(function (q) { return !q.fixed; }); return l.length > 1 && l.length < 4 && l.every(function (q) { return q.use && !q.need && !q.note && WORDS[q.use] && q.name.toLowerCase().replace(/[^a-z]+/g, ' ').trim().split(' ').every(function (w) { return WORDS[q.use].test(w); }); }) && !T.unsaid(all); },
      /** For the record: how each column was used. list = [{role, name, cols, plain}] */
      text: function (list) { return !list || !list.length ? '' : '<h3>How the files were read</h3>' + list.map(function (f) { var on = f.cols.map(function (q) { return q.on || ''; }).sort().pop(); return '<p><b>' + esc(f.role) + ':</b> ' + esc(f.name) + '. ' + (f.plain ? 'We went by its headings, which leave no doubt.' : !on ? 'The person who made this confirmed how each column is used.' : f.cols.some(function (q) { return q.b; }) ? 'Read the way that was confirmed on ' + esc(on) + ' for an earlier file with the same headings and kinds of entry. The columns weren\u2019t confirmed again for this file.' : 'On ' + esc(on) + ' the person who made this pressed \u201cThis is right\u201d under a table of every column, what is in it and how it is used.') + '</p><div class="tw"><table><thead><tr><th scope="col">Column</th><th scope="col">Used as</th></tr></thead><tbody>' + f.cols.map(function (q) { return '<tr><th scope="row">' + esc(q.n) + '</th><td>' + esc(label[q.u] || q.f || 'Not used') + '</td></tr>'; }).join('') + '</tbody></table></div>'; }).join(''); } };
    return T;
  }
  var needReturns = function (has) { return has.gross || has.net ? '' : 'Choose which column holds the returns first.'; };

  /** How many rows at the end belong to a month (or quarter) that wasn\u2019t over. Files that label a month by its first day may end with one more
   *  row for the day they were made: 2026-12-01, then 2026-12-24. When that month is over and both rows say the same, only the second goes: -1. */
  function open1(D, step, says) {
    if (P.unfinished(D, step)) return 1; var n = D.length, last = D[n - 1], first = function (d) { return new Date(d).getUTCDate() === 1; }; if (n < 4 || first(last) || !D.slice(0, -1).every(first)) return 0;
    var at = function (d) { return Math.floor(mon(d) / step); }, twice = at(last) === at(D[n - 2]), end = monthEnd(at(last) * step + step - 1), over = true; for (var d = last + DAY; d <= end; d += DAY) if (I.tradingDay(d)) over = false; return over ? twice && says(n - 1) === says(n - 2) ? -1 : 0 : twice ? 2 : 1;
  }
  /** Said when blank days of an index were filled from the day before. */
  var fillNote = function (l) { return { title: 'The benchmark has no value on ' + (l.length === 1 ? 'one day' : l.length.toLocaleString('en-US') + ' days'), text: (l.length === 1 ? 'It is ' + iso(l[0]) : 'The first is ' + iso(l[0]) + ' and the last is ' + iso(l[l.length - 1])) + '. We took its market to be closed then, so the index stays where it was the day before. If the market was open, add the value.' }; };
  var nothing = function (s) { return G.blank(s) || /^\.+$/.test(s); };
  function several(text) { var n = null; try { n = I.parseInput(text).names; } catch (e) { return null; } return n && n.list && !n.renamed && !n.fact && n.cols.length ? n : null; }
  /** A file with rows for several portfolios: the rows of the one the person chose, o.who. '?' takes the one that runs longest and leaves it to be asked. Without o.who such a file is refused. */
  function whose(text, rows, ds, o) {
    var seen = {}; if (!o.who || !text || o.what === 'benchmark' || !ds.some(function (d) { var was = seen[d]; seen[d] = 1; return was; })) return null; var n = several(text), one; if (!n) return null;
    var at = n.list.findIndex(function (x) { return x.name === o.who; }), best = n.list.reduce(function (b, x, k) { var y = n.list[b]; return x.to > y.to || x.to === y.to && x.n > y.n ? k : b; }, 0), i = at < 0 ? best : at, keep = rows.map(function (r) { return n.cols.every(function (j, k) { return (r.c[j] || '').trim() === n.list[i].cells[k]; }); }); if (keep.filter(Boolean).length !== n.list[i].n) return null; one = I.parseInput(text, null, i).names;
    return { i: i, keep: keep, list: n.list.map(function (x) { return x.name; }), who: at < 0 ? null : n.list[i].name, note: I.nameNote(one, true) };
  }
  /** The question under such a file, as fileslot.js shows it. */
  function whoQ(R) { var n = R && R.names, fee = n && I.feeRows(n.list); return n ? [{ id: 'who', label: fee ? 'Before or after fees?' : 'Whose returns?', value: n.who || '?', options: (n.who ? [] : [['?', 'Choose']]).concat(n.list.map(function (x) { return [x, x]; })), ask: !n.who, must: true, hint: fee ? 'Your file has rows for returns before fees and rows for returns after fees. Choose which to use. To use both, put them in two columns.' : 'Your file has rows for ' + n.list.length.toLocaleString('en-US') + ' names. Choose the one this is about.' }] : []; }
  /** A return far larger than the others, before anything is made of it. R: {D, gross, net, ppy}; o.large: what was confirmed. */
  function largeQ(R, o) { return ownQ(R, o).concat(bigQ(R, o)); }
  /** A column that moves like a running total under a heading that doesn\u2019t say so. */
  function ownQ(R, o) {
    if (!R || !R.grid || R.converted) return []; var each = ['net', 'gross'].map(function (k) { if (!R[k] || o.what === 'benchmark') return null; var a = I.startsAgain(R[k], R.D, R.ppy), t = a || R[k].length > 29 && I.analyzeInput(R[k]).kind === 'total' && 'since'; return t ? { k: k, a: a, head: R.grid.head[R.grid.map[k]] || '' } : null; }).filter(Boolean)[0]; if (!each) return [];
    var key = each.head + '|' + (each.a || 'since'), ok = o.own === key; return [{ id: 'own', label: 'Is each number the return of its own period?', value: ok ? key : '?', options: (ok ? [] : [['?', 'Choose']]).concat([[key, 'Yes, each is the return of its own period']]), ask: !ok, must: true, hint: (each.a ? I.againText(each.head, each.a) : 'The numbers under \u201c' + each.head + '\u201d look like a running total since the start, not the return of each period.') + ' If that is so, add a column with each period\u2019s own return, and add the file again.' }];
  }
  function bigQ(R, o) {
    var v = R && (R.net || R.gross), l = v ? I.large(v) : []; if (!l.length) return []; var key = l.map(function (x) { return R.D[x.at] + ':' + x.value.toFixed(6); }).join('|'), ok = o.large === key;
    return [{ id: 'large', label: 'Is this right?', value: ok ? key : '?', options: (ok ? [] : [['?', 'Choose']]).concat([[key, 'Yes, this is right']]), ask: !ok, must: true, hint: I.largeAsk(l, R.D, R.ppy) + ' If it is a mistake, correct your file and add it again.' }];
  }
  /** f(options) for a page that can ask it. A file that can\u2019t be read for one name still gets the question, so that another can be chosen. */
  function asking(text, o, f) {
    try { return f(Object.assign({ who: '?' }, o)); } catch (e) { var n = e instanceof P.ProofError && several(text), on = n && n.list.some(function (x) { return x.name === o.who; }); if (n) e.more = whoQ({ names: { who: on ? o.who : null, list: n.list.map(function (x) { return x.name; }) } }); throw e; }
  }
  /** @param o {map, units, who} the person's own choices, and the mark that splits the file when `text` isn't the file itself */
  function read(text, o) {
    o = o || {}; var g0 = o.grid ? Object.assign({}, o.grid, { map: { when: o.grid.map.when, gross: o.grid.map.bench, net: -1, bench: -1 } }) : columns(text, o, o.what), rows = g0.rows, ds = G.dates(g0, 'when'), badAt = ds.findIndex(function (d) { return d === null || !isFinite(d); }); if (badAt >= 0 && nothing(G.cell(g0, rows[badAt], 'when'))) G.fail('Line ' + rows[badAt].line + ' of the ' + (o.what || 'returns') + ' file has no date' + (rows[badAt].c.some(function (c) { return /[a-z]/i.test(c); }) ? ': \u201c' + rows[badAt].c.filter(function (c) { return /[a-z]/i.test(c); })[0].slice(0, 40) + '\u201d. If it is a total for a longer period, take the row out. If not, add its date.' : '. Add it, or take the row out.'), g0); if (badAt >= 0) G.fail('Line ' + rows[badAt].line + ' of the ' + (o.what || 'returns') + ' file has a date we could not read: \u201c' + G.cell(g0, rows[badAt], 'when') + '\u201d.', g0);
    var names = whose(text, rows, ds, o); if (names) { rows = rows.filter(function (r, i) { return names.keep[i]; }); ds = ds.filter(function (d, i) { return names.keep[i]; }); g0 = Object.assign({}, g0, { rows: rows, who: names.i }); }
    // a holiday listed with nothing beside it, as FRED does: no trading, so no row
    if (pace(ds.slice().sort(function (a, b) { return a - b; })) === 252) { var ks0 = ['gross', 'net', 'bench'].filter(function (k) { return g0.map[k] >= 0; }), use = rows.map(function (r, i) { return I.tradingDay(ds[i]) || !ks0.every(function (k) { return nothing(G.cell(g0, r, k)); }); }); rows = rows.filter(function (r, i) { return use[i]; }); ds = ds.filter(function (d, i) { return use[i]; });
      if (o.what === 'benchmark') { var on = ds.filter(function (d, i) { return !nothing(G.cell(g0, rows[i], 'gross')); }), lo = Math.min.apply(null, on), hi = Math.max.apply(null, on), shut = {}; ds.forEach(function (d) { if (d < hi && on.indexOf(d) < 0) shut[iso(d).slice(5)] = 1; }); var inside = ds.map(function (d) { return d >= lo && (d <= hi || d - hi < 5 * DAY && shut[iso(d).slice(5)]); });      // blank at the end: closed if that date was blank in an earlier year, or else not known yet
         rows = rows.filter(function (r, i) { return inside[i]; }); ds = ds.filter(function (d, i) { return inside[i]; }); } }
    // An index that is older than the fund, or newer by a month: the record is where the fund has returns.
    if (o.what !== 'benchmark') { var has = ds.filter(function (d, i) { return ['gross', 'net'].some(function (k) { return g0.map[k] >= 0 && !nothing(G.cell(g0, rows[i], k)); }); }), from = Math.min.apply(null, has), to = Math.max.apply(null, has), held = ds.map(function (d) { return !has.length || d >= from && d <= to; }); rows = rows.filter(function (r, i) { return held[i]; }); ds = ds.filter(function (d, i) { return held[i]; }); }
    var made = kept.some(function (k) { return (k.of === text || k.to === text) && k.about.notes; }), called = function (n) { return new Date(D[n]).toLocaleDateString('en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' }); };      // made: a table of years, whose lines aren\u2019t the person\u2019s
    if (rows.length < 2) fail('The ' + (o.what || 'returns') + ' file needs at least two rows of data.'); var order = ds.map(function (_, i) { return i; }).sort(function (a, b) { return ds[a] - ds[b]; }), D = order.map(function (i) { return ds[i]; }), pp = pace(D), cut = pp && pp !== 252 ? open1(D, 12 / pp, function (i) { return ['gross', 'net', 'bench'].map(function (k) { return g0.map[k] >= 0 ? G.cell(g0, rows[order[i]], k) : ''; }).join('|'); }) : 0, cutAt = cut < 1 ? null : cut < 2 ? D[D.length - 1] : D.slice(-cut); if (cut) { D = D.slice(0, -Math.abs(cut)); order = order.slice(0, -Math.abs(cut)); } var out = { part: cutAt, filled: null, guessed: g0.guessed || null, converted: false, percent: false, grid: g0, names: names }, raw = {}, cells = {}, semi = (o.mark || G.records(text).mark) === ';';
    ['gross', 'net', 'bench'].forEach(function (k) { if (g0.map[k] < 0) return; cells[k] = order.map(function (i) { return G.cell(g0, rows[i], k); }); var euro = I.commaIsPoint(cells[k], semi); raw[k] = cells[k].map(function (s) { return I.cleanNum(s, euro); }); var none = raw[k].map(function (_, n) { return n; }).filter(function (n) { return nothing(cells[k][n]); }), in1 = '\u201c' + g0.head[g0.map[k]] + '\u201d in the ' + (o.what || 'returns') + ' file has '; if (none.length && pp === 252 && (k === 'bench' || o.what === 'benchmark') && closedDays(k, none)) { out.filled = none.map(function (n) { raw[k][n] = raw[k][n - 1]; return D[n]; }); none = []; }
      raw[k].forEach(function (v, n) { if (isFinite(v) || nothing(cells[k][n]) && none.length > 1) return; G.fail(in1 + (nothing(cells[k][n]) ? 'nothing' : 'no readable number') + (made ? ' for ' + called(n) + '.' : ' on line ' + rows[order[n]].line + ' (' + iso(D[n]) + ').') + (nothing(cells[k][n]) && pp === 252 ? ' If your market was closed that day, delete the row.' : ''), g0); });
      if (none.length > 1 && made) G.fail(in1 + 'nothing for ' + none.length.toLocaleString('en-US') + ' months: ' + none.slice(0, none.length > 8 ? 6 : -1).map(called).join(', ') + ' and ' + (none.length > 8 ? (none.length - 6).toLocaleString('en-US') + ' more' : called(none[none.length - 1])) + '. Add them, or choose another column.', g0);
      if (none.length > 1) { var ln = none.map(function (n) { return rows[order[n]].line; }).sort(function (a, b) { return a - b; }), more = ln.length > 8 ? ln.length - 6 : 0; G.fail(in1 + 'nothing on ' + ln.length.toLocaleString('en-US') + ' lines: ' + ln.slice(0, more ? 6 : -1).join(', ') + ' and ' + (more ? more.toLocaleString('en-US') + ' more' : ln[ln.length - 1]) + '.' + (pp === 252 ? ' If your market was closed on those days, delete those rows. In Excel, filter the column to show its blanks, then delete them together.' : ''), g0); } });
    /** An index has no value on a day its market was closed, and moves on from the day before. Not so for a return, or when many days in a row or one in ten are blank. */
    function closedDays(k, none) { var at = {}, live, last = null; none.forEach(function (n) { at[n] = 1; }); live = D.map(function (_, n) { return n; }).filter(function (n) { return !at[n]; }); if (at[0] || none.length > D.length * 0.1 || live.some(function (n) { var far = last !== null && D[n] - D[last] > 12 * DAY; last = n; return far || !isFinite(raw[k][n]); })) return false; var u = o.units && o.units !== '?' ? { is: o.units } : units(live.map(function (n) { return cells[k][n]; }), 252, live.map(function (n) { return raw[k][n]; }), g0.head[g0.map[k]]); return u.is === 'value' && !u.ask; }
    /** A date that comes twice: rows for two portfolios, when a column tells them apart. */
    var again = function (m) { var n = null; try { n = text && I.parseInput(text).names; } catch (e) { n = null; } if (n && n.list && !n.renamed && !n.fact) fail('Your ' + (o.what || 'returns') + ' file has rows for ' + n.list.length + ' names' + (n.heads[0] ? ' under \u201c' + n.heads[0] + '\u201d' : '') + ': ' + n.list.slice(0, 3).map(function (x) { return '\u201c' + x.name + '\u201d'; }).join(', ') + (n.list.length > 3 ? ' and more' : '') + '. Keep the rows of one of them, and add the file again.'); fail(m); };
    out.ppy = pace(D);
    if (!out.ppy && D.some(function (d, i) { return i && d === D[i - 1]; })) again('The file lists the same date more than once.'); if (!out.ppy) fail('The file needs one row for each month, quarter or trading day.');
    // Each column is judged on its own: Excel may show one as 1.2% and hold the next as 0.012.
    var ks = Object.keys(raw), U = {}, signs = {}; ks.forEach(function (k) { signs[k] = cells[k].some(function (s) { return /%/.test(s); }); U[k] = units(cells[k], out.ppy, raw[k], o.head || g0.head[g0.map[k]]); if (o.units && o.units !== '?' && !signs[k] && U[k].is !== 'points') U[k] = { is: o.units, sure: true }; }); var lead = raw.gross ? 'gross' : 'net', open = ks.filter(function (k) { return !signs[k] && U[k].is !== 'points'; });
    // a column that could be read two ways follows the ones beside it that can't
    var plain = open.filter(function (k) { return !U[k].ask && U[k].is !== 'value'; })[0]; if (plain) open.forEach(function (k) { if (U[k].ask && U[k].is !== 'value') U[k] = { is: U[plain].is, sure: false, close: U[plain].close }; });
    out.ask = open.some(function (k) { return U[k].ask; }); out.units = U[open[0] || lead].is; out.unsigned = open.length > 0; out.sure = !!o.units && o.units !== '?' || ks.every(function (k) { return U[k].sure; }); out.close = ks.some(function (k) { return U[k].close; }); out.mixed = ks.some(function (k) { return U[k].is !== U[lead].is; });
    ks.forEach(function (k) { if (U[k].is === 'points') raw[k] = raw[k].map(function (x) { return x / 1e4; }); if (U[k].is === 'percent') { out.percent = true; raw[k] = raw[k].map(function (x, i) { return /%/.test(cells[k][i]) ? x : x / 100; }); } if (U[k].is === 'factor') raw[k] = raw[k].map(function (x) { return x - 1; }); });
    // the last digit shown: half of it, on every row, is what rounding can hide. Whole numbers are taken as exact.
    out.grain = ks.reduce(function (m, k) { var n = cells[k].reduce(function (n, s) { return Math.max(n, (/[.,](\d+)\D*$/.exec(s) || ['', ''])[1].length); }, 0); return k === 'bench' || U[k].is === 'value' || !n && U[k].is !== 'points' ? m : Math.max(m, Math.pow(10, -n - (U[k].is === 'percent' ? 2 : U[k].is === 'points' ? 4 : 0))); }, 0);
    var all = D; if (ks.some(function (k) { return U[k].is === 'value'; })) {                 // account value or growth of $1: the first row is only the starting point, for every column
      ks.forEach(function (k) { raw[k] = U[k].is === 'value' ? raw[k].slice(1).map(function (x, i) { return x / raw[k][i] - 1; }) : raw[k].slice(1); }); out.start = D[0]; D = D.slice(1); out.converted = true;
    }
    if (out.ppy !== 252) {
      var step = 12 / out.ppy, m = D.map(mon); m.forEach(function (x, i) { if (i && x === m[i - 1]) again('The file has two rows for ' + iso(D[i]).slice(0, 7) + '.'); if (i && x - m[i - 1] !== step) fail('The file has a gap after ' + iso(D[i - 1]).slice(0, 7) + '. Every ' + (step === 1 ? 'month' : 'quarter') + ' must be there.'); });
      D = m.map(monthEnd); out.start = monthEnd(m[0] - step);
    } else {
      D.forEach(function (d, i) { if (i && d === D[i - 1]) again('The file lists ' + iso(d) + ' more than once.'); if (i && d - D[i - 1] > 12 * DAY) fail('The file has a gap after ' + iso(D[i - 1]) + '.'); });
      if (!out.start) out.start = D[0] - DAY;
      // A first row on January 4 reaches back to December 31 when markets were closed in between. The first return then belongs to a whole month.
      var cal = out.cal = I.calendar(all, (out.converted ? [0] : []).concat(raw[raw[lead] ? lead : ks[0]])), m0 = monthEnd(mon(out.start) - 1), m1 = monthEnd(mon(out.start)); if (!cal.due(m0, out.start).length) out.start = m0; else if (m1 < D[0] && !cal.due(out.start, m1).length) out.start = m1;
      out.lossy = !ks.every(function (k) { return U[k].is === 'value'; });            // an account value carries a missing day into the next row; a return doesn't
    }
    out.D = D; out.gross = raw.gross || null; out.net = raw.net || null; out.bench = raw.bench || null; return out;
  }

  /** A role left empty because the only column for it is a running total: said, not hidden. */
  function leftOut(R) { var g = R.grid; return COLS.filter(function (r) { return r.kind === 'ret' && g.map[r.key] < 0; }).map(function (r) { return (g.totals || []).filter(function (t) { var h = t.head.toLowerCase(); return r.re.test(h) && !(r.not && r.not.test(h)); })[0]; }).filter(Boolean).map(function (t) { return { title: 'We didn\u2019t use \u201c' + t.head + '\u201d', text: 'It is ' + t.is + ', not each period\u2019s own return.' }; }); }

  var compound = function (r) { return r.reduce(function (v, x) { return v * (1 + x); }, 1) - 1; };
  function back(end, y) { var d = new Date(end), m = d.getUTCMonth(), last = new Date(Date.UTC(d.getUTCFullYear(), m + 1, 0)).getUTCDate() === d.getUTCDate(); return last ? Date.UTC(d.getUTCFullYear() - y, m + 1, 0) : Date.UTC(d.getUTCFullYear() - y, m, d.getUTCDate()); }
  /** Days in the period with no row, when that changes the result. `what` = the file. -> a finding, or null */
  var missing = function (R, end, what) { return R.cal && R.lossy ? P.missing(R.cal, R.D[0], Math.min(end, R.D[R.D.length - 1]), what) : null; };
  var closed = function (R, end, what) { return R.cal && R.lossy ? P.closed(R.cal, R.D[0], Math.min(end, R.D[R.D.length - 1]), what) : null; };
  /** Do the returns run all the way to this date? Only days when markets were closed may be without a row. */
  var short = function (R, last, end) { return R.ppy === 252 ? R.cal.missed(last, end) : end > last ? [end] : []; };
  /** Returns for each required period ending on `end`. Yearly rates for periods over a year, totals below that. */
  function figures(R, end) {
    var hi = R.D.length; while (hi && R.D[hi - 1] > end) hi--;
    if (!hi || short(R, R.D[hi - 1], end).length) return null;
    var months = R.start === monthEnd(mon(R.start)) && end === monthEnd(mon(end)), life = months ? (mon(end) - mon(R.start)) / 12 : (end - R.start) / DAY / 365.25, whole = null,        // whole months are counted as months, as on the fact sheet
      out = { end: R.D[hi - 1], life: life, rows: {} };
    PERIODS.forEach(function (p) {
      var from = p[2] ? back(end, p[2]) : R.start; if (p[2] && R.start > from && (R.ppy !== 252 || R.cal.due(from, R.start).length)) return;         // too young for this period
      var lo = 0; while (R.D[lo] <= from) lo++; if (p[2] && !lo) whole = p[0];
      var yrs = p[2] || (R.ppy === 252 ? life : (hi - lo) / R.ppy), o = { from: from, years: yrs };
      ['gross', 'net', 'bench'].forEach(function (k) { if (!R[k]) return; var t = compound(R[k].slice(lo, hi)); o[k] = yrs > 1 + 1e-9 ? Math.pow(1 + t, 1 / yrs) - 1 : t; o[k + 'Total'] = t; });
      out.rows[p[0]] = o;
    });
    out.need = PERIODS.filter(function (p) { return p[2] && out.rows[p[0]]; }).map(function (p) { return p[0]; }); if (out.need.length < 3 && !whole) out.need.push('life');   // the life of the portfolio stands in
    out.whole = whole; return out;                                                                    // the period that is the whole life, if one is
  }
  /** The yearly fee between the two columns, for each stretch in `spans` {name, from, years} and each calendar year. slack = what rounding can hide. */
  function taken(R, spans, end) {
    var l = spans.map(function (s) { return { name: s.name, from: s.from, to: end, years: s.years, part: s.part }; }), bill = 0, y = new Date(R.start + DAY).getUTCFullYear(), last = new Date(end).getUTCFullYear();
    R.gross.forEach(function (x, i) { if (R.D[i] <= end) bill = Math.max(bill, x - R.net[i]); });        // the largest fee taken at once
    for (; y <= last; y++) if (R.start <= Date.UTC(y, 0, 0) && Date.UTC(y, 11, 31) <= end) l.push({ name: 'in ' + y, from: Date.UTC(y, 0, 0), to: Date.UTC(y, 11, 31), years: 1, year: true });
    return l.filter(function (s, i) {
      var g = 1, n = 1, sum = 0, rows = 0; R.D.forEach(function (d, j) { if (d > s.from && d <= s.to) { g *= 1 + R.gross[j]; n *= 1 + R.net[j]; sum += R.gross[j] - R.net[j]; rows++; } }); if (!rows || !(g > 0 && n > 0)) return false;
      var yrs = s.years || rows / R.ppy; s.paid = 1 - Math.pow(n / g, 1 / yrs); s.most = Math.max(s.paid, sum / yrs); s.least = Math.min(s.paid, sum / yrs);        // a fee is a share of what the account held at the start or at the end; either is a fair reading
      s.slack = 1.25 * (R.grain || 0) * Math.sqrt(rows) / yrs;
      // Whole years hold whole years of bills. A stretch of any other length, or one that starts with the record, can hold one bill more or less.
      s.timing = Math.abs(yrs - Math.round(yrs)) > 1e-6 || yrs < 1 || s.from <= R.start ? bill / yrs : 0;
      return !l.some(function (q, j) { return j < i && q.from === s.from && q.to === s.to; });
    });
  }
  /** Sorts those stretches: no fee at all, less than `fee`, more than `fee`, or net above gross. A calendar year may differ by a tenth of the fee, because of when fees are billed. */
  function judge(l, fee) {
    var room = function (s) { return 0.0005 + s.slack + s.timing + (s.year ? 0.1 * (fee || 0) : 0); }, big = l.filter(function (s) { return !s.part; });
    return { none: fee == null || fee > 0.0005 ? big.filter(function (s) { return s.most < 0.0002 && s.paid >= -0.0005 - s.slack && (fee == null ? !s.timing : fee > s.timing + 0.0005); }) : [], less: big.filter(function (s) { return fee != null && fee - s.most > room(s); }), more: big.filter(function (s) { return fee != null && s.least - fee > room(s); }), above: big.filter(function (s) { return s.most < -0.0005 - s.slack; }) };
  }
  var LAST = { 1: 'over the last year', 3: 'over the last three years', 5: 'over the last five years', 10: 'over the last ten years', life: 'since it began' }, join = function (l) { return l.length < 2 ? l.join('') : l.slice(0, -1).join(', ') + ' and ' + l[l.length - 1]; };
  var all = function (l) { var life = l.filter(function (s) { return s.name === LAST.life; }); return life.length ? life : l; };        // the whole record says it for its parts
  var rates = function (l) { return join(all(l).slice(0, 3).map(function (s) { return pct(Math.max(0, s.paid)) + ' a year ' + s.name; })); }, names = function (l) { return join(all(l).slice(0, 4).map(function (s) { return s.name; })); };
  /** How much of a year each row covers. Every complete month is a twelfth, however many rows it has, so weekend and holiday rows cost nothing extra. */
  function spread(R) {
    if (R.share) return R.share; if (R.ppy !== 252) return R.D.map(function () { return 1 / R.ppy; });
    var at = R.start, n = R.D.length; return R.D.map(function (d, i) { var m = mon(d), from = Math.max(at, monthEnd(m - 1)), to = i + 1 < n ? mon(R.D[i + 1]) > m ? monthEnd(m) : d : R.cal.due(d, monthEnd(m)).length ? d : monthEnd(m); at = to; return (to - from) / DAY / new Date(monthEnd(m)).getUTCDate() / 12; });
  }
  var whole = function (R, fee) { var s = spread(R); return R.gross.map(function (x, i) { return (1 + x) * Math.pow(1 - fee, s[i]) - 1; }); };

  var readAs = function (R) { return (R.mixed ? 'The columns are written in different ways. For those with no % sign: ' : '') + (R.units === 'value' ? 'We read them as account values or an index, and worked out the returns from them.' : R.units === 'factor' ? 'We read 1.012 as 1.2%.' : R.units === 'points' ? 'We read the numbers as basis points (120 means 1.2%).' : R.units === 'percent' ? 'We read 1.2 as 1.2%.' : 'We read 0.012 as 1.2%.'); };
  var chosen = function (g, what) { var q = (g.open || [])[0]; if (q) fail('More than one column in your ' + what + ' file could hold \u201c' + q.label.toLowerCase() + '\u201d: ' + q.from.map(function (j) { return '\u201c' + g.head[j] + '\u201d'; }).join(', ') + '. Choose one in the table under that file first.'); };
  /** \u201cWe left out December 15, 2026 ...\u201d */
  var partNote = function (d, unit) { if (Array.isArray(d)) return 'We left out the rows dated ' + d.map(iso).join(' and ') + ', because the ' + unit + ' was not over.'; return 'We left out the row dated ' + iso(d) + ', because the ' + unit + ' was not over. If it covers the whole ' + unit + ', date it at the ' + unit + '\u2019s end.'; };
  /** Nothing is worked out from numbers that could mean two things until the person has said which. */
  var settle = function (R, what) { if (R.grid) chosen(R.grid, what); if (R.ask) fail('We can\u2019t tell what the numbers in your ' + what + ' file are: percents, fractions or account values. Answer the question under that file first.'); };
  /** Over 100% or under -60% a year for a whole period is nearly always a misread file. */
  var wild = function (f) { return PERIODS.some(function (p) { var o = f.rows[p[0]]; return o && ['gross', 'net', 'bench'].some(function (k) { return o[k] > 1 || o[k] < -0.6; }); }); };
  /** @param a {returns, fee (fraction|null), today 'YYYY-MM-DD', asOf 'YYYY-MM-DD', kind 'accounts'|'fund', feeKind 'paid'|'model', ad:{gross:{'1','5','10','life'}, net:{…}}} */
  function check(a) {
    var R = read(a.returns, { map: a.map, units: a.units, who: a.who }); settle(R, 'returns'); var today = Date.parse(a.today), F = [], add = function (level, id, title, text) { F.push({ level: level, id: id, title: title, text: text }); };
    if (a.fee != null && !(a.fee >= 0 && a.fee < 0.2)) fail('Enter the yearly fee as a percent, such as 1.00.');
    if (a.fee == null && a.kind !== 'fund') fail('Enter the yearly fee. We use it to check that the returns after fees take all of it out.');
    if (!R.net) { if (a.fee == null) fail('Your file has returns before fees only. Enter the yearly fee so we can work out returns after fees.'); R.net = whole(R, a.fee); R.modelFee = a.fee; }
    var asOf = Date.parse(a.asOf); if (!isFinite(asOf)) fail('Enter the date the ad\u2019s figures run to.'); if (asOf > today) fail('The date in the ad is in the future.');
    var y = new Date(today).getUTCFullYear(), yearEnd = Date.UTC(y - 1, 11, 31), january = new Date(today).getUTCMonth() === 0, last = R.D[R.D.length - 1], fund = a.kind === 'fund';
    var at = figures(R, asOf), hi = R.D.filter(function (d) { return d <= asOf; }).length; if (!at && R.ppy === 252 && hi && short(R, R.D[hi - 1], asOf).length <= 15) fail('Your returns have ' + P.noRow(R.cal, short(R, R.D[hi - 1], asOf)) + ', so we can\u2019t check figures that run to ' + iso(asOf) + '. Add the missing days. If your market was closed, enter 0% or repeat the last value.');
    if (!at) fail('Your returns run from ' + iso(R.start + DAY) + ' to ' + iso(last) + ', so we can\u2019t check figures that run to ' + iso(asOf) + '.' + (R.part ? ' ' + partNote(R.part, R.ppy === 4 ? 'quarter' : 'month') : '') + (R.ppy !== 252 ? ' Use a ' + (R.ppy === 12 ? 'month' : 'quarter') + ' end inside that range.' : ''));
    var use = figures(R, asOf >= yearEnd ? asOf : yearEnd) || null, ad = a.ad || {}, G = ad.gross || {}, N = ad.net || {}, has = function (x) { return x != null && isFinite(x); }, any = PERIODS.some(function (p) { return has(G[p[0]]) || has(N[p[0]]); });
    if (!any) fail('Enter at least one return shown in the ad.');

    // 1. the date
    if (!fund && asOf < yearEnd) {
      if (january && asOf >= Date.UTC(y - 1, 8, 30)) add('check', 'january', 'New year-end figures are due', 'Ads must show figures that run to December 31, ' + (y - 1) + ' or later. SEC staff have said about one month is generally a reasonable time to calculate them, so replace these by the end of January.');
      else add('fix', 'stale', 'The figures are out of date', 'They run to ' + iso(asOf) + '. They must run to December 31, ' + (y - 1) + ' or later.' + (use ? ' The up-to-date figures are below.' : ' Your returns end on ' + iso(last) + ', so add the missing months to get them.'));
    }
    // 2. the periods
    var shown = function (k) { return has(G[k]) || has(N[k]) || k === at.whole && (has(G.life) || has(N.life)); }, name = function (k) { return PERIODS.filter(function (p) { return p[0] === k; })[0][1].toLowerCase(); };
    if (!fund) { var miss = at.need.filter(function (k) { return !shown(k); }); if (miss.length) add('fix', 'periods', 'Required periods are missing', 'The ad must also show ' + miss.map(function (k) { return k === 'life' ? 'the return since the portfolio began, because your file goes back less than ' + (at.rows['5'] ? 'ten years' : at.rows['1'] ? 'five years' : 'one year') : 'the ' + ({ 1: 'one', 5: 'five', 10: 'ten' })[k] + '-year return'; }).join(', and ') + '. All periods need equal prominence.');
      if (at.whole && shown(at.whole) && !has(G.life) && !has(N.life)) add('check', 'whole', 'The ' + name(at.whole).replace(/ years?$/, '-year') + ' return covers the portfolio\u2019s whole life', 'It is also the return since the portfolio began. You could label it \u201c' + (at.whole === '1' ? '1 year' : at.whole + ' years') + ' (since it began)\u201d.'); }
    if (!at.rows['10'] || has(G.life) || has(N.life)) add('check', 'start', 'The start of the record comes from your file', 'Your file starts on ' + iso(R.start + DAY) + '. If the portfolio is older, add the earlier returns.' + (at.rows['10'] ? '' : ' The ' + (at.rows['5'] ? 'ten-year return is' : at.rows['1'] ? 'five- and ten-year returns are' : 'one-, five- and ten-year returns are') + ' then required too.'));
    // 3. net beside gross
    var bare = PERIODS.filter(function (p) { return has(G[p[0]]) && !has(N[p[0]]); }); if (bare.length) add('fix', 'net', 'Returns before fees are shown without returns after fees', 'This affects: ' + bare.map(function (p) { return p[1].toLowerCase(); }).join(', ') + '. Show the return after fees beside each one, at least as prominently.');
    // 4. is every fee taken out?
    var own = R.gross && R.modelFee == null, lev = own ? judge(taken(R, PERIODS.filter(function (p) { return at.rows[p[0]]; }).map(function (p) { return { name: LAST[p[0]], from: at.rows[p[0]].from, years: at.rows[p[0]].years }; }), asOf), a.fee) : null, full = null, atFull = null, L = at.rows.life, implied = own ? 1 - Math.pow((1 + L.netTotal) / (1 + L.grossTotal), 1 / Math.max(L.years, 1 / R.ppy)) : null;
    var over = own && (implied < -1e-6 || lev.above.length), off = own && (lev.none.length || lev.less.length), adFull = false;
    if (own && a.fee != null && (over || off)) {
      var F1 = Object.assign({}, R, { net: whole(R, a.fee) }); atFull = figures(F1, asOf); full = use && figures(F1, use.end);
      var given = PERIODS.filter(function (p) { return has(N[p[0]]) && at.rows[p[0]]; }); adFull = given.length > 0 && given.every(function (p) { return Math.abs(N[p[0]] - atFull.rows[p[0]].net) <= 0.00055; });      // an ad that already uses the full fee is right, whatever the file's own column says
    }
    // 5. the numbers
    var rows = [], T = 0.00055, near = function (x, z) { return z != null && Math.abs(x - z) <= T; };
    PERIODS.forEach(function (p) {
      var o = at.rows[p[0]];
      [['gross', G, 'before fees'], ['net', N, 'after fees']].forEach(function (s) {
        var c = s[1][p[0]]; if (!has(c)) return;
        if (!o) { add('fix', 'young', 'The ad shows a ' + p[1].toLowerCase().replace(' years', '-year').replace(' year', '-year') + ' return for a younger portfolio', 'Your returns begin on ' + iso(R.start + DAY) + '. If the portfolio is older, add the earlier returns. If not, remove the figure.'); rows.push({ p: p[1], s: s[2], ad: c, calc: null, ok: false }); return; }
        var v = adFull && s[0] === 'net' ? atFull.rows[p[0]].net : o[s[0]]; if (v == null) { rows.push({ p: p[1], s: s[2], ad: c, calc: null, ok: null }); add('check', 'nogross', 'We couldn\u2019t check returns before fees', 'Your file has only returns after fees. Add a \u201cGross\u201d column to check them.'); return; }
        // a figure with no fee taken out isn't a return after fees, even when the file says the same
        if (s[0] === 'net' && atFull && !adFull && lev.none.some(function (q) { return q.name === LAST[p[0]]; }) && near(c, v)) { rows.push({ p: p[1], s: s[2], ad: c, calc: atFull.rows[p[0]].net, ok: false }); return; }
        var ok = near(c, v); rows.push({ p: p[1], s: s[2], ad: c, calc: v, ok: ok }); if (ok) return;
        var why = s[0] === 'net' && o.gross != null && near(c, o.gross) ? 'The ad\u2019s figure is the return before fees.' : o.years > 1 && near(c, o[s[0] + 'Total']) ? 'The ad\u2019s figure is the total for the whole period, not a yearly rate.' : near(c, o.bench) ? 'The ad\u2019s figure is the benchmark\u2019s return.' : o.years > 1 && near(c, o[s[0] + 'Total'] / o.years) ? 'The ad\u2019s figure divides the total by the number of years. That overstates a compounded yearly rate.' : 'Correct it, or find the returns that produced it.';
        add('fix', 'number', p[1] + ' ' + s[2] + ': the ad says ' + pct(c) + ', your returns give ' + pct(v), why);
      });
    });
    if (own) {
      R.implied = implied;
      if (implied < -1e-6) use = null, add('fix', 'netabove', 'Returns after fees are higher than returns before fees', 'Check that the two columns aren\u2019t swapped.');
      else if (over) use = full, R.corrected = full ? a.fee : null, add('fix', 'netabove', 'Some returns after fees are higher than returns before fees', 'This is so ' + names(lev.above) + '. Check those rows in your file.');
      else if (adFull && off) use = full, R.corrected = a.fee, add('check', 'feefile', 'The returns after fees in your file take out less than the fee you entered', 'They reflect about ' + rates(lev.none.length ? lev.none : lev.less) + '. The ad\u2019s figures take out the full ' + pct(a.fee) + ', so we compared them with that.');
      // never offer figures we just said are wrong: take the whole fee out of the returns before fees
      else if (lev.none.length) use = full, R.corrected = full ? a.fee : null, add('fix', 'nofee', 'The returns after fees have no fee taken out', 'In your file they are the same as the returns before fees ' + names(lev.none) + '.' + (a.fee == null ? ' Enter the yearly fee to see figures that take it out.' : ' The fee you entered is ' + pct(a.fee) + '.') + ' SEC staff described a similar mistake in their December 2026 alert.');
      else if (lev.less.length && a.feeKind === 'model') use = full, R.corrected = full ? a.fee : null, add('fix', 'modelshort', 'The model fee in your file is less than the fee you entered', 'It comes to about ' + rates(lev.less) + ', but the fee you entered is ' + pct(a.fee) + '. A model fee must give a result no higher than your actual fees would, or equal the highest fee charged to the people who will see the ad.');
      else if (lev.less.length) R.full = full && a.fee, add('check', 'feeshort', 'The returns after fees take out less than the fee you entered', 'They reflect about ' + rates(lev.less) + ', but the fee you entered is ' + pct(a.fee) + '. If new clients would pay more than your clients have paid, SEC staff said on January 15, 2026 that whether actual fees may be used \u201cdepends on all of the facts and circumstances of a specific advertisement, including, but not limited to, relevant disclosures.\u201d' + (full ? ' We show both sets of figures.' : ''));
      if (a.fee == null) add('check', 'feeunknown', 'We didn\u2019t check the fee, because you didn\u2019t enter it', 'Enter it, and we will check that the returns after fees take all of it out.');
    }
    if (!R.gross) add('check', 'feeunknown', 'We couldn\u2019t check that the whole fee is taken out', 'Your file has only returns after fees. Add a \u201cGross\u201d column to check it.');
    if (R.part) add('check', 'part', 'We left out an unfinished ' + (R.ppy === 4 ? 'quarter' : 'month'), partNote(R.part, R.ppy === 4 ? 'quarter' : 'month'));
    var gone = missing(R, asOf, 'returns'), dead = closed(R, asOf, 'returns'); if (gone) F.push(gone); if (dead) F.push(dead);
    if (R.modelFee == null && a.feeKind !== 'paid' && a.feeKind !== 'model') add('check', 'feekind', 'Say what the fees in your file are', 'Are they the fees clients paid, or a model fee? The ad should tell the reader which.');
    if (R.modelFee == null) R.feeKind = a.feeKind === 'paid' ? 'the fees clients paid' : a.feeKind === 'model' ? 'a model fee' : 'not answered';
    if (R.modelFee != null) add('check', 'model', 'Returns after fees use a model fee of ' + pct(a.fee) + ' a year', 'A model fee must give a result no higher than your actual fees would, or equal the highest fee charged to the people who will see the ad.');
    if (!fund) add('check', 'accounts', 'Include every account that follows this strategy', 'You may leave some out only if the result isn\u2019t materially better because of it, and the required periods are still shown.');
    if (R.names) add('check', 'names', 'These are the returns of \u201c' + R.names.who + '\u201d', R.names.note);
    if (!R.sure) add('check', 'units', 'Check how we read your numbers', readAs(R)); if (wild(at)) add('fix', 'wild', 'These returns look too large to be real', 'Check whether the numbers in your file are percents, fractions or account values. ' + readAs(R));
    payouts(R).concat(aside(a.returns, R.grid, false, a.tab, 'ad', a.feeKind)).forEach(function (t) { add(t.level || 'check', t.id, t.title, t.text); });
    if (R.filled) add('check', 'benchblank', fillNote(R.filled).title, fillNote(R.filled).text);
    leftOut(R).forEach(function (t) { add('check', 'totalcol', t.title, t.text); });
    if (R.guessed) add('check', 'guess', 'We read \u201c' + R.guessed + '\u201d as returns before fees', 'If those returns already have fees taken out, name the column \u201cNet\u201d.');
    if (!use) F.forEach(function (f) { f.text = f.text.replace(' The up-to-date figures are below.', ''); });
    var ord = { fix: 0, check: 1 }, seen = {}; F = F.filter(function (f) { var k = f.id === 'number' ? f.title : f.id; return seen[k] ? false : (seen[k] = 1); }).sort(function (p, q) { return ord[p.level] - ord[q.level]; });
    return { findings: F, fixes: F.filter(function (f) { return f.level === 'fix'; }).length, open: rows.filter(function (r) { return r.ok === null; }).length, rows: rows, at: at, use: use, full: R.full != null ? full : null, yearEnd: iso(yearEnd), fund: fund, today: a.today, asOf: iso(asOf), R: R, from: iso(R.start + DAY), to: iso(last), unit: { 252: 'day', 12: 'month', 4: 'quarter' }[R.ppy] };
  }

  // ---- output ----
  var tr = function (c, tag) { return '<tr>' + c.map(function (x, i) { return i ? '<' + (tag || 'td') + ' class="n">' + x + '</' + (tag || 'td') + '>' : '<th scope="' + (tag ? 'col' : 'row') + '">' + x + '</th>'; }).join('') + '</tr>'; };
  function table(R, f) {
    var cols = [R.gross ? ['gross', 'Before fees'] : null, ['net', 'After fees'], R.bench ? ['bench', 'Benchmark'] : null].filter(Boolean), keys = PERIODS.filter(function (p) { return f.rows[p[0]]; });
    return '<div class="tw"><table><thead>' + tr(['Period ending ' + iso(f.end)].concat(cols.map(function (c) { return c[1]; })), 'th') + '</thead><tbody>' + keys.map(function (p) { var o = f.rows[p[0]]; return tr([p[1] + (p[0] === 'life' ? ' (' + iso(R.start + DAY) + ')' : '') + (o.years < 1 - 1e-9 ? ', total' : '')].concat(cols.map(function (c) { return pct(o[c[0]]); }))); }).join('') + '</tbody></table></div>';
  }
  /** The ad never \u201cmatches\u201d while one of its figures was not compared with anything. */
  function headline(c) {
    var n = c.open + (c.open === 1 ? ' figure' : ' figures'); if (c.fixes) return c.fixes + (c.fixes === 1 ? ' thing' : ' things') + ' to fix in this ad' + (c.open ? ', and ' + n + ' we could not check' : '');
    return !c.open ? 'The figures in the ad match your returns' : c.rows.some(function (r) { return r.ok; }) ? 'The returns after fees match your file. We could not check the returns before fees' : 'We could not check the figures in this ad';
  }
  function body(c, m) {
    var h = '<p class="k">Track record support file' + (m.sample ? ' &middot; example with made-up data' : '') + '</p><h2>' + esc(m.strategy || 'Strategy') + '</h2><p class="m">' + (m.firm ? esc(m.firm) + ' &middot; ' : '') + 'Prepared ' + esc(m.prepared) + ' &middot; Returns from ' + c.from + ' to ' + c.to + '</p>', list = function (lv) { return c.findings.filter(function (f) { return f.level === lv; }).map(function (f) { return '<li><b>' + esc(f.title) + '.</b> ' + esc(f.text) + '</li>'; }).join(''); };
    h += '<p class="v' + (c.fixes ? ' bad' : c.open ? '' : ' good') + '">' + headline(c) + '</p>';
    if (c.fixes) h += '<h3>To fix</h3><ol class="bad">' + list('fix') + '</ol>';
    if (c.full) h += '<h3>Figures to use, with the fees in your file</h3>' + table(c.R, c.use) + '<h3>Figures to use, with the full ' + pct(c.R.full) + ' fee</h3>' + table(c.R, c.full) + '<p class="m">Periods over one year are yearly rates. Shorter ones are totals.</p>';
    else if (c.use) h += '<h3>Figures to use</h3>' + table(c.R, c.use) + '<p class="m">Periods over one year are yearly rates. Shorter ones are totals.' + (c.R.corrected != null ? ' Returns after fees here take out the full ' + pct(c.R.corrected) + ' fee you entered, not the smaller amount in your file.' : '') + '</p>';
    h += '<h3>The ad compared with your returns</h3><div class="tw"><table><thead>' + tr(['Figure, to ' + c.asOf, 'Ad', 'Your returns', 'Result'], 'th') + '</thead><tbody>' + c.rows.map(function (r) { return tr([r.p + ', ' + r.s, pct(r.ad), r.calc == null ? '\u2013' : pct(r.calc), r.ok ? 'Matches' : r.ok === null ? 'Not checked' : 'Fix']); }).join('') + '</tbody></table></div>';
    h += '<h3>To check yourself</h3><ul>' + list('check') + '</ul>';
    h += '<h3>How it was calculated</h3><ul><li>Each ' + c.unit + '\u2019s return is compounded with the next. ' + c.R.D.length.toLocaleString('en-US') + ' ' + c.unit + 's were read.</li>'
      + (c.R.modelFee != null ? '<li>Returns after fees take out ' + pct(c.R.modelFee) + ' a year, spread evenly.</li>' : c.R.implied != null ? '<li>Your returns after fees reflect a fee of about ' + pct(c.R.implied) + ' a year.</li>' : '') + (c.R.modelFee == null ? '<li>Fees in your returns after fees: ' + c.R.feeKind + '.</li>' : '') + (c.R.converted ? '<li>Your file held account values or an index, so we converted them to returns.</li>' : '') + (c.R.percent ? '<li>Returns were read as percents (1.2 means 1.2%).</li>' : '')
      + '<li>A figure matches if it is within 0.05 of a percentage point.</li>' + (c.fund ? '<li>You told us this is a private fund, so the required periods and end date were not checked. They don\u2019t apply to private funds.</li>' : '') + '</ul>';
    if (m.full && m.columns) h += API.columnTable.text(m.columns);
    if (m.full) h += '<h3>What changed since the last file</h3>' + (m.previous ? changes(m.previous, snapshot(c, m)) : '<p>No earlier file was added, so there is nothing to compare.</p>');
    h += '<h3>File used</h3><p class="m">Keep this file with your returns. The fingerprint changes if they are altered by even one character.</p>' + m.files.map(function (f) { return '<p class="f"><b>' + esc(f.role) + ':</b> ' + esc(f.name) + '<br><code>' + esc(f.sha256) + '</code></p>'; }).join('');
    return h + '<h3>Limits</h3><p>This checks arithmetic, dates and periods, using returns the firm supplied. Nobody else has confirmed those returns. It doesn\u2019t check how accounts were grouped, the rest of the ad, or your policies. It is not an audit, an attestation by an accountant, or a GIPS verification.</p><p><b>It is not a substitute for the advice of an attorney.</b></p><p><b>Don\u2019t use OverfitGuard\u2019s name in an ad</b> to suggest that anyone verified, approved or audited these results.</p><div class="s"><p>Prepared by</p><p>Reviewed by</p><p>Date</p></div>';
  }
  function snapshot(c, m) {
    var f = c.use || c.at, rows = [['Ad\u2019s figures run to', c.asOf], ['Latest returns', c.to], ['Yearly fee', m.fee == null ? 'not given' : pct(m.fee)]].concat(c.R.modelFee == null ? [['Fees in the returns after fees', c.R.feeKind]] : []);
    PERIODS.forEach(function (p) { var o = f.rows[p[0]]; if (o) ['gross', 'net'].forEach(function (k) { if (o[k] != null) rows.push([p[1] + (k === 'net' ? ', after fees' : ', before fees'), pct(o[k])]); }); });
    if (c.full) PERIODS.forEach(function (p) { var o = c.full.rows[p[0]]; if (o) rows.push([p[1] + ', after the full fee', pct(o.net)]); }); if (c.open) rows.push(['Figures not checked', String(c.open)]);
    return { v: 1, kind: 'track', strategy: m.strategy || '', prepared: m.prepared, rows: rows, open: c.open, fixes: c.findings.filter(function (x) { return x.level === 'fix' || x.id === 'nogross'; }).map(function (x) { return x.title; }), file: (m.files[0] || {}).sha256 || '' };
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
  /** A made-up composite whose ad has four mistakes, and a fee to look at. */
  function sample(today) {
    var seed = 77, rnd = function () { seed = (seed * 1664525 + 1013904223) >>> 0; return (seed + 0.5) / 4294967296; }, g = function () { return Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd()); };
    var end = mon(Date.parse(today)) - 1, rows = ['Month,Gross,Net,Benchmark']; for (var m = end - 12 * 14; m <= end; m++) { var z = g(), a = 0.0078 + 0.033 * z, b = 0.0074 + 0.034 * (0.92 * z + 0.39 * g()); rows.push([iso(monthEnd(m)), (a * 100).toFixed(2) + '%', ((a - 0.0085 / 12) * 100).toFixed(2) + '%', (b * 100).toFixed(2) + '%'].join(',')); }
    var y = new Date(Date.parse(today)).getUTCFullYear(), text = rows.join('\n') + '\n', f = figures(read(text), Date.UTC(y - 2, 11, 31)), r = function (x) { return Math.round(x * 1e4) / 1e4; };
    return { firm: 'Example Advisers (not a real firm)', strategy: 'Core Equity Composite', returns: text, fee: 0.0125, feeKind: 'paid', asOf: (y - 2) + '-12-31', kind: 'accounts', today: today, ad: { gross: { '1': r(f.rows['1'].gross), '10': r(f.rows['10'].grossTotal / 10) }, net: { '1': r(f.rows['1'].net) } } };
  }
  var API = { colTable: colTable, columnTable: colTable(COLS, needReturns), dated: dated, NAMED: NAMED, asking: asking, whoQ: whoQ, largeQ: largeQ, side: side, aside: aside, payouts: payouts, partNote: partNote, fillNote: fillNote, pick: pick, chosen: chosen, COLS: COLS, settle: settle, leftOut: leftOut, read: read, taken: taken, judge: judge, rates: rates, missing: missing, closed: closed, short: short, whole: whole, LAST: LAST, columns: columns, readAs: readAs, figures: figures, check: check, body: body, reportHtml: reportHtml, readSnapshot: readSnapshot, changes: changes, reminder: reminder, sample: sample, PERIODS: PERIODS };
  return API;
});
