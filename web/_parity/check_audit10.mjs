// More files as people really write them, added to the audit page as a person would. Each once lost a column or rows without a word, got a false sentence signed, or was refused though it says everything.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { auditPage } from "./auditpage.mjs";

const I = createRequire(import.meta.url)("../ingest.js");
const p = await auditPage(), N = 95, pct = (x) => x.toFixed(2) + "%";
const R = Array.from({ length: N }, (_, i) => +(0.7 + 1.9 * Math.sin(i * 1.7) + 0.6 * Math.cos(i * 0.61)).toFixed(2)), B = R.map((x, i) => +(x * 0.8 + 0.3 * Math.sin(i)).toFixed(2));
const day = (i) => new Date(Date.UTC(2019, i + 1, 0)).toISOString().slice(0, 10), us = (i) => day(i).replace(/(\d+)-(\d+)-(\d+)/, "$2/$3/$1"), grown = (l, from = 10000) => { let v = from; return l.map((x) => Math.round(v *= 1 + x / 100)); };
const none = () => { throw new Error("no question was due"); }, reads = (r, l = R) => { assert.equal(r.err, ""); assert.ok(r.shown, "a result"); assert.deepEqual(r.values.map((x) => +(x * 100).toFixed(2)), l); };
const signed = (r) => { assert.ok(r.signed && r.signed.attestation, r.why || r.banner || JSON.stringify(r.signed)); return r.signed.attestation.asserted.submitted.text; };
const choose = (...names) => { const l = [...names]; return (q) => { if (q.kind === "flows") return "flowsNone"; const n = l.shift(), o = q.options.find((x) => x.name === n || x.id === n || x.text === n); assert.ok(o, `“${n}” among ${q.options.map((x) => x.name || x.text || x.id).join(" | ")}`); return o.id; }; };

test("whole numbers under Fund, Portfolio or Account are a value the person can choose, and are never set aside in silence", () => {
  const P = grown(R), S = grown(B);
  for (const [a, b] of [["ABC Growth Fund", "S&P 500 TR"], ["Portfolio", "Benchmark"], ["Composite", "Index"], ["Account", "Deposits"], ["Fund", "Market"], ["Model Portfolio", "SPY"], ["Class A", "Russell 2000"]]) {
    const r = I.parseInput([`Date,${a},${b}`, ...P.map((x, i) => `${us(i)},${x},${S[i]}`)].join("\n")); assert.deepEqual(r.choices.map((c) => c.name), [a, b], a); assert.equal(r.ask, true, a);
  }
  const flat = I.parseInput(["Date,Portfolio,Benchmark", ...grown(R, 100).map((x, i) => `${us(i)},${x},${S[i]}`)].join("\n")); assert.equal(flat.choices[0].name, "Portfolio", "an index of 100 in whole numbers comes back to the same number");
  const first = I.parseInput(["Portfolio,Date,Benchmark", ...P.map((_, i) => `${10000 + i * i},${us(i)},${S[i]}`)].join("\n")); assert.equal(first.choices.length, 2, "a value that only rises is no row number");
});

test("account numbers and row numbers are no returns, and the person is told", () => {
  const two = (head, a, b) => I.parseInput([`${head},Date,Net`, ...[a, b].flatMap((n) => R.map((x, i) => `${n},${us(i)},${pct(x)}`))].join("\n"));
  for (const head of ["Account", "Portfolio", "Account Number", "Fund Code"]) assert.deepEqual(two(head, 10001, 10002).names.list.map((x) => x.name), ["10001", "10002"], head);
  const one = (head, f) => I.parseInput([`${head},Date,Net`, ...R.map((x, i) => `${f(i)},${us(i)},${pct(x)}`)].join("\n"));
  for (const [head, f, why] of [["Account", () => 12345678, /account numbers/], ["Portfolio ID", () => 7, /account numbers/], ["Trade ID", (i) => 900 + ((i * 37) % 95), /account numbers/], ["Row", (i) => i + 1, /row numbers/], ["", (i) => i, /row numbers/]]) { const r = one(head, f); assert.deepEqual(r.choices.map((c) => c.name), ["Net"], head); assert.match(I.unusedNote(r).rest, why, head); assert.equal(I.unusedNote(r).stop, ""); }
});

test("a column of whole, rising dates is the dates, whatever its heading adds", () => {
  const c = (i) => day(i).replace(/-/g, "");
  for (const [head, f] of [["Date ID", c], ["Period ID", (i) => c(i).slice(0, 6)], ["Account Month", (i) => c(i).slice(0, 6)], ["Portfolio Date", c], ["Date Code", c], ["Month No.", (i) => c(i).slice(0, 6)], ["Fund", c]]) { const r = I.parseInput([`${head},Net Return`, ...R.map((x, i) => `${f(i)},${pct(x)}`)].join("\n")); assert.equal(r.ppy, 12, head); assert.equal(r.to, "2026-11-30", head); }
  const acct = I.parseInput(["Account,Date,Net", ...R.map((x, i) => `20190131,${us(i)},${pct(x)}`)].join("\n")); assert.equal(acct.from, "2019-01-31"); assert.equal(acct.ppy, 12);
});

test("the last month under a word we can’t place is named and stops a report; words that name figures don’t", async () => {
  const f = (last) => ["Month,Net Return", ...R.slice(0, 94).map((x, i) => `${us(i)},${pct(x)}`), ...last].join("\n");
  for (const w of ["November", "Nov", "Nov*", "Nov Est", "Nov. Est.", "November (est)", "Estimate", "Estimated", "Flash", "Preliminary", "Unaudited", "Period to date", "Most recent", "Newest", "Month", "Final month"]) { const r = I.parseInput(f([w + ",0.86%"])); assert.equal(r.values.length, 94, w); assert.match(I.unusedNote(r).stop, /row 96 .*0\.86%/, w); assert.match(I.reportProblem({ ppy: 12, dated: true, unused: r.unused }), /didn\u2019t use everything/); }
  const r = await p.go("nov.csv", f(["November,0.86%"]), none); assert.ok(r.shown); assert.match(r.unused, /row 96 “November, 0.86%”.*without a date/); assert.match(r.why, /didn’t use everything/); assert.ok(!r.signed);
  for (const w of ["Average", "Information ratio", "Sharpe ratio", "Best month", "Win rate", "Profit factor", "Management fee", "% positive months", "Since inception", "Risk-free rate", "Expense ratio", "Minimum investment"]) assert.equal(I.unusedNote(I.parseInput(f([w + ",1.2%"]))).stop, "", w);
});

test("In and Out, Open and Close beside one return a month are no pairs of a trade list", async () => {
  for (const [head, a, b] of [["Data", "In", "Out"], ["Sample", "In-Sample", "Out-of-Sample"], ["Period", "In-sample", "Out-of-sample"], ["Position", "In", "Out"], ["Market", "In market", "Out of market"], ["Signal", "Open", "Close"]]) for (const mix of [(i) => i < 60, (i) => i % 3 > 0]) {
    const r = I.parseInput([`Date,Net Return,Index Price,${head}`, ...R.map((x, i) => `${us(i)},${pct(x)},${3000 + i * ((i % 3) - 1)},${mix(i) ? a : b}`)].join("\n")); assert.equal(r.values.length, N, head); assert.equal(r.tradeLog, false, head);
  }
  const days = Array.from({ length: 60 }, (_, i) => new Date(Date.UTC(2024, 0, 1 + 3 * i)).toISOString().slice(0, 10)), tv = I.parseInput(["Trade #,Type,Date,Profit %", ...days.flatMap((d, i) => [`${i + 1},Entry long,${d},1.${i}%`, `${i + 1},Exit long,${d},1.${i}%`])].join("\n")); assert.equal(tv.trades, 60);
});
