// Fee billing, the fee check and the yearly test, held to each other and to the second outside review of December 2026. One test for each
// finding, numbered as in that review. Every fee expected here was worked out by hand or by the reviewer's own calculator.
// Run: node --test web/_parity/check_feeaudit.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url), F = require("../feecheck.js"), B = require("../feebill.js"), Y = require("../feeyear.js"), G = require("../grid.js"), I = require("../ingest.js"), P = require("../proof.js"), X = require("../vendor/xlsx.full.min.js");
const S = { method: "tiered", tiers: [{ upTo: 1e6, rate: 0.01 }, { upTo: 3e6, rate: 0.008 }, { upTo: Infinity, rate: 0.006 }] }, base = { ppy: 4, days: "period", from: "2026-07-01", to: "2026-09-30", households: true, schedules: [S], minimum: 0, tolerance: 1, basis: "end" }, M = { firm: "Firm A", prepared: "2026-10-01", files: [], full: true };
const bill = (billing, terms = null, x = {}) => B.run({ ...base, billing, terms, ...x }), check = (billing, terms = null, x = {}) => F.check({ ...base, billing, terms, ...x }), fees = (b) => Object.fromEntries(b.r.rows.map((x) => [x.id, x.charged])), says = (b) => b.problems.map((p) => p.id + ": " + p.text).join("\n"), record = (b) => F.readSnapshot(B.reportHtml(b, M));
const stops = (f, re) => { let e; try { f(); } catch (x) { e = x; } assert.ok(e instanceof P.ProofError && re.test(e.message), (e && e.message) || "it went ahead"); }, adj = (b) => b.bills.flatMap((q) => q.adj.map((d) => [d.id, d.amount])), src = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8");
const Q = [["2026-01-01", "2026-03-31"], ["2026-04-01", "2026-06-30"], ["2026-07-01", "2026-09-30"], ["2026-10-01", "2026-12-31"]], PS = Y.periods("2026-01-01", 4), at = (q, x = {}) => ({ basis: "start", from: Q[q][0], to: Q[q][1], ...x });
const year = (recs, x = {}, PQ = PS) => { const sorted = recs.map((r, i) => Y.sort({ ...Y.fromRecord(r, "r" + i), sha256: "h" + i }, PQ, x.basis || "end", { own: F.owned(x.schedules) })); return Y.run({ ...base, terms: null, ...x, periods: Y.gather(sorted, PQ, x.basis || "end", F.owned(x.schedules)) }); }, clean = (y) => assert.deepEqual([y.over, y.under, y.maybe, y.clients.length, y.confirm.length, y.untested.length], [0, 0, 0, 0, 0, 0]);
const book = (rows, z = {}, merges = []) => { const ws = X.utils.aoa_to_sheet(rows); Object.keys(z).forEach((k) => (ws[k].z = z[k])); if (merges.length) ws["!merges"] = merges.map((r) => X.utils.decode_range(r)); const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, "S"); return I.readWorkbook(X, X.read(X.write(wb, { type: "buffer", bookType: "xlsx" }), { type: "array", cellNF: true, sheetStubs: true, cellStyles: true }), false, true).all[0].csv; };

test("1. the page's own headings for the smallest and largest yearly fee work, and one that can't be read stops the run", () => {
  const v = "Account,Value\nA,900000\n"; for (const h of ["Largest yearly fee", "Largest annual fee", "Highest yearly fee", "Maximum yearly fee", "Most this client pays a year ($)"]) { assert.deepEqual(fees(bill(v, `Account,Agreed rate,${h}\nA,1%,2000`)), { A: 500 }, h); assert.deepEqual(fees(bill(`Account,Value,${h}\nA,900000,2000`)), { A: 500 }, h); }
  const head = /sample-agreements\.csv','([^\\]*)\\n/.exec(src("feepage.js"))[1], i = head.split(",").indexOf("Largest yearly fee"); assert.ok(i > 0); assert.deepEqual(fees(bill(v, head + "\n" + head.split(",").map((h, j) => (j === 0 ? "A" : j === 1 ? "1%" : j === i ? "2000" : "")).join(","))), { A: 500 });
  for (const h of ["Smallest yearly fee", "Largest yearly fee"]) stops(() => bill(v, `Account,${h}\nA,abc`), /seems to change what a client pays/); for (const h of ["Large cap", "Small cap value", "Market cap"]) assert.equal(F.terms(`Account,Agreed rate,${h}\nA,1%,5`).map.maxfee, -1, h);
  const c = check("Account,Value,Fee\nA,900000,2250\nC,900000,500", "Account,Agreed rate,Largest yearly fee\nA,1%,2000\nC,1%,2000"); assert.deepEqual(c.bad.map((x) => [x.id, x.diff, x.cause]), [["A", 1750, "maximum"]]);
});

test("2. a client who pays nothing pays nothing on cash either", () => {
  assert.deepEqual(fees(bill("Account,Value,Cash\nA,900000,900000\nB,500000,100000\nC,400000,400000", "Account,Agreed rate,Do not bill\nA,1%,Yes\nB,0%,\nC,,", { lowRate: 0.0025 })), { A: 0, B: 0, C: 250 });
  const h = "Account Number,Symbol,Description,Market Value\n" + ["1001", "1002", "1003"].map((k) => `${k},CASH,Cash,300000\n${k},VTI,ETF,600000`).join("\n"), x = { lowRate: 0.0025, lowList: "CASH" }; assert.deepEqual(fees(bill(h, "Account,Agreed rate,Billable,Flat yearly fee\n1001,1%,No,\n1002,1%,Yes,\n1003,,Yes,6000", x)), { 1001: 0, 1002: 1687.5, 1003: 1500 });
  assert.equal(check("Account,Value,Cash,Fee\nA,900000,900000,0\nC,300000,0,750", "Account,Do not bill\nA,Yes\nC,", { lowRate: 0.0025 }).bad.length, 0);
});

test("3. a rate in words is read, or its account is held; the standard schedule never takes its place in silence", () => {
  const v = "Account,Value\nA1,900000\nA2,600000\nA3,300000\nA4,400000\n", t = (h, a, b = "") => `Account,${h}\nA1,${a}\nA2,${b}\nA3,\nA4,\n`; assert.deepEqual(fees(bill(v, t("Agreed rate", "0.75% per year", "0.5% p.a."))), { A1: 1687.5, A2: 750, A3: 750, A4: 1000 }); assert.deepEqual(fees(bill(v, t("Agreed rate", "75bps/yr", "50 bps per annum"))), { A1: 1687.5, A2: 750, A3: 750, A4: 1000 });
  for (const w of ["0.75% (grandfathered)", "0.75%-0.5%", "0.2% per quarter", "as agreed"]) { const b = bill(v, t("Agreed rate", w)); assert.deepEqual(fees(b), { A2: 1500, A3: 750, A4: 1000 }, w); assert.ok(says(b).includes("A1: Not billed. We couldn\u2019t read \u201c" + w)); }
  stops(() => bill(v, t("Annual fee", "1% min $5000")), /seems to change what a client pays.*\u201cAnnual fee\u201d/); stops(() => bill(v, t("Standard rate,Negotiated rate", "1%,0.75% (old)", "1%,")), /\u201cNegotiated rate\u201d/); assert.equal(bill(v, t("Fee type", "Quarterly in arrears", "Quarterly in arrears")).r.rows.length, 4);
  assert.deepEqual(check("Account,Value,Fee\nA1,900000,2250\nA2,300000,750\nA3,300000,750\nA4,300000,750", t("Agreed rate", "0.75% per year")).bad.map((x) => x.diff), [562.5]);
});

test("4. the check never excuses a relative whose own money stayed, and names every fee that used one rate for money that moved", () => {
  const fl = "Account,Date,Amount\nA,2026-07-06,1800000", x = { basis: "start", flows: fl }, t = "Account,Household\nA,Lee\nB,Lee", b = fees(bill("Account,Value\nA,100000\nB,1000000", t, x)); assert.deepEqual(b, { A: 3874.4, B: 2190.81 });
  const c = check(`Account,Value,Fee\nA,100000,${b.A}\nB,1000000,2454.55`, t, x); assert.deepEqual(c.bad.map((q) => [q.id, q.diff, q.cause]), [["B", 263.74, "flow"]]); assert.ok(!/All 2 fees match/.test(F.body(c, M)));
  const one = check("Account,Value,Fee\nA,1100000,6830.04", null, x); assert.deepEqual(one.loose.map((q) => [q.id, q.cause, +q.amount.toFixed(2)]), [["A", "step", 764.82]]); const h = F.body(one, M); assert.match(h, /1 account to look at/); assert.match(h, /gives \$6,065\.22, which is \$764\.82 less/); assert.match(h, /The two totals differ by \$764\.82: \$764\.82 on accounts to confirm\./); assert.match(h, />To confirm</); assert.ok(!/>Matches</.test(h));
  assert.equal(check("Account,Value,Fee\nA,1100000,6065.22", null, x).loose.length, 0);
});

// A year at a made-up firm: B closes on May 15, C opens on August 20, A gets $400,000 on February 10. D is A's relative.
const wholeYear = (basis, days = "period", x = {}) => {
  const b = { basis, days, ...x }, early = basis === "start", vals = (q) => "Account,Value\n" + [["A", 6e5 + (q || !early ? 4e5 : 0)], ["B", 5e5], ["C", 3e5], ["D", 8e5], ["E", 12e5]].filter(([k]) => !(k === "B" && q > 1) && !(k === "C" && q < (early ? 3 : 2))).map(([k, v]) => `${k},${(v * (1 + q * 0.01)).toFixed(2)}`).join("\n") + "\n";
  const terms = (q) => `Account,Household,Opened,Closed\nA,Fam,,\nB,,,${q >= (early ? 2 : 1) ? "2026-05-15" : ""}\nC,,2026-08-20,\nD,Fam,,\nE,,,\n`, flows = "Account,Date,Amount\nA,2026-02-10,400000\n"; let previous = null; const recs = Q.map(([from, to], q) => { const run = bill(vals(q), terms(q), { ...b, flows: q === (early ? 1 : 0) ? flows : null, from, to, previous }); previous = record(run); assert.equal(check(Y.fromRecord(previous, "r").csv, terms(q), { ...b, flows: !early && !q ? flows : null, from, to }).bad.length, 0, "the fee check on " + from); return previous; }); return { recs, terms: terms(3), flows, b };
};
test("5. a year billed here tests clean, in advance and in arrears, with and without a deposits file, and a real mistake is still found", () => {
  for (const basis of ["start", "end"]) for (const days of ["period", "365", "30/360"]) {
    const w = wholeYear(basis, days); for (const flows of [w.flows, null]) { const y = year(w.recs, { ...w.b, terms: w.terms, flows }); clean(y); assert.equal(y.late.length, basis === "start" ? 4 : 0); }
    const bad = JSON.parse(JSON.stringify(w.recs)); bad.forEach((r, i) => (r.settings.schedules = w.recs[i].settings.schedules)); bad[2].accounts[Object.keys(bad[2].accounts).find((k) => bad[2].accounts[k][0] === "E")][2] += 500; const y = year(bad, { ...w.b, terms: w.terms }); assert.deepEqual(y.clients.map((c) => [c.id, c.over]), [["E", 500]]);
  }
  const w = wholeYear("start"), y = year(w.recs, { ...w.b, terms: w.terms }), h = Y.reportHtml(y, { ...M, items: Y.items(y) }); assert.deepEqual(y.late.map((q) => [q.id, PS[q.p].label, PS[q.by].label, q.amount]), [["A", "Q1 2026", "Q2 2026", 470.12], ["D", "Q1 2026", "Q2 2026", -34.56], ["B", "Q2 2026", "Q3 2026", -638.19], ["C", "Q3 2026", "Q4 2026", 352.66]]);
  assert.match(h, /Corrected by a later bill/); assert.match(h, /For Q2 2026, on the Q3 2026 bill\. Refund for 2026-05-16 to 2026-06-30/); assert.equal(Y.letters(y, M, 0, "2027-01-10"), null);
  // take one correction away, and the test finds it again
  const lost = w.recs.map((r) => ({ ...r, corrections: r.corrections.filter((q) => q.id !== "B") })); assert.deepEqual(year(lost, { ...w.b, terms: w.terms }).clients.map((c) => [c.id, c.over, c.open[0].cause]), [["B", 638.19, "refund"]]);
  // a record from before corrections were kept still loads, and the test says what it can't know
  const old = w.recs.map(({ corrections, known, ...r }) => r); assert.ok(year(old, { ...w.b, terms: w.terms }).notes[0].includes("saved before records kept their corrections")); assert.equal(year(old.map((r) => ({ ...r, settings: { ...r.settings, basis: "end" } })), { terms: w.terms }).oldRecords, 0);
  // saved and opened again, the year is the same
  const again = Y.readSnapshot(h), y2 = Y.run({ ...base, ...w.b, terms: again.terms, periods: again.periods.map((p) => ({ ...p, billing: p.csv })) }); clean(y2); assert.equal(y2.late.length, 4);
});
test("5b. a year of random firms billed in advance, each run started from the last record", () => {
  let fixed = 0, n = 0; for (let s = 0; s < 40; s++) {
    let r = s * 7919 + 13; const R = () => (r = (r * 1664525 + 1013904223) >>> 0) / 4294967296, ri = (a, b) => a + Math.floor(R() * (b - a + 1)), D = 864e5, iso = (d) => new Date(d).toISOString().slice(0, 10), T = Date.parse; for (let i = 0; i < 5; i++) R();
    const x = { basis: "start", days: ["period", "365", "actual", "30/360"][ri(0, 3)], minimum: R() < 0.3 ? 2500 : 0, carry: false }, acc = Array.from({ length: ri(4, 8) }, (_, i) => { const a = { id: "9000" + (100 + i), h: R() < 0.5 ? "H" + ri(1, 2) : "", v: ri(4e5, 2e6), r: R() < 0.15 ? ri(40, 110) / 100 + "%" : "", x: R() < 0.15 ? 20000 : "", fl: [] }; if (R() < 0.2) a.o = T(Q[0][0]) + ri(5, 260) * D; else if (R() < 0.2) a.c = T(Q[0][0]) + ri(5, 260) * D; if (R() < 0.35) { const d = T(Q[0][0]) + ri(1, 260) * D; if (!(d <= a.o) && !(d >= a.c)) a.fl.push([d, ri(5, 60) * 1e4]); } return a; });
    const terms = (q) => "Account,Household,Agreed rate,Excluded,Opened,Closed\n" + acc.filter((a) => !(a.o > T(Q[q][0]))).map((a) => [a.id, a.h, a.r, a.x, a.o ? iso(a.o) : "", a.c <= T(Q[q][0]) ? iso(a.c) : ""].join(",")).join("\n"), flows = (q) => { const l = acc.flatMap((a) => a.fl.filter(([d]) => d < T(Q[q][0])).map(([d, v]) => [a.id, iso(d), v].join(","))); return l.length ? "Account,Date,Amount\n" + l.join("\n") : null; };
    let previous = null; const recs = Q.map(([from, to], q) => { const b = bill("Account,Value\n" + acc.filter((a) => !(a.o >= T(from)) && !(a.c < T(from))).map((a) => `${a.id},${a.v + a.fl.reduce((m, [d, v]) => m + (d < T(from) ? v : 0), 0) + q * 1000}`).join("\n"), terms(q), { ...x, flows: flows(q), from, to, previous }); fixed += b.r.adjusted; n += b.r.rows.length; return (previous = record(b)); }); clean(year(recs, { ...x, terms: terms(3) }));
  } assert.ok(fixed > 80 && n > 700);
});

test("6. an amount in a merged cell is never charged once for each row; a name, a rate or a date in one still is", () => {
  const t = book([["Household", "Account", "Flat yearly fee"], ["Lee", "1001", 6000], [null, "1002", null], ["Kim", "1003", 4000]], {}, ["A2:A3", "C2:C3"]), b = bill("Account,Value\n1001,500000\n1002,500000\n1003,500000", t); assert.deepEqual(fees(b), { 1003: 1000 }); assert.match(says(b), /1001: Not billed\. Its entry under Flat yearly fee, 6000, is one merged cell over 2 rows\. Unmerge it in Excel/); assert.match(says(b), /1002: Not billed/);
  const v = bill(book([["Account", "Value"], ["1001", 500000], ["1002", null], ["1003", 300000]], {}, ["B2:B3"])); assert.deepEqual(fees(v), { 1003: 750 }); assert.match(says(v), /1002: Not billed\. Its entry under Value/);
  const ok = bill("Account,Value\n1001,500000\n1002,500000", book([["Household", "Account", "Agreed rate", "Opened"], ["Lee", "1001", 0.0075, 46249], [null, "1002", null, null]], { C2: "0.00%", D2: "yyyy-mm-dd" }, ["A2:A3", "C2:C3", "D2:D3"])); assert.deepEqual(ok.r.rows.map((x) => [x.house, x.rate, x.days]), [["Lee", 0.0075, 47], ["Lee", 0.0075, 47]]);
  assert.equal(book([["Account number", "Symbol", "Value"], [10012345, "A", 5], [null, "B", 6]], {}, ["A2:A3"]).trim().split("\n")[2], "10012345,B,6");
});

test("7. values in another currency are never billed as dollars", () => {
  const no = /isn\u2019t in US dollars/; for (const v of ["Account,Value,Currency\n1,100000,EUR\n2,200000,EUR", "Account,Market Value (EUR)\n1,100000\n2,200000", "Account,Value in Euros\n1,100000", "Account,Value (C$)\n1,100000", "Account,Value,Currency\n1,100000,cad"]) stops(() => bill(v), no);
  for (const c of ["USD", "US Dollar", "$", "usd", ""]) assert.deepEqual(fees(bill(`Account,Value,Currency\n1,100000,${c}`)), { 1: 250 }, c); assert.deepEqual(fees(bill("Account,Market Value ($),Euro bonds\n1,100000,5")), { 1: 250 });
  const j = F.join("values", [{ name: "a.csv", csv: "Account,Value,Currency\nA1,100000,USD" }, { name: "b.csv", csv: "Account,Value,Currency\nB1,200000,EUR" }], "end"), b = bill(j.csv, null, { maps: { billing: j.map } }); assert.deepEqual(fees(b), { A1: 250 }); assert.match(says(b), /B1: Not billed.*isn\u2019t in US dollars/);
  const xl = (z) => bill(book([["Account", "Value"], ["1", 100000], ["2", 200000]], { B3: z })); for (const z of ["[$\u20ac-2]\\ #,##0.00", "\"\u00a3\"#,##0", "[$CAD]\\ #,##0.00", "#,##0.00\\ [$EUR]", "[$C$-1009]#,##0.00"]) { const q = xl(z); assert.deepEqual(fees(q), { 1: 250 }, z); assert.match(says(q), no); } for (const z of ["\"$\"#,##0.00", "_($* #,##0.00_);_($* (#,##0.00);_($* \"-\"??_);_(@_)", "[$$-409]#,##0.00", "#,##0"]) assert.deepEqual(fees(xl(z)), { 1: 250, 2: 500 }, z);
  assert.match(bill("Account,Value\n1,100000", "Account,Flat yearly fee (EUR)\n1,\n2,5000").r.list.list[1].issue, no);
});

test("8. the yearly test sees every term that came with the values: dates, limits, status, cash, and what was left out by name", () => {
  for (const [v, x] of [["Account,Value,Opened,Closed\nA,500000,2026-08-10,\nB,400000,,2026-08-20\nC,300000,,"], ["Account,Value,Largest yearly fee\nA,500000,2000\nB,400000,"], ["Account,Value,Status\nA,500000,Active\nB,400000,Fees waived"], ["Account,Symbol,Description,Value\nA,CASH,Cash,100000\nA,VTI,ETF,400000\nB,VTI,ETF,300000", { lowRate: 0.002, lowList: "CASH" }], ["Account,Symbol,Description,Value\nA,CASH,Cash,100000\nA,VTI,ETF,400000\nB,VTI,ETF,300000", { leaveOut: "CASH", terms: "Account,Excluded\nA,50000\nB," }]]) { const b = bill(v, (x || {}).terms, x), y = year([record(b)], x); assert.deepEqual([y.over, y.under, y.clients.length], [0, 0, 0], v); }
});

test("9. what an earlier period still needs is named, once, and only when nobody had put it right", () => {
  const t = (c) => `Account,Closed\nA,\nB,${c}`, fl = "Account,Date,Amount\nA,2026-02-01,300000", r1 = record(bill("Account,Value\nA,500000\nB,400000", t(""), at(0))), seen = record(bill("Account,Value\nA,800000\nB,400000", t(""), at(1, { previous: r1, flows: fl }))), unseen = record(bill("Account,Value\nA,800000\nB,400000", t(""), at(1, { previous: r1 })));
  const b = bill("Account,Value\nA,801000", t("2026-02-10"), at(2, { previous: seen, flows: fl })); assert.deepEqual(adj(b), [["B", -1000]]); assert.match(says(b), /B: It closed on 2026-02-10\. This run puts right only 2026-04-01 to 2026-06-30\. You also ran bills for 2026-01-01 to 2026-03-31\..*Work it out by hand\./); assert.ok(!/Money moved in it/.test(says(b)), "the February deposit was put right in April");
  assert.match(says(bill("Account,Value\nA,801000\nB,401000", t(""), at(2, { previous: unseen, flows: fl }))), /A: Money moved in it on 2026-02-01 \(\$300,000\.00\) before 2026-04-01\. That time isn\u2019t corrected here/);
  const later = bill("Account,Value\nA,802000", t("2026-02-10"), at(3, { previous: record(b), flows: fl })); assert.ok(!/closed on|Money moved in it/.test(says(later))); assert.deepEqual(adj(later), []);
});

test("10. a run that replaces another keeps the corrections it had, or says that it can't", () => {
  const fl = "Account,Date,Amount\nA,2026-02-01,300000", r1 = record(bill("Account,Value\nA,500000\nB,400000", null, at(0))), first = bill("Account,Value\nA,800000\nB,400000", null, at(1, { previous: r1, flows: fl })), r2 = record(first); assert.deepEqual(adj(first), [["A", 483.33]]);
  for (const flows of [null, fl]) { const b = bill("Account,Value\nA,801000\nB,400000", null, at(1, { previous: r2, replaces: true, flows })); assert.deepEqual(adj(b), [["A", 483.33]]); assert.match(says(b), /The run this one replaces put right 1 fee from the period before, for A\. We kept that correction/); assert.deepEqual(record(b).corrections.map((q) => [q.id, q.from, q.amount]), [["A", "2026-01-01", 483.33]]); }
  const { corrections, ...old } = r2, b = bill("Account,Value\nA,801000\nB,400000", null, at(1, { previous: old, replaces: true })); assert.deepEqual(adj(b), []); assert.match(says(b), /doesn\u2019t show what the earlier run corrected/);
});

test("11. one account in two files is found even when one file lost its first zero", () => {
  const j = (a, b) => F.join("values", [{ name: "schwab.csv", csv: "Account,Value\n" + a }, { name: "list.csv", csv: "Account,Value\n" + b }], "end"); stops(() => j("01234567,900000", "1234567,900000"), /Account 1234567 in list\.csv looks like 01234567 in schwab\.csv without its zero/); stops(() => j("1234567,900000", "01234567,900000"), /Account 1234567 in schwab\.csv looks like 01234567 in list\.csv/); j("01234567,900000", "2234567,900000");
  assert.match(says(bill("Account,Value\n01234567,900000\n1234567,800000")), /1234567 and 01234567|01234567 and 1234567: These numbers differ only in the zeros/);
});

test("12. a comma in the wrong place holds the account, and European amounts still work", () => {
  for (const [v, bad] of [['1,"1000,000"\n2,"1,250,000"', "1000,000"], ['1,"125,0000"\n2,"1,250,000"\n3,"900,000.00"', "125,0000"], ['1,"1000,000"\n2,900000', "1000,000"]]) { const b = bill("Account,Value\n" + v); assert.ok(!("1" in fees(b))); assert.ok(says(b).includes("1: Not billed. We couldn\u2019t read \u201c" + bad)); }
  assert.deepEqual(bill("Account;Value\n1;1.250.000,50\n2;900000,5\n3;300.000").r.rows.map((x) => x.value), [1250000.5, 900000.5, 300000]); assert.deepEqual(bill('Account,Value\n1,"1234567,50"\n2,"900000,00"').r.rows.map((x) => x.value), [1234567.5, 900000]); assert.ok(Number.isNaN(G.number("1000,000"))); assert.equal(G.number("1,000,000"), 1e6); assert.equal(G.number("0,5%"), 0.005);
});

const words = (pages) => pages.map((p) => p.filter((m) => m.t === "t").map((m) => m.s).join(" ")).join(" "), layout = (b, m = {}) => B.layout(b, { ...M, contact: "Firm A, 1 Road", payDays: 30, ...m });
test("13. nothing on a bill runs into the footer or off the page, and nothing is cut", () => {
  const note = "Fees are described in Item 5 of our brochure. ".repeat(13), payTo = "Please send a check to Firm A,\n1 Example Street,\nExample Town"; let several = 0;
  for (const moved of [0, 1]) for (const own of [0, 1]) for (const n of [1, 7, 8, 9, 14, 19, 20, 21, 22, 25]) {
    const ids = Array.from({ length: n }, (_, i) => "4000" + (1000 + i)), b = bill("Account,Value\n" + ids.map((k, i) => `${k},${150000 + i * 37000}`).join("\n"), "Account,Household,How the client pays\n" + ids.map((k, i) => `${k},Bennett,${own && i > n - 3 ? "Invoice" : "Deduct"}`).join("\n"), { flows: moved ? "Account,Date,Amount\n40001000,2026-08-03,100000" : null });
    for (const x of [{}, { note }, { note, payTo }]) { const p = layout(b, x), at = [moved, own, n, Object.keys(x)].join(); if (p.length > 1) several++; for (const m of p.flat()) if (m.t === "t" && m.y !== 755) assert.ok(m.y <= 738, at + " " + m.y + " " + m.s); const t = words(p); if (own) assert.match(t, /Please pay \$[\d,.]+ by October 31, 2026/); if (x.note) assert.equal(t.split("brochure.").length - 1, 13, at); if (x.payTo && own) assert.ok(t.includes("Example Town")); }
  } assert.ok(several > 10);
});

test("14. a name in letters the PDF doesn't have is never printed wrong", () => {
  const b = bill("Account,Value\n1,100000\n2,100000", "Account,Name for the bill\n1,Jos\u00e9 Mu\u00f1oz\n2,\u0141ukasz \u017b\u00f3\u0142\u0107"); for (const f of [B.pdf, B.zip]) stops(() => f(b, M), /The bill for \u201c\u0141ukasz \u017b\u00f3\u0142\u0107\u201d can\u2019t show these letters: \u0141 /);      // where no browser can draw it, as here, it stops and names the client
  const fake = { font: "", canvas: {}, measureText: (s) => ({ width: s.length * 50, actualBoundingBoxAscent: 60, actualBoundingBoxDescent: 10 }), fillText(s) { this.s = s; }, getImageData(x, y, w, h) { const d = new Uint8Array(w * h * 4); for (let i = 3; i < d.length; i += 4 * (3 + this.s.charCodeAt(0) % 97)) d[i] = 255; return { data: d }; } };
  const path = require.resolve("../sheetdraw.js"), bp = require.resolve("../feebill.js"), kept = [require.cache[path], require.cache[bp]]; delete require.cache[path]; delete require.cache[bp]; globalThis.document = { createElement: () => ({ getContext: () => fake }) };
  try { const B2 = require("../feebill.js"), raw = Buffer.from(B2.pdf(b, M)).toString("latin1"), hex = [..."\u0141ukasz \u017b\u00f3\u0142\u0107"].map((c) => c.charCodeAt(0).toString(16).padStart(4, "0")).join(""); assert.ok(raw.includes("/ActualText <feff" + hex)); assert.match(raw, /\/ImageMask true/); assert.ok(raw.includes(Buffer.from("Jos\u00e9 Mu\u00f1oz", "latin1").toString("hex"))); } finally { delete globalThis.document; require.cache[path] = kept[0]; require.cache[bp] = kept[1]; }
});

test("15. each custodian's list holds only its own accounts", () => {
  const f = B.custodianFiles(bill("Account,Value,Custodian\n12345678 (IRA),100000,Schwab\nB-77,200000,Local Bank\nC-88 (IRA),300000,Other Bank"), M); assert.deepEqual(f.map((x) => [x.name, x.data, x.plain]), [["Schwab", "12345678,250.00\n", null], ["Local Bank", "account,amount\nB-77,500.00\n", "B77,500.00\n"], ["Other Bank", "account,amount\nC-88 (IRA),750.00\n", "C88IRA,750.00\n"]]); assert.ok(!/custodianCsv\(L\.b,true\)/.test(src("feepage.js")));
});

test("16 and 17. what a relative's dates do to the family's rate is said, with the amount", () => {
  const r3 = record(bill("Account,Value\nA,900000", "Account,Household,Opened\nA,Lee,", at(2))), b = bill("Account,Value\nA,900001\nB,600000", "Account,Household,Opened\nA,Lee,\nB,Lee,2026-07-11", at(3, { previous: r3 })); assert.deepEqual(adj(b), [["B", 1247.83]]); assert.match(says(b), /B: It opened on 2026-07-11, and we charged its first days at the rate for its family\u2019s total\. We didn\u2019t change what its family had already paid for last period\. At the rate for the right total, A would have paid about \$133\.70 less/); assert.match(B.reportHtml(b, M), /about \$133\.70 less/);
  for (const [d, w] of [["Closed", "2026-05-31"], ["Opened", "2026-11-15"]]) { const t = `Account,Household,${d}\nA,Lee,\nB,Lee,${w}`, q = bill("Account,Value\nA,900000\nB,1100000", t); assert.deepEqual(fees(q), { A: 2250, B: 0 }); assert.match(says(q), /We didn\u2019t count it in its family\u2019s total\. Counting it would take \$225\.00 off the fee of A\./); assert.equal(check("Account,Value,Fee\nA,900000,2250\nB,1100000,0", t).bad.length, 0); }
  assert.deepEqual(fees(bill("Account,Value\nA,900000\nB,1100000", "Account,Household,Closed\nA,Lee,\nB,Lee,2026-08-15")), { A: 2025, B: 1237.5 });      // open for part of it: still counted, and said
});

test("18. a family billed on two cycles, or with an account that couldn't be billed, is tested from its own record", () => {
  const v = "Account,Value\nA,900000\nB,600000\nC,300000", t = "Account,Household,Billing group\nA,Lee,Quarterly\nB,Lee,Monthly\nC,,Quarterly", b = bill(v, t, { group: "Quarterly" }); assert.deepEqual(fees(b), { A: 2100, C: 750 }); clean(year([record(b)], { terms: t, group: "Quarterly" }));
  const t2 = "Account,Household,Agreed rate\nA,Lee,\nB,Lee,1% or 0.9%\nC,,", y = year([record(bill(v, t2))], { terms: t2 }); assert.deepEqual([y.over, y.under, y.untested.map((q) => q.c.id)], [0, 0, ["B"]]);
});

test("19. the file of every fee passes the fee check as it is, with corrections and other charges in their own column", () => {
  const t = "Account,Household,Account that pays,Excluded,Flat yearly fee,Closed\nA,Lee,,,,\nB,Lee,A,,,\nC,,,50000,,\nD,,,,6000,\nE,,,,,2026-08-15", b = bill("Account,Value\nA,900000\nB,600000\nC,500000\nD,400000\nE,300000", t, { extras: "Account,Description,Amount\nC,Financial plan,1500" }), c = check(B.registerCsv(b), t); assert.deepEqual([c.bad.length, c.loose.length, c.over, c.under], [0, 0, 0, 0]);
  const one = record(bill("Account,Value\nA,900000\nB,600000\nC,400000", null, at(2))), t2 = "Account,Closed,Opened\nA,,\nB,2026-08-15,\nC,,\nD,,2026-08-01", two = bill("Account,Value\nA,910000\nC,707000\nD,400000", t2, at(3, { previous: one, flows: "Account,Date,Amount\nC,2026-08-20,300000" })); assert.equal(adj(two).length, 3); const d = check(B.registerCsv(two), t2, at(3)); assert.deepEqual([d.bad.length, d.loose.length], [0, 0]); assert.match(B.registerCsv(two), /^bill_for,account,household,value,left_out,yearly_rate_pct,days,fee,other_charges,paid_from,note\n/);
});

test("20 and 21. account numbers keep the zeros Excel shows, and files for a spreadsheet say how their letters are written", () => {
  assert.deepEqual(book([["Account Number", "Value"], [1234567, 100000], [2345678, 200000], [12345, 5]], { A2: "0000\\-0000", A3: "00000000", A4: "000\"-\"00-0000" }).trim().split("\n").slice(1), ["0123-4567,100000", "02345678,200000", "000-01-2345,5"]); assert.equal(book([["Account", "Value"], ["1", 0.5]], { B2: "0.00" }).trim().split("\n")[1], "1,0.5");
  const f = /function sheet\(t\)\{[^\n]*/.exec(src("feepage.js"))[0], sheet = new Function(f + "; return sheet;")(); assert.equal(sheet("a,b\n1,Jos\u00e9"), "\uFEFFa,b\n1,Jos\u00e9"); assert.equal(sheet("a,b"), "a,b"); for (const w of ["registerCsv(last.b)", "owedCsv(L.b,L.m)", "backCsv(L.b)", "OGYear.csv(last.y)", "OGFees.csv(last.r)"]) assert.ok(src("feepage.js").includes("sheet(" + (w.startsWith("OG") ? "" : "OGBill.") + w), w);
  assert.equal(F.values("\uFEFFAccount,Value\nJos\u00e9,5").head[0], "Account");
});

test("22 and 23. a long line or name takes another line and loses nothing", () => {
  const bonds = "International developed markets sovereign and corporate bonds", L = { name: bonds, method: "tiered", tiers: [{ upTo: Infinity, rate: 0.00375 }], covers: "Bonds", count: "own" }, b = bill("Account,Value,Bonds\nA,12345678.90,2345678.90", null, { schedules: [S, L], days: "actual", flows: "Account,Date,Amount\nA,2026-08-05,2000000" }); assert.ok(words(layout(b)).includes("$2,345,678.90 at 0.375% \u00d7 56 \u00f7 365 days"));
  const long = "The Very Long Family Name Revocable Living Trust of 1987 as Amended and Restated in 2019 for the Benefit of the Grandchildren of Bartholomew Montgomery-Featherstonehaugh", id = "Individual Account 1234-5678 Bennett Family Trust", q = bill(`Account,Value\n${id},100000`, `Account,Name for the bill\n${id},${long}`), t = words(layout(q, { firm: "A Firm With A Name That Runs To Nearly Eighty Letters For No Reason LLC" })); for (const w of [long, id, "For No Reason LLC"]) assert.ok(t.includes(w), w);
});

test("24. a family's subtotal is not an account, with or without the word total", () => {
  const b = bill("Account,Name,Value\n1001,Smith,100000\n1002,Jones,200000\nSmith household,,300000\n1003,Roe,50000\n1004,Roe,60000\nRoe,,110000"); assert.deepEqual(fees(b), { 1001: 250, 1002: 500, 1003: 125, 1004: 150 }); assert.ok(b.r.notes.some((n) => /left out 2 rows that only add up the accounts above: Smith household, Roe/.test(n)));
  assert.equal(Object.keys(fees(bill("Account,Value\nA,100000\nB,200000\nC,300000"))).length, 3); assert.equal(Object.keys(fees(bill("Account,Value\n1001,100000\n1002,200000\nSmith household,300001"))).length, 3);
});

test("25 and 26. an account that came and went within last period is billed or named, never dropped", () => {
  const r1 = record(bill("Account,Value\nA,900000", null, at(2))), go = (t) => bill("Account,Value\nA,900001", "Account,Agreed rate,Flat yearly fee,Excluded,Opened,Closed\nA,,,,,\nB," + t, at(3, { previous: r1 })); const flat = go(",6000,50000,2026-07-11,2026-08-20"); assert.deepEqual(adj(flat), [["B", +(1500 * 41 / 92).toFixed(2)]]);
  const both = go("1%,6000,,2026-07-11,2026-08-20"); assert.equal(adj(both).length, 1); assert.match(says(both), /B: It opened on 2026-07-11 and closed on 2026-08-20\. We have no value for it, so we billed only its flat fee for those days\. Work out the part at 1\.00% by hand/); assert.match(says(go("1%,,,2026-07-11,2026-08-20")), /B: .*We have no value for it, so work out last period\u2019s fee by hand/);
});

test("27. what a fee should be is exact, however small the change in terms", () => {
  const t = "Account,Agreed rate,Rate in effect from\nA,1%,\nA,0.99%,2026-08-15", b = fees(bill("Account,Value\nA,30000", t)); const c = check(`Account,Value,Fee\nA,30000,${b.A}`, t); assert.equal(b.A, 74.62); assert.equal(c.rows[0].expected, 74.62); assert.equal(c.loose.length, 0);
});

test("a daily file with no weekends: the average is said to be over the days listed, and the other way of counting is accepted and named", () => {
  let csv = "Account,Date,Value\n", n = 0, sum = 0, cal = 0, all = 0; for (let d = Date.UTC(2026, 6, 1), v = 0; d <= Date.UTC(2026, 8, 30); d += 864e5) { const w = new Date(d).getUTCDay(); if (w && w < 6) { v = 500000 + n * 10000; csv += `A,${new Date(d).toISOString().slice(0, 10)},${v}\n`; n++; sum += v; } cal += v; all++; } const x = { basis: "average" }, b = bill(csv, null, x), f = (V) => Math.round(V * 0.01 / 4 * 100) / 100;
  assert.deepEqual(fees(b), { A: f(sum / n) }); assert.match(says(b), /Average balance: Your file has no values for weekends and holidays\. We averaged the days it lists, each counted once\. .*most of all A, by about \$\d/); const fee = (v) => check(csv.trim().split("\n").map((l, i) => l + (i ? i === 1 ? "," + v : "," : ",Fee")).join("\n"), null, x);
  assert.ok(Math.abs(f(cal / all) - f(sum / n)) > 1); assert.equal(fee(f(sum / n)).bad.length, 0); const c = fee(f(cal / all)); assert.equal(c.bad.length, 0); assert.ok(c.notes.some((q) => /1 fee matches only if each missing day counts at the last value before it, and we accepted that: A/.test(q))); assert.equal(fee(f(cal / all) + 50).bad.length, 1);
});

test("28 to 30. the page says what each custodian's layout is based on, and what it isn't", () => {
  const h = src("fee-billing.html"), row = (n) => new RegExp(`<tr><td>${n}</td>.*?</tr>`).exec(h)[0]; assert.match(row("Schwab"), /redesigned its fee tool since then.*Compare with its own template/); assert.match(row("Altruist"), /doesn\u2019t give the headings, so ours are a guess/); assert.match(row("Interactive Brokers"), /master account\u2019s base currency unless the file has a Currency column/); assert.ok(!/published (examples|layouts)/.test(h + src("feepage.js")));
});

test("columns that would change a fee and weren't used are named before anyone is billed", () => {
  const v = "Account,Value\nA,900000\nB,600000"; const own = "Account,Value,Agreed rate\nA,900000,0.75%\nB,600000,"; stops(() => bill(own), /column \u201cAgreed rate\u201d, and one of its rates isn\u2019t what your fee schedule gives\. A has 0\.75%/); assert.match(says(bill(own, "Account,Date opened\nA,2020-01-01\nB,2020-01-01")), /Your values file: It has a column \u201cAgreed rate\u201d, which we didn\u2019t use/); assert.match(bill(own, null, { rates: "no" }).r.notes.join(" "), /didn\u2019t use the rates under \u201cAgreed rate\u201d/);
  assert.match(says(bill(own, "Account,Agreed rate\nA,0.70%\nB,1%")), /gives other rates than your agreements list, such as 0\.75% for A\. We used the agreements list/);
  for (const same of ["A,900000,1%\nB,600000,1.00", "A,900000,\nB,600000,0.01"]) assert.ok(!/didn\u2019t use/.test(says(bill("Account,Value,Agreed rate\n" + same))), "a column that only repeats the schedule is no news"); stops(() => bill(own, null, { schedules: [] }), /Did clients agree to the rates in that column/); stops(() => bill(v, null, { schedules: [] }), /Enter your fee schedule/); assert.ok(!/didn\u2019t use/.test(says(bill("Account,Value,Agreed rate\nA,900000,0.75%\nB,600000,", "Account,Agreed rate\nA,0.75%\nB,1%"))));
  assert.match(says(bill(v, "Account,Household\nA,Primary\nB,Spouse")), /Families: We didn\u2019t use \u201cHousehold\u201d/); stops(() => bill("Account,Value,Cash\nA,900000,some\nB,600000,a little", null, { lowRate: 0.002 }), /couldn\u2019t read the amounts under \u201cCash\u201d/); assert.equal(bill("Account,Value,Cash\nA,900000,some\nB,600000,a little").r.rows.length, 2);
});
