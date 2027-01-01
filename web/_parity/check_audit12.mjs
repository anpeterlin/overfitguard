// The twelfth round: a text beside a year speaks of that year only.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { auditPage } from "./auditpage.mjs";

const need = createRequire(import.meta.url), I = need("../ingest.js"), T = need("../trackrecord.js"), S = need("../factsheet.js"), XLSX = need("../vendor/xlsx.full.min.js");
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

/** A workbook: sheets = [name, rows, change(ws)]. */
const book = (...sheets) => { const wb = XLSX.utils.book_new(); for (const [name, rows, change] of sheets) { const ws = XLSX.utils.aoa_to_sheet(rows); if (change) change(ws); XLSX.utils.book_append_sheet(wb, ws, name); } return [...XLSX.write(wb, { type: "buffer", bookType: "xlsx" })]; };
const cells = (l = R, from = 0) => [["Date", "Net Return"], ...l.map((x, i) => [day(i + from), +(x / 100).toFixed(6)])], ALL = "from January 2019 to November 2026.";
const sheetOf = (returns, more = {}) => S.build({ ...AD, ...MORE, benchName: "", returns, ...more }).findings.map((x) => [x.level, x.title, x.text]), adOf = (returns, more = {}) => T.check({ ...AD, kind: "accounts", ad: { gross: {}, net: { 1: 0.05 } }, returns, ...more }).findings.map((x) => [x.level, x.title, x.text]);

test("the name of a sheet is a title above its returns", async () => {
  for (const [name, want] of [["Hypothetical Backtest", "The sheet is named “Hypothetical Backtest”."], ["Simulated", "The sheet is named “Simulated”."], ["Sheet1", ""], ["Returns", ""], ["Composite (Net)", ""]]) {
    const r = await p.go("o.xlsx", book([name, cells()]), (q) => (q.kind === "form" ? q.options[0].id : none())); reads(r); assert.equal(signed(r).filter((x) => /named “/.test(x)).join(" "), want); assert.equal(/The sheet is named/.test(r.read), !!want);
    const t = file(list()); for (const l of [sheetOf(t, { tab: name }), adOf(t, { tab: name })]) assert.equal(l.filter((x) => x[0] === "fix" && /aren’t real/.test(x[1]) && x[2].includes(want)).length, want ? 1 : 0, name);
  }
});

test("a pro forma or simulated fee is a model fee, not a return that isn’t real", () => {
  const two = (a, b) => file(`Date,${a},${b}`, R.map((x, i) => `${day(i)},${pct(x + 0.1)},${pct(x)}`)), fee = (l) => l.filter((x) => /the fee is a model fee/.test(x[1])), unreal = (l) => l.filter((x) => /aren’t real/.test(x[1]));
  const ok = [two("Gross Return", "Pro Forma Net Return"), two("Returns before fees", "Hypothetical returns after fees"), two("Gross", "Net (model fee)"), file(list("Notes", (i) => (i === 10 ? "Simulated fee applied" : ""))), file(`Net,${MON}`, years(R), "", "Net returns reflect the deduction of a hypothetical model fee of 1%."), file("Net of a simulated 1% management fee,", list())];
  for (const t of ok) for (const [l, it] of [[sheetOf(t, { feeKind: "model" }), "sheet"], [adOf(t, { feeKind: "model" }), "ad"]]) { assert.deepEqual(unreal(l), [], t.slice(0, 80)); assert.equal(fee(l).length, 1, t.slice(0, 80)); assert.equal(fee(l)[0][0], "check"); assert.match(fee(l)[0][2], new RegExp(`The ${it} must say so, and the fee must meet the rule: it gives returns no higher than your actual fees would, or it equals the highest fee charged`)); }
  assert.equal(fee(sheetOf(ok[3], { feeKind: "paid" }))[0][0], "fix"); assert.match(JSON.stringify(S.notes(S.build({ ...AD, ...MORE, benchName: "", returns: ok[3], feeKind: "model" }))), /take out a model fee/);
  const bad = [two("Gross Return", "Backtested Net Return"), two("Hypothetical Gross", "Hypothetical Net"), file("Hypothetical performance net of model fees,", list()), file("Simulated returns after fees,", list()), file(list("Notes", () => "Hypothetical performance and fees"))];
  for (const t of bad) assert.equal(unreal(adOf(t, { feeKind: "model" })).length, 1, t.slice(0, 80));
  assert.deepEqual(fee(adOf(file("Returns after fees are hypothetical,", list()), { feeKind: "model" })), []);
});

test("names of months in another language, more than three texts, full stops and a denial", async () => {
  const de = "Jan,Feb,Mär,Apr,Mai,Jun,Jul,Aug,Sep,Okt,Nov,Dez", fr = "Janv,Févr,Mars,Avr,Mai,Juin,Juil,Août,Sept,Oct,Nov,Déc", es = "Ene,Feb,Mar,Abr,May,Jun,Jul,Ago,Sep,Oct,Nov,Dic", want = /The names of the months must be in English/;
  for (const m of [de, fr, es]) { const r = await p.go("t.csv", file("Year," + m, years(R)), none); assert.match(r.err, want); assert.ok(!r.shown); assert.throws(() => T.read(file("Year," + m, years(R)), {}), want); }
  assert.match((await p.go("d.csv", file("Monat;Rendite", R.map((x, i) => `${de.split(",")[i % 12]} ${2019 + Math.floor(i / 12)};${pct(x)}`)), none)).err, want); assert.equal(I.parseInput(file(`Year,${MON}`, years(R))).values.length, N); assert.equal(I.parseInput(file(list())).values.length, N);
  const many = await p.go("m.csv", file(list("Comment", (i) => (i % 2 ? `Backtest run ${i}` : "Live"))), none); reads(many); assert.equal(about(signed(many)), "The column “Comment” says “Backtest run 1” or “Backtest run 3” or “Backtest run 5”, or one of 44 other texts, beside 47 returns between February 2019 and October 2026.");
  for (const x of ["Results are not, in any way, hypothetical", "These returns are not, by any means, simulated."]) assert.deepEqual(I.parseInput(file(x + ",", list())).notes, [], x);
});

const pick = (name) => (q) => (q.kind === "form" || q.kind === "flows" ? q.options[0].id : q.options.find((x) => x.name === name).id);

test("a sheet for each year is offered as one record, and joined only when nothing is lost", async () => {
  const year = (k) => [String(2019 + k), cells(R.slice(12 * k, 12 * k + 12), 12 * k)], all = Array.from({ length: 8 }, (_, k) => year(k)), r = await p.go("y.xlsx", book(...[...all].reverse()), pick("One record, in 8 sheets")); reads(r);
  assert.match(r.read, /We joined its 8 sheets, “2019” to “2026”, into one record\./); assert.match(signed(r).join(" "), /has one sheet for each year\. 8 sheets were joined into one record: “2019”, “2020”/); assert.doesNotMatch(signed(r).join(" "), /several sheets/);
  const one = await p.go("y.xlsx", book(...all), pick("2020")); assert.equal(one.values.length, 12);
  const csv = (k, f = (x) => x) => ({ name: String(2019 + k), csv: f(file(list("", undefined, R.slice(0, 12)).map((x, i) => (i ? x.replace("2019", String(2019 + k)) : x)))) }); assert.equal(I.oneRecord([csv(0), csv(1)]).name, "One record, in 2 sheets");
  for (const bad of [[csv(0)], [csv(0), csv(0)], [csv(0), csv(1, (t) => t.replace("Net Return", "Gross Return"))], [csv(0), csv(1, (t) => t + "Total,5%\n")], [csv(0), { ...csv(1), name: "Backtest 2020" }], [csv(0), csv(1, (t) => t.replace("2020-12-31", "2021-01-31"))]]) assert.equal(I.oneRecord(bad), null);
});

test("a column hidden in Excel is mentioned when it is used", async () => {
  const hide = (...c) => (ws) => { ws["!cols"] = []; for (const k of c) ws["!cols"][k] = { hidden: true }; }, t = [["Date", "Gross Return", "Net Return"], ...R.map((x, i) => [day(i), +((x + 0.1) / 100).toFixed(6), +(x / 100).toFixed(6)])], want = "Column C “Net Return” is hidden in Excel, and we used it.";
  const r = await p.go("h.xlsx", book(["Sheet1", t, hide(2)]), pick("Net Return")); reads(r); assert.ok(r.read.includes(want), r.read); assert.match(signed(r).join(" "), /1 column was hidden in the issuer’s spreadsheet\. The numbers in it are included\./);
  const other = await p.go("h.xlsx", book(["Sheet1", t, hide(1)]), pick("Net Return")); reads(other); assert.doesNotMatch(other.read + signed(other).join(" "), /hidden/);
});

test("basis points, rows for gross and net, month to date, and values per unit", async () => {
  const bps = file("Date,Gross Return (bps),Net Return (basis points)", R.map((x, i) => `${day(i)},${Math.round(x * 100) + 10},${Math.round(x * 100)}`)), b = T.read(bps, {}), near = (l, o) => l.forEach((x, i) => assert.ok(Math.abs(x - o[i] / 100) < 1e-9));
  near(b.net, R); assert.equal(b.sure, true); assert.match(T.readAs(b), /basis points/); near(T.read(bps, { units: "percent" }).net, R);
  const rows = file("Date,Type,Return", R.flatMap((x, i) => [`${day(i)},Gross,${pct(x + 0.1)}`, `${day(i)},Net,${pct(x)}`])), l = T.read(rows, {}); near(l.net, R); near(l.gross, R.map((x) => x + 0.1)); assert.equal(l.names, null);
  const r = await p.go("gn.csv", rows, pick("Net")); reads(r); assert.match(r.asked[0].text, /rows for returns before fees and rows for returns after fees/); assert.match(signed(r).join(" "), /rows for returns before fees and rows for returns after fees\. The issuer chose the rows where “Type” is “Net”\. Not included: “Gross”\./); assert.doesNotMatch(signed(r).join(" "), /names/);
  const m = await p.go("mtd.csv", file(list(), "MTD November 2026,1.2%"), none); reads(m); signed(m); assert.match((await p.go("mtd.csv", file(list(), "MTD December 2026,1.2%"), none)).why, /December 2026/);
  let v = 100; const nav = [["2018-12-31", 100], ...R.map((x, i) => [day(i), +(v *= 1 + x / 100).toFixed(4)])], n = await p.go("nav.csv", file("Date,NAV", nav.map((x) => x.join(","))), pick("NAV")), say = "If the values leave out distributions that were paid, so do the returns."; assert.ok(n.read.includes(say), n.read); assert.ok(signed(n).join(" ").includes(say));
  assert.ok(adOf(file("Date,NAV", nav.map((x) => x.join(","))), { feeKind: "paid" }).some((x) => x[1] === "Did the fund pay distributions?")); assert.ok(!adOf(file(list()), { feeKind: "paid" }).some((x) => x[1] === "Did the fund pay distributions?"));
});

test("under a heading for an account, a portfolio or a composite every change of entry is asked about", async () => {
  for (const [head, a, b] of [["Account Number", "8123-4567", "9911-2345"], ["Account", "U1234567", "U7654321"], ["Composite Code", "C01", "C02"], ["Account #", "Z23-456789", "X12-345678"], ["Account", "****1234", "****5678"], ["Portfolio ID", "1001", "1002"], ["Composite", "A", "B"], ["Fund Code", "7", "8"]]) {
    const t = file(`Date,${head},Net Return`, R.map((x, i) => `${day(i)},${i < 50 ? a : b},${pct(x)}`)), r = await p.go("c.csv", t, choose("All of the rows")); reads(r); assert.equal(r.asked.length, 1, head + a); assert.ok(signed(r).join(" ").includes(`“${a}” and “${b}”. The issuer says that they are one record.`), signed(r).join(" "));
    for (const l of [adOf(t, { feeKind: "paid" }), sheetOf(t, { feeKind: "paid" })]) { const x = l.filter((y) => y[1] === "Check that these returns are one record"); assert.equal(x.length, 1, head + a); assert.ok(x[0][2].includes(`“${a}” to 2023-02-28, then “${b}” to 2026-11-30`), x[0][2]); }
  }
  for (const [head, a, b] of [["Account Number", "8123-4567", "8123-4567"], ["Currency", "USD", "EUR"], ["Status", "Final", "Estimate"]]) { const t = file(`Date,${head},Net Return`, R.map((x, i) => `${day(i)},${i < 50 ? a : b},${pct(x)}`)); reads(await p.go("c.csv", t, none)); assert.ok(!adOf(t, { feeKind: "paid" }).some((y) => /one record/.test(y[1]))); }
});

test("a pass that hangs on one return says so, and a return far larger than the others is asked about first", async () => {
  const OG = need("../overfitguard.js"), { checkSubmission } = await import("../../api/_lib/recompute.mjs"), L = Array.from({ length: 60 }, (_, i) => +(0.25 + 2.2 * Math.sin(i * 1.7) + 0.6 * Math.cos(i * 0.61)).toFixed(2) || 0); L[26] = 62;
  const want = "Without its best month (March 2021, +62.0%), this record would not pass.", ask = /One return is far larger than the others, which are usually around \d\.\d%\. March 2021: \+62\.0%\./, t = file(list("", undefined, L)), r = await p.go("one.csv", t, (q) => q.options[0].id);
  assert.equal(r.asked.length, 1); assert.match(r.asked[0].text, /^Is this right\?/); assert.match(r.asked[0].text, ask); reads(r, L); assert.equal(r.verdict, "LIKELY REAL"); assert.ok(r.notes.includes(want), r.notes.join(" "));
  const text = signed(r); assert.ok(r.signed.attestation.notes.includes(want)); assert.ok(text.includes("One return is far larger than the others. March 2021: +62.0%. The issuer says that it is right."), text.join(" ")); assert.equal(r.signed.attestation.verdict, "LIKELY_REAL");
  // The dates of the 1st, the day in a daily record, and the least length.
  const firsts = L.map((_, i) => Date.UTC(2019, i + 1, 1)); assert.equal(I.whenText(firsts, 26, 12), "April 2021"); assert.equal(I.whenText(L.map((_, i) => Date.UTC(2019, i + 1, 0)), 26, 12), "March 2021"); assert.equal(I.whenText(L.map((_, i) => Date.UTC(2019, 0, i + 1)), 26, 252), "January 27, 2019");
  // Every month 1% up and down around a real edge: nothing hangs on the best one.
  const good = R.map((x) => x / 100); assert.equal(OG.validate(good, { nTrials: 1, periodsPerYear: 12 }).verdict, "LIKELY_REAL"); assert.equal(OG.bestNote(good, 1, 12), ""); assert.deepEqual(I.large(good), []);
  assert.deepEqual(I.large([...good.slice(1), 0.49]), []); assert.equal(I.large([...good.slice(1), -0.6]).length, 1); assert.deepEqual(I.large(good.map((x) => x * 20)), []);
  // The fact sheet and the track record check ask the same, and a changed number is asked about again.
  for (const X of [T.read(t, {}), S.endings(t, "2024-01-15", {}).src.R]) { const [q] = T.largeQ(X, {}); assert.ok(q.must && q.ask && q.value === "?"); assert.match(q.hint, ask); const key = q.options[1][0]; assert.equal(T.largeQ(X, { large: key })[0].ask, false); assert.equal(T.largeQ(T.read(t.replace("62.00%", "63.00%"), {}), { large: key })[0].ask, true); }
  assert.deepEqual(T.largeQ(T.read(file(list()), {}), {}), []);
  // A page that says nothing about it gets no report.
  const body = r.sent; assert.deepEqual(body.said, { large: 1 }); assert.equal(checkSubmission(body).large_returns, 1); assert.throws(() => checkSubmission({ ...body, said: {} }), /March 2021: \+62\.0%\. Run the audit again and say whether this is right\./);
});

test("a holding whose numbers end halfway may have changed its symbol", () => {
  const P = need("../proof.js"), prices = "Date,FB,META\n2022-05-31,100,\n2022-06-30,90,\n2022-07-29,,80\n2022-08-31,,85\n", h = "Date,Symbol,Weight\n2022-05-31,FB,100%\n"; let said = "";
  try { P.build({ holdings: h, market: prices, dateMeans: "close", cost: 0, fee: 0, trials: 1 }); } catch (e) { said = e.message; } assert.match(said, /FB was held on 2022-07-29 but has no price .*If it only changed its symbol, put both symbols’ numbers in one column/);
});
