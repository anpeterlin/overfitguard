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
  for (const w of ["Current Drawdown", "Current NAV", "Average"]) assert.deepEqual(I.parseInput(file(list().map((x, i) => (i && i < 61 ? x + "*" : x)), "* Hypothetical returns", w + ",3.41%")).notes, star.notes, "a figure below the note is no return under a heading");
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
  for (const x of ["Returns before 2024 are hypothetical, back-tested results.", "No fees were deducted from these hypothetical returns", "Returns are not live, but simulated"]) for (const t of [file(list(), x), file(`Net,${MON}`, years(R), x)]) assert.equal(I.fileNotes(I.parseInput(t).notes), `The file says: “${x}”${/\.$/.test(x) ? "" : "."} It may not be about these returns.`);
  const r = await p.go("foot.csv", file(list(), "Returns before 2024 are hypothetical, back-tested results."), none); reads(r); assert.match(r.read, /Your file says: “Returns before 2024 are hypothetical, back-tested results\.” Check whether it is about these returns\./); assert.match(signed(r).join(" "), /It may not be about these returns\./);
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
  const loose = notes(sheet(tables("Hypothetical performance has limits."))); assert.deepEqual(loose, [["check", "Your file says something about these returns", "Your file says: “Hypothetical performance has limits.” Check whether it is about these returns."]]);
  const told = notes(sheet(both(",Status", (i) => (i < 60 ? "Backtest" : "Live")))); assert.deepEqual(told.map((x) => x.slice(0, 2)), [["fix", "Your file says some of these returns aren’t real"]]); assert.match(told[0][2], new RegExp(`The column “Status” says “Backtest” ${SIXTY.replace(".", "\\.")} These pages are for returns of real accounts`));
  const t = both(",Status", (i) => (i < 60 ? "Backtest" : "Live")), c = T.check({ returns: t, fee: 0.01, asOf: "2026-09-30", today: "2026-12-10", ad: { gross: { 1: 0.1 }, net: { 1: 0.09 } } }); assert.equal(c.findings.find((x) => x.id === "filenotes").level, "fix");
  const bench = file(`Year,${MON}`, years(B), "", "Growth of a hypothetical $10,000 investment is shown on page 2."), hypo = file("Hypothetical Blend", `Year,${MON}`, years(B)); assert.deepEqual(notes(sheet(both(""), { bench })), []); const h = notes(sheet(both(""), { bench: hypo })); assert.equal(h.length, 1); assert.equal(h[0][0], "check"); assert.doesNotMatch(h[0].join(" "), /aren’t real/);
  assert.deepEqual(notes(sheet(both(",Hypothetical 60/40 Benchmark", (i) => pct(B[i])))).map((x) => x[0]), ["check"]);
});

const DAYS = Array.from({ length: 980 }, (_, i) => new Date(Date.UTC(2023, 0, 3 + i))).filter((d) => d.getUTCDay() % 6).map((d) => d.toISOString().slice(0, 10)), D = (i, k) => +(0.05 + 0.7 * Math.sin(i * 1.7 + k) + 0.3 * Math.cos(i * 0.61 + 2 * k)).toFixed(2);
const family = (head, cells, late = 250, price) => { const x = [25, 48]; return [head, ...DAYS.flatMap((d, i) => [0, 1].filter((k) => !k || i >= late).map((k) => { x[k] *= 1 + D(i, k) / 100; return [d, ...cells[k], price ? x[k].toFixed(4) : D(i, k) + "%"].join(","); }))].join("\n"); };
test("two funds in one daily file: one is chosen, prices are never added up, and a fund is no list of trades", async () => {
  const T1 = [["ACGR"], ["ACVL"]], F2 = [["Acme Growth ETF", "ACGR"], ["Acme Value ETF", "ACVL"]];
  for (const [head, cells, price] of [["Date,Fund Name,Ticker,NAV", F2, 1], ["Date,Ticker,NAV", T1, 1], ["Date,Symbol,Market Value", T1, 1], ["Date,Strategy,Ending Value", T1, 1], ["Date,Ticker,Daily Return", T1, 0]]) for (const late of [0, 250]) {
    const text = family(head, cells, late, price), n = I.parseInput(text).names; assert.ok(n.ask && !n.sums, head); assert.deepEqual(n.list.map((x) => x.n), [DAYS.length, DAYS.length - late]);
    const own = I.parseInput(text, null, 1); assert.ok(!own.trades); assert.equal(own.tradeLog, false, head); assert.equal(own.values.length, DAYS.length - late);
  }
  const r = await p.go("w.csv", family("Date,Ticker,Daily Return", T1), choose("ACVL")); reads(r, DAYS.slice(250).map((_, i) => D(i + 250, 1))); assert.match(signed(r).join(" "), /The issuer chose the rows where “Ticker” is “ACVL”\. Not included: “ACGR”\./); assert.doesNotMatch(r.read, /trades|weekdays/);
  const pnl = ["Date,Strategy,Daily P&L", ...DAYS.flatMap((d, i) => [`${d},Momentum,${100 * D(i, 0)}`, `${d},Carry,${100 * D(i, 1)}`])].join("\n"), all = I.parseInput(pnl, null, "all"); assert.ok(I.parseInput(pnl).names.sums); assert.equal(all.trades, 0, "the daily result of each strategy is no list of trades"); assert.equal(I.parseInput(pnl, null, 0).tradeLog, false); assert.ok(Math.abs(all.values[0] - 100 * (D(0, 0) + D(0, 1))) < 1e-9);
});
test("a file with only a date, a setup and a return offers all of the setups, added up by day, and stays a list of trades", () => {
  const rows = (head, skip) => [head, ...DAYS.slice(0, 200).flatMap((d, i) => ["Breakout", "Fade", "Trend"].filter((_, k) => (i * 7 + k * 5) % 11 >= skip).map((s, k) => `${d},${s},${D(i, k)}%`))].join("\n");
  for (const skip of [3, 6]) { const a = I.parseInput(rows("Date,Setup,Return", skip)); assert.ok(a.names.ask && a.names.sums); for (const who of ["all", 1]) assert.equal(I.parseInput(rows("Date,Setup,Return", skip), null, who).tradeLog, true); const b = I.parseInput(rows("Date,Strategy,Return", skip)); assert.ok(b.names.ask && b.names.sums); }
});
test("account or portfolio numbers that change over time are asked about and signed", async () => {
  for (const head of ["Portfolio Code", "Account Number", "Fund ID"]) {
    const t = file(`Date,${head},Net Return`, R.map((x, i) => `${day(i)},${i < 50 ? 1001 : 1002},${pct(x)}`)), r = await p.go("codes.csv", t, choose("All of the rows")); reads(r); assert.match(signed(r).join(" "), /The rows of the file have more than one name, one after the other: “1001” and “1002”\. The issuer says that they are one record\./);
  }
  const same = I.parseInput(file("Date,Fund No,Net Return", R.map((x, i) => `${day(i)},1001,${pct(x)}`))); assert.ok(!(same.names && same.names.ask)); assert.equal(same.values.length, N);
});

const FIGURES = ["Year to Date", "Life to Date", "Current Drawdown", "Best Month (Mar 2020)", "Worst Month - Mar 2020", "Since Inception (Jan 2019)", "AUM (current)", "Current NAV", "YTD 2026", "Last 12 Months"], LATE = ["Nov 2026 (flash)", "Best estimate", "Best Month (est)", "Last Month", "Return as of 11/30/2026", "Nov Est (Oct 2026)", "Period to date"];
test("figures below the record stop nothing, a row that may be the last return does, and the person can say what it is", async () => {
  const f = (w) => file(list().slice(0, 95), `${w},0.86%`);
  for (const w of FIGURES) { const r = I.parseInput(f(w)); assert.equal(r.values.length, 94, w); assert.equal(I.unusedNote(r).stop, "", w); } for (const w of LATE) assert.match(I.unusedNote(I.parseInput(f(w))).stop, /0\.86%/, w);
  for (const w of ["Return as of 10/31/2026", "Growth of $10000"]) assert.deepEqual(I.told(I.parseInput(f(w))).aside, [w]);
  const r = await p.go("last.csv", f("Last Month"), none); reads(r, R.slice(0, 94)); assert.match(r.why, /didn’t use everything/); const b = p.w.$("rowFigures"); assert.equal(b.textContent, "This is a figure about the record"); b.click();
  assert.match(p.w.$("unusedNote").textContent, /“Last Month, 0\.86%” \(you told us it is a figure about the record\)/); assert.match(b.textContent, /^Take back/); assert.notEqual(p.w.$("issueReport").style.display, "none"); b.click(); assert.match(p.w.$("unusedNote").textContent, /didn’t use everything/); b.click();
  p.w.$("issueReport").click(); await p.w.settle(20); const { checkSubmission } = await import("../../api/_lib/recompute.mjs"), read = I.parseInput(f("November")), days = I.datesFor(read, read.values), send = (figures) => checkSubmission({ returns: read.values, dates: days, ppy: 12, period_start: days[0], period_end: days[93], read: { column: "Net Return", rows: null, unused: 0, from: "returns", units: "signed", figures } }).text.join(" ");
  assert.match(send(["Last Month, 0.86%"]), /The issuer says that this row of the file is a figure about the record, not one of its returns: “Last Month, 0\.86%”\. It isn’t included\./); for (const bad of [[], [""], "x", Array(9).fill("x")]) assert.throws(() => send(bad), /rows without a date/);
  const again = await p.go("last.csv", f("Last Month"), none); assert.match(again.why, /didn’t use everything/, "a new file starts afresh");
});

test("a fund that starts after its index is read from its own first month, and a gap in a table of years is named by its months", () => {
  const G1 = R.map((x) => +(x + 0.1).toFixed(2)), cut = (l, n, end = N) => l.map((x, i) => (i < n || i >= end ? undefined : x)), three = (g, n) => file(`Year,Series,${MON}`, Array.from({ length: 8 }, (_, y) => [["Gross", g], ["Net", n], ["S&P 500 TR", B]].map(([name, l]) => `${2019 + y},${name},` + Array.from({ length: 12 }, (_, m) => (l[y * 12 + m] === undefined ? "" : pct(l[y * 12 + m]))).join(","))).flat()), dated = (n, end) => file("Date,Gross,Net,Benchmark", R.map((x, i) => `${day(i)},${i < n || i >= end ? "," : pct(G1[i]) + "," + pct(x)},${pct(B[i])}`));
  for (const [t, n, end] of [[three(cut(G1, 5), cut(R, 5)), 5, N], [three(cut(G1, 24), cut(R, 24)), 24, N], [dated(5, N), 5, N], [dated(5, N - 1), 5, N - 1]]) { const r = T.read(t, {}); assert.ok(r.net && r.bench, JSON.stringify([n, end, r.grid.map, r.grid.head, r.grid.doubts])); assert.equal(r.D.length, end - n); assert.equal(new Date(r.D[0]).toISOString().slice(0, 10), day(n)); assert.ok(Math.abs(r.net[0] - R[n] / 100) < 1e-9 && Math.abs(r.bench[0] - B[n] / 100) < 1e-9); }
  const young = I.parseInput(three(cut(G1, 29), cut(R, 29)), 1); assert.equal(young.missing, 0); assert.equal(young.from, "2021-06-01"); assert.equal(young.values.length, N - 29);
  const said = (t) => { try { T.read(t, {}); } catch (e) { return e.message; } return ""; }, hole = [...R]; hole[10] = hole[11] = undefined;
  assert.equal(said(three(G1, hole)), "“Net” in the returns file has nothing for 2 months: November 2019 and December 2019. Add them, or choose another column."); assert.match(said(three(G1, cut(R, 24))), /nothing for 24 months: January 2019, February 2019, .* and 18 more\./); hole[11] = R[11]; assert.equal(said(three(G1, hole)), "“Net” in the returns file has nothing for November 2019."); assert.match(said(dated(0, N).replace(/^2020-03-31,.*$/m, "2020-03-31,,,1%")), /nothing on line 16 \(2020-03-31\)/);
  const live = file("Acme Live - Gross", `Year,${MON}`, years(G1.slice(24), 2021), "", "Acme Live - Net", `Year,${MON}`, years(R.slice(24), 2021), "", "Acme Hypothetical Backtest", `Year,${MON}`, years(B.slice(0, 24), 2019)), s = sheet(live); assert.deepEqual(notes(s), []); assert.equal(T.read(live, {}).D.length, N - 24);
});

test("a number of accounts is a count, a quoted line keeps its commas, and Backtest under its own section is said once as a place and once as a count", () => {
  for (const [head, why] of [["Number of Accounts", "a count, not returns"], ["Accounts", "a count, not returns"], ["Account Number", "account numbers or codes, not returns"], ["Accounts ", "account numbers or codes, not returns"]]) { const big = /codes/.test(why), r = I.parseInput(file(`Date,Net Return,${head}`, R.map((x, i) => `${day(i)},${pct(x)},${big ? 12345678 : 12 + Math.floor(i / 9)}`))); assert.deepEqual(r.unused.map((u) => u.why), [why], head); }
  const line = "Results before 2024 are hypothetical, based on $10,000, and not audited"; const r = I.parseInput(file(list(), line)); assert.equal(r.notes[0].text, line); assert.equal(I.unusedNote(r).stop, "");
});
test("the answer about the first month of a fiscal year can be changed, and FY2020 is a year", async () => {
  const july = [...MON.split(",").slice(6), ...MON.split(",").slice(0, 6)].join(","), t = (f) => file(`Fiscal Year,${july}`, years(R.slice(0, 72), 2019, f)), q = []; const r = await p.go("fy.csv", t((y) => "FY" + y), (x) => { q.push(x); return x.options.find((o) => /July 2023/.test(o.text)).id; });
  assert.equal(q.length, 1); assert.match(q[0].text, /2024/); assert.equal(r.days[0], "2018-07-31"); const b = p.w.$("otherStart"); assert.equal(b.style.display, ""); b.click(); assert.equal(p.w.$("inputNotice").style.display, "block"); const other = p.w.$("inputNotice").querySelectorAll(".noticeStart").filter((x) => /July 2024/.test(x.textContent))[0]; other.click(); assert.match(p.w.$("readNote").textContent, /2019-07-01/);
  for (const f of [(y) => "FY" + String(y).slice(2), (y) => "FY " + y, (y) => "Fiscal " + y]) assert.equal(I.parseInput(t(f), null, null, "same").values.length, 72); const plain = await p.go("cal.csv", file(list()), none); reads(plain); assert.equal(b.style.display, "none");
});
test("more names for before and after fees, and none for an index or a strategy called net", () => {
  for (const [head, want] of [["NetReturn", [-1, 1]], ["GOF,NOF", [1, 2]], ["Pre-Fee Return,Post-Fee Return", [1, 2]], ["Pure Gross (supplemental),Net of Wrap Fee", [1, 2]], ["Net Wrap Fee Return", [-1, 1]]]) { const two = head.includes(","), m = T.read(file("Date," + head, R.map((x, i) => `${day(i)},${two ? pct(x + 0.1) + "," : ""}${pct(x)}`)), {}).grid.map; assert.deepEqual([m.gross, m.net], want, head); }
  for (const head of ["NetZero Equity", "Network Growth", "Post-Tax Return"]) { let g; try { g = T.read(file("Date," + head, R.map((x, i) => `${day(i)},${pct(x)}`)), {}).grid; } catch (e) { g = e.grid; } assert.equal(g.map.net, -1, head); }
});
test("the backtest check takes a total of the holdings for a total", () => {
  const P = need("../proof.js"), held = (...rows) => P.readHoldings(rows.join("\n"));
  const wide = held("Date,SPY,BND,Total Invested", "2024-01-31,60%,30%,90%", "2024-02-29,50%,40%,90%"); assert.equal(wide.left, "Total Invested"); assert.deepEqual(wide.list[0].w, { SPY: 0.6, BND: 0.3 });
  const long = held("Date,Symbol,Weight", ...["2024-01-31", "2024-02-29"].flatMap((d) => [`${d},SPY,60%`, `${d},BND,40%`, `${d},Total,100%`])); assert.equal(long.rows, "TOTAL"); assert.deepEqual(long.list[1].w, { SPY: 0.6, BND: 0.4 }); const value = held("Date,Symbol,Market Value", "2024-01-31,SPY,600", "2024-01-31,BND,400", "2024-01-31,TOTAL,1000"); assert.deepEqual(value.list[0].w, { SPY: 0.6, BND: 0.4 });
  const ds = Array.from({ length: 24 }, (_, i) => day(i)), run = (h) => P.build({ holdings: h, market: file("Date,SPY,BND", ds.map((d, i) => `${d},${100 + i},${90 + i / 2}`)), dateMeans: "close", cost: 0, fee: 0.01, trials: 1 }); assert.throws(() => run("Date,Symbol,Weight\n2019-01-31,SPY,60%\n2019-01-31,BND,30%\n2019-01-31,TOTAL,100%\n"), /“TOTAL” in the holdings file looks like a total, but the other holdings on its date don’t add up to it/);
});
test("a yearly total headed Yr settles that 0.04 is 0.04%", async () => {
  const q8 = R.map((x) => +(x / 8).toFixed(2)), t = (h) => file(`Year,${MON},${h}`, Array.from({ length: 8 }, (_, k) => { const l = q8.slice(12 * k, 12 * k + 12); return [2019 + k, ...Array.from({ length: 12 }, (_, m) => l[m] ?? ""), ((l.reduce((a, x) => a * (1 + x / 100), 1) - 1) * 100).toFixed(2)].join(","); }));
  for (const h of ["YTD", "Yr"]) { const r = await p.go("quiet.csv", t(h), (q) => (/percents\?/.test(q.text) ? "noticePct" : null)); assert.equal(r.asked.length, 1, h); reads(r, q8); }
});
test("the fact sheet and the track record check let the person choose one portfolio, and never take the first in silence", () => {
  const two = (late = 0) => file("Date,Account,Gross,Net", R.flatMap((x, i) => [`${day(i)},Smith IRA,${pct(x + 0.1)},${pct(x)}`, ...(i < late ? [] : [`${day(i)},Jones Trust,${pct(B[i] + 0.1)},${pct(B[i])}`])])), t = two(), is = (r, l) => l.forEach((x, i) => assert.ok(Math.abs(r.net[i] - x / 100) < 1e-9));
  assert.throws(() => T.read(t, {}), /has rows for 2 names under “Account”: “Smith IRA”, “Jones Trust”\. Keep the rows of one/); assert.throws(() => sheet(t), /has rows for 2 names/);
  const q = T.whoQ(T.read(t, { who: "?" }))[0]; assert.ok(q.must && q.ask); assert.equal(q.value, "?"); assert.deepEqual(q.options.map((o) => o[0]), ["?", "Smith IRA", "Jones Trust"]);
  const a = T.read(t, { who: "Jones Trust" }), b = T.read(two(30), { who: "Jones Trust" }); is(a, B); is(b, B.slice(30)); assert.equal(T.whoQ(a)[0].ask, false); is(T.read(t, { who: "Smith IRA" }), R); assert.deepEqual(T.whoQ(T.read(list().join("\n"), { who: "?" })), []);
  const s = sheet(t, { read: { who: "Jones Trust" } }).findings.find((f) => f.id === "names"), c = T.check({ returns: t, who: "Jones Trust", fee: 0.01, asOf: "2026-09-30", today: "2026-12-10", ad: { gross: { 1: 0.1 }, net: { 1: 0.09 } } }).findings.find((f) => f.id === "names");
  for (const f of [s, c]) { assert.equal(f.level, "check"); assert.equal(f.title, "These are the returns of “Jones Trust”"); assert.equal(f.text, "Your file has rows for 2 names. We used the rows where “Account” is “Jones Trust”. Not included: “Smith IRA”."); }
  const old = file("Date,Account,Net", R.flatMap((x, i) => [...(i < 40 ? [`${day(i)},Old Fund,${pct(x)}`] : []), `${day(i)},New Fund,${pct(B[i])}`])); assert.equal(T.read(old, { who: "?" }).D.length, N, "the longest is shown first");
  assert.throws(() => T.asking(old, { who: "Old Fund" }, (o) => S.endings(old, "2026-12-10", o)), (e) => e.more[0].value === "Old Fund" && e.more[0].options.length === 2);
});
