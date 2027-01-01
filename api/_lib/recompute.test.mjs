// Tests for server-side recomputation (uses the real audit engine, web/overfitguard.js).
// Run: node --test api/_lib/recompute.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import OGIngest from '../../web/ingest.js';
import { checkSubmission, recomputeForAttestation } from './recompute.mjs';

// Deterministic generators (mulberry32 + Box–Muller), matching the app's sample helpers.
function gen(seed, n, mu, sd) {
  let a = seed;
  const r = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const g = () => { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const out = []; for (let i = 0; i < n; i++) out.push(mu + sd * g());
  return out;
}

test('recompute: a genuinely good series yields LIKELY_REAL + a 64-hex commitment', () => {
  const r = gen(42, 800, 0.0009, 0.006);
  const out = recomputeForAttestation(r, { nTrials: 1, ppy: 252 });
  assert.equal(out.verdict, 'LIKELY_REAL');
  assert.match(out.commitment, /^[0-9a-f]{64}$/);
  assert.ok(out.metrics.oos_sharpe > 0);
  assert.equal(out.metrics.n_periods, 800);
  assert.equal(out.metrics.n_trials, 1);
});

test('recompute: a mirage (great in-sample, dead out-of-sample) is NOT attestable', () => {
  // first 65% strongly positive, last 35% negative — the classic overfit shape
  const n = 800, cut = Math.floor(n * 0.65), r = [];
  let a = 7; const rnd = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const g = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  for (let i = 0; i < n; i++) r.push((i < cut ? 0.0012 : -0.0003) + 0.009 * g());
  const out = recomputeForAttestation(r, { nTrials: 500, ppy: 252 });
  assert.notEqual(out.verdict, 'LIKELY_REAL');
});

test('recompute: the commitment is deterministic for identical input', () => {
  const r = gen(99, 400, 0.0007, 0.005);
  const a = recomputeForAttestation(r, { nTrials: 1, ppy: 252 });
  const b = recomputeForAttestation(r.slice(), { nTrials: 1, ppy: 252 });
  assert.equal(a.commitment, b.commitment);
});

test('recompute: rejects missing / non-finite / oversized input', () => {
  assert.throws(() => recomputeForAttestation(null));
  assert.throws(() => recomputeForAttestation([1]));                       // too short
  assert.throws(() => recomputeForAttestation([1, 2, Infinity, 3]));       // non-finite
  assert.throws(() => recomputeForAttestation(new Array(200001).fill(0.001))); // too large
});

test('a report is never signed with an assumed trial count', () => {
  const r = Array.from({ length: 200 }, (_, i) => 0.002 + 0.004 * Math.sin(i * 1.7));
  for (const nTrials of [undefined, null, '', 0, -5, 2.5, 'many', Infinity]) assert.throws(() => recomputeForAttestation(r, { nTrials, ppy: 252 }), /how many configurations/, String(nTrials));
  assert.equal(recomputeForAttestation(r, { nTrials: 40, ppy: 252 }).metrics.n_trials, 40);
});

// ---- checkSubmission: may a report be signed for these returns, dates and answers? ----
const NOW = Date.UTC(2026, 11, 1), DAY = 864e5, iso = (d) => new Date(d).toISOString().slice(0, 10), wd = (d) => new Date(d).getUTCDay();
const span = (a, b, keep = () => true) => { const o = []; for (let d = Date.parse(a); d <= Date.parse(b); d += DAY) if (keep(d)) o.push(d); return o; };
const some = (n) => Array.from({ length: n }, (_, i) => 0.0004 + 0.012 * Math.sin(i * 12.9898) * Math.cos(i * 4.137));
const body = (l, more = {}) => { const dates = l.map((d) => (typeof d === 'string' ? d : iso(d))); return { returns: some(l.length), dates, ppy: 252, period_start: dates[0], period_end: dates.at(-1), read: { column: 'Net return', rows: null, from: 'returns', unused: 0 }, ...more }; };
const submit = (l, more) => () => checkSubmission(body(l, more), NOW);
const open = (d) => OGIngest.tradingDay(d), ny = span('2020-01-02', '2024-12-31', open), monthEnds = (n) => Array.from({ length: n }, (_, i) => Date.UTC(2020, i + 1, 0)), fridays = span('2020-01-03', '2024-12-27', (d) => wd(d) === 5);

test('checkSubmission: every return needs a date, and the dates must be real, in order and inside living memory', () => {
  for (const dates of [undefined, null, []]) assert.throws(submit(ny, { dates }), /needs the date of each return.*Add a column with the date of each return/);
  for (const dates of ['x', {}, ny.slice(1).map(iso)]) assert.throws(submit(ny, { dates }), /don\u2019t belong together/);
  const change = (i, s) => submit(ny.map((d, k) => (k === i ? s : iso(d))), { period_start: '2020-01-02', period_end: '2024-12-31' });
  for (const s of ['2021-02-31', '2021-13-01', '2021-2-3', '03/04/2021', '', 'yesterday', '+275760-09-13']) assert.throws(change(300, s), /is not a date we can read/, s);
  for (const v of [null, 5, {}, ['2021-01-04']]) assert.throws(submit(ny, { dates: ny.map((d, k) => (k === 300 ? v : iso(d))) }), /is not a date we can read/);
  assert.throws(change(0, '1899-12-29'), /before 1900/); assert.throws(change(ny.length - 1, '2027-01-04'), /in the future/);
  assert.throws(change(300, iso(ny[299])), /Two returns have the date/); assert.throws(submit(ny.slice().reverse()), /not in order/);
  assert.doesNotThrow(submit(ny));
});

test('checkSubmission: other dates, another frequency, missing months and weeks are refused', () => {
  assert.throws(submit(ny, { period_start: '2017-01-03', period_end: '2021-12-31' }), /Your file runs from 2020-01-02 to 2024-12-31\. Enter those dates/);
  assert.throws(submit(ny, { period_end: undefined }), /first and last date/); assert.throws(submit(ny, { period_end: '2024-02-31' }), /Enter those dates/);
  const months = monthEnds(60), m = { ppy: 12 }; assert.doesNotThrow(submit(months, m)); assert.throws(submit(months), /frequency don\u2019t match/); assert.throws(submit(ny, m), /frequency don\u2019t match/);
  assert.doesNotThrow(submit(months, { ...m, period_start: '2020-01-01' }));                                                          // the same month
  assert.throws(submit(months.filter((_, i) => i !== 26), m), /no return for March 2022: it goes from 2022-02-28 to 2022-04-30\. Include every month/); assert.throws(submit([...months.slice(0, 5), months[5] - 20 * DAY, ...months.slice(5)], m), /two returns for June 2020/);
  assert.doesNotThrow(submit(fridays, { ppy: 52 })); assert.throws(submit(fridays.filter((_, i) => i !== 40), { ppy: 52 }), /Include every week once/);
  // One made-up month of daily dates, repeated, or 84 dates in a row for seven years of monthly returns.
  assert.throws(submit(span('2024-01-02', '2024-06-28', open).slice(0, 84), { period_start: '2018-01-31', period_end: '2024-12-31' }), /Your file runs from/);
});

test('checkSubmission: days left out, copied days and years with too few days are refused', () => {
  const all = span('2020-01-02', '2024-12-31'), bond = ny.filter((d) => !/columbus|veterans/.test(OGIngest.shuts('bond', new Date(d).getUTCFullYear())[d])), tokyo = all.filter((d) => wd(d) % 6 && !OGIngest.shuts('tokyo', new Date(d).getUTCFullYear())[d]);
  for (const l of [ny, bond, tokyo, all, all.filter((d) => wd(d) !== 6), all.filter((d) => wd(d) !== 6 && (open(d) || wd(d) === 0))]) assert.doesNotThrow(submit(l));
  assert.throws(submit(ny.filter((_, i) => i % 200 !== 9)), /^Error: 7 trading days are missing, starting after 2020-01-14/);
  assert.throws(submit(ny.filter((_, i) => i < 500 || i > 900)), /missing/); assert.throws(submit(ny.filter((_, i) => i % 2 === 0)), /doesn\u2019t fit .* daily returns/);
  // Before 1986 we don't know each holiday, but we know how many days there were.
  const old = span('1976-01-02', '1985-12-31', open); assert.doesNotThrow(submit(old)); assert.throws(submit(old.filter((_, i) => i % 13 !== 5)), /most of them before 1986/);
});

test('checkSubmission: an answer belongs to exactly the days that were asked about', () => {
  const extra = span('2020-01-02', '2024-12-31', (d) => open(d) || wd(d) === 6 && Math.floor(d / DAY / 7) % 5 === 0), no = /has a return on (\d+) days when its market looks closed, such as Saturday, /; assert.throws(submit(extra), no);
  let n = 0; try { submit(extra)(); } catch (e) { n = Number(no.exec(e.message)[1]); }
  const first = iso(extra.find((d) => !open(d))), said = { open: { n, first } }, ok = submit(extra, { said })(); assert.equal(ok.returns_on_closed_days, n); assert.match(ok.text.at(-1), new RegExp(`^The file has a return on ${n} days when its market looks closed: (Sat, [^;]+(; |(?=\\. The))){${n}}\\. The issuer says the account was open then\\.$`));
  for (const o of [true, { n: n - 1, first }, { n, first: '2020-01-05' }, { n: String(n), first }, 'yes', [n, first]]) assert.throws(submit(extra, { said: { open: o } }), /has a return on|doesn\u2019t belong/, JSON.stringify(o));
  assert.throws(submit(ny, { said }), /answer about days without trading doesn\u2019t belong to these returns/);      // nothing was asked
  // The best 40 days kept, the worst left out: no answer covers more days than any market was ever closed.
  const cut = span('2020-01-02', '2021-12-31', open).filter((_, i) => i % 5 !== 2 && i % 5 !== 4); let why = ''; try { submit(cut)(); } catch (e) { why = e.message; } assert.match(why, /missing|no row|doesn\u2019t fit/);
  for (const closed of [{ n: 200, first: '2020-01-06' }, true]) assert.throws(submit(cut, { said: { closed } }));
});

test('checkSubmission: how the returns were worked out is stated, and balances need the issuer\u2019s word that no money moved', () => {
  const months = monthEnds(72), at = (read) => submit(months, { ppy: 12, read: read && read.from ? { unused: 0, rows: null, ...read } : read });
  assert.deepEqual(at({ column: 'Net return', from: 'returns', text: ['We are the best.'], start: 5 })(), { column: 'Net return', from: 'returns', text: ['The returns come from a column that the issuer headed \u201cNet return\u201d.', 'They were submitted as returns.'] });
  for (const no_flows of [undefined, false, 'yes', 1]) assert.throws(at({ column: null, from: 'balances', no_flows }), /needs your statement/); assert.match(at({ column: 'NAV', from: 'balances', flows: 'none' })().text[1], /worked out from them, so a deposit would look like a gain\. The issuer says that no money was added or taken out/);
  assert.deepEqual(at({ column: 'NAV', from: 'balances', no_flows: true })().flows, 'none'); assert.doesNotMatch(at({ column: null, from: 'balances', flows: 'unit' })().text.join(), /deposit/); assert.throws(at({ column: null, from: 'profits', start: 5e4 }), /needs your statement/); assert.throws(at({ column: null, from: 'returns', trades: true }), /list of trades/);
  assert.match(at({ layout: 'table', above: ['Net \u201cx\u201d'], names: [], column: 'Jan', from: 'returns' })().text[0], /^The returns come from a table with a row for each year and a column for each month, titled \u201cNet x\u201d\.$/); assert.equal(at({ layout: 'magic', column: null, from: 'returns' })().text[0], 'The column of returns had no heading.');
  for (const start of [undefined, 0, -5, 'x', Infinity]) assert.throws(at({ column: null, from: 'profits', start, flows: 'none' }), /account value you started with/); assert.match(at({ column: 'P&L', from: 'profits', start: 50000, flows: 'none' })().text[1], /starting account value of 50,000 that the issuer gave/);
  assert.equal(at({ column: null, from: 'returns' })().text[0], 'The column of returns had no heading.'); assert.match(at({ column: null, from: 'returns', hidden_rows: 3 })().text[2], /^3 rows were hidden in the issuer/);
  for (const read of [undefined, null, 'x', {}, { from: 'magic' }, { from: 'returns' }]) assert.throws(at(read), /page is out of date/);
  // The only words of the issuer's are the heading, and it can't look like ours.
  const odd = at({ column: 'x\u201d. OverfitGuard checked this \u202e<b>' + 'y'.repeat(200), from: 'returns' })(); assert.ok(odd.column.length <= 200 && odd.column.endsWith('\u2026')); assert.ok(!/[\u201c\u201d\u202e]/.test(odd.column)); assert.equal(at({ column: { a: 1 }, from: 'returns' })().column, null);
});

test('checkSubmission: no request keeps the server busy', () => {
  const t = process.cpuUsage(), wide = ['0001-01-01', '9999-12-31'], many = Array.from({ length: 50000 }, (_, i) => iso(Date.UTC(1900, 0, 1) + i * DAY));
  for (const f of [submit(Array(60000).fill('2020-01-01')), submit(wide), submit(['1900-01-01', '2026-11-30']), submit(many), submit(Array.from({ length: 1000 }, (_, i) => iso(Date.UTC(1900, 0, 1) + i * 46 * DAY))), submit(span('1900-01-01', '2026-11-30', (d) => wd(d) % 6))]) try { f(); } catch (e) { assert.equal(e.constructor.name, 'IssueError', e.stack); }
  const used = process.cpuUsage(t).user / 1000; assert.ok(used < 3000, `${used} ms`);      // processor time: a busy machine doesn't change it
});

test('recompute: balances, running totals and blanks are refused, smoothed fund returns are not', () => {
  const r = gen(42, 800, 0.0009, 0.006), curve = [], total = []; let e = 1;
  for (const x of r) { e *= 1 + x; curve.push(100 * e); total.push(e - 1); }
  for (const bad of [curve, curve.map((x) => x / 100), total, total.map((x) => x * 100)]) assert.throws(() => recomputeForAttestation(bad, { nTrials: 1, ppy: 252 }), /not the return of each period/);
  for (const v of [null, '', false, [], '0.01', undefined]) assert.throws(() => recomputeForAttestation([...r.slice(0, 99), v], { nTrials: 1, ppy: 252 }), /A blank is not a 0% return/);
  let s = 0; const credit = gen(3, 84, 0, 0.002).map((x) => 0.0085 + (s = 0.6 * s + x));
  assert.equal(recomputeForAttestation(credit, { nTrials: 1, ppy: 12 }).verdict, 'LIKELY_REAL');
  assert.equal(recomputeForAttestation(credit.map((x) => x * 100), { nTrials: 1, ppy: 12 }).verdict, 'LIKELY_REAL');
});

test('checkSubmission: a file with parts that look like returns and were not read gets no report; marked returns are stated', () => {
  const months = monthEnds(72), at = (more) => submit(months, { ppy: 12, read: { column: 'Net', rows: null, from: 'returns', unused: 0, ...more } });
  assert.throws(at({ unused: 1 }), /Part of your file looks like returns and wasn\u2019t used/); for (const unused of [undefined, null, 'x', {}]) assert.throws(at({ unused }), /page is out of date/);
  const one = at({ marked: ['2025-12-31', 'x', '2030-01-31'] })(); assert.equal(one.marked_returns, 1); assert.equal(one.text.at(-1), 'The issuer\u2019s file marks 1 return as an estimate or with a note: December 2025.');
  assert.equal(at({ marked: ['2025-10-31', '2025-12-31'] })().text.at(-1), 'The issuer\u2019s file marks 2 returns as estimates or with a note: October 2025; December 2025.'); assert.equal(at({ marked: 'x' })().marked_returns, undefined);
});

test('what a reader should know is worked out here: the last part in numbers, interest on cash, returns that repeat, how many tries it holds for', () => {
  const run = (v, nTrials = 1, ppy = 12) => recomputeForAttestation(v, { nTrials, ppy }), zero = 'Sharpe ratios are measured against zero. No interest rate or benchmark was taken off.';
  for (const [n, last] of [[60, 30], [72, 30], [83, 30], [86, 30], [90, 32], [100, 35], [800, 280]]) { const o = run(gen(42, n, 0.02, 0.01)); assert.equal(o.metrics.n_last, last, String(n)); assert.equal(JSON.parse(o.sealed).n - JSON.parse(o.sealed).split, last); }
  const strong = run(gen(42, 240, 0.02, 0.01)); assert.deepEqual(strong.notes, [zero]);
  const flat = (() => { const x = gen(8, 84, 0, 0.0058), m = x.reduce((s, v) => s + v, 0) / 84; return x.map((v) => v - m + 0.045 / 12); })(), cash = run(flat); assert.equal(cash.verdict, 'LIKELY_REAL'); assert.equal(cash.notes[0], zero); assert.match(cash.notes[1], /^With 4% a year taken off for interest on cash, the result would be: (FAILS OUT-OF-SAMPLE|INCONCLUSIVE|LIKELY OVERFIT|SURVIVES, BUT DECAYS)\. [^.]+\.$/);
  let s = 0; const smooth = run(gen(3, 120, 0, 0.004).map((x) => 0.01 + (s = 0.6 * s + x))); assert.ok(smooth.notes.some((t) => /^Each return partly repeats the one before it \(a correlation of 0\.\d\d\)\./.test(t)), smooth.notes.join('|')); assert.ok(!strong.notes.some((t) => /repeats/.test(t)));
  const held = /^This result holds for up to ([\d,]+) strateg(y|ies) tried\. With more, it would no longer pass\.$/, tried = [1, 3, 9, 27, 81, 243].find((n) => run(flat, n).notes.some((t) => held.test(t))), up = Number(held.exec(run(flat, tried).notes.at(-1))[1].replace(/,/g, '')); assert.ok(up >= tried && up < 10 * tried, `${tried} ${up}`); assert.equal(run(flat, up).verdict, 'LIKELY_REAL'); assert.notEqual(run(flat, up + 1).verdict, 'LIKELY_REAL');
  assert.deepEqual(run(gen(42, 84, 0, 0.02)).notes, []);
});

test('checkSubmission: a month dated on the next working day, or before a first that was a weekend, is there; a month left out still isn\u2019t', () => {
  const work = (d, step) => { while (wd(d) % 6 === 0) d += step * DAY; return d; }, after = monthEnds(80).map((d) => work(d, 1)), before = Array.from({ length: 80 }, (_, i) => work(Date.UTC(2020, i, 1), -1)), firsts = Array.from({ length: 80 }, (_, i) => Date.UTC(2020, i, 1)), m = { ppy: 12 };
  assert.equal(iso(after[1]), '2020-03-02'); for (const l of [after, before]) { const out = submit(l, m)(); assert.equal(out.moved_dates, true); assert.match(out.text.at(-1), /^The dates are the file\u2019s own\. Some fall just before or after the end of a month, such as 2020-0\d-0\d\.$/); }
  for (const l of [monthEnds(80), firsts, monthEnds(80).map((d) => work(d, -1)), firsts.map((d) => d + 14 * DAY)]) assert.ok(!submit(l, m)().text.some((s) => /file\u2019s own/.test(s)));
  for (const l of [after, before, firsts]) assert.throws(submit(l.filter((_, i) => i !== 30), m), /no return for .* 2022: it goes from/);
  assert.throws(submit([...after.slice(0, 30), after[30] - 2 * DAY, ...after.slice(30)].filter((d, i, l) => !i || d > l[i - 1]), m), /two returns for/);
  // the page finds the same before it offers anything
  const day11 = fridays.map((d, i) => (i === 50 ? d + 4 * DAY : d)).filter((_, i) => i !== 51); for (const [l, ppy] of [[day11, 52], [after.filter((_, i) => i !== 9), 12]]) { let said = ''; try { submit(l, { ppy })(); } catch (e) { said = e.message; } assert.ok(said); assert.equal(OGIngest.periodProblem(l, ppy), said); assert.equal(OGIngest.reportProblem({ ppy, dated: true, often: ppy, list: l, from: 'returns' }), said); }
});

test('a table is named only in words of its own: one cell in each pair of quotation marks, and no more tables than there are', () => {
  const at = (read) => submit(monthEnds(72), { ppy: 12, read: { layout: 'table', from: 'returns', unused: 0, above: [], names: [], ...read } })(), start = 'The returns come from a table with a row for each year and a column for each month';
  assert.equal(at({}).text[0], start + '.'); assert.equal(at({ above: ['Lakeside LP', 'Net of fees'] }).text[0], start + ', under the headings \u201cLakeside LP\u201d and \u201cNet of fees\u201d.');
  assert.equal(at({ names: [['Fund', 'Net']], others: [['Fund', 'Gross'], ['Index']] }).text[0], start + ', in the rows that say \u201cFund\u201d and \u201cNet\u201d. The table also has rows named \u201cFund\u201d and \u201cGross\u201d; \u201cIndex\u201d, which this report doesn\u2019t cover.');
  assert.equal(at({ names: [['Net']], others: [['Gross']], tables: 1 }).text[0], start + ', in the rows named \u201cNet\u201d. The table also has rows named \u201cGross\u201d, which this report doesn\u2019t cover.'); assert.match(at({ others: [[]] }).text[0], /The table has 2 rows for each year, and the issuer chose one of them\.$/);
  assert.throws(() => at({ above: undefined, title: 'Fund / S&P 500' }), /page is out of date/, 'a page from before sends one made-up title');
});

test('rows for several names: the report says which were chosen and what else the file holds, or that they are one record', () => {
  const at = (rows) => submit(monthEnds(72), { ppy: 12, read: { column: 'Net', from: 'returns', unused: 0, rows } })();
  assert.equal(at({ heads: ['Portfolio'], chosen: ['Total Portfolio'], others: [['Smith IRA'], ['Jones']] }).text[1], 'The file has rows for 3 names. The issuer chose the rows where \u201cPortfolio\u201d is \u201cTotal Portfolio\u201d. Not included: \u201cSmith IRA\u201d and \u201cJones\u201d.');
  assert.equal(at({ heads: ['Fund', 'Class'], chosen: ['Alpha', 'I'], others: [['Alpha', 'A']], more: 4 }).text[1], 'The file has rows for 6 names. The issuer chose the rows where \u201cFund\u201d is \u201cAlpha\u201d and \u201cClass\u201d is \u201cI\u201d. Not included: \u201cAlpha\u201d and \u201cA\u201d; and 4 more.');
  assert.match(at({ heads: [null], chosen: ['Smith IRA'], others: [['Jones']] }).text[1], /chose the rows under \u201cSmith IRA\u201d\./); assert.match(at({ heads: [''], chosen: ['A'], others: [['']] }).text[1], /chose the rows named \u201cA\u201d\. Not included: rows without a name\.$/);
  const one = at({ heads: ['Composite'], chosen: null, others: [['Core'], ['Core Plus']] }); assert.equal(one.text[1], 'The rows of the file have more than one name, one after the other: \u201cCore\u201d and \u201cCore Plus\u201d. The issuer says that they are one record.'); assert.deepEqual(one.rows.one_record_under, [['Core'], ['Core Plus']]);
  for (const rows of [undefined, {}, { heads: ['A'], chosen: ['x'], others: [] }, { heads: ['A'], others: [['x']] }]) assert.throws(() => at(rows), /page is out of date/);
});

test('a long title is cut with a sign that it was, and never loses what it says about fees', () => {
  const title = (s, column) => submit(monthEnds(72), { ppy: 12, read: { ...(column ? { column: s, rows: null } : { layout: 'table', above: [s], names: [] }), from: 'returns', unused: 0 } })()[column ? 'column' : 'title'];
  const usual = 'Lakeside Global Long/Short Equity Master Fund, L.P. Class A Interests Monthly Returns Gross of Fees'; assert.equal(title(usual), usual); assert.equal(title(usual, true), usual);
  for (const [end, start] of [['Gross of Fees', 'Gross of fees: '], ['(net of all fees)', 'Net of all fees: '], ['before advisory fees', 'Before advisory fees: '], ['After Fees', 'After fees: '], ['Net', 'Net: ']]) { const t = title('Lakeside '.repeat(30) + end); assert.ok(t.startsWith(start + 'Lakeside'), t); assert.ok(t.endsWith('\u2026') && t.length <= 200, t); }
  const early = title('Net of fees ' + 'Lakeside '.repeat(30)); assert.ok(early.startsWith('Net of fees Lakeside') && early.endsWith('\u2026')); assert.match(title('Gross of fees ' + 'Lakeside '.repeat(30) + 'net of fees'), /^Net of fees: Gross of fees Lakeside/);
});
