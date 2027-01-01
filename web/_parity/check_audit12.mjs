// The twelfth round: a text beside a year speaks of that year only.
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
const MON = "Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct,Nov,Dec", years = (l, from = 2019, name = (y) => y) => Array.from({ length: Math.ceil(l.length / 12) }, (_, k) => `${name(from + k)},` + Array.from({ length: 12 }, (_, m) => (l[k * 12 + m] === undefined ? "" : pct(l[k * 12 + m]))).join(","));
const about = (text) => text.filter((x) => /stands|says: |mark beside|” says/.test(x)).join(" ");
/** A table of eight years with a column of text: f(year), before or after the months. */
const side = (head, f, after) => { const rows = years(R).map((l) => { const [y, ...m] = l.split(","); return after ? [y, ...m, f(+y)] : [y, f(+y), ...m]; }); return file((after ? ["Year", MON, head] : ["Year", head, MON]).join(","), rows.map((r) => r.join(","))); };
const first = (o) => (y) => o[y] || "";

test("a text beside a year says nothing about a year where nothing stands", async () => {
  const S36 = "beside 2019 to 2021 in the table. That is 36 returns, from January 2019 to December 2021.", kpmg = "“Audited by KPMG” stands beside 2019 to 2023 in the table. That is 60 returns, from January 2019 to December 2023. “Audited by EY” stands beside 2024 in the table. That is 12 returns, from January 2024 to December 2024.";
  for (const after of [false, true]) for (const [head, f, want] of [["Notes", (y) => (y < 2024 ? "Audited by KPMG" : y === 2024 ? "Audited by EY" : ""), kpmg], ["Status", (y) => (y < 2022 ? "Audited" : ""), `“Audited” stands ${S36}`], ["Notes", (y) => (y < 2022 ? "Hypothetical" : ""), `“Hypothetical” stands ${S36}`],
    ["Basis", first({ 2022: "Backtested" }), "“Backtested” stands beside 2022 in the table. That is 12 returns, from January 2022 to December 2022."], ["Basis", first({ 2019: "Backtest", 2022: "Live" }), "“Backtest” stands beside 2019 in the table. That is 12 returns, from January 2019 to December 2019. “Live” stands beside 2022 in the table. That is 12 returns, from January 2022 to December 2022."],
    ["Status", first({ 2019: "Audited" }), "“Audited” stands beside 2019, the first row of the table. That is 12 returns, from January 2019 to December 2019."], ["Status", first({ 2019: "Hypothetical" }), "“Hypothetical” stands beside 2019, the first row of the table. That is 12 returns, from January 2019 to December 2019."],
    ["Backtest", (y) => (y < 2022 ? "Yes" : "No"), `The column “Backtest” says “Yes” ${S36}`], ["Hypothetical", (y) => (y < 2022 ? "1" : "0"), `The column “Hypothetical” says “1” ${S36}`], ["Live", (y) => (y < 2022 ? "No" : "Yes"), `The column “Live” says “No” ${S36}`], ["Audited", (y) => (y < 2022 ? "TRUE" : "FALSE"), `The column “Audited” says “TRUE” ${S36}`], ["Backtest", () => "No", ""],
    ["Notes", first({ 2019: "Fund launched", 2023: "New benchmark" }), "“Fund launched” stands beside 2019 in the table. “New benchmark” stands beside 2023 in the table."]]) {
    const r = await p.go("side.csv", side(head, f, after), none); reads(r); const text = signed(r); assert.equal(about(text), want, head); if (want) assert.ok(r.read.includes(want), r.read); assert.doesNotMatch(text.join(" "), /in the rows/);
  }
  // The fact sheet and the track record check say the same.
  for (const [f, want] of [[(y) => (y < 2022 ? "Hypothetical" : ""), `“Hypothetical” stands ${S36}`], [(y) => (y < 2022 ? "Audited" : ""), ""]]) {
    const returns = "Net of fees\n" + side("Status", f), q = { asOf: "2026-09-30", today: "2026-12-10", fee: 0.01 }, l = [S.build({ ...q, returns, firm: "F", strategy: "S", about: "x", minimum: "", risks: "x", notes: "", contact: "x", dividends: "yes", cover: "all", left: "", color: "#1f4e79", benchName: "" }), T.check({ ...q, returns, ad: { gross: {}, net: { 1: 0.1 } } })];
    for (const c of l) { const t = c.findings.filter((x) => /aren’t real/.test(x.title)).map((x) => x.text).join(" "); if (want) assert.ok(t.includes(want), t); else assert.equal(t, ""); }
  }
});

test("texts beside the years still tell tables and rows apart", () => {
  const names = (t) => I.parseInput(t).choices.map((c) => c.name), y = (l, name, from) => years(l, from).map((x, i) => x.replace(",", `,${name(i)},`)), H = `Year,Name,${MON}`;
  assert.deepEqual(names(file(H, y(R, (i) => (i ? "" : "Fund A")), H, y(B, (i) => (i ? "" : "Fund B")))), ["Fund A", "Fund B"]); assert.deepEqual(names(file(H, y(R, (i) => (i ? "" : "Live"), 2019), H, y(B, (i) => (i ? "" : "Backtest"), 2011))), ["Live", "Backtest"]);
  const both = years(R).flatMap((x, i) => [x.replace(",", ",Net,Audited by " + (i < 4 ? "KPMG," : "EY,")), years(B)[i].replace(",", ",Gross,,")]), r = I.parseInput(file(`Year,Name,Notes,${MON}`, both), 0); assert.deepEqual(r.choices.map((c) => c.name), ["Net", "Gross"]);
  assert.equal(I.fileNotes(r.notes), "“Audited by KPMG” stands beside 2019 to 2022 in the table. That is 48 returns, from January 2019 to December 2022. “Audited by EY” stands beside 2023 to 2026 in the table. That is 47 returns, from January 2023 to November 2026.");
});

const AD = { asOf: "2026-09-30", today: "2026-12-10", fee: 0.01 }, MORE = { firm: "F", strategy: "S", about: "x", minimum: "", risks: "x", notes: "", contact: "x", dividends: "yes", cover: "all", left: "", color: "#1f4e79", benchName: "Index" };
const pair = (head, more = (i) => "") => file(head, R.map((x, i) => `${day(i)}${more(i)},${pct(x + 0.1)},${pct(x)}`));

test("the Date column a person chooses is used in every reading, and dates are found under any ordinary heading", () => {
  for (const h of ["", "Unnamed: 0", "Return Date", "Period Ending", "Ending", "Timestamp", "Datum", "Time", "Month End"]) { const t = pair(h + ",Gross,Net"), r = T.read(t, {}); assert.equal(r.grid.map.when, 0, h); assert.equal(r.D.length, N); assert.equal(S.endings(t, "2026-12-10").rows, N); assert.equal(S.benchColumns(file(h + ",Close", B.map((x, i) => `${day(i)},${100 + i}`))).map.when, 0, h); }
  // Two columns of dates, neither of them called so: it asks, and takes the answer.
  const two = pair("Posted,Settled,Gross,Net", (i) => "," + day(i)); assert.throws(() => T.read(two, {}), /couldn\u2019t find the Date column/); const r = T.read(two, { map: { when: 1, gross: 2, net: 3, bench: -1 } }); assert.equal(r.grid.map.when, 1); assert.equal(r.D.length, N);
  assert.equal(S.endings(two, "2026-12-10", { map: { when: 1, gross: 2, net: 3, bench: -1 } }).rows, N); assert.throws(() => T.read(pair("Code,Gross,Net").replace(/\n\d{4}-\d\d-\d\d/g, "\nA1"), {}), /Date/);
});

test("a column of Yes and No about something else is named as not used", () => {
  for (const after of [false, true]) { const r = I.parseInput(side("Leverage", (y) => (y % 2 ? "Yes" : "No"), after)); assert.deepEqual(r.unused.map((u) => [u.text, u.why, !!u.stop]), [["Leverage", "text beside the months", false]]); assert.equal(r.values.length, N); assert.deepEqual(r.notes, []); }
});
