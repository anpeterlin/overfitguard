// Files as administrators, databases and custodians really write them, added to the audit page as a person would. Each was once read wrongly without a word, or refused with an untrue reason.
import { test } from "node:test";
import assert from "node:assert/strict";
import { auditPage } from "./auditpage.mjs";

const p = await auditPage(), MON = "Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct,Nov,Dec", N = 95, pct = (x) => x.toFixed(2) + "%";
const R = Array.from({ length: N }, (_, i) => +(0.7 + 1.9 * Math.sin(i * 1.7) + 0.6 * Math.cos(i * 0.61)).toFixed(2)), B = R.map((x, i) => +(x * 0.8 + 0.3 * Math.sin(i)).toFixed(2));
const day = (i) => new Date(Date.UTC(2019, i + 1, 0)).toISOString().slice(0, 10), us = (i) => day(i).replace(/(\d+)-(\d+)-(\d+)/, "$2/$3/$1"), months = (y, l = R) => Array.from({ length: 12 }, (_, m) => l[(y - 2019) * 12 + m]).map((x) => (x === undefined ? "" : pct(x))).join(",");
const YEARS = [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026], table = (head = "Year") => [`${head},${MON}`, ...YEARS.map((y) => `${y},${months(y)}`)], none = () => { throw new Error("no question was due"); };
const reads = (r, l = R) => { assert.equal(r.err, ""); assert.ok(r.shown, "a result"); assert.deepEqual(r.values.map((x) => +(x * 100).toFixed(2)), l); }, signed = (r) => { assert.ok(r.signed && r.signed.attestation, r.why || r.banner || JSON.stringify(r.signed)); return r.signed.attestation.asserted.submitted.text; };
const choose = (...names) => { const l = [...names]; return (q) => { const n = l.shift(), o = q.options.find((x) => x.name === n || x.id === n); assert.ok(o, `“${n}” among ${q.options.map((x) => x.name || x.id).join(" | ")}`); return o.id; }; };

test("trailing returns below a year table are no table of their own, whatever heads their first column", async () => {
  const plain = "The returns come from a table with a row for each year and a column for each month";
  for (const [title, head, first] of [[null, ",1 Month,3 Month,YTD", "Fund"], [null, "Annualized,1 Year,3 Year,Inception", "Lakeside (Net)"], ["Lakeside Core Equity LP - Net Returns", "Trailing Returns,1 Mo,3 Mo,YTD", "Lakeside Core Equity LP"], [null, "Period,QTD,YTD,1 Yr,3 Yr,Since Inception", "Fund"], [null, "Trailing (%),3M,YTD,1Y", "Net"]]) {
    const n = head.split(",").length - 1, more = (name, x) => name + "," + Array.from({ length: n }, (_, i) => pct(x + i)).join(",");
    const r = await p.go("sheet.csv", [...(title ? [title] : []), ...table(), "", head, more(first, 1.2), more("S&P 500", 0.3)].join("\n"), none); reads(r);
    assert.equal(signed(r)[0], plain + (title ? `, titled “${title}”.` : ".")); assert.doesNotMatch(r.read, / \/ /); assert.match(r.unused, new RegExp(first.replace(/[()]/g, "\\$&")));
  }
});

test("rows for a fund and its benchmark in one table are told apart, and the report says which rows and what else is there", async () => {
  const rows = [`Year,,${MON}`, ...YEARS.flatMap((y) => [`${y},Fund,${months(y)}`, `,S&P 500,${months(y, B)}`])].join("\n"), r = await p.go("two.csv", rows, choose("Fund")); reads(r);
  assert.match(signed(r)[0], /, in the rows named “Fund”\. The table also has rows named “S&P 500”, which this report doesn’t cover\.$/); assert.match(r.read, /from your year-by-month table, in the rows named “Fund”/);
});

test("a year below other headings is never lost in silence", async () => {
  const t = table(), r = await p.go("broken.csv", [...t.slice(0, 7), "", "Period,Alpha,Beta,Gamma,Delta,Eps,Zeta,Eta,Theta,Iota,Kappa,Lambda,Mu", ...t.slice(7)].join("\n"), none); assert.ok(r.shown); assert.equal(r.values.length, 72); assert.match(r.why, /didn’t use everything.*a year below other headings/);
});

test("a row with a date is never dropped for the name it begins with", async () => {
  for (const name of ["Total Portfolio", "Max Growth", "Min Vol Equity", "Average Risk", "Best Ideas"]) for (const head of ["Portfolio,Date,Net Return", "Fund,As Of,Net TWR"]) {
    const r = await p.go("one.csv", [head, ...R.map((x, i) => `${name},${us(i)},${pct(x)}`)].join("\n"), none); reads(r); assert.equal(signed(r).length, 2, name); assert.equal(r.unused, "", name);
  }
  const r = await p.go("best.csv", ["Portfolio,Date,Net", ...R.map((x, i) => `Core,${us(i)},${pct(x)}`), `Best Month,${us(9)},${pct(R[9])}`, "Total,,99%"].join("\n"), none); reads(r); assert.match(r.unused, /Best Month.*Total.*figures about the record/); signed(r);
});

test("rows for several names: the page asks which, and the report says which and what else is there", async () => {
  const smith = R.map((x, i) => `Smith IRA,${us(i)},${pct(B[i])}`), total = R.map((x, i) => `Total Portfolio,${us(i)},${pct(x)}`), mixed = R.flatMap((_, i) => [smith[i], total[i]]), head = "Portfolio,Date,Net TWR";
  for (const rows of [[head, ...smith, ...total], [head, ...total, ...smith], [head, ...mixed], [head, ...smith.reverse(), ...total.reverse()]]) {
    const r = await p.go("accounts.csv", rows.join("\n"), choose("Total Portfolio")); reads(r); assert.match(r.asked[0].text, /rows for several names in “Portfolio”.*Smith IRA 95 rows, 2019-01-31 to 2026-11-30/);
    assert.equal(signed(r)[1], "The file has rows for 2 names. The issuer chose the rows where “Portfolio” is “Total Portfolio”. Not included: “Smith IRA”."); assert.match(r.read, /We used the rows where “Portfolio” is “Total Portfolio”/);
  }
  // an account number, two columns that only together tell the rows apart, a name typed once, and a name on a line of its own
  const num = await p.go("n.csv", ["Account Number,Date,Net", ...R.map((x, i) => `10001,${us(i)},${pct(B[i])}`), ...R.map((x, i) => `10002,${us(i)},${pct(x)}`)].join("\n"), choose("10002")); reads(num); assert.match(signed(num)[1], /where “Account Number” is “10002”/);
  const two = await p.go("c.csv", ["Fund,Class,Date,Net", ...["Alpha", "Beta"].flatMap((f) => ["A", "I"].flatMap((c) => R.map((x, i) => `${f},${c},${us(i)},${pct(f + c === "BetaI" ? x : B[i])}`)))].join("\n"), choose("Beta, I")); reads(two); assert.match(signed(two)[1], /rows for 4 names\. The issuer chose the rows where “Fund” is “Beta” and “Class” is “I”\. Not included: “Alpha” and “A”;/);
  const once = await p.go("o.csv", ["Account,Date,Net", ...R.map((x, i) => `${i ? "" : "Smith"},${us(i)},${pct(B[i])}`), ...R.map((x, i) => `${i ? "" : "Jones"},${us(i)},${pct(x)}`)].join("\n"), choose("Jones")); reads(once);
  const line = await p.go("l.csv", ["Smith IRA,", "Date,Net", ...R.map((x, i) => `${us(i)},${pct(B[i])}`), ",", "Jones Trust,", "Date,Net", ...R.map((x, i) => `${us(i)},${pct(x)}`)].join("\n"), choose("Jones Trust")); reads(line); assert.match(signed(line)[1], /chose the rows under “Jones Trust”\. Not included: “Smith IRA”/);
});

test("a name that changes over time: one record or two is the issuer’s word, and it is signed", async () => {
  const rows = ["Strategy,Date,Net Return", ...R.map((x, i) => `${i < 89 ? "Growth Plus" : "Max Growth"},${us(i)},${pct(x)}`)].join("\n");
  const r = await p.go("renamed.csv", rows, choose("All of the rows")); reads(r); assert.match(r.asked[0].text, /Are these one record\?/); assert.equal(signed(r)[1], "The rows of the file have more than one name, one after the other: “Growth Plus” and “Max Growth”. The issuer says that they are one record.");
  const one = await p.go("renamed.csv", rows, choose("Growth Plus")); reads(one, R.slice(0, 89)); assert.match(signed(one)[1], /Not included: “Max Growth”/);
});

test("columns that hold no names raise no question, and months that come twice without a name are not added up", async () => {
  const col = (head, f) => [`Date,Net,${head}`, ...R.map((x, i) => `${us(i)},${pct(x)},${f(i)}`)].join("\n");
  for (const [head, f] of [["Status", (i) => (i > 90 ? "Estimate" : "Final")], ["Note", (i) => (i === 40 ? "new manager" : "")], ["Quarter", (i) => "Q" + (1 + (Math.floor(i / 3) % 4))], ["Fiscal Year", (i) => "FY" + (2019 + Math.floor(i / 12))], ["Custodian", (i) => (i < 50 ? "Schwab" : "Fidelity")], ["Currency", () => "USD"], ["Fund", () => "Lakeside LP"]]) { const r = await p.go("x.csv", col(head, f), none); reads(r); assert.equal(r.asked.length, 0, head); signed(r); }
  const r = await p.go("twice.csv", ["Date,Net", ...R.map((x, i) => `${us(i)},${pct(x)}`), ...R.map((x, i) => `${us(i)},${pct(B[i])}`)].join("\n"), none); assert.ok(!r.shown); assert.match(r.err, /more than one return for the same date, such as 2019-\d\d-\d\d.*add a column that names/);
});

test("the screener says that rows for several names need columns", () => {
  p.w.$("screenData").value = ["Portfolio,Date,Net", ...R.map((x, i) => `Smith,${us(i)},${pct(B[i])}`), ...R.map((x, i) => `Jones,${us(i)},${pct(x)}`)].join("\n"); p.w.$("runScreen").click();
  assert.match(p.w.$("screenErr").textContent, /rows for several names, such as “Smith” and “Jones”\. The screener compares columns/);
});

test("the years are found wherever their column stands, and the names before or after them say whose rows they are", async () => {
  const lab = (f) => YEARS.map(f).join("\n");
  for (const [name, text, quote] of [
    ["label first", `,Year,${MON}\n` + lab((y) => `Class A,${y},${months(y)}`), /in the rows named “Class A”/],
    ["blank first column", `Lakeside LP Net Returns\n,Year,${MON},YTD\n` + lab((y) => `,${y},${months(y)},9.99%`), /table titled|titled “Lakeside LP Net Returns”/],
    ["months 1 to 12 under Date", `Date,${MON.split(",").map((_, i) => i + 1).join(",")}\n` + lab((y) => `${y},${months(y)}`), /for each month\.$/],
    ["Year / Month", `Year / Month,${MON}\n` + lab((y) => `${y},${months(y)}`), /for each month\.$/]]) { const r = await p.go("t.csv", text, none); reads(r); assert.match(signed(r)[0], quote, name); }
  const r = await p.go("gn.csv", `Fund,,Year,${MON}\n` + YEARS.flatMap((y) => [`Core,Gross,${y},${months(y, B)}`, `Core,Net,${y},${months(y)}`]).join("\n"), choose("Core Net")); reads(r); assert.match(signed(r)[0], /in the rows that say “Core” and “Net”/);
});

test("a total of months that are in the file is left out and named; one of months that aren’t stops the report", async () => {
  for (const write of [(y) => `${y} Total`, (y) => `Total ${y}`, (y) => `FY${y}`, (y) => `Year ${y}`, (y) => `${y}`, (y) => `${y} YTD`, (y, q) => `Q${q} ${y}`]) {
    const quarter = /^Q/.test(write(2019, 1)), rows = R.flatMap((x, i) => [`${day(i)},${pct(x)}`, ...((i + 1) % (quarter ? 3 : 12) === 0 ? [`${write(2019 + Math.floor(i / 12), Math.floor((i % 12) / 3) + 1)},12.34%`] : [])]);
    const r = await p.go("t.csv", ["Month End,Net Return", ...rows].join("\n"), none); reads(r); assert.equal(signed(r).length, 2, write(2019, 1)); assert.match(r.unused, /a total of months that are in the file/, write(2019, 1)); assert.ok(r.unused.includes(write(2019, 1)));
  }
  const r = await p.go("t.csv", ["Month End,Net Return", "2018 Total,8.10%", ...R.map((x, i) => `${day(i)},${pct(x)}`)].join("\n"), none); reads(r); assert.match(r.why, /2018 Total.*a total of months that aren’t in the file/);
});

test("figures below the record are named and left out, but a return without a date we can read stops the report", async () => {
  const at = (...more) => ["Date,Net Return", ...R.map((x, i) => `${day(i)},${pct(x)}`), ...more].join("\n");
  const r = await p.go("s.csv", at("Winning Months,66%", "Skewness,0.31", "Compound Annual Return,8.8%"), none); reads(r); signed(r); assert.match(r.unused, /Winning Months.*Skewness.*figures about the record.*Compound Annual Return.*a row without a date/);
  const m = await p.go("s.csv", at("Current Month (est.),1.25%"), none); reads(m); assert.match(m.why, /Current Month.*a row without a date we can read/);
});

test("Interactive Brokers: a daily list in a report is read, a statement of trades is refused by its name", async () => {
  const perf = "Cumulative Performance Statistics"; let g = 1; const run = R.map((x) => (100 * ((g *= 1 + x / 100) - 1)).toFixed(6));
  const a = await p.go("pa.csv", ["Introduction,Header,Name,Account", "Introduction,Data,J Smith,U1234567", `${perf},Header,Date,U1234567 Return,SPXTR Return`, ...R.map((x, i) => `${perf},Data,${us(i)},${run[i]},${(i / 9).toFixed(4)}`)].join("\n"), choose("U1234567 Return", "percent")); reads(a); assert.match(signed(a)[0], /running totals come from a column.*“U1234567 Return”/);
  const s = await p.go("pa.csv", [`${perf},Header,Date,U7 Return`, ...[-0.63, -2.08, -1.44, 0.32, 2.08, 2.17, 3.22, 5.02, 7.7, 6.1, 9.9, 12.4, 15.2, 13.3, 18.9, 22.6].map((x, i) => `${perf},Data,${us(i)},${x}`)].join("\n"), choose("percent")); assert.match(s.asked[0].text, /running total/);
  const t = await p.go("ib.csv", ["Statement,Header,Field Name,Field Value", "Statement,Data,BrokerName,Interactive Brokers LLC", "Trades,Header,DataDiscriminator,Symbol,Date/Time,Quantity,Realized P/L", ...R.map((x, i) => `Trades,Data,Order,AAPL,"${day(i)}, 10:31:22",100,${x}`), "Trades,SubTotal,,AAPL,,0,12.5", "Trades,Total,,,,,99.5"].join("\n"), none); assert.ok(!t.shown); assert.match(t.err, /Interactive Brokers.*PortfolioAnalyst/);
  const x = await p.go("x.csv", ["Fund," + R.slice(0, 40).map((_, i) => day(i).slice(0, 7)).join(","), "Core," + R.slice(0, 40).map(pct).join(","), "Plus," + B.slice(0, 40).map(pct).join(",")].join("\n"), none); assert.match(x.err, /a column for each month/);
});

test("one unit for the whole column: a cell without its percent sign isn’t a hundred times larger", async () => {
  const cell = (x, i, f) => (i % 20 === 7 ? f(x) : pct(x)), of = (f) => ["Date,Net Return", ...R.map((x, i) => `${day(i)},${cell(x, i, f)}`)].join("\n");
  for (const f of [(x) => x.toFixed(2), (x) => (x / 100).toFixed(4)]) { const r = await p.go("u.csv", of(f), none); reads(r); signed(r); }
  const semi = await p.go("c.csv", ["Datum;Net Return (%)", ...R.map((x, i) => `${day(i)};${x.toFixed(2).replace(".", ",")}`), "Sharpe Ratio;1.25"].join("\n"), none); reads(semi);
});

test("account numbers are no dates and no returns", async () => {
  const r = await p.go("ids.csv", ["Account #,As Of,Net", ...R.map((x, i) => `20011231,${us(i)},${pct(B[i])}`), ...R.map((x, i) => `10001235,${us(i)},${pct(x)}`)].join("\n"), choose("10001235")); reads(r); signed(r);
  const one = await p.go("id.csv", ["Account Number,As Of,Net", ...R.map((x, i) => `10001234,${us(i)},${x}`)].join("\n"), choose("noticePct")); reads(one);
});

const list = (f, head = "Date,Net Return") => [head, ...R.map((x, i) => f(x, i))].join("\n"), told = (r) => signed(r).join(" ");
test("a column that says which returns are estimates is disclosed like a mark beside the number; an A for actual is not", async () => {
  for (const [head, a, b] of [["Status", "Final", "Estimate"], ["Est/Final", "F", "E"], ["Data Status", "Actual", "Preliminary"]]) { const r = await p.go("e.csv", list((x, i) => `${us(i)},${pct(x)},${i > 92 ? b : a}`, "Date,Net Return," + head), none); reads(r); assert.match(told(r), /marks 2 returns as estimates or with a note: October 2026; November 2026/, head); }
  const r = await p.go("a.csv", list((x, i) => `${us(i)},${pct(x)}${i > 92 ? "A" : ""}`), none); reads(r); assert.doesNotMatch(told(r), /marks/);
});

test("bullets and stars are blank months, the end of a period is its date, and a year on a line of its own counts for its months", async () => {
  for (const mark of ["•", "*"]) { const t = table(); t[1] = `2019,${mark},${mark},${months(2019).split(",").slice(2).join(",")}`; const r = await p.go("b.csv", t.join("\n"), none); reads(r, R.slice(2)); signed(r); assert.equal(r.unused, ""); }
  const first = (i) => us(i).replace(/\/\d+\//, "/1/");
  for (const text of [list((x, i) => `${first(i)},${us(i)},${pct(x)}`, "Start Date,End Date,Net TWR"), list((x, i) => `${first(i)} - ${us(i)},${pct(x)}`, "Period,Net Return")]) { const r = await p.go("s.csv", text, none); reads(r); assert.equal(r.days[0], "2019-01-31"); assert.equal(r.days[94], "2026-11-30"); signed(r); }
  const r = await p.go("y.csv", ["Month,Net Return", ...YEARS.flatMap((y) => [`${y},`, ...MON.split(",").map((m, k) => [m, R[(y - 2019) * 12 + k]]).filter((x) => x[1] !== undefined).map(([m, x]) => `${m},${pct(x)}`)]), "Best Month,4.21%"].join("\n"), none); reads(r); signed(r); assert.equal(r.days[94].slice(0, 7), "2026-11");
});

test("the growth of $1,000 beside the same table is no second record; another record still stops the report", async () => {
  const grown = (l) => { let g = 1000; return l.map((x, i) => `${day(i).slice(0, 7)},${(g *= 1 + x / 100).toFixed(2)}`); };
  const r = await p.go("g.csv", [...table(), "", "Date,Growth of $1000", ...grown(R)].join("\n"), none); reads(r); signed(r); assert.match(r.unused, /the same record as a value for each month/);
  const left = await p.go("g.csv", [...table().map((l) => ",," + l), "", ",Date,Growth of $1000", ...grown(R).map((l) => "," + l.replace(",", "-01,"))].join("\n"), none); reads(left); signed(left); assert.match(left.unused, /the same record as a value for each month/);      // its dates stand left of the years
  const o = await p.go("g.csv", [...table(), "", "Date,Growth of $1000", ...grown(B)].join("\n"), none); assert.match(o.why, /rows with dates, beside the table/);
});

test("yearly totals that only fit percents raise the question, with the reason", async () => {
  const q = R.map((x) => +(x / 9).toFixed(2)), rows = YEARS.map((y) => { const l = q.slice((y - 2019) * 12, (y - 2019) * 12 + 12); return [y, ...Array.from({ length: 12 }, (_, i) => l[i] ?? ""), (100 * (l.reduce((a, x) => a * (1 + x / 100), 1) - 1)).toFixed(2)].join(","); });
  // two quiet years fit either way; the others don’t
  const few = q.map((x, i) => (i < 24 ? (i % 2 ? 0.01 : -0.01) : x)), sum = YEARS.map((y) => { const l = few.slice((y - 2019) * 12, (y - 2019) * 12 + 12); return [y, ...Array.from({ length: 12 }, (_, i) => l[i] ?? ""), (100 * (l.reduce((a, x) => a * (1 + x / 100), 1) - 1)).toFixed(2)].join(","); }), f = await p.go("q.csv", [`Year,${MON},YTD`, ...sum].join("\n"), choose("noticePct")); reads(f, few);
  const r = await p.go("q.csv", [`Year,${MON},YTD`, ...rows].join("\n"), choose("noticePct")); reads(r, q); assert.match(r.asked[0].text, /your totals for the year fit percents/); assert.doesNotMatch(r.asked[0].text, /large/);
});

test("files with a column for each month say so, a pasted table says why it can’t be dated, and fees are not offered first", async () => {
  const cols = (f) => ["Name,Ticker," + R.map((_, i) => f(day(i).slice(0, 7))).join(","), "Core,LSCEX," + R.join(",")].join("\n"); for (const f of [(m) => m, (m) => `Monthly Return ${m} Base Currency`]) { const r = await p.go("m.csv", cols(f), none); assert.match(r.err, /a column for each month/); }
  const r = await p.go("p.txt", table().join("\n").replace(/,+/g, " "), none); assert.ok(r.shown); assert.match(r.why, /fewer than twelve cells.*copy the table from a spreadsheet/);
  let v = 2e5; const f = await p.go("f.csv", list((x, i) => { const a = v; v *= 1 + x / 100; return `${us(i)},$${a.toFixed(2)},$${(v - a).toFixed(2)},$0.00,$${v.toFixed(2)}`; }, "Month,Beginning balance,Market change,Net advisory fees,Ending balance"), (q) => { assert.notEqual(q.options[0].name, "Net advisory fees"); return null; }); assert.equal(f.asked[0].kind, "column");
});

test("PortfolioAnalyst’s comparison with a market, whose headings are written together, is read", async () => {
  const part = "Time Period Benchmark Comparison", run = (r) => ["Introduction,Header,Name,Account,Alias,BaseCurrency", "Introduction,Data,J Smith,U1234567,,USD", `${part},Header,Date,BM1,BM1Return,U1234567,U1234567Return`, ...R.map((x, i) => `${part},Data,${us(i)},SPXTR,${B[i]},U1234567,${x}`), ...r].join("\n");
  for (const more of [[], ["Allocation by Asset Class,Header,Date,Cash,Equities,NAV", "Allocation by Asset Class,Data,11/30/26,1000,139000,140000"]]) { const r = await p.go("ib.csv", run(more), (q) => (q.kind === "column" ? choose("U1234567Return")(q) : q.options.find((o) => o.id === "noticePct").id)); reads(r); assert.equal(r.days.length, 95); }
});

test("a month to date, added after the month ended, is not taken for the whole month", async () => {
  const body = list((x, i) => `${us(i)},${pct(x)}`).split("\n"), cut = (n, d) => [...body.slice(0, n), body[n].replace(/\/\d+\//, `/${d}/`)].join("\n");      // 94 rows: up to October 2026
  let r = await p.go("m.csv", cut(94, 20), none); reads(r, R.slice(0, 94)); assert.match(r.why, /The last date in your file, 2026-10-20, is before the end of its month.*date it 2026-10-31/); r = await p.go("m.csv", cut(94, 30), none); signed(r);
  const mid = [body[0], ...body.slice(1).map((l) => l.replace(/\/\d+\//, "/15/"))].join("\n"); r = await p.go("m.csv", mid, none); reads(r); signed(r);
});

test("returns before their dates, with a tab between, under the name of each account: the names are asked about", async () => {
  const part = (v) => v.map((x, i) => `${pct(x)}\t${day(i).replace(/-/g, "")}`), r = await p.go("t.txt", ["Smith IRA\t", "Performance\tMonth", ...part(R), "Total Portfolio\t", ...part(B)].join("\n"), choose("Smith IRA")); assert.equal(r.asked[0].kind, "name"); reads(r); signed(r);
});

test("row numbers after an empty first column are no second column of returns", async () => {
  for (const lead of ["", ","]) { const r = await p.go("n.csv", list((x, i) => `${lead}${i + 1},${pct(x)},${us(i)}`, lead + ",Composite Net Return,Date"), none); reads(r); signed(r); }
});

test("a footnote below account numbers, on a sheet that begins with an empty column, does not hide that there are several accounts", async () => {
  const rows = R.flatMap((x, i) => [`10001234,${us(i)},${pct(x)}`, `10001311,${us(i)},${pct(B[i])}`]), r = await p.go("a.csv", [",Account #,Date,Net Return", ...rows.map((l) => "," + l), ",Past performance is not indicative of future results.,,"].join("\n"), choose("10001311")); assert.equal(r.asked[0].kind, "name"); reads(r, B); signed(r);
});
