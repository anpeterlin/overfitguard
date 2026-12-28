// The table of columns, held to the calculation on random files: whatever moves a fee was on the table the person confirmed.
// For each random file, every entry of every column is changed in turn and the fees are worked out again.
// Run: node --test web/_parity/check_feeshown.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url), F = require("../feecheck.js"), B = require("../feebill.js"), P = require("../proof.js");
const S = { method: "tiered", tiers: [{ upTo: 1e6, rate: 0.01 }, { upTo: Infinity, rate: 0.006 }] }, base = { ppy: 4, days: "period", from: "2026-07-01", to: "2026-09-30", households: true, schedules: [S], minimum: 0, tolerance: 1, basis: "end" };
let seed = 20261228; const R = () => (seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648, pick = (l) => l[Math.floor(R() * l.length)];
// headings a firm might use, each with entries that fit and some that don't
const POOL = [
  ["Household", ["Lee", "Ng", "Kim", "", "n/a", "Client"]], ["Relationship", ["Lee", "Ng", ""]], ["Agreed rate", ["1%", "0.75%", "0.5%", "", "Standard", "see file"]], ["Advisory fee", ["0.8%", "1.1%", "", "2400"]],
  ["Flat fee", ["", "", "2400", "500"]], ["Frequency", ["Quarterly", "Annual", "Monthly", ""]], ["Minimum annual fee", ["", "5000", "9000"]], ["Min Qtr Fee", ["", "2000"]], ["Fee cap", ["", "3000"]], ["Discount", ["", "10%", "25"]],
  ["Excluded", ["", "50000", "200000"]], ["Excluded ($000s)", ["", "50"]], ["Do not bill", ["", "Yes", "No"]], ["Billable", ["Yes", "No", ""]], ["Bill client monthly", ["Yes", "No", ""]], ["Hold", ["", "Yes"]], ["Account status", ["Active", "Closed", "Pending", ""]],
  ["Extra charge", ["", "40"]], ["Date opened", ["", "8/1/2026", "1/1/2020"]], ["Date closed", ["", "8/31/2026", "5/1/2026"]], ["How paid", ["Deduct", "Check", "", "Zelle"]], ["Notes", ["", "Call in May", "No fee until 2027", "10% off", "Do not bill"]],
  ["Tier", ["Gold", "Silver"]], ["Rep", ["JT", "MB"]], ["Restricted", ["", "20000"]], ["", ["", "per quarter", "x"]], ["Fee schedule", ["", "Standard"]], ["Risk score", ["5", "7"]]
];
const line = (l) => l.join(",") + "\n", file = (heads, rows) => line(["Account", ...heads.map((h) => h[0])]) + rows.map((r, i) => line(["A" + (i + 1), ...r])).join("");
const read = (csv, map) => { try { return F.terms(csv, map || null); } catch (e) { assert.ok(e.grid, e.stack); return e.grid; } };
const table = (csv, kept) => { const g = read(csv), auto = F.columns(g, null, { grids: [g] }), r = kept ? F.recall(auto, kept) : { l: auto }, l = F.columns(g, r.l, { grids: [read(csv, F.mapOf(r.l))] }); return Object.assign(l, { auto, same: F.settled(l) && r.same }); };
/** Each account's fee, or why it is held, as the calculation has it with these answers; with what else a client would notice. */
const outcome = (csv, l) => { const v = line(["Account", "Value"]) + ["A1,900000", "A2,500000", "A3,300000", "A4,1200000"].join("\n") + "\n"; try { const b = B.run({ ...base, billing: v, terms: csv, maps: { terms: F.mapOf(l) } }), out = {}; b.r.rows.forEach((x) => { out[x.id] = x.charged + (x.byBill ? " by bill" : " taken"); }); b.r.loose.forEach((x) => { if (x.cause === "unread") out[x.id] = "held"; }); return out; } catch (e) { assert.ok(e instanceof P.ProofError, e.stack); return /^No account could/.test(e.message) ? { A1: "held", A2: "held", A3: "held", A4: "held" } : { stop: e.message.slice(0, 40) }; } };
const shown = (q, x) => !x || x === "n/a" ? q.seen.empty > 0 : [...q.seen.top, ...q.seen.more].some((s) => s.replace(/ \([\d,]+\)$/, "") === x) || q.e && q.e.n > 0 && /^[Ll]owest/.test(q.seen.top[0] || "");
/** The table with "Not used" chosen for every column it asks about. */
const settle = (csv) => { let l = table(csv); const auto = l.auto; for (const q of l.filter((z) => z.use === null)) l = F.choose(l, q.j, ""); const g = read(csv, F.mapOf(l)); return Object.assign(F.columns(g, l, { grids: [g] }), { auto }); };
/** A note such as "Do not bill" in a column that isn't used: the account is held and named, never charged another fee. */
const note = (q, was, now, diff) => /^(Notes|Account status)$/.test(q.name) && diff.every((id) => was[id] === "held" || now[id] === "held");
/** An account that left a family for a name of its own, as new clients bring every quarter, isn't asked about: the run says so by name, against the saved record. */
const left = (csv, l, next, t) => { const v = "Account,Value\nA1,900000\nA2,500000\nA3,300000\nA4,1200000\n", go = (terms, z, x) => B.run({ ...base, billing: v, terms, maps: { terms: F.mapOf(z) }, ...x }), first = outcome(csv, l).A1 === "held"; if (first) return true;      // never billed, so there is no last time
 const rec = F.readSnapshot(B.reportHtml(go(csv, l), { firm: "A", prepared: "2026-10-01", files: [], full: true })), b = go(next, t, { from: "2026-10-01", to: "2026-12-31", previous: rec }); return b.problems.some((p) => p.id === "A1" && /^It (was in the family|had no family)/.test(p.text)); };
const N = 220, W = 4;
const firm = () => { const n = 2 + Math.floor(R() * 4), heads = []; while (heads.length < n) { const h = pick(POOL); if (!heads.includes(h)) heads.push(h); } return { heads, rows: Array.from({ length: W }, () => heads.map((h) => pick(h[1]))) }; };

test("every account whose fee changes when an entry changes was covered by the table: the column was in it, with that entry, and with a use or a question", () => {
  let moved = 0, files = 0; for (let k = 0; k < N; k++) {
    const { heads, rows } = firm(), csv = file(heads, rows), l = settle(csv); files++; heads.forEach((h, j) => { if (h[0] || rows.some((r) => r[j])) assert.ok(l.some((q) => q.j === j + 1), "missing: " + h[0] + "\n" + csv); });
    const was = outcome(csv, l); if (was.stop) continue;
    heads.forEach((h, j) => { const q = l.find((z) => z.j === j + 1); rows.forEach((r, i) => { for (const x of new Set(h[1])) { if (x === r[j]) continue; const next = rows.map((z, n) => (n === i ? z.map((c, m) => (m === j ? x : c)) : z)), now = outcome(file(heads, next), l), diff = Object.keys({ ...was, ...now }).filter((id) => was[id] !== now[id]); if (!diff.length) continue;
      moved++; const tell = `${h[0]} of A${i + 1}, \u201c${r[j]}\u201d to \u201c${x}\u201d, moves ${diff.join()}\n${csv}${JSON.stringify([was, now])}`; assert.ok(q, tell); assert.ok(q.use || note(q, was, now, diff), "the table says \u201cNot used\u201d, but it was used: " + tell); assert.ok(shown(q, r[j]), "the entry isn\u2019t in the table: " + tell); } }); }); }
  assert.ok(moved > 1500, moved + " changes moved a fee, in " + files + " files");
});

test("a confirmation is never carried over to a file with an entry nobody has seen in a column that is used, when the entry moves a fee", () => {
  let asked = 0, quiet = 0; for (let k = 0; k < N; k++) {
    const { heads, rows } = firm(), csv = file(heads, rows), l = settle(csv); if (F.unsaid(l)) continue; const kept = JSON.parse(JSON.stringify(F.confirmed(l, l.auto))); assert.ok(table(csv, kept).same || l.some((q) => q.need), "the same file again\n" + csv);
    heads.forEach((h, j) => { const have = new Set(rows.map((r) => r[j].toLowerCase())); for (const x of h[1]) { if (have.has(x.toLowerCase()) || !/[a-z]/i.test(x)) continue; const next = rows.map((z, n) => (n ? z : z.map((c, m) => (m === j ? x : c)))), t = table(file(heads, next), kept); if (!t.same) { asked++; continue; } quiet++; const was = outcome(csv, l), now = outcome(file(heads, next), t), diff = Object.keys({ ...was, ...now }).filter((id) => was[id] !== now[id]); const q = l.find((z) => z.j === j + 1); assert.ok(!diff.length || note(q, was, now, diff) || q.use === "house" && left(csv, l, file(heads, next), t), `${h[0]}: \u201c${x}\u201d is new and nobody was asked\n${csv}`); } }); }
  assert.ok(asked > 150, asked + " asked, " + quiet + " not");
});
