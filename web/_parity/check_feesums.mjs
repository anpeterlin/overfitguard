// How the money columns of a file add up: a fee, what was added or taken off, and the fee after it; a total, what is left out, and the value after it.
// Each case once gave a wrong answer without a word. Every fee expected here was worked out by hand.
// Run: node --test web/_parity/check_feesums.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url), F = require("../feecheck.js"), B = require("../feebill.js"), P = require("../proof.js");
const { likely, press } = await import("./clerk.mjs"); likely(F);      // the questions on a billing file get the answer marked as likely; check_feeblind.mjs tests the questions
const S = { method: "tiered", tiers: [{ upTo: 1e6, rate: 0.01 }, { upTo: 3e6, rate: 0.008 }, { upTo: Infinity, rate: 0.006 }] }, base = { ppy: 4, days: "period", from: "2026-07-01", to: "2026-09-30", households: true, schedules: [S], minimum: 0, tolerance: 1, basis: "end" };
const check = (billing, x = {}) => F.check({ ...base, billing, ...x }), bill = (billing, x = {}) => B.run({ ...base, billing, ...x }), stop = (f) => { try { f(); } catch (e) { assert.ok(e instanceof P.ProofError && e.grid, e.stack); return e; } assert.fail("it went ahead"); };
const got = (r) => r.rows.map((x) => [x.id, x.charged, x.ok]), fees = (b) => Object.fromEntries(b.r.rows.map((x) => [x.id, x.charged]));
// the way the page goes: the table with its answers, then the reading with every use given
const table = (g) => F.columns(g), use = (l, name) => { const q = l.find((z) => z.name === name); return q.use; }, put = (l, name, u) => F.choose(l, l.find((z) => z.name === name).j, u);
const span = { from: Date.parse(base.from), to: Date.parse(base.to) }, read = (csv, kind = "billing") => { try { return F[kind](csv, null, "end", [], span); } catch (e) { assert.ok(e.grid, e.stack); return e.grid; } }, page = (csv, answers = {}) => { let l = press(F, table(read(csv))); for (const n of Object.keys(answers)) l = press(F, put(l, n, answers[n])); return { l, run: () => check(csv, { maps: { billing: F.mapOf(l) } }) }; };

test("an adjustment that was added may be this period's or an earlier one's: asked once, and either answer is followed", () => {
  const f = (b, m, t, rows) => `Account,Billable Value,${b},${m},${t}\n` + rows.map((r) => r.join(",")).join("\n") + "\n", up = [[1001, 900000, 2250, 0, 2250], [1002, 400000, 1000, 150, 1150], [1003, 600000, 1500, 0, 1500]];
  for (const [b, m, t] of [["Period Fee", "Fee Adjustment", "Total Fee Due"], ["Management Fee", "Adjustment", "Total Fee"], ["Base Fee", "Fee Adjustment", "Total Fee"], ["Fee", "Adjustment", "Amount Billed"], ["Calculated Fee", "Adjustment", "Billed Fee"], ["Fee Amount", "Adjustment Amount", "Billed Amount"], ["Net Fees", "Adjustments", "Net Due"]]) {
    const r = check(f(b, m, t, up)); assert.deepEqual(got(r), [["1001", 2250, true], ["1002", 1000, true], ["1003", 1500, true]], t); assert.deepEqual([r.over, r.partAsks.map((q) => [q.head, q.how, q.fits.map((x) => [x.id, x.with, x.without])])], [0, [[m, "when", [["1002", 1150, 1000]]]]], t); assert.ok(r.notes.includes(`\u201c${b}\u201d plus \u201c${m}\u201d is \u201c${t}\u201d, on every row. We tested \u201c${b}\u201d, as you chose.`), r.notes.join("\n"));
    const l = page(f(b, m, t, up)), as = (u) => { const q = page(f(b, m, t, up), { [m]: u }).run(); return [q.over, q.loose.length]; }; assert.equal(use(l.l, b), "fee"); assert.equal(press(F, put(l.l, t, "fee")).find((q) => q.name === t).use, "fee"); assert.deepEqual([as("part"), as("past")], [[150, 0], [0, 0]], t); assert.match(l.l.find((q) => q.name === m).note, /\$150\.00 charged/); assert.ok(l.run().notes.some((n) => n.includes(`plus \u201c${m}\u201d is`))); }
  const p2 = page(f("Net Fees", "Adjustments", "Net Due", up), { "Net Fees": "fee" }); assert.equal(p2.run().over, 0); assert.ok(p2.run().notes.some((n) => /We tested \u201cNet Fees\u201d, as you chose\./.test(n)));
});

test("adjustments with both signs are one relation, and a credit is still taken off", () => {
  const r = check("Account,Value,Period Fee,Adjustment,Total Fee\n1001,900000,2250,-250,2000\n1002,400000,1000,150,1150\n1003,600000,1500,,1500\n"); assert.deepEqual([got(r), r.loose.map((x) => [x.id, x.cause])], [[["1001", 2250, true], ["1002", 1000, true], ["1003", 1500, true]], [["1002", "part"]]]);
  assert.ok(r.notes.some((n) => /\u201cPeriod Fee\u201d with \u201cAdjustment\u201d added or taken off is \u201cTotal Fee\u201d/.test(n))); assert.ok(r.notes.some((n) => /We set aside \$250\.00 given back under \u201cAdjustment\u201d \(1001\)/.test(n)));
  for (const [h, sign] of [["Credit", 1], ["Adjustment", -1], ["Fee Credit", -1], ["Refund", 1]]) { const c = check(`Account,Value,Gross Fee,${h},Net Fee\n1001,900000,2350,${sign * 100},2250\n1002,400000,1000,,1000\n`); assert.deepEqual([got(c), c.loose.map((x) => [x.id, x.cause])], [[["1001", 2250, true], ["1002", 1000, true]], []], h); assert.ok(c.notes.some((n) => n.includes(`\u201cGross Fee\u201d less \u201c${h}\u201d is \u201cNet Fee\u201d`)), c.notes.join("\n")); }
  // the credit the headings call a credit, though the total is higher: asked
  { const c = "Account,Value,Advisory Fee,Credits,Total Fee\n1001,900000,2250,0,2250\n1002,400000,1000,150,1150\n"; assert.match(stop(() => F.unasked.check({ ...base, billing: c })).message, /Which amount should your agreed rate give\?/); assert.deepEqual(check(c).partAsks.map((q) => q.head), ["Credits"]); }
  // it adds up on some rows only
  { const r = check("Account,Value,Fee,Adjustment,Total Due\n1001,900000,2250,50,2300\n1002,400000,1000,150,1190\n"); assert.deepEqual([r.over, r.loose.map((x) => [x.id, x.cause, x.gap])], [0, [["1002", "gap", 40]]]); assert.match(F.why(r.loose[0]), /Nothing in the file explains the other \$40\.00\./); }
  // the total also has something that isn't the fee: a tax, a late charge or an old balance is set aside
  assert.equal(check("Account,Value,Fee,Sales Tax,Total Due\n1001,900000,2250,180,2430\n1002,400000,1000,80,1080\n").over, 0); { const q = check("Account,Value,Fee,Late Charge,Total Due\n1001,900000,2250,0,2250\n1002,400000,1000,150,1150\n"); assert.deepEqual([q.over, q.loose.length, q.asides.map((z) => [z.head, z.key, z.up])], [0, 0, [["Late Charge", "aside", 150]]]); }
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

const past = (col, now, then, n = 5) => { const A = [["41000001", 900000, 2100, 880000, 2060.61], ["41000002", 600000, 1400, 590000, 1381.55], ["41000003", 800000, 2000, 790000, 1975], ["41000004", 400000, 1000, 390000, 975], ["41000005", 500000, 1250, 480000, 1200]]; return `Account Number,${col},Billable Value,Billed Amount\n` + A.map((a) => `${a[0]},${now},${a[1]},${a[2]}\n`).join("") + A.slice(0, n).map((a) => `${a[0]},${then},${a[3]},${a[4]}\n`).join(""); }, LEE = "Account Number,Household\n41000001,Lee\n41000002,Lee\n41000003,\n41000004,\n41000005,\n";
test("a billing history of several quarters is tested for the period in hand, values and fees from the same rows", () => {
  for (const [col, now, then, n, said] of [["Billing Date", "9/30/2026", "6/30/2026", 5, "Jun 30, 2026"], ["Date", "10/01/2026", "07/01/2026", 5, "Jul 1, 2026"], ["Billing Date", "9/30/2026", "6/30/2026", 1, "Jun 30, 2026"], ["Period End", "9/30/2026", "6/30/2026", 1, "Jun 30, 2026"], ["Value Date", "9/30/2026", "6/30/2026", 5, "Jun 30, 2026"], ["Quarter", "Q3 2026", "Q2 2026", 5, "\u201cQ2 2026\u201d"], ["Billing Date", "9/30/2026", "12/31/2026", 5, "Dec 31, 2026"], ["Billing Period", "2026 Q3", "2026 Q4", 2, "\u201c2026 Q4\u201d"]]) {
    const csv = past(col, now, then, n), r = check(csv, { terms: LEE }), l = page(csv), r2 = check(csv, { terms: LEE, maps: { billing: F.mapOf(l.l) } }); for (const x of [r, r2]) { assert.deepEqual(got(x), [["41000001", 2100, true], ["41000002", 1400, true], ["41000003", 2000, true], ["41000004", 1000, true], ["41000005", 1250, true]], col); assert.equal(x.billed, 7750); }
    const note = r.notes.filter((t) => /left out/.test(t)); assert.equal(note.length, 1); assert.equal(note[0], `We used the rows for Jul 1, 2026 to Sep 30, 2026, and left out ${n === 1 ? "1 row" : n + " rows"} for another period, by \u201c${col}\u201d: ${n} with ${said}. To test them too, use the page for a whole year.`); assert.ok(!r.notes.some((t) => /didn\u2019t use/.test(t)));
    assert.deepEqual(fees(bill(csv.replace("Billed Amount", "Old number"), { terms: LEE })), { 41000001: 2100, 41000002: 1400, 41000003: 2000, 41000004: 1000, 41000005: 1250 }, col); }
  // four quarters, the whole year in one file
  const year = "Account,Quarter,Value,Fee\n" + ["Q1", "Q2", "Q3", "Q4"].map((q, k) => `A,${q} 2026,${400000 + k * 1000},${1000 + k * 2.5}\nB,${q} 2026,${200000 + k * 1000},${500 + k * 2.5}\n`).join(""); assert.deepEqual(got(check(year)), [["A", 1005, true], ["B", 505, true]]);
});

test("rows of one period are all kept: monthly values, several bills in the quarter, one old value on its own", () => {
  const monthly = "Account,Date,Value\nA,2026-07-31,300000\nA,2026-08-31,400000\nA,2026-09-30,500000\n"; assert.equal(bill(monthly, { basis: "average" }).r.rows[0].value, 400000);
  const parts = "Account,Billing Date,Value,Fee\nA,7/31/2026,400000,333.33\nA,8/31/2026,400000,333.33\nA,9/30/2026,400000,333.34\nB,7/31/2026,100000,83.33\nB,8/31/2026,100000,83.33\nB,9/30/2026,100000,83.34\n"; assert.ok(!check(parts).notes.some((t) => /left out .* for another period/.test(t)));
  // an account with only an old row isn't dropped without a word: its date is the finding
  const r = check("Account,Value Date,Value,Fee\nA,9/30/2026,400000,1000\nB,9/30/2026,200000,500\nC,6/30/2026,100000,250\n"); assert.ok(r.rows.concat(r.loose).some((x) => x.id === "C")); assert.ok(r.notes.includes("For C the only row is for Jun 30, 2026, which is another period. We used it. Check that it is this period\u2019s bill."), r.notes.join("\n"));
});

test("a record from before keeps its own reading of a file with two quarters", () => {
  const r = check(past("Billing Date", "9/30/2026", "6/30/2026"), { terms: LEE }), html = F.reportHtml(r, { firm: "X", prepared: "2026-10-05", full: true, files: [] }), s = F.readSnapshot(html); assert.equal(s.valuesMap.one, "yes"); assert.deepEqual(got(check(s.values, { terms: LEE, maps: { billing: s.valuesMap } })), got(r));
  const old = F.readSnapshot(html.replace(/,?"one":"yes"/g, "")); delete old.valuesMap.bill; assert.equal(old.valuesMap.one, "no"); assert.equal(check(old.values, { terms: LEE, maps: { billing: old.valuesMap } }).rows[0].charged, 4160.61);
});

test("a family's total row, a fee before adjustments and a billing group that holds families are read for what they are", () => {
  const r = check("Account,Relationship Name,Billable Value,Fee\n1001,Silva,900000,2100\n1002,Silva,600000,1400\nTotal Silva,,1500000,3500\n1003,Haddad,400000,1000\nTotal Haddad,,400000,1000\nTotal Wellness LLC,,200000,500\nTOTAL,,2100000,5000\n"); assert.deepEqual(got(r), [["1001", 2100, true], ["1002", 1400, true], ["1003", 1000, true], ["Total Wellness LLC", 500, true]]); assert.equal(r.billed, 5000);
  const a = check("Account,Total Due,Total Market Value,Fee Before Adjustments,Manual Adjustment\n1000,903,400000,1000,-97\n1011,1609,600000,1500,109\n1022,500,200000,500,-\n"); assert.deepEqual([got(a), a.loose.map((x) => [x.id, x.cause])], [[["1000", 1000, true], ["1011", 1500, true], ["1022", 500, true]], [["1011", "part"]]]);
  const g = "Account,Billing Group Name,Value,Fee\n1001,Lee Family,900000,2100\n1002,Lee Family,600000,1400\n1003,,400000,1000\n"; assert.match(stop(() => check(g)).message, /Billing Group Name/); const p = page(g, { "Billing Group Name": "house" }); assert.deepEqual(got(p.run()), [["1001", 2100, true], ["1002", 1400, true], ["1003", 1000, true]]);
  assert.equal(got(check("Account,Billing Group,Value,Fee\n1001,Quarterly,400000,1000\n1002,Quarterly,200000,500\n1003,Monthly,400000,1000\n")).length, 3);
  // a block of figures under the table is no account, and an account with nothing beside it still is one
  const z = check("Account,Quarter,Value,Fee\n1001,Q3 2026,400000,1000\n1002,Q3 2026,200000,500\nHarbor Trust,Q3 2026,,\n\nSummary\nNumber of accounts,3\nTotal billed,1500\n"); assert.equal(z.rows.length, 2); assert.deepEqual(z.loose.map((x) => x.id), ["Harbor Trust"]);
  // an account is told by its number, not by its owner's name
  assert.deepEqual(got(check("Portfolio Number,Account Title,Value,Fee\nP-1,Ivy Cole,400000,1000\nP-2,Ivy Cole,200000,500\n")), [["P-1", 1000, true], ["P-2", 500, true]]);
});

test("two questions in one file are both asked, a tax never hides the fee, and last quarter's value isn't taken for the total", () => {
  // the value is in doubt and so is the fee: answering the first must not settle the second
  const f = "Account,Beginning Market Value,Value,Advisory Fee,Net Due\n1001,880000,900000,2250,2300\n1002,390000,400000,1000,1000\n", e = stop(() => check(f)); assert.match(e.message, /more than one value for each account/); assert.deepEqual(F.columns(e.grid).filter((c) => c.use === null).map((c) => c.name), ["Beginning Market Value", "Value", "Advisory Fee", "Net Due"]);
  assert.match(stop(() => F.unasked.check({ ...base, billing: f.replace("Beginning Market Value", "Branch") })).message, /^Account 1001 has \$2,250\.00 under \u201cAdvisory Fee\u201d and \$2,300\.00 under \u201cNet Due\u201d\./); assert.equal(check("Account,Market Value,Advisory Fee,Net Due\n1001,900000,2250,2250\n1002,400000,1000,1000\n").over, 0);
  // fee + tax = total on every row, whatever the total is called: the fee is tested on its own, with no question
  for (const t of ["Invoice Total", "Amount Due", "Total Fee", "Total Due", "Total Invoice Amount"]) for (const h of ["Fee Before Adjustments", "Advisory Fee", "Base Fee"]) { const r = check(`Account,Market Value,${h},Sales Tax,${t}\n1001,900000,2250,180,2430\n1002,400000,1050,84,1134\n`); assert.deepEqual([r.over, r.billed], [50, 3300], h + " / " + t); }
  assert.deepEqual(check("Account,Market Value,Fee,Past Due,Total Due\n1001,900000,2250,40,2290\n1002,400000,1000,0,1000\n").over, 0);
  // the opening value of 1002 happens to be its billable value: what was left out is still taken off once
  const r = check("Account,Prior Quarter Value,Total Value,Non-Billable Assets,Billable AUM,Fee\n1001,1000000,1000000,100000,900000,2250\n1002,380000,400000,20000,380000,950\n1003,300000,310000,0,310000,775\n"); assert.deepEqual([r.over, r.under, r.bad.length], [0, 0, 0]);
});
