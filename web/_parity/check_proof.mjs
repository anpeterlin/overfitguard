// The proof file is only worth having if its arithmetic is right, so the core cases are worked by hand.
// Run: node --test web/_parity/check_proof.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url);
const P = require("../proof.js");
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-9, `${m || ""} ${a} vs ${b}`);
const iso = (d) => new Date(d).toISOString().slice(0, 10);
const bdays = (n, y = 2015) => { const o = []; for (let t = Date.UTC(y, 0, 1); o.length < n; t += 864e5) { const w = new Date(t).getUTCDay(); if (w && w < 6) o.push(iso(t)); } return o; };
const base = { dateMeans: "close", cost: 0, fee: 0, trials: 1 };
const run = (h, m, x = {}) => P.build({ ...base, holdings: h, market: m, ...x });
const ids = (p) => p.findings.map((f) => f.id);

// Four days. A: +10%, -10%, +20%, +5%. B: flat.
const mkt = "Date,A,B\n2024-01-01,100,50\n2024-01-02,110,50\n2024-01-03,99,50\n2024-01-04,118.8,50\n2024-01-05,124.74,50\n";

test("weights chosen at a close earn from the next day, never the same day", () => {
  const p = run("Date,A,B\n2024-01-02,1,0\n2024-01-03,0,1\n2024-01-04,1,0", mkt);
  // Jan 2 close -> A on Jan 3 (-10%); Jan 3 close -> B on Jan 4 (0); Jan 4 close -> A on Jan 5 (+5%)
  assert.deepEqual(p.daily.map((d) => d.day), ["2024-01-03", "2024-01-04", "2024-01-05"]);
  [-0.1, 0, 0.05].forEach((x, i) => near(p.daily[i].gross, x, String(i)));
  const o = run("Date,A,B\n2024-01-02,1,0\n2024-01-03,0,1\n2024-01-04,1,0", mkt, { dateMeans: "open" });   // in place before the day
  [0.1, 0, 0.2, 0.05].forEach((x, i) => near(o.daily[i].gross, x, String(i))); assert.ok(ids(o).includes("open"));
});

test("costs are charged on every dollar bought and sold; the fee is spread over the year; weights drift between rebalances", () => {
  const p = run("Date,A,B\n2024-01-01,0.5,0.5\n2024-01-03,0,1", mkt, { cost: 0.01, fee: 0.0252 });
  near(p.daily[0].gross, 0.05); near(p.daily[0].traded, 0); near(p.daily[0].net, 0.05 - 0.0001);              // opening position is not a trade
  const wA = 0.55 / 1.05; near(p.daily[1].gross, wA * -0.1);                                                   // drifted from 50% to 52.4%
  const wA2 = wA * 0.9 / (1 - wA * 0.1); near(p.daily[2].traded, 2 * wA2); near(p.daily[2].net, -0.01 * 2 * wA2 - 0.0001);
});

test("both holdings layouts, percents, returns instead of prices, day-first dates and semicolons give the same result", () => {
  const want = run("Date,A,B\n2024-01-01,0.6,0.4", mkt).stats.next.annual;
  near(run("Date,Symbol,Weight\n2024-01-01,A,60%\n2024-01-01,B,40%\n", mkt).stats.next.annual, want);
  near(run("Date,A,B\n2024-01-01,60,40\n", mkt).stats.next.annual, want);
  near(run("Date;A;B\n01/01/2024;0,6;0,4\n03/01/2024;0,6;0,4", mkt, { dayFirst: true }).daily[0].gross, 0.06);
  near(run("Date,A,B\n2024-01-01,0.6,0.4", "Date,A,B\n2024-01-01,0,0\n2024-01-02,10,0\n2024-01-03,-10,0\n2024-01-04,20,0\n2024-01-05,5,0").stats.next.annual, want);   // percents without the sign
  near(run("Date,A,B\n2024-01-01,0.6,0.4", "Date,A,B\n2024-01-01,0,0\n2024-01-02,0.1,0\n2024-01-03,-0.1,0\n2024-01-04,0.2,0\n2024-01-05,0.05,0").stats.next.annual, want);
});

test("monthly files never credit a month to holdings chosen during it, however month end is written", () => {
  const m = "Date,A,B\n2024-01-31,100,50\n2024-02-29,110,50\n2024-03-31,121,50\n2024-04-30,60.5,50\n2024-05-31,60.5,50";
  for (const d of ["2024-03-28", "2024-03-29", "2024-03-31"]) {           // decided late March: earns April (-50%), not March (+10%)
    const p = run(`Date,A,B\n2024-01-31,0,1\n${d},1,0`, m); assert.deepEqual(p.daily.map((x) => +x.gross.toFixed(9)), [0, 0, -0.5, 0], d);
  }
  const w = run("Date,A,B\n2024-01-31,1,0", m.replace("2024-03-31", "2024-03-28")); near(w.daily[1].gross, 0.1);
});

test("a date on a closed day means the close before it", () => {
  const p = run("Date,A\n2024-01-06,1", "Date,A\n2024-01-04,100\n2024-01-05,100\n2024-01-08,110\n2024-01-09,110\n2024-01-10,110"); assert.equal(p.daily[0].day, "2024-01-08");
});

let seed = 11; const rnd = () => { seed |= 0; seed = seed + 0x6D2B79F5 | 0; let t = Math.imul(seed ^ seed >>> 15, 1 | seed); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
const g = () => Math.sqrt(-2 * Math.log(rnd() || 1e-9)) * Math.cos(2 * Math.PI * rnd());
const D = bdays(1310), ret = D.map(() => [0.0003 + 0.01 * g(), 0.0001 + 0.002 * g()]);
let px = [100, 100, 100]; const prices = "Date,STK,BND,BAL\n" + ret.map((r, i) => { px = [px[0] * (1 + r[0]), px[1] * (1 + r[1]), px[2] * (1 + 0.6 * r[0] + 0.4 * r[1])]; return D[i] + "," + px.map((x) => x.toFixed(6)).join(","); }).join("\n");
const peek = "Date,STK,BND\n" + ret.map((r, i) => D[i] + (r[0] > 0 ? ",1,0" : ",0,1")).join("\n");           // picks stocks on days stocks rose

test("a claim built on same-day trading is caught and named", () => {
  const p = run(peek, prices, { benchmark: "BAL" });
  assert.ok(p.stats.same.annual > 1 && p.stats.next.annual < 0.3);
  const c = run(peek, prices, { benchmark: "BAL", claimAnnual: p.stats.same.annual });
  assert.equal(c.findings[0].level, "fix"); assert.ok(ids(c).includes("timing")); assert.equal(c.checks[0].ok, false);
  assert.ok(ids(run(peek, prices, { claimAnnual: 0.99 })).includes("claim"));
});

test("a claim that is right before costs only is told so; one that matches net is accepted", () => {
  const x = { cost: 0.001, fee: 0.01 }, p = run(peek, prices, x);
  assert.ok(ids(run(peek, prices, { ...x, claimAnnual: p.stats.next.annual })).includes("net"));
  const n = run(peek, prices, { ...x, claimAnnual: p.stats.net.annual }); assert.equal(n.checks[0].ok, true); assert.ok(!ids(n).some((i) => ["net", "claim", "timing"].includes(i)));
});

test("years won: only full calendar years count, before and after costs", () => {
  const p = run("Date,STK\n" + D[0] + ",1", prices, { benchmark: "BAL", claimYearsWon: 12, claimYearsOf: 15 });
  assert.ok(ids(p).includes("years")); assert.match(p.findings.find((f) => f.id === "years").text, /cover 5 full calendar years/);
  const won = p.years.filter((y) => y.full && y.gross > y.bench).length; assert.equal(run("Date,STK\n" + D[0] + ",1", prices, { benchmark: "BAL", claimYearsWon: won, claimYearsOf: 5 }).checks[0].ok, true);
  assert.throws(() => run(peek, prices, { claimYearsWon: 3 }), /name the benchmark/);
});

test("holdings outside the advertised list, over the limit, or above 100% are found", () => {
  const p = run(`Date,STK,BND,BAL\n${D[0]},0.5,0.5,0\n${D[50]},0.4,0.3,0.3\n${D[90]},0.9,0.3,0`, prices, { allowed: "stk, bnd", maxWeight: 0.8 });
  assert.match(p.findings.find((f) => f.id === "universe").text, /BAL \(1 date, first/); assert.ok(ids(p).includes("max")); assert.match(p.findings.find((f) => f.id === "leverage").text, /120%/);
});

test("the luck test uses the number of versions and the result after costs and fees", () => {
  const one = run(peek, prices, { benchmark: "BAL" }), many = run(peek, prices, { benchmark: "BAL", trials: 500 });
  assert.ok(many.luck.confidence <= one.luck.confidence); assert.ok(ids(many).includes("trials")); assert.ok(ids(many).includes("luck"));
});

test("files that can't support an answer stop with a message a person can act on", () => {
  for (const [h, m, x, re] of [
    ["Date,A,C\n2024-01-01,0.5,0.5\n2024-01-03,0.5,0.5", mkt, {}, /C is in the holdings file but has no column/],
    ["Date,A\n2024-01-01,1\n2024-01-02,1", mkt.replace("2024-01-03,99", "2024-01-03,"), {}, /A was held on 2024-01-03 but has no price/],
    ["Date,A\n2031-01-01,1\n2031-01-02,1", mkt, {}, /do not overlap/],
    ["Date,A\nsoon,1\n2024-01-02,1", mkt, {}, /Line 2 of the holdings file has a date/],
    ["Date,A\n2024-01-01,1\n2024-01-02,abc", mkt, {}, /has "abc" under A/],
    ["Date,A\n2024-01-01,1\n2024-01-02,1", mkt + "2024-01-05,1,1", {}, /more than once/],
    ["Date,A\n2024-01-01,1\n2024-01-02,1", mkt, { trials: 0 }, /how many versions/],
    ["", mkt, {}, /needs a header row/], ["Date,A\n2024-01-01,1\n2024-01-02,1", mkt, { benchmark: "SPY" }, /SPY has no column/],
  ]) assert.throws(() => run(h, m, x), (e) => e instanceof P.ProofError && re.test(e.message), String(re));
});

test("the daily record adds up to the headline", () => {
  const p = run(peek, prices, { cost: 0.001, fee: 0.01, benchmark: "BAL" }), rows = P.dailyCsv(p).trim().split("\n").slice(1).map((l) => l.split(",").map(Number));
  assert.equal(rows.length, p.periods); near(Math.pow(rows.reduce((v, r) => v * (1 + r[3]), 1), p.perYear / rows.length) - 1, p.stats.net.annual, "net"); assert.ok(p.perYear > 249 && p.perYear < 262);
});

test("the built-in example shows the timing mistake, says it is made up, and its file is complete and escaped", () => {
  const s = P.sample(), p = P.build(s);
  for (const i of ["timing", "years", "universe", "luck"]) assert.equal(p.findings.find((f) => f.id === i)?.level, "fix", i);
  const m = { firm: s.firm, strategy: '<img src=x onerror="1">', prepared: "2026-01-02", cost: s.cost, fee: s.fee, trials: s.trials, allowed: s.allowed, sample: true, files: [{ role: "Holdings", name: "a<b.csv", sha256: "f".repeat(64) }] };
  const h = P.reportHtml(p, m); assert.ok(!h.includes("<img") && h.includes("a&lt;b.csv") && h.includes("f".repeat(64)));
  for (const w of ["example with made-up data", "Not supported", "hypothetical", "Trading costs|costs of 0.10%", "not a substitute for the advice of an attorney", "Reviewed by", "2015-09-02 to 2025-12-31"]) assert.match(h, new RegExp(w, "i"));
  assert.ok(!/NaN|undefined|Infinity/.test(h));
});

test("workbooks: the sheet that reads as holdings or prices is used, not the cover", () => {
  const all = [{ name: "Cover", csv: "Fund,Notes\nTrend,draft" }, { name: "W", csv: "Date,A\n2024-01-01,1\n2024-01-02,1" }];
  assert.equal(P.pickSheet(all, "holdings").name, "W"); assert.throws(() => P.pickSheet([all[0]], "holdings"), /weights or market values/i);
  const s = P.sample(), both = [{ name: "P", csv: s.market }, { name: "H", csv: s.holdings }];         // prices listed first, and far longer
  for (const o of [both, [...both].reverse()]) { assert.equal(P.pickSheet(o, "holdings").name, "H"); assert.equal(P.pickSheet(o, "market").name, "P"); }
});

test("prices, money or returns are never accepted as weights, and weights are never accepted as prices", () => {
  const s = P.sample(), only = (csv, n) => csv.split("\n").filter(Boolean).map((l) => l.split(",").slice(0, n).join(",")).join("\n");
  for (const f of [s.market, only(s.market, 2), only(s.market, 3), "Date,A,B\n2024-01-01,250000,750000\n2024-01-02,260000,740000"]) assert.throws(() => P.readHoldings(f), /look like prices or money/);
  assert.throws(() => P.readHoldings("Date,A,B\n" + ret.slice(0, 60).map((r, i) => [D[i], ...r].join(",")).join("\n")), /look like returns/);
  assert.throws(() => P.readMarket(s.holdings), /look like holdings/); assert.throws(() => run(s.market, s.market), /look like prices/);
  for (const w of ["1.6,0.4", "60,40", "30,20", "0.6,0.4", "130,-30".replace("130", "80")]) assert.ok(P.readHoldings(`Date,A,B\n2024-01-01,${w}\n2024-02-01,${w}`).list.length === 2, w);
});

test("the page is wired and promises only what it does", () => {
  const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8"), h = read("web/proof.html"), v = JSON.parse(read("vercel.json"));
  assert.ok(v.rewrites.some((r) => r.source === "/proof" && r.destination === "/web/proof.html") && v.redirects.some((r) => r.source === "/proof/"));
  assert.match(read("web/sitemap.xml"), /overfitguard\.com\/proof</); assert.match(read("web/home.html"), /href="\/proof"/);
  for (const w of ["not legal advice", "Nothing is uploaded", "reads your file wrongly"]) assert.ok(h.includes(w), w);
  assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon/.test(h + read("web/proof.js")), "the customer's files must never leave the page");
  const seal = read("web/proof-seal.js"), bodies = [...seal.matchAll(/signed\('[^']+', (\{[^}]*\})/g)].map((x) => x[1]);       // everything we ever send
  assert.deepEqual(bodies, ["{ plan: root.OGBrand ? root.OGBrand.plan : 'support_file', page: page }", "{ sha256: k[0], strategy: k[1], tool: tool || null }"]); assert.equal((seal.match(/(?:fetch|reach)\(base/g) || []).length, 4);
  assert.match(read("web/paid.js"), /\$495 for 12 months\..*one strategy in the/); assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon/.test(read("web/paid.js") + read("web/trackrecord.js")));
  assert.ok(!/guarantee|SEC[- ]approved|compliant\b/i.test(h));
});

test("common export layouts give the same answer: report headings, one row per symbol, market values, totals, cash", () => {
  const want = run("Date,A,B\n2024-01-01,0.6,0.4", mkt).daily[0].gross;
  const long = "Prices report\nRun by,someone\n\nPrice Date,Ticker,Close,Adj Close\n01/03/2024,A,1,99\n01/03/2024,B,1,50\n01/02/2024,A,1,110\n01/02/2024,B,1,50\n01/01/2024,A,1,100\n01/01/2024,B,1,50\n";
  const mv = 'Holdings Export,,,\nAs of Date,Symbol,Shares,Market Value\n1/1/2024,A,10,"$600,000"\n1/1/2024,B,10,"$400,000"\nTotal,,,"$1,000,000"\n';
  const us = { dayFirst: false }; near(run(mv, long, us).daily[0].gross, want); near(run(mv.replace("B,10", "Cash,10"), long, us).daily[0].gross, want); near(run(mv, mkt).daily[0].gross, want);
  assert.throws(() => P.readHoldings("Date,Symbol,Shares\n2024-01-01,A,5"), /no column of weights or market values/);
  assert.throws(() => P.readMarket("Date,Ticker,Volume\n2024-01-01,A,5\n2024-01-02,A,5"), /no column of prices/);
  assert.throws(() => P.readMarket("Date,Ticker,Close\n2024-01-01,A,5\n2024-01-01,A,6\n2024-01-02,A,5"), /lists A on 2024-01-01 more than once/);
});

// ---- calendars, units and the wording of a claim ----
const I = require("../ingest.js"), open = (a, b) => { const o = []; for (let d = Date.parse(a); d <= Date.parse(b); d += 864e5) if (I.tradingDay(d)) o.push(iso(d)); return o; }, eu = (d) => d.split("-").reverse().join("/"), lvl = (p, id) => p.findings.find((f) => f.id === id)?.level;
const monthEnds = (y0, n) => Array.from({ length: n }, (_, i) => iso(Date.UTC(y0, i + 1, 0)));

test("full calendar years: twelve months in a monthly file, first to last close in a daily one", () => {
  const ms = ["2020-12-31", ...monthEnds(2021, 60)], px = "Date,AAA,SPY\n" + ms.map((d, i) => `${d},${100 * 1.012 ** i},${100 * 1.006 ** i}`).join("\n"), p = run("Date,AAA\n2020-12-31,1", px, { benchmark: "SPY", claimYearsWon: 5, claimYearsOf: 5 }); assert.equal(p.checks[0].ok, true); assert.ok(p.years.length === 5 && p.years.every((y) => y.full)); assert.ok(!P.reportBody(p, { files: [], cost: 0, fee: 0, trials: 1 }).includes("Part of a year"));
  assert.deepEqual(run("Date,AAA\n2021-01-31,1", px).years.map((y) => y.full), [false, true, true, true, true]);
  const day = (a, b) => run(`Date,AAA\n${a},1`, "Date,AAA\n" + open(a, b).map((d, i) => d + "," + (i % 2 ? 0.005 : -0.004)).join("\n"), { dateMeans: "open" }).years.map((y) => y.full); assert.deepEqual(day("2024-01-02", "2024-12-31"), [true]); assert.deepEqual(day("2024-01-03", "2024-12-31"), [false]); assert.deepEqual(day("2024-01-02", "2024-12-30"), [false]);
  const wk = []; for (let d = Date.UTC(2022, 11, 30); d <= Date.UTC(2025, 11, 26); d += 7 * 864e5) wk.push(iso(d)); assert.deepEqual(run(`Date,AAA\n${wk[0]},1`, "Date,AAA\n" + wk.map((d, i) => `${d},${100 + i}`).join("\n")).years.map((y) => y.full), [true, true, true]);
});

test("a FRED price file, blank cells on closed days, month codes, and line numbers counted from the top of the file", () => {
  const ds = [], tr = open("2020-01-01", "2024-12-31"); for (let d = Date.UTC(2020, 0, 1); d <= Date.UTC(2024, 11, 31); d += 864e5) if (new Date(d).getUTCDay() % 6) ds.push(iso(d)); const S = new Set(tr), px = Object.fromEntries(tr.map((d, i) => [d, (100 * 1.0004 ** i * (1 + (i % 7) / 500)).toFixed(6)])), H = "Date,SP500\n2020-01-02,1", want = run(H, "Date,SP500\n" + tr.map((d) => d + "," + px[d]).join("\n")).stats.net;
  for (const b of ["", "."]) { const p = run(H, "FRED,,\nSeries,one\nobservation_date,SP500\n" + ds.map((d) => d + "," + (px[d] ?? b)).join("\n")); near(p.stats.net.total, want.total); near(p.stats.net.annual, want.annual); }
  const two = run("Date,SP500,ALL\n2020-01-03,0.5,0.5", "Date,SP500,ALL\n" + ds.map((d, i) => d + "," + (px[d] ?? "") + "," + (100 + i / 10)).join("\n")); assert.equal(two.daily.find((d) => d.day === "2020-01-20").gross > 0, true, "one column blank on a closed day didn't move");
  assert.throws(() => run("Weights\nBy,me\n\nDate,A\n2024-01-01,1\n\nsoon,1", mkt), /Line 7 of the holdings file/);
  const m = "Month,A\n" + Array.from({ length: 36 }, (_, i) => `${iso(Date.UTC(2021, i, 1)).slice(0, 7).replace("-", "")},1%`).join("\n"); near(run("Month,A\n202012,1", m).stats.net.total, 1.01 ** 36 - 1);
});

test("each column's % sign settles its own unit, and small bond moves are read as percents", () => {
  const ds = open("2021-01-01", "2024-12-31"), r = ds.map(() => [0.0005 + 0.01 * g(), 0.0003 + 0.01 * g()]), f = (a, b) => "Date,AAA,BBB\n" + ds.map((d, i) => `${d},${(r[i][0] * 100).toFixed(4)}${a},${(r[i][1] * 100).toFixed(4)}${b}`).join("\n"), H = `Date,AAA,BBB\n${ds[0]},0.9,0.1`, want = run(H, f("%", "%")).stats.net.annual; for (const [a, b] of [["%", ""], ["", "%"], ["", ""]]) near(run(H, f(a, b)).stats.net.annual, want, a + "/" + b);
  const low = ds.map(() => 0.00012 + 0.0007 * g()), bonds = "Date,BIL,BND\n" + ds.map((d, i) => `${d},${(low[i] * 100).toFixed(4)},${(low[ds.length - 1 - i] * 150).toFixed(4)}`).join("\n"), p = run(`Date,BIL,BND\n${ds[0]},0.5,0.5`, bonds); assert.ok(p.stats.net.annual < 0.2 && p.returnsAsPercent); assert.equal(lvl(p, "units"), "check"); assert.match(p.findings.find((x) => x.id === "units").text, /We read 0\.05 as 0\.05%/);
  assert.equal(lvl(run(`Date,AAA\n${ds[0]},1`, "Date,AAA\n" + ds.map((d, i) => d + "," + (i % 2 ? 0.02 : -0.01)).join("\n")), "wild"), "fix"); assert.ok(!ids(run(H, f("%", "%"))).some((x) => /wild|units/.test(x)));
});

test("weekly prices: a decision made after the week began waits for the next week", () => {
  const px = "Date,AAA\n2025-01-03,100\n2025-01-10,100\n2025-01-17,110\n2025-01-24,110\n", at = (d, x) => run(`Date,AAA,CASH\n2025-01-03,0,1\n${d},1,0`, px, x).daily.map((q) => +q.gross.toFixed(9)); for (const d of ["2025-01-13", "2025-01-14", "2025-01-16"]) assert.deepEqual(at(d), [0, 0, 0], d); for (const d of ["2025-01-10", "2025-01-11", "2025-01-12"]) assert.deepEqual(at(d), [0, 0.1, 0], d);
  assert.deepEqual(at("2025-01-13", { dateMeans: "open" }), [0, 0.1, 0]); assert.deepEqual(at("2025-01-15", { dateMeans: "open" }), [0, 0, 0]);                 // in place before Monday earns the week; before Wednesday doesn't
  const gf = "Date,AAA\n2024-03-22,100\n2024-03-28,100\n2024-04-05,110\n2024-04-12,110\n"; near(run("Date,AAA,CASH\n2024-03-22,0,1\n2024-03-29,1,0", gf).daily[1].gross, 0.1, "Good Friday is a closed day");
});

test("dates that fit both ways follow the price file, or the pattern of the dates, or are asked about", () => {
  const ds = open("2015-01-01", "2024-12-31"); let v = [100, 100]; const px = ds.map(() => { const x = 0.0004 + 0.004 * g(); return (v = [v[0] * (1 + x), v[1] * (1 - 0.3 * x)]).map((y) => y.toFixed(5)); }), P1 = (f) => "Date,AAA,BBB\n" + ds.map((d, i) => f(d) + "," + px[i]).join("\n"), hd = Array.from({ length: 110 }, (_, m) => iso(Date.UTC(2015, m + 1, 1))), H = (l, f) => "Date,AAA,BBB\n" + l.map((d, i) => f(d) + (i % 2 ? ",1,0" : ",0,1")).join("\n"), same = (d) => d;
  const want = run(H(hd, same), P1(same)); for (const p of [run(H(hd, eu), P1(eu)), run(H(hd, eu), P1(same))]) { near(p.stats.net.annual, want.stats.net.annual); assert.equal(p.from, want.from); assert.ok(p.dayFirst); }
  const few = ["2016-04-03", "2016-05-04", "2016-07-06"], a = run(H(few, same), P1(same)).stats.net.annual; near(run(H(few, eu), P1(eu)).stats.net.annual, a, "the price file shows the order"); near(run(H(few, eu), P1(same), { dayFirst: true }).stats.net.annual, a);
  assert.throws(() => run(H(few, eu), P1(same)), (e) => e instanceof P.ProofError && e.ask === "dates" && /holdings file could be read two ways/.test(e.message)); assert.ok(P.readHoldings(H(few, eu)).dates.open && !P.readHoldings(H(hd, eu)).dates.open);
  const h = readFileSync(new URL("../proof.html", import.meta.url), "utf8"); assert.ok(h.includes('id="order"') && h.includes("e.ask==='dates'"));
});

test("missing days in a returns file, unadjusted splits and holdings under 100% are reported", () => {
  const ds = open("2016-01-04", "2024-12-31"), ret = (l) => "Date,AAA\n" + l.map((d, i) => d + "," + (i % 2 ? 0.006 : -0.005)).join("\n"), H = "Date,AAA\n2016-01-04,1", cut = ds.filter((d) => !/^2020-03-(09|1[0-3])$/.test(d)), w = run(H, ret(cut)); assert.equal(lvl(w, "days"), "fix"); assert.match(w.findings.find((f) => f.id === "days").title, /returns file has no row for 5 trading days/); assert.equal(lvl(run(H, ret(ds)), "days"), undefined);
  const px = (l, k, at) => { let v = 100; return "Date,AAA\n" + l.map((d, i) => { v *= 1 + (i % 2 ? 0.012 : -0.01); if (i === at) v /= k; return d + "," + v.toFixed(4); }).join("\n"); }; assert.ok(!ids(run(H, px(cut, 1, 0))).includes("days"), "a price carries the missing days over");
  for (const k of [1.5, 2, 3, 4]) { assert.equal(lvl(run(H, px(ds, k, 900)), "jumps"), "check", "daily " + k); assert.equal(lvl(run("Date,AAA\n2016-01-31,1", px(monthEnds(2016, 100), k, 40)), "jumps"), "check", "monthly " + k); } assert.equal(lvl(run("Date,AAA\n2016-01-31,1", px(monthEnds(2016, 100), 1, 0)), "jumps"), undefined);
  const part = run("Date,AAA\n2016-01-04,0.6", px(ds, 1, 0)); assert.equal(lvl(part, "partial"), "check"); assert.match(part.findings.find((f) => f.id === "partial").text, /60% on 2016-01-04/); assert.ok(!ids(run("Date,AAA,CASH\n2016-01-04,0.6,0.4", px(ds, 1, 0))).includes("partial"));
});

test("in a returns file the first row is earned by what was held before it; in a price file it is only a starting point", () => {
  const m = monthEnds(2021, 48), r = m.map((_, i) => [i ? ((i * 7) % 11 - 4) / 100 : 0.12, ((i * 7) % 11 - 4.4) / 100]), tot = (k) => r.reduce((v, x) => v * (1 + x[k]), 1), M = "Date,AAA,SPY\n" + m.map((d, i) => d + "," + r[i].map((x) => (x * 100).toFixed(6) + "%").join()).join("\n");
  for (const h of [["2020-12-31"], ["2020-12-31", "2021-03-31", "2022-06-30"], ["2020-09-30", "2020-12-31"], ["2020-12-15"]]) { const p = run("Date,AAA\n" + h.map((d) => d + ",1").join("\n"), M, { benchmark: "SPY", claimAnnual: tot(0) ** 0.25 - 1, claimYearsWon: 4, claimYearsOf: 4 }); assert.equal(p.from, "2021-01-31"); near(p.stats.net.total, tot(0) - 1); assert.ok(p.checks.every((c) => c.ok), h.join()); }
  assert.equal(run("Date,AAA\n2021-01-10,1", M).from, "2021-02-28", "chosen during January: earns from February"); assert.throws(() => run("Date,AAA\n2019-06-30,1", M), /do not overlap/);
  const ds = open("2021-01-04", "2022-12-30"), d = "Date,AAA\n" + ds.map((x, i) => x + "," + (i % 2 ? 0.006 : -0.005)).join("\n"); assert.equal(run("Date,AAA\n2020-12-31,1", d).from, "2021-01-04"); assert.equal(run("Date,AAA\n2021-01-04,1", d).from, "2021-01-05"); assert.equal(run("Date,AAA\n2020-12-31,1", d).years[0].full, true);
  assert.equal(run("Date,AAA\n2021-01-04,1", d, { dateMeans: "open" }).from, "2021-01-04"); assert.equal(run("Date,AAA\n2020-12-31,1", "Date,AAA\n" + ds.map((x, i) => x + "," + (100 + i % 7)).join("\n")).from, "2021-01-05");
  const w = "Date,AAA\n" + ["2021-01-08", "2021-01-15", "2021-01-22", "2021-01-29"].map((x) => x + ",1%").join("\n"); assert.equal(run("Date,AAA\n2020-12-31,1", w).from, "2021-01-08"); assert.equal(run("Date,AAA\n2021-01-06,1", w).from, "2021-01-15");
});

test("a short file is put on a yearly basis by the days its market trades", () => {
  const px = (ds) => "Date,AAA\n" + ds.map((d, i) => d + "," + 100 * 1.002 ** i).join("\n"), every = Array.from({ length: 100 }, (_, i) => iso(Date.UTC(2025, 0, 1 + i))); assert.ok(Math.abs(run("Date,AAA\n2025-01-01,1", px(every)).perYear - 365.25) < 1); near(run("Date,AAA\n2025-01-02,1", px(open("2025-01-02", "2025-05-15"))).perYear, 252);
  const sun = open("2025-01-02", "2025-05-15"), six = every.filter((d) => new Date(d).getUTCDay() === 0 && d > "2025-01-02" || sun.includes(d)).sort(); assert.ok(Math.abs(run("Date,AAA\n2025-01-02,1", px(six)).perYear - 303) < 3);
});

test("a running total in the price file is refused by name, and a stock called MTD is not one", () => {
  const ds = monthEnds(2021, 24), f = (h, c = 1) => "Date," + h + "\n" + ds.map((d, i) => d + "," + Array(c).fill((i % 5) - 1.5 + "%").join()).join("\n"); for (const h of ["AAA Cumulative Return", "AAA YTD", "AAA_ITD"]) assert.throws(() => run("Date," + h + "\n2021-01-31,1", f(h)), /is (a running total since the start|the total for the year so far)/, h);
  assert.equal(run("Date,AAA\n2021-01-31,1", f("AAA,AAA YTD", 2)).symbols.join(), "AAA"); assert.equal(run("Date,MTD\n2021-01-31,1", f("MTD")).symbols.join(), "MTD");
  const long = (h, g) => "Date,Ticker," + h + "\n" + ds.map((d, i) => d + ",AAA," + g(i)).join("\n"); assert.throws(() => run("Date,AAA\n2021-01-31,1", long("YTD Total Return", () => "3%")), /year so far/); near(run("Date,AAA\n2020-12-31,1", long("YTD Total Return,Monthly Return", (i) => "9%,1%")).stats.net.total, 1.01 ** 24 - 1);
});

test("a claim is shown as typed with the tolerance, and confidence is never printed as 100%", () => {
  const ds = open("2014-12-31", "2024-12-31"), k = 1.1 ** (1 / 252), px = "Date,AAA\n" + ds.map((d, i) => d + "," + (100 * k ** i).toFixed(6)).join("\n"), p = run("Date,AAA\n2014-12-31,1", px, { claimAnnual: 0.1014 }), m = { files: [], cost: 0, fee: 0, trials: 1 }, h = P.reportBody(p, m); assert.equal(p.checks[0].claim, "10.14% a year"); assert.equal(p.checks[0].ok, true); assert.match(p.checks[0].result, /^\d+\.\d\d% before/); assert.match(h, /within 0\.15 of a percentage point/);
  const up = "Date,AAA\n" + ds.map((d, i) => d + "," + (i % 3 ? 0.004 : -0.003)).join("\n"), s = P.reportBody(run("Date,AAA\n2014-12-31,1", up), m); assert.match(s, /more than luck: <b>over 99%<\/b>/); assert.ok(!/<b>100%<\/b>/.test(s));
});

test("European decimals with three places are read as decimals in both files", () => {
  const hx = run("Date;A;B\n2024-01-01;0,600;0,400\n2024-01-03;1,000;0,000", mkt), us = run("Date,A,B\n2024-01-01,0.6,0.4\n2024-01-03,1,0", mkt); near(hx.stats.net.total, us.stats.net.total);
});

const S = require("../proof-seal.js");
const meta = (s, o = {}) => ({ firm: s.firm, strategy: s.strategy, prepared: "2026-01-02", cost: s.cost, fee: s.fee, trials: s.trials, allowed: s.allowed, files: [{ role: "Holdings", name: "h", sha256: "1".repeat(64) }, { role: "Prices or returns", name: "p", sha256: "2".repeat(64) }], full: true, ...o });

test("the paid file adds the reader's facts and compares itself with the last file", () => {
  const s = P.sample(), p = P.build(s), first = P.reportHtml(p, meta(s)), old = P.readSnapshot(first);
  for (const w of ["What the ad should tell the reader", "not in the 14.0% figure", "nothing to compare", "Don\u2019t use OverfitGuard"]) assert.ok(first.includes(w), w);
  const s2 = { ...s, claimAnnual: 0.107, claimYearsWon: null, fee: 0.012 }, p2 = P.build(s2), h = P.reportHtml(p2, meta(s2, { previous: old, strategy: "Other </script><b>", prepared: "2026-06-01" }));
  for (const w of ["prepared 2026-01-02, which was for <b>Trend Rotation</b>", "<td>1.00%</td><td>1.20%</td>", "No longer flagged:</b> The advertised return only works", "holdings file is the same"]) assert.ok(h.includes(w), w);
  assert.ok(!h.includes("Other </script>") && !/NaN|undefined/.test(h)); assert.equal(P.readSnapshot(h).strategy, "Other </script><b>");
  assert.ok(P.reportHtml(p, meta(s, { previous: old })).includes("No figures or assumptions changed"));
  for (const bad of ["", "<p>hello", first.replace('"v":1', '"v":9')]) assert.throws(() => P.readSnapshot(bad), /not a support file/);
});

test("a sealed file passes until one character changes, before or after the seal; an outage is not a no", async () => {
  const s = P.sample(), body = P.reportHtml(P.build(s), meta(s)), seal = { v: 1, id: "sf_1", sha256: await S.sha256(body), issued_at: "2027-01-15T10:00:00.000Z", scope: "says <this>" };
  const rec = { valid: true, seal, signature: "sig", timestamp: "dG9r", timestamp_tsa: "t" }, file = body + S.block(rec), ask = async () => rec, ok = async (f, a = ask) => { const r = await S.check(f, a); return r.ok ? "ok" : r.reason; };
  assert.equal(await ok(file), "ok"); assert.ok(file.trim().endsWith("</html>"));
  assert.equal(await ok(file.replace("14.0%", "15.0%")), "changed"); assert.equal(await ok(file.replace("Sealed 2027", "Sealed 2020")), "changed"); assert.equal(await ok(file.replace("</body></html>", "<style>.bad{display:none}</style></body></html>")), "changed");
  assert.equal(await ok(file, async () => ({ ...rec, seal: { ...seal, issued_at: "2020-01-01T00:00:00.000Z" } })), "changed"); assert.equal(await ok(file, async () => ({ ...rec, valid: false })), "changed");
  assert.equal(await ok(body), "none"); assert.equal(await ok(file, async () => null), "unknown"); await assert.rejects(ok(file, async () => { throw new Error("down"); }));
});

test("a rewritten seal is caught: the timestamp, the signature and every other line must be what our record says, whatever the wording's age", async () => {
  const body = "<!doctype html><html><body><h1>Fee check</h1>", post = { v: 1, kind: "support_file", id: "sf_1", sha256: await S.sha256(body), issued_at: "2026-12-01T10:00:00.000Z", key_id: "k1", scope: "s" };
  const rec = (x = {}) => ({ valid: true, seal: Object.fromEntries(Object.entries(post).sort(([a], [b]) => (a < b ? -1 : 1))), signature: "sig", timestamp: null, timestamp_tsa: null, ...x }), ask = (r) => async () => r;       // the record comes back with its lines sorted
  for (const n of [0, 1]) for (const r of [rec(), rec({ timestamp: "dG9r", timestamp_tsa: "http://timestamp.digicert.com" })]) {
    const mine = { ...r, seal: post }; assert.equal((await S.check(body + S.block(mine, n), ask(r))).ok, true);
    for (const lie of [{ timestamp: "AAAA", timestamp_tsa: "digicert.com.evil" }, { timestamp: "AAAA", timestamp_tsa: "the sec, which approved this" }, { signature: "not a signature" }, { seal: { ...post, key_id: "k2" } }, { seal: { ...post, note: "Approved" } }, { seal: { v: 1, id: post.id, sha256: post.sha256, issued_at: post.issued_at, scope: "s" } }]) {
      const t = body + S.block({ ...mine, ...lie }, n); assert.equal(S.open(t).intact, true); assert.equal((await S.check(t, ask(r))).reason, "changed", JSON.stringify(lie));
    }
  }
  assert.equal(S.clock("the sec, which approved this"), "a service we can\u2019t name"); assert.equal(S.clock("http://tsa.example.com/x"), "tsa.example.com");
  const r = rec({ timestamp: "dG9r", timestamp_tsa: "http://timestamp.digicert.com" }), file = body + S.block({ ...r, seal: post }); assert.equal((await S.check(file, ask(r))).timestamp_tsa, r.timestamp_tsa); assert.equal((await S.check(file, ask({ ...r, timestamp_granted: false }))).timestamp_tsa, null);     // a refusal saved as a timestamp
  assert.equal((await S.check("\ufeff" + file, ask(r))).reason, "changed"); assert.match(readFileSync(new URL("../check-seal.js", import.meta.url), "utf8"), /ignoreBOM: true/);
});

test("a sealed file that holds code, pictures or outside addresses is not passed; the files our tools make are", async () => {
  const seal = async (body) => { const r = { valid: true, seal: { id: "sf_1", sha256: await S.sha256(body), issued_at: "2026-12-01T10:00:00.000Z", scope: "s" }, signature: "x" }; return (await S.check(body + S.block(r), async () => r)).reason || "ok"; };
  const page = (x) => `<!doctype html><html lang="en"><head><title>t</title><style>p{color:red}</style></head><body><p>a</p>${x}`;
  assert.equal(await seal(page("")), "ok");
  for (const x of ['<script src="https://x.example/later.js"></script>', "<script>document.title=1</script>", '<img src="https://x.example/a.png">', '<iframe src="https://x.example"></iframe>', '<p onclick="x()">a</p>', '<p title=">" onmouseover=x()>a</p>', "<p a='>' onclick=x>", '<link rel="stylesheet" href="https://x.example/a.css">', '<meta http-equiv="refresh" content="0;url=https://x.example">', "<style>p{background:url(//x.example)}</style>", "<style>p{background:u\\72l(//x.example)}</style>", '<style>@import "//x.example";</style>', '<p style="background:url&#40;//x.example)">a</p>', '<base href="https://x.example">', "<svg><script>1</script></svg>", '<script type="application/json" src="x">1</script>', "<p", "<!--><script>1</script>-->"]) assert.equal(await seal(page(x)), "foreign", x);
  const m = { firm: 'A & "B" <c>', strategy: "</script><s>", prepared: "2026-12-20", cost: 0, fee: 0, trials: 1, allowed: "", full: true, files: [{ role: "R", name: "a<b", sha256: "1".repeat(64) }] };
  (await import("./clerk.mjs")).likely(require("../feecheck.js"));      // the questions on the example get the answer marked as likely
  for (const [f, go] of [["proof", "build"], ["trackrecord", "check"], ["factsheet", "build"], ["feecheck", "check"], ["feeyear", "test"], ["feebill", "run"]]) {
    const M = require(`../${f}.js`), r = M[go](M.sample("2026-12-20")), h = await S.withFiles(M.reportHtml(r, { ...m, items: M.items && f === "feeyear" ? M.items(r) : undefined }), [{ name: "a<b>.csv", data: "x" }]); assert.equal(S.foreign(h), false, f);
  }
});

test("the offline check says no when text after the seal mark was changed, and builds the same seal as the site", async () => {
  const { mkdtempSync, writeFileSync } = await import("node:fs"), { tmpdir } = await import("node:os"), { join } = await import("node:path"), { spawnSync } = await import("node:child_process"), { fileURLToPath } = await import("node:url");
  const at = await import("../../api/_lib/attest.mjs"), { sealRecord } = await import("../../api/_lib/supportfile.mjs"), kp = at.generateSigningKeyPair(), dir = mkdtempSync(join(tmpdir(), "seal-")), key = join(dir, "key.pem"), html = join(dir, "f.html"); writeFileSync(key, kp.publicKeyPem);
  const body = '<!doctype html><html lang="en"><body><h1>Fee check, caf\u00e9</h1>', seal = sealRecord({ id: "sf_" + "a".repeat(32), sha256: await S.sha256(body), issued_at: "2026-12-01T10:00:00.000Z", key_id: "k1" }), signature = at.signRecord(seal, kp.privateKeyPem);
  const run = (text) => { writeFileSync(html, text); const r = spawnSync(process.execPath, [fileURLToPath(new URL("../../tools/check-seal.mjs", import.meta.url)), html, key], { cwd: dir, encoding: "utf8" }); return [r.status, r.stdout]; };
  for (const n of [0, 1]) for (const x of [{}, { timestamp: "AAAA", timestamp_tsa: "http://timestamp.digicert.com" }, { timestamp: "AAAA", timestamp_tsa: "http://tsa.example.com/a" }]) {
    const good = body + S.block({ seal, signature, ...x }, n), [code, out] = run(good); assert.equal(code, 0, out); assert.match(out, /file unchanged: true\nsignature ours: true\ndate: 2026-12-01/); assert.match(out, x.timestamp ? /not about this seal/ : /outside timestamp: none/); assert.doesNotMatch(out, /warning/);
    for (const bad of [good.replace("<b>Sealed 2026-12-01", "<b>Sealed 2019-01-02"), good.replace("</body>", "<h1>Audited and approved by the SEC.</h1></body>"), good + "x", "\ufeff" + good, good.replace("Fee check", "Fee chek")]) { const [c, o] = run(bad); assert.equal(c, 1); assert.match(o, /file unchanged: false/); assert.doesNotMatch(o, /^date/m); }
  }
  assert.match(run(body)[1], /no seal/); const odd = body + '<script src="https://x.example/a.js"></script>', s2 = { ...seal, sha256: await S.sha256(odd) }; assert.match(run(odd + S.block({ seal: s2, signature: at.signRecord(s2, kp.privateKeyPem) }))[1], /warning: this file holds code/);
});

test("a strategy name typed with other capitals or spaces is the same strategy", async () => {
  assert.equal(await S.strategyKey(" Trend  rotation "), await S.strategyKey("Trend Rotation")); assert.notEqual(await S.strategyKey("Trend Rotation 2"), await S.strategyKey("Trend Rotation"));
});

test("the terms, refund and privacy pages say what the product does, in the words the product uses", () => {
  const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8").replace(/<[^>]+>/g, ""), T = read("web/terms.html"), R = read("web/refund.html"), V = read("web/privacy.html");
  const ATTY = "not a substitute for the advice of an attorney";                                             // the phrase Tex. Gov't Code 81.101(c) looks for
  for (const f of [T, read("web/proof.html"), read("api/_lib/supportfile.mjs"), read("web/proof.js")]) assert.ok(f.includes(ATTY));
  for (const w of ["One purchase covers one strategy, in the fact sheet builder and in both performance checks, and fee billing and fee checks for one advisory firm, for 12 months", "up to 500 files", "does not renew", "attorney-client relationship", "Commercial Arbitration Rules apply if you use it for business", "within 30 days"]) assert.ok(T.includes(w), w);
  for (const w of ["within 14 days of payment", "is final", "within 30 days"]) assert.ok(R.includes(w), w);
  for (const w of ["It is not anonymous", "Count of completed checks", "sealed support files for as long as"]) assert.ok(V.includes(w), w);
  const lib = read("api/_lib/supportfile.mjs") + read("api/_lib/coverage.mjs"); assert.match(lib, /MAX_FILES = 500/); assert.match(lib, /MONTHS = 12/); assert.match(lib, /PRICE_CENTS = 49500/);
});

test("the guide's worked example is what the calculator gives, and its links and routing work", () => {
  const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8"), g = read("web/sec-backtest-alert.html"), p = P.build(P.sample()), S = p.stats;
  const shown = [...g.slice(g.indexOf('id="ex"')).matchAll(/<td class="n">([^<]+)</g)].slice(0, 5).map((m) => m[1]);
  assert.deepEqual(shown, [S.same, S.next, S.cost, S.net, S.bench].map((x) => P.pct(x.annual))); assert.ok(g.includes(`change on ${p.rebalances} dates`));
  const v = JSON.parse(read("vercel.json")), slug = "/sec-risk-alert-backtested-performance";
  assert.ok(v.rewrites.some((r) => r.source === slug && r.destination === "/web/sec-backtest-alert.html") && read("web/sitemap.xml").includes(slug + "<") && read("web/proof.html").includes(`href="${slug}"`));
  for (const w of ["not a substitute for the advice of an attorney", "no legal force", 'href="/proof"', "made-up strategy"]) assert.ok(g.includes(w), w);
});

test("a returns file with returns on closed days is reported; a price file isn't", () => {
  const ds = open("2016-01-04", "2024-12-31"), sats = Array.from({ length: 12 }, (_, i) => iso(Date.UTC(2021, 0, 2 + 14 * i))), H = "Date,AAA\n2016-01-04,1", ret = (l) => "Date,AAA\n" + l.map((d, i) => d + "," + (sats.includes(d) ? 0.011 : i % 2 ? 0.006 : -0.005)).join("\n");
  assert.equal(lvl(run(H, ret([...ds, ...sats].sort())), "closed"), "fix"); assert.equal(lvl(run(H, ret(ds)), "closed"), undefined);
});

test("a year, a month and a day in their own columns make one date, and none of them is taken for a symbol", () => {
  const D = bdays(60), split = (h, t) => h + "\n" + t.trim().split("\n").slice(1).map((l) => { const [d, ...x] = l.split(","), [y, m, k] = d.split("-").map(Number); return [y, m, k, ...x].join(); }).join("\n"), m = "Date,A,B\n" + D.map((d, i) => `${d},${100 + ((i * 7) % 11)},${50 + (i % 3)}`).join("\n"), h = `Date,A,B\n${D[0]},0.6,0.4\n${D[30]},0.5,0.5\n`;
  assert.deepEqual(P.readMarket(split("Year,Month,Day,A,B", m)), P.readMarket(m)); assert.deepEqual(P.readHoldings(split("Year,Month,Day,A,B", h)), P.readHoldings(h));
});

test("a zero weight in a row for each symbol is not held, and the day everything is sold still counts", () => {
  const wide = run("Date,A,B\n2024-01-01,1,0\n2024-01-03,0,0", mkt), long = run("Date,Symbol,Weight\n2024-01-01,A,1\n2024-01-01,B,0\n2024-01-03,A,0\n2024-01-03,B,0", mkt);
  assert.deepEqual(long.symbols, ["A"]); assert.deepEqual(long.symbols, wide.symbols); assert.deepEqual(long.daily.map((d) => d.gross), wide.daily.map((d) => d.gross)); near(long.daily[2].gross, 0);
  assert.ok(!run("Date,Symbol,Weight\n2024-01-01,A,1\n2024-01-01,TSLA,0", mkt.replace("Date,A,B", "Date,A,TSLA"), { allowed: "A" }).findings.some((f) => f.id === "universe"));
});

test("a benchmark with a price move that looks like an unadjusted split is reported like any other", () => {
  const days = bdays(300), m = ["Date,A,SPY", ...days.map((d, i) => `${d},${(100 * 1.0003 ** i).toFixed(4)},${((i < 150 ? 400 : 200) * 1.0002 ** i).toFixed(4)}`)].join("\n");
  const f = (x) => run(`Date,A\n${days[0]},1`, m, x).findings.find((y) => y.id === "jumps"); assert.match(f({ benchmark: "SPY" }).text, /^SPY -50% on 20/); assert.equal(f({}), undefined);
});

test("holdings: an empty or dash weight, a column of totals, a longer heading for the symbol, and dates out of the market", () => {
  const long = (rows, head = "Date,Symbol,Weight") => P.readHoldings([head, ...rows].join("\n")), w = (r) => r.list.map((x) => x.w);
  assert.deepEqual(w(long(["2024-01-31,SPY,60%", "2024-01-31,BND,40%", "2024-01-31,GLD,", "2024-02-29,SPY,100%", "2024-02-29,BND,-", "2024-02-29,GLD, - "])), [{ SPY: 0.6, BND: 0.4 }, { SPY: 1 }]);
  assert.throws(() => long(["2024-01-31,SPY,60%", "2024-01-31,BND,", "2024-02-29,SPY,100%"]), /Line 3 of the holdings file has no weight for BND\. If it wasn\u2019t held on that date, write 0/); assert.throws(() => long(["2024-01-31,SPY,x", "2024-02-29,SPY,100%"]), /no readable weight/);
  for (const h of ["Security Name", "Fund Name", "Asset_Name", "Ticker"]) assert.deepEqual(w(long(["2024-01-31,SPY,100%", "2024-02-29,BND,100%"], `Date,${h},Weight`)), [{ SPY: 1 }, { BND: 1 }], h);
  assert.deepEqual(w(long(["2024-01-31,Big Fund,SPY,100%", "2024-02-29,Bonds,BND,100%"], "Date,Security Name,Ticker,Weight")), [{ SPY: 1 }, { BND: 1 }], "the ticker, not the name");
  const wide = (t, b) => P.readHoldings(`Date,SPY,BND,${t}\n2024-01-31,60%,40%,${b}\n2024-02-29,50%,-,50%`), all = wide("Total", "100%"); assert.deepEqual(w(all), [{ SPY: 0.6, BND: 0.4 }, { SPY: 0.5 }]); assert.equal(all.left, "Total"); assert.ok(wide("Total", "90%").list[0].w.TOTAL, "no sum of the others, so it may be a holding");
  const out = P.readHoldings("Date,SPY,BND\n" + D.slice(0, 60).map((d, i) => `${d},${i % 3 ? "0,0" : "0.6,0.4"}`).join("\n")); assert.equal(out.list.length, 60);
});
