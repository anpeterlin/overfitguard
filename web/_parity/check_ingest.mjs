// Real files people audit. Each case here once produced a confident verdict about the wrong numbers:
// the wrong column, decimal mark, sign scale or date order. Run: node --test web/_parity/check_ingest.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { createRequire } from "node:module";
const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const require = createRequire(import.meta.url);
const I = require(join(repo, "web", "ingest.js"));
const OverfitGuard = require(join(repo, "web", "overfitguard.js"));
const near = (a, b, tol = 1e-9) => { assert.equal(a.length, b.length, JSON.stringify(a)); a.forEach((x, i) => assert.ok(Math.abs(x - b[i]) < tol, `${i}: ${x} vs ${b[i]}`)); };
const col = (t) => { const r = I.parseInput(t); return [r.column, r.values]; };

test("numbers: accounting percents, European decimals, currency", () => {
  const cases = { "(0.40%)": -0.004, "($120.50)": -120.5, "$(120.50)": -120.5, "100.25-": -100.25, "0,004": 0.004, "-0,012": -0.012, "-0,4%": -0.004,
    "1.234,56": 1234.56, "12.345.678,90": 12345678.9, "1,234.56": 1234.56, "1,234": 1234, "1'234.50": 1234.5, "EUR 12.50": 12.5 };
  for (const [s, v] of Object.entries(cases)) near([I.cleanNum(s)], [v]);
  for (const s of ["N/A", "-", "", "2024-01-02", "12.5k"]) assert.ok(Number.isNaN(I.cleanNum(s)), s);
});

test("European files: decimal comma is settled by the whole column, semicolon beats comma", () => {
  near(I.parseReturns("0,004\n-0,012\n0,003"), [0.004, -0.012, 0.003]);
  near(I.parseReturns("Datum;Return %\n01.02.2024;0,412\n02.02.2024;-1,250\n05.02.2024;0,30"), [0.412, -1.25, 0.3]);
  near(I.parseReturns("Date;Balance\n01.02.2024;10.000,00\n02.02.2024;10.120,50"), [10000, 10120.5]);
  near(I.parseReturns("1,000\n1,250\n1,100"), [1000, 1250, 1100]);      // no evidence of a decimal comma: thousands
});

test("newest-first files are put in date order, in every date style", () => {
  const styles = [["2024-01-04", "2024-01-03", "2024-01-02"], ["1/31/24", "1/30/24", "1/29/24"], ["04/01/2024", "03/01/2024", "02/01/2024"],
    ["31.01.2024", "30.01.2024", "29.01.2024"], ["Mar-24", "Feb-24", "Jan-24"], ["Mar 2024", "Feb 2024", "Jan 2024"], ["2024-03", "2024-02", "2024-01"],
    ["Jan 4, 2024", "Jan 3, 2024", "Jan 2, 2024"], ["4-Jan-2024", "3-Jan-2024", "2-Jan-2024"], ["20240104", "20240103", "20240102"], ["2024.01.04 10:00", "2024.01.03 10:00", "2024.01.02 10:00"]];
  for (const d of styles) {
    const r = I.parseInput(`Date\tReturn\n${d[0]}\t0.03\n${d[1]}\t0.02\n${d[2]}\t0.01`);
    assert.equal(r.order, "reversed", d[0]); near(r.values, [0.01, 0.02, 0.03]);
  }
  // day-first dates crossing a month end read as out of order month-first; the consistent reading wins
  const dm = I.parseInput("Date,Return\n30/01/2024,0.01\n31/01/2024,0.02\n01/02/2024,0.03\n02/02/2024,0.04");
  assert.equal(dm.order, "asc"); assert.equal(dm.from, "2024-01-30"); assert.equal(dm.to, "2024-02-02");
  assert.equal(I.parseInput("Date,Return\n2024-01-04,0.03\n2024-01-02,0.02\n2024-01-03,0.01").order, "unsorted");
  assert.equal(I.parseInput("0.01\n0.02\n0.03").order, null);
});

test("order matters: the same record gives the same verdict whichever way the file is sorted", () => {
  let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const day = (i) => new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10);
  const rows = Array.from({ length: 800 }, (_, i) => `${day(i)},${((i < 520 ? 0.0015 : -0.0006) + 0.018 * (rnd() - 0.5)).toFixed(6)}`);
  const run = (r) => OverfitGuard.validate(I.parseReturns("Date,Return\n" + r.join("\n")), { nTrials: 1, periodsPerYear: 252 });
  const up = run(rows), down = run([...rows].reverse());
  assert.equal(down.verdict, up.verdict); assert.equal(down.outOfSampleSharpe, up.outOfSampleSharpe); assert.ok(up.outOfSampleSharpe < 0);
});

test("fund table: Year x Jan-Dec becomes a monthly series, yearly totals ignored", () => {
  const H = "Year,Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct,Nov,Dec,YTD";
  const y23 = "2023,,,,1.0%,2.0%,1.0%,0.5%,0.2%,(1.0%),0.4%,1.0%,0.8%,6.0%", y24 = "2024,1.1%,0.3%,-0.2%,,,,,,,,,,1.2%";
  const want = [0.01, 0.02, 0.01, 0.005, 0.002, -0.01, 0.004, 0.01, 0.008, 0.011, 0.003, -0.002];
  for (const t of [[H, y23, y24], ["My Fund LP", "Net performance", H, y24, y23], [H, y23, y24].map((l) => l.replace(/,/g, "\t"))]) {
    const r = I.parseInput(t.join("\n"));
    assert.equal(r.layout, "fund-table"); assert.equal(r.ppy, 12); near(r.values, want);
  }
  near(I.parseReturns([H, y23, y24].join("\n").replace(/,+/g, " ")), want);   // pasted with collapsed blanks
});

test("columns: the strategy's own net returns, never a benchmark, volume or trade count", () => {
  assert.deepEqual(col("Date,Gross Return,Net Return\n2024-01-31,0.03,0.02\n2024-02-29,0.02,0.01"), ["Net Return", [0.02, 0.01]]);
  assert.deepEqual(col("Date,Strategy,S&P 500\n2024-01-31,0.03,0.016\n2024-02-29,0.02,0.052"), ["Strategy", [0.03, 0.02]]);
  assert.deepEqual(col("Date,Benchmark Return,Fund Return\n2024-01-31,0.03,0.016\n2024-02-29,0.02,0.052"), ["Fund Return", [0.016, 0.052]]);
  assert.deepEqual(col("Date,Open,High,Low,Close,Adj Close,Volume\n2024-01-02,1,2,1,100,99,5000\n2024-01-03,1,2,1,101,100,4000"), ["Adj Close", [99, 100]]);
  assert.deepEqual(col("Date,Balance,Trades\n2024-01-02,10100,3\n2024-01-03,10302,1"), ["Balance", [10100, 10302]]);
  assert.deepEqual(col("Date,Daily Return,Cumulative Return\n2024-01-02,0.01,0.01\n2024-01-03,0.02,0.0302"), ["Daily Return", [0.01, 0.02]]);
  assert.deepEqual(col("date,pnl,return_pct\n2024-01-02,100,0.01\n2024-01-03,200,0.02"), ["return_pct", [0.01, 0.02]]);
  // title rows above the header, a total below the data
  assert.deepEqual(col("My Fund LP\nPerformance report\n\nDate,Return,Benchmark\n2024-01-31,0.03,0.016\n2024-02-29,0.02,0.052\nTotal,0.05,0.07"), ["Return", [0.03, 0.02]]);
});

test("frequency comes from the dates; a list of trades is called out", () => {
  const mk = (step, n = 12) => "Date,Return\n" + Array.from({ length: n }, (_, i) => new Date(Date.UTC(2023, step === "m" ? i : 0, step === "m" ? 28 : 2 + i * step)).toISOString().slice(0, 10) + ",0.01").join("\n");
  assert.equal(I.parseInput(mk(1)).ppy, 252); assert.equal(I.parseInput(mk(7)).ppy, 52); assert.equal(I.parseInput(mk("m")).ppy, 12);
  const trades = I.parseInput("Close Time,Profit\n2024.01.02 10:00,50\n2024.01.02 11:00,-20\n2024.01.03 09:00,30\n2024.01.03 12:00,30\n2024.01.04 12:00,10");
  assert.ok(trades.tradeLog); assert.deepEqual([trades.ppy, trades.values], [252, [30, 60, 10]]);          // added up by day
});

test("the page states what it read, in words", () => {
  const r = I.parseInput("Date,Net Return,S&P\nMar-24,0.03,0\nFeb-24,0.02,0\nJan-24,n/a,0\nDec-23,0.01,0");
  const s = I.describe(r, 252);
  for (const part of ["“Net Return”", "2023-12-01 to 2024-03-01", "newest first"]) assert.ok(s.includes(part), s);
  const html = readFileSync(join(repo, "web", "index.html"), "utf8");
  assert.ok(html.includes('id="readNote"') && html.includes("OGIngest.describe(read, ppy, false, info.scaled, known.said)") && html.includes('src="/web/ingest.js"'));
});

test("screener: dates and row numbers are not candidates; repeated names still count", () => {
  assert.deepEqual(Object.keys(I.parseCandidates(",date,a,a,b\n0,20240102,0.01,0.02,0.03\n1,20240103,0.02,0.01,0.01\n2,20240104,0.01,0.03,0.02")), ["a", "a (2)", "b"]);
});

test("the demo's trial count never carries over to the visitor's own data", () => {
  const html = readFileSync(join(repo, "web", "index.html"), "utf8");
  assert.equal(html.match(/sampleTrials=true;/g).length, 2, "both samples mark their trial count");
  assert.ok(html.includes("$('data').addEventListener('input', dropSampleTrials)"), "paste");
  assert.ok(html.includes("dropSampleTrials(); loadFileInto('data', f);"), "upload");
  assert.ok(html.includes("$('gridApply').addEventListener('click', function(){ sampleTrials=false;"), "an estimate is the visitor's own number");
});

test("a pass that depends on interest on cash is flagged; a clear pass is not", () => {
  const html = readFileSync(join(repo, "web", "index.html"), "utf8"), i = html.indexOf("function addCashNote(");
  const body = html.slice(i, html.indexOf("function showRead("));
  const addCashNote = new Function("OverfitGuard", "VERDICTS", body + "\nreturn addCashNote;")(OverfitGuard, { INCONCLUSIVE: { label: "INCONCLUSIVE" } });
  // 5% a year of interest and a skill-free, market-neutral book: steady noise, 84 months
  let s = 3; const u = () => (s = (s * 16807) % 2147483647) / 2147483647;
  const noise = Array.from({ length: 84 }, () => 0.012 * (u() + u() + u() + u() - 2)), m = noise.reduce((a, b) => a + b) / 84;
  const run = (mu) => { const r = noise.map((x) => x - m + mu), res = OverfitGuard.validate(r, { nTrials: 1, periodsPerYear: 12 }); addCashNote(res, r, 1, 12); return res; };
  const cash = run(0.05 / 12), skill = run(0.2 / 12);
  assert.equal(cash.verdict, "LIKELY_REAL"); assert.ok(cash.notes.some((n) => n.includes("interest on cash")), cash.notes.join("|"));
  assert.equal(skill.verdict, "LIKELY_REAL"); assert.ok(!skill.notes.some((n) => n.includes("interest on cash")));
});

test("screener: luck stays under its 5% line on 84 months; a real edge is still found", () => {
  let a = 9; const R = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const g = () => Math.sqrt(-2 * Math.log(R() || 1e-9)) * Math.cos(2 * Math.PI * R());
  const hits = (edge) => { let c = 0; for (let t = 0; t < 200; t++) { const o = {}; for (let j = 0; j < 10; j++) o["c" + j] = Array.from({ length: 84 }, () => 0.01 * (g() + (j ? 0 : edge)));
    const r = OverfitGuard.screen(o, { nBootstrap: 200, seed: t }); assert.equal(r.block, 4); if (r.verdict === "BEST_IS_SIGNIFICANT") c++; } return c / 200; };
  assert.ok(hits(0) <= 0.08); assert.ok(hits(0.5) >= 0.85);
});

// ---- holes in the record, and columns that are dates without looking like it ----
const eom = (i) => new Date(Date.UTC(2020, i + 1, 0)).toISOString().slice(0, 10);
const small = (i) => (Math.sin(i * 7.3) * 0.02).toFixed(4);
const table = (dates, head = "Date,Return") => head + "\n" + dates.map((d, i) => d + "," + small(i)).join("\n");
const five = [...Array(60)].map((_, i) => eom(i));

test("dates: a complete record is clean; missing, repeated and future periods are named", () => {
  assert.equal(I.dateProblem(I.parseInput(table(five))), "");
  const cut = I.parseInput(table(five.filter((_, i) => i < 20 || i > 25)));
  assert.equal(cut.missing, 6); assert.match(I.describe(cut, 12), /6 months are missing, starting after 2021-08-31/);
  assert.equal(I.parseInput(table(five.filter((_, i) => i < 20 || i > 25).reverse())).missing, 6);      // newest first
  assert.match(I.dateProblem(I.parseInput(table([...five.slice(0, 30), five[29], ...five.slice(30)]))), /1 month appears more than once/);
  const ahead = [...Array(12)].map((_, i) => new Date(Date.UTC(new Date().getUTCFullYear() + 1, i + 3, 0)).toISOString().slice(0, 10));
  assert.match(I.dateProblem(I.parseInput(table(ahead))), /in the future/);
});

test("dates: weekends and holidays are not gaps in daily data; a missing quarter is", () => {
  const days = []; for (let t = Date.UTC(2023, 0, 2); days.length < 300; t += 864e5) { const w = new Date(t).getUTCDay(); if (w && w < 6) days.push(new Date(t).toISOString().slice(0, 10)); }
  assert.equal(I.dateProblem(I.parseInput(table(days))), ""); assert.equal(I.dateProblem(I.parseInput(table(days.filter((d) => I.tradingDay(Date.parse(d)))))), "");
  assert.match(I.dateProblem(I.parseInput(table(days.filter((_, i) => i < 100 || i > 104)))), /^Your file has no row for 5 weekdays, the first after 2023-05-19\. Was your market closed on those days\? If not, add the missing returns/);
  assert.match(I.dateProblem(I.parseInput(table(days.filter((_, i) => i < 100 || i > 163)))), /no row for 6\d weekdays/);
});

// ---- days left out, and good days copied onto days when the market was closed ----
const DY = 864e5, span = (a, b, open) => { const o = []; for (let d = Date.parse(a); d <= Date.parse(b); d += DY) if (open(new Date(d), d)) o.push(d); return o; }, ymd = (d) => new Date(d).toISOString().slice(0, 10);
const LSE = "2021-01-01 2021-04-02 2021-04-05 2021-05-03 2021-05-31 2021-08-30 2021-12-27 2021-12-28 2022-01-03 2022-04-15 2022-04-18 2022-05-02 2022-06-02 2022-06-03 2022-08-29 2022-09-19 2022-12-26 2022-12-27 2023-01-02 2023-04-07 2023-04-10 2023-05-01 2023-05-08 2023-05-29 2023-08-28 2023-12-25 2023-12-26 2024-01-01 2024-03-29 2024-04-01 2024-05-06 2024-05-27 2024-08-26 2024-12-25 2024-12-26";
const TSE = "2021-01-01 2021-01-11 2021-02-11 2021-02-23 2021-04-29 2021-05-03 2021-05-04 2021-05-05 2021-07-22 2021-07-23 2021-08-09 2021-09-20 2021-09-23 2021-11-03 2021-11-23 2021-12-31 2022-01-03 2022-01-10 2022-02-11 2022-02-23 2022-03-21 2022-04-29 2022-05-03 2022-05-04 2022-05-05 2022-07-18 2022-08-11 2022-09-19 2022-09-23 2022-10-10 2022-11-03 2022-11-23 2023-01-02 2023-01-03 2023-01-09 2023-02-23 2023-03-21 2023-05-03 2023-05-04 2023-05-05 2023-07-17 2023-08-11 2023-09-18 2023-10-09 2023-11-03 2023-11-23 2024-01-01 2024-01-02 2024-01-03 2024-01-08 2024-02-12 2024-02-23 2024-03-20 2024-04-29 2024-05-03 2024-05-06 2024-07-15 2024-08-12 2024-09-16 2024-09-23 2024-10-14 2024-11-04 2024-12-31";
const wk = (x) => x.getUTCDay() % 6 > 0, nyOpen = (x, d) => I.tradingDay(d), four = (open) => span("2021-01-04", "2024-12-30", open), listed = (s) => (x, d) => wk(x) && !s.split(" ").includes(ymd(d));
const bondOff = (x) => x.getUTCMonth() === 9 && x.getUTCDay() === 1 && x.getUTCDate() > 7 && x.getUTCDate() < 15 || [/-11-11$/, /^2023-11-10$/].some((r) => r.test(ymd(+x)));
const SHAPES = { "New York": four(nyOpen), "US bonds": four((x, d) => nyOpen(x, d) && !bondOff(x)), London: four(listed(LSE)), Tokyo: four(listed(TSE)), "every weekday": four(wk), "every day": four(() => true),
  futures: four((x) => x.getUTCDay() < 6 && !/-(12-25|01-01)$/.test(ymd(+x))), "futures with New York's holidays": four((x, d) => x.getUTCDay() === 0 || nyOpen(x, d)), "Sunday to Thursday": four((x) => x.getUTCDay() < 5), "New York and month ends": four((x, d) => nyOpen(x, d) || new Date(d + DY).getUTCDate() === 1) };
const wave = (i) => +(0.0004 + 0.012 * Math.sin(i * 12.9898) * Math.cos(i * 4.137)).toFixed(6), text = (D, R) => "Date,Return\n" + D.map((d, i) => ymd(d) + "," + (R ? R[i] : wave(i))).join("\n");

test("a complete daily record raises no question, whatever its market; a day left out is counted", () => {
  for (const [name, D] of Object.entries(SHAPES)) {
    const r = I.parseInput(text(D)); assert.deepEqual([r.missing, r.extra, I.dateProblem(r)], [0, 0, ""], name);
    const cut = D.filter((_, i) => i % 200 !== 90), x = I.parseInput(text(cut, cut.map((_, i) => wave(i + 7)))); assert.equal(x.missing, D.length - cut.length, name);
  }
  const zeros = SHAPES["every weekday"], ny = new Map(SHAPES["New York"].map((d, i) => [d, wave(i)]));
  assert.equal(I.dateProblem(I.parseInput(text(zeros, zeros.map((d) => ny.get(d) || 0)))), "", "holidays shown as 0");
});

test("good days copied onto days when the market was closed are counted and named", () => {
  const D = SHAPES["New York"], best = D.map((_, i) => wave(i)).sort((a, b) => b - a), all = SHAPES["every day"].filter((d) => !D.includes(d)), at = (f) => all.filter((d, i) => f(new Date(d), i));
  const add = (l) => { const m = D.map((d, i) => [d, wave(i)]).concat(l.map((d, i) => [d, best[i]])).sort((a, b) => a[0] - b[0]); return I.parseInput(text(m.map((x) => x[0]), m.map((x) => x[1]))); };
  const sat = at((x, i) => x.getUTCDay() === 6 && i % 9 === 0), r = add(sat); assert.deepEqual([r.missing, r.extra], [0, sat.length]);
  assert.match(I.dateProblem(r), new RegExp(`^Your file has a return on ${sat.length} days when its market looks closed, such as Saturday, `));
  const one = add([Date.UTC(2023, 6, 8)]); assert.match(I.dateProblem(one), /a return on a day when its market looks closed: Saturday, July 8, 2023\. Was your account open that day\? If not, correct the date/); assert.deepEqual(I.dayQuestions(one), { closed: null, open: { n: 1, first: "2023-07-08" } }); assert.equal(I.dateProblem(one, I.dayQuestions(one)), ""); assert.deepEqual(I.dayStatements(one, I.dayQuestions(one)), ["The file has a return on 1 day when its market looks closed: Sat, Jul 8, 2023. The issuer says the account was open then."]);
  for (const other of [{ open: true }, { open: { n: 2, first: "2023-07-08" } }, { open: { n: 1, first: "2023-07-15" } }, { closed: { n: 1, first: "2023-07-08" } }]) { assert.notEqual(I.dateProblem(one, other), "", "an answer counts only for exactly what was asked"); assert.deepEqual(I.dayStatements(one, other), []); }
  assert.equal(add(at(wk)).extra, at(wk).length, "every holiday"); const ends = at((x) => new Date(+x + DY).getUTCDate() === 1); assert.equal(add(ends).extra, ends.filter((d) => !wk(new Date(d))).length, "every month end at a weekend");
  const c = I.dayCheck(D, D.map((_, i) => wave(i))); assert.deepEqual(c, { missing: [], extra: [], sure: true });
});

test("dates: quarterly returns are never called monthly", () => {
  const q = I.parseInput(table([...Array(24)].map((_, i) => `Q${(i % 4) + 1} ${2018 + (i >> 2)}`)));
  assert.match(I.describe(q, 12), /^We read 24 returns from/); assert.match(I.describe(q, 12), /Your dates are quarterly/);
});

test("fund table: blank months count as missing only inside the record", () => {
  const head = "Year,Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct,Nov,Dec,YTD", full = Array(12).fill("0.5%").join(",");
  const of = (mid) => I.parseInput([head, "2020,,,,0.1%,0.2%,0.3%,0.1%,0.2%,0.3%,0.1%,0.2%,0.3%,2%", ...mid, "2023,0.4%,0.1%,,,,,,,,,,,0.5%"].join("\n")).missing;
  assert.equal(of([`2021,${full},6%`, `2022,${full},6%`]), 0);
  assert.equal(of([`2021,${full},6%`]), 12);
  assert.equal(of([`2021,${full},6%`, "2022,0.5%,,,0.5%,0.5%,0.5%,0.5%,0.5%,0.5%,0.5%,0.5%,0.5%,5%"]), 2);
});

test("Excel day numbers, Unix timestamps, weekday names and year/month columns are read as dates", () => {
  for (const [head, f] of [["Date,Return", (i) => 45292 + i], ["Timestamp,Return", (i) => 1704067200 + i * 86400], ["time,Return", (i) => 1704067200000 + i * 864e5], ["Date,Return", (i) => `"${new Date(Date.UTC(2024, 0, 1 + i)).toUTCString().slice(0, 16)}"`]]) {
    const r = I.parseInput(table([...Array(40)].map((_, i) => f(39 - i)), head));
    assert.deepEqual([r.order, r.from, r.ppy, r.values[0]], ["reversed", "2024-01-01", 252, Number(small(39))], head + f(0));
  }
  assert.equal(I.parseInput(table([...Array(40)].map((_, i) => `${2020 + ((i / 12) | 0)},${(i % 12) + 1}`), "Year,Month,Return")).ppy, 12);
});

test("screener: a date column in any form is never a candidate", () => {
  for (const [head, f] of [["ts", (i) => 1704067200 + i * 86400], ["Date", (i) => 45292 + Math.floor(i * 1.4)], ["Year", (i) => 2000 + ((i / 12) | 0)], ["Year,Month", (i) => `${2000 + ((i / 12) | 0)},${(i % 12) + 1}`], ["id", (i) => 500 - 2 * i]])
    assert.deepEqual(Object.keys(I.parseCandidates(head + ",A,B\n" + [...Array(60)].map((_, i) => `${f(i)},${small(i)},${small(i + 9)}`).join("\n"))), ["A", "B"], head);
});

test("two columns are never read as one number", () => {
  for (const v of [["-0.00398", "20160131"], ["0.012", "3"], ["1.5", "250"]]) assert.ok(Number.isNaN(I.cleanNum(v.join(","))), v.join(","));
  const r = I.parseInput("Return,Date\n" + [...Array(20)].map((_, i) => `${small(i)},201601${String(i + 1).padStart(2, "0")}`).join("\n"));
  assert.deepEqual([r.column, r.values[3], r.from], ["Return", Number(small(3)), "2016-01-01"]);
  near([I.cleanNum("12,34,567.50"), I.cleanNum("-1,234.5"), I.cleanNum("1.234.567,8")], [1234567.5, -1234.5, 1234567.8]);
});

test("screener: equity curves are converted before they are judged; money is refused", () => {
  let a = 9; const R = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const ret = {}, eq = {}; for (let j = 0; j < 10; j++) { let e = 1e5; ret["c" + j] = Array.from({ length: 300 }, () => (R() + R() + R() - 1.5) * 0.02); eq["c" + j] = ret["c" + j].map((x) => (e *= 1 + x)); }
  const run = (c) => OverfitGuard.screen(c, { nBootstrap: 200 });
  assert.equal(run(eq).verdict, "BEST_IS_SIGNIFICANT");                       // the trap: balances taken as returns
  const got = I.candidatesAsReturns(eq); assert.match(got.note, /Your columns hold balances or prices, so we converted them/);
  const r = run(got.cols); assert.deepEqual([r.verdict, r.nPeriods], ["NO_STRATEGY_BEATS_LUCK", 299]); near(got.cols.c3.slice(0, 50), ret.c3.slice(1, 51));
  const mixed = I.candidatesAsReturns({ ...ret, Close: eq.c0 }); assert.match(mixed.note, /^1 of your columns/); assert.equal(mixed.cols.c1.length, 299); near(mixed.cols.c1.slice(0, 5), ret.c1.slice(1, 6));
  assert.equal(I.candidatesAsReturns(ret).cols.c0, ret.c0); assert.equal(I.candidatesAsReturns(ret).note, "");
  assert.match(I.candidatesAsReturns({ a: ret.c0.map((x) => x * 1e5) }).error, /profit and loss in money/);
  assert.match(I.candidatesAsReturns({ a: ret.c0.map((x) => x * 100) }).note, /percents/);
  assert.deepEqual(Object.keys(I.parseCandidates("Date,Volume,A\n2024-01-02,500,0.01\n2024-01-03,800,0.02")), ["A"]);
});

// Header and row layout as in real TradingView exports (two rows per trade, profit repeated on both).
const tvHead = "Trade number,Type,Date and time,Signal,Price USDT,Size (qty),Size (value),Net PnL USDT,Return %,Commission USDT,Cumulative PnL USDT,Cumulative PnL %";
const tv = (pct, gap = 4) => tvHead + "\n" + pct.flatMap((p, i) => { const d = (h) => new Date(Date.UTC(2023, 0, 2 + i * gap, h)).toISOString().slice(0, 16).replace("T", " "), end = `100,1,1000,${p * 10},${p},1,5,0.5`;
  return [`${i + 1},Exit long,${d(15)},Close,${end}`, `${i + 1},Entry long,${d(10)},Buy,${end}`]; }).join("\n");

test("trade lists: each trade counts once, on the day it closed, and quiet days count as 0", () => {
  const pct = Array.from({ length: 40 }, (_, i) => Math.round(Math.sin(i * 7.3) * 200) / 100), r = I.parseInput(tv(pct));
  assert.equal(r.trades, 40); assert.equal(r.column, "Return %"); assert.equal(r.ppy, 252);
  assert.ok(Math.abs(r.values.reduce((a, b) => a + b, 0) - pct.reduce((a, b) => a + b, 0)) < 1e-9);
  assert.ok(r.values.length > 105 && r.values.length < 115, String(r.values.length)); assert.equal(I.analyzeInput(r.values).kind, "bigpct");
  assert.match(I.describe(r, 252), /^We read 40 trades from the column “Return %”.*hides losses on trades still open/);
  const back = I.parseInput(tvHead + "\n" + tv(pct).split("\n").slice(1).reverse().join("\n")); near(back.values, r.values);
});

test("trade lists: deposits are not profit; NinjaTrader results belong to the exit day", () => {
  const mt = I.parseInput("Time,Deal,Symbol,Type,Direction,Volume,Price,Order,Commission,Swap,Profit\n2024.03.01 09:00:00,1,,balance,,,,,,,10000.00\n" + [22.8, -10, 15].map((p, i) => `2024.03.0${4 + i} 11:00:00,${2 * i + 2},X,sell,in,0.1,1,1,-0.2,0,\n2024.03.0${4 + i} 16:33:00,${2 * i + 3},X,buy,out,0.1,1,1,-0.2,0,${p}`).join("\n"));
  near(mt.values, [22.8, -10, 15]); assert.equal(mt.trades, 3);
  const nt = I.parseInput("Trade number,Instrument,Market pos.,Entry time,Exit time,Profit\n1,ES,Long,1/2/2024 10:00,1/3/2024 11:00,$50.00\n2,ES,Short,1/3/2024 12:00,1/5/2024 9:00,($20.00)");
  near(nt.values, [50, 0, -20]); assert.equal(nt.from, "2024-01-03");
});

// ---- running totals, date order and units (each of these once gave a confident verdict about the wrong numbers) ----
const file = (n) => readFileSync(join(repo, "web", "_parity", "fixtures", "returns", n + ".csv"), "utf8");
const steps = Array.from({ length: 300 }, (_, i) => Number((Math.sin(i * 7.3) * 0.01 + 0.0006).toFixed(6)));
const bday = (i) => new Date(Date.UTC(2023, 0, 2 + Math.floor(i / 5) * 7 + (i % 5))).toISOString().slice(0, 10);
const sums = steps.reduce((a, x) => a.concat((1 + (a.length ? a[a.length - 1] : 0)) * (1 + x) - 1), []);
const grid = (head, ...cols) => head + "\n" + steps.map((_, i) => [bday(i), ...cols.map((c) => c[i])].join(",")).join("\n");
const pc = (a) => a.map((x) => (x * 100).toFixed(4) + "%");
const sharpe = (v, ppy) => Number(OverfitGuard.annualizedSharpe(v, ppy).toFixed(2));

test("a return since the start is converted with 1 added first, never audited as each period's return", () => {
  for (const [head, col, unit] of [["Cumulative return", pc(sums), "decimal"], ["Return since inception", sums, "decimal"], ["Cumulative return %", sums.map((x) => x * 100), "decimal"],
    ["Return", pc(sums), "decimal"], ["Total Return", sums, "decimal"]]) {
    const r = I.parseInput(grid("Date," + head, col)), q = I.prepare(r, r.ppy);
    assert.deepEqual([q.kind, q.units], ["total", [unit]], head);
    near(I.totalToReturns(q.values, unit), steps.slice(1), 1e-5);
  }
  // 1.05 can be growth of $1, up 105% or up 1.05%: ask
  const q = I.prepare(I.parseInput(grid("Date,Cumulative return", sums.map((x) => 1.004 + x))), 252); assert.ok(q.units.length > 1);
  assert.deepEqual(I.totalUnits([1, 1.02, 1.05], false), ["level"]); assert.deepEqual(I.totalUnits([0.4, -2.5, 60], false), ["percent"]);
  const html = readFileSync(join(repo, "web", "index.html"), "utf8");
  assert.match(html, /lastRead\.basis \? '' : '<button[^>]*id="noticeAsis"/);                      // a heading that says "cumulative" can't be waved through
});

test("a periodic column always wins over a total, and totals to date are refused", () => {
  for (const head of ["Date,Total Return,Daily Change %", "Date,Return since inception,Daily return", "Date,MTD return,Daily return", "Date,YTD,Return", "Date,ITD,Return", "Date,QTD Return,Return"]) near(I.parseInput(grid(head, pc(sums), pc(steps))).values, steps, 1e-6);
  for (const [head, kind] of [["YTD", "ytd"], ["Year to date return", "ytd"], ["QTD %", "qtd"], ["MTD return", "mtd"], ["Cumulative P&L", "cumpnl"]]) assert.equal(I.prepare(I.parseInput(grid("Date," + head, sums)), 252).kind, kind, head);
  const months = I.parseInput(table(Array.from({ length: 72 }, (_, i) => eom(i - 12)), "Date,MTD")); assert.equal(I.prepare(months, 12).kind, "ok");      // month to date at month end is the month's return
});

test("curves are recognised by how they move; smoothed monthly returns are not mistaken for them", () => {
  let a = 5; const R = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const g = () => Math.sqrt(-2 * Math.log(R() || 1e-9)) * Math.cos(2 * Math.PI * R());
  const smooth = (n, mu, sd, rho) => { let x = g() * sd; return Array.from({ length: n }, () => mu + (x = rho * x + Math.sqrt(1 - rho * rho) * sd * g())); };
  let missed = 0, alarms = 0;
  for (let t = 0; t < 300; t++) {
    let e = 1; if (I.analyzeInput(Array.from({ length: 84 }, () => (e *= 1.009 + 0.03 * g()) - 1)).kind === "ok") missed++;
    for (const rho of [0, 0.4, 0.8]) if (I.analyzeInput(smooth(84, 0.0085, 0.002, rho)).kind !== "ok") alarms++;               // private credit, decimals
    if (I.analyzeInput(smooth(84, 0.85, 0.2, 0.4)).kind !== "bigpct") alarms++;                                                    // the same as 0.85 for 0.85%
  }
  assert.ok(missed <= 9, "missed " + missed); assert.ok(alarms <= 1, "alarms " + alarms);        // 1.00 for 1.00% every month can also be a growth factor, so the page may ask
  const credit = I.parseInput(file("credit")); assert.deepEqual([I.prepare(credit, 12).kind, I.prepare(credit, 12).scaled], ["ok", true]);
});

test("screener: balances listed newest first name the same winner as oldest first", () => {
  const cols = [0, 1, 2].map((j) => { let b = 1000; return steps.map((x, i) => (b *= 1 + (j === 2 ? -Math.abs(x) : j ? x : steps[(i * 7) % 300] - 0.0006))); });
  const lines = grid("Date,A,B,Loser", ...cols).split("\n"), run = (rows) => { const s = {}, c = I.parseCandidates([lines[0], ...rows].join("\n"), s); return [I.candidatesAsReturns(c, s), s.order]; };
  const [up, o1] = run(lines.slice(1)), [down, o2] = run(lines.slice(1).reverse()); assert.deepEqual([o1, o2], ["asc", "reversed"]);
  for (const k of ["A", "B", "Loser"]) near(down.cols[k], up.cols[k], 1e-12);
  assert.equal(OverfitGuard.screen(down.cols).bestName, "B"); assert.match(down.note, /newest first/);
  assert.match(run([...lines.slice(100), ...lines.slice(1, 100)])[0].error, /not in order/);
  const s = {}, c = I.parseCandidates(grid("Date,A,B", pc(sums), pc(sums.map((x) => -x / 3))) + "\nTotal,5%,6%", s); assert.equal(c.A.length, 300); near(I.candidatesAsReturns(c, s).cols.A, steps.slice(1), 1e-5);
});

test("files from the statistics review read as written: order, frequency, units", () => {
  for (const [f, n, sr] of [["paren", 84, 0.94], ["total", 84, 0.94], ["pre", 84, 0.94], ["pre2", 84, 0.94], ["monyy", 84, 0.94], ["monyy_rev", 84, 0.94], ["uk_first", 72, 1.21], ["uk_first_dot", 72, 1.21], ["uk_first_rev", 72, 1.21], ["fund_trans", 72, 0.45], ["fund_num", 72, 0.45], ["ymname_cols_rev", 72, 0.45]]) {
    const r = I.parseInput(file(f)); assert.deepEqual([r.values.length, r.ppy, I.dateProblem(r)], [n, 12, ""], f); assert.equal(sharpe(r.values, 12), sr, f);
  }
  assert.equal(I.parseInput(file("monyy_rev")).values[0], I.parseInput(file("monyy")).values[0]);
  const pctnum = I.prepare(I.parseInput(file("cash_pctnum")), 12), dec = I.prepare(I.parseInput(file("cash_dec")), 12); near(pctnum.values, dec.values, 1e-6);
  // US dates whose days never pass 12 stay month-first
  assert.equal(I.parseInput(table(["01/02/2024", "01/03/2024", "01/04/2024", "01/05/2024", "01/08/2024", "01/09/2024", "01/10/2024"])).ppy, 252);
});

test("dates that can't be read, and markets that never close, are said out loud", () => {
  const bad = I.parseInput(table([...Array(40)].map((_, i) => (i === 7 ? "31.31.2020" : eom(i))))); assert.match(I.dateProblem(bad), /could not read one of your dates \(\u201c31\.31\.2020\u201d\)/);
  assert.match(I.dateProblem(I.parseInput(table([...Array(40)].map((_, i) => "wk" + i + " of year"), "Date,Return"))), /could not read 40 of your dates/);
  const all = I.parseInput(table([...Array(70)].map((_, i) => new Date(Date.UTC(2023, 0, 1 + i)).toISOString().slice(0, 10)))); assert.match(I.describe(all, 252), /weekends too.*about 17% too low\. The verdict is the same\./);
});

test("growth factors (1.004, 100.4) are asked about, converted right, and not confused with returns", () => {
  const x = steps.slice(0, 300), near1 = x.map((v) => 1 + v), near100 = x.map((v) => 100 + 100 * v), close = (a, b) => a.every((v, i) => Math.abs(v - b[i]) < 1e-9);
  for (const v of [near1, near100]) { assert.equal(I.analyzeInput(v).kind, "factor"); assert.ok(close(I.factorToReturns(v), x)); assert.match(I.candidatesAsReturns({ A: x, B: v }).error, /growth factors/); }
  assert.equal(I.analyzeInput(x).kind, "ok"); let e = 100; assert.notEqual(I.analyzeInput(x.map((v) => (e *= 1 + v))).kind, "factor");
});

// ---- third audit: days left out, date styles, dates in parts, and a frequency nobody stated ----
const nyDays = (() => { const o = []; for (let t = Date.UTC(2020, 0, 2); t <= Date.UTC(2023, 5, 30); t += 864e5) if (I.tradingDay(t)) o.push(new Date(t).toISOString().slice(0, 10)); return o; })();
const M3 = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" "), yr = (d) => d.slice(0, 4), mo = (d) => +d.slice(5, 7), dy = (d) => +d.slice(8), qn = (d) => Math.ceil(mo(d) / 3);

test("daily: leaving out the worst days is named, newest first too; complete records of any market are not questioned", () => {
  const drop = (l, n) => { const worst = l.map((_, i) => i).filter((i) => i && i < l.length - 1).sort((a, b) => small(a) - small(b)).slice(0, n); return l.map((d, i) => [d, small(i)]).filter((_, i) => !worst.includes(i)); };
  const csv = (r) => "Date,Return\n" + r.map((x) => x.join(",")).join("\n");
  for (const n of [1, 40]) for (const r of [drop(nyDays, n), drop(nyDays, n).reverse()]) { const got = I.parseInput(csv(r)); assert.equal(got.missing, n); assert.match(I.dateProblem(got), n === 1 ? /^1 trading day is missing after / : /^40 trading days are missing, starting after /); }
  const every = (f) => { const o = []; for (let t = Date.UTC(2019, 0, 2); t <= Date.UTC(2022, 11, 30); t += 864e5) { const d = new Date(t).toISOString().slice(0, 10); if (f(new Date(t).getUTCDay(), d)) o.push(d); } return o; };
  const london = "2019-01-01 2019-04-19 2019-04-22 2019-05-06 2019-05-27 2019-08-26 2019-12-25 2019-12-26 2020-01-01 2020-04-10 2020-04-13 2020-05-08 2020-05-25 2020-08-31 2020-12-25 2020-12-28 2021-01-01 2021-04-02 2021-04-05 2021-05-03 2021-05-31 2021-08-30 2021-12-27 2021-12-28 2022-01-03 2022-04-15 2022-04-18 2022-05-02 2022-06-02 2022-06-03 2022-08-29 2022-09-19 2022-12-26 2022-12-27";
  for (const [name, f] of Object.entries({ weekdays: (w) => w % 6 > 0, all: () => true, futures: (w) => w !== 6, gulf: (w) => w < 5, london: (w, d) => w % 6 > 0 && !london.includes(d) })) assert.equal(I.dateProblem(I.parseInput(table(every(f)))), "", name);
  assert.equal(I.parseInput(csv(drop(every((w) => w !== 6), 40))).missing, 40); assert.ok(I.parseInput(csv(drop(every((w, d) => w % 6 > 0 && !london.includes(d)), 60))).missing >= 60);
  const old = []; for (let t = Date.UTC(1960, 0, 4); t < Date.UTC(1965, 0, 1); t += 864e5) if (new Date(t).getUTCDay() % 6 && !/-02-22|-11-0[2-8]|-12-25|-01-01|-05-30|-07-04/.test(new Date(t).toISOString())) old.push(new Date(t).toISOString().slice(0, 10));
  assert.equal(I.dateProblem(I.parseInput(table(old))), "");                       // New York's older holidays aren't in our calendar
});

test("dates in every style are read whole, both ways round, by the audit and the screener", () => {
  const months = [...Array(90)].map((_, i) => eom(i - 36)), full = { "31JAN2018": (d) => d.slice(8) + M3[mo(d) - 1].toUpperCase() + yr(d), "31st January 2018": (d) => dy(d) + ({ 1: "st", 21: "st", 31: "st", 2: "nd", 22: "nd", 3: "rd", 23: "rd" }[dy(d)] || "th") + " " + M3[mo(d) - 1] + " " + yr(d), "2018-Jan-31": (d) => yr(d) + "-" + M3[mo(d) - 1] + "-" + dy(d), "180131": (d) => d.replace(/-/g, "").slice(2), "01312018": (d) => d.slice(5, 7) + d.slice(8) + yr(d), "31012018": (d) => d.slice(8) + d.slice(5, 7) + yr(d) };
  const monthly = { 201801: (d) => yr(d) + d.slice(5, 7), "2018 Jan": (d) => yr(d) + " " + M3[mo(d) - 1], "2018M01": (d) => yr(d) + "M" + d.slice(5, 7), "18-Jan": (d) => d.slice(2, 4) + "-" + M3[mo(d) - 1], "01/18": (d) => d.slice(5, 7) + "/" + d.slice(2, 4), "18/01": (d) => d.slice(2, 4) + "/" + d.slice(5, 7), "2018.1 for October": (d) => String(Number(yr(d) + "." + d.slice(5, 7))) };
  const run = (name, days, f, ppy, head = "Date,Return") => { for (const rev of [0, 1]) { const lines = days.map((d, i) => f(d) + "," + small(i)); if (rev) lines.reverse(); const t = head + "\n" + lines.join("\n"), r = I.parseInput(t), s = {}, c = I.parseCandidates(t, s);
    assert.deepEqual([r.ppy, r.tradeLog, r.missing, r.unread], [ppy, false, 0, null], name); near(r.values, days.map((_, i) => +small(i))); assert.deepEqual([Object.keys(c), s.order], [["Return"], rev ? "reversed" : "asc"], name); near(c.Return, r.values); } };
  for (const [n, f] of Object.entries(full)) { run(n, months, f, 12); run(n, nyDays, f, 252); }
  for (const [n, f] of Object.entries(monthly)) for (const h of ["Date", "Month"]) run(n, months, f, 12, h + ",Return");
  // a year, month and day in columns of their own; quarters and weeks beside a year
  run("Y,M,D", nyDays, (d) => [yr(d), mo(d), dy(d)], 252, "Year,Month,Day,Return"); run("D,M,Y", nyDays, (d) => [dy(d), M3[mo(d) - 1], yr(d)], 252, "Day,Month,Year,Return");
  const q = [...Array(70)].map((_, i) => eom(i * 3 - 178)); run("Y,Q", q, (d) => [yr(d), qn(d)], 4, "Year,Quarter,Return"); run("Y,Period", q, (d) => [yr(d), qn(d)], 4, "Year,Period,Return"); run("1Q18", q, (d) => qn(d) + "Q" + d.slice(2, 4), 4, "Quarter,Return");
  const w = [...Array(200)].map((_, i) => [2019 + (i / 52 | 0), i % 52 + 1]).filter(([y]) => y < 2021); run("Y,W", w, (x) => x, 52, "Year,Week,Return");
});

test("dates that say too little are reported, never added up as trades or taken for daily", () => {
  const months = [...Array(90)].map((_, i) => eom(i));
  for (const [head, days, f] of [["Year", nyDays, yr], ["Year,Month", nyDays, (d) => [yr(d), mo(d)]], ["Date", nyDays, (d) => d.slice(0, 7)], ["Month", nyDays, (d) => M3[mo(d) - 1] + "-" + d.slice(2, 4)], ["Month", months, (d, i) => i + 1], ["Date", months, (d, i) => "session " + i], ["Month", months, (d) => M3[mo(d) - 1]], ["Date", nyDays, (d) => dy(d) + "-" + M3[mo(d) - 1]], ["Date", nyDays, (d) => d.slice(5, 7) + "/" + d.slice(8)]]) {
    const r = I.parseInput(head + ",Return\n" + days.map((d, i) => f(d, i) + "," + small(i)).join("\n")), at = head + " " + f(days[0], 0);
    assert.deepEqual([r.values.length, r.tradeLog, r.ppy, r.dated], [days.length, false, null, true], at); assert.match(I.dateProblem(r), /could not read \d+ of your dates|Several rows have the same date/, at);
  }
  // headings that only sound like dates, and numbers that only look like them, raise nothing
  for (const t of ["Return\n", "ID,Return\n", "Holding period,Return\n", "Fund,Monthly return\n"]) { const r = I.parseInput(t + months.map((_, i) => (t.includes(",") ? (t[0] === "F" ? "A," : i % 9 + 1 + ",") : "") + small(i)).join("\n")); assert.deepEqual([r.dated, I.dateProblem(r)], [false, ""], t); }
  const bal = I.parseInput(table(months, "Date,Balance").replace(/,(-?[\d.]+)$/gm, (_, x) => "," + (200101 + Math.round(x * 100) % 12))); assert.equal(bal.column, "Balance"); assert.equal(bal.values.length, 90);
  const h = readFileSync(join(repo, "web", "index.html"), "utf8");
  for (const id of ["freq", "sfreq"]) assert.match(h, new RegExp("if\\(!ppy\\)\\{[^}]*askFrequency\\('" + id + "', ")); assert.match(h, /if\(wrong\) showScreenErr\(wrong\)/);
});

test("a cumulative return keeps its first period, unless the record began earlier; basis points are not money", () => {
  near(I.totalToReturns(sums, "decimal", true), steps, 1e-9); near(I.totalToReturns(sums.map((x) => x * 100), "percent", true), steps, 1e-9);
  assert.equal(I.totalToReturns([0].concat(sums), "decimal", true).length, 300); assert.equal(I.totalToReturns(sums.slice(1).map((x) => x + 0.4), "decimal", true).length, 298); assert.equal(I.totalToReturns(sums.map((x) => 1 + x), "level", true).length, 299);
  assert.equal(I.parseInput(grid("Date,Equity", sums.map((x) => 1000 * (1 + x)))).next, bday(1));
  for (const h of ["Return (bps)", "Net return bp", "Return in basis points"]) { const r = I.parseInput(grid("Date," + h, steps.map((x) => x * 1e4))), q = I.prepare(r, 252); assert.equal(q.kind, "ok", h); near(q.values, steps, 1e-9); assert.match(I.describe(r, 252, false, q.scaled), /basis points \(40 means 0\.4%\)/); }
  const c = I.candidatesAsReturns({ "A (bps)": steps.map((x) => x * 1e4), B: steps }); assert.equal(c.error, ""); near(c.cols["A (bps)"], steps, 1e-9);
});

// ---- fourth audit ----
test("what was read from a file stays with its numbers until the person changes them", () => {
  const bal = "Month,Account Value\n" + [...Array(120)].map((_, i) => eom(i - 60) + "," + (1000 * 1.01 ** i * (1 + Math.sin(i * 7.3) / 50)).toFixed(2)).join("\n"), m = I.memory();
  m.loaded(bal, { name: "a.csv" }); const read = m.read(bal), v = I.totalToReturns(read.values, "level"), bare = v.join("\n"); m.replace(bal, bare, read, true);
  for (let again = 0; again < 3; again++) { const r = m.read(bare); assert.deepEqual([m.frequency(bare, r), r.from, r.to, r.column, r.converted, m.at(bare).file.name, r.values.length], [12, eom(-59), eom(59), "Account Value", true, "a.csv", 119]); }
  // a second conversion of the same record keeps it too; a change by hand drops everything, and bare numbers after a monthly file are asked about
  const hundredth = v.map((x) => x / 100).join("\n"); m.replace(bare, hundredth, m.read(bare)); assert.equal(m.read(hundredth).to, eom(59));
  const edited = hundredth + "\n0.01"; const e = m.read(edited); assert.deepEqual([e.from, e.column, m.at(edited).file, m.frequency(edited, e), m.frequency(edited, e)], [null, null, null, null, null]);
  // a warning about the dates survives "Divide by 100"
  const cut = nyDays.filter((_, i) => ![200, 300, 301].includes(i)).map((d, i) => d + "," + (small(i) * 100).toFixed(2)).join("\n"); const c = m.read("Date,Return\n" + cut); m.replace("Date,Return\n" + cut, "x", c); assert.match(I.dateProblem(m.read("x")), /^3 trading days are missing/);
  // a frequency the person chose holds for these numbers only; chosen before there were any, it waits for them
  m.choose(bare, 52); assert.equal(m.frequency(bare, m.read(bare), "52"), 52); assert.equal(m.frequency(bal, m.read(bal), "52"), 12); assert.equal(m.at(bal).instead, 52, "the dates overrule an earlier choice, and it is said"); assert.equal(m.mine(), false);
  // without dates, what the list shows decides; "" is Choose
  const f = (n, t, shown) => n.frequency(t, n.read(t), shown), n = I.memory(); assert.equal(f(n, "0.01\n0.02", ""), null, "never a silent daily"); assert.equal(f(n, "0.01\n0.02", "12"), 12); n.choose("0.05\n0.02", 52); assert.equal(n.mine(), true); assert.equal(f(n, "0.07\n0.02", "52"), 52);
  n.sample("0.09\n0.02"); assert.equal(f(n, "0.09\n0.02", "252"), 252); assert.equal(n.mine(), false, "the page empties the list when other numbers come");
});

test("columns: with more than one column of numbers the person always chooses, every column is listed, and a benchmark is never suggested", () => {
  const at = (h) => { const n = h.split("|").length - 1, r = I.parseInput(h.replace(/\|/g, ",") + "\n" + months4.map((d, i) => [d, ...Array.from({ length: n }, (_, k) => small(i + 11 * k))].join(",")).join("\n")); return { r, col: r.clear ? r.column : null, all: r.choices.map((c) => c.name) }; }, months4 = [...Array(70)].map((_, i) => eom(i - 40));
  for (const [h, col] of [["Gross|Net|60/40 Blend", null], ["Composite Gross|Composite Net|Bloomberg US Agg", "Composite Net"], ["Gross|Net|Accounts|Assets", "Net"], ["Net of fees|Gross of fees|Russell 2000", "Net of fees"], ["Before fees|After fees", "After fees"], ["Equity|Return", "Return"], ["Return|Excess return", "Return"], ["Return|S&P 500", "Return"], ["Cumulative return|Daily return", "Daily return"], ["Core Equity Gross|Core Equity Net|S&P 500", "Core Equity Net"],
    ["Time Weighted Return|Portfolio Value", "Time Weighted Return"], ["Time-Weighted Return|MSCI ACWI", "Time-Weighted Return"], ["TWR|P&L", "TWR"], ["Dividend Growth Net|S&P 500", "Dividend Growth Net"], ["NAV per Share|Benchmark", "NAV per Share"], ["Net Return|Net Exposure", "Net Return"],
    // another heading may be the strategy's name, or all the file has of it: nothing is suggested
    ...["Lakeside Core Equity|Policy Portfolio Return", "Fund|Category Return", "Fund|CPI + 3% Return", "Composite|Peer Group Return", "Strategy|Cash Return", "Core Equity|Global Equities Net", "Core Equity|SP500TR Return", "NAV|Hurdle Return", "Portfolio|Target Return", "Value Equity|Reference Return", "Low Volatility Return|Balance", "Treasury Ladder Net|Account Value", "Momentum|Return", "Net|Net vs Benchmark"].map((x) => [x, null]),
    ["Momentum v3|SPX", null], ["A|B", null], ["Dividend Growth|S&P 500 TR", null], ["Low Volatility|Market Return", null], ["Fund|Benchmark return", null], ["Class A Net|Class I Net", null], ["Real Return|Nominal Return", null], ["Open|High|Low|Close|Adj Close|Volume", null], ["Balance|Deposits", null], ["Weight|Balance", null], ["Something nobody thought of|Balance", null]]) {
    const g = at("Date|" + h); assert.equal(g.r.ask, true, h); assert.equal(g.col, col, h); assert.deepEqual(g.all.slice().sort(), h.split("|").sort(), h); if (col) assert.equal(g.all[0], col, h); }
  for (const h of ["Return", "Momentum v3", "Total Assets", "High Yield Fund", "Time Weighted Return"]) assert.deepEqual([at("Date|" + h).r.column, at("Date|" + h).r.ask], [h, false], h);
  const t = "Date,Gross,Net\n" + months4.map((d, i) => d + "," + small(i) + "," + small(i + 9)).join("\n"), r = I.parseInput(t, 1); assert.deepEqual([r.column, r.choices[0]], ["Gross", { col: 2, name: "Net", eg: small(9) }]); near(r.values, months4.map((_, i) => +small(i))); assert.equal(I.parseInput(t, 7).column, "Net");
});

test("a month or a quarter without a day runs to its last day", () => {
  const M = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" "), of = (head, f, n = 30) => { const r = I.parseInput(head + "\n" + [...Array(n)].map((_, i) => f(i) + "," + small(i)).join("\n")); return [r.from, r.to, r.ppy]; };
  assert.deepEqual(of("Month,Return", (i) => `${M[i % 12]} ${2018 + (i / 12 | 0)}`, 26), ["2018-01-01", "2020-02-29", 12]); assert.deepEqual(of("Date,Return", (i) => `${2018 + (i / 12 | 0)}-${String(i % 12 + 1).padStart(2, "0")}`), ["2018-01-01", "2020-06-30", 12]);
  assert.deepEqual(of("Quarter,Return", (i) => `Q${i % 4 + 1} ${2018 + (i >> 2)}`), ["2018-01-01", "2025-06-30", 4]); assert.deepEqual(of("Date,Return", (i) => eom(i)), ["2020-01-31", "2022-06-30", 12], "a date with a day stays as it is");
  const t = I.parseInput("Year,Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct,Nov,Dec\n2019,,,1%,1%,2%,1%,1%,1%,2%,1%,1%,1%\n2020,1%,2%,1%,1%,,,,,,,,"); assert.deepEqual([t.from, t.to, t.missing], ["2019-03-01", "2020-04-30", 0]);
});

test("screener: a column with only a benchmark's name is left out, and said; a ticker among tickers is not", () => {
  const go = (l) => I.candidatesAsReturns(Object.fromEntries(l.map((n, j) => [n, [...Array(80)].map((_, i) => +small(i + j))]))), left = (l) => l.filter((n) => !(n in go(l).cols));
  assert.deepEqual(left(["A", "B", "S&P 500"]), ["S&P 500"]); assert.match(go(["A", "B", "S&P 500"]).note, /^We left out “S&P 500”, because it is a benchmark/);
  assert.deepEqual(left(["cfg_1", "SPY", "Benchmark return"]), ["SPY", "Benchmark return"]); assert.deepEqual(left(["Russell 2000 TR (%)", "x"]), ["Russell 2000 TR (%)"]);
  for (const l of [["SPY", "GLD", "TLT"], ["Benchmark"], ["S&P 500", "SPY"], ["Market neutral", "S&P 500 momentum", "SPY trend 50/200", "index arb"]]) assert.deepEqual(left(l), [], l);
});

test("an account that moves a little on some holidays is not accused, and an unknown country's holidays are a question with an answer", () => {
  let q = 5; const rnd = () => ((q = (q * 16807) % 2147483647) / 2147483647), ny = new Set(SHAPES["New York"]), week = SHAPES["every weekday"];
  for (const share of [0.15, 0.3, 0.5, 0.9]) for (let k = 0; k < 8; k++) { const r = I.parseInput(text(week, week.map((d) => (ny.has(d) ? wave(Math.floor(rnd() * 1e4)) : rnd() < share ? wave(Math.floor(rnd() * 1e4)) / 3 : 0)))); assert.equal(I.dateProblem(r), "", share); }
  // Zurich, 2021 to 2024: like Frankfurt, but closed on January 2, Ascension, Whit Monday and August 1
  const shut = "2021-01-01 2021-04-02 2021-04-05 2021-05-13 2021-05-24 2021-12-24 2021-12-31 2022-04-15 2022-04-18 2022-05-26 2022-06-06 2022-08-01 2022-12-26 2023-01-02 2023-04-07 2023-04-10 2023-05-01 2023-05-18 2023-05-29 2023-08-01 2023-12-25 2023-12-26 2024-01-01 2024-01-02 2024-03-29 2024-04-01 2024-05-01 2024-05-09 2024-05-20 2024-08-01 2024-12-24 2024-12-25 2024-12-26";
  for (const from of ["2021-01-04", "2024-01-03"]) { const D = SHAPES["every weekday"].filter((d) => !shut.includes(ymd(d)) && ymd(d) >= from), r = I.parseInput(text(D)), p = I.dateProblem(r); assert.doesNotMatch(p, /missing,|is missing|are missing/); if (r.missing) { assert.match(p, /Was your market closed/); const q = I.dayQuestions(r); assert.equal(I.dateProblem(r, q), ""); assert.match(I.dayStatements(r, q)[0], /^The file has no return on \d+ weekdays?( when New York was open|, \d+ of them when New York was open), besides its usual holidays: \w{3} \d+, 20\d\d.*\. The issuer says its market was closed then\.$/); assert.match(I.dayStatements(r, q, true)[0], /You told us that your market was closed then\.$/); } }
  // a day New York was open is missing, whatever anyone says
  const cut = I.parseInput(text(SHAPES["New York"].filter((_, i) => i % 90 !== 40))); assert.match(I.dateProblem(cut, { closed: { n: cut.missing, first: cut.gapAfter } }), /^\d+ trading days are missing/); assert.deepEqual(I.dayQuestions(cut), { closed: null, open: null });
  // one stray return on one holiday doesn't make it another country
  const stray = SHAPES["New York"].filter((_, i) => i % 25 !== 7).concat(Date.UTC(2022, 6, 4)).sort((a, b) => a - b), s = I.parseInput(text(stray)); assert.equal(s.missing, SHAPES["New York"].length - stray.length + 1); assert.match(I.dateProblem(s), /^40 trading days are missing/);
  // no market rests on so many more days than its own calendar
  const lse = SHAPES.London, many = I.parseInput(text(lse.filter((_, i) => i % 11 !== 5))), few = I.parseInput(text(lse.filter((_, i) => i % 40 !== 5))); assert.match(I.dateProblem(many, I.dayQuestions(many)), /That is more than the holidays of any market we know/); assert.deepEqual(I.dayStatements(many, I.dayQuestions(many)), []); assert.match(I.dateProblem(few), /Was your market closed/); assert.equal(I.dateProblem(few, I.dayQuestions(few)), "");
  assert.match(I.dayStatements(few, I.dayQuestions(few))[0], /(; [^;]+){18}\. The issuer says its market was closed then\.$/, "every day is named when they fit in 60");
  // more than nine markets in ten: said. More than 60 days: the first 60 and the count. To the person: the first ten.
  const lots = I.parseInput(text(lse.filter((_, i) => i % 16 !== 5))), L = I.dayStatements(lots, I.dayQuestions(lots))[0]; assert.match(L, /That is a high number: of 71 exchanges we compared, about 9 in 10 have fewer/); assert.ok(lots.missing > 3 + 12 * lots.years); assert.doesNotMatch(I.dayStatements(few, I.dayQuestions(few))[0], /high number/);
  if (lots.missing > 60) assert.match(L, new RegExp(`(; [^;]+){59}; and ${lots.missing - 60} more\\. The issuer`)); assert.match(I.dayStatements(lots, I.dayQuestions(lots), true)[0], /(; [^;]+){9}; and \d+ more\. You told us/);
});

test("days left out before 1986 are counted, and one wrong year is named at once instead of freezing the page", () => {
  const ny = []; for (let d = Date.UTC(1975, 0, 2); d <= Date.UTC(1985, 11, 31); d += DY) if (I.tradingDay(d)) ny.push(d); const week = SHAPES["every weekday"].map((d) => d - 45 * 364 * DY);
  for (const l of [ny, week]) { assert.equal(I.dateProblem(I.parseInput(text(l))), ""); assert.match(I.dateProblem(I.parseInput(text(l.filter((_, i) => i % 15 !== 3)))), /^About \d+ trading days are missing, most of them before 1986\./); }
  const short = SHAPES["New York"].slice(0, 70), t0 = Date.now(); for (const [d, says] of [[Date.UTC(2100, 0, 4), /^1 date is in the future/], [Date.UTC(2500, 0, 4), /in the future/]]) assert.match(I.dateProblem(I.parseInput(text(short.concat(d)))), says);
  assert.match(I.dateProblem(I.parseInput(text([Date.UTC(1821, 0, 4)].concat(short)))), /^1 date is before 1900/); assert.match(I.dateProblem(I.parseInput(text([Date.UTC(1921, 0, 4)].concat(short)))), /trading days are missing, starting after 1921-01-04/); assert.ok(Date.now() - t0 < 500);
});

// ---- MetaTrader statements, in the layout of MetaTrader's own templates/statement.htm (4) and trade history report (5) ----
const MTD = [...Array(70)].map((_, i) => ({ t: Date.UTC(2024, 0, 2 + Math.floor(i * 1.4), 9, 30), k: 8812001 + i, p: +(30 * Math.sin(i * 7.3) + 4).toFixed(2), w: i % 3 ? 0 : -1.2 })), when = (t) => new Date(t).toISOString().slice(0, 19).replace(/-/g, ".").replace("T", " "), sp = (x) => x.toFixed(2).replace(/\B(?=(\d{3})+\.)/g, " ");
const tr = (l, h = "td") => "<tr align=right>" + l.map((c) => (Array.isArray(c) ? `<${h} ${c[1]}>${c[0]}</${h}>` : `<${h} nowrap>${c}</${h}>`)).join("\n") + "</tr>", net = MTD.map((x) => +(x.p + x.w - 3.5).toFixed(2));
const H4 = "Ticket|Open Time|Type|Size|Item|Price|S / L|T / P|Close Time|Price|Commission|Taxes|Swap|Profit".split("|"), mt4 = (h = H4, more = "") => '<html><head><title>Statement: 1 - Sample</title><meta name="generator" content="MetaQuotes Software Corp."></head><body><table>' + tr([["<b>Account: 1</b>", "colspan=2"], ["<b>Name: Sample</b>", "colspan=5"]]) + tr([["<b>Closed Transactions:</b>", "colspan=13"]]) + tr(h) + tr(["8812000", "2024.01.01 12:00:00", "balance", ["Deposit", "colspan=10 align=left"], "10 000.00"])
  + MTD.map((x) => tr([x.k, when(x.t), "buy", "0.50", "eurusd", "1.08512", "0.00000", "0.00000", when(x.t + 36e5), "1.08632", "-3.50", "0.00", x.w.toFixed(2), sp(x.p)])).join("") + more + tr(["9000001", "2024.02.01 10:00:00", "buy limit", "0.50", "eurusd", "1.0", "0", "0", "2024.02.02 10:00:00", "1.08", ["cancelled", "colspan=4"]])
  + tr([["&nbsp;", "colspan=10"], "-245.00", "0.00", "-28.80", "99 999.00"]) + tr([["<b>Closed P/L:</b>", "colspan=12"], ["<b>99 999.00</b>", "colspan=2"]]) + tr([["<b>Open Trades:</b>", "colspan=14"]]) + tr(h) + tr(["8899999", "2024.05.01 10:00:00", "buy", "0.50", "eurusd", "1.08", "0", "0", "&nbsp;", "1.02", "0.00", "0.00", "-12.00", "-3 256.00"]) + "</table></body></html>";
const b5 = (l) => tr(l.map((x) => (Array.isArray(x) ? [`<b>${x[0]}</b>`, x[1]] : `<b>${x}</b>`))), H5 = ["Time", "Position", "Symbol", "Type", "Volume", "Price", "S / L", "T / P", "Time", "Price", "Commission", "Swap", ["Profit", 'colspan="2"']], big = (t) => tr([[`<div><b>${t}</b></div>`, 'colspan="14"']], "th");
const deals = (fee) => big("Deals") + b5(["Time", "Deal", "Symbol", "Type", "Direction", "Volume", "Price", "Order", "Commission", ...(fee ? ["Fee"] : []), "Swap", "Profit", "Balance", "Comment"]) + tr(["2024.01.01 12:00:00", "7001", "", "balance", "", "", "", "", "0.00", ...(fee ? ["0.00"] : []), "0.00", "10 000.00", "10 000.00", "Deposit"])
  + MTD.map((x) => tr([when(x.t), x.k, "EURUSD", "buy", "in", "0.5", "1.08", x.k, "-1.50", ...(fee ? ["0.00"] : []), "0.00", "0.00", "1", ""]) + tr([when(x.t + 36e5), x.k + 500, "EURUSD", "sell", "out", "0.5", "1.08", x.k, "-1.50", ...(fee ? ["-0.50"] : []), (x.w - (fee ? 0 : 0.5)).toFixed(2), sp(x.p), "1", ""])).join("") + tr([["", "colspan=8"], "-1", "0.00", "-28.80", "9 949.55", "9 949.16", ""]);
const mt5 = (withPositions, fee = true, h = H5) => '<html><head><title>1: Sample - Trade History Report</title><meta name="generator" content="client terminal"></head><body><table>' + tr([["<div><b>Trade History Report</b><br></div>", 'colspan="14"']]) + (withPositions ? big("Positions") + b5(h) + MTD.map((x) => tr([when(x.t), x.k, "EURUSD", "buy", ["200011", 'class="hidden" colspan="8"'], "0.5", "1.08", "", "", when(x.t + 36e5), "1.09", "-3.50", x.w.toFixed(2), [sp(x.p), 'colspan="2"']])).join("") : "")
  + big("Orders") + b5(["Open Time", "Order", "Symbol", "Type", "Volume", "Price", "S / L", "T / P", "Time", "State", "Comment"]) + deals(fee) + big("Open Positions") + b5(["Time", "Position", "Symbol", "Type", "Volume", "Price", "S / L", "T / P", "Market Price", "Swap", "Profit", "Comment"]) + tr(["2024.05.01 10:00:00", "99", "EURUSD", "buy", "1", "1", "", "", "1", "0.00", "-3 256.00", ""]) + "</table></body></html>";

test("MetaTrader statements: only the closed trades, after commission, swap and fees; never totals, orders, deposits or open trades", () => {
  // a statement of a part of the account's life: 10,000 was there before the first deposit
  const row = (l) => tr(l), some = '<html><head><meta name="generator" content="client terminal">' + "<title>1: Trade History Report</title></head><body><table>" + big("Deals") + b5(["Time", "Deal", "Symbol", "Type", "Direction", "Volume", "Price", "Order", "Commission", "Fee", "Swap", "Profit", "Balance", "Comment"]) + row(["2024.01.01 12:00:00", "7001", "", "balance", "", "", "", "", "0.00", "0.00", "0.00", "1 000.00", "11 000.00", "Deposit"]) + row(["2024.01.02 12:00:00", "7002", "EURUSD", "sell", "out", "0.5", "1.08", "1", "-3.50", "0.00", "-0.50", "104.00", "11 100.00", ""]) + "</table></body></html>";
  assert.equal(I.metaTrader(some).start, 11000); assert.equal(I.metaTrader(some.replace("11 100.00", "5 000.00")).start, null, "a Balance column that doesn't add up: ask");
  const total = net.reduce((t, x) => t + x, 0), copied = (s) => s.replace(/<td class="hidden"[^>]*>[^<]*<\/td>/g, "").replace(/<\/t[dh]>\s*(?=<t[dh])/g, "\t").replace(/<\/tr>/g, "\n").replace(/<title>.*?<\/title>|<[^>]*>/g, "").replace(/&nbsp;/g, " ");
  for (const [name, src] of Object.entries({ mt4: mt4(), "mt4 copied": copied(mt4()), positions: mt5(true), "positions copied": copied(mt5(true)), "deals only": mt5(false), "deals without a fee column": mt5(false, false) })) {
    const m = I.metaTrader(src); assert.equal(m.error, undefined, name + ": " + m.error); assert.deepEqual([m.n, m.start, m.cash], [70, 10000, []], name); const r = I.parseInput(m.csv); assert.ok(Math.abs(r.values.reduce((t, x) => t + x, 0) - total) < 1e-6, name);
    assert.deepEqual([r.ask, r.from, r.ppy, I.prepare(r, 252).kind], [false, "2024-01-02", 252, "dollar"], name); assert.match(I.metaTraderNote(m), /^ We read the 70 closed trades of your MetaTrader statement, and added commission \(-\d+\.\d\d\)/); assert.match(I.describe(r, 252), /^We read \d+ weekdays.*hides losses on trades still open/);
  }
  assert.equal(I.metaTrader("Date,Return\n2024-01-02,0.01"), null); assert.equal(I.metaTrader("<table><tr><td>Date</td><td>Return</td></tr></table>"), null);
});

test("profit amounts: losses larger than the account stop the conversion, and money paid in later counts from its date", () => {
  assert.deepEqual(I.profitsToReturns([100, -220, 88], 1000).values, [0.1, -0.2, 0.1]); assert.equal(I.profitsToReturns([-500, -500, -300, 100], 1000).broke, 1, "nothing left"); assert.equal(I.profitsToReturns([-500, -600], 1000).broke, 1); assert.deepEqual(I.profitsToReturns([-999, 0, 0], 1000).values.slice(1), [0, 0]);
  const wed = Date.UTC(2024, 0, 3), sat = Date.UTC(2024, 0, 6);      // Tuesday to Tuesday: 1,000, then 1,000 more on Wednesday, 500 out on Saturday
  near(I.profitsToReturns([-500, 150, 0, 165, 90, 90], 1000, [[wed, 1000], [sat, -500]], "2024-01-02").values, [-0.5, 0.1, 0, 0.1, 90 / 1815, 90 / 1405], 1e-12); assert.equal(I.profitsToReturns([0, 0, -1100], 1000, [], "2024-01-02").day, Date.UTC(2024, 0, 4));
  const later = mt4(H4, tr(["9100000", "2024.02.05 08:00:00", "balance", ["Deposit", "colspan=10"], "5 000.00"]) + tr(["9100001", "2024.02.10 08:00:00", "balance", ["Withdrawal", "colspan=10"], "-1 000.00"])), m = I.metaTrader(later); assert.deepEqual([m.start, m.cash], [10000, [[Date.UTC(2024, 1, 5), 5000], [Date.UTC(2024, 1, 10), -1000]]]); assert.match(I.metaTraderNote(m), /Money was paid in or out 2 times after the first trade\. The account value takes that into account from its date on\./);
});

test("MetaTrader statements that aren't exactly recognised are refused, with what works instead", () => {
  const refused = { "another column": mt4([...H4.slice(0, 13), "Result"]), "a row we don't know": mt4(H4, tr(["8899", "2024.04.01 10:00:00", "gift", "1", "2"])), "a price where the profit is": mt4(H4, tr(["8899", "2024.04.01 10:00:00", "buy", "0.5", "eurusd", "1", "0", "0", "2024.04.02 10:00:00", "1", "0.00", "0.00", "0.00", "n/a"])), Spanish: mt5(true).replace("<b>Positions</b>", "<b>Posiciones</b>").replace("<b>Deals</b>", "<b>Transacciones</b>"), "positions we don't know": mt5(true, true, [...H5.slice(0, 11), "Rollover", H5[12]]), "nothing closed": mt5(false).replace(/<tr[^>]*>(?:(?!<\/tr>)[^])*?\b(in|out)\b[^]*?<\/tr>/g, "") };
  for (const [name, src] of Object.entries(refused)) { const m = I.metaTrader(src); assert.ok(m && m.error, name); assert.match(m.error, /^This is a MetaTrader statement, but .*Save as Report.*daily balance or equity works too\.$/, name); }
});

// ---- eighth audit: nothing that looks like a return is left out in silence ----
const MON = "Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct,Nov,Dec", twelve = (k) => Array.from({ length: 12 }, (_, i) => `${k}.${i % 10}%`).join(","), YEARS = [2019, 2020, 2021, 2022, 2023, 2024, 2025];
const stops = (r) => r.unused.filter((u) => u.stop), why = (r) => I.reportProblem({ ppy: r.ppy, order: r.order, dated: !!I.datesFor(r, r.values), often: r.ppy, values: r.values, days: I.dateProblem(r), from: "returns", unused: r.unused });

test("a year typed once belongs to every row below it, and a row's name is always part of the table's", () => {
  const names = (t) => I.parseInput(t).choices.map((c) => c.name), rows = (f) => YEARS.flatMap(f).join("\n");
  for (const [t, want] of [[`Year,,${MON}\n` + rows((y) => [`${y},S&P 500,${twelve(2)}`, `,Fund,${twelve(1)}`]), ["S&P 500", "Fund"]], [`Year,,${MON}\n` + rows((y) => [`${y},Gross,${twelve(2)}`, `,Net,${twelve(1)}`, `,Russell 2000,${twelve(3)}`]), ["Gross", "Net", "Russell 2000"]],
    [`Year,${MON}\n` + rows((y) => [`${y},${twelve(1)}`, `S&P 500,${twelve(2)}`]), ["Table 1", "S&P 500"]], [`Year,${MON}\n` + rows((y) => [`${y},${twelve(1)}`, `,${twelve(2)}`]), ["Table 1", "Table 2"]], [`,${MON}\n` + rows((y) => [`${y},,,,`, `Fund,${twelve(1)}`, `S&P 500,${twelve(2)}`]), ["Fund", "S&P 500"]]]) {
    assert.ok(I.parseInput(t).ask, want.join()); assert.deepEqual(names(t), want); assert.equal(I.parseInput(t, 1).values.length, 84); near(I.parseInput(t, 1).values.slice(0, 1), [want[1] === "Fund" && want[0] === "S&P 500" || want[1] === "Net" ? 0.01 : 0.02]);
  }
  assert.deepEqual(names(`Lakeside LP\nYear,Series,${MON}\n` + rows((y) => [`${y},Net,${twelve(1)}`])), ["Lakeside LP, Net"]); assert.deepEqual(names(`Year,${MON}\n` + rows((y) => [`${y}${y === 2025 ? " YTD" : ""},${twelve(1)}`])), ["Table 1"]);
  const under = I.parseInput(`Year,,${MON}\n` + rows((y) => [`,Fund,${twelve(1)}`, `${y},S&P 500,${twelve(2)}`])); assert.equal(stops(under).length, 7, "the year stands below: named, not guessed"); assert.match(why(under), /row 2 \u201cFund, .*no year in the row/);
});

test("a return marked as an estimate or with a note is read, and that is said; other text in its place is named and stops a report", () => {
  for (const [s, plain] of [["-14.80% (e)", "-14.80%"], ["-14.80%*", "-14.80%"], ["1.2**", "1.2"], ["(0.40%)\u2020", "(0.40%)"], ["0.4% (est.)", "0.4%"], ["0.4% est", "0.4%"], ["0.4%e", "0.4%"], ["0.4E", "0.4"], ["1.2% (p)", "1.2%"], ["1.2% prelim", "1.2%"], ["1.2%\u00b9", "1.2%"], ["1.2%\u1d49", "1.2%"], ["(14.8%*)", "(14.8%)"], ["Oct 2026 (e)", "Oct 2026"], ["10/31/2026*", "10/31/2026"]]) assert.equal(I.unmark(s), plain, s);
  for (const s of ["12.5k", "(1.2)", "Fund A*", "2019*", "n/a", "1.2%", "", "31-Dec", "June", "Q1 2024", "about 5", "2024-06-30", "note 4)"]) assert.equal(I.unmark(s), null, s);
  const table = (last) => [`Year,${MON},YTD`, ...YEARS.slice(0, 6).map((y) => `${y},${twelve(1)},9%`), `2025,1.1%,1.2%,${last},,,,,,,,,,2%`].join("\n"), month = (l) => ["Date,Net", ...Array.from({ length: 70 }, (_, i) => new Date(Date.UTC(2019, i + 1, 0)).toISOString().slice(0, 10) + (i < 69 ? ",1.0%" : "," + l))].join("\n");
  for (const make of [table, month]) {
    for (const m of ["-14.8% (e)", "-14.8%*", "-14.8% (est.)"]) { const r = I.parseInput(make(m)); near(r.values.slice(-1), [-0.148]); assert.equal(r.marked.length, 1); assert.match(I.unusedNote(r).marks, make === table ? /marks 1 return as an estimate or with a note: March 2025\. We used the number as it is/ : /note: October 2024/); assert.equal(why(r), ""); }
    const bad = I.parseInput(make("minus 14.8")); assert.equal(stops(bad).length, 1); assert.match(I.unusedNote(bad).stop, make === table ? /cell D8 \u201cminus 14\.8\u201d \(not a number we can read\)/ : /cell B71 /); assert.match(why(bad), /didn\u2019t use everything.*A Verified Report can\u2019t leave that out/); assert.doesNotMatch(why(bad), /enter 0/);
    for (const s of ["", "-", "N/A", "Pending", "TBD"]) assert.deepEqual([I.parseInput(make(s)).unused, why(I.parseInput(make(s)))], [[], ""], s);
  }
  const first = I.parseInput([`Year,${MON}`, `2019,n/r 1,x,${twelve(1).split(",").slice(2).join(",")}`, `2020,${twelve(1)}`].join("\n")); assert.deepEqual(stops(first).map((u) => u.text), ["n/r 1", "x"]); assert.equal(first.missing, 0, "named, not called missing");
});

test("what stands beside a record: figures and notes are no alarm, a month or a second record outside it is", () => {
  const t = (more, head = "") => I.parseInput([`Year,${MON}${head}`, ...YEARS.map((y) => `${y},${twelve(1)}${head && ",5%"}`), ...more].join("\n"));
  for (const more of [[], ["* Estimated"], ['"Net of a 1.5% fee, and 20% of profits."'], ["2025 figures are unaudited"]]) assert.deepEqual(t(more).unused, [], more.join());
  assert.deepEqual([t([], ",YTD").unused, t([], ",").unused.map((u) => u.stop), t([], ",S&P 500").unused.map((u) => [u.text, u.stop])], [[], [undefined], [["S&P 500", undefined]]]);
  for (const more of [["Average," + twelve(1)], ["Sharpe ratio,1.2"], ["", "Peak,Trough,Loss", "Feb 2020,Mar 2020,-7%"], ["Std. dev.,2%,3%"]]) { const r = t(more); assert.equal(r.ask, false, more.join()); assert.equal(why(r), "", more.join()); assert.ok(I.unusedNote(r).rest, more.join()); }
  assert.match(why(t(["", "Jan 2026 (est),-14.8%"])), /row 10 \u201cJan 2026, -14\.8%\u201d \(a month outside the table\)/); assert.match(why(t(["", "Date,Return", ...Array.from({ length: 20 }, (_, i) => new Date(Date.UTC(2019, i + 1, 0)).toISOString().slice(0, 10) + ",1%")])), /rows 11 to 30 .*beside the table/);
  assert.match(why(t(["", "Year,Class," + MON.slice(0, 11), "2026,A,1%,2%,3%"])), /under months in other columns/); assert.match(why(I.parseInput(`Year,${MON},,Jan,Feb,Mar\n` + YEARS.map((y) => `${y},${twelve(1)},,1%,2%,3%`).join("\n"))), /column O \u201cJan\u201d.*second table without all twelve/);
  const col = (more) => I.parseInput(["Date,Net", ...Array.from({ length: 70 }, (_, i) => new Date(Date.UTC(2019, i + 1, 0)).toISOString().slice(0, 10) + ",1.0%"), ...more].join("\n"));
  for (const more of [["Total,99%"], ["Sharpe ratio,1.2", "Volatility,7%", "Source: Lakeside."], ["* Preliminary"]]) { const r = col(more); assert.equal(r.values.length, 70, more.join()); assert.equal(why(r), "", more.join()); }
});

test("the last month counts as ended by the month it stands for, and a week dated Sunday ended that day", () => {
  const iso = (d) => new Date(d).toISOString().slice(0, 10), on = Date.parse, end = (y, m) => { let d = Date.UTC(y, m + 1, 0); while (new Date(d).getUTCDay() % 6 === 0) d += 864e5; return d; };      // the next working day
  const late = Array.from({ length: 73 }, (_, i) => end(2021, i)); assert.equal(iso(late.at(-1)), "2027-02-01"); assert.equal(iso(I.closing(late, 12).at(-1)), "2027-01-31"); assert.equal(I.stillOpen(I.closing(late, 12).at(-1), 12, on("2027-02-01")), false); assert.equal(I.stillOpen(late.at(-1), 12, on("2027-02-01")), true, "the date alone would be February");
  assert.deepEqual(["2026-12-26", "2026-12-27", "2026-12-28"].map((t) => I.stillOpen(on("2026-12-27"), 52, on(t))), [true, false, false]);
  const firsts = Array.from({ length: 24 }, (_, i) => Date.UTC(2020, i, 1)); assert.deepEqual(I.closing(firsts, 12).slice(0, 2).map(iso), ["2020-01-31", "2020-02-29"], "a file of firsts names its own months");
});

test("months or years we can't place: how to write the table, not a question about twelve columns; percents come out clean", () => {
  const rows = (f) => YEARS.map((y) => `${f(y)},${twelve(1)}`).join("\n"), hint = (t) => I.parseInput(t).hint;
  assert.match(hint(`Year,${MON}\n` + rows((y) => "FY" + y)), /a row for each year and a column for each month, .*Write each year as 2019, head the columns Jan to Dec/); assert.equal(I.parseInput("Year," + Array.from({ length: 12 }, (_, m) => `2026-${String(m + 1).padStart(2, "0")}-01`).join(",") + "\n" + rows((y) => y)).values.length, 12 * YEARS.length, "months that are dates in Excel");
  assert.match(hint("Fund," + Array.from({ length: 24 }, (_, m) => `${2024 + Math.floor(m / 12)}-${String(m % 12 + 1).padStart(2, "0")}`).join(",") + "\n" + ["A", "B", "C"].map((n) => n + ",1%".repeat(24)).join("\n")), /Put the dates in one column/); assert.match(hint("Month,FY2023,FY2024\n" + MON.split(",").map((m) => m + ",1%,2%").join("\n")), /a column for each year/);
  for (const t of [`Year,${MON}\n` + rows((y) => y), "Date,Net,Gross\n2024-01-31,1%,2%\n2024-02-29,1%,2%", "Date,1 Year,3 Year\n2024-01-31,1%,2%\n2024-02-29,1%,2%"]) assert.ok(!hint(t));
  assert.deepEqual([I.cleanNum("2.01%"), I.cleanNum("-14.80%"), I.cleanNum("0.75%"), I.cleanNum("(0.07%)")], [0.0201, -0.148, 0.0075, -0.0007]); assert.equal(I.prepare(I.parseInput("Date,Return %\n2024-01-31,2.01\n2024-02-29,-3.03\n2024-03-31,4.07"), 12).values.join(), "0.0201,-0.0303,0.0407");
});
