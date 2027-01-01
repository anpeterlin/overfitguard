// The fact sheet builder: hand-worked combined returns, a second calculation written separately, layout limits, the PDF and the record.
// Run: node --test web/_parity/check_factsheet.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url), S = require("../factsheet.js"), C = require("../composite.js"), D = require("../sheetdraw.js"), T = require("../trackrecord.js"), P = require("../proof.js");
const near = (a, b, m, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${m || ""} ${a} vs ${b}`);
const me = (y, m) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
const months = (y0, n, f, head = "Month,Gross") => head + "\n" + Array.from({ length: n }, (_, i) => me(y0, i + 1) + "," + f(i)).join("\n") + "\n";
const base = { today: "2026-12-24", asOf: "2026-09-30", firm: "Firm A", strategy: "Core", about: "It owns shares.", risks: "Shares can fall.", dividends: "yes", cover: "all", fee: 0.01, feeKind: "paid" };
const go = (x) => S.build({ ...base, ...x }), ids = (s, l = "fix") => s.findings.filter((f) => f.level === l).map((f) => f.id);
const stops = (f, re) => assert.throws(f, (e) => e instanceof P.ProofError && re.test(e.message), String(re));
const CP = { 0x80: "\u20ac", 0x85: "\u2026", 0x91: "\u2018", 0x92: "\u2019", 0x93: "\u201c", 0x94: "\u201d", 0x95: "\u2022", 0x96: "\u2013", 0x97: "\u2014", 0x99: "\u2122" };   // spelled out: some Node versions decode this alphabet wrongly
const words = (pdf) => [...Buffer.from(pdf).toString("latin1").matchAll(/<([0-9a-f]+)> Tj/g)].map((m) => [...Buffer.from(m[1], "hex")].map((b) => CP[b] || String.fromCharCode(b)).join(""));

test("accounts combined by hand: joining, leaving, money moved, fees and weights", () => {
  const c = C.build(["Month,Account,Value,Flow,Fee",
    "2026-01-31,A,1000,0,0", "2026-02-28,A,1100,0,10", "2026-03-31,A,1210,0,0", "2026-04-30,A,1210,0,0",
    "2026-02-28,B,3000,3000,0", "2026-03-31,B,3300,200,0", "2026-04-30,B,0,-3300,0"].join("\n"));
  assert.deepEqual(c.rows.map((r) => [r.m, r.n]), [["2026-02", 1], ["2026-03", 2], ["2026-04", 1]]);        // B counts only in March, its one full month
  near(c.rows[0].net, 0.1); near(c.rows[0].gross, 0.11);                                                    // the 10 fee is added back before fees
  near(c.rows[1].net, (110 + 100) / (1100 + 3000 + 100)); near(c.rows[2].net, 0); assert.equal(c.rows[2].end, 1210);
  assert.deepEqual(c.members.map((m) => [m.id, m.from, m.to, m.count, m.closed]), [["A", "2026-02", "2026-04", 3, false], ["B", "2026-03", "2026-03", 1, true]]);
  // separate columns for money in and out give the same answer, and quarters work
  const two = C.build("Date,Account Number,Ending Market Value,Contributions,Withdrawals\n3/31/2026,1,100,,\n6/30/2026,1,110,20,(20)\n9/30/2026,1,121,0,0\n"); near(two.rows[0].net ?? two.rows[0].gross, 0.1); assert.equal(two.unit, "quarter"); assert.equal(two.R.ppy, 4);
});

test("a second calculation, written separately, agrees on 200 random firms", () => {
  let seed = 9; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  for (let k = 0; k < 200; k++) {
    const n = 1 + Math.floor(rnd() * 8), M = 24 + Math.floor(rnd() * 24), start = 2026 * 12 + 8 - M, rows = [], acc = [];
    for (let i = 0; i < n; i++) { const s = i ? Math.floor(rnd() * M * 0.6) : 0, e = i && rnd() < 0.3 ? s + 3 + Math.floor(rnd() * 6) : M, a = []; let v = 1e5 + rnd() * 1e6; for (let m = s; m <= Math.min(e, M); m++) { const f = m === s ? v : rnd() < 0.2 ? (rnd() - 0.4) * v * 0.3 : 0, fee = m === s ? 0 : v * 0.0008; if (m > s) v = v * (1 + (rnd() - 0.48) * 0.08) + f - fee; a.push([m, +v.toFixed(2), +f.toFixed(2), +fee.toFixed(2)]); } acc.push(a); a.forEach((r) => rows.push([me(0, start + r[0] + 1), i, ...r.slice(1)].join(","))); }
    const c = C.build("Date,Account,Value,Flow,Fee\n" + rows.sort(() => rnd() - 0.5).join("\n"));
    for (let m = 1; m <= M; m++) { let d = 0, g = 0, fee = 0, cnt = 0; for (const a of acc) { const p = a.find((r) => r[0] === m - 1), q = a.find((r) => r[0] === m); if (!p || !q) continue; cnt++; d += p[1] + q[2] / 2; g += q[1] - p[1] - q[2]; fee += q[3]; } const r = c.rows[m - 1]; assert.equal(r.n, cnt); near(r.net, g / d); near(r.gross, (g + fee) / d); }
  }
});

test("the periods agree with the track record check, and with sums done by hand", () => {
  const r = months(2014, 153, (i) => ((i * 7) % 11 - 4) / 2 + "%"), s = go({ returns: r }), f = T.check({ returns: r, today: base.today, asOf: base.asOf, kind: "accounts", fee: 0.01, ad: { net: { 1: 0 } } }).at.rows;
  for (const k of ["1", "5", "10", "life"]) for (const g of ["gross", "net"]) near(s.per[k][g], f[k][g], k);
  const x = go({ returns: months(2014, 153, (i) => (i >= 150 ? "2%" : i >= 144 ? "1%" : "0%")) }); near(x.per.q.gross, 1.02 ** 3 - 1); near(x.per.ytd.gross, 1.01 ** 6 * 1.02 ** 3 - 1); near(x.per["3"].gross, (1 + x.per.ytd.gross) ** (1 / 3) - 1);
  assert.deepEqual(x.years.map((y) => y.year).slice(0, 2), ["2025", "2024"]); assert.equal(x.years.length, 12);
  const y = go({ returns: months(2025, 21, () => "1%") }); assert.deepEqual(Object.keys(y.per).sort(), ["1", "life", "q", "ytd"]); near(y.per.life.gross, 1.01 ** 12 - 1); near(go({ returns: months(2026, 9, () => "1%") }).per.life.gross, 1.01 ** 9 - 1);
  // volatility and the largest fall
  const v = go({ returns: months(2020, 81, (i) => (i % 2 ? "2%" : "-1%"), "Month,Net") }), n = 81, mean = (40 * 0.02 - 41 * 0.01) / n, sd = Math.sqrt((40 * (0.02 - mean) ** 2 + 41 * (-0.01 - mean) ** 2) / (n - 1) * 12); near(v.risk.net.vol, sd); near(v.risk.net.fall, -0.01); assert.equal(v.R.gross, null);
});

test("the sheet can't run to an old date, and January is allowed for", () => {
  const r = months(2014, 153, () => "1%"); assert.equal(S.endings(r, "2026-12-24").pick, "2026-09-30"); assert.equal(S.endings(r, "2026-12-24").dates.at(-1), "2025-12-31");
  stops(() => S.endings(months(2014, 143, () => "1%"), "2026-12-24"), /figures to at least December 31, 2025/); stops(() => S.endings(r, "2027-02-01"), /December 31, 2026/);
  const j = go({ returns: r, today: "2027-01-10" }); assert.ok(ids(j, "check").includes("january")); stops(() => go({ returns: r, asOf: "2024-12-31" }), /Choose the date/);
});

test("fees: the higher of the two is always taken out, and impossible files stop", () => {
  const two = (fee) => months(2014, 153, () => `1%,${(1 - fee * 100 / 12 / 1.01).toFixed(6)}%`, "Month,Gross,Net"), y = 1.01 ** 12 - 1;
  const real = go({ returns: two(0.0101) }); assert.equal(real.basis, "actual"); assert.match(S.notes(real)[1][1], /take out the advisory fees clients paid\. The highest fee is 1\.00% a year/);
  const low = go({ returns: two(0.005) }); assert.equal(low.basis, "model"); near(low.per["10"].net, (1 + y) * 0.99 - 1); assert.match(S.notes(low)[1][1], /take out 1\.00% a year, the highest fee/);
  stops(() => go({ returns: two(-0.01) }), /higher than returns before fees/); stops(() => go({ returns: two(0.01), fee: NaN }), /highest yearly fee/);
});

test("composite spreadsheets that list accounts and assets are read as returns, and asset growth is never a return", () => {
  const r = (i) => [(i % 5) - 1.7, (i % 5) - 1.8].map((x) => x.toFixed(2) + "%").join(), f = (h, c) => "Period End,Gross,Net," + h + "\n" + Array.from({ length: 144 }, (_, i) => me(2014, i + 1) + "," + r(i) + "," + c(i)).join("\n"), y = f("Note", () => "x"), want = go({ ...{ asOf: "2025-12-31" }, returns: y }).per["1"];
  for (const h of ["Accounts,Assets", "# of Accounts,Composite Assets", "Number of Accounts,Composite Assets ($M)", "No. of Portfolios,Total Assets", "Accounts,AUM", "Number of Accounts,Total Firm Assets", "Client Count,Ending Market Value", "Accounts,Assets,Flow"]) { const t = f(h, (i) => "30," + Math.round(12e6 * 1.02 ** i) + (h.includes("Flow") ? ",0" : "")), s = go({ asOf: "2025-12-31", returns: t }); assert.equal(s.comp, null, h); near(s.per["1"].gross, want.gross, h); near(s.per["1"].net, want.net, h); }
  const sum = "Month,Accounts,Assets,Flow\n" + Array.from({ length: 24 }, (_, i) => `${me(2025, i + 1)},30,${Math.round(12e6 * 1.02 ** i)},0`).join("\n"); let e; try { go({ returns: sum }); } catch (x) { e = x; } assert.match(e.message, /one row for each date and says how many accounts/); assert.ok(e.grid.roles.find((q) => q.key === "account" && !q.need), "the panel offers “Not in this file”");
  const two = "Month,Account,Value,Flow\n" + Array.from({ length: 48 }, (_, i) => ["A", "B"].map((a) => `${me(2023, i + 1)},${a},${i < 20 ? 100 : 130},0`).join("\n")).join("\n"); stops(() => go({ asOf: "2025-12-31", returns: two }), /Every Flow in your file is 0, yet account A changed by 30%/); assert.equal(S.still(S.source(two, {}).comp, {})[0].must, true); assert.deepEqual(S.still(S.source(two, {}).comp, { flow: "yes" }), []); assert.ok(go({ asOf: "2025-12-31", returns: two, read: { flow: "yes" } }).per["1"]);
});

test("one account with money in or out is an accounts file, and strategy names in a heading don't hide its returns", () => {
  const x = { asOf: "2025-12-31" }; for (const h of ["Net Additions", "Net Activity", "Net Investment", "Net Money In", "Net Adds", "Net New Money", "Net Flow"]) { let v = 1e6; const t = `Date,Account,Ending Value,${h},Fee\n` + Array.from({ length: 144 }, (_, i) => `${me(2014, i + 1)},A1,${(v *= 1.005).toFixed(4)},${i % 40 ? 0 : 0.01},0`).join("\n"), s = go({ ...x, returns: t }); assert.ok(s.comp, h); near(s.per["1"].gross, 1.005 ** 12 - 1, h, 1e-6); }
  const r = (i) => (((i * 7) % 11) - 4) / 5, want = Array.from({ length: 12 }, (_, i) => r(132 + i)).reduce((v, y) => v * (1 + y / 100), 1) - 1; for (const n of ["Dividend Growth", "Equity Income", "Asset Allocation", "Multi-Asset", "Cash Management", "New Horizons", "Investment Grade", "Core"]) for (const [g, k] of [["Gross", "Net"], ["(Gross)", "(Net)"], ["Gross of Fees", "Net of Fees"], ["- Gross Return", "- Net Return"]]) { const t = `Date,${n} ${g},${n} ${k},S&P 500 Index\n` + Array.from({ length: 144 }, (_, i) => `${me(2014, i + 1)},${r(i).toFixed(3)}%,${(r(i) - 0.08).toFixed(3)}%,1%`).join("\n"), m = S.source(t, {}).grid.map; assert.deepEqual([m.gross, m.net, m.bench], [1, 2, 3], n + " " + g); near(go({ ...x, returns: t, benchName: "S&P 500" }).per["1"].gross, want, n); }
  for (const h of ["Total Assets Net", "Net Assets", "Dividend Income, Net", "Net Flows", "Net Shares"]) assert.equal(S.source(`Date,Gross,Net,"${h}"\n` + Array.from({ length: 24 }, (_, i) => `${me(2024, i + 1)},1%,0.9%,5000`).join("\n"), {}).grid.open.length, 0, h);
});

test("when two columns could fill one role, nothing is shown until the person chooses, and a rolling return is never our guess", () => {
  const x = { asOf: "2025-12-31" }, m = (i) => ((i * 7) % 11 - 4) / 5, f = (h, c) => "Date," + h + "\n" + Array.from({ length: 144 }, (_, i) => me(2014, i + 1) + "," + c(i).map((v) => v.toFixed(4) + "%").join()).join("\n"), want = Array.from({ length: 12 }, (_, i) => m(132 + i)).reduce((v, r) => v * (1 + r / 100), 1) - 1;
  for (const [h, j, c] of [["3 Month Net,1 Month Net,1 Year Net", 2, (i) => [m(i) * 3, m(i), m(i) * 8]], ["Net 3Y Ann,Net", 2, (i) => [m(i) * 3, m(i)]], ["Net 12m,Net Monthly", 2, (i) => [m(i) * 8, m(i)]], ["Net (Institutional),Net (Retail)", 1, (i) => [m(i), m(i) - 0.1]], ["Gross,Net,Net after tax", 2, (i) => [m(i) + 0.1, m(i), m(i) - 0.1]]]) {
    const t = f(h, c), M = S.mainTable, g = S.source(t, {}).grid, l = M.columns(g), at = l.filter((q) => q.use === null); assert.ok(at.length > 1 && at.some((q) => q.j === j), h); assert.equal(g.map.net, j, h); assert.match(M.unsaid(l), /Choose a use for the \d marked columns first/); stops(() => go({ ...x, returns: t }), /More than one column in your returns file could hold “returns after fees”/);
    const done = M.choose(l, j, "net"); assert.equal(M.unsaid(done), "", h); assert.ok(done.every((q) => q.use !== null)); const o = { map: M.mapOf(done) }; near(go({ ...x, returns: t, read: o, fee: 0 }).per["1"].net, want, h); }
  // choosing one role leaves the columns for another open
  const t = f("Gross A,Gross B,Net A,Net B", (i) => [m(i), m(i), m(i), m(i)]), l = S.mainTable.choose(S.mainTable.columns(S.source(t, {}).grid), 2, "gross"); assert.deepEqual(l.map((q) => q.use), ["when", "", "gross", null, null]);
  for (const h of ["Net Assets,Net Flows,Net Income,Net Dividends,Net Exposure,Net Return", "Gross Exposure,Gross Income,Returns gross of fees,Returns net of fees"]) { const n = h.split(",").length, g = S.source(f(h, (i) => Array(n).fill(m(i))), {}).grid; assert.deepEqual(g.open, [], h); assert.equal(g.map.net, n); }
  const b = "Date,S&P 500,Russell 2000\n" + Array.from({ length: 170 }, (_, i) => me(2013, i + 1) + ",1%,2%").join("\n"); stops(() => go({ returns: months(2014, 153, () => "1%"), bench: b, benchName: "I" }), /More than one column in your benchmark file/); near(go({ returns: months(2014, 153, () => "1%"), bench: b, benchName: "I", readBench: { map: { bench: 2 } } }).per["1"].bench, 1.02 ** 12 - 1);
});

test("what the sheet says about the fees, the accounts and the benchmark comes from an answer or from the file", () => {
  const two = months(2014, 153, () => "1%,0.916667%", "Month,Gross,Net"), net = months(2014, 153, () => "0.9%", "Month,Net"), fees = (x) => { const s = go({ ...x }); return [S.notes(s).find((n) => n[0] === "Fees")[1], ids(s), ids(s, "check"), s]; };
  for (const r of [two, net]) { const [t, fix] = fees({ returns: r, feeKind: "" }); assert.deepEqual(fix, ["feekind"]); assert.ok(!/paid|model/.test(t), t); assert.match(fees({ returns: r, feeKind: "paid" })[0], /advisory fees clients paid\./); const m = fees({ returns: r, feeKind: "model" }); assert.match(m[0], /take out a model fee( of about \d\.\d\d% a year)?, not the fees clients paid\./); assert.deepEqual(m[1], []); assert.ok(m[2].includes("modelfee")); }
  assert.deepEqual(fees({ returns: months(2014, 153, () => "1%"), feeKind: "" })[1], [], "no after-fee returns in the file, nothing to ask"); assert.deepEqual(ids(S.build({ ...S.sample("2026-12-24"), feeKind: "" })), ["feekind"], "a Fee column is asked about too");
  const s = go({ returns: two, feeKind: "model" }), h = S.reportHtml(s, { prepared: "x", full: true, files: [] }), old = S.readSnapshot(h); assert.equal(old.settings.feeKind, "model"); const before = S.readSnapshot(h.replace('"feeKind":"model",', "").replace(/Whole record, after/g, "Since it began, after")); assert.equal(before.settings.feeKind, undefined); assert.match(S.reportHtml(s, { prepared: "y", full: true, files: [], previous: before }), /No figures changed/);
  const say = (x) => S.layout(go({ returns: two, bench: months(2014, 153, () => "1%", "Date,Return"), benchName: "SPY", ...x }), "").flat().filter((m) => m.t === "t").map((m) => m.s).join(" "); assert.ok(!/left out/.test(say({ cover: "" })) && !/every account/i.test(say({ cover: "" }))); assert.match(say({ cover: "all" }), /include every account in this strategy/); assert.match(say({ cover: "some", left: "Two small ones" }), /left out: Two small ones/);
  for (const w of [/reinvested/, /Began/, /You can’t invest directly/, /holds different investments/, /accounts paid/]) assert.ok(!w.test(say({})), String(w));
  const p = readFileSync(new URL("../fact-sheet.html", import.meta.url), "utf8"); assert.match(p, /Are these the fees clients paid, or a model fee\?/);
});

test("leaving accounts out: compared with every account, and flagged when it flatters or shortens the record", () => {
  const file = (bad, late) => { const o = ["Month,Account,Value,Flow,Include,Reason"]; for (const [id, r, inc] of [["A", 1.01, "Yes"], ["B", bad, "No"]]) { let v = 1000; for (let i = 0; i < 153; i++) { if (id === "A" && i < late) continue; o.push([me(2014, i + 1), id, v.toFixed(6), 0, inc, inc === "No" ? "Pays no fee" : ""].join(",")); v *= r; } } return o.join("\n"); };
  const worse = go({ returns: file(1.002, 0) }); assert.deepEqual(ids(worse), ["leftout"]); assert.ok(worse.alt[0].sheet > worse.alt[0].all); near(worse.per["10"].gross, 1.01 ** 12 - 1, "", 1e-6);
  const better = go({ returns: file(1.02, 0) }); assert.deepEqual(ids(better), []); assert.ok(ids(better, "check").includes("leftok")); assert.match(S.notes(better)[0][1], /1 account was left out .*\(Pays no fee\)/);
  assert.deepEqual(ids(go({ returns: file(1.02, 60) })), ["periodlost"]);
  assert.deepEqual(ids(go({ returns: months(2014, 153, () => "1%"), cover: "" })), ["cover"]); assert.deepEqual(ids(go({ returns: months(2014, 153, () => "1%"), cover: "some", left: "Two small ones" })), []);
});

test("a benchmark file can be monthly, daily, returns or index values, and must cover every month", () => {
  const r = months(2014, 153, () => "1%"), m = go({ returns: r, benchName: "Index", bench: months(2010, 210, () => "0.5%", "Date,Return") }); near(m.per["10"].bench, 1.005 ** 12 - 1); assert.ok(!ids(m, "check").includes("price"));
  let v = 100; const px = ["Date,Open,Close"]; for (let t = Date.UTC(2013, 11, 31); t <= Date.UTC(2026, 10, 30); t += 864e5) { const w = new Date(t).getUTCDay(); if (w && w < 6) px.push(new Date(t).toISOString().slice(0, 10) + ",1," + (v *= 1.0003).toFixed(8)); }
  const d = go({ returns: r, benchName: "Index", bench: px.join("\n") }), at = (x) => +px.filter((l) => l.slice(0, 10) <= x).at(-1).split(",")[2]; near(d.per["1"].bench, at("2026-09-30") / at("2025-09-30") - 1, "", 1e-7); assert.ok(ids(d, "check").includes("price"));
  stops(() => go({ returns: r, benchName: "Index", bench: months(2015, 141, () => "1%", "Date,Return") }), /nothing for 2014-01/); stops(() => go({ returns: r, benchName: "", bench: months(2010, 210, () => "1%", "Date,Return") }), /benchmark\u2019s name/);
  const q = go({ returns: "Quarter,Gross\n" + Array.from({ length: 51 }, (_, i) => me(2014, (i + 1) * 3) + ",3%").join("\n"), benchName: "Index", bench: months(2010, 210, () => "1%", "Date,Return") }); near(q.per["5"].bench, 1.01 ** 12 - 1); near(q.per["5"].gross, 1.03 ** 4 - 1);
});

test("files that can't support a track record stop with a message that says what to fix", () => {
  const h = "Month,Account,Value,Flow\n", ok = [["2025-12-31", "A", 100, 0], ["2026-01-31", "A", 101, 0], ["2026-02-28", "A", 102, 0], ["2026-03-31", "A", 103, 0]], f = (rows, head = h) => () => C.build(head + rows.map((r) => r.join(",")).join("\n"));
  stops(f(ok.map((r) => r.slice(0, 3)), "Month,Account,Value\n"), /column named Flow/); stops(f([...ok, ok[2]]), /two rows for 2026-02/); stops(f(ok.filter((_, i) => i !== 2)), /no row for 2026-02/); stops(f([...ok.slice(0, 2), ["2026-02-28", "A", "n\/a", 0], ok[3]]), /nothing under Value. Use 0/);
  stops(f([...ok.slice(0, 2), ["2026-02-28", "A", 0, -101], ["2026-05-31", "B", 5, 5], ["2026-06-30", "B", 5, 0]]), /no account held money|No account held money/i); stops(f([...ok.slice(0, 3), ["2026-03-31", "A", -5, 0]]), /below zero/);
  const odd = ["Month,Account,Value,Flow", ...Array.from({ length: 24 }, (_, i) => `${me(2025, i + 1)},A,${i < 12 ? 100 : 300},0`)].join("\n"); stops(() => go({ returns: odd }), /Every Flow in your file is 0, yet account A changed by 200% in 2026-01/); const s = go({ returns: odd, asOf: "2026-09-30", read: { flow: "yes" } }); assert.ok(ids(s).includes("odd")); assert.match(s.findings.find((x) => x.id === "odd").text, /A, 2026-01: 200%/);
  assert.equal(C.looksLike("Date,Portfolio Return,Benchmark\n2026-01-31,1%,1%\n2026-02-28,1%,1%\n2026-03-31,1%,1%"), false);
});

test("nothing leaves the page edge or collides, whatever is typed", () => {
  const long = "Extraordinarily comprehensive international dividend opportunities ", W = "W".repeat(70), a0 = S.sample("2026-12-24"), logo = { b64: "/9j/", w: 900, h: 90 };
  const cases = [a0, { ...a0, about: long.repeat(12).slice(0, 750), risks: long.repeat(15).slice(0, 900), notes: long.repeat(30).slice(0, 1800), benchName: W, strategy: W, firm: "W".repeat(80), contact: W + W.slice(0, 40), benchNote: long.repeat(5).slice(0, 300), minimum: "W".repeat(40), logo }, { ...a0, about: "A line.\n\n".repeat(83).slice(0, 750), strategy: W, benchName: W, firm: "W".repeat(80), contact: "", minimum: "W".repeat(40) }, { ...a0, about: long.repeat(12).slice(0, 750), strategy: W, benchName: W, minimum: "W".repeat(40), returns: a0.returns.trim() + "\n" + a0.returns.trim().split("\n").at(-1).split(",")[0] + ",A-200,3000000,3000000,0,Yes,\n" },
    { ...a0, bench: null, benchName: "" }, { ...base, returns: months(2026, 9, () => "0%") }, { ...base, returns: months(2014, 153, () => "9%"), about: "", risks: "" }, { ...base, returns: months(2014, 153, () => "-3%,-3.1%", "Month,Gross,Net") }, { ...base, returns: months(2014, 153, () => "1%", "Month,Net") }, { ...base, returns: months(1985, 501, (i) => (i % 2 ? "4%" : "-2%")) }];
  for (const [i, a] of cases.entries()) {
    const pages = S.layout(S.build(a), "PREVIEW"); assert.ok(pages.length >= 2 && pages.length <= 5, `case ${i}: ${pages.length} pages`);
    pages.forEach((p, n) => {
      const boxes = p.filter((m) => m.t === "t" && !m.rot).map((m) => { const w = D.width(m.s, m.size, m.b), x = m.a === "r" ? m.x - w : m.a === "m" ? m.x - w / 2 : m.x; assert.ok(!/NaN|undefined|Infinity/.test(m.s), m.s); assert.ok(x >= 40 && x + w <= 572 && m.y > 20 && m.y < 770, `case ${i} page ${n + 1}: "${m.s}" at ${x.toFixed(0)}-${(x + w).toFixed(0)}, ${m.y.toFixed(0)}`); return { x, w, y0: m.y - m.size * 0.7, y1: m.y, s: m.s }; });
      for (let j = 0; j < boxes.length; j++) for (let k = j + 1; k < boxes.length; k++) { const u = boxes[j], v = boxes[k]; assert.ok(u.x + u.w <= v.x + 0.5 || v.x + v.w <= u.x + 0.5 || u.y1 <= v.y0 + 0.2 || v.y1 <= u.y0 + 0.2, `case ${i} page ${n + 1}: "${u.s}" overlaps "${v.s}"`); }
      for (const m of p) if (m.t === "l") for (const q of m.p) assert.ok(q[0] >= 40 && q[0] <= 572 && q[1] >= 0 && q[1] <= 792);
    });
  }
  for (const c of ["#ffff00", "#ffffff", "#e2a13c", "#000000", "nonsense"]) assert.match(S.brand(c), /^#[0-9a-f]{6}$/); assert.notEqual(S.brand("#ffff00"), "#ffff00"); assert.equal(S.brand("#1f4e79"), "#1f4e79");
});

// ---- nothing is cut, and the dates and labels say what the figures are ----
const DAY = 864e5, I = require("../ingest.js"), iso = (d) => new Date(d).toISOString().slice(0, 10), open = (a, b) => { const o = []; for (let d = Date.parse(a); d <= Date.parse(b); d += DAY) if (I.tradingDay(d)) o.push(iso(d)); return o; };
const daily = (ds, f, head = "Date,Gross") => head + "\n" + ds.map((d, i) => d + "," + f(d, i)).join("\n"), wave = (d) => (((Date.parse(d) / DAY) * 7) % 11 - 4.6) / 10 + "%", sheet = (s) => S.layout(s, "").flat().filter((m) => m.t === "t").map((m) => m.s).join(" ").replace(/\s+/g, " ");
const y25 = { today: "2026-12-27", asOf: "2025-12-31" };

test("no text is cut off: every word of every field is on the sheet, and the benchmark's whole name", () => {
  const r = months(2014, 153, (i) => i % 3 - 0.8 + "%," + (i % 3 - 0.9) + "%", "Month,Gross,Benchmark"), about = "Income Plus owns 40 to 60 companies and a sleeve of bonds.\n\n" + "We look for steady cash flow and modest debt.\n\n".repeat(8) + "Options, leverage of up to 25% of assets and high-yield bonds can each make losses larger than those of the benchmark.";
  const f = { about, benchName: "60% S&P 500 Total Return / 40% Bloomberg U.S. Aggregate Bond Index", strategy: "WORLDWIDE MULTI-ASSET WEALTH MANAGEMENT GROWTH AND INCOME MOMENTUM FUND", firm: "Wellington & Marlborough Fiduciary Investment Management Partners of Texas, LLC", contact: "1200 North Commerce Street, Suite 400, Fort Worth, Texas 76102. (817) 555-0100. www.example-advisers-of-texas.com", minimum: "$250,000 (negotiable for related accounts)" };
  for (const logo of [null, { b64: "/9j/", w: 900, h: 90 }]) { const s = go({ returns: r, ...f, logo }), t = sheet(s); assert.ok(!t.includes("\u2026")); for (const k of Object.keys(f)) for (const w of f[k].split(/\s+/).filter(Boolean)) assert.ok(t.includes(w), k + ": " + w); assert.ok(t.includes("The benchmark is " + f.benchName)); assert.ok(t.includes("larger than those of the benchmark.")); assert.match(s.findings.find((x) => x.id === "aboutlong").title, /page 2/); assert.ok(S.reportHtml(s, { prepared: "x", full: true, files: [] }).split("<script")[0].includes("larger than those of the benchmark.")); }
  assert.ok(!go({ returns: r, benchName: "Index" }).findings.some((x) => x.id === "aboutlong"));
});

test("a strategy that starts inside a month is compared with the benchmark over the same days", () => {
  const ds = open("2020-03-23", "2025-12-31"), bd = open("2019-12-31", "2025-12-31"), ret = daily(ds, () => "0.04%"), fell = (d) => (d < "2020-03-23" && d >= "2020-03-02" ? -0.025 : 0.0004), x = { ...y25, returns: ret, benchName: "Index" }; let v = 100;
  for (const b of [daily(bd, (d) => (fell(d) * 100).toFixed(2) + "%", "Date,Return"), daily(bd, (d, i) => (v *= i ? 1 + fell(d) : 1).toFixed(9), "Date,Total return index")]) { const s = go({ ...x, bench: b }); near(s.per.life.bench, s.per.life.gross, "life", 1e-7); near(s.risk.bench.fall, 0, "fall", 1e-9); }
  stops(() => go({ ...x, bench: months(2020, 72, () => "1%", "Date,Return") }), /part-way through a month.*Add a daily benchmark file/); stops(() => go({ ...x, bench: daily(open("2020-03-24", "2025-12-31"), () => "0.04%", "Date,Return") }), /begins on 2020-03-24, after your returns, which begin on 2020-03-23/);
  stops(() => go({ ...y25, returns: months(2020, 72, () => "1%"), benchName: "Index", bench: daily(open("2020-01-21", "2025-12-31"), () => "0.05%", "Date,Return") }), /begins on 2020-01-21, after your returns, which begin on 2020-01-01. Add the earlier days/);
  stops(() => go({ ...x, bench: daily(bd.slice(0, -2), () => "0.04%", "Date,Return") }), /benchmark file has no row for 2025-12-30 or 2025-12-31/);
});

test("a daily file that stops early can't be dated to the month end, and missing days inside it are reported", () => {
  const all = open("2015-12-31", "2025-12-31"), x = { ...y25, returns: daily(all, wave) }; assert.equal(go(x).per["10"].years, 10);
  stops(() => go({ ...x, returns: daily(all.slice(0, -2), wave) }), /no row for 2025-12-30 or 2025-12-31, so it can\u2019t show figures to December 31, 2025/);
  const on = open("2015-12-31", "2026-11-30"), hole = daily(on.filter((d) => d !== "2025-12-31"), wave), e = S.endings(hole, "2026-12-27"); assert.ok(!e.dates.includes("2025-12-31") && e.dates.includes("2026-01-31")); assert.match(e.dropped, /no row for 2025-12-31/);
  assert.match(S.endings(daily(on.slice(0, -1), wave), "2026-12-27").dropped, /no row for 2026-11-30/); assert.equal(S.endings(daily(on.slice(0, -1), wave), "2026-11-29").dropped, "");
  const w = go({ ...x, returns: daily(all.filter((d) => !/^2020-03-(09|1[0-3])$/.test(d)), wave) }).findings.find((f) => f.id === "days"); assert.equal(w.level, "fix"); assert.match(w.text, /2020-03-09 to 2020-03-13/);
  const good = open("2010-01-01", "2024-03-31"); assert.equal(good.at(-1), "2024-03-28"); assert.equal(S.endings(daily(good, wave), "2024-04-20").dates[0], "2024-03-31");        // Good Friday, then a weekend
});

test("a FRED download works as the benchmark, a bad cell is named by its own heading and line, and accounts may be dated 201801", () => {
  const days = []; for (let d = Date.UTC(2013, 11, 31); d <= Date.UTC(2026, 8, 30); d += DAY) if (new Date(d).getUTCDay() % 6) days.push(iso(d)); let v = 100; const px = days.map((d) => (I.tradingDay(Date.parse(d)) ? (v *= 1.0004).toFixed(6) : null)), at = (d) => +px[days.findLastIndex((x, i) => x <= d && px[i])], r = months(2014, 153, () => "1%");
  for (const b of ["", "."]) near(go({ returns: r, benchName: "S&P 500", bench: "observation_date,SP500\n" + days.map((d, i) => d + "," + (px[i] ?? b)).join("\n") }).per["5"].bench, (at("2026-09-30") / at("2021-09-30")) ** 0.2 - 1, "", 1e-7);
  stops(() => go({ returns: r, benchName: "S&P 500", bench: "Title one\nTitle,two\n\nobservation_date,SP500\n" + days.map((d, i) => d + "," + (d === "2014-01-07" ? "x" : px[i] ?? "")).join("\n") }), /“SP500” in the benchmark file has no readable number on line 10 \(2014-01-07\)/);
  const a = "Month,Account,Value,Flow\n" + Array.from({ length: 144 }, (_, i) => `${iso(Date.UTC(2014, i, 1)).slice(0, 7).replace("-", "")},A,${(1000 * 1.01 ** i).toFixed(6)},0`).join("\n"), s = go({ asOf: "2025-12-31", returns: a }); near(s.per["1"].gross, 1.01 ** 12 - 1, "", 1e-7);
});

test("the note on the largest fall is on every sheet that shows one", () => {
  const n = S.notes(go({ returns: months(2025, 21, () => "1%") })).find((x) => x[0] === "Ups and downs")[1]; assert.match(n, /^The largest fall is .*measured at month ends, so a fall inside a month may not show\. It covers the whole period shown/); assert.match(S.notes(go({ returns: months(2014, 153, () => "1%") })).find((x) => x[0] === "Ups and downs")[1], /^Volatility .* Both cover/);
});

test("the start of the record is taken from the file, so the sheet asks whether the strategy is older", () => {
  const st = (n) => go({ returns: months(2026 - Math.ceil(n / 12) + (n > 9 ? 0 : 1), n, () => "1%"), asOf: S.endings(months(2026 - Math.ceil(n / 12) + (n > 9 ? 0 : 1), n, () => "1%"), "2026-12-24").dates[0] }).findings.find((f) => f.id === "start"); assert.match(st(9).title, /no one-, five- or ten-year return/); assert.match(st(9).text, /Your file starts on 2026-01-01\. If the strategy is older, add the earlier returns/);
  const five = go({ returns: months(2020, 81, () => "1%") }).findings.find((f) => f.id === "start"); assert.equal(five.level, "check"); assert.match(five.title, /no ten-year return/); assert.match(go({ returns: months(2014, 153, () => "1%") }).findings.find((f) => f.id === "start").title, /start date on the sheet comes from your file/);
});

test("a last row inside a month is left out and named, for returns, account values, accounts and benchmarks", () => {
  const jan = { today: "2027-01-05", asOf: "2026-11-30" }, ends = Array.from({ length: 131 }, (_, i) => me(2016, i + 1)), w = (i) => (i % 5) - 1.6 + "%", f = (extra, l = ends) => "As Of Date,Gross\n" + [...l.map((d, i) => [d, w(i)]), ...extra].map((r) => r.join()).join("\n"); assert.equal(ends.at(-1), "2026-11-30");
  const whole = go({ ...jan, returns: f([]) }); for (const d of ["2026-12-15", "2026-12-01", "2026-12-24", "2026-12-30"]) { const t = f([[d, "6.00%"]]), e = S.endings(t, jan.today); assert.equal(e.dates[0], "2026-11-30", d); assert.ok(e.dropped.includes(`We left out the row dated ${d}`)); const s = go({ ...jan, returns: t }); near(s.per["1"].gross, whole.per["1"].gross); assert.ok(s.findings.some((q) => q.id === "part")); assert.throws(() => T.check({ today: jan.today, asOf: "2026-12-31", returns: t, fee: 0.01, kind: "accounts", ad: { net: { 1: 0 } } }), /left out the row dated/); }
  for (const l of [ends, ends.map((d) => { let t = Date.parse(d); while (!I.tradingDay(t)) t -= DAY; return iso(t); }), ends.map((d) => d.slice(0, 8) + "01"), ends.map((d) => d.slice(0, 8) + "15"), ends.map((d) => d.slice(0, 7))]) assert.equal(S.endings(f([], l), jan.today).dropped, "", l.at(-1)); assert.equal(S.endings(f([["2026-12-31", "1%"]]), jan.today).dates[0], "2026-12-31");
  const early = Array.from({ length: 132 }, (_, i) => me(2015, i + 1)).map((d) => d.replace("-12-31", "-12-30")); assert.equal(S.endings(f([], early), "2026-01-20").dates[0], "2025-12-31", "a market that always closes on December 30");
  let v = 100; const val = "Date,Account value\n" + [...ends, "2026-12-15"].map((d) => d + "," + (v *= 1.01).toFixed(6)).join("\n"); assert.equal(S.endings(val, jan.today).dates[0], "2026-11-30");
  const q = "Quarter,Gross\n" + [...Array.from({ length: 43 }, (_, i) => me(2016, 3 * i + 3)), "2026-11-17"].map((d) => d + ",1%").join("\n"); assert.equal(S.endings(q, jan.today).dates[0], "2026-09-30");
  const acc = (last) => "Month,Account,Value,Flow,Fee\n" + ends.map((d, i) => `${d},A,${1e6 + i * 1000},5,0\n${d},B,${5e5 + i * 500},0,0`).concat(last).join("\n"), a = S.endings(acc(["2026-12-15,A,1200000,0,0", "2026-12-15,B,600000,0,0"]), jan.today); assert.equal(a.dates[0], "2026-11-30"); assert.match(a.dropped, /row dated 2026-12-15/);
  assert.equal(S.endings(acc(["2026-12-31,A,1131000,0,0", "2026-12-15,B,0,-565000,0"]), jan.today).dropped, "", "an account that closed in mid-month"); assert.ok(ids(go({ today: jan.today, asOf: "2026-12-31", returns: acc(["2026-12-31,A,1131000,0,0", "2026-12-15,B,566000,0,0"]) })).includes("mixeddates"));
  assert.ok(go({ ...jan, returns: f([]), benchName: "I", bench: f([["2026-12-15", "9%"]]) }).findings.some((x) => x.id === "benchpart"));
});

test("a record from the first trading day of a year shows its required periods, and the two tools agree", () => {
  for (const [from, k] of [["2016-01-04", "10"], ["2021-01-04", "5"]]) { const r = daily(open(from, "2025-12-31"), wave), s = go({ ...y25, returns: r }), f = T.check({ ...y25, returns: r, kind: "accounts", fee: 0.01, ad: { gross: Object.fromEntries(s.need.map((n) => [n, s.per[n].gross])), net: Object.fromEntries(s.need.map((n) => [n, s.per[n].net])) } }); assert.ok(s.need.includes(k), from); assert.equal(f.fixes, 0); near(f.at.rows.life.gross, s.per.life.gross); assert.equal(s.years.at(-1).year, from.slice(0, 4)); assert.ok(!s.findings.some((x) => x.id === "almost")); }
  const s = go({ ...y25, returns: daily(open("2016-01-05", "2025-12-31"), wave) }); assert.deepEqual(s.need, ["1", "5"]); assert.match(s.findings.find((x) => x.id === "almost").text, /no return for 2016-01-04\. If the strategy is older/); assert.ok(!go({ ...y25, returns: daily(open("2016-03-01", "2025-12-31"), wave) }).findings.some((x) => x.id === "almost"));
});

test("fees are checked for each period and year, and a higher fee than the one entered is flagged", () => {
  const none = go({ ...y25, returns: months(2020, 72, (i) => "1.00%," + (i < 60 ? "0.92%" : "1.00%"), "Month,Gross,Net") }); assert.equal(none.basis, "model"); near(none.per["1"].net, 1.01 ** 12 * 0.99 - 1); assert.match(none.findings.find((f) => f.id === "model").text, /0\.00% a year over the last year/);
  const more = go({ ...y25, returns: months(2020, 72, () => "1.00%,0.85%", "Month,Gross,Net") }); assert.deepEqual(ids(more), ["feehigh"]); assert.match(more.findings[0].text, /1\.77% a year since it began, but you entered 1\.00%/);
  assert.equal(go({ ...y25, returns: months(2014, 144, (i) => { const g = i % 24 < 12 ? 4 : -1; return `${g}%,${(g - 1 / 12).toFixed(6)}%`; }, "Month,Gross,Net") }).basis, "actual", "a fee on the starting value isn't short in a good year");
});

test("a correct fee is never called too high or too low because of when it is billed", () => {
  const bills = { advance: [(m) => m % 3 === 0, 4], arrears: [(m) => m % 3 === 2, 4], february: [(m) => m % 3 === 1, 4], twice: [(m) => m % 6 === 5, 2], yearly: [(m) => m === 11, 1], january: [(m) => m === 0, 1], monthly: [() => true, 12] };
  const file = (start, end, [hit, k], fee) => "Month,Gross,Net\n" + Array.from({ length: end - start }, (_, j) => { const i = start + j, g = ((i * 7) % 11 - 4) / 200, f = hit(i % 12) ? fee(i) / k : 0; return `${me(2014, i + 1)},${(g * 100).toFixed(6)}%,${(((1 + g) * (1 - f) - 1) * 100).toFixed(6)}%`; }).join("\n"), on = (y, m) => (y - 2014) * 12 + m;
  for (const [n, b] of Object.entries(bills)) for (const end of [on(2025, 12), on(2026, 1), on(2026, 2), on(2026, 8), on(2026, 10), on(2026, 11)]) for (const start of [0, 5, 77, 98]) { const asOf = me(2014, end), t = `${n} ${start} ${asOf}`, x = { today: "2026-12-27", asOf }, r = file(start, end, b, () => 0.01), s = go({ ...x, returns: r }); assert.equal(s.basis, "actual", t); assert.ok(!s.findings.some((f) => f.id === "feehigh"), t); assert.ok(!T.check({ ...x, returns: r, fee: 0.01, kind: "accounts", ad: { net: { 1: s.per["1"].net } } }).findings.some((f) => /^(nofee|feeshort|feefile|netabove)$/.test(f.id)), t);
    if (start > 90) continue; assert.equal(go({ ...x, returns: file(start, end, b, () => 0.006) }).basis, "model", t + " short"); assert.equal(go({ ...x, returns: file(start, end, b, (i) => (i >= end - 12 ? 0 : 0.01)) }).basis, "model", t + " none in the last year"); assert.ok(ids(go({ ...x, returns: file(start, end, b, () => 0.014) })).includes("feehigh"), t + " high"); }
});

test("a benchmark's running total is never used, and an accounts file dated the first of each month, day first, is read", () => {
  const n = 48, r = Array.from({ length: n }, (_, i) => ((i * 7) % 11 - 4) / 1000), pc = (x) => (x * 100).toFixed(6) + "%"; let v = 1; const c = r.map((x) => (v *= 1 + x) - 1), ret = "Date,Gross\n" + r.map((x, i) => me(2022, i + 1) + "," + pc(x)).join("\n"), b = (h, f) => go({ ...y25, returns: ret, benchName: "Index", bench: "Date," + h + "\n" + r.map((_, i) => me(2022, i + 1) + "," + f(i)).join("\n") });
  for (const h of ["Cumulative Return,Monthly Return", "Total Return YTD,Total Return MTD", "Cumulative Total Return,Return"]) { const s = b(h, (i) => pc(c[i]) + "," + pc(r[i])); near(s.per["1"].bench, s.per["1"].gross, h); } for (const h of ["Cumulative Return", "Return since inception", "YTD Return"]) stops(() => b(h, (i) => pc(c[i])), /in the benchmark file is (a running total|the total for the year so far)/);
  const eu = (i) => iso(Date.UTC(2022, i, 1)).split("-").reverse().join("/"), acc = "Date,Account,Value,Flow\n" + ["A1", "A2"].map((a) => r.map((_, i) => `${eu(i)},${a},${(1e5 * (1 + c[i])).toFixed(4)},0`).join("\n")).join("\n"), s = go({ ...y25, returns: acc }); assert.equal(s.comp.rows.length, 47); near(s.per["1"].gross, r.slice(-12).reduce((p, x) => p * (1 + x), 1) - 1, "", 1e-7);
});

test("the latest quarter, calendar years and account counts mean what they say", () => {
  const r = months(2020, 83, (i) => ([8, 9, 10].includes(i % 12) ? "3%" : "0%")), nov = go({ returns: r, asOf: "2026-11-30" }), sep = go({ returns: r, asOf: "2026-09-30" }); assert.ok(sheet(nov).includes("Last 3 months") && !sheet(nov).includes("Latest quarter")); assert.ok(sheet(sep).includes("Latest quarter") && !sheet(sep).includes("Last 3 months"));
  assert.ok(S.csv(nov).includes(",Last 3 months,") && S.reportHtml(nov, { prepared: "x", full: true, files: [] }).includes("Last 3 months, after fees"));
  const q = go({ today: "2026-01-20", asOf: "2025-10-31", returns: "Date,Gross\n" + Array.from({ length: 24 }, (_, i) => me(2020, 1 + 3 * i) + "," + (i % 4 ? 0 : 10) + "%").join("\n") }); assert.deepEqual(q.years, []); assert.ok(!q.per.ytd && !q.per.q && q.per["1"]);
  const o = ["Month,Account,Value,Flow,Include,Reason"]; for (let i = 0; i < 72; i++) { o.push(`${me(2020, i + 1)},A,${2e6},0,Yes,`, `${me(2020, i + 1)},Big,${1e7},0,No,Client restrictions`); if (i === 71) o.push(`${me(2020, 72)},New,3000000,3000000,Yes,`); }
  const s = go({ ...y25, returns: o.join("\n") }), t = sheet(s), n = S.notes(s)[0][1]; assert.deepEqual(s.at, { n: 3, end: 1.5e7, used: 1 }); assert.match(n, /the strategy had 3 accounts worth \$15\.0 million, and 1 of them was in that month\u2019s return/); assert.match(n, /An account joins at the start of its first full month/); assert.ok(t.includes("Assets in this strategy $15.0 million") && t.includes("Accounts in the latest return 1")); assert.deepEqual([s.years[0].n, s.years[0].assets, s.years[1].n], [3, 1.5e7, 2]);
});

test("a fee listed among the withdrawals as well as in its own column is noticed", () => {
  const f = (x) => "Month,Account,Value,Flow,Fee\n" + Array.from({ length: 72 }, (_, i) => `${me(2020, i + 1)},A,${1e6 + i},${i % 3 || !i ? 0 : x ? -2500 : 0},${i % 3 || !i ? 0 : 2500}`).join("\n"); assert.ok(ids(go({ ...y25, returns: f(true) })).includes("feetwice")); assert.ok(!ids(go({ ...y25, returns: f(false) })).includes("feetwice"));
  assert.match(readFileSync(new URL("../fact-sheet.html", import.meta.url), "utf8"), /If you have a Fee column, leave the fee out of Flow/);
});

test("the window title of the PDF keeps curly quotes, dashes and accents", () => {
  const s = go({ returns: months(2014, 153, () => "1%"), strategy: "Adviser\u2019s \u201cCore\u201d \u2013 \u00c9quit\u00e9" }), raw = Buffer.from(S.pdf(s, "")).toString("latin1"), t = Buffer.from(/\/Title <([0-9a-f]+)>/.exec(raw)[1], "hex"); assert.deepEqual([...t.subarray(0, 2)], [0xfe, 0xff]); assert.equal(Buffer.from(t.subarray(2)).swap16().toString("utf16le"), "Adviser\u2019s \u201cCore\u201d \u2013 \u00c9quit\u00e9 fact sheet, 2026-09-30");
});

test("the PDF is well formed, says what the screen says, and never carries our name", () => {
  const s = S.build(S.sample("2026-12-24")), pdf = S.pdf(s, ""), raw = Buffer.from(pdf).toString("latin1"), x = +/startxref\n(\d+)/.exec(raw)[1]; assert.ok(raw.startsWith("%PDF-1.4") && raw.slice(x).startsWith("xref"));
  [...raw.slice(x).matchAll(/^(\d{10}) 00000 n $/gm)].forEach((m, i) => assert.ok(raw.slice(+m[1]).startsWith(`${i + 1} 0 obj`))); for (const m of raw.matchAll(/\/Length (\d+)>>\nstream\n/g)) assert.ok(raw.slice(m.index + m[0].length + +m[1]).startsWith("\nendstream"));
  const w = words(pdf), unesc = (t) => t.replace(/&#39;/g, "'").replace(/&quot;/g, '"').replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&"), shown = S.preview(s, "").flatMap((h) => [...h.matchAll(/<text[^>]*>([^<]*)</g)].map((m) => unesc(m[1]))); assert.deepEqual(w, shown);
  const all = w.join(" "); for (const t of ["Before fees", "After fees", "1 year", "5 years", "10 years", "Past performance does not guarantee future results", "You can lose money", "\u2019s return"]) assert.ok(all.includes(t), t);
  assert.ok(!/overfitguard/i.test(raw) && !/overfitguard/i.test(all)); assert.ok(!all.includes("PREVIEW") && words(S.pdf(s, "PREVIEW")).filter((t) => t === "PREVIEW").length === 2);
  assert.deepEqual(D.missing("caf\u00e9 \u201cx\u201d \u20ac \u2013 \u2122"), []); stops(() => go({ returns: months(2014, 153, () => "1%"), about: "a \u2192 b" }), /description has a character the PDF can\u2019t show: \u2192/);
  assert.ok(ids(go({ returns: months(2014, 153, () => "1%"), about: "A proven, risk-free way to beat the market." }), "check").includes("claims"));
  const evil = S.preview(go({ returns: months(2014, 153, () => "1%"), strategy: '<img src=x onerror="1">', about: "</text><script>" }), "").join(""); assert.ok(!/<img|<script/.test(evil));
});

test("the record holds every account and month, refills the form next time, and shows a changed past year", () => {
  const a = S.sample("2026-12-24"), s = S.build(a), m = { prepared: "2026-12-24", full: true, sample: true, files: [{ role: "Client accounts", name: "a<b", sha256: "1".repeat(64) }] }, h = S.reportHtml(s, m);
  assert.equal(s.fixes, 0); assert.equal(s.comp.members.length, 14); for (const w of ["A-101", "A-114", "Client chooses the holdings", "Effect of leaving accounts out", "2014-08", "a&lt;b", "not a substitute for the advice of an attorney", "GIPS report", "Wording on the sheet"]) assert.ok(h.includes(w), w); assert.ok(!/NaN|undefined|Infinity/.test(h));
  const old = S.readSnapshot(h); for (const k of ["firm", "strategy", "about", "risks", "benchName", "minimum", "color", "contact"]) assert.equal(old.settings[k], a[k]); assert.equal(old.settings.fee, 0.01); assert.equal(old.settings.returns, undefined);
  const tampered = a.returns.replace(/(2020-06-30,A-10[1-5]),([\d.]+)/g, (_, x, v) => `${x},${(v * 1.2).toFixed(2)}`), n = S.reportHtml(S.build({ ...a, returns: tampered }), { ...m, previous: old }); assert.match(n, /Year 2020, after fees|What changed since the last sheet/); assert.match(n, /The returns file is the same/);
  const late = a.returns.replace(/(2023-12-31,A-101),([\d.]+)/, (_, x, v) => `${x},${(v * 1.3).toFixed(2)}`); assert.match(S.reportHtml(S.build({ ...a, returns: late }), { ...m, previous: old }), /Year 2023, after fees/);
  const x = S.reportHtml(go({ returns: months(2014, 153, () => "1%"), strategy: "</script><b>x</b>" }), m); assert.ok(!x.includes("<b>x</b>")); assert.equal(S.readSnapshot(x).settings.strategy, "</script><b>x</b>");
  stops(() => S.readSnapshot("<p>no"), /not a fact sheet record/); stops(() => T.readSnapshot(h), /not a track record file/); stops(() => S.readSnapshot(T.reportHtml(T.check(T.sample("2026-12-24")), { ...m, strategy: "x" })), /not a fact sheet record/);
  const csv = S.csv(s).trim().split("\n"); assert.ok(csv.every((l) => l.split(",").length === 7)); assert.equal(C.membersCsv(s.comp).trim().split("\n").length, 15); assert.equal(C.q("=1+1"), "\"'=1+1\"");
  for (const d of ["2026-12-24", "2027-01-05", "2027-02-01", "2027-07-15"]) assert.equal(S.build(S.sample(d)).fixes, 0, d);
});

test("the page is wired, sends nothing, and the terms cover the sheet", () => {
  const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8"), h = read("web/fact-sheet.html"), v = JSON.parse(read("vercel.json"));
  assert.ok(v.rewrites.some((r) => r.source === "/fact-sheet" && r.destination === "/web/fact-sheet.html") && read("sitemap.xml").includes("/fact-sheet<") && read("web/track-record-check.html").includes('href="/fact-sheet"') && read("index.html").includes('href="/fact-sheet"'));
  assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon/.test(h + read("web/factsheet.js") + read("web/composite.js") + read("web/sheetdraw.js"))); for (const w of ["not a substitute for the advice of an attorney", "Nothing is uploaded", "GIPS"]) assert.ok(h.includes(w), w);
  assert.match(read("web/terms.html"), /in the fact sheet builder and in both performance checks, and fee billing and fee checks for one advisory firm, for 12 months/); assert.match(read("web/terms.html"), /It is your advertisement, not ours/); assert.match(read("api/checkout.mjs"), /sheet: 'fact-sheet'/);
});

test("copied good days dated on Saturdays are something to fix, in the returns and in the benchmark", () => {
  const all = open("2015-12-31", "2025-12-31"), sats = Array.from({ length: 12 }, (_, i) => iso(Date.UTC(2021, 0, 2 + 14 * i))), bad = daily([...all, ...sats].sort(), (d) => (sats.includes(d) ? "1.10%" : wave(d))), lvl = (s, id) => (s.findings.find((f) => f.id === id) || {}).level;
  assert.equal(lvl(go({ ...y25, returns: bad }), "closed"), "fix"); assert.equal(lvl(go({ ...y25, returns: daily(all, wave) }), "closed"), undefined);
  assert.equal(lvl(go({ ...y25, returns: daily(all, wave), benchName: "Index", bench: bad }), "benchclosed"), "fix");
});

test("an accounts file with a year and a month in two columns reads as the same file with one date", () => {
  const f = (h, d) => h + ",Account,Value,Flow\n" + Array.from({ length: 48 }, (_, i) => `${d(2024 + Math.floor(i / 24), ((i >> 1) % 12) + 1)},A${i % 2},${(1000 * 1.01 ** (i >> 1)).toFixed(2)},0`).join("\n"), a = S.source(f("Month", (y, m) => `${y}-${String(m).padStart(2, "0")}`), {}), b = S.source(f("Year,Month", (y, m) => `${y},${m}`), {});
  assert.deepEqual(b.R.gross, a.R.gross); assert.deepEqual(b.comp.rows, a.comp.rows); assert.deepEqual(S.mainTable.columns(b.grid).map((q) => q.fixed || q.use), ["Part of the date", "when", "account", "value", "flow"]);
});

test("what changed since the last sheet names a new answer about fees, dividends or accounts, also against an older record", () => {
  const two = months(2014, 153, () => "1%,0.9%", "Month,Gross,Net"), rec = (x, m) => S.reportHtml(go({ returns: two, ...x }), { prepared: "x", full: true, files: [], ...m }), older = (h) => h.replace(/,\["(Fees in the returns after fees|Dividends and interest|Accounts in the returns)","[^"]*"\]/g, ""), paid = rec({ feeKind: "paid" }), was = older(paid); assert.notEqual(was, paid); assert.doesNotMatch(was, /"Dividends and interest"/);
  for (const h of [paid, was]) { const previous = S.readSnapshot(h); assert.match(rec({ feeKind: "paid" }, { previous }), /No figures changed/); assert.match(rec({ feeKind: "model" }, { previous }), /Fees in the returns after fees<\/th><td>the fees clients paid<\/td><td>a model fee</); assert.match(rec({ feeKind: "paid", dividends: "no" }, { previous }), /Dividends and interest<\/th><td>included<\/td><td>not included</); }
  const g = months(2014, 153, () => "1%", "Month,Gross"), h = older(S.reportHtml(go({ returns: g }), { prepared: "x", full: true, files: [] })); assert.match(S.reportHtml(go({ returns: g }), { prepared: "y", full: true, files: [], previous: S.readSnapshot(h) }), /No figures changed/);
});

test("a benchmark with blanks on its own market's holidays is read, and says so; blank returns are named all at once", () => {
  const days = []; for (let d = Date.UTC(2015, 11, 28); d <= Date.UTC(2025, 11, 31); d += DAY) if (new Date(d).getUTCDay() % 6) days.push(iso(d)); const off = (d, i) => /-(01-0[123]|02-11|05-0[345]|11-03|12-31)$/.test(d), r = months(2016, 120, () => "1%"); let v = 100; const px = days.map((d, i) => (off(d) ? "" : (v *= 1 + (((i * 7) % 11) - 4.9) / 900).toFixed(6))), at = (d) => +px[days.findLastIndex((x, i) => x <= d && px[i])], file = (f) => "observation_date,NIKKEI225\n" + days.map((d, i) => d + "," + f(d, i)).join("\n"), x = { asOf: "2025-12-31", returns: r, benchName: "Nikkei 225" };
  const s = go({ ...x, bench: file((d, i) => px[i]) }), k = s.findings.find((f) => f.id === "benchblank"); near(s.per["1"].bench, at("2025-12-30") / at("2024-12-31") - 1, "", 1e-6); near(s.per["5"].bench, (at("2025-12-30") / at("2020-12-31")) ** 0.2 - 1, "", 1e-6);
  assert.match(k.title, /^The benchmark has no value on \d+ days$/); assert.match(k.text, /stays where it was the day before\. If the market was open, add the value\./);
  stops(() => go({ ...x, bench: file((d, i) => (d > "2020-03-02" && d < "2020-03-20" ? "" : px[i] || "1")) }), /nothing on 13 lines: /);      // weeks of values lost
  stops(() => go({ ...x, bench: file((d, i) => (off(d) ? "" : (((i * 7) % 11) / 10 - 0.45).toFixed(2) + "%")) }), /“NIKKEI225” in the benchmark file has nothing on \d+ lines: \d+(, \d+){5} and \d+ more\. If your market was closed on those days, delete those rows\./);
  stops(() => T.read(file((d, i) => (/^2020-02-1[12]/.test(d) ? "" : "0.1%")).replace("NIKKEI225", "Gross"), {}), /“Gross” in the returns file has nothing on 2 lines: \d+ and \d+\./);
});

test("a monthly file labelled by the first of the month may end with a row for the day it was made", () => {
  const n = 144, lab = (i) => iso(Date.UTC(2014, i, 1)), lv = (i) => (100 * 1.01 ** (i + 1)).toFixed(6), r = months(2014, n, () => "1%"), base = "Date,Adj Close\n2013-12-01,100\n" + Array.from({ length: n }, (_, i) => lab(i) + "," + lv(i)).join("\n"), x = { asOf: "2025-12-31", today: "2026-01-28", returns: r, benchName: "Index" };
  const b = (t) => go({ ...x, bench: t }), note = (s) => (s.findings.find((f) => f.id === "benchpart") || {}).text;
  for (const [t, re] of [[base, null], [base + "\n2026-01-01,480\n2026-01-23,480", /rows dated 2026-01-01 and 2026-01-23, because the month was not over\.$/], [base + "\n2026-01-23,480", /row dated 2026-01-23, because the month was not over/], [base + "\n2025-12-31," + lv(n - 1), null]]) { const s = b(t); near(s.per["10"].bench, 1.01 ** 12 - 1, t.slice(-30), 1e-6); if (re) assert.match(note(s), re); else assert.equal(note(s), undefined); }
  stops(() => b(base + "\n2025-12-31,999"), /two rows for 2025-12/);
  const q = "Date,Gross\n" + Array.from({ length: 24 }, (_, i) => iso(Date.UTC(2020, i * 3, 1)) + ",1%").join("\n"); assert.deepEqual(T.read(q + "\n2026-01-01,3%\n2026-02-20,3%", {}).D, T.read(q, {}).D); assert.deepEqual(T.read(q + "\n2025-12-31,1%", {}).D, T.read(q, {}).D);
});

test("opening values are read, so the first month counts; without them the lost month is named, first when it costs a required return", () => {
  // two accounts, 60 months, 1% and 0.4% a month in turn; the truth is worked out here, not by the tool
  const r = (i) => (i % 2 ? 0.004 : 0.01), end = (v, i) => { for (let k = 0; k <= i; k++) v *= 1 + r(k); return v; }, day = (i) => new Date(Date.UTC(2021, i + 1, 0)).toISOString().slice(0, 10), C2 = (v) => v.toFixed(2);
  const file = (head, cells, from = 0) => ["Date,Account Number," + head].concat(Array.from({ length: 60 - from }, (_, i) => [["A-1", 500000], ["A-2", 300000]].map(([id, v]) => `${day(i + from)},${id},${cells(i + from ? end(v, i + from - 1) : v, end(v, i + from))}`)).flat()).join("\n") + "\n";
  const five = Math.pow(1.01 * 1.004, 6) - 1, ask = (returns) => S.build({ firm: "F", strategy: "S", fee: 0.01, asOf: "2025-12-31", today: "2026-02-01", about: "x", minimum: "", risks: "x", notes: "", contact: "x", dividends: "yes", cover: "all", left: "", feeKind: "paid", color: "#1f4e79", returns }), f = (x, id) => x.findings.find((q) => q.id === id);
  for (const h of ["Beginning Market Value", "Opening Balance", "Beg Mkt Value", "Starting Value", "Previous Month Value"]) { const x = ask(file(h + ",Net Flow,Ending Market Value", (a, b) => `${C2(a)},0,${C2(b)}`)); assert.equal(x.R.D.length, 60, h); assert.ok(Math.abs(x.per["5"].gross - five) < 1e-6, h); assert.ok(!f(x, "firstlost") && !f(x, "openings")); assert.match(f(x, "start").text, /^Your file starts on 2021-01-01\./); }
  const no = ask(file("Net Flow,Market Value", (a, b) => `0,${C2(b)}`)); assert.equal(no.R.D.length, 59); assert.ok(!no.per["5"]); assert.equal(f(no, "firstlost").level, "fix"); assert.equal(f(no, "firstlost").title, "The first month in your file isn\u2019t counted, and that costs the five-year return"); assert.equal(f(no, "firstlost").text, "Your file\u2019s first values are for January 31, 2021, and nothing says what the accounts held before that. So the first return is for the month that ends February 28, 2021. Add the values for the month before, or a column named \u201cBeginning value\u201d."); assert.match(f(no, "start").text, /^The returns start on 2021-02-01\./);
  // the month costs nothing: it is only said
  const later = ask(file("Net Flow,Market Value", (a, b) => `0,${C2(b)}`, 12)); assert.ok(!f(later, "firstlost")); assert.match(f(later, "start").text, /^Your file\u2019s first values are for January 31, 2022, and nothing says/);
  // an opening value that isn't the last closing value is pointed out
  const g = ask(file("Beginning Value,Net Flow,Ending Value", (a, b) => `${C2(a)},0,${C2(b)}`).replace(`2023-06-30,A-1,${C2(end(500000, 28))}`, "2023-06-30,A-1,400000.00")); assert.match(f(g, "openings").text, /^A-1 opened 2023-06 with \$400,000, but its last value before that was \$\d{3},\d{3}\. We used the closing value\./);
});

test("a year table's own rows, its marks and what it says about its years reach the sheet's checks", () => {
  const MON = "Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct,Nov,Dec", line = (y, k, n) => `${y},${n},` + Array.from({ length: 12 }, (_, m) => (((y * 7 + m * 5) % 9 - 3) / 2 - k).toFixed(2) + "%").join(","), t = (f = (y) => y) => `Year,,${MON}\n` + Array.from({ length: 12 }, (_, i) => 2014 + i).map((y) => [line(f(y), 0, "Composite Gross"), line("", 0.1, "Composite Net").replace(/^NaN/, ""), line("", 0, "MSCI World (Net)")].map((x, k) => (k ? line(y, k === 1 ? 0.1 : 0.2, k === 1 ? "Composite Net" : "MSCI World (Net)").replace(/^\d+/, "") : line(y, 0, "Composite Gross").replace(/^\d+/, f(y)))).join("\n")).join("\n") + "\n";
  const plain = go({ asOf: "2025-12-31", returns: t(), benchName: "MSCI World" }); assert.ok(plain.per["1"].gross > plain.per["1"].net && plain.per["1"].net > plain.per["1"].bench); assert.ok(!ids(plain, "check").some((i) => /marked|filenotes/.test(i)));
  const s = go({ asOf: "2025-12-31", returns: t((y) => (y < 2016 ? y + " (simulated)" : y)).replace(/%\n$/, "%E\n"), benchName: "MSCI World" }), f = (i) => s.F.find((x) => x.id === i).text; assert.match(f("filenotes"), /“\(simulated\)” stands beside 2014 to 2015 in the table\. These pages are for returns of real accounts/); assert.match(f("marked"), /We used the number as it is/);
});
