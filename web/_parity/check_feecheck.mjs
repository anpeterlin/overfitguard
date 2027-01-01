// The fee check: fees worked by hand, how rates and files are read, each cause, and a measured detection rate.
// Run: node --test web/_parity/check_feecheck.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url), F = require("../feecheck.js"), P = require("../proof.js"), T = require("../trackrecord.js");
(await import("./clerk.mjs")).likely(F);      // the questions on a billing file get the answer marked as likely; check_feeblind.mjs tests the questions
const near = (a, b, m, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${m || ""} ${a} vs ${b}`);
const S = { method: "tiered", tiers: [{ upTo: 1e6, rate: 0.01 }, { upTo: 3e6, rate: 0.008 }, { upTo: Infinity, rate: 0.006 }] };
const base = { ppy: 4, days: "period", from: "2026-07-01", to: "2026-09-30", households: true, schedule: S, minimum: 0, tolerance: 1 };
const go = (rows, terms, x = {}) => F.check({ ...base, billing: "Account,Value,Fee\n" + rows.map((r) => r.join(",")).join("\n"), terms, ...x });
const stops = (f, re) => assert.throws(f, (e) => e instanceof P.ProofError && re.test(e.message), String(re));

test("the schedule, by hand: slices, whole balance, and a smallest fee", () => {
  near(F.yearly(S, 5e6), 10000 + 16000 + 12000); near(F.yearly({ ...S, method: "whole" }, 5e6), 30000); near(F.yearly({ ...S, method: "whole" }, 1e6), 10000); near(F.yearly(S, 0), 0);
  const r = go([["A", 5e6, 9500], ["B", 1e5, 1250]], null, { minimum: 5000 }); assert.equal(r.bad.length, 0); near(r.expected, 9500 + 1250);
});

test("families, agreed rates, assets left out, and part periods, by hand", () => {
  const t = "Account,Agreed rate,Household,Excluded,Opened,Closed\nA,,Smith,,,\nB,,SMITH,,,\nC,0.75%,,,,\nD,,,200000,,\nE,,,,2026-08-16,\nF,,,,,2026-07-31\n";
  const r = go([["A", 1e6, 1], ["B", 1e6, 1], ["C", 8e5, 1], ["D", 1e6, 1], ["E", 4e5, 1], ["F", 4e5, 1]], t), e = Object.fromEntries(r.rows.map((x) => [x.id, x.expected]));
  near(e.A, 18000 / 2 / 4); near(e.C, 1500); near(e.D, 2000); near(e.E, 1000 * 46 / 92); near(e.F, 336.96);   // 1000 * 31 / 92, in whole cents assert.equal(r.families, 1);
  near(go([["A", 1e6, 1], ["B", 1e6, 1]], t, { households: false }).rows[0].expected, 2500);
  near(go([["A", 1e6, 1]], null, { days: "365" }).rows[0].expected, 2520.55);
  // a refund on its own row is counted against the charge
  assert.equal(go([["F", 4e5, 1000], ["F", 4e5, -(1000 - 1000 * 31 / 92).toFixed(2)]], t.replace(/\nA.*\nB.*\nC.*\nD.*\nE.*/, "")).bad.length, 0);
});

test("each cause is named, with the right sign", () => {
  const t = (s) => "Account,Agreed rate,Household,Excluded,Opened,Closed\n" + s, one = (rows, terms, x) => { const r = go(rows, terms, x), b = r.bad[0]; assert.ok(b, "nothing found"); assert.ok(F.why(b).length > 10); return [b.cause, Math.sign(b.diff)]; };
  assert.deepEqual(one([["A", 5e5, 2500]], null), ["double", 1]); assert.deepEqual(one([["A", 5e5, 1250], ["A", 5e5, 1250]], null), ["twice", 1]); assert.deepEqual(one([["A", 5e5, 0]], null), ["missed", -1]);
  assert.deepEqual(one([["A", 5e5, 1250]], t("A,,,,,2026-06-15")), ["closed", 1]); assert.deepEqual(one([["A", 5e5, 1250]], t("A,,,,,2026-08-15")), ["refund", 1]); assert.deepEqual(one([["A", 5e5, 1250]], t("A,,,,2026-08-15,")), ["prorate", 1]);
  assert.deepEqual(one([["A", 5e5, 1250]], t("A,,,100000,,")), ["excluded", 1]); assert.deepEqual(one([["A", 1e6, 2500], ["B", 1e6, 2250]], t("A,,H,,,\nB,,H,,,")), ["house", 1]);
  assert.deepEqual(one([["A", 2e6, 4000]], null), ["method", -1]); assert.deepEqual(one([["A", 5e5, 1250]], t("A,0.8%,,,,")), ["standard", 1]); assert.deepEqual(one([["A", 5e5, 416.67]], null), ["period", -1]);
  assert.deepEqual(one([["A", 5e5, 12500]], null), ["decimal", 1]); assert.deepEqual(one([["A", 5e5, 1100]], null), ["rate", -1]); assert.deepEqual(one([["A", 5e6, 12500]], null), ["flat", 1]);
  const c = F.check({ ...base, billing: "Account,Value,Fee,Custodian value\nA,500000,1250,400000\nB,500000,1250,500100" }); assert.deepEqual(c.bad.map((x) => [x.id, x.cause, Math.round(x.diff)]), [["A", "stale", 250]]);
  const l = go([["A", 5e5, 1250], ["Z", 5e5, 1250]], "Account,Agreed rate,Value\nA,,\nM,1%,400000\nFree,0%,9\n"); assert.deepEqual(l.loose.map((x) => [x.id, x.cause]), [["Z", "unlisted"], ["M", "unbilled"]]); near(l.loose[1].est, 1000); near(l.under, 1000);
});

test("rates and exports are read as people write them", () => {
  const list = (g) => Object.fromEntries(F.accounts(g).list.map((x) => [x.id, x])), r = (h, v) => list(F.terms(`Account,${h}\n` + v.map((x, i) => `K${i},${x}`).join("\n"))).K0.rate;
  for (const [h, v] of [["Rate", ["1.00%", "0.75%"]], ["Rate", ["1.00", "0.75"]], ["Annual fee %", ["1", "0.8"]], ["Rate", ["0.01", "0.0075"]], ["Rate (bps)", ["100", "75"]], ["Fee rate", ["100", "75"]]]) near(r(h, v), 0.01, h + v);
  const x = list(F.billing("Quarterly billing\nRun 10/2/2026\nAccount Number,Account Name,Billable Value,Total Account Value,Advisory Fee\n\"12-3\",Core,\"$1,000,000.00\",\"$1,200,000.00\",\"($2,500.00)\"\n4,Core,500000,500000,(1250)\nTotal,,1500000,,(3750)\n"));
  assert.equal(Object.keys(x).length, 2); assert.equal(x["12-3"].value, 1e6); assert.deepEqual(x["12-3"].fees, [2500]);
  near(list(F.billing("Client\tAUM\tFee charged\nA\t100\t1\n")).A.value, 100);
});

test("a bad entry stops only its own account, and settings that can't work say what to fix", () => {
  const p = (rows, t, x) => go([...rows, ["OK", 5e5, 1250]], t, x), issue = (r) => { assert.equal(r.rows.length, 1); assert.equal(r.bad.length, 0); return F.why(r.loose.find((y) => y.cause === "unread")); };
  assert.match(issue(p([["A", "", 250]], null)), /no value/); assert.match(issue(p([["A", "abc", 250]], null)), /read \u201cabc\u201d under Value/); assert.match(issue(p([["1.23E+11", 1e5, 250]], null)), /Excel shortened/);
  assert.match(issue(p([["A", 1e5, 250]], "Account,Agreed rate\nA,25%\nOK,")), /25\.00% can\u2019t be right/); assert.match(issue(p([["A", 1e5, 250]], "Account,Excluded\nA,200000\nOK,")), /more than it holds/); assert.match(issue(p([["A", 1e5, 250]], "Account,Agreed rate\nA,0.80%\nOK,1%\nA,1.00%")), /more than one rate: 0\.80% and 1\.00%/);
  assert.match(issue(p([["A", 1e5, 250]], "Account,Agreed rate\nA,\nOK,1%", { schedule: null })), /no agreed rate/); assert.match(issue(p([["A-1", 1e5, 250], ["A1", 1e5, 250]].slice(0, 1), "Account,Fee schedule\nA-1,Bonds\nOK,")), /schedule named \u201cBonds\u201d/);
  stops(() => go([["A", 1e5, 250]], null, { schedule: null }), /fee schedule, or add an agreements list/); stops(() => go([["A", "n/a", 250]], null), /could be checked.*A\. It has no value/); stops(() => F.check({ ...base, billing: "Account,Value\nA,1" }), /find the Fee charged column/);
  stops(() => go([["A", 1e5, 250]], null, { to: "2026-12-31" }), /which isn\u2019t a quarter/); stops(() => go([["A", 1e5, 250]], null, { schedule: { method: "tiered", tiers: [{ upTo: 1e6, rate: 0.01 }] } }), /empty on the last line/); stops(() => go([["A", 1e5, 250]], null, { schedule: { name: "Bonds", method: "tiered", tiers: [{ upTo: 1e6, rate: 0.01 }, { upTo: 5e5, rate: 0.01 }] } }), /\u201cBonds\u201d must go up/);
  assert.equal(go([["A", 1e5, 250]], "Account,Agreed rate\nA,1%", { schedule: null }).bad.length, 0);
});

test("several schedules, a brochure limit, lower rates for cash, and the smallest fee", () => {
  const two = [{ name: "Equity", ...S }, { name: "Bonds", method: "tiered", tiers: [{ upTo: Infinity, rate: 0.004 }] }], t = "Account,Fee schedule,Agreed rate\nA,Equity,\nB,bonds,\nC,,1.25%\n";
  const r = go([["A", 5e5, 1250], ["B", 5e5, 1250], ["C", 5e5, 1562.5]], t, { schedules: two, schedule: null, maxRate: 0.01 }); assert.deepEqual(r.bad.map((x) => [x.id, x.cause, Math.round(x.diff)]), [["B", "plan", 750]]); assert.deepEqual(r.loose.map((x) => [x.id, x.cause]), [["C", "above"]]);
  const c = go([["A", 1e6, 2500]], "Account,Cash\nA,400000", { lowRate: 0.002 }); near(c.rows[0].expected, (600000 * 0.01 + 400000 * 0.002) / 4); assert.equal(c.bad[0].cause, "reduced");
  const m = go([["A", 1e5, 250], ["B", 1e5, 1250], ["F", 1e5, 0]], "Account,Agreed rate\nA,1%\nB,1%\nF,0%", { minimum: 5000 }); assert.deepEqual(m.bad.map((x) => [x.id, x.cause]), [["A", "minimum"]]); near(m.rows[0].expected, 1250);
});

test("deposits and withdrawals are adjusted for by the day, on opening or closing values", () => {
  const f = "Date,Account,Amount\n2026-08-15,A,200000\n2026-08-15,A,500\n2025-01-01,A,900000\n", v = 1e6, days = 92, after = 46;
  const end = go([["A", v, 2500]], null, { flows: f, flowOver: 10000, basis: "end" }); near(end.rows[0].expected, 2500 - 200000 * (days - after) / days * 0.01 / 4); assert.equal(end.bad[0].cause, "flow");      // below $1 million on every day
  near(go([["A", v, 2500]], null, { flows: f, flowOver: 10000, basis: "start" })  .rows[0].expected, 2500 + 200000 * after / days * 0.008 / 4); assert.equal(go([["A", v, 2500]], null, { flows: f, basis: "average" }).bad.length, 0);
});

test("ordinary exports that once gave a wrong answer without saying so", () => {
  const T2 = (rows) => rows.join("\n"), B = (rows, x) => F.check({ ...base, ...x, billing: T2(rows) });
  let r = go([["A", 5e5, 1875]], "Account,Agreed rate\nA,"), n = F.check({ ...base, billing: "Account,Value,Rate,Fee\nA,500000,1.50%,1875" }); assert.equal(Math.round(r.over), 625); assert.equal(Math.round(n.over), 625); assert.ok(n.notes.some((x) => /own rates/.test(x)));   // the billing file's rate is not the agreed rate
  assert.equal(Math.round(B(["Account,Value,Prior Quarter Fee,Current Fee", "A,500000,1250,3000"]).over), 1750); assert.equal(Math.round(B(["Account,Annual Fee,Quarterly Fee,Prior Value,Current Value", "A,5000,1250,1,500000"]).expected), 1250); stops(() => F.unasked.billing("Account,Assets Held Away,Market Value,Gross Fee,Net Fee\nA,9,500000,1500,1250\n", null, "end"), /^Account A has \$1,500\.00 under \u201cGross Fee\u201d and \$1,250\.00 under \u201cNet Fee\u201d\. Which amount should your agreed rate give\?/);
  r = B(["Household,Account,Value,Fee", "Smith,A,1000000,2500", ",B,1000000,2500", "Jones,C,500000,1250"]); assert.equal(Math.round(r.over), 500); assert.ok(r.notes.some((x) => /row above/.test(x)));                                          // a merged cell
  r = F.check({ ...base, billing: "Account,Value,Fee,Custodian value\nA,500000,1250,0" }); assert.deepEqual([r.bad[0].cause, Math.round(r.over)], ["stale", 1250]);
  r = B(["Client Fee Summary", "Run date,10/2/2026", "Account,Value,Fee", "A,500000,1250", "Smith Total,500000,1250", "Report Total,500000,1250", "", "Account Fees are calculated on the last day of each quarter and are for information only."]); assert.equal(r.rows.length, 1); near(r.billed, 1250); assert.equal(r.reads.billing.skipped.length, 3); assert.equal(r.loose.length, 0);
  r = go([["A", 4e5, 1000]], "Account,Opened\nA,2026-10-15"); assert.equal(r.bad[0].cause, "early"); assert.match(F.why(r.bad[0]), /opened 2026-10-15/);
  r = go([["A", 1e6, 4500], ["B", 1e6, 0]], "Account,Household\nA,H\nB,H"); assert.equal(r.bad.length, 0); assert.ok(r.notes.some((x) => /1 family seems to pay from one account: H\./.test(x))); r = go([["A", 1e6, 5000], ["B", 1e6, 0]], "Account,Household\nA,H\nB,H"); assert.deepEqual(r.bad.map((x) => [x.id, x.cause, x.diff]), [["A", "house", 500]]);
  r = B(["Account,Value,Fee,Relationship Manager,Household Billing", "A,1000000,2500,Pat,Yes", "B,1000000,2500,Pat,Yes"]); assert.equal(r.bad.length, 0); r = B(["Account,Value,Fee,Household", "A,1000000,2500,N/A", "B,1000000,2500,-"]); assert.equal(r.bad.length, 0);
  r = B(["Account,Account Type,Value,Fee,Cash %,Discount %,Days Billed,Custodian,Custodian Account Number", "A,IRA,500000,1250,5,10,92,Schwab,12345"]); assert.equal(r.bad.length + r.loose.length, 0);
  r = B(["Account,Value,Fee", "A,500000,1250", "A,300000,750"]); assert.equal(r.bad.length, 0); assert.ok(r.notes.some((x) => /added them together/.test(x))); assert.equal(go([["00123", 5e5, 1250]], "Account,Agreed rate\n123,1%").loose.length, 0); assert.equal(go([["0012", 5e5, 1250], ["12", 5e5, 1250]], null).loose.length, 0);
  r = go([["A", 0, 400]], null); assert.equal(r.bad[0].cause, "empty"); assert.equal(go([["A", -12.5, 0], ["B", 5e5, 1250]], null).bad.length, 0);
  r = go([["A", 5e5, 1250]], "Account,Agreed rate,Excluded,Closed\nA,Standard,No,N/A"); assert.equal(r.bad.length + r.loose.length, 0); assert.equal(B(["\"Account\nNumber\",\"Billable\nValue\",\"Quarterly\nFee\"", "A,500000,1250"]).bad.length, 0);
  assert.equal(go([["A", 5e5, 1250 * 30 / 92]], "Account,Closed\nA,2026-07-31").bad.length, 0);                                                                                                                              // the closing day may or may not be charged
});

test("flat fees, extra charges, discounts, dollar steps, and one account on several dates", () => {
  const t = "Account,Flat yearly fee,Extra charge each quarter,Discount\nA,5000,,\nB,,50,\nC,,,25%\nD,,,\n", ok = [["A", 9e5, 1250], ["B", 5e5, 1300], ["C", 5e5, 937.5], ["D", 5e5, 1250]]; assert.equal(go(ok, t).bad.length, 0);
  assert.deepEqual(go([["B", 5e5, 1250], ["C", 5e5, 1250], ["A", 9e5, 2250]], t).bad.map((x) => [x.id, x.cause]).sort(), [["A", "rate"], ["B", "fixed"], ["C", "discount"]]); near(go([["A", 1, 1]], "Account,Flat yearly fee,Opened\nA,5000,2026-08-16").rows[0].expected, 1250 * 46 / 92);
  const f = { method: "tiered", tiers: [{ upTo: 250000, flat: 2500 }, { upTo: Infinity, rate: 0.008 }] }; near(F.yearly(f, 100000), 2500); near(F.yearly(f, 500000), 4500); near(F.yearly({ ...f, method: "whole" }, 500000), 4000); near(F.yearly({ ...f, method: "whole" }, 250000), 2500); near(F.yearly(f, 0), 0);
  const dated = "Account,Date,Value,Fee\nA,2026-07-31,100000,\nA,2026-08-31,200000,\nA,2026-09-30,600000,1", v = (basis) => F.accounts(F.billing(dated, null, basis), null, basis).list[0].value; assert.equal(v("average"), 300000); assert.equal(v("end"), 600000); assert.equal(v("start"), 100000);
  const r = F.readSnapshot(F.reportHtml(go([["A", 1e5, 625]], null, { schedule: f }), { firm: "X", prepared: "p", full: true, files: [] })); assert.deepEqual(r.settings.schedules[0].tiers, [{ upTo: 250000, rate: 0, flat: 2500 }, { upTo: Infinity, rate: 0.008 }]);
  assert.equal(go([["A", 1e6, 2500]], null, { flows: "Account,Date,Amount\nA,2026-08-15,-200000", flowKind: "in" }).bad.length, 0);
});

test("next time: the record brings back the agreements, and shows changed rates and missing accounts", () => {
  const s = F.sample("2026-12-25"), r = F.check(s), old = F.readSnapshot(F.reportHtml(r, { firm: "X", prepared: "2026-12-25", full: true, files: [] })), again = F.check({ ...s, terms: old.terms, schedules: old.settings.schedules, previous: old });
  assert.deepEqual(again.bad.map((x) => [x.id, x.cause, x.diff.toFixed(2)]), r.bad.map((x) => [x.id, x.cause, x.diff.toFixed(2)])); assert.equal(again.moves.length, 0);
  const later = F.check({ ...s, terms: old.terms.replace(/(C-1005,[^,]*,)[^,]*/, "$10.90%"), billing: s.billing.replace(/C-1010,.*\n/, "") + "C-2000,1,0,1\n", previous: old }).moves; assert.deepEqual(later.map((x) => x.id).sort(), ["C-1005", "C-1010", "C-2000"]); assert.match(later.find((x) => x.id === "C-1005").text, /0\.75% to 0\.90%/);
});

test("refund letters and the corrections file", () => {
  const r = F.check(F.sample("2026-12-25")), f = F.refunds(r, 0.05, "2026-12-25"), L = F.letters(r, { firm: "<i>F" }, 0.05, "2026-12-25"); assert.equal(f.length, 9); near(f[0].interest, Math.round(f[0].amount * 0.05 * 86 / 365 * 100) / 100); near(f[0].total, f[0].amount + f[0].interest);
  assert.equal((L.match(/<section>/g) || []).length, 9); assert.ok(!L.includes("<i>F") && !/NaN|undefined/.test(L)); assert.match(L, /approve it/); const rows = F.fixesCsv(r, 0, "2026-12-25").trim().split("\n"); assert.equal(rows.length, 12); assert.ok(rows.every((x) => x.replace(/"[^"]*"/g, "").split(",").length === 6)); assert.equal(F.letters(go([["A", 5e5, 1250]], null), {}, 0, "2026-12-25"), null);
});

test("a separate day-by-day calculation agrees on 800 firms mixing families, exclusions, cash rates, minimums, part periods and deposits", () => {
  let seed = 77; const R = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296, ri = (a, b) => a + Math.floor(R() * (b - a + 1)), iso = (n) => new Date(Date.UTC(2026, 6, 1) + n * 864e5).toISOString().slice(0, 10); let n = 0, moved = 0, partial = 0;
  for (let f = 0; f < 800; f++) {
    const fams = R() < 0.6, min = !fams && R() < 0.6 ? ri(2, 10) * 1000 : 0, low = R() < 0.5 ? 0.002 : null, basis = R() < 0.5 ? "start" : "end", whole = R() < 0.3, d365 = R() < 0.3, t = [{ upTo: 1e6, rate: 0.0125 }, { upTo: 3e6, rate: 0.009 }, { upTo: Infinity, rate: 0.006 }];
    const yr = (V) => (whole ? V * t.find((x) => V <= x.upTo).rate : t.reduce((s, x, i) => s + Math.max(0, Math.min(V, x.upTo) - (i ? t[i - 1].upTo : 0)) * x.rate, 0)), flows = [], acc = Array.from({ length: ri(4, 10) }, (_, i) => {
      const a = { id: "K-" + (100 + i), v: ri(5e4, 2e6), h: fams && R() < 0.6 ? "H" + ri(1, 3) : "", x: R() < 0.25 ? ri(1e3, 2e4) : 0, r: R() < 0.2 ? ri(40, 120) / 1e4 : R() < 0.05 ? 0 : null, o: R() < 0.2 ? ri(1, 40) : null, c: R() < 0.2 ? ri(50, 90) : null, fl: [] }; a.cash = low != null && R() < 0.3 ? ri(1e3, 2e4) : 0;
      if (R() < 0.35) for (let k = ri(1, 2); k--;) { const d = ri((a.o ?? 0) + 1, (a.c ?? 91) - 1), m = ri(-300, 300) * 100; if (m) { a.fl.push([d, m]); flows.push([a.id, iso(d), m].join(",")); } } return a; });
    const open1 = (y, q) => !(y.o > q) && !(y.c != null && y.c < q), fam = (a) => acc.filter((z) => (a.h ? z.h === a.h : z === a)), due = (a) => {
      const b = a.v - a.x, on = (y, q) => Math.max(0, y.fl.reduce((s, [d, m]) => s + (basis === "start" ? (q > d ? m : 0) : q <= d ? -m : 0), y.v - y.x)); let sum = 0, days = 0;      // each day at the rate for the family's balance that day
      for (let q = a.o ?? 0; q <= (a.c ?? 91); q++) { days++; const tot = fam(a).filter((y) => basis === "start" ? open1(y, a.o ?? 0) : open1(y, q)).reduce((s, y) => s + on(y, q), 0), r = a.r ?? (tot ? yr(tot) / tot : 0); sum += on(a, q) * ((b - a.cash) * r + a.cash * (a.r === 0 ? 0 : low || 0)) / b; }
      const per = (x) => (d365 ? x / 365 : x / 92 / 4); return Math.max(0, per(sum), a.r === 0 || !per(sum) ? 0 : per(days) * min); };
    const r = F.check({ ...base, days: d365 ? "365" : "period", basis, schedule: { method: whole ? "whole" : "tiered", tiers: t }, minimum: min, lowRate: low, carry: false, billing: "Account,Value,Fee\n" + acc.map((a) => [a.id, a.v, due(a).toFixed(2)].join(",")).join("\n"), terms: "Account,Household,Agreed rate,Excluded,Cash,Opened,Closed\n" + acc.map((a) => [a.id, a.h, a.r == null ? "" : (a.r * 100).toFixed(4) + "%", a.x || "", a.cash || "", a.o != null ? iso(a.o) : "", a.c != null ? iso(a.c) : ""].join(",")).join("\n"), flows: flows.length ? "Account,Date,Amount\n" + flows.join("\n") : null });
    assert.equal(r.bad.length + r.loose.length, 0, JSON.stringify(r.bad.slice(0, 1).map((x) => [x.id, x.charged, x.expected, x.cause]))); for (const x of r.rows) { n++; const a = acc.find((z) => z.id === x.id); if (a.fl.length) moved++; if (a.o != null || a.c != null) partial++; assert.ok(Math.abs(x.expected - due(a)) < 0.011, `${x.id} ${x.expected} ${due(a)}`); }
  } assert.ok(n > 4000 && moved > 1000 && partial > 1000); assert.ok(readFileSync(new URL("../fee-billing.html", import.meta.url), "utf8").includes("on every account of 800 made-up firms"));
});

test("a second round of ordinary exports that once went wrong", () => {
  const two = [{ name: "Equity", ...S }, { name: "Bonds", method: "tiered", tiers: [{ upTo: Infinity, rate: 0.004 }] }], A = [["A", 5e5, 1250]];
  assert.equal(go(A, "Account,Annual Fee\nA,0.75%").bad[0].cause, "standard"); let r = go([...A, ["B", 5e5, 1250]], "Account,Fee schedule\nA,Equity\nB,", { schedules: two, schedule: null }); assert.match(F.why(r.loose[0]), /don\u2019t say which schedule/); assert.equal(go([...A, ["B", 5e5, 1250]], "Account,Fee schedule\nA,Standard\nB,").loose.length, 0);
  assert.deepEqual(go([...A, ["B", 5e5, 1250], ["C", 5e5, 1250]], "Account,Excluded\nA,AAPL\nB,MSFT\nC,0").loose.map((x) => [x.id, /couldn\u2019t read \u201c(AAPL|MSFT)\u201d under Excluded/.test(x.issue)]), [["A", true], ["B", true]]);      // these used to be charged in full with a note at the bottom assert.ok(F.check({ ...base, billing: "Account,Value,Fee,Discount %\nA,500000,1250,10%" }).notes.some((x) => /don\u2019t apply/.test(x)));
  const fl = (f, fee, x) => go([["A", 1e6, fee]], null, { flows: f, ...x }); assert.equal(fl("Account,Date,Type,Amount\nA,2026-08-15,Withdrawal,200000", 2500 + 200000 * 0.01 / 4 * 46 / 92).bad.length, 0); near(fl("Account,Date,Deposits,Withdrawals\nA,2026-08-15,0,200000", 1).rows[0].expected, 2700);      // the $200,000 was above the first $1 million, so it pays 0.80%
  assert.ok(fl("Account,Date,Amount\nA,soon,5\nA,2026-08-15,1\nZ,2026-08-15,9000", 2500).notes.filter((x) => /couldn\u2019t read 1 row|aren\u2019t in the billing file: Z/.test(x)).length === 2);
  r = go([["A", 1e6, 1250]], "Account,Opened\nA,2026-08-16", { flows: "Account,Date,Amount\nA,2026-08-16,1000000" }); assert.equal(r.bad.length, 0); near(r.rows[0].expected, 1250);                                              // the deposit that opens an account is not a deposit to adjust for
  r = go([["A", 1e6, 2500], ["B", 1e6, 2250]], "Account,Household,Opened\nA,H,2020-01-01\nB,H,early May"); assert.deepEqual([r.bad[0].id, Math.round(r.bad[0].diff), r.loose[0].id], ["A", 250, "B"]); r = go([["A", 1e6, 2500], ["B", "", 2250], ["C", 5e5, 1250]], "Account,Household\nA,H\nB,H\nC,J"); assert.match(r.loose.map(F.why).join(), /Its family includes B/) ;
  assert.equal(go([["A", 1e5, 1250]], null, { minimum: 5000, billing: "Account,Value,Fee,Custodian value\nA,100000,1250,90000" }).bad.length, 0); near(F.check({ ...base, billing: "Account,Value,Fee,Custodian value\nA,5000000,9500,4000000" }).over, 1500);
  const val = (h, x) => F.billing(h + "\nA,1,2,3", null, x).map.value; assert.equal(val("Account,Total Household Value,Fee,Account Value"), 3); assert.equal(val("Account,Ending Value,Fee,Beginning Value", "start"), 3); assert.equal(val("Account,Ending Value,Fee,Average Value", "average"), 3); assert.equal(val("Account,Beginning Value,Fee,Ending Value"), 3);
  r = go([["T", 1e6, 3375], ["I", 5e5, 0], ["S", 5e5, 1125]], "Account,Household\nT,H\nI,H\nS,H"); assert.equal(r.bad.length, 0);                                                                                                       // two accounts pay for three
  assert.equal(F.check({ ...base, billing: "Account,Sleeve,Value,Fee\nA,Stocks,250000,625\nA,Bonds,250000,625" }).bad.length, 0); assert.equal(go([["A", 5e5, 1500], ["A", 5e5, -1500], ["A", 48e4, 1200]], null).bad.length, 0); assert.equal(go([["A", 5e5, -625], ["B", 5e5, 1250]], "Account,Closed\nA,2026-05-15\nB,").bad.length, 0);
  assert.equal(F.check({ ...base, billing: "Account,Invoice No,Value,Fee charged\nA,12345,500000,1250" }).bad.length, 0); assert.match(F.why(go([...A, ["B", 5e5, 1250]], "Account,Closed\nA,July 15\nB,").loose[0]), /July 15/); assert.equal(F.check({ ...base, billing: "Account,Value,Fee,Relationship\nA,1000000,2500,Primary\nB,1000000,2500,Primary\nC,1000000,2500,Spouse" }).bad.length, 0); assert.equal(go([["Total Wellness LLC", 5e5, 1250]], null).rows.length, 1);
  const old = F.readSnapshot(F.reportHtml(go([...A, ["B", 5e5, 1250]], "Account,Agreed rate,Opened\nA,0.8%,early May\nB,1%,2020-01-01"), { firm: "X", prepared: "p", full: true, files: [] })); assert.ok(/early May/.test(old.terms));
});

const PLANTS = ["twice", "missed", "closed", "refund", "prorate", "excluded", "house", "standard", "stale", "rate"], FIRMS = 200;
test("measured: every planted mistake is found and named, with no false alarms (200 made-up firms)", () => {
  let seed = 3; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296, d = (n) => new Date(Date.UTC(2026, 6, 1) + n * 864e5).toISOString().slice(0, 10), cents = (x) => Math.round(x * 100) / 100;
  let planted = 0, found = 0, named = 0, alarms = 0, clean = 0;
  for (let f = 0; f < FIRMS; f++) {
    const r1 = 0.009 + 0.004 * rnd(), sch = { method: rnd() < 0.7 ? "tiered" : "whole", tiers: [{ upTo: 1e6, rate: r1 }, { upTo: 2.5e6, rate: r1 - 0.002 }, { upTo: Infinity, rate: r1 - 0.004 }] };
    const rate = (V) => { const t = sch.tiers; return sch.method === "whole" ? V * t.find((x) => V <= x.upTo).rate : Math.min(V, 1e6) * t[0].rate + Math.max(0, Math.min(V, 2.5e6) - 1e6) * t[1].rate + Math.max(0, V - 2.5e6) * t[2].rate; };
    const acc = Array.from({ length: 50 }, (_, i) => ({ id: "K" + i, v: cents(3e5 + 9e5 * rnd()), h: i < 20 ? "H" + (i >> 1) : "", r: i >= 20 && i < 26 ? r1 - 0.0031 : null, x: i === 26 || i === 27 ? 150000 : 0, o: i === 28 || i === 29 ? 20 + Math.floor(rnd() * 50) : null, c: i === 30 || i === 31 ? 10 + Math.floor(rnd() * 60) : i === 32 ? -10 : null })), tot = {}; for (const a of acc) tot[a.h || a.id] = (tot[a.h || a.id] || 0) + a.v - a.x;
    const fee = (a, o = {}) => { const b = a.v - (o.excluded ? 0 : a.x), H = o.house ? b : tot[a.h || a.id] + (o.excluded ? a.x : 0), y = a.r != null && !o.standard ? b * a.r : rate(H) * b / H, s = a.o != null && !o.prorate ? a.o : 0, e = a.c != null && !o.refund && !o.closed ? a.c : 91; return e < s ? 0 : y / 4 * (e - s + 1) / 92; };
    const at = { twice: 40, missed: 41, closed: 32, refund: 30, prorate: 28, excluded: 26, house: 2 * Math.floor(rnd() * 10), standard: 20, stale: 43, rate: 44 }, use = f % 4 === 3 ? [] : PLANTS.filter(() => rnd() < 0.5), truth = {};
    // a family mistake only exists when adding the accounts together changes the fee by more than the $1 the check ignores
    const rows = acc.map((a, i) => { const k = use.find((p) => at[p] === i); let v = cents(fee(a)), cust = a.v; if (k) { v = k === "twice" ? 2 * v : k === "missed" ? 0 : k === "rate" ? cents(v * (0.6 + 0.25 * rnd())) : k === "stale" ? v : cents(fee(a, { [k]: 1 })); if (k === "stale") cust = cents(a.v * 0.9); if (k === "stale" || Math.abs(v - fee(a)) > 1) truth[a.id] = k; } const row = [a.id, a.v, v, cust].join(","); return k === "twice" ? [a.id, a.v, v / 2, cust].join(",") + "\n" + [a.id, a.v, v / 2, cust].join(",") : row; });
    const terms = "Account,Household,Agreed rate,Excluded,Opened,Closed\n" + acc.map((a) => [a.id, a.h, a.r == null ? "" : (a.r * 100).toFixed(6) + "%", a.x || "", a.o == null ? "" : d(a.o), a.c == null ? "" : d(a.c)].join(",")).join("\n");
    const r = F.check({ ...base, schedule: sch, billing: "Account,Value,Fee,Custodian value\n" + rows.join("\n"), terms }), got = Object.fromEntries(r.bad.map((x) => [x.id, x.cause]));
    for (const [id, k] of Object.entries(truth)) { planted++; if (got[id]) found++; if (got[id] === k) named++; else console.log(f, id, k, got[id]); } alarms += Object.keys(got).filter((id) => !truth[id]).length + r.loose.length; clean += 50 - Object.keys(truth).length;
  }
  console.log(`planted ${planted}, found ${found}, named ${named}, false alarms ${alarms} of ${clean}`); assert.equal(found, planted); assert.equal(named, planted); assert.equal(alarms, 0);
  const page = readFileSync(new URL("../fee-check.html", import.meta.url), "utf8"); assert.ok(page.includes(`In our own test on ${FIRMS} made-up firms, it found all ${planted.toLocaleString("en-US")} planted mistakes`), `the page must quote ${planted}`);
});

test("the example, the record and the page", () => {
  for (const d of ["2026-12-25", "2027-01-05", "2027-04-02", "2028-03-01"]) { const r = F.check(F.sample(d)); assert.deepEqual([...new Set(r.bad.concat(r.loose).map((x) => x.cause))].sort(), ["closed", "excluded", "house", "missed", "prorate", "rate", "refund", "stale", "standard", "twice", "unbilled"], d); assert.equal(r.bad.length + r.loose.length, 12); }
  const s = F.sample("2026-12-25"), r = F.check(s), m = { firm: "<b>x</b></script>", prepared: "2026-12-25", full: true, sample: true, files: [{ role: "Billing", name: "a<b", sha256: "1".repeat(64) }] }, h = F.reportHtml(r, m);
  assert.ok(!h.includes("<b>x</b>") && h.includes("a&lt;b") && !/NaN|undefined|Infinity/.test(h)); for (const w of ["C-1001", "C-1060", "Action taken", "Before you refund or bill anyone", "not a substitute for the advice of an attorney", "overfitguard.com/fee-check"]) assert.ok(h.includes(w), w);
  const old = F.readSnapshot(h); assert.equal(old.settings.schedules[0].tiers[2].upTo, Infinity); const fixed = F.check({ ...s, billing: s.billing.replace(/C-1049[^\n]*\n(?=C-1049)/, "") }); assert.match(F.reportHtml(fixed, { ...m, previous: old }), /No longer flagged:<\/b> Charged twice/);
  stops(() => F.readSnapshot("<p>"), /not a fee check record/); stops(() => T.readSnapshot(h), /not a track record file/);
  const csv = F.csv(r).trim().split("\n"); assert.equal(csv.length, 62); const evil = F.csv(F.check({ ...base, billing: "Account,Value,Fee\n=cmd(),500000,1250" })); assert.ok(evil.includes("'=cmd()"));
  const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8"), p = read("web/fee-check.html"), v = JSON.parse(read("vercel.json"));
  assert.ok(v.rewrites.some((x) => x.source === "/fee-check" && x.destination === "/web/fee-check.html") && read("web/sitemap.xml").includes("/fee-check<") && read("web/sitemap.html").includes('href="/fee-check"')); assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon/.test(p + read("web/feecheck.js")));
  for (const w of ["Nothing is uploaded", "not a substitute for the advice of an attorney"]) assert.ok(p.includes(w)); assert.match(read("web/terms.html"), /does not decide what anyone owes/);
});

// A reader with a calculator must get our totals from our own lines.
test("every total in the record is the sum of its printed lines", () => {
  const money = (t) => Math.round(+t.replace(/[$,]/g, "") * 100), cells = (h, title) => { const t = h.split("<h3>" + title + "</h3>")[1].split("</table>")[0]; return [...t.matchAll(/<tr>(.*?)<\/tr>/g)].slice(1).map((m) => [...m[1].matchAll(/<t[dh][^>]*>(.*?)<\/t[dh]>/g)].map((c) => c[1])); };
  for (const [day, extra] of [["2026-12-25", {}], ["2027-02-01", { days: "365" }], ["2027-07-15", { tolerance: 25 }], ["2028-03-01", { households: false }]]) {
    const s = { ...F.sample(day), ...extra }, r = F.check(s), h = F.reportHtml(r, { firm: "X", prepared: day, full: true, files: [] });
    const all = cells(h, "Every account"), sum = (j) => all.reduce((n, c) => n + money(c[j]), 0); assert.equal(all.length, r.rows.length);
    assert.equal(sum(3), Math.round(r.expected * 100)); assert.equal(sum(4), Math.round(r.billed * 100)); assert.ok(h.includes(F.usd(r.billed)) && h.includes(F.usd(r.expected)));
    const look = r.bad.concat(r.loose), over = look.reduce((n, x) => n + Math.max(0, Math.round((x.diff || 0) * 100)), 0), under = look.reduce((n, x) => n + Math.max(0, Math.round((x.diff != null ? -x.diff : x.est || 0) * 100)), 0);
    assert.equal(over, Math.round(r.over * 100)); assert.equal(under, Math.round(r.under * 100)); assert.equal(r.causes.reduce((n, c) => n + Math.round(c.over * 100), 0), over);
    r.rows.forEach((x) => assert.equal(Math.round(x.diff * 100), Math.round(x.charged * 100) - Math.round(x.expected * 100)));
    // the sentence that ties the two totals together
    const t = /The two totals differ by (-?\$[\d,.]+): (.*?)\.<\/p>/.exec(h), n = [...t[2].matchAll(/(less )?(-?\$[\d,]+\.\d\d)/g)].reduce((v, m) => v + (m[1] ? -1 : 1) * money(m[2]), 0); assert.equal(n, money(t[1])); assert.equal(money(t[1]), sum(4) - sum(3));
  }
});

test("the headline counts accounts, never more than there are", () => {
  const head = (r) => /(\d+) accounts? to look at, out of (\d+)/.exec(F.body(r, { prepared: "x" })).slice(1).map(Number);
  // three billed accounts of which two can't be checked, and two more on the agreements list only
  const r = go([["1001", 1250000, 3000], ["1002", 480000, 1200], ["1003", 900000, 1687.5]], "Account,Agreed rate,Flat yearly fee\n1001,,\n1002,,\n1003,0.75%,\n1004,,6000\n1005,1%,\n"), [n, all] = head(r); assert.equal(all, 5); assert.ok(n <= all);
  for (const d of ["2026-12-26", "2027-05-01"]) { const s = F.check(F.sample(d)), [a, b] = head(s); assert.ok(a <= b); assert.equal(b, new Set(s.rows.concat(s.loose).map((x) => x.id)).size); }
});
