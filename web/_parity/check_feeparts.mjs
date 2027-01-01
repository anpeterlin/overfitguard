// The columns from "fee" to "total" are parts of a sum: this period's advisory fee, amounts for an earlier period, money that moved, discounts, and what isn't the advisory fee.
// Only this period's advisory fee is held to the agreement. What is set aside is said. Fees expected here were worked out by hand: 1% a year to $1M, a quarter at an equal share.
// Run: node --test web/_parity/check_feeparts.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url), F = require("../feecheck.js"), B = require("../feebill.js"), Y = require("../feeyear.js"), P = require("../proof.js"), { open } = await import("./page.mjs");
(await import("./clerk.mjs")).likely(F);      // the questions on a billing file get the answer marked as likely; check_feeblind.mjs tests the questions
const S = { method: "tiered", tiers: [{ upTo: 1e6, rate: 0.01 }, { upTo: 3e6, rate: 0.008 }, { upTo: Infinity, rate: 0.006 }] }, base = { ppy: 4, days: "period", from: "2026-07-01", to: "2026-09-30", households: true, schedules: [S], minimum: 0, tolerance: 1, basis: "end" }, M = { firm: "Firm A", prepared: "2026-10-01", files: [] };
const check = (billing, x = {}) => F.check({ ...base, billing, ...x }), stop = (f) => { try { f(); } catch (e) { assert.ok(e instanceof P.ProofError, e.stack); return e; } assert.fail("it went ahead"); }, plain = (h) => h.replace(/<\/(p|tr|h3|li|td|th)>/g, "\n").replace(/<[^>]+>/g, " ").replace(/ +/g, " ");
/** 1002 has the amount e beside a fee that is d away from the right $1,000. */
const file = (fee, part, total, d, e) => `Account Number,Market Value,${fee},${part}${total ? "," + total : ""}\n` + [[1001, 900000, 2250, 0, 2250], [1002, 400000, 1000 + d, e, 1000 + d + e], [1003, 600000, 1500, 0, 1500], [1004, 500000, 1250, 0, 1250]].map((r) => r.slice(0, total ? 5 : 4).join()).join("\n") + "\n";
const brief = (r) => [r.bad.map((x) => [x.id, x.charged, x.expected]), r.loose.map((x) => [x.id, x.cause]), r.asides.map((q) => [q.head, q.up, q.down])], roles = (csv, u) => { let g; try { g = F.billing(csv, null, "end", null, { from: Date.parse(base.from), to: Date.parse(base.to) }); } catch (e) { g = e.grid; } let l = F.columns(g); for (const n of Object.keys(u)) l = F.choose(l, l.find((z) => z.name === n).j, u[n]); return F.mapOf(l); };

test("an amount for an earlier period is set aside: it neither makes a right fee wrong nor hides a wrong one", () => {
  for (const [f, p, t] of [["Current Quarter Fee", "Prior Period Adjustment", "Total Fee"], ["Management Fee", "Prior Quarter Adjustment", "Total Due"], ["Management Fee", "Prior Period Credit", "Net Fee"], ["Advisory Fee", "Previous Quarter Correction", "Amount Billed"], ["Quarterly Fee", "Last Quarter Adj", "Total Fee"], ["Fee", "Prior Period Credit", "Total"]]) {
    const up = check(file(f, p, t, 0, 150)), down = check(file(f, p, t, 150, -150)), n = up.notes.concat(down.notes).join("\n");
    assert.deepEqual(brief(up), [[], [], [[p, 150, 0]]], t); assert.deepEqual(brief(down), [[["1002", 1150, 1000]], [], [[p, 0, 150]]], t); assert.equal(down.over, 150);
    assert.ok(n.includes(`We set aside $150.00 charged under \u201c${p}\u201d (1002), which is for an earlier period.`) && n.includes(`The fees we tested, $6,000.00, and what we set aside, $150.00, make $6,150.00, the total under \u201c${t}\u201d.`), n);
    // in the result, in the table of columns and in the sealed record, with the same answer when the record is opened again
    const html = F.reportHtml(up, { ...M, full: true }), s = F.readSnapshot(html); assert.match(plain(F.body(up, M)), new RegExp(`Set aside, and not tested: \\$150\\.00 charged under \u201c${p}\u201d\\.`)); assert.match(plain(html), /Set aside\n/); assert.deepEqual(s.rows.at(-1), ["Set aside, and not tested", `$150.00 charged under \u201c${p}\u201d`]); assert.match(F.csv(up), /,set_aside\n[^]*\n1002,.*,150\.00\n/);
    const l = F.columns(up.reads.billing), q = l.find((z) => z.name === p); assert.match(q.says, /^Set aside/); assert.match(q.note, /\$150\.00 charged/); assert.equal(F.unsaid(l), "");
  }
  // no total beside it: a correction stands beside the fee, and the fee is tested as it is
  assert.deepEqual(brief(check(file("Management Fee", "Prior Period Adjustment", "", 0, 150))), [[], [], [["Prior Period Adjustment", 150, 0]]]); assert.deepEqual(brief(check(file("Management Fee", "Prior Period Adjustment", "", 150, -150)))[0], [["1002", 1150, 1000]]);
});

test("planning fees, taxes and late charges are not the advisory fee, and the question names the fee to choose", () => {
  for (const [p, t] of [["Financial Planning Fee", "Total Fee"], ["Sales Tax", "Total Due"], ["Late Charge", "Total Due"], ["Performance Fee", "Total Fees"]]) { const r = check(file("Advisory Fee", p, t, 0, 300)); assert.deepEqual(brief(r), [[], [], [[p, 300, 0]]], p); assert.deepEqual(brief(check(file("Advisory Fee", p, t, 300, -300)))[0], [["1002", 1300, 1000]], p); }
  // two columns of fees with nothing that joins them
  const two = "Account,Value,Advisory Fee,Total Billed\n1001,900000,2250,2250\n1002,400000,1000,1300\n"; assert.match(stop(() => F.unasked.check({ ...base, billing: two })).message, /^Account 1002 has \$1,000\.00 under \u201cAdvisory Fee\u201d and \$1,300\.00 under \u201cTotal Billed\u201d\. Which amount should your agreed rate give\? Answer below\.$/);
  const both = check(two); assert.deepEqual([both.bad.length, both.loose.map((x) => [x.id, x.cause, x.gap])], [0, [["1002", "gap", 300]]]);
  // less, when it is taken off
  assert.ok(check("Account,Value,Gross Fee,Prior Period Credit,Net Fee\n1001,900000,2250,100,2150\n1002,400000,1000,0,1000\n").notes.some((n) => n.includes("\u201cGross Fee\u201d less \u201cPrior Period Credit\u201d")));
});

test("an adjustment for money that moved belongs to the period before when fees are in advance, and to this one in arrears", () => {
  const csv = file("Management Fee", "Flow Adjustment", "Total Fee", 0, 150), hid = file("Management Fee", "Flow Adjustment", "Total Fee", 150, -150), moved = "Account,Date,Amount\n1002,2026-07-31,90000\n";
  assert.deepEqual(brief(check(csv, { basis: "start" })), [[], [], [["Flow Adjustment", 150, 0]]]); const q = check(hid, { basis: "start" }); assert.deepEqual([q.partAsks.map((z) => [z.head, z.how]), q.loose.map((x) => x.id)], [[["Flow Adjustment", "when"]], ["1002"]]); assert.deepEqual(brief(check(file("Management Fee", "Flow Adjustment", "Total Fee", 90, -150), { basis: "start" }))[0], [["1002", 1090, 1000]]);
  // in arrears: with the deposits file it is tested, and without it we say we can't
  const due = (v) => check(`Account Number,Market Value,Management Fee,Flow Adjustment,Total Fee\n1001,900000,2250,0,2250\n1002,400000,1000,${v},${1000 + v}\n`, { flows: moved }); const right = Math.round((due(0).rows[1].expected - 1000) * 100) / 100; assert.ok(Math.abs(right) > 50); assert.deepEqual([due(right).bad.length, due(right + 80).bad.map((x) => [x.id, x.diff])], [0, [["1002", 80]]]);
  const no = check(csv); assert.deepEqual(brief(no).slice(0, 2), [[], [["1002", "moved"]]]); assert.match(F.why(no.loose[0]), /add a file of deposits and withdrawals/);
});

test("a heading that can mean two things is asked about once, only when it changes an answer, and the page follows the button", async () => {
  const ask = check(file("Net Fees", "Adjustments", "Net Due", 0, 150)); assert.deepEqual([ask.over, ask.partAsks.map((q) => [q.head, q.how, q.fits.length])], [0, [["Adjustments", "when", 1]]]); const t = plain(F.body(ask, M)); assert.match(t, /What is \u201cAdjustments\u201d for\?/); assert.doesNotMatch(t, /fees match/); assert.equal(F.letters(ask, M, 0, "2026-10-01"), null);
  // a credit that hides a wrong fee, and one this period's fee needed
  const hides = file("Net Fees", "Adjustments", "Net Due", 150, -150), told = (u) => check(hides, { maps: { billing: roles(hides, u) } }); assert.match(stop(() => F.unasked.check({ ...base, billing: hides })).message, /Which amount should your agreed rate give/); assert.equal(told({ "Net Fees": "fee" }).partAsks.length, 1); assert.equal(told({ "Net Due": "fee" }).bad.length, 0); assert.deepEqual(brief(told({ "Net Fees": "fee", Adjustments: "past" }))[0], [["1002", 1150, 1000]]);
  // nothing in the column, or nothing it could change: no question
  for (const c of [file("Net Fees", "Adjustments", "Net Due", 0, 0), file("Net Fees", "Adjustments", "Net Due", 0, 0.5), file("Management Fee", "Discount", "Net Fee", 100, -100), "Account,Value,Fee\n1001,900000,2250\n1002,400000,1000\n"]) { const r = check(c); assert.deepEqual([r.bad.length, r.loose.length, r.partAsks.length], [0, 0, 0], c); }
  // on the page
  for (const [n, over] of [[0, 0], [1, 150]]) {
    const w = await open("/fee-check"); w.type("from", "2026-07-01"); w.type("to", "2026-09-30"); [["1000000", "1"], ["3000000", "0.8"], ["", "0.6"]].forEach(([u, r], i) => { w.type(w.document.querySelectorAll("[data-u]")[i], u); w.type(w.document.querySelectorAll("[data-r]")[i], r); });
    await w.add("bill", ["f.csv", file("Net Fees", "Adjustments", "Net Due", 0, 150)]); await w.submit(); const b = w.$("out").querySelectorAll("[data-part]"); assert.equal(b.length, 2); await w.press(b[n]); assert.match(w.$("out").textContent, over ? /\$150\.00 charged too much/ : /All 4 fees match/); assert.equal(w.$("out").querySelectorAll("[data-part]").length, 0); assert.deepEqual(w.errors, []); }
});

// ---- the yearly test ----
const row = (a, v, d = 0, e = 0) => [a, v, v * 0.0025 + d, e, v * 0.0025 + d + e].join(), year = (part, d, e, x = {}) => Y.test({ ...base, first: "2026-01-01", terms: null, files: [0, 1, 2, 3].map((i) => ({ name: `Q${i + 1} 2026.csv`, csv: `Account,Value,Management Fee,${part},Total Fee\n${row(1001, 900000)}\n${row(1002, 400000, d[i], e[i])}\n` })), ...x }), sum = (y) => [y.over, y.under, y.fixed.length, y.confirm.map((q) => [q.cause, q.periods])];

test("across the year, later corrections still count, wherever they are on the bill", () => {
  for (const p of ["Prior Period Adjustment", "Adjustments"]) { assert.deepEqual(sum(year(p, [0, -150, 0, 0], [0, 0, 150, 0])), [0, 0, 1, []], p); assert.deepEqual(sum(year(p, [0, 150, 0, 0], [0, 0, -150, 0])), [0, 0, 1, []], p); }
  assert.deepEqual(sum(year("Prior Period Adjustment", [0, 0, 0, 0], [150, 0, 0, 0])), [0, 0, 0, []]); assert.deepEqual(sum(year("Prior Period Adjustment", [0, 0, 0, 0], [0, 0, 150, 0])), [0, 0, 0, [["prior", [2]]]]);
  const y = year("Adjustments", [0, 150, 0, 0], [0, 0, 150, 0]); assert.deepEqual(sum(y), [150, 0, 0, [["part", [2]]]]); assert.equal(y.partAsks.length, 1); assert.match(Y.body(y, M), /data-part="past" data-head="Adjustments"/);
  // a record of the year holds the set-aside total, and opens again
  const s = Y.readSnapshot(Y.reportHtml(year("Prior Period Adjustment", [0, 0, 0, 0], [150, 0, 0, 0]), { ...M, full: true })); assert.deepEqual(s.rows.at(-1), ["Set aside, and not tested", "$150.00 charged under \u201cPrior Period Adjustment\u201d"]);
});

test("across the year, a late charge within the allowed difference settles an earlier one, and a near one is held, both ways", () => {
  for (const s of [1, -1]) { const go = (b) => year("Prior Period Adjustment", [0, -74.18 * s, 0, 0], [0, 0, 0, 0], { files: [0, 1, 2, 3].map((i) => ({ name: `Q${i + 1} 2026.csv`, csv: `Account,Value,Fee\n1001,900000,2250\n1002,400000,${(1000 + [0, -74.18 * s, b * s, 0][i]).toFixed(2)}\n` })) });
    assert.deepEqual(sum(go(75)), [0, 0, 1, []]); assert.deepEqual(sum(go(75.82)), [0, 0, 0, [["near", [1, 2]]]]); const far = go(95); assert.deepEqual([far.over + far.under, far.confirm.length], [169.18, 0]); }
  // a near match in a column for earlier periods
  assert.deepEqual(sum(year("Prior Period Adjustment", [0, 150, 0, 0], [0, 0, -153, 0])), [0, 0, 0, [["near", [1, 2]]]]);
});
