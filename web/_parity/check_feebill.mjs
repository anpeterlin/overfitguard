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
  assert.deepEqual(b.bills.map((q) => [q.title, q.total, q.owe]), [["Pat Lee", 4000, 4000], ["Account B", 2500, 0], ["Ng", 2500, 500]]); assert.equal(b.take, 4500); assert.equal(b.sent, 4500); assert.equal(B.custodianCsv(b), "account,amount\nB,2500.00\nC,2000.00\n"); assert.equal(B.owedCsv(b, { ...M, payDays: 15 }), "bill,amount,due\nPat Lee,4000.00,2026-10-16\nNg,500.00,2026-10-16\n");
  const said1 = said(B.layout(b, { ...M, payTo: "Mail a check to Firm A.", payDays: 15 }, [b.bills[0]])), ng = said(B.layout(b, M, [b.bills[2]])); assert.match(said1, /Please pay \$4,000\.00 by October 16, 2026 Mail a check to Firm A\./); assert.ok(!/taken from/.test(said1)); assert.match(ng, /Please pay \$500\.00/); assert.match(ng, /\$2,000\.00 of this will be taken from account C/); assert.match(ng, /Tax planning, 2\.5 hours at \$200\.00/); assert.match(ng, /Flat fee: \$6,000\.00 a year for C, charged in 4 parts/);
  const p = b.problems.map((q) => q.id + ": " + q.text).join("|"); assert.match(p, /Z: It has another charge of \$9\.00/); assert.match(p, /B: We couldn\u2019t read its other charge on line 5/); assert.match(go([["A", 1e6]], "Account,How the client pays\nA,Carrier pigeon").problems.map((q) => q.text).join(), /don\u2019t know what \u201cCarrier pigeon/);
});

test("billing in advance: money that moved last period is put right on this bill", () => {
  const f = { basis: "start", from: "2026-10-01", to: "2026-12-31", flowOver: 10000, flows: "Account,Date,Amount\nA,2026-08-01,500000\nA,2026-08-05,900\nB,2026-09-15,-100000\nA,2026-05-01,700000\n" }, b = go([["A", 1e6], ["B", 1e6]], null, f), q = Object.fromEntries(b.bills.flatMap((x) => x.adj.map((d) => [d.id, [d.amount, d.why]])));
  near(q.A[0], 500000 * 0.01 / 4 * 60 / 92); near(q.B[0], -100000 * 0.01 / 4 * 15 / 92); assert.match(q.A[1], /Fee for money added between 2026-07-01 and 2026-09-30/); assert.match(q.B[1], /Credit for money withdrawn/); assert.equal(go([["A", 1e6], ["B", 1e6]], null, { ...f, flowKind: "in" }).bills.flatMap((x) => x.adj).length, 1); assert.equal(go([["A", 1e6]], null, { ...f, basis: "end" }).bills[0].adj.length, 0);
});

test("billing at the start: the next bill refunds accounts that closed and charges those that opened", () => {
  const adv = { basis: "start" }, one = go([["A", 1e6], ["B", 5e5]], "Account,Opened,Closed\nA,,\nB,,\n", adv), old = F.readSnapshot(B.reportHtml(one, { ...M, full: true })), next = { ...adv, from: "2026-10-01", to: "2026-12-31", previous: old };
  const b = go([["A", 1e6], ["C", 4e5]], "Account,Opened,Closed\nA,,\nB,,2026-08-15\nC,2026-09-01,\n", next), q = Object.fromEntries(b.bills.flatMap((x) => x.adj.map((d) => [d.id, d.amount])));
  near(q.B, -(1250 * 46 / 92)); near(q.C, 1000 * 30 / 92); assert.equal(b.r.adjusted, 2); assert.deepEqual(amt(b), { A: 2500, C: 1326.09, B: -625 }); near(b.take, 3826.09); near(b.owed, 625); assert.ok(!/B/.test(B.custodianCsv(b).replace("account", ""))); assert.match(b.problems.map((p) => p.text).join(), /owed \$625\.00/); assert.match(said(B.layout(b, M)), /Total owed to you/);
  assert.equal(go([["A", 1e6]], "Account,Closed\nA,\nB,2026-08-15\n", { ...next, basis: "end" }).r.adjusted, 0); assert.equal(go([["A", 1e6]], "Account,Closed\nA,\nB,2026-08-15\n", { ...next, from: "2027-01-01", to: "2027-03-31" }).r.adjusted, 0);                    // only for the period straight after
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
