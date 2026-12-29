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
