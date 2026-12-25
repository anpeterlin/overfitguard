// Fee billing: the amounts, last period's corrections, who pays, the bills (formula, assets, period) and the custodian's list.
// Run: node --test web/_parity/check_feebill.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url), B = require("../feebill.js"), F = require("../feecheck.js"), D = require("../sheetdraw.js"), P = require("../proof.js");
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 0.0051, `${m || ""} ${a} vs ${b}`), S = { method: "tiered", tiers: [{ upTo: 1e6, rate: 0.01 }, { upTo: 3e6, rate: 0.008 }, { upTo: Infinity, rate: 0.006 }] };
const base = { ppy: 4, days: "period", from: "2026-07-01", to: "2026-09-30", households: true, schedules: [S], minimum: 0, tolerance: 1, basis: "end" }, M = { firm: "Firm A", prepared: "2026-10-01", files: [], contact: "Firm A, 1 Road", custodian: "Custodian" };
const go = (rows, terms, x = {}) => B.run({ ...base, billing: "Account,Value\n" + rows.map((r) => r.join(",")).join("\n"), terms, ...x }), amt = (b) => Object.fromEntries(b.lines.map((l) => [l.id, l.amount])), said = (pages) => pages.flat().filter((m) => m.t === "t").map((m) => m.s).join(" ");

test("fees, families and part periods, by hand, to the cent", () => {
  const b = go([["A", 1e6], ["B", 1e6], ["C", 333333.33], ["D", 4e5]], "Account,Household,Agreed rate,Closed\nA,Smith,,\nB,Smith,,\nC,,0.75%,\nD,,,2026-07-31\n"); assert.deepEqual(amt(b), { A: 2250, B: 2250, C: 625, D: 336.96 }); assert.equal(b.take, 5461.96); assert.deepEqual(b.bills.map((q) => [q.title, q.total]), [["Smith", 4500], ["Account C", 625], ["Account D", 336.96]]);
});

test("bills that were just made pass the fee check, on 200 random firms", () => {
  let seed = 5; const R = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
  for (let f = 0; f < 200; f++) {
    const n = 3 + Math.floor(R() * 10), v = Array.from({ length: n }, () => +(5e4 + R() * 2e6).toFixed(2)), terms = "Account,Household,Agreed rate,Excluded,Opened,Closed\n" + v.map((_, i) => ["K" + i, R() < 0.5 ? "H" + Math.floor(R() * 3) : "", R() < 0.2 ? (0.4 + R()).toFixed(2) + "%" : "", R() < 0.2 ? 10000 : "", R() < 0.1 ? "2026-08-10" : "", R() < 0.1 ? "2026-09-10" : ""].join(",")).join("\n"), x = { minimum: R() < 0.3 ? 4000 : 0, days: R() < 0.5 ? "period" : "365", carry: false };
    const b = go(v.map((q, i) => ["K" + i, q]), terms, x), charged = Object.fromEntries(b.r.rows.map((r) => [r.id, r.charged])), c = F.check({ ...base, ...x, terms, tolerance: 0.011, billing: "Account,Value,Fee\n" + v.map((q, i) => ["K" + i, q, charged["K" + i].toFixed(2)].join(",")).join("\n") });
    assert.equal(c.bad.length + c.loose.length, 0); near(b.take, Object.values(charged).reduce((s, q) => s + q, 0)); near(b.bills.reduce((s, q) => s + q.total, 0), b.take);
  }
});

test("one account can pay for others, and a payer that isn't there is reported, not dropped", () => {
  const t = "Account,Household,Account that pays\nA,H,\nIRA,H,A\nZ,,Nobody\n", b = go([["A", 5e5], ["IRA", 5e5], ["Z", 1e5]], t); assert.deepEqual(amt(b), { A: 2500, Z: 250 }); assert.match(b.problems.map((p) => p.id + p.text).join(), /ZIt should be paid by account Nobody/); assert.match(said(B.layout(b, M)), /taken from account A/);
  assert.match(go([["A", 500], ["B", 1e6]], "Account,Account that pays\nB,A\nA,").problems.map((p) => p.text).join(), /more than the account holds/);
});

test("clients who pay the bill themselves, flat fees and one-off charges", () => {
  const t = "Account,Household,How the client pays,Flat yearly fee,Name for the bill\nA,,Invoice,,Pat Lee\nB,,Deduct,,\nC,Ng,,6000,\nD,Ng,Check,,\n", x = { extras: "Client,Description,Amount,Hours,Hourly rate\nA,Financial plan,1500,,\nNg,Tax planning,,2.5,200\nZ,Lost,9,,\nB,Broken,abc,,\n" }, b = go([["A", 1e6], ["B", 1e6], ["C", 2e5], ["D", 2e5]], t, x);
  assert.deepEqual(b.bills.map((q) => [q.title, q.total, q.owe]), [["Pat Lee", 4000, 4000], ["Account B", 2500, 0], ["Ng", 2500, 500]]); assert.equal(b.take, 4500); assert.equal(b.sent, 4500); assert.equal(B.custodianCsv(b), "account,amount\nB,2500.00\nC,2000.00\n"); assert.equal(B.owedCsv(b, { ...M, payDays: 15 }), "bill,amount,due,accounts\nPat Lee,4000.00,2026-10-16,A\nNg,500.00,2026-10-16,C D\n");
  const said1 = said(B.layout(b, { ...M, payTo: "Mail a check to Firm A.", payDays: 15 }, [b.bills[0]])), ng = said(B.layout(b, M, [b.bills[2]])); assert.match(said1, /Please pay \$4,000\.00 by October 16, 2026 Mail a check to Firm A\./); assert.ok(!/taken from/.test(said1)); assert.match(ng, /Please pay \$500\.00/); assert.match(ng, /\$2,000\.00 will be taken from account C/); assert.match(ng, /Tax planning, 2\.5 hours at \$200\.00/); assert.match(ng, /Flat fee: \$6,000\.00 a year \$1,500\.00 .*A flat fee is a yearly amount, charged in 4 equal parts/);
  const p = b.problems.map((q) => q.id + ": " + q.text).join("|"); assert.match(p, /Z: It has another charge of \$9\.00/); assert.match(p, /B: We couldn\u2019t read its other charge on line 5/); assert.match(go([["A", 1e6]], "Account,How the client pays\nA,Carrier pigeon").problems.map((q) => q.text).join(), /can\u2019t tell what \u201cCarrier pigeon/);
});

test("clients on different billing cycles are done one group at a time, and still count toward the family's rate", () => {
  const t = "Account,Household,Billing group\nA,H,Monthly\nB,H,Quarterly\nC,,Quarterly\n", rows = [["A", 1e6], ["B", 1e6], ["C", 5e5]], q = go(rows, t, { group: "quarterly" }); assert.deepEqual(amt(q), { B: 2250, C: 1250 }); assert.ok(q.r.notes.some((x) => /1 account in other groups was left out/.test(x)));
  assert.deepEqual(amt(go(rows, t, { group: "Monthly", ppy: 12, from: "2026-09-01", to: "2026-09-30" })), { A: 750 }); assert.ok(go(rows, t).r.notes.some((x) => /different billing groups \(Monthly, Quarterly\)/.test(x))); assert.throws(() => go(rows, t, { group: "Yearly" }), (e) => /No account is in the billing group/.test(e.message));
  const old = F.readSnapshot(B.reportHtml(q, { ...M, full: true })); assert.equal(old.settings.group, "quarterly"); assert.equal(go(rows, t, { group: "Monthly", ppy: 12, from: "2026-09-01", to: "2026-09-30", previous: old }).r.moves.filter((m) => /not this time/.test(m.text)).length, 0);
});

test("billing in advance: money that moved last period is put right on this bill", () => {
  const f = { basis: "start", from: "2026-10-01", to: "2026-12-31", flowOver: 10000, flows: "Account,Date,Amount\nA,2026-08-01,500000\nA,2026-08-05,900\nB,2026-09-15,-100000\nA,2026-05-01,700000\n" }, b = go([["A", 1e6], ["B", 1e6]], null, f), q = Object.fromEntries(b.bills.flatMap((x) => x.adj.map((d) => [d.id, [d.amount, d.why]])));
  near(q.A[0], 500000 * 0.01 / 4 * 60 / 92); near(q.B[0], -100000 * (10800 / 1.1e6) / 4 * 15 / 92, "at the rate for the balance it had, $1.1 million"); assert.equal(q.A[1], "Last period: $500,000.00 added on 2026-08-01, 60 days at 1.00% a year"); assert.match(q.B[1], /\$100,000\.00 withdrawn on 2026-09-15, 15 days/); assert.match(b.problems.map((x) => x.text).join(), /without last period\u2019s record/); assert.equal(go([["A", 1e6], ["B", 1e6]], null, { ...f, flowKind: "in" }).bills.flatMap((x) => x.adj).length, 1); assert.equal(go([["A", 1e6]], null, { ...f, basis: "end" }).bills[0].adj.length, 0);
});

test("billing at the start: the next bill refunds accounts that closed and charges those that opened", () => {
  const adv = { basis: "start" }, one = go([["A", 1e6], ["B", 5e5]], "Account,Opened,Closed\nA,,\nB,,\n", adv), old = F.readSnapshot(B.reportHtml(one, { ...M, full: true })), next = { ...adv, from: "2026-10-01", to: "2026-12-31", previous: old };
  const b = go([["A", 1e6], ["C", 4e5]], "Account,Opened,Closed\nA,,\nB,,2026-08-15\nC,2026-09-01,\n", next), q = Object.fromEntries(b.bills.flatMap((x) => x.adj.map((d) => [d.id, d.amount])));
  near(q.B, -(1250 * 46 / 92)); near(q.C, 1000 * 30 / 92); assert.equal(b.r.adjusted, 2); assert.deepEqual(amt(b), { A: 2500, C: 1326.09, B: -625 }); near(b.take, 3826.09); near(b.owed, 625); assert.ok(!/B/.test(B.custodianCsv(b).replace("account", ""))); assert.match(b.problems.map((p) => p.text).join(), /owed \$625\.00/); assert.match(said(B.layout(b, M)), /Total owed to you/);
  assert.equal(go([["A", 1e6]], "Account,Closed\nA,\nB,2026-08-15\n", { ...next, basis: "end" }).r.adjusted, 0); assert.equal(go([["A", 1e6]], "Account,Closed\nA,\nB,2026-08-15\n", { ...next, from: "2027-01-01", to: "2027-03-31" }).r.adjusted, 0);                    // only for the period straight after
});

const Q3 = { basis: "start", from: "2026-07-01", to: "2026-09-30" }, Q4 = { basis: "start", from: "2026-10-01", to: "2026-12-31" }, kept = (b) => F.readSnapshot(B.reportHtml(b, { ...M, full: true })), fixes = (b) => Object.fromEntries(b.bills.flatMap((q) => q.adj.map((d) => [d.id, d.amount]))), says = (b) => b.problems.map((p) => p.id + ": " + p.text).join("|");

test("last period plus its corrections is what a day-by-day count gives, whatever was known when", () => {
  let seed = 77; const R = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296, ri = (a, b) => a + Math.floor(R() * (b - a + 1)), DAY = 864e5, f0 = Date.parse("2026-07-01"), iso = (n) => (n == null ? "" : new Date(f0 + n * DAY).toISOString().slice(0, 10)); let n = 0, moved = 0;
  for (let f = 0; f < 400; f++) {
    const days = R() < 0.5 ? "period" : "365", acc = Array.from({ length: ri(2, 7) }, (_, i) => { const o = i && R() < 0.3 ? ri(0, 85) : null, c = i && R() < 0.3 ? ri((o ?? -1) + 2, 91) : null; return { id: "K" + i, v: ri(400000, 900000), r: ri(40, 150) / 10000, h: R() < 0.5 ? "H" : "", o, c, ko: R() < 0.3, kc: R() < 0.4, f: Array.from({ length: ri(0, 3) }, () => ({ d: ri(0, 91), v: ri(-120000, 300000), known: R() < 0.4 })) }; });
    const terms = (late) => "Account,Household,Agreed rate,Opened,Closed\n" + acc.filter((a) => late || a.o == null || a.ko).map((a) => [a.id, a.h, (a.r * 100).toFixed(2) + "%", late || a.ko ? iso(a.o) : "", late || a.kc ? iso(a.c) : ""].join(",")).join("\n"), flows = (late) => { const l = acc.flatMap((a) => a.f.filter((m) => late || m.known && (a.o == null || a.ko)).map((m) => [a.id, iso(m.d), m.v].join(","))); return l.length ? "Account,Date,Amount\n" + l.join("\n") : null; };
    const open = (a, m) => (a.o == null || m.d > a.o) && (a.c == null || m.d < a.c), end = (a) => a.v + a.f.filter((m) => a.o == null || m.d > a.o).reduce((s, m) => s + m.v, 0), one = go(acc.filter((a) => a.o == null || a.ko).map((a) => [a.id, a.v]), terms(0), { ...Q3, days, flows: flows(0) }), gone = (a) => a.c != null && a.o == null && R() < 0.5;
    const two = go(acc.filter((a) => !gone(a)).map((a) => [a.id, a.o == null && a.c != null ? 0 : end(a)]), terms(1), { ...Q4, days, flows: flows(1), previous: kept(one) }), q = fixes(two);
    for (const a of acc) { let w = 0; for (let d = a.o ?? 0; d <= Math.min(91, a.c ?? 91); d++) w += (a.v + a.f.filter((m) => open(a, m) && m.d < d).reduce((s, m) => s + m.v, 0)) * a.r / (days === "365" ? 365 : 92 * 4); const was = one.r.rows.find((x) => x.id === a.id), got = (was ? was.charged : 0) + (q[a.id] || 0); assert.ok(Math.abs(got - w) < 0.02, `firm ${f} ${JSON.stringify(a)} got ${got} want ${w}`); n++; if (q[a.id]) moved++; }
    assert.equal(Object.keys(fixes(go(acc.filter((a) => a.o == null || a.ko).map((a) => [a.id, a.v]), terms(1), { ...Q4, days, flows: flows(1), previous: { ...kept(one), to: "2026-08-31" } }))).filter((k) => acc.find((a) => a.id === k && !a.f.length)).length, 0);      // a record that isn't for last period corrects nothing but deposits
  } assert.ok(n > 1500 && moved > 600, n + " " + moved);
});

test("nothing from last period is billed or refunded twice", () => {
  const t = "Account,Closed\nA,\nB,2026-08-15\n", one = go([["A", 1e6], ["B", 1e6]], t, Q3); assert.deepEqual(amt(one), { A: 2500, B: 1250 }); const b = go([["A", 1e6]], t, { ...Q4, previous: kept(one) }); assert.deepEqual(amt(b), { A: 2500 }); assert.ok(!/refund|Billed last time/.test(says(b)));
  const fl = "Account,Date,Amount\nA,2026-07-10,500000\n", o2 = go([["A", 4e5]], null, { ...Q3, flows: fl }); assert.deepEqual(fixes(go([["A", 9e5]], null, { ...Q4, flows: fl, previous: kept(o2) })), {}); near(fixes(go([["A", 9e5]], null, { ...Q4, flows: fl + "A,2026-07-10,500000\n", previous: kept(o2) })).A, 5e5 * 0.01 / 4 * 82 / 92, "a second equal deposit");
  const c = go([["A", 1e6]], "Account,Opened,Closed\nA,,\nB,2026-08-01,2026-08-31", { ...Q4, previous: kept(go([["A", 1e6], ["B", 1e6]], "Account,Opened\nA,\nB,2026-08-01", Q3)) }); near(fixes(c).B, -815.22);
});

test("corrections use the right rate, the smallest fee, flat fees and dates from either file", () => {
  const p = (terms, x, rows = [["A", 1e6]]) => kept(go(rows, terms, { ...Q3, ...x })); assert.deepEqual(fixes(go([["A", 150000]], null, { ...Q4, minimum: 5000, flows: "Account,Date,Amount\nA,2026-07-02,50000" })), {}); const ft = "Account,Flat yearly fee,Agreed rate\nA,12000,0.5%"; near(fixes(go([["A", 1e6]], ft, { ...Q4, minimum: 10000, flows: "Account,Date,Amount\nA,2026-07-02,500000" })).A, 611.41);
  near(fixes(go([["A", 1e6], ["N", 5e5]], "Account,Opened,Flat yearly fee\nA,,\nN,2026-07-11,12000", { ...Q4, previous: p() })).N, 3000 * 82 / 92); near(fixes(go([["A", 1e6], ["N", 5e5]], "Account,Opened\nA,\nN,2026-07-01", { ...Q4, previous: p() })).N, 1250);
  const v = B.run({ ...base, ...Q4, previous: p(null, {}, [["A", 1e6], ["B", 1e6]]), billing: "Account,Value,Opened,Closed\nA,1000000,,\nN,500000,2026-08-01,\nB,0,,2026-08-15" }); near(fixes(v).N, 828.8); near(fixes(v).B, -1250);
  // a family sharing the smallest fee pays it once, however its accounts come and go
  const T = (o) => "Account,Household,Agreed rate,Opened\nA,H,1%,\nN,H,1%," + o, fam = go([["A", 1e5], ["N", 1e5]], T("2026-08-16"), { ...Q4, minimum: 4000, previous: p(T(""), { minimum: 4000 }, [["A", 1e5]]) }), f = fixes(fam); near(f.A, -500); near(f.N, 250);
  const none = go([["A", 1e6]], "Account,Opened,Closed\nA,,\nN,2026-07-11,2026-08-11\nB,,2026-08-15", { ...Q4, previous: p() }); assert.match(says(none), /N: It opened on 2026-07-11 and closed on 2026-08-11\. We have no value/); const no = go([["A", 1e6], ["N", 5e5]], "Account,Opened\nA,\nN,2026-08-01", Q4); assert.deepEqual(fixes(no), {}); assert.match(says(no), /N: It opened on 2026-08-01\. .*add last period\u2019s record/);
});

test("values with dates: the right day is used, and parts of an account on one day are added", () => {
  const v = "Account,Date,Value\nA,2026-03-31,100000\nA,2026-06-30,200000\nA,2026-07-31,300000\nA,2026-08-31,400000\nA,2026-09-30,500000\nA,2026-10-31,900000\n", at = (billing, basis) => B.run({ ...base, basis, billing }).r.rows[0].value; assert.equal(at(v, "start"), 200000); assert.equal(at(v, "end"), 500000); assert.equal(at(v, "average"), 400000);
  const w = "Account,Sleeve,Date,Value\nA,Stocks,2026-07-31,300000\nA,Bonds,2026-07-31,100000\nA,Stocks,2026-09-30,300000\nA,Bonds,2026-09-30,300000\n"; assert.equal(at(w, "end"), 600000); assert.equal(at(w, "average"), 500000);
  assert.match(says(B.run({ ...base, billing: "Account,Date,Value\nA,2026-03-31,5\nB,2026-09-30,5" })), /A: Its value is dated 2026-03-31, outside this period/); assert.match(says(B.run({ ...base, billing: "Account,Date,Value\nA,2026-01-31,5\nA,2026-03-31,6\nB,2026-09-30,5\nC,2026-08-31,5\nC,,7" })), /A: Not billed\. Its values are dated.*C: Not billed\. It has values on several dates/);
});

test("every bill agrees with the custodian's list, the clients who pay and the refunds", () => {
  const t = (m) => `Account,Household,How the client pays,Closed\nA,H,${m},\nB,H,${m},`, x = (m) => go([["A", 1e6]], t(m) + "2026-07-31", { ...Q4, previous: kept(go([["A", 1e6], ["B", 5e5]], t(m), Q3)) }), c = x(""), i = x("Invoice"); assert.deepEqual([c.take, c.owed, c.total], [2500, 773.55, 1726.45]); assert.match(said(B.layout(c, M)), /\$2,500\.00 will be taken from account A.*We owe you \$773\.55 for account B\. We will pay it separately/); assert.equal(B.backCsv(c), "account,amount,bill\nB,773.55,H\n");
  assert.deepEqual([i.sent, i.owed, i.total], [1726.45, 0, 1726.45]); assert.match(said(B.layout(i, M)), /Please pay \$1,726\.45/); assert.match(B.owedCsv(i, M), /H,1726\.45/);
  let seed = 3; const R = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296, dollars = (s) => +s.replace(/[$,]/g, "");
  for (let f = 0; f < 300; f++) { const n = 2 + Math.floor(R() * 6), id = Array.from({ length: n }, (_, k) => "K" + k), b = go(id.map((k) => [k, Math.round(R() * 1e6)]), "Account,Household,How the client pays,Account that pays\n" + id.map((k) => [k, R() < 0.6 ? "F" + Math.floor(R() * 2) : "", R() < 0.5 ? "Invoice" : "", R() < 0.3 ? id[Math.floor(R() * n)] : ""].join(",")).join("\n"), { carry: false, extras: "Account,Description,Amount\n" + id.map((k) => k + ",Thing," + (R() * 4000 - 2500).toFixed(2)).join("\n") }); let take = 0, ask = 0, back = 0;
    for (const q of b.bills) { const s = said(B.layout(b, M, [q])), tot = /Total (fee|owed to you) (\$[\d,.]+\d)/.exec(s), a = /(This fee|\$[\d,.]+) will be taken from account/.exec(s), l = /These amounts will be taken: (.*?), as you/.exec(s), w = /We owe you (.*?)\. We will/.exec(s), p = /Please pay (\$[\d,.]+\d)/.exec(s), all = (z) => z.match(/\$[\d,]+\.\d\d/g).reduce((u, y) => u + dollars(y), 0), was = take + ask - back; if (a) take += dollars(a[1] === "This fee" ? tot[2] : a[1]); if (l) take += all(l[1]); if (w) back += all(w[1]); if (p) ask += dollars(p[1]); near(take + ask - back - was, (tot[1] === "fee" ? 1 : -1) * dollars(tot[2]), s); }
    const csv = (s) => s.trim().split("\n").slice(1).reduce((u, y) => u + +y.split(",")[1], 0); near(take, b.take); near(ask, b.sent); near(back, b.owed); near(csv(B.custodianCsv(b)), b.take); near(csv(B.owedCsv(b, M)), b.sent); near(csv(B.backCsv(b)), b.owed); near(b.take + b.sent - b.owed, b.total); }
});

test("a client can work out every line on the bill", () => {
  let seed = 9; const R = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296, ri = (a, b) => a + Math.floor(R() * (b - a + 1)), $ = (s) => +s.replace(/[$,]/g, ""); let n = 0;
  for (let f = 0; f < 400; f++) {
    const days = R() < 0.4 ? "365" : "period", basis = R() < 0.5 ? "end" : "start", t = [["Z", (ri(40, 140) / 100 + 0.0025 * ri(0, 3)).toFixed(4) + "%", R() < 0.5 ? ri(1, 90) * 100 : "", R() < 0.4 ? 50 : "", R() < 0.4 ? ri(5, 30) + "%" : "", R() < 0.4 ? ri(1000, 40000) : "", R() < 0.3 ? "2026-08-0" + ri(1, 9) : ""]], b = go([["Z", ri(50000, 900000)]], "Account,Agreed rate,Flat yearly fee,Extra charge,Discount,Cash,Opened\n" + t[0].join(","), { days, basis, lowRate: 0.002, minimum: R() < 0.4 ? 6000 : 0, flows: "Account,Date,Amount\nZ,2026-08-2" + ri(0, 9) + "," + ri(-300, 900) * 100 }), x = b.r.rows[0], s = said(B.layout(b, M)), time = days === "365" ? x.days / 365 : x.days / 92 / 4; let sum = 0;
    if (x.bits.length < 2) continue; const body = s.slice(s.indexOf(" Fee Account ") + 13, s.indexOf(" Total "));
    for (const m of body.matchAll(/(Cash or bonds: )?(\$[\d,.]+) at ([\d.]+)%(?: \u00d7 \d+ \u00f7 \d+ days)? (-?\$[\d,.]+)/g)) { sum += $(m[4]); assert.ok(Math.abs($(m[2]) * m[3] / 100 * time - $(m[4])) < 0.03, body); n++; } for (const m of body.matchAll(/Flat fee: (\$[\d,.]+) a year(?: less (\d+)%)?(?: \u00d7 \d+ \u00f7 \d+ days)? (\$[\d,.]+)/g)) { sum += $(m[3]); assert.ok(Math.abs($(m[1]) * (1 - (m[2] || 0) / 100) * time - $(m[3])) < 0.02, body); n++; }
    for (const m of body.matchAll(/(\$[\d,.]+) (added|withdrawn) on [\d-]+: (\d+) days? (with|without) it, at ([\d.]+)% (-?\$[\d,.]+)/g)) { sum += $(m[6]); const v = $(m[1]) * m[5] / 100 * (days === "365" ? m[3] / 365 : m[3] / 92 / 4) * (m[4] === "with" ? 1 : -1); assert.ok(Math.abs(v - $(m[6])) < 0.05, body + v); n++; }
    for (const m of body.matchAll(/(?:smallest fee(?: for \d+ days?)?|each quarter|less than zero) (\$[\d,.]+)/g)) sum += $(m[1]); near(sum, x.charged, body);
  } assert.ok(n > 900, n);
  assert.match(said(B.layout(go([["Z", 1e5]], "Account,Agreed rate\nZ,1%", { minimum: 5000 }), M)), /1\.00% 92 \$1,250\.00 \$100,000\.00 at 1\.00% \$250\.00 Added to reach the smallest fee \$1,000\.00/); assert.match(said(B.layout(go([["Z", 5e6]], "Account,Agreed rate\nZ,0.8125%"), M)), /0\.8125%/);
});

test("headings, discounts and how clients pay are read for what they say", () => {
  const fee = (h, v, x) => { const b = go([["Z", 1e5]], `Account,${h}\nZ,${v}`, x); return b.r.rows[0].charged; }; for (const [h, v, w] of [["Flat quarterly fee", 1500, 1500], ["Quarterly retainer", 1500, 1500], ["Flat monthly fee", 1500, 4500], ["Flat yearly fee", 6000, 1500], ["Flat fee", 6000, 1500], ["Annual service fee", 200, 300], ["Extra charge", 200, 450], ["Monthly service fee", 10, 280]]) near(fee(h, v), w, h);
  const disc = (l, h = "Discount") => { const b = go([["Z", 1e5]].concat(l.map((_, i) => ["K" + i, 1e6])), `Account,${h}\nZ,\n` + l.map((d, i) => "K" + i + "," + d).join("\n")); return l.map((_, i) => { const x = b.r.rows.find((q) => q.id === "K" + i); return x ? +(x.discount * 100).toFixed(4) : null; }); }; assert.deepEqual([["10"], ["10%"], ["0.10"], ["1"], ["0.5"], ["0.9"], ["0.5%"], ["10", "5", "0.5"], ["$50"], ["-10"]].map((l) => disc(l)), [[10], [10], [10], [1], [null], [null], [0.5], [10, 5, 0.5], [null], [null]]); assert.deepEqual(disc(["50"], "Discount ($)"), [null]);
  for (const [m, w] of Object.entries({ "": "take", Deduct: "take", "Direct debit": "take", "Direct from custodian": "take", "From account": "take", "Billed to account": "take", Invoice: "bill", "Pays by check from bank account": "bill", "Do not deduct - send invoice": "bill", "Don\u2019t debit": "bill", "Invoice (no custodian)": "bill", "Invoice to email on account": "bill", "Bill client directly": "bill", ACH: "bill", "Self-pay": "bill", "Credit card on account": "bill", Quarterly: "", "Deduct, or invoice": "" })) assert.equal(B.howPaid(m), w, m);
  const x = (extras, terms = null) => go([["A", 1e6], ["B", 5e5]], terms, { extras }); const two = x("Client,Description,Amount\nJohn Smith,Plan,1500", "Account,Name for the bill,How the client pays\nA,John Smith,Invoice\nB,John Smith,Invoice"); assert.match(says(two), /More than one client has this name/); assert.deepEqual(two.bills.map((q) => q.title), ["John Smith, account A", "John Smith, account B"]);
  assert.match(says(x("Account,Description,Amount\nA,Plan,1500\n,Tax work,800\n")), /Line 3 has no account or client/); const off = x("Account,Description,Amount,Hours,Hourly rate\nA,Tax,100,2.5,200"); assert.match(says(off), /2\.5 hours at \$200\.00 isn\u2019t \$100\.00/); assert.equal(off.bills[0].adj.length, 0); for (const h of ["Fee per hour", "Hourly fee", "Rate", "Price / hour"]) near(x(`Account,Description,Hours,${h}\nA,Tax,2.5,200`).bills[0].adj[0].amount, 500, h);
});

test("payers that are closed, chained or in a loop are pointed out", () => {
  const v = [["A", 1e6], ["B", 1e6], ["C", 1e6]], p = (t) => says(go(v, "Account,Account that pays,Closed\n" + t)); assert.match(p("A,B,\nB,C,\nC,,"), /A: It is paid by account B, which is itself paid by C/); assert.match(p("A,B,\nB,A,"), /A: .*itself paid by A.*B: .*itself paid by B/); assert.match(p("A,B,\nB,,2026-01-31"), /A: It is paid by account B, which closed on 2026-01-31/); assert.ok(!/closed|itself/.test(p("A,B,\nB,,\nC,,")));
  assert.match(says(go([["A", 1e6], ["B", 0]], "Account,Closed\nA,\nB,2026-08-15")), /B: It closed on 2026-08-15 and shows no value/); near(go([["A", 0]], "Account,Agreed rate\nA,1%", { flows: "Account,Date,Amount\nA,2026-09-15,-1000000" }).take, 2500 * 77 / 92, "emptied during a period billed at its end");
});

test("every bill shows the formula, the assets and the period, and the custodian's list has only what it needs", () => {
  const s = B.sample("2026-12-25"), b = B.run(s), pages = B.layout(b, M), txt = said(pages); for (const w of ["July 1, 2026 to September 30, 2026", "How we worked it out", "Fee = value charged on \u00d7 yearly rate \u00f7 4", "up to $1,000,000 1.00%", "compare it with the statement from your custodian"]) assert.ok(txt.includes(w), w);
  for (const q of b.bills) { const t = said(B.layout(b, M, [q])); for (const x of q.items) assert.ok(t.includes(x.id) && t.includes(F.usd(x.value)) && t.includes(F.usd(x.charged))); assert.ok(/Fee = |Flat fee: /.test(t) && /Period July 1/.test(t)); }
  const c = B.custodianCsv(b).trim().split("\n"), plain = B.custodianCsv(b, true).trim().split("\n"); assert.equal(c[0], "account,amount"); assert.equal(plain.length, c.length - 1); assert.ok(plain.every((l) => /^[0-9A-Za-z]+,\d+\.\d\d$/.test(l))); near(plain.reduce((t, l) => t + +l.split(",")[1], 0), b.take); assert.ok(!c.some((l) => l.startsWith("C-1002,")) && b.lines.find((l) => l.id === "C-1001"));
  const raw = Buffer.from(B.pdf(b, M)).toString("latin1"); assert.ok(raw.startsWith("%PDF") && !/overfitguard/i.test(raw)); assert.equal(B.formula(b, b.bills[0]).some((x) => /undefined|NaN/.test(x)), false);
});

test("nothing runs off a bill, whatever is typed or however many accounts a family has", () => {
  const rows = Array.from({ length: 70 }, (_, i) => ["ACCOUNT-NUMBER-" + (1000 + i), 9e9 + i]), t = "Account,Household,Excluded,Fee schedule\n" + rows.map((r) => [r[0], "W".repeat(90), 12345678.9, ""].join(",")).join("\n"), b = go(rows, t), W = "W".repeat(120);
  const pages = B.layout(b, { ...M, firm: W, contact: W, custodian: W, note: "word ".repeat(400) }); assert.equal(pages.length, 3); pages.forEach((p, n) => { const x = p.filter((m) => m.t === "t" && !m.rot).map((m) => { const w = D.width(m.s, m.size, m.b), l = m.a === "r" ? m.x - w : m.x; assert.ok(l >= 50 && l + w <= 562 && m.y > 20 && m.y < 765, `page ${n + 1}: ${m.s} ${l} ${l + w} ${m.y}`); return { l, r: l + w, t: m.y - m.size * 0.7, b: m.y, s: m.s }; }); for (let i = 0; i < x.length; i++) for (let j = i + 1; j < x.length; j++) assert.ok(x[i].r <= x[j].l + 0.5 || x[j].r <= x[i].l + 0.5 || x[i].b <= x[j].t + 0.2 || x[j].b <= x[i].t + 0.2, `"${x[i].s}" over "${x[j].s}"`); });
});

test("what needs a second look, the record, and the next run", () => {
  const s = B.sample("2026-12-25"), b = B.run(s), m = { ...M, firm: "<b>F</b>", full: true, sample: true, files: [{ role: "Values", name: "a<b", sha256: "1".repeat(64) }] }, h = B.reportHtml(b, m); assert.ok(!h.includes("<b>F</b>") && !/NaN|undefined|Infinity/.test(h)); for (const w of ["C-1060", "Amounts for the custodian", "not a substitute for the advice of an attorney", "overfitguard.com/fee-billing"]) assert.ok(h.includes(w), w);
  const old = F.readSnapshot(h); assert.equal(old.settings.custodian, "Custodian"); assert.equal(old.terms, s.terms); const again = B.run({ ...s, terms: old.terms, maps: { terms: old.termsMap }, schedules: old.settings.schedules, previous: old }); assert.deepEqual(amt(again), amt(b)); assert.equal(again.problems.length, b.problems.length);
  const jump = B.run({ ...s, previous: old, billing: s.billing.replace(/(C-1010),[^,]*/, "$1,9000000") }); assert.match(jump.problems.filter((p) => p.id === "C-1010").map((p) => p.text).join(), /The fee went from/); const csv = B.registerCsv(b).trim().split("\n"); assert.equal(csv.length, 62);
  const bad = go([["A", "abc"], ["B", 1e6]], null); assert.match(bad.problems.find((p) => p.id === "A").text, /Not billed\. We couldn\u2019t read/); for (const d of ["2027-01-05", "2027-04-02", "2028-03-01"]) assert.ok(B.run(B.sample(d)).take > 0);
  assert.throws(() => B.run({ ...base, billing: "Account,Name\nA,b" }), (e) => e instanceof P.ProofError);
});

test("the page is wired and sends nothing", () => {
  const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8"), h = read("web/fee-billing.html"), v = JSON.parse(read("vercel.json")); assert.ok(v.rewrites.some((r) => r.source === "/fee-billing" && r.destination === "/web/fee-billing.html") && read("sitemap.xml").includes("/fee-billing<") && read("web/fee-check.html").includes('href="/fee-billing"') && read("index.html").includes('href="/fee-billing"'));
  assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon/.test(h + read("web/feebill.js") + read("web/feepage.js") + read("web/fileslot.js") + read("web/grid.js"))); for (const w of ["not a substitute for the advice of an attorney", "Nothing is uploaded"]) assert.ok(h.includes(w)); assert.match(read("web/terms.html"), /You decide what to charge/);
});
