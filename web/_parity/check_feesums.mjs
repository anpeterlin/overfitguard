// How the money columns of a file add up: a fee, what was added or taken off, and the fee after it; a total, what is left out, and the value after it.
// Each case once gave a wrong answer without a word. Every fee expected here was worked out by hand.
// Run: node --test web/_parity/check_feesums.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url), F = require("../feecheck.js"), B = require("../feebill.js"), P = require("../proof.js");
const S = { method: "tiered", tiers: [{ upTo: 1e6, rate: 0.01 }, { upTo: 3e6, rate: 0.008 }, { upTo: Infinity, rate: 0.006 }] }, base = { ppy: 4, days: "period", from: "2026-07-01", to: "2026-09-30", households: true, schedules: [S], minimum: 0, tolerance: 1, basis: "end" };
const check = (billing, x = {}) => F.check({ ...base, billing, ...x }), bill = (billing, x = {}) => B.run({ ...base, billing, ...x }), stop = (f) => { try { f(); } catch (e) { assert.ok(e instanceof P.ProofError && e.grid, e.stack); return e; } assert.fail("it went ahead"); };
const got = (r) => r.rows.map((x) => [x.id, x.charged, x.ok]), fees = (b) => Object.fromEntries(b.r.rows.map((x) => [x.id, x.charged]));
// the way the page goes: the table with its answers, then the reading with every use given
const table = (g) => F.columns(g), use = (l, name) => { const q = l.find((z) => z.name === name); return q.use; }, put = (l, name, u) => F.choose(l, l.find((z) => z.name === name).j, u);
const span = { from: Date.parse(base.from), to: Date.parse(base.to) }, read = (csv, kind = "billing") => { try { return F[kind](csv, null, "end", [], span); } catch (e) { assert.ok(e.grid, e.stack); return e.grid; } }, page = (csv, answers = {}) => { let l = table(read(csv)); for (const n of Object.keys(answers)) l = put(l, n, answers[n]); return { l, run: () => check(csv, { maps: { billing: F.mapOf(l) } }) }; };

test("an adjustment that was added is part of the fee the client paid, whatever the three columns are called", () => {
  const f = (b, m, t, rows) => `Account,Billable Value,${b},${m},${t}\n` + rows.map((r) => r.join(",")).join("\n") + "\n", up = [[1001, 900000, 2250, 0, 2250], [1002, 400000, 1000, 150, 1150], [1003, 600000, 1500, 0, 1500]];
  for (const [b, m, t] of [["Period Fee", "Fee Adjustment", "Total Fee Due"], ["Management Fee", "Adjustment", "Total Fee"], ["Base Fee", "Fee Adjustment", "Total Fee"], ["Fee", "Adjustment", "Amount Billed"], ["Calculated Fee", "Adjustment", "Billed Fee"], ["Fee Amount", "Adjustment Amount", "Billed Amount"], ["Quarterly Fee", "Flow Adjustment", "Total Due"]]) {
    const r = check(f(b, m, t, up)); assert.deepEqual(got(r), [["1001", 2250, true], ["1002", 1150, false], ["1003", 1500, true]], t); assert.equal(r.over, 150); assert.ok(r.notes.includes(`\u201c${b}\u201d plus \u201c${m}\u201d is \u201c${t}\u201d, on every row. We tested \u201c${t}\u201d.`), r.notes.join("\n"));
    const l = page(f(b, m, t, up)); assert.equal(use(l.l, t), "fee"); assert.equal(l.run().over, 150); assert.match(l.l.find((q) => q.name === m).note, /It is already added in/); assert.ok(l.run().notes.some((n) => n.includes(`plus \u201c${m}\u201d is`))); }
  // the headings leave it open: ask, with a row of the file
  const e = stop(() => check(f("Net Fees", "Adjustments", "Net Due", up))); assert.match(e.message, /for 1002, \u201cNet Fees\u201d is \$1,000\.00 and \u201cNet Due\u201d is \$1,150\.00\. \u201cNet Due\u201d is \u201cNet Fees\u201d plus \u201cAdjustments\u201d, on every row\. Choose the one the client paid\./);
  const p = page(f("Net Fees", "Adjustments", "Net Due", up), { "Net Due": "fee" }); assert.equal(F.unsaid(p.l), ""); assert.equal(p.run().over, 150); const p2 = page(f("Net Fees", "Adjustments", "Net Due", up), { "Net Fees": "fee" }); assert.equal(p2.run().over, 0); assert.ok(p2.run().notes.some((n) => /We tested \u201cNet Fees\u201d, as you chose\./.test(n)));
});

test("adjustments with both signs are one relation, and a credit is still taken off", () => {
  const r = check("Account,Value,Period Fee,Adjustment,Total Fee\n1001,900000,2250,-250,2000\n1002,400000,1000,150,1150\n1003,600000,1500,,1500\n"); assert.deepEqual(got(r), [["1001", 2000, true], ["1002", 1150, false], ["1003", 1500, true]]); assert.equal(r.over, 150);
  assert.ok(r.notes.some((n) => /\u201cPeriod Fee\u201d with \u201cAdjustment\u201d added or taken off is \u201cTotal Fee\u201d/.test(n))); assert.ok(r.notes.some((n) => /1 fee matches before a credit was taken off: 1001, \$250\.00\./.test(n)));
  for (const [h, sign] of [["Credit", 1], ["Adjustment", -1], ["Fee Credit", -1], ["Refund", 1]]) { const c = check(`Account,Value,Gross Fee,${h},Net Fee\n1001,900000,2350,${sign * 100},2250\n1002,400000,1000,,1000\n`); assert.deepEqual(got(c), [["1001", 2250, true], ["1002", 1000, true]], h); assert.ok(c.notes.some((n) => n.includes(`\u201cGross Fee\u201d less \u201c${h}\u201d is \u201cNet Fee\u201d`)), c.notes.join("\n")); }
  // the credit the headings call a credit, though the total is higher: two meanings fit
  assert.match(stop(() => check("Account,Value,Advisory Fee,Credits,Total Fee\n1001,900000,2250,0,2250\n1002,400000,1000,150,1150\n")).message, /Choose the one the client paid/);
  // it adds up on some rows only
  assert.match(stop(() => check("Account,Value,Fee,Adjustment,Total Due\n1001,900000,2250,50,2300\n1002,400000,1000,150,1190\n")).message, /\u201cTotal Due\u201d is \u201cFee\u201d plus \u201cAdjustment\u201d for 1001, but not for 1002\./);
  // the total also has something that isn't a fee: a tax or an old balance is left alone, anything else is asked about
  assert.equal(check("Account,Value,Fee,Sales Tax,Total Due\n1001,900000,2250,180,2430\n1002,400000,1000,80,1080\n").over, 0); assert.match(stop(() => check("Account,Value,Fee,Late Charge,Total Due\n1001,900000,2250,0,2250\n1002,400000,1000,150,1150\n")).message, /\u201cTotal Due\u201d is \u201cFee\u201d plus \u201cLate Charge\u201d/);
});

test("assets left out that the value no longer holds are never taken off again", () => {
  const rows = [[1001, 950000, 50000, 900000, 2250], [1002, 400000, 0, 400000, 1000], [1003, 700000, 100000, 600000, 1500]], f = (h, n = 5, l = rows) => ["Account", ...h, "Fee"].slice(0, n).join(",") + "\n" + l.map((r) => r.slice(0, n).join(",")).join("\n") + "\n";
  for (const h of [["Total Market Value", "Excluded Assets", "Billable Market Value"], ["Market Value", "Excluded Value", "Billed Value"], ["Account Value", "Excluded", "Billable Value"], ["Total Value", "Unbilled Assets", "Billable Assets"], ["Market Value", "Non-Billable Assets", "Billable AUM"], ["Market Value", "Exclusions", "Fee Basis"], ["Total Assets", "Excluded Amount", "Net Billable Value"], ["Total Value", "Cash", "Billable Value"]]) {
    const r = check(f(h)); assert.deepEqual([r.over, r.under, r.bad.length], [0, 0, 0], h.join()); assert.deepEqual(fees(bill(f(h, 4))), { 1001: 2250, 1002: 1000, 1003: 1500 }, h.join()); const p = page(f(h)); assert.equal(p.run().over, 0, h.join()); }
  const h = ["Total Value", "Excluded", "Billable Value"], p = page(f(h)); assert.equal(use(p.l, "Excluded"), "taken"); assert.ok(check(f(h)).notes.includes("\u201cBillable Value\u201d already has \u201cExcluded\u201d taken off, so we didn\u2019t take it off again."));
  assert.match(F.confirmedText([{ role: "Billing file", kind: "billing", name: "x.csv", on: "2026-10-01", cols: F.confirmed(p.l, p.l) }]), /Excluded<\/th><td>Left out, already taken off the value/);
  // the person can't have it taken off twice, nor left in
  const two = put(p.l, "Excluded", "excluded"), again = F.columns(read(f(h)), two); assert.match(F.unsaid(again), /\u201cTotal Value\u201d less \u201cExcluded\u201d is \u201cBillable Value\u201d, on every row, so it is already taken off/); assert.match(F.unsaid(F.columns(read(f(h)), put(p.l, "Total Value", "value"))), /\u201cTotal Value\u201d still holds it/);
  // negative amounts, two columns left out, and rows where it is still in the value
  assert.equal(check(f(h, 5, rows.map((r) => [r[0], r[1], -r[2], r[3], r[4]]))).bad.length, 0); assert.equal(check("Account,Total Value,Cash,Excluded,Billable Value,Fee\n1001,970000,20000,50000,900000,2250\n1002,400000,0,0,400000,1000\n1003,710000,10000,100000,600000,1500\n").bad.length, 0);
  const some = check(f(h, 5, [...rows, [1004, 500000, 100000, 500000, 1250]])); assert.deepEqual(some.bad.map((x) => [x.id, x.cause, x.diff]), [["1004", "excluded", 250]]); assert.ok(some.notes.some((n) => /It still holds it for 1004, so there we did\./.test(n)));
  // it adds up for one account and not for another: ask, with both
  const e = stop(() => check(f(h, 5, [...rows, [1004, 500000, 100000, 450000, 1125]]))); assert.match(e.message, /For 1001 it is, and for 1004 the columns don\u2019t add up/); assert.equal(check(f(h, 5, [...rows, [1004, 500000, 100000, 450000, 1125]]), { maps: { billing: F.mapOf(put(table(e.grid), "Excluded", "taken")) } }).bad.length, 0);
});

test("what was left out still counts where it should: the steps, the agreements list and the custodian\u2019s value", () => {
  const f = "Account,Total Value,Excluded,Billable Value,Fee,Custodian Value\n1001,1200000,300000,900000,2250,1200000\n1002,400000,0,400000,1000,400000\n", y = { leftRate: "yes" };
  assert.equal(check(f).bad.length, 0); const r = check(f, y); assert.equal(r.rows[0].expected, 2175); assert.ok(r.turned.some((q) => q.key === "leftRate"));      // 1,200,000 costs 11,600 a year, 0.9667%, on 900,000
  const terms = (x) => `Account,Agreed rate,Excluded\n1001,,${x}\n1002,,\n`; assert.equal(check(f, { terms: terms(300000) }).bad.length, 0); const t = check(f, { terms: terms(400000) }); assert.deepEqual([t.rows[0].expected, t.rows[0].value, t.rows[0].excluded], [2000, 1200000, 400000]);
  assert.deepEqual(fees(bill(f, { terms: terms(300000) })), { 1001: 2250, 1002: 1000 });
  const j = F.join("billing", [{ name: "a.csv", csv: f }, { name: "b.csv", csv: "Account,Value,Excluded,Fee\n2001,500000,100000,1000\n" }], "end", [], span); assert.deepEqual(got(check(j.csv, { maps: { billing: j.map } })), [["1001", 2250, true], ["1002", 1000, true], ["2001", 1000, true]]);
});
