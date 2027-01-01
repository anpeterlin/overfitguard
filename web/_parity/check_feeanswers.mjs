// What a file can't tell by itself is asked once, in plain words, and ordinary files bring no question: assets left out that may be off already, a file for another period, a small percent under a discount.
// Fees expected here were worked out by hand: 1% a year to $1M, 0.8% to $3M, a quarter at an equal share.
// Run: node --test web/_parity/check_feeanswers.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url), F = require("../feecheck.js"), B = require("../feebill.js"), Y = require("../feeyear.js"), P = require("../proof.js"), { open } = await import("./page.mjs");
(await import("./clerk.mjs")).likely(F, {}, false);      // the questions on a billing file get the answer marked as likely; check_feeblind.mjs tests the questions
const S = { method: "tiered", tiers: [{ upTo: 1e6, rate: 0.01 }, { upTo: 3e6, rate: 0.008 }, { upTo: Infinity, rate: 0.006 }] }, base = { ppy: 4, days: "period", from: "2026-07-01", to: "2026-09-30", households: true, schedules: [S], minimum: 0, tolerance: 1, basis: "end" }, M = { firm: "Firm A", prepared: "2026-10-01", files: [] };
const check = (billing, x = {}) => F.check({ ...base, billing, ...x }), bill = (billing, x = {}) => B.run({ ...base, billing, ...x }), stop = (f) => { try { f(); } catch (e) { assert.ok(e instanceof P.ProofError, e.stack); return e; } assert.fail("it went ahead"); }, bad = (r) => r.bad.map((x) => [x.id, x.charged, x.expected]), fees = (b) => Object.fromEntries(b.r.rows.map((x) => [x.id, x.charged])), csv = (l) => l.map((r) => r.join()).join("\n") + "\n";
const filled = async (at) => { const w = await open(at); w.type("from", "2026-07-01"); w.type("to", "2026-09-30"); [["1000000", "1"], ["3000000", "0.8"], ["", "0.6"]].forEach(([u, r], i) => { w.type(w.document.querySelectorAll("[data-u]")[i], u); w.type(w.document.querySelectorAll("[data-r]")[i], r); }); return w; };

// ---- assets left out, in the agreements list ----
const LEFT = "Account,Assets Left Out\n1001,50000\n1002,\n1003,100000\n", net = [[1001, 950000, 900000, 2250], [1002, 400000, 400000, 1000], [1003, 700000, 600000, 1500]], two = (h, l = net) => csv([["Account", "Total Value", h, "Fee"], ...l]), one = (h, l = net) => csv([["Account", h, "Fee"], ...l.map((r) => [r[0], r[2], r[3]])]), right = { 1001: 2250, 1002: 1000, 1003: 1500 };

test("assets left out are held against the billing file's own columns, and never taken off twice", () => {
  for (const h of ["Billable Value", "Billed Value", "Net Billable Assets"]) {
    const r = check(two(h), { terms: LEFT }); assert.deepEqual(bad(r), [], h); assert.ok(r.notes.some((n) => n.includes(`\u201c${h}\u201d no longer holds the assets left out: \u201cTotal Value\u201d is higher`)), h); assert.deepEqual(fees(bill(csv([["Account", "Total Value", h], ...net.map((l) => l.slice(0, 3))]), { terms: LEFT })), right, h);
    // one account was really billed on what should be left out
    assert.deepEqual(bad(check(two(h, [...net.slice(0, 2), [1003, 700000, 700000, 1750]]), { terms: LEFT })), [["1003", 1750, 1500]], h);
  }
});

test("when nothing settles it we ask, whatever the heading says, in the fee check, fee billing and the yearly test", async () => {
  const q = stop(() => check(one("Billable Value"), { terms: LEFT })); assert.match(q.message, /leaves out \$50,000\.00 for 1001, and \u201cBillable Value\u201d is \$900,000\.00\. Does that still include the assets left out\?/); assert.deepEqual(stop(() => bill(csv([["Account", "Billable Value"], ...net.map((l) => [l[0], l[2]])]), { terms: LEFT })).left, q.left);
  const off = { terms: LEFT, notSaid: ["left=off|Billable Value"] }, still = { terms: LEFT, notSaid: ["left=in|Billable Value"] }, r = check(one("Billable Value"), off); assert.deepEqual(bad(r), []); assert.equal(check(one("Billable Value"), still).over, 375); assert.deepEqual(fees(bill(one("Billable Value").replace(/,[^,\n]*$/gm, ""), off)), right);
  // the answer is kept with the record, and the heading it was about decides whether it still counts
  const s = F.readSnapshot(F.reportHtml(r, { ...M, full: true })); assert.deepEqual(s.settings.notSaid, off.notSaid); assert.ok(stop(() => check(one("Billed Value"), off)).left);
  const files = [0, 1, 2, 3].map((i) => ({ name: `Q${i + 1} 2026.csv`, csv: one("Billable Value") })), yr = { ...base, first: "2026-01-01", files }; assert.ok(stop(() => Y.test({ ...yr, terms: LEFT })).left); const y = Y.test({ ...yr, ...off }); assert.deepEqual([y.over, y.under], [0, 0]);
  // a plain heading is asked about too: both readings are possible, and the fees differ
  for (const h of ["Market Value", "Value", "Account Value", "AUM", "Managed Assets", "Supervised Assets", "Eligible Assets", "Adjusted Value", "Total Managed Value"]) { const f = one(h); assert.ok(stop(() => check(f, { terms: LEFT })).left, h); assert.deepEqual(bad(check(f, { terms: LEFT, notSaid: ["left=off|" + h] })), [], h); assert.equal(check(f, { terms: LEFT, notSaid: ["left=in|" + h] }).over, 375, h); assert.ok(stop(() => bill(csv([["Account", h], ...net.map((l) => [l[0], l[2]])]), { terms: LEFT })).left, h); }
  // a file with its own column, and a list with nothing left out: no question
  assert.equal(check(one("Billable Value"), { terms: "Account,Assets Left Out\n1001,\n1002,\n1003,0\n" }).bad.length, 0);
  assert.equal(check("Account,Total Value,Excluded Assets,Billable Value,Fee\n1001,950000,50000,900000,2250\n1002,400000,0,400000,1000\n1003,700000,100000,600000,1500\n", { terms: LEFT }).bad.length, 0);
  for (const [at, file, done] of [["/fee-check", one("Billable Value"), /All 3 fees match/], ["/fee-billing", one("Billable Value").replace(/,[^,\n]*$/gm, ""), /\$4,750\.00/]]) {
    const w = await filled(at); await w.add("bill", ["f.csv", file]); await w.add("terms", ["t.csv", LEFT]); if (at === "/fee-billing") w.type("firm", "Firm A"); await w.submit(); const s = w.$("termsMap").querySelector('[data-id="left"]') || [...w.$("termsMap").querySelectorAll("select")].find((x) => [...x.querySelectorAll("option")].some((o) => o.getAttribute("value") === "off")); assert.ok(s, at + w.$("termsMap").textContent); assert.match(w.$("termsMap").textContent, /Does \u201cBillable Value\u201d still include the assets left out\?/);
    w.type(s, "off"); await w.settle?.(); await w.submit(); assert.match(w.$("out").textContent, done, at); assert.deepEqual(w.errors, []); }
});

// ---- a file for another period ----
const V = (h, v, fee = true) => csv([["Account", "Value", ...(fee ? ["Fee"] : []), h], [1001, 880000, ...(fee ? [2200] : []), v], [1002, 390000, ...(fee ? [975] : []), v]]);

test("when every row names another period, we stop and say which, in the fee check and in fee billing", () => {
  for (const [h, v, t] of [["As Of Date", "6/30/2026", "Jun 30, 2026"], ["Billing Date", "6/30/2026", "Jun 30, 2026"], ["Bill Date", "4/1/2026", "Apr 1, 2026"], ["Statement Date", "6/30/2026", "Jun 30, 2026"], ["Period End", "6/30/2026", "Jun 30, 2026"], ["Period Start", "4/1/2026", "Apr 1, 2026"], ["Quarter", "Q2 2026", "Q2 2026"], ["Billing Period", "Q2 2026", "Q2 2026"], ["Period", "4/1/2026 - 6/30/2026", "4/1/2026 - 6/30/2026"]]) {
    const e = stop(() => check(V(h, v))); assert.ok(e.message.startsWith(`Your billing file says \u201c${t}\u201d under \u201c${h}\u201d, on every row. You are testing Q3 2026.`), h + e.message); if (h !== "Period Start") assert.ok(stop(() => bill(V(h, v, false))).message.includes(`\u201c${t}\u201d under \u201c${h}\u201d, on every row. You are billing Q3 2026.`), h);
    // the answer is for this file and these dates only, and the record says it was given
    const r = check(V(h, v), { notSaid: [e.other.key] }); assert.equal(r.bad.length, 0); assert.ok(r.notes.some((n) => /You said that it is the right file for Q3 2026\./.test(n))); assert.ok(stop(() => check(V(h, v), { from: "2026-10-01", to: "2026-12-31", notSaid: [e.other.key] })).other, h);
  }
});

test("dates that fit the period bring no question", () => {
  for (const [h, v, basis = "end"] of [["As Of Date", "9/30/2026"], ["As Of Date", "10/1/2026"], ["Billing Date", "10/2/2026"], ["Invoice Date", "10/15/2026"], ["Bill Date", "7/1/2026", "start"], ["Billing Date", "6/25/2026", "start"], ["As Of Date", "6/30/2026", "start"], ["Period End", "9/30/2026"], ["Period Start", "7/1/2026"], ["Quarter", "Q3 2026"], ["Quarter", "Q3"], ["Quarter", "3"], ["Billing Period", "7/1/2026 - 9/30/2026"], ["Report Date", "10/20/2026"], ["Inception Date", "6/30/2019"], ["Statement Date", "9/30/2026"], ["As Of Date", "8/15/2026", "average"]]) { let r; try { r = check(V(h, v), { basis }); } catch (e) { assert.ok(!e.other, `${h} ${v} ${e.message}`); continue; } assert.equal(r.bad.length, 0, h + v); }
  // another column that fits settles it
  assert.equal(check("Account,Value,Fee,Quarter,Statement Date\n1001,880000,2200,Q3 2026,6/30/2026\n1002,390000,975,Q3 2026,6/30/2026\n").bad.length, 0);
});

test("on the page the question is under the file, and goes away with other dates", async () => {
  const w = await filled("/fee-check"); await w.add("bill", ["f.csv", V("Billing Period", "Q2 2026")]); await w.submit(); const find = () => [...w.$("billMap").querySelectorAll("select")].find((x) => [...x.querySelectorAll("option")].some((o) => o.textContent === "Yes, it is for Q3 2026")); assert.ok(find()); assert.ok(w.$("res").hidden);
  w.type("from", "2026-04-01"); w.type("to", "2026-06-30"); assert.ok(!find()); await w.submit(); assert.match(w.$("out").textContent, /All 2 fees match/); w.type("from", "2026-07-01"); w.type("to", "2026-09-30"); await w.submit(); w.type(find(), "yes"); await w.submit(); assert.match(w.$("out").textContent, /All 2 fees match/); assert.match(w.$("out").textContent, /You said that it is the right file for Q3 2026/); assert.deepEqual(w.errors, []);
});

test("an account with rows for other periods only is named, and said to have no row for this one", () => {
  const f = "Account,Period End,Value,Fee\n1001,6/30/2026,880000,2200\n1001,9/30/2026,900000,2250\n1002,6/30/2026,400000,1000\n1002,9/30/2026,420000,1050\n1003,6/30/2026,300000,750\n", t = "Account,Household\n1001,\n1002,\n1003,\n", v = f.replace(/,[^,\n]*$/gm, "");
  const r = check(f, { terms: t }); assert.equal(F.why(r.loose[0]), "It has no row for this period. The file has one for Jun 30, 2026."); assert.ok(check(f).notes.includes("1 account has rows for other periods, but none for this one, so it isn\u2019t tested: 1003."));
  assert.match(bill(v, { terms: t }).problems.map((p) => p.id + p.text).join(), /1003On your agreements list, but the values file has no row for this period, only one for Jun 30, 2026, so it wasn\u2019t billed\./); assert.ok(bill(v).r.notes.includes("1 account has rows for other periods, but none for this one, so it isn\u2019t billed: 1003."));
});

// ---- a small percent under a discount ----
const D = (h, a = "0.10%", b = "0.25%") => `Account,${h}\n1001,${a}\n1002,${b}\n1003,\n`, VD = "Account,Value\n1001,900000\n1002,400000\n1003,600000\n", use = (terms, name, u) => { let g; try { g = F.terms(terms, null, []); } catch (e) { g = e.grid; } const l = F.columns(g); return { terms: F.mapOf(F.choose(l, l.find((q) => q.name === name).j, u)) }; };

test("a discount with a percent sign below 1% is asked about: off the yearly rate, or of the fee", () => {
  for (const h of ["Discount", "Fee Discount", "Discount %", "Fee Reduction"]) {
    assert.match(stop(() => bill(VD, { terms: D(h) })).message, /^Is \u201c0\.10%\u201d under \u201c.*\u201d 0\.10% off the yearly rate, or 0\.10% of the fee\? Off the rate, 1\.00% a year becomes 0\.90%\. Of the fee, a fee of \$1,000\.00 becomes \$999\.00\. Say which it is\.$/, h);
    assert.deepEqual(fees(bill(VD, { terms: D(h), maps: use(D(h), h, "points") })), { 1001: 2025, 1002: 750, 1003: 1500 }, h); assert.deepEqual(fees(bill(VD, { terms: D(h), maps: use(D(h), h, "discount") })), { 1001: 2247.75, 1002: 997.5, 1003: 1500 }, h); }
  for (const [a, b] of [["0.10%", "0.25%"], ["0.10", "0.25"]]) assert.deepEqual(fees(bill(VD, { terms: D("Rate Discount", a, b) })), { 1001: 2025, 1002: 750, 1003: 1500 });
  for (const t of [D("Discount", "10%", "25%"), D("Discount", "10", "25"), D("Rate Discount", "10%", "25%"), D("Discount", "1%", "5%")]) assert.ok(bill(VD, { terms: t }).r.rows.length === 3, t);
});

test("a discount off the yearly rate holds in families, with own rates, limits and money that moved, and on the bill", () => {
  const t = "Account,Household,Agreed rate,Rate Discount\n1001,,,0.10%\n1003,Ng,,0.25%\n1004,Ng,,\n1005,,0.80%,0.20%\n", v = "Account,Value\n1001,900000\n1003,1000000\n1004,1000000\n1005,400000\n", b = bill(v, { terms: t }); assert.deepEqual(fees(b), { 1001: 2025, 1003: 1625, 1004: 2250, 1005: 600 });
  assert.ok(B.formula(b, b.bills[0]).includes("The rate shown already includes your discount off the yearly rate, 0.10%.")); assert.deepEqual(fees(bill(v, { terms: t, minimum: 3000 }))[1005], 750);
  const m = bill("Account,Value\n1001,900000\n", { terms: "Account,Rate Discount\n1001,0.10%\n", flows: "Account,Date,Amount\n1001,2026-08-15,-90000\n" }).r.rows[0].charged; assert.equal(m, Math.round((2025 + 90000 * 0.009 / 4 * 46 / 92) * 100) / 100);
  // in the fee check a discount that wasn't given is found, and the record keeps how the column was read
  const r = check("Account,Value,Fee\n1001,900000,2250\n1003,1000000,1625\n1004,1000000,2250\n1005,400000,600\n", { terms: t }); assert.deepEqual([bad(r), r.bad[0].cause], [[["1001", 2250, 2025]], "discount"]); const s = F.readSnapshot(F.reportHtml(r, { ...M, full: true })); assert.equal(check("Account,Value,Fee\n1001,900000,2025\n", { terms: s.terms, maps: { terms: s.termsMap } }).bad.length, 0);
  assert.match(bill(v, { terms: "Account,Rate Discount,Flat yearly fee\n1001,0.10%,6000\n" }).problems.map((p) => p.text).join(), /comes off a yearly rate, but it pays a flat fee/);
});

test("only fee billing says that each family gets one bill", () => {
  const g = F.terms("Account,Household\n1,Lee\n2,Lee\n", null, []), note = (o) => F.columns(g, null, o).find((q) => q.name === "Household").note; assert.match(note({ bills: true }), /Each family gets one bill\./); assert.doesNotMatch(note({ bills: false }), /one bill/); assert.match(note({ bills: false }), /one family: Lee \(1, 2\)\.$/);
});

// ---- several bills in one period ----
test("a row for each month of a quarter is never added into one value", () => {
  const rows = (h, d, fee = true) => csv([["Account", "Market Value", ...(fee ? ["Fee"] : []), h], ...[[1001, 900000, 750], [1001, 930000, 775], [1001, 960000, 800], [1002, 400000, 333.33], [1002, 400000, 333.33], [1002, 400000, 333.34]].map((x, i) => [x[0], x[1], ...(fee ? [x[2]] : []), d[i % 3]])]), names = [["Month", ["Jul 2026", "Aug 2026", "Sep 2026"]], ["Period", ["July", "August", "September"]], ["Billing Period", ["7/1/2026 - 7/31/2026", "8/1/2026 - 8/31/2026", "9/1/2026 - 9/30/2026"]]], days = [["Month End", ["7/31/2026", "8/31/2026", "9/30/2026"]], ["Billing Date", ["7/31/2026", "8/31/2026", "9/30/2026"]]];
  for (const [h, d] of [...names, ...days]) { const e = stop(() => check(rows(h, d))); assert.match(e.message, /more than one row for the same accounts within Q3 2026/); assert.ok(e.message.includes(`\u201c${d[1]}\u201d`) && e.message.includes(`under \u201c${h}\u201d`)); assert.deepEqual(bad(check(rows(h, d), { ppy: 12, from: "2026-08-01", to: "2026-08-31" })), [], h); }
  for (const [h, d] of names) assert.match(stop(() => bill(rows(h, d, false))).message, /^Your values file has more than one row/, h);
  // the average of dated values, a year with its quarters named, and a part of a few accounts in the same period are what they were
  for (const [h, d] of days) assert.deepEqual(bad(check(rows(h, d), { basis: "average" })), [], h);
  assert.equal(check("Account,Value,Fee,Billing Period\n1001,900000,2250,7/1/2026 - 9/30/2026\n1002,400000,1000,7/1/2026 - 9/30/2026\n1003,600000,1500,7/1/2026 - 9/30/2026\n").bad.length, 0);
  assert.equal(check("Account,Description,Value,Fee,Month\n1001,Fee,900000,750,Jul 2026\n1001,Credit,,-50,Jul 2026\n1002,Fee,400000,333.33,Jul 2026\n", { ppy: 12, to: "2026-07-31" }).rows.length, 2);
});

// ---- blank family names in a year's files ----
test("in a year's billing files, blank family names are asked about when nothing settles them", async () => {
  const sch = (v) => v < 1e6 ? v * 0.01 : 1e4 + (v - 1e6) * 0.008, year = (who, slip) => [0, 1, 2, 3].map((i) => { const k = 1 + i / 50, A = who.map(([id, h, v, g]) => [id, h, v * k, g]), T = {}; A.forEach((x) => { T[x[3]] = (T[x[3]] || 0) + x[2]; }); return { name: `Q${i + 1} 2026.csv`, csv: csv([["Account", "Household", "Value", "Fee"], ...A.map((x) => [x[0], x[1], x[2].toFixed(2), (x[2] / T[x[3]] * sch(T[x[3]]) / 4 + (x[0] === slip ? 90 : 0)).toFixed(2)])]) }; }), go = (files, x = {}) => Y.test({ ...base, first: "2026-01-01", files, ...x });
  const mixed = [["1001", "Ng", 9e5, 0], ["1002", "", 6e5, 0], ["1003", "", 4e5, 1], ["1004", "Lee", 3e5, 2], ["1005", "", 1.2e6, 2], ["1006", "", 1.1e6, 3]], merged = mixed.map((x) => x[0] === "1003" ? [x[0], x[1], x[2], 0] : x[0] === "1006" ? [x[0], x[1], x[2], 2] : x), none = mixed.map((x, i) => [x[0], x[1], x[2], i]);
  assert.match(stop(() => go(year(mixed))).message, /Do those rows belong to the family above, or to no family\?/); assert.ok(stop(() => go(year(none))).blank); assert.ok(go(year(mixed), { carryBilling: true }).over > 0);
  // the fees themselves settle it, with or without one wrong fee
  const g = go(year(merged)); assert.deepEqual([g.over, g.under], [0, 0]); const s = go(year(merged, "1002")); assert.equal(s.clients.filter((c) => c.over || c.under).length, 1); assert.equal(go(year(none), { carryBilling: false }).over, 0);
  const w = await open("/fee-year"); w.type("first", "2026-01-01"); [["1000000", "1"], ["3000000", "0.8"], ["", "0.6"]].forEach(([u, r], i) => { w.type(w.document.querySelectorAll("[data-u]")[i], u); w.type(w.document.querySelectorAll("[data-r]")[i], r); }); await w.add("bill", ...year(none).map((f) => [f.name, f.csv])); await w.submit(); assert.ok(w.$("res").hidden);
  const q = () => [...w.$("billList").querySelectorAll("select")].find((x) => [...x.querySelectorAll("option")].some((o) => o.textContent === "Belong to no family")); assert.ok(q()); await w.submit(); assert.match(w.$("err").textContent, /rows with no family name/i); w.type(q(), "no"); await w.submit(); assert.ok(!w.$("res").hidden); assert.doesNotMatch(w.$("out").textContent, /charged the wrong fee/); assert.deepEqual(w.errors, []);
});
