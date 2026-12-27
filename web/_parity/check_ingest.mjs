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
  for (const part of ["“Net Return”", "2023-12-01 to 2024-03-01", "newest first", "1 row had no number"]) assert.ok(s.includes(part), s);
  const html = readFileSync(join(repo, "web", "index.html"), "utf8");
  assert.ok(html.includes('id="readNote"') && html.includes("OGIngest.describe(read, ppy, false, info.scaled)") && html.includes('src="ingest.js"'));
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
  assert.match(I.dateProblem(I.parseInput(table(days.filter((_, i) => i < 100 || i > 104)))), /^Your file has no row for 5 weekdays, the first after 2023-05-19\. Was your market closed on those days\? If so, enter 0 for them/);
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
  assert.match(I.dateProblem(r), new RegExp(`^Your file has a return on ${sat.length} days when its market was closed, such as Saturday, `));
  const one = add([Date.UTC(2023, 6, 4)]); assert.match(I.dateProblem(one), /a return on a day when its market was closed: Tuesday, July 4, 2023\. Correct the date, or remove that row if it was copied/);
  assert.equal(add(at(wk)).extra, at(wk).length, "every holiday"); const ends = at((x) => new Date(+x + DY).getUTCDate() === 1); assert.equal(add(ends).extra, ends.length, "every month end");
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
  m.at(bare).freq = 52; assert.equal(m.frequency(bare, m.read(bare)), 52); assert.equal(m.frequency(bal, m.read(bal)), 12);
  const n = I.memory(); n.at("").freq = 52; assert.equal(n.frequency("0.01\n0.02", n.read("0.01\n0.02")), 52); assert.equal(n.frequency("0.03\n0.02", n.read("0.03\n0.02")), null); n.forget("0.03\n0.02"); assert.equal(n.frequency("0.03\n0.02", n.read("0.03\n0.02")), 252);
});

test("columns: our own net return is the best guess, and any file with several candidates is asked about", () => {
  const at = (h) => { const n = h.split("|").length - 1, r = I.parseInput(h.replace(/\|/g, ",") + "\n" + months4.map((d, i) => [d, ...Array.from({ length: n }, (_, k) => small(i + 11 * k))].join(",")).join("\n")); return [r.column, r.ask, r.plain, r.choices.map((c) => c.name).join("|")]; }, months4 = [...Array(70)].map((_, i) => eom(i - 40));
  for (const [h, col, plain] of [["Date|Gross|Net|60/40 Blend", "Net", 1], ["Month|Composite Gross|Composite Net|Bloomberg US Agg", "Composite Net", 1], ["Date|Net|Gross", "Net", 1], ["Date|Gross|Net|Accounts|Assets", "Net", 1], ["Date|Net of fees|Gross of fees|Russell 2000", "Net of fees", 1], ["Date|Before fees|After fees", "After fees", 1], ["Date|Equity|Return", "Return", 1], ["Date|Momentum v3|SPX", "Momentum v3", 0], ["Date|A|B", "B", 0], ["Date|Return|Excess return", "Return", 0], ["Date|S&P 500 covered call|Cash", "Cash", 0], ["Date|Price|Open|High|Low|Vol.|Change %", "Change %", 0]])
    assert.deepEqual(at(h), [col, true, !!plain, h.split("|").slice(1).join("|")], h);
  for (const [h, col] of [["Date|Return", "Return"], ["Date|Momentum v3", "Momentum v3"], ["Date|Return|S&P 500", "Return"], ["Date|Strategy|SPY", "Strategy"], ["Date|Net Return|ACWI", "Net Return"], ["Date|Fund|Benchmark", "Fund"], ["Date|Cumulative return|Daily return", "Daily return"], ["Date|MTD|YTD", "MTD"], ["Date|Return|Accounts|Assets", "Return"], ["Date|Open|High|Low|Close|Adj Close|Volume", "Adj Close"], ["Date|Net Asset Value|Net Flows", "Net Asset Value"], ["Date|Total Assets", "Total Assets"], ["Date|High Yield Fund", "High Yield Fund"]]) assert.deepEqual(at(h).slice(0, 3), [col, false, true], h);
  const t = "Date,Gross,Net\n" + months4.map((d, i) => d + "," + small(i) + "," + small(i + 9)).join("\n"), r = I.parseInput(t, 1); assert.deepEqual([r.column, r.choices[1]], ["Gross", { col: 2, name: "Net", eg: small(9) }]); near(r.values, months4.map((_, i) => +small(i))); assert.equal(I.parseInput(t, 7).column, "Net");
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
