// How agreements differ: one list of readings (READINGS in feecheck.js), used by billing, the fee check, the yearly test, the bills and the records.
// Schedule: 1% to $1M, 0.8% to $3M, 0.6% above, a quarter at an equal share. Fees expected here were worked out by hand.
// Run: node --test web/_parity/check_feereadings.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url), F = require("../feecheck.js"), B = require("../feebill.js"), Y = require("../feeyear.js"), { open } = await import("./page.mjs");
const { likely, press } = await import("./clerk.mjs"), check1 = (billing) => F.check({ ...base, billing }); likely(F);      // the questions on a billing file get the answer marked as likely; check_feeblind.mjs tests the questions
const S = { method: "tiered", tiers: [{ upTo: 1e6, rate: 0.01 }, { upTo: 3e6, rate: 0.008 }, { upTo: Infinity, rate: 0.006 }] }, base = { ppy: 4, days: "period", from: "2026-07-01", to: "2026-09-30", households: true, schedules: [S], minimum: 0, tolerance: 1, basis: "end", terms: null }, M = { firm: "Firm A", prepared: "2026-10-01", files: [], full: true }, PS = Y.periods("2026-01-01", 4), at = (q) => ({ from: PS[q].from, to: PS[q].to });
const bill = (rows, terms, x = {}) => B.run({ ...base, billing: "Account,Value\n" + rows.map((r) => r.slice(0, 2).join()).join("\n") + "\n", terms, ...x }), check = (rows, terms, x = {}) => F.check({ ...base, billing: "Account,Value,Fee\n" + rows.map((r) => r.join()).join("\n") + "\n", terms, ...x }), fees = (b) => b.r.rows.map((x) => x.charged), words = (b, i = 0) => B.formula(b, b.bills[i]).join("\n"), asks = (r) => r.asks.map((q) => [q.set, q.fits.map((f) => f.id)]);
const SS = [{ name: "S", ...S }, { name: "T", method: "tiered", tiers: [{ upTo: 1e6, rate: 0.012 }, { upTo: Infinity, rate: 0.01 }] }];
/** [reading, the other way, accounts and values, agreements, settings, fees our way, fees the other way] */
const CASES = [
  ["openDays", "all", [["OLD", 900000], ["NEW", 900000]], "Account,Household,Opened,Closed\nOLD,Stone,,2026-08-15\nNEW,Stone,2026-08-16,\n", {}, [1125, 1125], [1025, 1025]],
  ["ownRate", "no", [["A", 900000], ["B", 900000]], "Account,Household,Agreed rate\nA,Ng,\nB,Ng,0.75%\n", {}, [2050, 1687.5], [2250, 1687.5]],
  ["inRate", "no", [["A", 900000], ["B", 900000]], "Account,Household,Discount\nA,Ng,\nB,Ng,100%\n", {}, [2050, 0], [2250, 0]],
  ["leftRate", "yes", [["C", 900000], ["D", 900000]], "Account,Household,Excluded\nC,Two,\nD,Two,400000\n", {}, [2121.43, 1178.57], [2050, 1138.89]],
  ["limitFor", "account", [["1003", 100000], ["1004", 100000]], "Account,Household\n1003,Ng\n1004,Ng\n", { minimum: 5000 }, [625, 625], [1250, 1250]],
  ["limitFor", "account", [["1", 900000], ["2", 900000]], "Account,Household,Largest yearly fee\n1,Ng,6000\n2,Ng,6000\n", {}, [750, 750], [1500, 1500]],
  ["partMin", "full", [["A", 100000]], "Account,Opened\nA,2026-08-16\n", { minimum: 5000 }, [625], [1250]],
  ["offOrder", "after", [["A", 400000]], "Account,Discount\nA,20%\n", { minimum: 5000 }, [1250], [1000]],
  ["twoPlans", "plan", [["A", 900000], ["B", 900000]], "Account,Household,Fee schedule\nA,Ng,S\nB,Ng,T\n", { schedules: SS }, [2050, 2500], [2250, 2700]],
  ["cashRate", "no", [["A", 1500000]], "Account,Cash\nA,500000\n", { lowRate: 0.003 }, [2708.33], [2875]],
  ["margin", "less", [["A", 1400000], ["B", -400000]], "Account,Household\nA,Ng\nB,Ng\n", {}, [3300, 0], [3500, 0]],
  ["flatMin", "no", [["A", 100000], ["B", 100000]], "Account,Household,Flat yearly fee\nA,Ng,\nB,Ng,2000\n", { minimum: 5000 }, [750, 500], [1250, 500]]];

test("each reading: both ways bill the right fee, a fee that depends on it says so on the page, on the bill and in the record, and others say nothing", () => {
  for (const [k, v, rows, terms, x, ours, theirs] of CASES) {
    const a = bill(rows, terms, x), b = bill(rows, terms, { ...x, [k]: v }), q = F.READINGS.find((z) => z.key === k); assert.deepEqual(fees(a), ours, k); assert.deepEqual(fees(b), theirs, k + " " + v); assert.equal(q.opts.length, 2); if (k === "flatMin") continue;
    for (const [z, w] of [[a, q.opts[0][0]], [b, v]]) { const h = B.reportHtml(z, M); assert.ok(h.includes(q.is[w]), k); assert.match(h, /That changes \d fees?: /, k); assert.match(h, new RegExp("How the agreements were read: .*" + q.is[w].slice(0, 30)), k); assert.match(words(z), /The total that sets the rate is|smallest (and largest )?fee|discount comes off/, k); assert.equal(F.readSnapshot(h).settings[k], w, k); }
  }
  const plain = bill([["A", 900000], ["B", 900000], ["C", 100000]], "Account,Household,Agreed rate\nA,Ng,\nB,Ng,\nC,none,0.5%\n"), h = B.reportHtml(plain, M); assert.doesNotMatch(h, /How the agreements were read|That changes/); assert.doesNotMatch(words(plain), /The total that sets the rate/);
  // enough on the bill to work the rate out with a calculator
  assert.match(words(bill(CASES[3][2], CASES[3][3])), /The total that sets the rate is \$1,400,000\.00: C \$900,000\.00, D \$500,000\.00\. Not in it: \$400,000\.00 of D, left out of billing\./); assert.match(words(bill(CASES[1][2], CASES[1][3], { ownRate: "no" })), /is \$900,000\.00\. Not in it: B, which has its own rate\./);
  const mid = bill([["A", 900000], ["B", 900000]], "Account,Household,Opened\nA,Ng,\nB,Ng,2026-08-16\n"); assert.deepEqual(fees(mid), [2150, 1025]); assert.match(words(mid), /An account in your family opened or closed during the quarter, so each day is charged at the yearly rate for the accounts open that day\./); assert.match(words(mid), /The total that sets the rate is, by day: Jul 1 to Aug 15, \$900,000\.00: A \$900,000\.00\. Aug 16 to Sep 30, \$1,800,000\.00: A \$900,000\.00, B \$900,000\.00\./);
});

test("the fee check asks before it accuses: a fee that is right by another reading is one question for the firm, with no overcharge and no letter", () => {
  for (const [k, v, rows, terms, x0, ours, theirs] of CASES) {
    const x = k === "flatMin" ? { ...x0, notSaid: ["limitFor=account"] } : x0;      // the same fee would follow from a smallest fee for each account, which is asked first
    const paid = rows.map((r, i) => [...r, theirs[i]]), r = check(paid, terms, x), moved = rows.filter((_, i) => Math.abs(ours[i] - theirs[i]) > 1).map((z) => z[0]); assert.deepEqual([r.over, r.under, r.bad.length], [0, 0, 0], k); assert.deepEqual(asks(r), [[{ [k]: v }, moved]], k); assert.equal(F.letters(r, M, 0, "2026-10-01"), null, k);
    const page = F.body(r, { ...M, full: false }); assert.match(page, new RegExp(`${moved.length} fees? match(es)? if `)); assert.match(page, /Do your agreements say so\?/); assert.ok(page.includes(`data-say="${k}=${v}"`) && page.includes(`data-not="${k}=${v}"`)); assert.doesNotMatch(page, /charged too much|Charged twice/); assert.doesNotMatch(F.reportHtml(r, M), /data-say/);
    // answered: yes settles it, no makes it a mistake; and with the answer on the form nothing is asked
    const yes = check(paid, terms, { ...x, [k]: v }); assert.deepEqual([yes.asks.length, yes.bad.length], [0, 0], k); const no = check(paid, terms, { ...x, notSaid: [...(x.notSaid || []), k + "=" + v] }); assert.equal(no.asks.length, 0, k); assert.equal(no.bad.length, moved.length, k); assert.deepEqual(F.readSnapshot(F.reportHtml(no, M)).settings.notSaid.slice(-1), [k + "=" + v]);
  }
});

test("a reading is for the whole firm: what it would unsettle is said, two readings can be needed at once, and real mistakes stay mistakes", () => {
  const T = "Account,Household,Agreed rate\nA,Ng,\nB,Ng,0.75%\nC,Lee,\nD,Lee,0.75%\n"; let r = check([["A", 900000, 2250], ["B", 900000, 1687.5], ["C", 800000, 1822.22], ["D", 1000000, 1875]], T); assert.deepEqual([asks(r), r.asks[0].breaks], [[[{ ownRate: "no" }, ["A"]]], ["C"]]); assert.match(F.body(r, M), /1 fee that matches now would not match then: C\./);
  // a smallest fee for each account, with the discount taken off after it: (5,000 / 4) less 20% = 1,000
  r = check([["A", 100000, 1000], ["B", 100000, 1250]], "Account,Household,Discount\nA,Ng,20%\nB,Ng,\n", { minimum: 5000 }); assert.equal(r.bad.length, 0); assert.deepEqual(asks(r), [[{ limitFor: "account" }, ["B"]], [{ limitFor: "account", offOrder: "after" }, ["A"]]]);
  r = check([["A", 900000, 2250 * 1.17], ["B", 900000, 1687.5]], T.split("\n").slice(0, 3).join("\n") + "\n"); assert.equal(r.asks.length, 0); assert.equal(r.bad.length, 1);
  // twice the fee with one charge isn't "charged twice"
  assert.deepEqual(check([["A", 500000, 2500]], null).bad.map((x) => x.cause), ["double"]); assert.deepEqual(check([["A", 500000, 1250], ["A", 500000, 1250]], null).bad.map((x) => x.cause), ["twice"]); assert.match(F.letters(check([["A", 500000, 2500]], null), M, 0, "2026-10-01"), /was twice the one we agreed/);
  // a wrong way of counting days is one question
  r = check([1, 2, 3, 4, 5].map((i) => [i, i * 100000, (i * 1000 * 92 / 365).toFixed(2)]), null); assert.deepEqual(asks(r), [[{ days: "365" }, ["1", "2", "3", "4", "5"]]]); assert.match(F.body(r, M), /5 fees match if a full period costs its days out of 365\. Do your agreements say so\?/);
});

test("a schedule of 0% or a 100% discount is an account that isn't billed", () => {
  const T = "Account,Household,Fee schedule\nC,Ortiz,\nD,Ortiz,Employee\n", x = { schedules: [{ name: "Standard", ...S }, { name: "Employee", method: "tiered", tiers: [{ upTo: Infinity, rate: 0 }] }] }; assert.deepEqual(fees(bill([["C", 900000], ["D", 900000]], T, x)), [2050, 0]); assert.deepEqual(fees(bill([["C", 900000], ["D", 900000]], T, { ...x, inRate: "no" })), [2250, 0]); assert.equal(check([["C", 900000, 2250], ["D", 900000, 0]], T, { ...x, inRate: "no" }).bad.length, 0);
});

test("an account that moved to another number is never added to itself: not in arrears, not in the next bill's corrections, not across unrelated dates", () => {
  const T = (o, c) => `Account,Household,Opened,Closed\nOLD,Stone,,${c}\nNEW,Stone,${o},\nX,Stone,,\n`, adv = { basis: "start" }, first = F.readSnapshot(B.reportHtml(bill([["OLD", 500000], ["X", 900000]], "Account,Household\nOLD,Stone\nX,Stone\n", adv), M)), b = bill([["NEW", 900000], ["X", 900001]], T("2026-09-01", "2026-08-15"), { ...adv, ...at(3), previous: first }), adj = b.bills.flatMap((q) => q.adj.map((d) => [d.id, d.amount]));
  assert.deepEqual(adj.find((d) => d[0] === "NEW"), ["NEW", 668.48]);      // 900,000 at 0.9111% for 30 of 92 days, with X and without OLD
  const said = b.problems.map((p) => p.id + ": " + p.text).join("\n"); assert.match(said, /NEW: It opened on 2026-09-01.* X would have paid about/); assert.doesNotMatch(said, /OLD would have paid/);
});

test("records from before these choices are read the way they were billed, and what they went by is asked about, not called wrong", () => {
  const [one, two] = readFileSync(new URL("./records-203.html", import.meta.url), "utf8").trim().split("\n").map((h) => F.readSnapshot(h)); assert.equal(one.settings.openDays, undefined); assert.deepEqual(Object.values(one.accounts).map((a) => a[2]), [1025, 1025, 1000]);
  const year = (s, x) => Y.run({ ...base, ...x, periods: Y.gather([Y.sort({ ...Y.fromRecord(s, "r"), sha256: "h" }, PS, x.basis || "end", {})], PS, x.basis || "end") }); let y = year(one, { terms: one.terms }); assert.deepEqual([y.over, y.under, y.asks.length], [0, 0, 0]); assert.equal(y.confirm.length, 1); assert.match(y.confirm[0].text, /^The fees for Q3 2026 were worked out this way: An account that opens or closes during the period counts toward its family for the whole period\. The form says: .*only on the days it is open\. From when does that apply\?/);
  y = year(one, { terms: one.terms, openDays: "all" }); assert.equal(y.confirm.length, 0);
  y = year(two, { basis: "average" }); assert.deepEqual([y.over, y.under, y.confirm.length, y.expected], [0, 0, 0, 2000]);      // the average in the record stands
});

test("on the page: a closed section with every choice, a button for each question, and an answer that is kept", async () => {
  const rate = (w, i) => w.document.querySelectorAll("[data-r]")[i], to = (w, i) => w.document.querySelectorAll("[data-u]")[i], fill = (w) => [["1000000", "1"], ["3000000", "0.8"], ["", "0.6"]].forEach(([u, r], i) => { w.type(to(w, i), u); w.type(rate(w, i), r); });
  for (const path of ["/fee-billing", "/fee-check", "/fee-year"]) { const w = await open(path); assert.ok(!w.$("reads").open, path); for (const q of F.READINGS) assert.equal(w.$(q.key).value, q.opts[0][0], path + q.key); assert.equal(w.$("reads").querySelector("summary").textContent, "How your agreements work"); }
  const w = await open("/fee-check"); w.type("from", "2026-07-01"); w.type("to", "2026-09-30"); fill(w); await w.add("bill", ["f.csv", "Account,Value,Fee\nA,900000,2250\nB,900000,1687.50\n"]); await w.add("terms", ["t.csv", "Account,Household,Agreed rate\nA,Ng,\nB,Ng,0.75%\n"]); await w.submit(); const out = () => w.$("out").textContent; assert.match(out(), /1 fee to confirm, out of 2/); assert.ok(!w.shown("letterBox"));
  await w.press(w.$("out").querySelector("[data-not]")); assert.match(out(), /\$200\.00 charged too much/); assert.ok(w.shown("letterBox")); w.type("from", "2026-07-01"); await w.submit(); assert.match(out(), /charged too much/, "the answer stays"); const w2 = await open("/fee-check"); w2.type("from", "2026-07-01"); w2.type("to", "2026-09-30"); fill(w2); await w2.add("bill", ["f.csv", "Account,Value,Fee\nA,900000,2250\nB,900000,1687.50\n"]); await w2.add("terms", ["t.csv", "Account,Household,Agreed rate\nA,Ng,\nB,Ng,0.75%\n"]); await w2.submit(); await w2.press(w2.$("out").querySelector("[data-say]")); assert.match(w2.$("out").textContent, /All 2 fees match/); assert.equal(w2.$("ownRate").value, "no"); assert.equal(w2.$("reads").querySelector("summary").textContent, "How your agreements work (1 changed)"); assert.deepEqual([w.errors, w2.errors], [[], []]);
});

// ---- which column is the fee the client paid ----
const W = { from: Date.parse(base.from), to: Date.parse(base.to) }, table = (csv) => { let g; try { g = F.unasked.billing(csv, null, "end", null, W); } catch (e) { if (!e.grid) throw e; g = e.grid; g.stop = e.message; } return Object.assign(F.columns(g), { stop: g.stop }); }, use = (l) => Object.fromEntries(l.map((q) => [q.name, q.use])), note = (l, n) => l.find((q) => q.name === n).note, test1 = (csv, l) => F.check({ ...base, billing: csv, maps: l ? { billing: F.mapOf(l) } : {} });

test("gross, credit and net that add up: which one the agreed rate gives is asked, and each answer is followed", () => {
  for (const [h, a, b] of [["Gross Fee,Fee Credit,Net Fee", "2500,0,2500", "1450,-100,1350"], ["Gross Fee,Fee Credit,Net Fee", "2500,0,2500", "1450,100,1350"], ["Fee,Adjustment,Total", "2500,,2500", "1450,-100,1350"], ["Advisory fee,Waived,Amount billed", "2500,0,2500", "1450,100,1350"]]) {
    const csv = `Account,Value,${h}\nA1001,1000000,${a}\nB1002,500000,${b}\n`, l = table(csv), [g, c, n] = h.split(","), as = (...q) => q.reduce((l, [name, u]) => F.choose(l, l.find((z) => z.name === name).j, u), l); assert.match(l.stop, /^Account B1002 has \$1,450\.00 under .*Which amount should your agreed rate give\?/, h);
    const net = as([n, "fee"]), r = test1(csv, net); assert.deepEqual([F.unsaid(net), net.find((q) => q.name === g).says, net.find((q) => q.name === c).says], ["", "Not tested", "Counted in the fee we test"], h); assert.deepEqual([r.over, r.partAsks.length, r.gaps.length], [100, 0, 0], h);
    for (const u of ["past", "aside"]) { const q = test1(csv, as([g, "fee"], [c, u])); assert.deepEqual([q.over, q.partAsks.length, q.gaps.length, q.asides.map((x) => [x.head, x.down])], [200, 0, 0, [[c, 100]]], h); } }
  // one cent more or less: the sum doesn't hold, and the difference is named whichever amount is chosen
  const odd = "Account,Value,Gross Fee,Fee Credit,Net Fee\nA1001,1000000,2500,0,2500\nB1002,500000,1450,-100,1300\n"; assert.match(table(odd).stop, /Which amount should your agreed rate give/); for (const [v, o] of [["none", 50], ["in", 150]]) { const l = press(F, F.choose(table(odd), 4, "fee"), { "What is \u201cGross Fee\u201d?": "none", "What is \u201cFee Credit\u201d?": v }); assert.equal(F.unsaid(l), ""); assert.equal(test1(odd, l).over, o); }
  // a credit beside one fee: what it is for is asked, and each answer is followed
  const csv = "Account,Value,Fee,Credit\n1,400000,1000,\n2,500000,1350,100\n", l = table(csv), q = l.quiz[0]; assert.match(l.stop, /^Account 2 has \$1,350\.00 under \u201cFee\u201d and \$100\.00 under \u201cCredit\u201d\. What is \u201cCredit\u201d\?/); assert.equal(q.likely, "less"); assert.deepEqual(["less", "gone", "back", "none"].map((v) => { const r = test1(csv, F.reply(l, q.id, v)); return [r.over, r.asides.length]; }), [[0, 0], [100, 1], [200, 1], [100, 0]]);
  const on = F.columns(F.billing(csv, F.mapOf(F.choose(l, 3, "credit")), "end", null, W), F.choose(l, 3, "credit")); assert.equal(on.find((z) => z.name === "Credit").says, "Taken off the fee"); assert.equal(test1(csv, on).bad.length, 0);
});

test("two columns of fees that aren't the same: we ask which one the agreed rate gives, and name an account", () => {
  for (const [a, b] of [["Calculated Fee", "Billed Fee"], ["Standard Fee", "Final Fee"], ["Fee", "Actual Fee"], ["Fee Due", "Fee Paid"], ["Quarterly Fee", "Net Amount Billed"], ["Fee", "Amount Collected"], ["Advisory Fee", "Total Fee"], ["Fee", "Adjusted Fee"], ["Gross Fee", "Net Fee"], ["Model Fee", "Fee Charged"]]) {
    const csv = `Account,Value,${a},${b}\n1001,900000,2250,2250\n1002,400000,1000,1500\n1003,500000,1250,0\n`, l = table(csv); assert.match(l.stop, new RegExp(`^Account 1002 has \\$1,000\\.00 under \u201c${a}\u201d and \\$1,500\\.00 under \u201c${b}\u201d\\. Which amount should your agreed rate give\\?`), a); assert.deepEqual([use(l)[a], use(l)[b]], [null, null]);
    const r = test1(csv, press(F, F.choose(l, 3, "fee"), { ["What is \u201c" + a + "\u201d?"]: "none" })); assert.deepEqual([r.over, r.under], [500, 1250], a);
    // the other answer never hides that something else was billed
    const q = test1(csv, press(F, F.choose(l, 2, "fee"), { ["What is \u201c" + b + "\u201d?"]: "paid" })); assert.deepEqual([q.bad.length, q.gaps.map((x) => [x.id, x.gap])], [0, [["1002", 500], ["1003", -1250]]], b); assert.doesNotMatch(F.body(q, M), /fees match/);
    // the same on every row: no question
    const same = table(csv.replace("1000,1500", "1000,1000").replace("1250,0", "1250,1250")); assert.equal(same.stop, undefined); assert.equal(Object.values(use(same)).filter((u) => u === "fee").length, 1); }
  for (const h of ["Annual Fee", "Prior Fee", "Performance Fee", "Custody Fee", "Planning Fee"]) { const r = check1(`Account,Value,${h},Fee\n1,400000,4000,1000\n2,500000,1,1250\n`); assert.equal(r.bad.length, 0, h); }
});

// ---- the yearly test ----
const csv3 = (l) => "Account,Value,Fee\n" + l.map((x) => x.join()).join("\n") + "\n", plain = (h) => h.replace(/<\/(p|tr|h3|li)>/g, "\n").replace(/<[^>]+>/g, " ").replace(/ +/g, " ");

test("a period without a record goes by the first bill run after it: an old rate is a question for those periods too, with no letter", () => {
  const T = (r) => `Account,Agreed rate\n1111,${r}\n2222,\n`, rec = (q, r) => F.readSnapshot(B.reportHtml(bill([["1111", 1000000 + q], ["2222", 500000 + q]], T(r), at(q)), M)), file = (q, r, bad = 0) => ({ name: `Q${q + 1} 2026.csv`, csv: csv3([["1111", 1000000 + q, ((1000000 + q) * r / 4).toFixed(2)], ["2222", 500000 + q, (1250 + bad).toFixed(2)]]), sha256: "f" + q });
  const run = (files, recs, terms) => Y.run({ ...base, terms, periods: Y.gather(files.concat(recs.map((s, i) => ({ ...Y.fromRecord(s, "r" + i), sha256: "h" + i }))).map((f) => Y.sort(f, PS, "end", {})), PS, "end") }); let y = run([file(0, 0.0075), file(1, 0.0075)], [rec(2, "0.75%"), rec(3, "0.70%")], T("0.70%"));
  assert.deepEqual([y.over, y.under, y.confirm.length], [0, 0, 1]); assert.match(y.confirm[0].text, /^The billing record for Q3 2026 has 0\.75%\. Your agreements list has 0\.70% now\. From when does 0\.70% apply\? We tested Q1 2026, Q2 2026 and Q3 2026 by that record\. If it applied then already, the fees were \$375\.00 too high\.$/); assert.equal(Y.letters(y, M, 0, "2027-01-10"), null); assert.ok(y.notes.some((n) => /Q1 2026 and Q2 2026 have no record, so they went by the next one after them, for Q3 2026\./.test(n)));
  y = run([file(0, 0.0075, 100)], [rec(2, "0.75%"), rec(3, "0.70%")], T("0.70%")); assert.deepEqual([y.over, y.clients.map((c) => c.id)], [100, ["2222"]]); y = run([file(0, 0.007)], [rec(2, "0.75%")], T("0.70%")); assert.deepEqual([y.over, y.under, y.confirm.length], [0, 0, 1]);      // charged by today's list: a question, not a fee that was too low
  // after the last record, today's list counts
  y = run([file(3, 0.0075)], [rec(2, "0.75%")], T("0.70%")); assert.equal(y.over, 125);
});

test("fees in advance: a refund for a closed account and a new one's first days are named for what they are, not called small differences or a high rate", () => {
  const F4 = [[["OLD1", 900000, 2250], ["B22", 800000, 2000]], [["OLD1", 900000, 2250], ["B22", 810000, 2025]], [["OLD1", 900000, 2250], ["B22", 820000, 2050]], [["OLD1", 0, -1125], ["NEW1", 900000, 3375], ["B22", 800000, 2000]]], y = Y.test({ ...base, basis: "start", first: "2026-01-01", terms: "Account,Household,Date opened,Date closed\nOLD1,Stone,,8/15/2026\nNEW1,Stone,8/16/2026,\nB22,none,,\n", files: F4.map((l, i) => ({ name: `Q${i + 1} 2026.csv`, csv: csv3(l) })) }), t = plain(Y.body(y, M));
  assert.match(t, /No wrong fee is still open/); assert.deepEqual(y.rows.map((r) => r.over), [0, 0, 1125, 0]); assert.match(t, /Charged less should be is \$1,125\.00\. It is made of:\s+\$1,125\.00 too much\s+\$1,125\.00 that looks like the first days of accounts that had just opened, or a period that was skipped\s+less \$1,125\.00 given back in refunds and credits/); assert.doesNotMatch(t, /small differences/); assert.equal(y.ways.find((w) => w[0] === "Highest yearly rate charged")[1], "1.00%, on account OLD1 in Q1 2026.");
});

test("dates on a second row of headings belong to the heading over them, and amounts without a heading are never used or dropped without asking", () => {
  const A = { basis: "average" }, two = "Client,Acct,Balance on:,,,Fee\n,,7/31/2026,8/31/2026,9/30/2026,\nLee,1001,600000,700000,800000,1750\nNg,1002,100000,100000,130000,275\n", g = F.billing(two, null, "average", null, W); assert.deepEqual(g.head, ["Client", "Acct", "Balance on: 7/31/2026", "Balance on: 8/31/2026", "Balance on: 9/30/2026", "Fee"]); assert.equal(g.rows.length, 2); assert.equal(F.check({ ...base, ...A, billing: two }).bad.length, 0);
  assert.equal(B.run({ ...base, ...A, billing: "Account,Value,,\n,Jul,Aug,Sep\n1,600000,700000,800000\n" }).total, 1750); assert.equal(B.run({ ...base, ...A, billing: "Account,Household,Value,,\n1,Lee,600000,700000,800000\n,,7/31,8/31,9/30\n".split("\n").sort((p, q) => (q[0] === "A") - (p[0] === "A") || (q[0] === ",") - (p[0] === ",")).join("\n") }).total, 1750);
  const wide = "Account,Value,,Fee,\n,Q1 2026,Q2 2026,Q1 2026,Q2 2026\n1,400000,420000,1000,1050\n", y = Y.sort({ name: "y.csv", csv: wide }, PS, "end", {}); assert.deepEqual(y.pieces.map((p) => p.p), [0, 1]); assert.equal(y.err, "");
  const bare = "Client,Acct,Balance,,,Fee\nLee,1001,600000,700000,800000,1750\n", l = table(bare); assert.match(l.stop, /column 4, which has no heading, such as 700000 and column 5, which has no heading, such as 800000\. Say below/); assert.deepEqual(l.filter((q) => q.use === null).map((q) => q.name), ["Column 4, no heading", "Column 5, no heading"]); assert.match(note(l, "Column 4, no heading"), /^It has amounts but no heading/);
  for (const ok of ["Account,Value,Fee,\n1,400000,1000,ok\n", "Account,Value,Fee,Date,,\n1,400000,1000,2026-09-30,,\n", "Account,Value,Fee\n1,400000,1000\n"]) assert.equal(table(ok).stop, undefined, ok);
});

test("averages for whole months count by their days, month-end values equally, and the check takes either", () => {
  const A = { basis: "average" }, H = "Account,Jul Avg Daily Balance,Aug Avg Daily Balance,Sep Avg Daily Balance", rows = "1,600000,800000,1000000\n2,6000000,8000000,4000000\n", b = B.run({ ...base, ...A, billing: H + "\n" + rows }); assert.deepEqual(fees(b), [1994.57, 11032.61]);      // (31 x 600,000 + 31 x 800,000 + 30 x 1,000,000) / 92
  assert.match(words(b), /Each month\u2019s average counts for the days in that month\./); assert.deepEqual(fees(B.run({ ...base, ...A, monthAvg: "equal", billing: H + "\n" + rows })), [2000, 11000]); assert.deepEqual(fees(B.run({ ...base, ...A, billing: "Account,Jul value,Aug value,Sep value\n" + rows })), [2000, 11000]);
  assert.deepEqual(fees(B.run({ ...base, ...A, billing: "Account,Date,Average daily balance\n1,2026-07-31,600000\n1,2026-08-31,800000\n1,2026-09-30,1000000\n" })), [1994.57]); assert.deepEqual(fees(B.run({ ...base, ...A, billing: "Account,Opened," + H.slice(8) + "\n1,2026-08-16,,800000,1000000\n" })), [1163.04]);      // open for 16 days of August and 30 of September
  for (const f of [1994.57, 2000]) { const r = F.check({ ...base, ...A, billing: H + ",Fee\n1,600000,800000,1000000," + f + "\n" }); assert.deepEqual([r.bad.length, r.asks.length, r.loose.length], [0, 0, 0], f); assert.equal(r.notes.some((n) => /1 fee matches only if average balances for whole months count equally, and we accepted that: 1\./.test(n)), f === 2000); }
});

test("small things: opening and closing values, a goodwill credit, a fee holiday, a later relative, one number at two custodians, a fee on every date", () => {
  const A = { basis: "average" }, oc = "Account,6/30/2026 value,9/30/2026 value\n1,400000,600000\n"; assert.deepEqual(fees(B.run({ ...base, ...A, billing: oc })), [1250]); assert.deepEqual(fees(B.run({ ...base, ...A, billing: "Account,Date,Value\n1,2026-06-30,400000\n1,2026-09-30,600000\n" })), [1250]); let g = F.billing(oc.replace("value\n", "value,Fee\n").replace("0\n", "0,1250\n"), null, "average", null, W); assert.match(F.columns(g)[1].note, /^It counts for Jun 30, 2026\. We average the dates\./);
  assert.deepEqual(fees(B.run({ ...base, ...A, billing: "Account,6/30/2026 value,7/31/2026 value,8/31/2026 value,9/30/2026 value\n1,1,500000,560000,620000\n" })), [1400]);      // month-ends: the one before the period stays out
  const c = "Account,Value,Fee,Credit\n1,400000,1000,\n2,500000,1250,100\n", r = test1(c, F.choose(table(c), 3, "credit")); assert.deepEqual([r.over, r.under, r.missedYear], [0, 0, 0]); assert.ok(r.notes.some((n) => /1 fee matches before a credit was taken off: 2, \$100\.00\. We don\u2019t count that as a fee you missed\./.test(n))); const bad = "Account,Value,Fee,Credit\n1,400000,1000,\n2,500000,1500,100\n"; assert.equal(test1(bad, F.choose(table(bad), 3, "credit")).over, 150);
  const nt = test1("Account,Value,Gross Fee,Fee Credit,Net Fee\n1,1000000,2500,0,2500\n2,500000,1250,-100,1150\n"); assert.deepEqual([nt.billed, nt.over, nt.under, nt.missedYear], [3750, 0, 0, 0]); assert.ok(nt.notes.some((n) => /We set aside \$100\.00 given back under \u201cFee Credit\u201d \(2\)/.test(n))); const nb = "Account,Value,Fee,Credit\n1,400000,1000,\n2,500000,1150,100\n"; assert.equal(test1(nb, F.choose(table(nb), 3, "")).under, 0);
  const h = "Account,Value,Fee,Notes\n1,400000,0,on fee holiday until Oct\n2,500000,1250,\n", n = F.check({ ...base, billing: h, maps: { billing: { ok: "*|", account: 0, value: 1, fee: 2 } } }).notes; assert.ok(n.some((x) => /1, \u201cNotes: on fee holiday until Oct\u201d/.test(x)), n.join("\n"));
  g = F.agreed("Account,Household,Agreed rate,Rate in effect from\nA,Lee,1%,2020-01-01\nB,Lee,1%,2020-01-01\nC,none,1%,2020-01-01\nC,Lee,1%,2026-08-15\n", null, null, W.from, W.to); assert.match(F.columns(g.g, null, { list: g.a.list }).find((q) => q.use === "house").note, /It puts 3 accounts into one family: Lee \(A, B, C\)/);
  const two = B.run({ ...base, billing: "Account,Custodian,Value\n555,Schwab,400000\n555,Fidelity,300000\n777,Schwab,100000\n" }); assert.deepEqual(two.r.rows.map((x) => x.id), ["777"]); assert.match(two.problems.map((p) => p.text).join("\n"), /Not billed\. It is listed at Schwab and Fidelity\. If these are two accounts with the same number, give each its own/);
  const m = "Account,Date,Value,Fee\n" + [["07-31", 700000], ["08-31", 800000], ["09-30", 900000]].map(([d, v]) => `1,2026-${d},${v},2000`).join("\n") + "\n", q = F.check({ ...base, ...A, billing: m }); assert.deepEqual([q.billed, q.bad.length], [2000, 0]); assert.ok(q.notes.some((x) => /The same fee is on every dated row of 1 account, so we counted it once: 1\./.test(x)));
});

test("fees headed by different months are different bills, not two versions of one", () => { const l = table("Account,Q1 Value,Fee billed Apr,Q2 Value,Fee billed Jul\n1,900000,2250,1000000,2500\n"); assert.ok(l.stop); assert.doesNotMatch(l.stop + l.map((q) => q.note).join(), /aren\u2019t the same|the one the client paid/); });

test("only the accounts on it: a relative with its own rate is on the schedule it is named on", () => {
  const two = [{ name: "Standard", ...S }, { name: "Fixed", method: "tiered", tiers: [{ upTo: 1e6, rate: 0.005 }, { upTo: Infinity, rate: 0.004 }] }], rows = [["1001", 3000000], ["1002", 1500000], ["1003", 500000]], L = (p) => `Account,Household,Fee schedule,Agreed rate\n1001,Lee,Standard,\n1002,Lee,Fixed,\n1003,Lee,${p},0.5%\n`, x = { schedules: two, twoPlans: "plan" };
  // 1001 alone on Standard: (10,000 + 16,000) / 4. 1002 and 1003 share the steps of Fixed: (5,000 + 4,000) / 2,000,000 on 1,500,000
  const b = bill(rows, L("Fixed"), x); assert.deepEqual(fees(b), [6500, 1687.5, 625]); assert.match(words(b), /The total that sets the rate is \$3,000,000\.00\. Not in it: 1002, which is on another schedule; 1003, which is on another schedule\./);
  // a rate of its own with no schedule named says nothing about the schedule: it counts, as before
  assert.equal(fees(bill(rows, L(""), x))[0], 6214.29); assert.equal(fees(bill(rows, L("Standard"), x))[0], 6214.29);
  // a flat fee is no different
  assert.deepEqual(fees(bill(rows, "Account,Household,Fee schedule,Flat yearly fee\n1001,Lee,Standard,\n1002,Lee,Fixed,\n1003,Lee,Fixed,4000\n", x)), [6500, 1687.5, 1000]);
});
