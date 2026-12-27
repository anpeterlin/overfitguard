// Client accounts combined into one record (web/composite.js): who counts, when, and what stops it. Every expected figure is a sum done by hand.
// Run: node --test web/_parity/check_composite.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url), C = require("../composite.js"), P = require("../proof.js");
const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-12, `${a} is not ${b}`), stops = (rows, re) => assert.throws(() => C.build(csv(rows)), (e) => e instanceof P.ProofError && re.test(e.message), String(re));
const csv = (rows) => (typeof rows === "string" ? rows : rows.map((r) => r.join(",")).join("\n")) + "\n", go = (rows) => C.build(csv(rows)), iso = (t) => new Date(t).toISOString().slice(0, 10);
const HEAD = ["Date", "Account", "Value", "Flow", "Fee"], ONE = [HEAD, ["2025-11-30", "A", 1000, 0, 0], ["2025-12-31", "A", 1100, 0, 0], ["2026-01-31", "A", 1100, 0, 0]];

test("months run over the end of a year, in any row order, and the record starts at the end of the month before", () => {
  const c = go([HEAD, ONE[3], ONE[1], ONE[2]]); assert.deepEqual(c.rows.map((r) => r.m), ["2025-12", "2026-01"]); assert.deepEqual(c.R.D.map(iso), ["2025-12-31", "2026-01-31"]); assert.equal(iso(c.R.start), "2025-11-30"); assert.equal(c.R.ppy, 12); assert.equal(c.unit, "month"); near(c.R.net[0], 0.1); near(c.R.net[1], 0); assert.equal(c.accounts, 1); assert.equal(c.R.bench, null);
  const feb = go([HEAD, ["2024-01-31", "A", 100, 0, 0], ["2024-02-29", "A", 103, 0, 0]]); assert.equal(iso(feb.R.D[0]), "2024-02-29"); assert.equal(iso(feb.R.start), "2024-01-31");
  const q = go([HEAD, ["2025-09-30", "A", 100, 0, 0], ["2025-12-31", "A", 110, 0, 0], ["2026-03-31", "A", 121, 0, 0]]); assert.deepEqual(q.R.D.map(iso), ["2025-12-31", "2026-03-31"]); assert.equal(iso(q.R.start), "2025-09-30"); assert.equal(q.R.ppy, 4); assert.equal(q.unit, "quarter"); near(q.R.net[1], 0.1);
  const two = go([HEAD, ONE[1], ["2026-02-28", "A", 1100, 0, 0]]); assert.equal(two.unit, "quarter"); near(two.R.net[0], 0.1);      // two rows three months apart are one quarter
});

test("weights, money moved and fees: two accounts worked out on paper", () => {
  // A: 1000 to 1100, 10 of fees. B: 500 to 600 with 40 paid in. Gains 100 and 60, over 1000 and 500 + 20.
  const c = go([HEAD, ["2026-01-31", "A", 1000, 0, 0], ["2026-01-31", "B", 500, 0, 0], ["2026-02-28", "A", 1100, 0, 10], ["2026-02-28", "B", 600, 40, 5]]), r = c.rows[0];
  near(r.net, 160 / 1520); near(r.gross, 175 / 1520); assert.equal(r.n, 2); assert.equal(r.base, 1520); assert.equal(r.end, 1700); assert.equal(c.used, 2); near(c.R.gross[0], 175 / 1520); near(c.R.net[0], 160 / 1520); assert.equal(c.hasFee, true);
  const no = go(ONE.map((x) => x.slice(0, 4))); assert.equal(no.hasFee, false); assert.equal(no.R.net, null, "without a fee column nothing is called after fees"); near(no.R.gross[0], 0.1);
});

test("money in and out in separate columns, whichever sign the custodian gives withdrawals", () => {
  const head = ["Date", "Account", "Value", "Contributions", "Withdrawals", "Transfers in", "Transfers out"];
  // 1000 at the start; 100 and 50 in, 30 and 20 out: net 100. Ends at 1155, so it made 55 on 1000 + 50.
  for (const sign of [1, -1]) near(go([head, ["2026-01-31", "A", 1000, 0, 0, 0, 0], ["2026-02-28", "A", 1155, 100, 30 * sign, 50, 20 * sign]]).rows[0].gross, 55 / 1050);
  near(go([head, ["2026-01-31", "A", 1000, 0, 0, 0, 0], ["2026-02-28", "A", 1100, "", "", "", ""]]).rows[0].gross, 0.1);      // empty means no money moved
  for (const [col, v, flow] of [["Contributions", 100, 100], ["Withdrawals", 100, -100], ["Transfers in", 100, 100], ["Transfers out", 100, -100]]) near(go([["Date", "Account", "Value", col], ["2026-01-31", "A", 1000, 0], ["2026-02-28", "A", 1050 + flow, v]]).rows[0].gross, 50 / (1000 + flow / 2));
  stops([["Date", "Account", "Value"], ["2026-01-31", "A", 1000], ["2026-02-28", "A", 1100]], /Add a column named Flow.*deposits would look like gains/);
});

test("a missing month is asked for, unless the account had closed", () => {
  const two = [HEAD, ...["2026-01-31", "2026-02-28", "2026-03-31", "2026-04-30"].map((d) => [d, "A", 1000, 0, 0])];
  stops([...two, ["2026-01-31", "B", 500, 0, 0], ["2026-03-31", "B", 500, 0, 0], ["2026-04-30", "B", 500, 0, 0]], /Account B has no row for 2026-02\. Add it, or show a value of 0 for the month it closed\./);
  // B closes in February and comes back in April: March needs no row, and neither February nor April is a full month for it
  const c = go([...two, ["2026-01-31", "B", 500, 0, 0], ["2026-02-28", "B", 0, -500, 0], ["2026-04-30", "B", 700, 700, 0]]); assert.deepEqual(c.rows.map((r) => r.n), [1, 1, 1]); assert.deepEqual(c.members[1], { id: "B", from: "", to: "", count: 0, closed: false, left: 0, why: "" });
  const q = (d) => [d, "A", 1000, 0, 0]; stops([HEAD, q("2025-03-31"), q("2025-06-30"), q("2025-09-30"), q("2026-03-31")], /no row for 2025-12.*for the quarter it closed/);
  // Nobody invested in March: a record can't jump over it
  stops([HEAD, ["2026-01-31", "A", 100, 0, 0], ["2026-02-28", "A", 100, 0, 0], ["2026-03-31", "A", 0, -100, 0], ["2026-04-30", "B", 100, 100, 0], ["2026-05-31", "B", 100, 0, 0]], /No account held money for all of 2026-03.*hole/);
  stops([HEAD, ["2026-01-31", "A", 100, 0, 0], ["2026-06-30", "A", 100, 0, 0]], /one row for each account and month/); stops([HEAD, ["2026-01-31", "A", 100, 0, 0], ["2026-02-28", "A", 0, -100, 0]], /No account in the file has a full month to measure/);
});

test("months beat quarters only when there are more of them", () => {
  // One account reported monthly for a year, one row late: the single quarter-long gap is a missing month, not a change of step
  const m = ["01-31", "02-28", "03-31", "04-30"].map((d) => ["2026-" + d, "A", 100, 0, 0]); stops([HEAD, ...m, ["2026-07-31", "A", 100, 0, 0]], /no row for 2026-05/);
});

test("impossible rows stop, by name", () => {
  const with2 = (r) => [HEAD, ["2026-01-31", "A", 1000, 0, 0], r];
  stops([...with2(["2026-02-28", "A", 1000, 0, 0]), ["2026-02-15", "A", 990, 0, 0]], /Account A has two rows for 2026-02/); stops(with2(["2026-02-28", "A", -5, 0, 0]), /Account A has a value below zero in 2026-02/); stops(with2(["2026-02-28", "A", "", 0, 0]), /Line 3 of the accounts file has nothing under Value/); stops(with2(["2026-02-28", "A", 1000, "abc", 0]), /Line 3 .*\u201cabc\u201d under Flow, which isn\u2019t a number/);
  stops(with2(["2026-02-28", "A", 10, -2500, 0]), /Account A took out more than it held in 2026-02/); stops(with2(["2026-02-28", "A", 10, -2000, 0]), /took out more than it held/);      // 1000 less half of 2000 leaves nothing to earn on
  stops(with2(["soon", "A", 1000, 0, 0]), /date we could not read: \u201csoon\u201d/); stops([HEAD, ["2026-01-31", "1.23E+11", 1000, 0, 0], ["2026-02-28", "1.23E+11", 1000, 0, 0]], /Excel shortened the account number on line 2/);
});

test("two strategies in one file are never blended", () => {
  const f = (a, b, head = "Strategy") => [["Date", "Account", "Value", "Flow", head], ["2026-01-31", "A", 100, 0, a], ["2026-02-28", "A", 110, 0, a], ["2026-01-31", "B", 100, 0, b], ["2026-02-28", "B", 90, 0, b]];
  stops(f("Growth", "Income"), /\u201cStrategy\u201d names more than one strategy: Growth, Income\. Keep only the rows for one strategy/); stops(f("Growth", "Income", "Model"), /\u201cModel\u201d names more than one/);
  for (const [a, b] of [["Growth", "Growth"], ["Growth", "GROWTH"], ["Growth", ""], ["Growth", "N/A"]]) near(go(f(a, b)).rows[0].gross, 0);      // one name, however it is written
  near(go(f("Yes", "No", "In composite")).rows[0].gross, 0.1);      // a yes and no column says who belongs, not which strategy
});

test("who is left out: by Include, by Leave out, and what the record of members says", () => {
  const f = (head, a, b, why = "") => [["Date", "Account", "Value", "Flow", head, "Reason"], ["2026-01-31", "A", 100, 0, a, ""], ["2026-02-28", "A", 110, 0, a, ""], ["2026-01-31", "B", 300, 0, b, why], ["2026-02-28", "B", 270, 0, b, why]];
  for (const [head, a, b] of [["Include", "yes", "no"], ["Include", "", "no"], ["Include", "Y", ""], ["Include", "1", "0"], ["Include", "x", ""], ["Exclude", "", "yes"], ["Exclude", "no", "Y"], ["Exclude", "0", "1"]]) {
    const c = go(f(head, a, b, "Client\u2019s own stock")); near(c.rows[0].gross, 0.1); assert.equal(c.rows[0].n, 1, head + a + b); assert.equal(c.left, 1); near(c.all.gross[0], (10 - 30) / 400);      // everyone together, for comparison
    assert.deepEqual(c.members[1], { id: "B", from: "", to: "", count: 0, closed: false, left: 1, why: "Client\u2019s own stock" }); assert.equal(c.members[0].left, 0); assert.equal(c.members[0].why, ""); }
  const all = go(f("Include", "yes", "yes")); assert.equal(all.left, 0); assert.equal(all.all, null); near(all.rows[0].gross, -20 / 400); near(go(f("Include", "", "")).rows[0].gross, -20 / 400);
  stops(f("Include", "no", "no"), /No account in the file has a full month/);
});

test("the members list: first and last month counted, closed or not, safe to open in Excel", () => {
  const c = go([HEAD, ...["2026-01-31", "2026-02-28", "2026-03-31"].map((d) => [d, "A", 100, 0, 0]), ["2026-01-31", "B", 100, 0, 0], ["2026-02-28", "B", 100, 0, 0], ["2026-03-31", "B", 0, -100, 0], ["2026-01-31", "C", 100, 0, 0], ["2026-02-28", "C", 100, 0, 0]]);
  assert.equal(C.membersCsv(c), "account,first_month_counted,last_month_counted,months_counted,months_left_out,closed,reason_left_out\nA,2026-02,2026-03,2,0,no,\nB,2026-02,2026-02,1,0,yes,\nC,2026-02,2026-02,1,0,yes,\n");
  assert.deepEqual(["=1+1", "+1", "-1", "@x", "a,b", 'say "x"', "plain", "a\nb"].map(C.q), ["\"'=1+1\"", "\"'+1\"", "\"'-1\"", "\"'@x\"", '"a,b"', '"say ""x"""', "plain", '"a\nb"']);
});

test("big money moves are counted and odd returns are listed", () => {
  const f = (v, flow, fee = 0) => go([HEAD, ["2026-01-31", "A", 1000, 0, 0], ["2026-02-28", "A", v, flow, fee]]); assert.equal(f(1100, 100).big, 0, "a tenth is not big"); assert.equal(f(1101, 101).big, 1); assert.equal(f(850, -150).big, 1);
  assert.deepEqual(f(1400, 0).odd, []); assert.deepEqual(f(1390, 0, 20).odd, [{ id: "A", m: "2026-02", r: 0.41 }]); assert.equal(f(580, 0).odd[0].r, -0.42);
});

test("a file of accounts is told from a file of returns", () => {
  assert.equal(C.looksLike(csv(ONE)), true); assert.equal(C.looksLike("Date,Return\n2026-01-31,1%\n2026-02-28,2%\n"), false); assert.equal(C.looksLike("Date,Account,Return\n2026-01-31,A,1%\n2026-02-28,A,2%\n"), false); assert.equal(C.looksLike("Date,Value\n2026-01-31,100\n2026-02-28,101\n"), false); assert.equal(C.looksLike(""), false);
});

test("any column may come first in the file", () => {
  const head = ["Date", "Account", "Value", "Contributions", "Withdrawals", "Fee", "Include", "Exclude"], rows = [["2026-01-31", "A", 1000, 0, 0, 0, "yes", ""], ["2026-02-28", "A", 1155, 100, 0, 5, "yes", ""], ["2026-01-31", "B", 500, 0, 0, 0, "yes", ""], ["2026-02-28", "B", 500, 0, 60, 0, "yes", ""], ["2026-01-31", "C", 900, 0, 0, 0, "no", ""], ["2026-02-28", "C", 990, 0, 0, 0, "no", ""], ["2026-01-31", "D", 900, 0, 0, 0, "yes", "yes"], ["2026-02-28", "D", 990, 0, 0, 0, "yes", "yes"]];
  for (let k = 0; k < head.length; k++) { const turn = (r) => [...r.slice(k), ...r.slice(0, k)], text = [head, ...rows].map(turn), c = go(text); assert.equal(c.rows[0].n, 2, head[k]); near(c.R.net[0], (55 + 60) / (1050 + 470)); near(c.R.gross[0], 120 / 1520); assert.equal(C.looksLike(csv(text)), true, head[k]); }
  near(go([["Flow", "Date", "Account", "Value"], [0, "2026-01-31", "A", 1000], [100, "2026-02-28", "A", 1155]]).rows[0].gross, 55 / 1050); stops([["Date", "Account", "Value"], ["2026-01-31", "A", 1000], ["2026-02-28", "A", 1100]], /Flow/); stops([["Notes", "Date", "Account", "Value"], ["", "2026-01-31", "A", 1000], ["", "2026-02-28", "A", 1100]], /Add a column named Flow/);
});

test("an empty flow is no flow, and an account funded from nothing starts the month after", () => {
  near(go([["Date", "Account", "Value", "Flow"], ["2026-01-31", "A", 10, ""], ["2026-02-28", "A", 11, ""]]).rows[0].gross, 0.1);
  const c = go([HEAD, ["2026-01-31", "A", 100, 0, 0], ["2026-02-28", "A", 100, 0, 0], ["2026-03-31", "A", 100, 0, 0], ["2026-01-31", "B", 0, 0, 0], ["2026-02-28", "B", 130, 100, 0], ["2026-03-31", "B", 143, 0, 0]]); assert.deepEqual(c.rows.map((r) => r.n), [1, 2]); near(c.rows[0].net, 0); near(c.rows[1].net, 13 / 230); assert.deepEqual([c.members[1].from, c.members[1].count, c.members[1].left], ["2026-03", 1, 0]);
  stops([HEAD, ["2026-01-31", "A", 100, 0, 0], ["2026-02-28", "A", 100, 0, 0], ["2026-05-31", "A", 100, 0, 0]], /no row for 2026-03\. .*for the month it closed/);      // as many long steps as short ones: months, with some missing
});

test("a reason given once is kept, and columns that only sound like a strategy don't stop the file", () => {
  const c = go([["Date", "Account", "Value", "Flow", "Include", "Reason"], ["2026-01-31", "A", 100, 0, "yes", ""], ["2026-02-28", "A", 110, 0, "yes", ""], ["2026-01-31", "B", 100, 0, "no", "Too small"], ["2026-02-28", "B", 100, 0, "no", ""]]); assert.equal(c.members[1].why, "Too small");
  const f = (head, a, b, acct = "Account") => [["Date", acct, "Value", "Flow", head], ["2026-01-31", "A", 100, 0, a], ["2026-02-28", "A", 110, 0, a], ["2026-01-31", "B", 100, 0, b], ["2026-02-28", "B", 100, 0, b]];
  near(go(f("Strategy start date", "2020-01-01", "2021-05-01")).rows[0].gross, 0.05); near(go(f("Follows the model", "Yes", "No")).rows[0].gross, 0.05); near(go(f("Notes", "", "", "Model account")).rows[0].gross, 0.05);
});
