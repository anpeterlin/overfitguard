// Server-side recomputation for Verified Report issuance. When a user issues an attestation, the
// browser sends the raw return series ONCE; we re-run the SAME audit engine here (web/overfitguard.js
// — the single source of truth, kept in lockstep with the Python core) and derive the verdict,
// metrics, and holdout commitment ourselves. This is what makes "verified" mean *we checked* rather
// than *we were told*: the client cannot forge a passing verdict.
//
// Privacy: the returns are used transiently to compute and sign, then discarded by the caller — only
// the SUMMARY (verdict + a few metrics) and the opaque commitment hash are ever stored. We never log
// or persist the raw series.
import crypto from 'node:crypto';
import OG from '../../web/overfitguard.js';
import OGIngest from '../../web/ingest.js';
import { cleanText } from './text.mjs';

const MAX_POINTS = 50000;         // every day since 1900 is 46,000
// The annualization factor multiplies every signed Sharpe, so it can't be whatever the caller sends.
export const FREQUENCIES = { 252: 'daily', 52: 'weekly', 12: 'monthly' };

/** An input problem the issuer can fix; its message is shown to them. */
export class IssueError extends Error {}

const DAY = 86400000, OLDEST = Date.UTC(1900, 0, 1), iso = (d) => new Date(d).toISOString().slice(0, 10), many = (k) => k.toLocaleString('en-US');
/** A real calendar date written 2024-01-31, in ms; NaN for anything else, February 31 included. */
const realDay = (s) => { const d = typeof s === 'string' && /^\d{4}-\d\d-\d\d$/.test(s) ? Date.parse(s) : NaN; return Number.isFinite(d) && iso(d) === s ? d : NaN; };

const FEES = /\b(gross|net)\b( of( all| advisory| management| incentive| performance)* fees?)?|\b(before|after)( all| advisory| management| incentive| performance)* fees?\b/gi;
/** The issuer's own words, at most `max` characters. A cut shows, and what it says about fees is never cut away. */
function words(s, max = 200) {
  const t = typeof s === 'string' ? cleanText(s.replace(/["\u201c\u201d]/g, ''), 5000) : ''; if (t.length <= max) return t || null;
  const short = (n) => `${cleanText(t, n - 1).trimEnd()}\u2026`, about = (x) => (x.match(FEES) || []).map((w) => w.toLowerCase()), kept = about(short(max).slice(0, -1)), lost = [...new Set(about(t).filter((w) => !kept.includes(w)))].slice(0, 3).join(', ');
  return lost ? `${lost[0].toUpperCase()}${lost.slice(1)}: ${short(max - lost.length - 2)}` : short(max);
}

const cells = (l) => (Array.isArray(l) ? l.slice(0, 5).map((x) => words(x)).filter(Boolean) : []), rowNames = (l) => (Array.isArray(l) ? l.slice(0, 20).map(cells).filter((n) => n.length) : []);

/** One note of a file about its returns, as OGIngest.fileNotes takes it, or null. `most`: how many returns there are. */
function fileNote(x, most) {
  const quote = (t) => words(t, 300) || '', at = x && x.at, text = quote(x && x.text), whole = (n) => Number.isSafeInteger(n) && n > 0 && n <= most;
  if (!['above', 'beside', 'mark', 'line', 'loose', 'column', 'sheet'].includes(at) || !text && at !== 'mark' && at !== 'column') return null;
  if (at === 'line' || at === 'loose' || at === 'sheet') return { at, text };
  const years = x.years && /^\d{4}[\d, to]{0,200}$/.test(x.years) ? { years: x.years } : {}, day = /^(\d{4}-(0[1-9]|1[0-2])(-\d\d)?|\d{1,7})?$/, texts = at === 'column' ? (Array.isArray(x.texts) ? x.texts.slice(0, 3).map(quote) : ['']) : null;
  if (x.n === undefined ? !years.years : !whole(x.n) || !['returns', 'rows'].includes(x.of) || !day.test(x.from) || !day.test(x.to)) return null; if (texts && (!texts.length || texts.includes(''))) return null;
  return { at, ...(texts ? { head: quote(x.head), texts, ...(whole(x.more) ? { more: x.more } : {}) } : { text }), ...years, ...(x.first === true && years.years ? { first: true } : {}), ...(x.n === undefined ? {} : { n: x.n, of: x.of, from: x.from, to: x.to, ...(x.gaps ? { gaps: true } : {}), ...(whole(x.rest) ? { rest: x.rest } : {}) }) };
}

/**
 * May a report be signed for these returns, dates and answers? Every rule the page applies is applied here again, the quick ones first, so that no
 * request can keep the server busy. Throws IssueError if not.
 * @param {{returns:number[], dates:string[], ppy:number, period_start:string, period_end:string, said?:object, read?:object}} body  what the page sent.
 *   `read` is how the page read the file: { layout: 'table'|'table-turned' (years by months) with above (the cells above the table), names (what its rows are
 *   named: a list of cells for each), others (the names of its other rows) and tables (how many the file has), or column
 *   and rows (null, or the names in the file: { heads, chosen, others, more }),
 *   units: 'percent' or 'decimal' (what the issuer said about numbers without a sign) or 'signed', unused (how many parts of the file that look like returns were not read), marked (the dates of the returns that the file marks as estimates), sheet, from: 'returns'|'balances'|'profits'|'totals'|'factors', flows: 'none'|'unit' (see flowsProblem in ingest.js), start, hidden_rows, trades }.
 *   `said` holds the answers about days without trading, { closed, open }, each exactly what was asked: { n, first }.
 * @returns the block "What was submitted": facts, and the sentences a reader sees. We word them; the only words of the issuer's are the heading of the
 *   column, or the headings and row names of the table, and the name of the sheet, each as one cell of the file has it.
 */
export function checkSubmission(body, now = Date.now()) {
  const { returns, dates, period_start: start, period_end: end, said } = body, ppy = Number(body.ppy), n = Array.isArray(returns) ? returns.length : 0;
  if (n < 2) throw new IssueError('A valid return series is required to issue a Verified Report.');
  if (n > MAX_POINTS) throw new IssueError(`A Verified Report can cover ${many(MAX_POINTS)} returns at most.`);
  const read = body.read && typeof body.read === 'object' ? body.read : {}, refuse = (why) => { if (why) throw new IssueError(why); };
  refuse(OGIngest.reportProblem({ trades: read.trades === true, ppy, dated: !(dates == null || (Array.isArray(dates) && !dates.length)) }));
  if (!Array.isArray(dates) || dates.length !== n) throw new IssueError('The dates and the returns don\u2019t belong together. Add your file again and run the audit before issuing.');
  const days = dates.map(realDay), last = days[n - 1], ends = days.every((d) => d >= OLDEST) ? OGIngest.closing(days, ppy) : days, bad = days.findIndex((d, i) => !(d >= OLDEST && !OGIngest.stillOpen(ends[i], ppy, now)));
  if (bad >= 0) throw new IssueError(Number.isNaN(days[bad]) ? `\u201c${String(dates[bad]).slice(0, 20)}\u201d is not a date we can read. Write each date as 2024-01-31.` : `The date ${iso(days[bad])} is ${days[bad] < OLDEST ? 'before 1900. Check the dates.' : days[bad] > now + DAY ? 'in the future. Check the dates.' : `in a ${ppy === 12 ? 'month' : 'week'} that hasn\u2019t ended. Leave out its return.`}`);
  const back = days.findIndex((d, i) => i && d <= days[i - 1]);
  if (back > 0) throw new IssueError(days[back] === days[back - 1] ? `Two returns have the date ${iso(days[back])}. Keep one return for each date.` : 'The dates are not in order. Sort your file by date and run the audit again.');

  const [a, b] = [realDay(start), realDay(end)];
  if (!start || !end) throw new IssueError('Enter the first and last date of the returns. They are printed on the report, so a reader can see whether it covers the whole track record.');
  if (Number.isNaN(a) || Number.isNaN(b) || !OGIngest.fitsPeriod(start, days[0], ppy) || !OGIngest.fitsPeriod(end, last, ppy)) throw new IssueError(`Your file runs from ${iso(days[0])} to ${iso(last)}. Enter those dates, or add the file the report should cover.`);

  if (OGIngest.spacingOf(days).ppy !== ppy) throw new IssueError('Your dates and the return frequency don\u2019t match. Correct the frequency and run the audit again before issuing.');
  refuse(OGIngest.periodProblem(days, ppy));
  // Before looking at each day: far too few returns for the time they span.
  if (ppy === 252 && n < 0.6 * ((last - days[0]) / DAY / 7) * 5) throw new IssueError(`Those dates span about ${((last - days[0]) / (365.25 * DAY)).toFixed(1)} years, which doesn\u2019t fit ${many(n)} daily returns. Include every trading day, and enter 0 for a day with no trading.`);
  if (returns.some((x) => typeof x !== 'number' || !Number.isFinite(x))) throw new IssueError('Every return must be a number. A blank is not a 0% return: enter 0 for a period with no trading.');
  refuse(OGIngest.numbersProblem(returns));

  // Day by day, and before 1986, where we don't know each holiday, by count.
  const answers = said && typeof said === 'object' ? said : {}, { problem, stated, asked, said: ok } = OGIngest.checkDays(days, returns, answers);
  refuse(problem);
  if ((answers.closed && !ok.closed) || (answers.open && !ok.open)) throw new IssueError('Your answer about days without trading doesn\u2019t belong to these returns. Run the audit again and answer the question that appears.');

  const big = OGIngest.large(returns); if (big.length && answers.large !== big.length) throw new IssueError(`${OGIngest.largeAsk(big, days, ppy)} Run the audit again and say whether this is right.`);
  // A total that starts again each January can stand under any heading. The page asks, and so does this.
  const again = read.from === 'returns' ? OGIngest.startsAgain(returns, days, ppy) : '', headed = typeof read.column === 'string' ? words(read.column) : ''; if (again && answers.own !== true) throw new IssueError(`${OGIngest.againText(headed, again)} Run the audit again and say whether this is right.`);
  // A page loaded before tables were told apart sends no `column` for them. A file without a heading has the column null.
  const from = read.from, table = read.layout === 'table' || read.layout === 'table-turned';
  if (!['returns', 'balances', 'profits', 'totals', 'factors'].includes(from) || (table ? !Array.isArray(read.above) || !Array.isArray(read.names) : read.column === undefined || read.rows === undefined)) throw new IssueError('This page is out of date. Load it again, add your file and run the audit again.');
  if (!Number.isSafeInteger(read.unused)) throw new IssueError('This page is out of date. Load it again, add your file and run the audit again.');
  if (read.unused > 0) throw new IssueError('Part of your file looks like returns and wasn\u2019t used. Correct the file, or remove what doesn\u2019t belong, and run the audit again.');
  const units = ['percent', 'decimal', 'signed'].includes(read.units) ? read.units : undefined;
  refuse(OGIngest.unitsProblem({ values: returns, ppy, from, units }));
  const given = new Set(Array.isArray(read.marked) ? read.marked : []), marked = dates.filter((d) => given.has(d));
  // What the issuer says about money added or taken out. Pages loaded before that question had two answers send no_flows.
  const flows = read.flows === 'none' || read.flows === 'unit' && from === 'balances' ? read.flows : read.no_flows === true && from === 'balances' ? 'none' : null;
  refuse(OGIngest.flowsProblem(from, flows));
  const value = Number(read.start), hidden = Number(read.hidden_rows), tables = Number(read.tables);
  if (from === 'profits' && !(value > 0 && Number.isFinite(value))) throw new IssueError('Enter the account value you started with, and run the audit again.');
  const column = table ? null : words(read.column), sheet = words(read.sheet), above = table ? cells(read.above) : [], names = table ? rowNames(read.names) : [], others = table ? rowNames(read.others) : [], more = table && Array.isArray(read.others) ? read.others.length : 0,
    out = { ...(table ? { layout: read.layout, title: above.length === 1 ? above[0] : null, ...(above.length > 1 ? { headings: above } : {}), ...(names.length ? { rows: names } : {}) } : { column }), from }, text = [], what = { returns: 'returns', balances: flows === 'unit' ? 'values' : 'balances', profits: 'profit amounts', totals: 'running totals', factors: 'growth factors' }[from];
  if (table) text.push(`The ${what} come from a table with a ${read.layout === 'table' ? 'row for each year and a column for each month' : 'column for each year and a row for each month'}${OGIngest.tableWords(above, names)}.`
    + (others.length ? ` The table also has rows named ${OGIngest.tableWords([], others).replace(/^, in the rows (named|that say) /, '')}, which this report doesn\u2019t cover.` : more > 0 && more < 1000 ? ` The table has ${more + 1} rows for each year, and the issuer chose one of them.` : '')
    + (tables > 1 && tables < 1000 && Number.isSafeInteger(tables) ? ` The file has ${tables} such tables, and the issuer chose this one.` : ''));
  else text.push(column ? `The ${what} come from a column that the issuer headed \u201c${column}\u201d.` : `The column of ${what} had no heading.`);
  // Several columns of dates: which one was used, and which weren't.
  if (!table && read.when !== undefined) {
    const w = read.when, l = w && Array.isArray(w.others) ? w.others.slice(0, 12).map((x) => (x ? words(x) : null)) : []; if (!l.length || !['later', 'same', 'named', 'chosen'].includes(w.how)) throw new IssueError('This page is out of date. Load it again, add your file and run the audit again.');
    const d = { used: w.used ? words(w.used) : null, how: w.how, others: l }; out.dates_from = { column: d.used, chosen_by: d.how === 'chosen' ? 'issuer' : 'the dates themselves', not_used: l }; text.push(OGIngest.dateNote(d));
  }
  // Rows for several names, such as the accounts of a household: which of them, and what else the file holds.
  const rows = !table && read.rows && typeof read.rows === 'object' ? read.rows : null, row = (l) => (Array.isArray(l) ? l.slice(0, 5).map((x) => words(x) || '') : []);
  if (rows) {
    if (!Array.isArray(rows.heads) || !Array.isArray(rows.others) || !rows.others.length || rows.chosen !== null && !Array.isArray(rows.chosen)) throw new IssueError('This page is out of date. Load it again, add your file and run the audit again.');
    const n = { fact: rows.fact === true && rows.chosen === null, heads: rows.heads.slice(0, 5).map((x) => (x === null ? null : words(x) || '')), chosen: rows.chosen && row(rows.chosen), others: rows.others.slice(0, 60).map(row), more: Number.isSafeInteger(rows.more) && rows.more > 0 && rows.more < 1e6 ? rows.more : 0 };
    out.rows = { headings: n.heads, ...(n.chosen ? { chosen: n.chosen } : n.fact ? { changes: n.others } : { one_record_under: n.others }) }; text.push(OGIngest.nameNote(n));
  }
  // What the file writes about its own returns, such as “Hypothetical” above some of the years, and the calendar year a table of fiscal years begins in.
  const notes = (Array.isArray(read.notes) ? read.notes : []).map((x) => fileNote(x, n + 1));
  if (notes.length > 100 || notes.includes(null)) throw new IssueError('We can\u2019t put what your file writes about its returns into a report. Shorten those lines or headings in your file, and run the audit again.');
  if (notes.length) { out.notes_in_file = notes; text.push(OGIngest.fileNotes(notes)); }
  const fiscal = table && read.fiscal; if (fiscal) { if (!/^(19|20)\d\d$/.test(fiscal.row) || !(fiscal.month > 0 && fiscal.month < 12 && Number.isInteger(fiscal.month)) || !['before', 'same'].includes(fiscal.start)) throw new IssueError('Say which year your table begins in, and run the audit again.'); text.push(OGIngest.fiscalNote(fiscal, 'The issuer says')); }
  if (read.joined !== undefined) {
    const l = Array.isArray(read.joined) ? read.joined.map((x) => words(x)).filter(Boolean) : []; if (sheet || l.length < 2 || l.length > 60 || l.length !== read.joined.length) throw new IssueError('We can\u2019t put the names of these sheets into a report. Put the whole record on one sheet, and run the audit again.');
    out.joined_sheets = l; text.push(`The issuer\u2019s file has one sheet for each year. ${l.length} sheets were joined into one record: ${l.map((x) => `\u201c${x}\u201d`).join(', ')}.`);
  }
  // Sheets with numbers that aren't part of this record, and what the joined ones say: named, each with what sets it apart.
  const past = () => new IssueError('We can\u2019t put the names and headings of your sheets into a report. Put the whole record on one sheet, and run the audit again.'), each = (l, f) => { if (l === undefined) return []; if (!Array.isArray(l) || l.length > 250) throw past(); return l.map((x) => { const o = x && typeof x === 'object' ? f(x) : null; if (!o || Object.values(o).some((v) => v === null)) throw past(); return o; }); };
  const around = { out: each(read.sheets_left, (x) => ({ name: words(x.name) || null, why: ['head', 'hidden', 'rows', 'undated', 'years', 'twice', 'name', 'apart'].includes(x.why) ? x.why : null, ...(x.why === 'head' ? { head: words(x.head) || null } : {}) })),
    heads: read.joined === undefined ? [] : each(read.joined_heads, (x) => ({ head: words(x.head) || null, names: Array.isArray(x.names) && x.names.length && x.names.length <= 60 ? x.names.map((y) => words(y) || '') : null })), above: read.joined === undefined ? [] : each(read.joined_above, (x) => ({ name: words(x.name) || null, text: words(x.text) || null })) };
  if (sheet) { out.sheet = sheet; text.push(`The issuer\u2019s file has several sheets with numbers. These come from the sheet named \u201c${sheet}\u201d.`); }
  const joinsaid = OGIngest.joinNote(around); if (joinsaid) { text.push(joinsaid); if (around.out.length) out.sheets_left_out = around.out; if (around.above.length) out.above_on_sheets = around.above; }
  text.push({
    returns: 'They were submitted as returns.',
    balances: flows === 'unit' ? 'The returns were worked out from them. The issuer says that these are values per share or an index, so that money added or taken out doesn\u2019t change them. ' + OGIngest.PAYOUT
      : 'The returns were worked out from them, so a deposit would look like a gain. The issuer says that no money was added or taken out during this period.',
    profits: `The returns were worked out from them, on a starting account value of ${value.toLocaleString('en-US')} that the issuer gave. Money added or taken out would make them wrong. The issuer says that no money was added or taken out during this period.`,
    totals: 'The returns were worked out from them.',
    factors: 'The returns were worked out from them: a factor of 1.004 is a gain of 0.4%.' }[from]);
  if (flows && from !== 'returns' && from !== 'totals') out.flows = flows; if (from === 'profits') out.start = value;
  if (Number.isSafeInteger(hidden) && hidden > 0 && hidden < 1e6) { out.hidden_rows = hidden; text.push(`${many(hidden)} ${hidden === 1 ? 'row was' : 'rows were'} hidden in the issuer\u2019s spreadsheet. The numbers in ${hidden === 1 ? 'it' : 'them'} are included.`); }
  if (big.length) { out.large_returns = big.length; text.push(`${big.length === 1 ? 'One return is' : `${many(big.length)} returns are`} far larger than the others. ${OGIngest.largeList(big, days, ppy)}. The issuer says that ${big.length === 1 ? 'it is' : 'they are'} right.`); }
  if (again) { out.like_a_total = again; text.push(OGIngest.againNote(headed, again)); }
  const tucked = Number(read.hidden_columns); if (Number.isSafeInteger(tucked) && tucked > 0 && tucked < 1e4) { out.hidden_columns = tucked; text.push(`${many(tucked)} ${tucked === 1 ? 'column was' : 'columns were'} hidden in the issuer\u2019s spreadsheet. The numbers in ${tucked === 1 ? 'it' : 'them'} are included.`); }
  const month = ppy === 12 ? OGIngest.monthsOf(days) : [], moved = month.findIndex((m, i) => m % 12 !== new Date(days[i]).getUTCMonth());
  if (moved >= 0) out.moved_dates = true;
  if (moved >= 0) text.push(`The dates are the file\u2019s own. Some fall just before or after the end of a month, such as ${dates[moved]}.`);
  if (from === 'returns' && (units === 'percent' || units === 'decimal')) { out.units = units; text.push(`The numbers had no percent sign. The issuer says that 0.5 means ${units === 'percent' ? '0.5%' : '50%'}.`); }
  if (marked.length) { out.marked_returns = marked.length; text.push(OGIngest.markedNote(marked, ppy, 'The issuer\u2019s')); }
  const aside = Array.isArray(read.aside) ? read.aside.map((x) => words(x)).filter(Boolean) : []; if (aside.length) { out.rows_left_out = aside.slice(0, 8); text.push(OGIngest.asideNote(aside.slice(0, 8), aside.length - Math.min(8, aside.length))); }
  if (read.figures !== undefined) {
    const l = Array.isArray(read.figures) ? read.figures.map((x) => words(x)).filter(Boolean) : []; if (!l.length || l.length > 8 || l.length !== read.figures.length) throw new IssueError('We can\u2019t put the rows without a date into a report. Remove them from your file, and run the audit again.');
    out.rows_called_figures = l; text.push(OGIngest.figureNote(l));
  }
  if (ok.closed) out.days_without_return = asked.closed.n; if (ok.open) out.returns_on_closed_days = asked.open.n;
  return { ...out, text: text.concat(stated) };
}

/**
 * Re-run the audit and derive the signable facts from the raw returns.
 * @param {number[]} returns
 * @param {{nTrials?:number, ppy?:number, dates?:string[]}} opts
 * @returns {{verdict:string, metrics:object, notes:string[], commitment:string, sealed:string}} `notes`: what a reader should know, in our words. `sealed` is the exact text the
 *          commitment is the SHA-256 of. It goes back to the issuer once, to reveal later; never store it.
 * @throws if the returns are missing/invalid/too large.
 */
export function recomputeForAttestation(returns, opts = {}) {
  if (!Array.isArray(returns) || returns.length < 2) throw new Error('returns required');
  if (returns.length > MAX_POINTS) throw new Error('too many return points');
  if (returns.some((x) => typeof x !== 'number' || !isFinite(x))) throw new IssueError('Every return must be a number. A blank is not a 0% return: enter 0 for a period with no trading.');
  const nums = returns.slice();
  // The page asks before it audits these. Never sign them, whoever sends them: a balance scores like a perfect strategy.
  const wrong = OGIngest.numbersProblem(nums); if (wrong) throw new IssueError(wrong);

  // The count is signed into the report. Never fill in 1 for a missing one: it is the most flattering value.
  const nTrials = Number(opts.nTrials);
  if (!(Number.isSafeInteger(nTrials) && nTrials >= 1)) throw new IssueError('Enter how many configurations you tried, as a whole number of 1 or more.');
  const ppy = Number(opts.ppy);
  if (!FREQUENCIES[ppy]) throw new IssueError('Choose daily, weekly or monthly as the return frequency.');

  const res = OG.validate(nums, { nTrials, periodsPerYear: ppy });

  if (OG.tooGood(res)) throw new IssueError(OGIngest.reportProblem({ ppy, dated: true, tooGood: true }));

  // A fingerprint of everything the verdict depends on, so whoever is shown this file can work the verdict out again.
  const n = nums.length, split = n - OG.holdoutCount(n);
  // With the date of each return, so that a reader can lay it beside statements from the administrator or broker.
  const sealed = JSON.stringify({ dates: opts.dates, returns: nums, split, n, ppy, trials: nTrials });
  const commitment = crypto.createHash('sha256').update(sealed).digest('hex');

  return {
    verdict: res.verdict,
    metrics: {
      dsr: res.deflatedSharpe,
      in_sharpe: res.inSampleSharpe,
      oos_sharpe: res.outOfSampleSharpe,
      n_periods: res.nPeriods,
      n_trials: res.nTrials,
      n_last: res.nHoldout,
      periods_per_year: ppy,
    },
    notes: res.verdict === 'LIKELY_REAL' ? OG.readerNotes(nums, nTrials, ppy, (i) => (opts.dates ? OGIngest.whenText(opts.dates.map(realDay), i, ppy) : '')) : [],
    commitment,
    sealed,
  };
}
