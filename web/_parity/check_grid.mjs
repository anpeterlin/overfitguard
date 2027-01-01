// The shared file reader: how headings, totals, units and account numbers are read, and what the person is asked.
// Every case here is an ordinary export that once gave a wrong answer or an unhelpful stop.
// Run: node --test web/_parity/check_grid.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url), G = require("../grid.js"), T = require("../trackrecord.js"), C = require("../composite.js"), S = require("../factsheet.js"), F = require("../feecheck.js"), P = require("../proof.js"), I = require("../ingest.js"), X = require("../vendor/xlsx.full.min.js");
(await import("./clerk.mjs")).likely(F);      // the questions on a billing file get the answer marked as likely; check_feeblind.mjs tests the questions
const near = (a, b, m, e = 1e-9) => assert.ok(Math.abs(a - b) < e, `${m || ""} ${a} vs ${b}`), me = (y, m) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
const months = (y0, n, f, head = "Month,Gross") => head + "\n" + Array.from({ length: n }, (_, i) => me(y0, i + 1) + "," + f(i)).join("\n") + "\n", stops = (f, re) => assert.throws(f, (e) => e instanceof P.ProofError && re.test(e.message), String(re));
const base = { today: "2026-12-24", asOf: "2026-09-30", firm: "F", strategy: "Core", about: "x", risks: "y", dividends: "yes", cover: "all", fee: 0.01 }, go = (x) => S.build({ ...base, ...x }), has = (s, id) => s.findings.some((f) => f.id === id);

test("quotes, line breaks inside cells, separators, and line numbers", () => {
  const r = G.records('"a\n1";"b, c"\r\n\r\n1;"x ""y"" z"\n'); assert.deepEqual(r.map((x) => [x.c, x.line]), [[["a 1", "b, c"], 1], [["1", 'x "y" z'], 4]]);
  assert.deepEqual(G.records("a\tb\n1\t2,5").map((x) => x.c), [["a", "b"], ["1", "2,5"]]); assert.deepEqual(G.records('5" pipe,2\n').map((x) => x.c), [['5" pipe', "2"]]);
});

test("returns: percents, fractions and account values are told apart, and unsigned numbers are always reported", () => {
  const u = (v, ppy = 12) => T.read("Date,Gross\n" + v.map((x, i) => (ppy === 4 ? me(2024, (i + 1) * 3) : me(2024, i + 1)) + "," + x).join("\n"));
  for (const [v, is, sure] of [[["1.2", ".6", ".9", "1.1", ".8"], "percent", false], [["0.20", "0.25", "0.30", "0.22"], "percent", false], [["0.65", "0.66", "0.64", "0.65"], "percent", false], [["0.012", "-0.02", "0.01"], "fraction", false], [["1.2%", "0.5", "-1%"], "percent", true], [["1.00", "1.02", "1.03", "1.01"], "value", false], [["100", "101", "103"], "value", true], [["1250000", "1260000", "1240000"], "value", true]]) { const r = u(v); assert.equal(r.units, is, v.join()); assert.equal(r.sure, sure, v.join()); }
  assert.equal(u(["2.1", "1.8", "3.0", "1.1", "2.2", "1.9", "2.4"], 4).units, "percent"); near(u(["1.2%", "1.5", "-1%"]).gross[1], 0.015); near(T.read(months(2024, 6, () => "1.2"), { units: "fraction" }).gross[0], 1.2);
  const s = go({ returns: months(2025, 21, (i) => ["1.2", ".6", ".9", "1.1", ".8"][i % 5]) }); near(s.per["1"].gross, Array.from({ length: 12 }, (_, i) => [1.2, 0.6, 0.9, 1.1, 0.8][(i + 9) % 5]).reduce((v, x) => v * (1 + x / 100), 1) - 1); assert.ok(has(s, "units")); assert.ok(!has(go({ returns: months(2025, 21, () => "1.2%") }), "units"));
  near(go({ returns: months(2025, 21, () => "1%"), benchName: "B", bench: months(2024, 40, () => "0.65", "Date,Return") }).per["1"].bench, 1.0065 ** 12 - 1); assert.ok(has(go({ returns: months(2025, 21, () => "12"), read: { units: "percent" } }), "wild"));
});

test("returns: the person can choose the columns, and an unreadable cell gives its line", () => {
  const f = "Date,Core,Growth\n" + Array.from({ length: 12 }, (_, i) => `${me(2025, i + 1)},1%,2%`).join("\n"); let e; try { T.read(f); } catch (x) { e = x; } assert.match(e.message, /which column holds returns before fees/); assert.deepEqual(e.grid.head, ["Date", "Core", "Growth"]);
  near(T.read(f, { map: { when: 0, gross: 2, net: -1, bench: 1 } }).gross[0], 0.02); stops(() => T.read("Monthly returns\n\nDate,Gross\n2025-01-31,1%\n2025-02-28,oops\n2025-03-31,1%"), /line 5 \(2025-02-28\)/); stops(() => T.read("Date,Gross\n2025-01-31,1%\nsoon,2%\n2025-03-31,1%"), /Line 3 .*\u201csoon\u201d/);
});

test("accounts: totals, transfers, and every way of leaving an account out", () => {
  const H = "Month,Account,Value,Flow", rows = (id, v, x = "") => Array.from({ length: 4 }, (_, i) => `${me(2026, i + 1)},${id},${v * 1.01 ** i},0${x}`), n = (t) => C.build(t).rows[0].n;
  const t = C.build([H, ...rows("A", 1000), ...rows("B", 800), ...rows("Total", 1800), ...rows("Smith Total", 9)].join("\n")); assert.deepEqual([t.accounts, t.rows[0].n, t.grid.skipped.length], [2, 2, 8]); near(t.rows[0].end, 1818);
  const tr = C.build("Month,Account,Value,Deposits,Withdrawals,Transfers In,Transfers Out\n2026-01-31,A,1000,0,0,0,0\n2026-02-28,A,1500,0,0,500,0\n2026-03-31,A,1200,0,0,0,(300)\n"); near(tr.rows[0].gross, 0); near(tr.rows[1].gross, 0);
  assert.equal(n([H + ",Excluded", ...rows("A", 1000, ",No"), ...rows("B", 800, ",Yes")].join("\n")), 1); assert.equal(n([H + ",In composite", ...rows("A", 1000, ",Yes"), ...rows("B", 800, ",No")].join("\n")), 1); assert.equal(n([H + ",Include", ...rows("A", 1000, ",X"), ...rows("B", 800, ",")].join("\n")), 1); assert.equal(n([H + ",Include", ...rows("A", 1000, ",No"), ...rows("B", 800, ",")].join("\n")), 1);
  assert.deepEqual(C.build(["Month,Account,Beginning Value,Ending Value,Flow", "2026-01-31,A,800,1000,0", "2026-02-28,A,1000,1010,0"].join("\n")).rows.map((x) => [x.m, x.base, x.end]), [["2026-01", 800, 1000], ["2026-02", 1000, 1010]]); stops(() => C.build([H, ...rows("A", 1000), "2026-05-31,1.2E+11,5,0"].join("\n")), /shortened the account number on line 6/); stops(() => C.build([H, ...rows("A", 1000), "2026-05-31,A,x,0"].join("\n")), /Line 6 .*\u201cx\u201d under Value/);
  assert.ok(has(go({ returns: [H, ...Array.from({ length: 21 }, (_, i) => `${me(2025, i + 1)},A,${1000 * 1.01 ** i},0`), "2026-10-31,Total,9,0"].join("\n") }), "skipped"));
});

test("choosing columns: contents matter as well as names, close calls are reported, and a choice overrides the guess", () => {
  const f = "Account,Fee,Total Fee,Value\nA,1250,1300,500000\nB,1000,1040,400000\n", asked = (() => { try { F.unasked.billing(f); } catch (x) { return x; } })(); assert.ok(asked && asked.ask); assert.deepEqual(asked.grid.must, ["fee"]); assert.deepEqual(asked.grid.mustCols, [1, 2]); assert.equal(F.billing(f, { fee: 2 }).map.fee, 2); assert.equal(F.billing(f, { fee: 2 }).doubts.length, 0);
  assert.equal(F.billing("Account,Value,Fee,Custodian\nA,1,1,Schwab").map.cust, -1); assert.equal(F.billing("Account Owner,Account Number,Value,Fee\nPat,77,1,1").map.account, 1); assert.equal(F.billing("Account,Value,Fee,Household\nDay,1,1,Day\nB,1,1,Day").line, 1);
  let e; try { F.billing("Account,Value\nA,1"); } catch (x) { e = x; } assert.match(e.message, /Fee charged column .*Choose it below/); assert.equal(e.grid.rows.length, 1);
  const k = G.keyer([["00123", "7-1"], ["123", "71"]]); assert.equal(k("00123"), k("123")); assert.equal(k("7-1"), k("71")); const j = G.keyer([["0012", "12"]]); assert.notEqual(j("0012"), j("12"));
});

test("Excel percents keep their sign, so 1.25% can't be taken for 0.0125 of a percent", () => {
  const ws = X.utils.aoa_to_sheet([["Date", "Gross"], ...Array.from({ length: 3 }, (_, i) => [{ t: "s", v: me(2025, i + 1) }, { t: "n", v: 0.0125, z: "0.0%" }])]), wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, "S"); const r = T.read(I.readWorkbook(X, X.read(X.write(wb, { type: "buffer", bookType: "xlsx" }), { type: "buffer", cellNF: true }), false).all[0].csv); assert.ok(r.sure); near(r.gross[0], 0.0125);
});

test("each column keeps its own units, merged cells are filled, and two strategies are never blended", () => {
  const m = (g, b) => T.read("Date,Gross,Benchmark\n" + Array.from({ length: 12 }, (_, i) => [me(2025, i + 1), g(i), b(i)].join(",")).join("\n")); let r = m(() => "1.2%", () => "0.01"); near(r.bench[0], 0.01); near(r.gross[0], 0.012); assert.equal(r.sure, false); r = m((i) => 100 * 1.01 ** i, () => "1%"); near(r.gross[3], 0.01); near(r.bench[3], 0.01); assert.equal(r.D.length, 11);
  const H = "Month,Account,Value,Flow,Composite", a = (id, c) => Array.from({ length: 3 }, (_, i) => `${me(2026, i + 1)},${id},1000,0,${c}`); stops(() => C.build([H, ...a("A", "Growth"), ...a("B", "Income")].join("\n")), /more than one strategy: Growth, Income/); assert.equal(C.build([H, ...a("A", "Growth"), ...a("B", "Growth")].join("\n")).accounts, 2);
  assert.equal(C.looksLike("Date,Portfolio,Index Value\n2026-01-31,1.2%,100\n2026-02-28,1.1%,101\n2026-03-31,1%,102"), false); assert.equal(go({ returns: months(2025, 21, () => "1%"), benchName: "B", bench: "Date,S&P 500,Russell 2000\n" + Array.from({ length: 24 }, (_, i) => `${me(2025, i + 1)},1%,2%`).join("\n"), readBench: { map: { bench: 1 } } }).per["1"].bench > 0.12, true); assert.throws(() => go({ returns: months(2025, 21, () => "1%"), benchName: "B", bench: "Date,S&P 500,Russell 2000\n2025-01-31,1%,2%\n2025-02-28,1%,2%" }), /More than one column in your benchmark file/);
  const ws = X.utils.aoa_to_sheet([["Household", "Account", "Value", "Fee"], ["Smith", "A", 1, 1], [null, "B", 1, 1], ["", "C", 1, 1]]); ws["!merges"] = [{ s: { r: 1, c: 0 }, e: { r: 2, c: 0 } }]; const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, "S"); assert.deepEqual(I.readWorkbook(X, X.read(X.write(wb, { type: "buffer", bookType: "xlsx" }), { type: "buffer", cellNF: true }), false).all[0].csv.trim().split("\n").map((l) => l.split(",")[0]), ["Household", "Smith", "Smith", ""]);
});
