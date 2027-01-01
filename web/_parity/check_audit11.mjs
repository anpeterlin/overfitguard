// The eleventh round: words such as hypothetical belong to the returns they stand beside; funds in one file are no trades; figures below the record; and files that must bring no note at all.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { auditPage } from "./auditpage.mjs";

const need = createRequire(import.meta.url), I = need("../ingest.js"), T = need("../trackrecord.js"), S = need("../factsheet.js");
const p = await auditPage(), N = 95, pct = (x) => x.toFixed(2) + "%";
const R = Array.from({ length: N }, (_, i) => +(0.7 + 1.9 * Math.sin(i * 1.7) + 0.6 * Math.cos(i * 0.61)).toFixed(2)), B = R.map((x, i) => +(x * 0.8 + 0.3 * Math.sin(i)).toFixed(2));
const day = (i) => new Date(Date.UTC(2019, i + 1, 0)).toISOString().slice(0, 10), none = () => { throw new Error("no question was due"); };
const reads = (r, l = R) => { assert.equal(r.err, ""); assert.ok(r.shown, "a result"); assert.deepEqual(r.values.map((x) => +(x * 100).toFixed(2)), l); };
const signed = (r) => { assert.ok(r.signed && r.signed.attestation, r.why || r.banner || JSON.stringify(r.signed)); return r.signed.attestation.asserted.submitted.text; };
const choose = (...names) => { const l = [...names]; return (q) => { if (q.kind === "flows") return "flowsNone"; const n = l.shift(), o = q.options.find((x) => x.name === n || x.id === n || x.text === n); assert.ok(o, `“${n}” among ${q.options.map((x) => x.name || x.text || x.id).join(" | ")}`); return o.id; }; };
const list = (head, f = () => "", l = R) => [`Date,Net Return${head ? "," + head : ""}`, ...l.map((x, i) => `${day(i)},${pct(x)}${head ? "," + f(i) : ""}`)], file = (...rows) => rows.flat().join("\n") + "\n";
const SIXTY = "beside 60 returns, from January 2019 to December 2023.", about = (text) => text.filter((x) => /stands|says: |mark beside|” says/.test(x)).join(" ");
const MON = "Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct,Nov,Dec", years = (l, from = 2019, name = (y) => y) => Array.from({ length: Math.ceil(l.length / 12) }, (_, k) => `${name(from + k)},` + Array.from({ length: 12 }, (_, m) => (l[k * 12 + m] === undefined ? "" : pct(l[k * 12 + m]))).join(","));

test("a column that says which returns are backtested is stated with its dates, whatever it is called", async () => {
  for (const [head, a, b, says = a] of [["Status", "Backtest", "Live"], ["Data Source", "Simulated", "Actual"], ["Comments", "Hypothetical", "Actual"], ["Notes", "Backtested", ""], ["Live", "No", "Yes"], ["Hypothetical", "Yes", "No"], ["Backtest", "1", "0"], ["Type", "Model", "Live"], ["Actual/Hypothetical", "H", "A"]]) {
    const r = await p.go("status.csv", file(list(head, (i) => (i < 60 ? a : b))), none); reads(r); const want = `The column “${head}” says “${says}” ${SIXTY}`; assert.equal(about(signed(r)), want); assert.ok(r.read.includes(want), r.read);
  }
  const once = I.parseInput(file(list("Record", (i) => ({ 0: "Backtest", 60: "Live" })[i] || ""))); assert.equal(I.fileNotes(once.notes), `The column “Record” says “Backtest” ${SIXTY}`);
  const apart = I.parseInput(file(list("Status", (i) => (i % 2 ? "Live" : "Backtest")))); assert.equal(I.fileNotes(apart.notes), "The column “Status” says “Backtest” beside 48 returns between January 2019 and November 2026.");
  const code = I.parseInput(file(list("Flag", (i) => (i < 60 ? "H" : "")), "H = hypothetical")); assert.equal(I.fileNotes(code.notes), `The column “Flag” says “H” ${SIXTY} The file says: “H = hypothetical”.`);
  const blank = I.parseInput(file(list("Status", (i) => (i < 60 ? "" : "Live")))); assert.equal(I.fileNotes(blank.notes), "The column “Status” says “Live” beside 35 returns, from January 2024 to November 2026, and nothing beside the other 60.");
});

test("a title, a line between the rows and a mark are tied to the returns they stand above or beside", async () => {
  const all = "stands above 95 returns, from January 2019 to November 2026.", r = await p.go("title.csv", file("Simulated Strategy Returns,", list()), none); reads(r); assert.equal(about(signed(r)), `“Simulated Strategy Returns” ${all}`);
  assert.equal(I.fileNotes(I.parseInput(file(list().map((x) => x.replace("Net Return", "Paper Trading Return")))).notes), `“Paper Trading Return” ${all}`);
  const mid = list(); mid.splice(61, 0, "Live trading begins,"); const m = await p.go("mid.csv", file(mid), none); reads(m); assert.equal(about(signed(m)), "“Live trading begins” stands above 35 returns, from January 2024 to November 2026, and not above the other 60.");
  const star = I.parseInput(file(list().map((x, i) => (i && i < 61 ? x + "*" : x)), "* Hypothetical returns")); assert.equal(I.fileNotes(star.notes), `The file puts a mark ${SIXTY} The file says: “* Hypothetical returns”.`);
});

test("a part of the file that isn’t used says nothing about the record, on the page or in the report", async () => {
  const live = "Acme Growth - Live Performance (Net)", back = "Acme Growth - Hypothetical Backtest (Net)", two = await p.go("two.csv", file(live, `Year,${MON}`, years(R), "", back, `Year,${MON}`, years(B.slice(0, 72), 2013)), choose(live)); reads(two);
  const sec = list(); sec.splice(1, 0, "Hypothetical Backtest,", ...B.slice(0, 72).map((x, i) => `${new Date(Date.UTC(2013, i + 1, 0)).toISOString().slice(0, 10)},${pct(x)}`), "Live,"); const part = await p.go("sec.csv", file(sec), choose("Live")); reads(part);
  const cols = (head) => file(list(head, (i) => pct(B[i]))), a = await p.go("cols.csv", cols("Backtest Net Return"), choose("Net Return")), b = await p.go("cols2.csv", cols("Hypothetical 60/40 Benchmark"), choose("Net Return")); reads(a); reads(b);
  for (const r of [two, part, a, b]) { assert.equal(about(signed(r)), ""); assert.doesNotMatch(signed(r).join(" ").replace(/Not included: .*?\./, ""), /hypothetic|backtest/i); }
  assert.match(signed(part).join(" "), /Not included: “Hypothetical Backtest”/); const own = await p.go("sec.csv", file(sec), choose("Hypothetical Backtest")); assert.equal(about(signed(own)), "“Hypothetical Backtest” stands above 72 returns, from January 2013 to December 2018.");
});

const IDLE = ["The chart shows the growth of a hypothetical $10,000 investment made in January 2019.", "Returns shown are actual; no hypothetical or backtested performance is included.", "Hypothetical or simulated performance is not shown.", "Commercial paper and Treasury bills are held as cash.", "Does not include simulated, hypothetical or back-tested results.", "Growth of $10,000 (hypothetical)"];
test("a loose line is quoted and left to the person; the growth of a hypothetical $10,000 and a denial say nothing", async () => {
  for (const x of IDLE) for (const t of [file(list(), x), file(x, list()), file(`Net,${MON}`, years(R), x)]) assert.deepEqual(I.parseInput(t).notes, [], x);
  for (const x of ["Returns before 2024 are hypothetical, back-tested results.", "No fees were deducted from these hypothetical returns", "Returns are not live, but simulated"]) for (const t of [file(list(), x), file(`Net,${MON}`, years(R), x)]) assert.equal(I.fileNotes(I.parseInput(t).notes), `The file says: “${x}”. It may not be about these returns.`);
  const r = await p.go("foot.csv", file(list(), "Returns before 2024 are hypothetical, back-tested results."), none); reads(r); assert.match(r.read, /Your file says: “Returns before 2024 are hypothetical, back-tested results\.”\. Check whether it is about these returns\./); assert.match(signed(r).join(" "), /It may not be about these returns\./);
});

test("the server takes only notes it can word, and never cuts them in silence", async () => {
  const { checkSubmission } = await import("../../api/_lib/recompute.mjs"), r = I.parseInput(file(list("Status", (i) => (i < 60 ? "Backtest" : "Live")))), dates = I.datesFor(r, r.values), body = (notes) => ({ returns: r.values, dates, ppy: 12, period_start: dates[0], period_end: dates[94], read: { column: "Net Return", rows: null, unused: 0, from: "returns", units: "signed", notes } }), text = (notes) => checkSubmission(body(notes)).text.join(" ");
  assert.match(text(r.notes), /The column “Status” says “Backtest” beside 60 returns/); assert.match(text([{ at: "above", text: "Hypothetical", years: "2019 to 2022" }]), /“Hypothetical” stands above 2019 to 2022 in the table\./);
  for (const bad of [[{ ...r.notes[0], n: 9999 }], [{ ...r.notes[0], from: "once" }], [{ ...r.notes[0], of: "wins" }], [{ at: "above", text: "x" }], [{ at: "there", text: "x" }], Array(101).fill({ at: "line", text: "x" })]) assert.throws(() => text(bad), /what your file writes about its returns/);
});

const sheet = (returns, more = {}) => S.build({ firm: "F", strategy: "S", fee: 0.01, asOf: "2026-09-30", today: "2026-12-10", about: "x", minimum: "", risks: "x", notes: "", contact: "x", dividends: "yes", cover: "all", left: "", color: "#1f4e79", benchName: "Index", returns, ...more }), notes = (s) => s.findings.filter((f) => /notes|line/.test(f.id)).map((f) => [f.level, f.title, f.text]);
test("the fact sheet and the track record check call returns unreal only when the file says it of those returns", () => {
  const both = (more, f) => file(`Date,Gross,Net${more}`, R.map((x, i) => `${day(i)},${pct(x + 0.1)},${pct(x)}${more ? "," + f(i) : ""}`)), tables = (...x) => file("Gross of Fees", `Year,${MON}`, years(R.map((v) => v + 0.1)), "", "Net of Fees", `Year,${MON}`, years(R), "", ...x);
  for (const x of IDLE) { assert.deepEqual(notes(sheet(tables(x))), [], x); assert.deepEqual(T.aside(tables(x), T.read(tables(x)).grid), []); }
  const loose = notes(sheet(tables("Hypothetical performance has limits."))); assert.deepEqual(loose, [["check", "Your file says something about these returns", "Your file says: “Hypothetical performance has limits.”. Check whether it is about these returns."]]);
  const told = notes(sheet(both(",Status", (i) => (i < 60 ? "Backtest" : "Live")))); assert.deepEqual(told.map((x) => x.slice(0, 2)), [["fix", "Your file says some of these returns aren’t real"]]); assert.match(told[0][2], new RegExp(`The column “Status” says “Backtest” ${SIXTY.replace(".", "\\.")} These pages are for returns of real accounts`));
  const t = both(",Status", (i) => (i < 60 ? "Backtest" : "Live")), c = T.check({ returns: t, fee: 0.01, asOf: "2026-09-30", today: "2026-12-10", ad: { gross: { 1: 0.1 }, net: { 1: 0.09 } } }); assert.equal(c.findings.find((x) => x.id === "filenotes").level, "fix");
  const bench = file(`Year,${MON}`, years(B), "", "Growth of a hypothetical $10,000 investment is shown on page 2."), hypo = file("Hypothetical Blend", `Year,${MON}`, years(B)); assert.deepEqual(notes(sheet(both(""), { bench })), []); const h = notes(sheet(both(""), { bench: hypo })); assert.equal(h.length, 1); assert.equal(h[0][0], "check"); assert.doesNotMatch(h[0].join(" "), /aren’t real/);
  assert.deepEqual(notes(sheet(both(",Hypothetical 60/40 Benchmark", (i) => pct(B[i])))).map((x) => x[0]), ["check"]);
});
