// Ordinary files that once produced a wrong bill, or a wrong verdict, without a word. One test for each finding of the outside
// review of December 2026, numbered as in that review. A right answer, a question, or a refusal that names the account passes.
// Run: node --test web/_parity/check_realfiles.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url), F = require("../feecheck.js"), B = require("../feebill.js"), G = require("../grid.js"), I = require("../ingest.js"), P = require("../proof.js"), O = require("../factsheet.js"), X = require("../vendor/xlsx.full.min.js"), Y = require("../feeyear.js");
(await import("./clerk.mjs")).likely(F);      // the questions on a billing file get the answer marked as likely; check_feeblind.mjs tests the questions
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 0.0051, `${m || ""} ${a} vs ${b}`), S = { method: "tiered", tiers: [{ upTo: 1e6, rate: 0.01 }, { upTo: 3e6, rate: 0.008 }, { upTo: Infinity, rate: 0.006 }] }, ONE = { method: "tiered", tiers: [{ upTo: Infinity, rate: 0.01 }] };
const base = { ppy: 4, days: "period", from: "2026-07-01", to: "2026-09-30", households: true, schedules: [S], minimum: 0, tolerance: 1, basis: "end" }, M = { firm: "Firm A", prepared: "2026-10-01", files: [], full: true };
const bill = (billing, terms, x) => B.run({ ...base, billing, terms, ...x }), check = (billing, terms, x) => F.check({ ...base, billing, terms, ...x }), fees = (b) => Object.fromEntries(b.r.rows.map((x) => [x.id, x.charged])), says = (b) => b.problems.map((p) => p.id + ": " + p.text).join("\n"), stops = (f, re) => { let e; try { f(); } catch (x) { e = x; } assert.ok(e instanceof P.ProofError && re.test(e.message), (e && e.message) || "it went ahead"); return e; }, kept = (b) => F.readSnapshot(B.reportHtml(b, M));
const read = (f) => readFileSync(new URL("../" + f, import.meta.url), "utf8"), said = (b, m = M) => B.layout(b, m).flat().filter((q) => q.t === "t").map((q) => q.s).join(" ");

test("1. a yearly fee in dollars is never a rate", () => {
  const v = "Account,Value\n1001,100000\n1002,100000\n1003,100000\n"; assert.deepEqual(fees(bill(v, "Account,Annual Fee\n1001,$500\n1002,$750\n1003,1.00%")), { 1001: 125, 1002: 187.5, 1003: 250 });
  const b = bill(v, "Account,Advisory Fee\n1001,500\n1002,1.00%\n1003,$900\n"); assert.deepEqual(fees(b), { 1002: 250 }); assert.match(says(b), /1001: Not billed\. Its entry under \u201cAdvisory Fee\u201d, 500, could mean \$500 a year or 5\.00%/); assert.match(says(b), /1003: Not billed\. \u201c\$900\u201d under \u201cAdvisory Fee\u201d is an amount of money, not a rate/);
  assert.deepEqual(fees(bill(v, "Account,Agreed rate\n1001,100\n1002,85\n1003,75 bps")), { 1001: 250, 1002: 212.5, 1003: 187.5 });      // basis points still work
});

test("2. money that crosses a rate step is charged day by day on the schedule, and the bill says so", () => {
  const f = (d, v) => `Account,Date,Amount\nA,${d},${v}\n`, end = bill("Account,Value\nA,500000", null, { flows: f("2026-09-28", -4500000) }), start = bill("Account,Value\nA,500000", null, { basis: "start", flows: f("2026-07-03", 4500000) }); near(fees(end).A, (38000 * 90 + 5000 * 2) / 92 / 4); near(fees(start).A, (5000 * 3 + 38000 * 89) / 92 / 4);
  assert.match(says(end), /A: Money moved during the period and took its balance, or its family\u2019s, across a rate step\./); assert.match(said(end), /Jul 1 to Sep 28: \$5,000,000\.00 at 0\.76% \u00d7 90 \u00f7 92 days \$9,293\.48 Sep 29 to Sep 30: \$500,000\.00 at 1\.00% \u00d7 2 \u00f7 92 days \$27\.17/); assert.match(said(end), /each day is charged at the yearly rate for that day\u2019s balance/);
  const under = bill("Account,Value\nA,500000", null, { flows: f("2026-08-15", 200000) }); near(fees(under).A, 1250 - 200000 * 0.01 / 4 * 46 / 92); assert.equal(under.problems.length, 0); assert.match(said(under), /\$200,000\.00 added on 2026-08-15: 46 days without it, at 1\.00%/);      // no step crossed: as before, and no new warning
  const fam = bill("Account,Value\nA,500000\nB,500000", "Account,Household\nA,H\nB,H", { flows: f("2026-08-15", -1000000) }); near(fees(fam).B, 500000 * (0.009 * 46 + 0.01 * 46) / 92 / 4, "a relative's withdrawal moves the family's rate");
  const c = check("Account,Value,Fee\nA,500000,12255.43", null, { flows: f("2026-09-28", -4500000) }); assert.equal(c.bad.length, 0); assert.deepEqual(c.loose.map((x) => x.cause), ["step"]); assert.match(F.why(c.loose[0]), /gives \$9,320\.65, which is \$2,934\.78 less/);
});

test("3. a family member missing from the values file holds its relatives, in billing and in the check", () => {
  const t = "Account,Household,Closed\n1001,Lee,\n1002,Lee,\n1003,,\n", b = bill("Account,Value\n1001,900000\n1003,500000", t); assert.deepEqual(fees(b), { 1003: 1250 }); assert.match(says(b), /1001: Not billed\. Its family includes 1002, which isn\u2019t in your values file, so we can\u2019t tell the rate\. Add the value there/);
  assert.deepEqual(fees(bill("Account,Value\n1001,900000\n1002,1100000\n1003,500000", t)), { 1001: 2025, 1002: 2475, 1003: 1250 }); assert.deepEqual(fees(bill("Account,Value\n1001,900000\n1003,500000", t.replace("1002,Lee,", "1002,Lee,2026-08-01"))), { 1001: 2250, 1003: 1250 }, "closed by the billing date: it holds nothing");
  assert.deepEqual(fees(bill("Account,Value\n1001,900000\n1003,500000", t, { schedules: [ONE] })), { 1001: 2250, 1003: 1250 }, "one rate for everyone: nothing depends on it"); const c = check("Account,Value,Fee\n1001,900000,2025\n1003,500000,1250", t); assert.equal(c.bad.length, 0); assert.ok(c.loose.some((x) => x.id === "1001" && x.cause === "unread"));
});

test("4. the smallest fee counts relatives in another billing group, and waits when one can't be read", () => {
  const t = "Account,Household,Billing group\nA,Smith,Quarterly\nB,Smith,Monthly\n"; assert.deepEqual(fees(bill("Account,Value\nA,100000\nB,900000", t, { minimum: 5000, group: "Quarterly" })), { A: 250 });
  assert.deepEqual(fees(bill("Account,Value\nA,100000\nB,200000", t, { minimum: 5000, group: "Quarterly" })), { A: 416.67 }, "the two pay $3,000 together, so each pays its share of $5,000");
  const b = bill("Account,Value\nA,100000\nB,900000\nC,500000", "Account,Household,Closed\nA,Smith,\nB,Smith,pending\nC,,", { minimum: 5000 }); assert.deepEqual(fees(b), { C: 1250 }); assert.match(says(b), /A: Not billed\. The smallest fee may apply, but its family includes B/); assert.equal(check("Account,Value,Fee\nA,100000,250\nB,900000,2250\nC,500000,1250", "Account,Household,Closed\nA,Smith,\nB,Smith,pending\nC,,", { minimum: 5000 }).bad.length, 0);
});

// the file box, with a page made of plain objects
function box(files, join) {
  let on, panel; const make = (rows) => rows, wb = X.utils.book_new(); files.forEach(([name, rows, hidden]) => { X.utils.book_append_sheet(wb, X.utils.aoa_to_sheet(make(rows)), name); if (hidden) { wb.Workbook = wb.Workbook || { Sheets: [] }; } }); wb.Workbook = { Sheets: files.map(([name, , hidden]) => ({ name, Hidden: hidden ? 1 : 0 })) };
  const buf = X.write(wb, { type: "array", bookType: "xlsx" }), root = { XLSX: X }, det = { open: false }, el = { innerHTML: "", hidden: true, querySelector: () => det }, msg = {}; new Function("window", "OGIngest", "OGProof", "OGGrid", "OGSeal", "XLSX", "document", "OGForm", read("fileslot.js"))(root, I, P, { panel: (e, g, c, extra, onExtra) => { panel = { g, extra, onExtra }; } }, { sha256: async () => "f".repeat(64) }, X, {}, { remover: () => () => {}, plain: (e) => e.message });
  const s = root.OGFile.slot({ input: { addEventListener: (_, f) => (on = f) }, msg, panel: el, hint: "", use: (csv, o) => { const g = F.values(csv, o.map, "end"); return { g, n: g.rows.length }; }, size: (i) => i.n, told: (i) => `Read ${i.n} accounts.`, grid: (i) => i.g, changed: () => {}, join: join ? (l) => F.join("values", l, "end") : null });
  return { s, msg, go: async () => { on.call({ files: [{ name: "values.xlsx", arrayBuffer: async () => buf }] }); for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 1)); return panel; } };
}
test("5. hidden sheets are ignored, and with several sheets that fit nothing is read until the person says which", async () => {
  const H = ["Account", "Value"], a = box([["Q3 2026", [H, ["A1", 5], ["A2", 6]]], ["Q2 2026 old", [H, ["A1", 1], ["A2", 2], ["A3", 3]], true]], true); await a.go(); assert.ok(a.s.ready()); assert.match(a.s.csv, /A2,6/); assert.match(a.msg.textContent, /From the sheet \u201cQ3 2026\u201d\. We ignored the hidden sheet \u201cQ2 2026 old\u201d/);
  const b = box([["Schwab", [H, ["S1", 5], ["S2", 6]]], ["Fidelity", [H, ["F1", 7]]], ["Notes", [["Call Pat"]]]], true), p = await b.go(); assert.ok(!b.s.ready() && b.s.pending); assert.match(b.msg.textContent, /2 sheets that fit: \u201cSchwab\u201d and \u201cFidelity\u201d/); assert.deepEqual(p.extra[0].options.map((o) => o[0]), ["?", "Schwab", "Fidelity", "*"]);
  p.onExtra("sheet", "*"); assert.ok(b.s.ready() && !b.s.pending); assert.equal(F.accounts(F.values(b.s.csv, b.s.opts.map, "end")).list.length, 3); p.onExtra("sheet", "Fidelity"); assert.match(b.s.csv, /F1,7/); assert.ok(!/S1/.test(b.s.csv));
  assert.match(read("feepage.js"), /if\(S\[k\[0\]\]\.pending\) bad\(/); for (const f of ["fact-sheet.html", "track-record-check.html"]) assert.match(read(f), /if\(ret\.pending\) bad\(/);
});

test("6. of two columns that differ in their date, the one for this period is used, or the file is refused", () => {
  for (const h of ["6/30/2026 Value,9/30/2026 Value", "Q2 Value,Q3 Value", "Q2 2026 Value,Q3 2026 Value", "2Q26 Value,3Q26 Value", "Jun 2026 Value,Sep 2026 Value"]) assert.equal(fees(bill(`Account,${h}\nA,100000,200000`, null)).A, 500, h); assert.equal(fees(bill("Account,9/30/2026 Value,6/30/2026 Value\nA,200000,100000", null)).A, 500);
  assert.equal(fees(bill(",,Q2 2026,,Q3 2026,\nAccount,Name,Value,Fee,Value,Fee\nA,x,90000,225,100000,250", null)).A, 250); const e = stops(() => bill("Account,Q1 Value,Q2 Value\nA,1,2", null), /none is for about Sep 30, 2026/); assert.ok(e.ask && e.grid.map.value === -1); assert.match(says(bill("Account,6/30/2026 Value\nA,100000", null)), /The column \u201c6\/30\/2026 Value\u201d is for Jun 30, 2026, but these bills need the value for about Sep 30, 2026/);
  assert.equal(check("Account,Value,Q2 Fee,Q3 Fee\nA,100000,240,250", null).bad.length, 0); assert.equal(says(bill("Account,Market Value\nA,100000", null)), "", "the month in \u201cMarket\u201d is not March");
});

test("7. total and managed value: the person chooses, and an empty billable column is not passed over", () => {
  const f = "Account Number,Total Value,Managed Value\n1001,900000,400000\n1002,500000,500000\n", e = stops(() => bill(f, null, { schedules: [ONE] }), /more than one value for each account: \u201cTotal Value\u201d and \u201cManaged Value\u201d/); assert.ok(e.ask); assert.equal(fees(bill(f, null, { schedules: [ONE], maps: { billing: { value: 2 } } }))["1001"], 1000); stops(() => bill("Account,Total Value,Billable Value\nA,500000,", null), /\u201cBillable Value\u201d is empty/);
  assert.equal(fees(bill("Account,Market Value,Billable Value\nA,500000,400000", null)).A, 1000); assert.equal(fees(bill("Account,Value,Total Value\nA,500000,500000", null)).A, 1250, "two columns that agree need no question"); assert.equal(fees(bill("Account,Beginning Market Value,Net Flows,Ending Market Value,Average Daily Balance\nA,1,0,500000,3", null)).A, 1250);
  const wb = X.utils.book_new(), ws = X.utils.aoa_to_sheet([["Account", "Value"], ["A", 1]]); ws.B2 = { t: "z", f: "1+1" }; X.utils.book_append_sheet(wb, ws, "S"); assert.equal(I.readWorkbook(X, wb, false).all[0].stale, 1);
});

test("8. minimum, maximum, billable and status columns are followed, notes that say not to bill are heeded, and nothing is dropped in silence", () => {
  const b = bill("Account,Value,Status\n1001,100000,Closed\n1002,100000,Active\n1003,100000,Active\n1004,9000000,Active\n1005,100000,Active\n", "Account,Agreed rate,Billable?,Minimum annual fee,Maximum annual fee,Notes,Branch\n1001,1%,Yes,,,,N\n1002,1%,No,,,Do not bill - employee,N\n1003,1%,Yes,4000,,,N\n1004,1%,Yes,,25000,,N\n1005,1%,,,,Do not bill - employee,N\n"); assert.deepEqual(fees(b), { 1002: 0, 1003: 1000, 1004: 6250 }); assert.match(says(b), /1001: Not billed\. Its status is \u201cClosed\u201d, but there is no closing date/); assert.match(says(b), /1005: Not billed\. Your file has a note, \u201cNotes: Do not bill - employee\u201d/); assert.ok(b.r.notes.some((n) => /didn\u2019t use: \u201cNotes\u201d and \u201cBranch\u201d/.test(n)));
  const c = check("Account,Value,Fee\n1002,100000,250\n1004,9000000,22500", "Account,Agreed rate,Billable?,Maximum annual fee\n1002,1%,No,\n1004,1%,Yes,25000"); assert.deepEqual(c.bad.map((x) => [x.id, x.cause, x.diff]), [["1004", "maximum", 16250], ["1002", "nobill", 250]]);
  const odd = "Account,Agreed rate,Fee credit\nA,1%,50\n", e = stops(() => bill("Account,Value\nA,1", odd), /change what a client pays, and we didn\u2019t use it: \u201cFee credit\u201d/); assert.ok(e.ask && e.grid.control.length === 1); assert.equal(fees(bill("Account,Value\nA,100000", odd, { maps: { terms: { ok: "Fee credit|" } } })).A, 250);
  assert.match(said(b), /Taken off to stay at the largest fee -\$16,250\.00/); assert.equal(bill("Account,Value,Advisor,Branch\nA,100000,Pat,N", null).problems.length, 0, "ordinary extra columns raise no question");
});

test("9. a number broken by its own commas stops the run", () => {
  stops(() => bill("Account,Value\n10002345,1,250,000.50\n10003456,900000", null), /Line 2 of the account values file, for 10002345, has more entries than it should/); stops(() => bill("Account,Value,Notes,Status\n10002345,1,250,000.50\n10003456,900000,,", null), /Line 2/); assert.equal(fees(bill('Account,Value\n10002345,"1,250,000.50",\n', null))["10002345"], 3000);
});

test("10. the same days again need a tick; an old file and a skipped period are pointed out", () => {
  const v = "Account,Value\nA,100000\nB,200000", one = bill(v, null), old = kept(one), Q4 = { from: "2026-10-01", to: "2026-12-31", previous: old }; stops(() => bill(v, null, { previous: old }), /already has a run for Jul 1, 2026 to Sep 30, 2026.*This replaces the earlier run/); const again = bill(v, null, { previous: old, replaces: true }); assert.match(says(again), /^Billed before: This run replaces the one/); assert.ok(kept(again).runs[0].replaced);
  assert.match(says(bill(v, null, Q4)), /All 2 accounts have exactly the same value as in your last run/); const v1 = { ...old, v: 1, accounts: Object.fromEntries(Object.entries(old.accounts).map(([k, x]) => [k, x.slice(0, 4)])) }; delete v1.runs; assert.match(says(bill(v, null, { ...Q4, previous: v1 })), /exactly the same value/, "and with a record saved before this version");
  assert.match(says(bill("Account,Value\nA,1\nB,2", null, { from: "2027-01-01", to: "2027-03-31", previous: old })), /Days not billed: .*nothing here covers Oct 1, 2026 to Dec 31, 2026/); assert.equal(says(bill("Account,Value\nA,100001\nB,200001", null, Q4)), ""); for (const w of ['id="replaces"', 'id="againBox"']) assert.ok(read("fee-billing.html").includes(w));
});

test("11. an account on two rows is never added up or halved in silence", () => {
  const more = "\nB,1\nC,2\nD,3"; let b = bill("Account,Value\nA,480000.25\nA,481000" + more, null); assert.ok(!("A" in fees(b))); assert.match(says(b), /A: Not billed\. It is on 2 rows with different values, \$480,000\.25 and \$481,000\.00/); b = bill("Account,Value\nA,480000\nA,480000" + more, null); assert.equal(fees(b).A, 1200); assert.match(says(b), /A: It is on 2 rows with the same value, \$480,000\.00\. We counted it once/);
  b = bill("Account,Sleeve,Value\nA,Growth,250000\nA,Income,250000" + more.replace(/,/g, ",x,"), null); assert.equal(fees(b).A, 1250); assert.equal(says(b), ""); assert.ok(b.r.notes.some((n) => /added them together: A\./.test(n)));
});

test("12. two agreement rows that disagree are refused, and two that agree count once", () => {
  const v = "Account,Value\n1001,100000\n1002,100000"; let b = bill(v, "Account,Agreed rate,Household,Excluded\n1001,1%,A,\n1002,1%,B,10000\n1002,1%,B,20000"); assert.deepEqual(fees(b), { 1001: 250 }); assert.match(says(b), /1002: Not billed\. It is on more than one row of your agreements list, and they don\u2019t agree under \u201cExcluded\u201d: \$10,000\.00 and \$20,000\.00/);
  assert.match(says(bill(v, "Account,Agreed rate,Household\n1001,1%,\n1002,1%,B\n1002,1%,C")), /under \u201cHousehold\u201d: B and C/); assert.deepEqual(fees(bill(v, "Account,Agreed rate,Excluded\n1001,1%,\n1002,1%,10000\n1002,1%,10000")), { 1001: 250, 1002: 225 });
});

test("13. impossible dates are refused, and Excel day numbers are read as dates", () => {
  for (const d of ["02/30/2026", "09/31/2026", "2026-02-30", "31-Apr-2026"]) assert.ok(Number.isNaN(I.parseDay(d, false)), d); assert.equal(I.parseDay("2024-02-29"), Date.UTC(2024, 1, 29)); const v = "Account,Value\nA,100000\nB,100000\nC,100000"; assert.match(says(bill(v, "Account,Agreed rate,Closed\nA,1%,02/30/2026\nB,1%,\nC,1%,8/31/2026")), /A: Not billed\. We couldn\u2019t read \u201c02\/30\/2026\u201d under Closed/);
  near(fees(bill("Account,Value,Opened\nA,100000,46249\nB,100000,44000", null)).A, 250 * 47 / 92);
});

test("14. a closed or future account that still holds money is pointed out", () => {
  const b = bill("Account,Value\nA,100000\nB,100000\nC,50000", "Account,Agreed rate,Opened,Closed\nA,1%,,2026-05-31\nB,1%,2026-10-15,\nC,1%,,"); assert.deepEqual(fees(b), { A: 0, B: 0, C: 125 }); assert.match(says(b), /A: It closed on 2026-05-31, before this period.*still shows \$100,000\.00/); assert.match(says(b), /B: It opens on 2026-10-15, after this period/);
});

test("15. an average made from part of the period, or from a value on one day, is questioned", () => {
  const day = (n) => new Date(Date.UTC(2026, 6, n)).toISOString().slice(0, 10), rows = (n) => "Account,Date,Value\n" + Array.from({ length: n }, (_, i) => `A,${day(i + 1)},100000`).join("\n"), x = { basis: "average" }; assert.match(says(bill(rows(20), null, x)), /A: Its average comes from 20 dates, 2026-07-01 to 2026-07-20/); assert.equal(says(bill(rows(92), null, x)), ""); assert.equal(says(bill("Account,Date,Value\nA,2026-07-31,1\nA,2026-08-31,2\nA,2026-09-30,3", null, x)), "");
  stops(() => bill("Account,Ending value\nA,100000", null, x), /bill on the average balance, but \u201cEnding value\u201d looks like the value on one day/); assert.equal(fees(bill("Account,Average balance\nA,100000", null, x)).A, 250);
});

test("16. names keep their accents, whichever alphabet the file was saved in", () => {
  const s = "Account,Name\nA,Jos\u00e9 Mu\u00f1oz"; assert.equal(I.decode(Buffer.from(s, "latin1")), s); assert.equal(I.decode(Buffer.from("\ufeff" + s, "utf8")), s); assert.equal(I.decode(Buffer.from("\ufeff" + s, "utf16le")), s); assert.equal(I.decode(Buffer.from(s, "utf16le")), s); assert.ok(!/new TextDecoder\(\)/.test(read("fileslot.js")));
});

test("17. a row of data is not taken for the headings", () => {
  const f = '"Account Number","Account Name","Symbol","Description","Quantity","Price","Market Value","Security Type"\n10002345,"Smith Managed Account",AAPL,"APPLE INC",100,"$12.00","$500,000.00","Equity"\n10002345,"Smith Managed Account",SWVXX,"SCHWAB VALUE ADVANTAGE MONEY","--","--","$107,569.01","Cash and Money Market"\n10003456,"Lee Roth",AAPL,"APPLE INC",100,"$12.00","$200,000.00","Equity"\n';
  assert.deepEqual(fees(bill(f, null)), { 10002345: 1518.92, 10003456: 500 });
});

test("18. a rate far above normal is pointed out, and 0.04 is not guessed", () => {
  const v = "Account,Value\nA,100000\nB,100000\nC,100000", b = bill(v, "Account,Agreed rate\nA,0.04\nB,5\nC,1"); assert.deepEqual(fees(b), { B: 1250, C: 250 }); assert.match(says(b), /A: Not billed\. Its entry under \u201cAgreed rate\u201d, 0\.04, could mean 4% or 0\.04%/); assert.match(says(b), /B: Its agreed rate is 5\.00% a year, far above what most clients pay/); assert.deepEqual(check("Account,Value,Fee\nB,100000,1250", "Account,Agreed rate\nB,5").loose.map((x) => x.cause), ["high"]);
});

test("19. a rate that changes during the quarter is billed by the day, as the fee check counts it", () => {
  const t = "Account,Agreed rate,Effective\nA,1%,2020-01-01\nA,0.8%,2026-08-15\n", b = bill("Account,Value\nA,1000000", t); near(fees(b).A, 2244.57); assert.match(says(b), /A: Its terms, or its family\u2019s, change on Aug 15, 2026\. We charged the days before and after each at their own terms/); assert.match(said(b), /Jul 1 to Aug 14: \$1,000,000\.00 at 1\.00% \u00d7 45 \u00f7 92 days \$1,222\.83 Aug 15 to Sep 30: \$1,000,000\.00 at 0\.80% \u00d7 47 \u00f7 92 days \$1,021\.74/); assert.equal(check("Account,Value,Fee\nA,1000000,2244.57", t).bad.length, 0);
});

test("20. another currency is not billed as dollars", () => {
  const b = bill('Account,Value\nA,EUR 480000\nB,\u00a3500000\nC,"$1,000"\nD,2000 USD', null); assert.deepEqual(fees(b), { C: 2.5, D: 5 }); assert.match(says(b), /A: Not billed\. Its entry under Value, \u201cEUR 480000\u201d, isn\u2019t in US dollars/); assert.match(says(b), /B: Not billed/);
});

test("21. account numbers keep their first zero, and one that seems to have lost it is pointed out", () => {
  const ws = X.utils.aoa_to_sheet([["Account", "Value"], [1234567, 5]]); ws.A2.z = "00000000"; const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, "S"); assert.match(I.readWorkbook(X, X.read(X.write(wb, { type: "buffer", bookType: "xlsx" }), { type: "buffer", cellNF: true }), false).all[0].csv, /01234567,5/);
  const html = X.read("<table><tr><td>Account</td><td>Value</td></tr><tr><td>01234567</td><td>$5.00</td></tr></table>", { type: "string", raw: true }); assert.match(I.readWorkbook(X, html, false).all[0].csv, /01234567/); assert.match(read("fileslot.js"), /raw: true/); assert.equal(I.sniff(Buffer.from("Account,Value\n01234567,5")), "text", "a CSV named .xls is read as the text it is");
  assert.match(says(bill("Account,Value\n1234567,5\n10002345,5\n10003456,5\n10004567,5", null)), /1234567: Its number has 7 digits, but most have 8/); assert.equal(I.sniff(Buffer.from("%PDF-1.7")), "pdf"); assert.equal(I.sniff(X.write(wb, { type: "buffer", bookType: "xlsx" })), "book");
});

test("22. the backtest check goes by the rows a year in the file, not by 252", () => {
  let v = 100, i = 0; const rows = []; for (let t = Date.UTC(2020, 11, 31); t <= Date.UTC(2025, 11, 31); t += 864e5) { const w = new Date(t).getUTCDay(); if (w % 6 === 0) continue; if (i++) v *= 1 + 0.000433 + (i % 2 ? 0.004 : -0.004); rows.push(new Date(t).toISOString().slice(0, 10) + "," + v.toFixed(6)); }
  const p = P.build({ holdings: "Date,A\n2020-12-31,1\n", market: "Date,A\n" + rows.join("\n"), dateMeans: "close", cost: 0, fee: 0, trials: 1 }), years = 5; assert.ok(Math.abs(p.stats.next.annual - (Math.pow(v / 100, 1 / years) - 1)) < 0.0005, p.stats.next.annual + " vs " + (Math.pow(v / 100, 1 / years) - 1)); assert.ok(p.perYear > 260 && p.perYear < 262);
});

test("23. the fact sheet says every account is included only when the firm has said so", () => {
  const f = "Month,Account,Value,Flow\n" + Array.from({ length: 24 }, (_, i) => ["A", "B"].map((a) => `${new Date(Date.UTC(2024, 9 + i + 1, 0)).toISOString().slice(0, 10)},${a},${(1000 * 1.01 ** i).toFixed(2)},0`).join("\n")).join("\n"), go = (cover, left) => O.build({ returns: f, today: "2026-12-24", asOf: "2026-09-30", firm: "F", strategy: "Core", about: "x", risks: "y", dividends: "yes", fee: 0.01, cover, left }), words = (s) => O.preview(s, "").join(" ").replace(/<[^>]+>/g, " ");
  assert.ok(go("").findings.some((x) => x.id === "cover" && x.level === "fix")); assert.ok(!/very account/.test(words(go("")).replace(/[^a-z ]/gi, ""))); assert.ok(!go("all").findings.some((x) => x.id === "cover")); assert.match(words(go("all")).replace(/\s+/g, " "), /Every account in this strategy is included/); assert.ok(!/coverBox'\)\.hidden=!!e\.accounts/.test(read("fact-sheet.html")));
});

test("24. a retirement account that pays another account's fee is flagged", () => {
  const t = "Account,Agreed rate,Account that pays\n1001,1%,\n1002,1%,1001\n1003,1%,\n"; assert.match(says(bill("Account,Account type,Value\n1001,Roth IRA,100000\n1002,Taxable,50000\n1003,Taxable,1", t)), /1002: Its fee is paid by account 1001, which looks like a retirement account.*prohibited transaction/); assert.equal(says(bill("Account,Account type,Value\n1001,Joint,100000\n1002,Rollover IRA,50000\n1003,Taxable,1", t)), ""); assert.ok(bill("Account,Value\n1001,100000\n1002,50000\n1003,1", t).r.notes.some((n) => /don\u2019t say what type of account 1001 is/.test(n)));
});

test("25 to 34: the smaller ones", () => {
  assert.match(says(bill("Account,Value\nA,-5000\nB,100000", null)), /A: Its value is below zero, -\$5,000\.00/); assert.match(says(bill("Account,Value\nA,100000", null, { to: "2026-09-26" })), /Your dates: They cover 88 days, 4 days short of a full quarter/); assert.equal(says(bill("Account,Value\nA,100000", null, { from: "2026-08-15", to: "2026-11-14" })), "", "a quarter can start on any day");
  { const d = ["Account,Value\nA,100000\nB,100000", "Account,Discount\nA,10\nB,0.1"]; assert.throws(() => bill(...d), /Does \u201c0\.1\u201d under \u201cDiscount\u201d come off the yearly rate, or off the fee\?/); } const a = F.agreed("Account,Agreed rate,Effective\nA,1%,2020-01-01\nA,0.8%,2026-08-15", null, [], Date.parse(base.from), Date.parse(base.to)).a.list; assert.equal(a.length, 1); assert.ok(!a[0].issue);
  const one = bill("Account,Value\nA,100000", null, { flows: "Account,Date,Amount\nA,2026-08-15,-5000" }); assert.ok(one.r.notes.some((n) => /^1 deposit or withdrawal in the period was adjusted/.test(n))); assert.ok(!/Differences of/.test(B.reportHtml(one, M)));
  const r = check("Account,Value,Fee\nA,100000,500", null), L = F.letters(r, { firm: "F" }, 0, "2026-10-05"); assert.match(L, /for July 1, 2026 to September 30, 2026/); assert.ok(!/on screen/.test(F.reportHtml(r, M)) && /would break its seal/.test(F.reportHtml(r, M)) && !/on screen before/.test(read("feeyear.js"))); assert.match(read("feepage.js"), /also count toward the steps of your main schedule/);
  assert.match(says(bill("Account,Value\nA,100000\nB,", null, { extras: "Account,Description,Amount\nB,Plan,1500" })), /that account wasn\u2019t billed in this run, so the charge isn\u2019t on a bill/); assert.ok(check("Account,Value,Fee\nA,100000,250\nB,,5", null, { flows: "Account,Date,Amount\nB,2026-08-01,5" }).notes.some((n) => /^These accounts in the deposits file weren\u2019t checked, because we couldn\u2019t work out their fee: B\./.test(n)));
});

test("day counts: actual/actual and 30/360, by hand, and the bill's lines give the same answer", () => {
  const v = "Account,Value\nA,1000000", t = "Account,Agreed rate,Opened\nA,1%,", go = (days, from, to, x = "") => bill(v, t + x, { days, from, to }), q1 = ["2028-01-01", "2028-03-31"]; near(fees(go("actual", ...q1)).A, 10000 * 91 / 366); near(fees(go("365", ...q1)).A, 10000 * 91 / 365); near(fees(go("30/360", ...q1)).A, 2500); near(fees(go("30/360", ...q1, "2028-02-16")).A, 10000 * 45 / 360); near(fees(go("actual", "2027-11-01", "2028-01-31")).A, 10000 * (61 / 365 + 31 / 366));
  assert.match(said(go("30/360", ...q1, "2028-02-16")), /value charged on \u00d7 yearly rate \u00d7 days \u00f7 360\..*Every month counts as 30 days/); for (const f of ["fee-billing.html", "fee-check.html", "fee-year.html"]) for (const d of ["actual", "30/360"]) assert.ok(read(f).includes(`<option value="${d}">`), f);
});

test("one PDF for each client, account numbers hidden if asked, and who prepared and approved it", () => {
  const Z = require("../zip.js"), b = bill("Account,Value\n10002345,100000\n10003456,200000\n10004567,300000", "Account,Household,Account that pays\n10002345,Lee,\n10003456,Lee,10002345\n10004567,,\n"), z = Buffer.from(B.zip(b, { ...M, mask: true })), names = [...z.toString("latin1").matchAll(/PK\x01\x02.{42}([^%]*?\.pdf)/gs)].map((m) => m[1]); assert.deepEqual(names, ["Lee - 2026-09-30.pdf", "Account ...4567 - 2026-09-30.pdf"]);
  const hid = said(b, { ...M, mask: true }); assert.ok(!/1000\d{4}/.test(hid) && /will be taken from account \.\.\.2345/.test(hid)); assert.match(said(b), /10002345/); assert.match(B.reportHtml(b, { ...M, by: "Pat", approved: "Sam" }), /Prepared 2026-10-01 by Pat &middot; Approved by Sam/); assert.match(B.reportHtml(b, M), /Not yet approved/);
  const two = Buffer.from(Z.make([{ name: "a.txt", data: "h\u00e9" }, { name: "a.txt", data: new Uint8Array([1, 2]) }])); assert.ok(two.includes("a (2).txt")); assert.equal(two.readUInt32LE(14), crc(Buffer.from("h\u00e9")));
});
function crc(b) { let c = ~0; for (const x of b) { c ^= x; for (let k = 0; k < 8; k++) c = c & 1 ? (c >>> 1) ^ 0xedb88320 : c >>> 1; } return ~c >>> 0; }

test("a schedule can have as many lines as it needs", () => {
  const n = 14, T = Array.from({ length: n }, (_, i) => ({ upTo: i === n - 1 ? Infinity : (i + 1) * 1e5, rate: (20 - i) / 1000 })), fee = T.reduce((s, t, i) => s + Math.max(0, Math.min(1.35e6, t.upTo) - i * 1e5) * t.rate, 0) / 4; near(fees(bill("Account,Value\nA,1350000", null, { schedules: [{ method: "tiered", tiers: T }] })).A, fee); assert.match(read("feepage.js"), /data-line>Add a line/); assert.ok(!/i<LINES;i\+\+/.test(read("feepage.js")));
});

test("billed in advance: last period's bill plus the next bill's corrections is the schedule day by day, for whole families", () => {
  let seed = 5; const R = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296, ri = (a, b) => a + Math.floor(R() * (b - a + 1)), iso = (n) => new Date(Date.UTC(2026, 6, 1) + n * 864e5).toISOString().slice(0, 10), yr = (v) => S.tiers.reduce((s, t, i) => s + Math.max(0, Math.min(v, t.upTo) - (i ? S.tiers[i - 1].upTo : 0)) * t.rate, 0); let moved = 0;
  for (let f = 0; f < 150; f++) {
    const acc = Array.from({ length: ri(2, 6) }, (_, i) => ({ id: "K" + i, h: R() < 0.6 ? "H" : "", v: ri(3e5, 15e5), fl: Array.from({ length: ri(0, 2) }, () => ({ d: ri(0, 91), v: ri(-250000, 1500000) })) })), t = "Account,Household\n" + acc.map((a) => a.id + "," + a.h).join("\n"), x = { basis: "start", carry: false }, fl = acc.flatMap((a) => a.fl.map((m) => [a.id, iso(m.d), m.v].join(","))), on = (a, d) => Math.max(0, a.v + a.fl.filter((m) => m.d < d).reduce((s, m) => s + m.v, 0));
    const one = bill("Account,Value\n" + acc.map((a) => a.id + "," + a.v).join("\n"), t, x), two = bill("Account,Value\n" + acc.map((a) => a.id + "," + (on(a, 99) + 1)).join("\n"), t, { ...x, from: "2026-10-01", to: "2026-12-31", previous: kept(one), flows: fl.length ? "Account,Date,Amount\n" + fl.join("\n") : null }), q = {}; two.bills.forEach((b) => b.adj.forEach((d) => (q[d.id] = (q[d.id] || 0) + d.amount)));
    for (const a of acc) { let want = 0; for (let d = 0; d < 92; d++) { const tot = (a.h ? acc.filter((z) => z.h) : [a]).reduce((s, z) => s + on(z, d), 0); want += tot ? yr(tot) * on(a, d) / tot / 92 / 4 : 0; } if (q[a.id]) moved++; assert.ok(Math.abs(fees(one)[a.id] + (q[a.id] || 0) - want) < 0.0151, `${f} ${a.id}`); }
  } assert.ok(moved > 200, moved);
});

test("records saved before this version still open, for billing, the check and the year", () => {
  const b = bill("Account,Value\nA,100000", "Account,Agreed rate\nA,1%"), html = B.reportHtml(b, M), old = html.replace('"v":2', '"v":1'); assert.notEqual(old, html); const s = F.readSnapshot(old); assert.equal(s.settings.ppy, 4); const next = bill("Account,Value\nA,100001", s.terms, { previous: s, from: "2026-10-01", to: "2026-12-31", maps: { terms: s.termsMap } }); assert.equal(fees(next).A, 250); assert.throws(() => F.readSnapshot(html.replace('"v":2', '"v":3')));
  const y = Y.test(Y.sample("2026-12-25")), h = Y.reportHtml(y, { firm: "F", prepared: "2026-12-25", full: true, files: [] }); assert.equal(Y.readSnapshot(h.replace('"v":2', '"v":1')).periods.length, 4);
});

test("35. rows hidden in Excel are read, and the person is told", async () => {
  const H = ["Account", "Value"], root = { XLSX: X }; new Function("window", "OGIngest", "OGProof", "OGGrid", "OGSeal", "XLSX", "document", "OGForm", read("fileslot.js"))(root, I, P, { panel() {} }, { sha256: async () => "h" }, X, {}, { remover: () => () => {}, plain: (e) => e.message });
  const file = (hide) => { const ws = X.utils.aoa_to_sheet([H, ["A1", 5], ["A2", 6], ["A3", 7], [null, null]]); ws["!rows"] = []; hide.forEach((i) => { ws["!rows"][i] = { hidden: true }; }); const wb = X.utils.book_new(); X.utils.book_append_sheet(wb, ws, "Q3"); return { name: "v.xlsx", arrayBuffer: async () => X.write(wb, { type: "array", bookType: "xlsx" }) }; };
  const r = async (h) => { const l = await root.OGFile.sheets(file(h), () => true); assert.match(l[0].csv, /A2,6/); return root.OGFile.tucked(l); };
  assert.equal(await r([]), ""); assert.equal(await r([4]), "", "an empty hidden row is nothing"); assert.equal(await r([2]), " We also read 1 row that is hidden in Excel. Delete it from the file if it doesn\u2019t belong."); assert.match(await r([2, 3]), /2 rows that are hidden in Excel\. Delete them/);
});

test("36. a relative that opened during the period counts on the days it is open, or for all of it if the agreements say so, and the record says which", () => {
  const t = "Account,Household,Opened\nA,Lee,\nB,Lee,2026-08-15\nC,,2026-08-15\n", v = (a, b) => `Account,Value\nA,${a}\nB,${b}\nC,500000\n`, all = { openDays: "all" }, notes = (b) => b.r.notes.join("\n");
  // A: 45 days alone, 2,250.00 x 45/92 = 1,100.54, and 47 days with B, 2,050.00 x 47/92 = 1,047.28
  const d = bill(v(900000, 900000), t); assert.deepEqual(fees(d), { A: 2147.83, B: 1047.28, C: 638.59 }); assert.match(notes(d), /only on the days it is open: B\. That changes 1 fee: A, \$2,147\.83 and not \$2,050\.00/); assert.equal(says(d), "");
  const w = bill(v(900000, 900000), t, all); assert.deepEqual(fees(w), { A: 2050, B: 1047.28, C: 638.59 }); assert.match(says(w), /B: It was open for only part of the period\. We counted its value in its family\u2019s total/); assert.doesNotMatch(says(w), /C: It was open/);
  for (const x of [{}, all]) { const low = bill(v(100000, 100000), t, x), one = bill(v(900000, 900000), t, { ...x, schedules: [ONE] }); for (const b of [low, one]) { assert.doesNotMatch(says(b), /only part of the period/, "it changes nothing"); assert.doesNotMatch(notes(b), /counts toward its family/); } }
});
