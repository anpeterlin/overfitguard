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
