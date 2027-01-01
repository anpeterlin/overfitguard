// The thirteenth round: arithmetic decides, or the person; a heading only suggests.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { auditPage } from "./auditpage.mjs";

const need = createRequire(import.meta.url), I = need("../ingest.js"), T = need("../trackrecord.js"), P = need("../proof.js"), XLSX = need("../vendor/xlsx.full.min.js");
const p = await auditPage(), N = 84, pct = (x) => x.toFixed(2) + "%", day = (i) => new Date(Date.UTC(2020, i + 1, 0)).toISOString().slice(0, 10), first = (i) => new Date(Date.UTC(2020, i, 1)).toISOString().slice(0, 10);
const dice = (s) => () => { s = (s + 0x6d2b79f5) | 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }, bell = (u) => () => Math.sqrt(-2 * Math.log(1 - u())) * Math.cos(2 * Math.PI * u());
const z = bell(dice(13)), R = Array.from({ length: N }, () => +(1.1 + 1.5 * z()).toFixed(2)), none = (q) => { throw new Error("no question was due: " + q.text); };
const reads = (r, l = R) => { assert.equal(r.err, ""); assert.ok(r.shown, "a result"); assert.deepEqual(r.values.map((x) => +(x * 100).toFixed(2)), l); };
const signed = (r) => { assert.ok(r.signed && r.signed.attestation, r.why || r.banner || JSON.stringify(r.signed)); return r.signed.attestation.asserted.submitted.text.join(" "); };
const choose = (...names) => { const l = [...names], f = (q) => { if (q.kind === "flows") return "flowsNone"; const n = l.shift(), o = q.options.find((x) => x.name === n || x.id === n || x.text === n); assert.ok(o, `“${n}” among ${q.options.map((x) => x.name || x.text || x.id).join(" | ")}`); return o.id; }; f.left = l; return f; };
const csv = (head, row, n = N) => [head.join(","), ...Array.from({ length: n }, (_, i) => row(i).join(","))].join("\n") + "\n";

test("two columns of dates: the one that ends the period is used, and the other is named", async () => {
  const said = "The dates come from “EndDate”, which is one period later and so ends each period. Not used: “BeginDate”.";
  let r = await p.go("a.csv", csv(["BeginDate", "EndDate", "Net Return"], (i) => [first(i), day(i), pct(R[i])]), none); reads(r); assert.ok(r.read.includes(said), r.read); assert.ok(signed(r).includes(said)); assert.match(r.read, /2020-01-31 to 2026-12-31/);
  r = await p.go("a.csv", csv(["Prior Date", "Date", "Net Return"], (i) => [day(i - 1), day(i), pct(R[i])]), none); reads(r); assert.match(signed(r), /The dates come from “Date”.*Not used: “Prior Date”/);
  // Nothing in the days decides: the person does, and it is signed as their choice.
  const two = csv(["Report Date", "Period", "Net Return"], (i) => [day(i + 1), day(i), pct(R[i])]), want = choose("Period"); r = await p.go("a.csv", two, want); reads(r); assert.equal(want.left.length, 0); assert.match(r.read, /2020-01-31 to 2026-12-31/); assert.match(signed(r), /The issuer chose .*“Period”.*“Report Date”/);
  const t = T.read(two, {}); assert.ok(JSON.stringify(t).length); assert.ok((t.grid.open || []).some((o) => o.key === "when"), "the track record check asks too");
  const m = (head) => csv([...head, "SPY"], (i) => [day(i - 1), day(i), (400 * 1.01 ** i).toFixed(2)], 30), price = P.readMarket(m(["Prior Date", "Date"])); assert.match(price.dateNote, /“Date”/); assert.throws(() => P.readMarket(m(["Date", "XQ"])), /dates/);
});

test("a total that starts again each January is asked about under any heading", async () => {
  const soFar = (each) => { let c = 1; return R.map((x, i) => { if (i % each === 0) c = 1; c *= 1 + x / 100; return +((c - 1) * 100).toFixed(2); }); }, ytd = soFar(12);
  for (const h of ["Calendar Year So Far", "XQ", "Jahr bis heute", "Return"]) {
    const file = csv(["Date", h], (i) => [day(i), pct(ytd[i])]); let r = await p.go("y.csv", file, (q) => { assert.equal(q.text.includes(`The numbers under “${h}” look like a running total that starts again each January`), true, q.text); return "noticeTotal"; }); assert.match(r.err, /needs the result of each period/); assert.ok(!r.shown);
    r = await p.go("y.csv", file, () => "noticeOwn"); reads(r, ytd); assert.match(signed(r), /look like a running total that starts again each January, not the return of each period\. The issuer says that each number is the return of its own period\./);
    const q = T.largeQ(T.read(file, {}), {}); assert.equal(q[0].id, "own"); assert.ok(q[0].must && q[0].ask);
  }
  assert.equal(I.startsAgain(soFar(3), R.map((_, i) => Date.parse(day(i))), 12), "quarter"); assert.ok(I.candidatesAsReturns({ a: R, b: ytd }, { days: R.map((_, i) => Date.parse(day(i))), ppy: 12, signed: {} }).error.includes("“b” looks like a running total"));
});

test("ordinary returns are not taken for a running total: under 1 in 1,000, also where one month leans on the last", () => {
  const u = dice(7), b = bell(u); let wrong = 0, all = 0, missed = 0, totals = 0; const kinds = [() => 0.9 + 1.5 * b(), () => 0.5 + 2.5 * b(), () => 0.8 + 0.1 * b(), (() => { let e = 0; return () => 0.6 + (e = 0.2 * e + 1.5 * b()); })(), () => 0.6 + b() / Math.sqrt((b() ** 2 + b() ** 2 + b() ** 2 + b() ** 2 + b() ** 2) / 5)];
  for (const n of [24, 36, 60, 84, 120]) { const days = Array.from({ length: n }, (_, i) => Date.UTC(2019, 4 + i, 0)); for (const f of kinds) for (let k = 0; k < 400; k++) { const v = Array.from({ length: n }, f); all++; if (I.startsAgain(v, days, 12)) wrong++; if (k < 40 && n > 36) { totals++; let c = 1; if (!I.startsAgain(v.map((x, i) => { if (new Date(days[i]).getUTCMonth() === 0) c = 1; c *= 1 + x / 100; return (c - 1) * 100; }), days, 12)) missed++; } } }
  assert.ok(wrong / all < 0.001, `${wrong} of ${all}`); assert.ok(missed / totals < 0.05, `${missed} of ${totals}`);
});

test("a count is a count, whatever its heading, and never a second name", async () => {
  const up = (i) => 5 + Math.floor(i / 17);
  for (const h of ["Class", "Accounts in Composite", "Fund Rating", "XQ"]) { const r = await p.go("c.csv", csv(["Date", "Net Return", h], (i) => [day(i), pct(R[i]), up(i)]), none); reads(r); assert.doesNotMatch(signed(r), /more than one name/); }
  // A number that jumps once is an account.
  const acct = (i) => (i < 40 ? 81234567 : 91230000), r = await p.go("c.csv", csv(["Date", "Net Return", "Account"], (i) => [day(i), pct(R[i]), acct(i)]), choose("All of the rows")); reads(r); assert.match(signed(r), /more than one name, one after the other: “81234567” and “91230000”/);
});

const book = (sheets) => { const w = XLSX.utils.book_new(); for (const [n, rows] of sheets) XLSX.utils.book_append_sheet(w, XLSX.utils.aoa_to_sheet(rows), n); return [...new Uint8Array(XLSX.write(w, { type: "array", bookType: "xlsx" }))]; };
const year = (k, head = "Return", more = {}) => [String(2020 + k), [...(more.top ? [[more.top]] : []), ["Date", head, ...(more.col ? [more.col] : [])], ...Array.from({ length: 12 }, (_, m) => [day(k * 12 + m), pct(R[k * 12 + m]), ...(more.col ? [m === 3 ? "new broker" : ""] : [])])]];

test("a sheet for each year: what is left out of the record is named, with why", async () => {
  const seven = (f) => book(Array.from({ length: 7 }, (_, k) => f(k)));
  const gn = seven((k) => year(k, k < 1 ? "Return" : "Net Return")), why = "One sheet with numbers isn’t in this record: “2020” (its returns are headed “Return”).";
  let r = await p.go("b.xlsx", gn, (q) => { if (q.options.length) assert.ok(q.text.includes(why), q.text); return choose("One record, in 6 sheets")(q); }); reads(r, R.slice(12)); assert.ok(r.read.includes(why), r.read); assert.ok(signed(r).includes(why));
  r = await p.go("b.xlsx", gn, choose("One record, in 7 sheets")); reads(r); assert.match(signed(r), /don’t all stand under the same heading: “Return” on “2020”, “Net Return” on 6 sheets\./);
  const l = I.joins(Array.from({ length: 7 }, (_, k) => ({ name: String(2020 + k), csv: year(k, k < 3 ? "Gross Return" : "Net Return")[1].map((x) => x.join(",")).join("\n") }))); assert.deepEqual(l.map((x) => x.names.length), [4, 3]);      // before and after fees: side by side, never together
  r = await p.go("b.xlsx", seven((k) => year(k, k < 1 ? "Returns" : "Return")), choose("One record, in 7 sheets")); reads(r);
  r = await p.go("b.xlsx", seven((k) => year(k, "Return", k < 1 ? { col: "Comment" } : {})), choose("One record, in 7 sheets")); reads(r);
  r = await p.go("b.xlsx", seven((k) => year(k, "Return", k < 1 ? { top: "Managed at prior firm." } : {})), choose("One record, in 7 sheets")); reads(r); assert.match(signed(r), /Above the returns on “2020” the file says: “Managed at prior firm\.” They/);
  r = await p.go("b.xlsx", book([["Live", year(0)[1].concat(year(1)[1].slice(1))], ["Backtest", year(2)[1].concat(year(3)[1].slice(1))]]), choose("Live")); assert.match(r.read, /One sheet with numbers isn’t in this record: “Backtest”\./);
});
