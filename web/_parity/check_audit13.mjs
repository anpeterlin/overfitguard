// The rule of the thirteenth review: every money column and every repeated row of a billing file is explained by arithmetic on every row, or by the person.
// Each test here gave a wrong letter, a wrong sum or "All fees match" without a word before. check_feeblind.mjs holds thousands of made-up files to the same rule.
//   node --test web/_parity/check_audit13.mjs
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync, readdirSync } from "node:fs";
import { press } from "./clerk.mjs";
import { open } from "./page.mjs";
const require = createRequire(import.meta.url), F = require("../feecheck.js"), Y = require("../feeyear.js"), P = require("../proof.js");
const FLAT = { method: "tiered", tiers: [{ upTo: Infinity, rate: 0.01 }] }, Q = { ppy: 4, days: "period", from: "2026-07-01", to: "2026-09-30", households: true, schedules: [FLAT], minimum: 0, tolerance: 1, basis: "end", terms: null }, M = { firm: "Firm A", prepared: "2026-10-05", files: [], full: true }, PS = Y.periods("2026-01-01", 4);
const list = (csv) => { let g; try { g = F.billing(csv, null, "end"); } catch (e) { if (!e.grid) throw e; g = e.grid; } return F.columns(g); }, asked = (csv) => { try { F.check({ ...Q, billing: csv }); } catch (e) { assert.ok(e instanceof P.ProofError, e.stack); return e.message; } return ""; };
const test1 = (csv, l) => { assert.equal(F.unsaid(l), ""); return F.check({ ...Q, billing: csv, maps: { billing: F.mapOf(l) } }); }, say = (csv, fee, said = {}) => { let l = list(csv); if (fee) l = F.choose(l, l.find((q) => q.name === fee).j, "fee"); return test1(csv, press(F, l, Object.fromEntries(Object.entries(said).map(([k, v]) => ["What is \u201c" + k + "\u201d?", v])))); };
const plain = (h) => h.replace(/<(script|style)[\s\S]*?<\/\1>/g, " ").replace(/<[^>]+>/g, " ").replace(/&middot;/g, "\u00b7").replace(/\s+/g, " "), V = (f) => [400000, 800000, 1200000].map(f);

test("1, 2: an advisory fee, another fee and a total: we ask which amount the agreed rate gives, and no answer gives a refund that isn't owed", () => {
  for (const a of ["Advisory Fee", "Asset Management Fee", "Asset-Based Fee", "Fee on Assets", "AUM Management Fee", "Value-Based Fee", "Investment Consulting Fee", "Service Fee", "Retainer Fee", "Wealth Planning Fee", "Platform Fee", "Column7"]) for (const [b, c] of [["Other Fees", "Total Fee"], ["Financial Planning Fee", "Total Due"], ["Tax", "Total"], ["Column8", "Column9"]]) {
    const csv = `Account,Market Value,${a},${b},${c}\n41000001,800000,2000,0,2000\n41000002,400000,1000,300,1300\n41000003,1200000,3000,0,3000\n`, m = asked(csv); assert.match(m, /^Account 41000002 has \$1,000\.00 under .*, \$300\.00 under .* and \$1,300\.00 under .*\. Which amount should your agreed rate give\?/, a + b);
    const l = list(csv), q = l.quiz[0]; assert.ok(q.opts.some((o) => /\$1,000\.00/.test(o[1])) && q.opts.some((o) => /\$1,300\.00/.test(o[1])), "the management fee is a choice"); assert.ok(!q.opts.some((o) => /\$300\.00/.test(o[1])), "the small one isn't"); assert.equal(q.v, null, "never pressed for the person");
    const r = say(csv, a); assert.deepEqual([r.over, r.under, r.bad.length], [0, 0, 0], a + b + c); assert.ok(r.asides.length === 1 && r.asides[0].up === 300 || r.partAsks.length === 1, "the other amount is named"); }
});

test("3: what was billed or taken in all is held against the fee, and a difference nothing explains is a finding of its own", () => {
  for (const h of ["Advisory Fee,Amount Debited", "Calculated Fee,Billed Fee", "Calculated Fee,Prior Period Adjustment,Billed Fee"]) {
    const three = h.split(",").length === 3, row = (id, v, f, t) => [id, v, f, ...(three ? [0] : []), t].join(), csv = `Account,Value,${h}\n` + [row(1, 400000, 1000, 1150), row(2, 800000, 2000, 2000), row(3, 1200000, 3000, 3000), row(4, 400000, 1000, 1000), row(5, 400000, 1000, 1000)].join("\n") + "\n";
    const r = say(csv, h.split(",")[0], { [h.split(",").pop()]: "paid" }), page = plain(F.body(r, M)), rec = plain(F.reportHtml(r, M)); assert.deepEqual(r.gaps.map((g) => [g.id, g.gap]), [["1", 150]], h); assert.doesNotMatch(page, /All \d+ fees match/, h); assert.match(page, /More was taken than these amounts explain/, h); assert.match(rec, /More was taken than these amounts explain/, h);
    assert.match(F.fixesCsv(r, 0, M.prepared), /\n1,find out: more was taken than these amounts explain,150\.00,/, h); }
  // also with the year
  const csv = "Account,Value,Advisory Fee,Amount Debited\n1,400000,1000,1150\n2,800000,2000,2000\n3,1200000,3000,3000\n4,400000,1000,1000\n5,400000,1000,1000\n", y = year([1, 2, 3, 4].map((q) => [`Q${q} 2026.csv`, (q === 2 ? csv : csv.replace("1000,1150", "1000,1000")).replace(/^(\d),(\d+),(\d+),(\d+)$/gm, (_, i, v, f, t) => `${i},${v * (1 + q / 10)},${f * (1 + q / 10)},${t - f * (1 - q / 10) * 0 + f * q / 10}`)]), (l) => press(F, l)); assert.doesNotMatch(plain(Y.body(y, M)), /All \d+ fees match/); assert.match(plain(Y.body(y, M)), /\$150\.00/);
});

/** The yearly test on files with the answers that pick gives. */
function year(files, pick, x = {}) { const sorted = files.map(([name, csv]) => { const f = { name, csv }, s = Y.sort(f, PS, "end", {}), l = pick(F.columns(s.g)); assert.equal(F.unsaid(l), ""); const t = Y.sort(f, PS, "end", { map: F.mapOf(l) }); assert.equal(t.err, ""); return t; }); return Y.run({ ...Q, ...x, periods: Y.gather(sorted, PS, "end") }); }

test("4: several rows for one account are never added up without a word", () => {
  const csv = (k, a, b) => `Account Number,Description,Market Value,Fee\n1,${k[0]},400000,1000\n1,${k[1]},400000,${a}\n2,${k[0]},800000,2000\n3,${k[0]},1200000,${b}\n`;
  for (const [k, a, r1, r2] of [[["Advisory", "Financial Planning"], 500, 0, 500], [["Advisory Fee", "Prior quarter credit"], -150, 0, 150], [["AF", "XY"], 500, 0, 500]]) { const f = csv(k, a, 3000), l = list(f); assert.match(asked(f), /^Account 1 has 2 rows with a fee: \$1,000\.00 for .* and -?\$\d+\.00 for .*\. Which of these rows should your agreed rate give\?/); const r = test1(f, F.reply(l, "rows", "only:" + k[0].toLowerCase())); assert.deepEqual([r.over, r.under], [0, 0], k[1]); assert.ok(r.asides[0].up + r.asides[0].down === r2); void r1;
    assert.match(r.notes.join(" "), new RegExp(k[1]), "it says what it did with the other rows"); }
  // nothing tells them apart
  const two = "Account,Market Value,Fee\n1,400000,500\n1,400000,500\n2,800000,2000\n", l = list(two); assert.match(asked(two), /^Account 1 has 2 rows with a fee: \$500\.00 and \$500\.00\. Should we add these rows up\?/); const r = test1(two, F.reply(l, "rows", "add")); assert.equal(r.bad.length, 0); assert.ok(r.notes.some((n) => /\b1\b/.test(n) && /rows/.test(n)), r.notes.join("\n")); assert.throws(() => test1(two, F.reply(l, "rows", "no")));
  // in a year's file the period tells them apart, and no one is asked
  const hist = "Account,Billing Period,Market Value,Fee\n" + [1, 2, 3, 4].flatMap((q) => [1, 2].map((a) => `${a},Q${q} 2026,${a * 400000},${a * 1000}`)).join("\n") + "\n", s = Y.sort({ name: "h.csv", csv: hist }, PS, "end", {}); assert.deepEqual([s.err, s.pieces.length], ["", 4]); const twice = Y.sort({ name: "h.csv", csv: hist + "1,Q2 2026,400000,300\n" }, PS, "end", {}); assert.match(twice.err, /^Account 1 has 2 rows with a fee/);
});

test("5: a credit beside a net fee is always asked about, for a quarter and for a year", () => {
  const csv = "Account,Value,Prior Period Credit,Net Fee\n1,400000,-150,1000\n2,800000,0,2000\n3,1200000,0,3000\n"; assert.match(asked(csv), /^Account 1 has \$1,000\.00 under \u201cNet Fee\u201d and -\$150\.00 under \u201cPrior Period Credit\u201d\. What is \u201cPrior Period Credit\u201d\?/);
  const l = list(csv), q = l.quiz[0], id = q.id, go = (v) => { const r = test1(csv, F.reply(l, id, v)); return [r.over, r.asides.length]; }; assert.deepEqual([go("back"), go("gone"), go("none")], [[150, 1], [0, 1], [0, 0]]);
  for (const [v, over] of [["back", 150], ["gone", 0]]) { const y = year([1, 2, 3, 4].map((n) => [`Q${n} 2026.csv`, n === 4 ? csv : csv.replace("-150", "0").replace(/^(\d),(\d+),0,(\d+)$/gm, (_, i, v, f) => `${i},${v * (1 + n / 10)},0,${f * (1 + n / 10)}`)]), (l) => (l.quiz && l.quiz.length ? F.reply(l, l.quiz[0].id, v) : l)); assert.equal(y.over, over, v); }
});

test("6: assets left out are never taken off twice: asked whatever the value is called, and said again where the refunds are", () => {
  for (const h of ["Market Value", "Value", "Account Value", "AUM", "Managed Assets", "Supervised Assets", "Eligible Assets", "Adjusted Value", "Total Managed Value"]) {
    const a = { ...Q, billing: `Account,${h},Fee\n1,400000,1000\n2,800000,2000\n`, terms: "Account,Excluded\n2,100000\n" }; assert.throws(() => F.check(a), (e) => e.left && e.left.head === h && /Does that still include the assets left out\?/.test(e.message), h);
    const r = F.check({ ...a, notSaid: ["left=in|" + h] }); assert.equal(r.over, 250); assert.match(plain(F.letters(r, M, 0, M.prepared)), new RegExp("You said that \u201c" + h + "\u201d still includes the assets left out .* If that isn\u2019t so, these amounts are wrong\\.")); assert.equal(F.check({ ...a, notSaid: ["left=off|" + h] }).over, 0); }
});

test("7: a discount below 1 with no percent sign can be two things, whatever its heading", () => {
  for (const h of ["Discount", "Discount %", "Fee Discount"]) for (const d of ["0.10", "0.25"]) assert.throws(() => F.check({ ...Q, billing: "Account,Value,Fee\n1,400000,900\n", terms: `Account,${h}\n1,${d}\n` }), /come off the yearly rate, or off the fee\?/, h + d);
});

test("8: what was set aside is in the letter and in the list of corrections", () => {
  const r = say("Account,Value,Fee,Prior Quarter Credit,Net Fee\n1,400000,1150,-150,1000\n2,800000,2000,0,2000\n3,1200000,3000,0,3000\n", "Fee"), l = plain(F.letters(r, M, 0, M.prepared)), c = F.fixesCsv(r, 0, M.prepared); assert.equal(r.over, 150);
  assert.match(l, /A separate credit of \$150\.00 for an earlier period is not part of this\. With it, your statement shows \$1,000\.00 for the period\./); assert.match(c, /^account,action,amount,interest,total,reason,set_aside,about_the_set_aside\n1,refund,150\.00,0\.00,150\.00,.*,-150\.00,/);
  // a file with nothing beside the fee gives the list it always gave
  assert.match(F.fixesCsv(say("Account,Value,Fee\n1,400000,1150\n2,800000,2000\n"), 0, M.prepared), /^account,action,amount,interest,total,reason\n/);
});

test("9: the yearly test calls nothing untested that it used to settle a mistake", () => {
  const f = (n, x) => "Account,Value,Fee,Prior Quarter Credit,Net Fee\n" + [[1, 400000], [2, 800000], [3, 1200000], [4, 600000]].map(([a, v]) => { const w = v * (1 + n / 10), [o, c] = (x[n] || {})[a] || [0, 0]; return [a, w, w / 400 + o, c, w / 400 + o + c].join(); }).join("\n") + "\n", go = (x) => year([1, 2, 3, 4].map((n) => [`Q${n} 2026.csv`, f(n, x)]), (l) => press(F, F.choose(l, 2, "fee")));
  let y = go({ 1: { 1: [100, 0] }, 2: { 1: [0, -100] } }), t = plain(Y.body(y, M)); assert.deepEqual([y.over, y.putRight], [0, 100]); assert.doesNotMatch(t, /Set aside, and not tested/); y = go({ 1: { 1: [100, 0] }, 2: { 1: [0, -100], 2: [0, -50] } }); t = plain(Y.body(y, M)); assert.match(t, /Set aside, and not tested: \$50\.00 given back under/); assert.match(Y.csv(y), /,set_aside\n/);
});

test("10: wrong fees on accounts that owe next to nothing are reported, not a crash", () => {
  for (const v of [0, 1, 100, 300]) { const r = F.check({ ...Q, billing: "Account,Net Equity,Fee\n" + [1, 2, 3, 4, 5].map((i) => `${i},${v},${i * 100}`).join("\n") + "\n" }); assert.equal(r.bad.length + r.loose.length, 5, v); }
});

test("two files for one period give what one file would, also what nothing explains", () => {
  const head = "Account,Value,Fee,Prior Period Adjustment,Amount Debited\n", a = "1,400000,1000,0,1150\n2,800000,2000,-50,1950\n3,1200000,3000,0,3000\n4,400000,1000,0,1000\n5,400000,1100,0,1100\n", b = "6,400000,1000,25,1025\n7,800000,2000,0,2000\n8,1200000,3000,0,2900\n9,400000,1000,0,1000\n", all = list(head + a + b), l = press(F, F.choose(all, 2, "fee")), m = F.mapOf(l), one = F.check({ ...Q, billing: head + a + b, maps: { billing: m } }), J = F.join("billing", [["a.csv", a], ["b.csv", b]].map(([name, x]) => ({ name, csv: head + x, map: m })), "end", null), two = F.check({ ...Q, billing: J.csv, maps: { billing: J.map } });
  const see = (r) => [r.rows.map((x) => [x.id, x.charged]), r.bad.map((x) => [x.id, x.diff]), r.gaps.map((x) => [x.id, x.gap]), r.asides.map((x) => [x.head, x.up, x.down])]; assert.deepEqual(see(two), see(one)); assert.deepEqual(two.gaps.map((x) => [x.id, x.gap]), [["1", 150], ["8", -100]]);
});

test("every page that reads a billing file, on both sites, loads the part that explains its amounts first", () => {
  for (const d of ["../", "../../obeloro/"]) for (const f of readdirSync(new URL(d, import.meta.url)).filter((x) => x.endsWith(".html"))) { const h = readFileSync(new URL(d + f, import.meta.url), "utf8"), i = h.indexOf('src="/web/feecheck.js"'); if (i >= 0) { const j = h.indexOf('src="/web/billread.js"'); assert.ok(j > 0 && j < i, d + f); } }
});

test("on the page: the questions stand above the table, and the answers are remembered with the record", async () => {
  const csv = "Account,Market Value,Advisory Fee,Other Fees,Total Fee\n41000001,800000,2000,0,2000\n41000002,400000,1000,300,1300\n41000003,1200000,3000,0,3000\n"; let w = await open("/fee-check"); w.type(w.document.querySelector("[data-r]"), "1"); w.type("from", "2026-07-01"); w.type("to", "2026-09-30"); await w.add("bill", ["f.csv", csv]); await w.submit("is"); assert.ok(!w.shown("res"));
  const q = w.document.querySelectorAll("select[data-z]"); assert.equal(q.length, 1); assert.equal(q[0].value, "?"); assert.match(q[0].options.map((o) => o.textContent).join("|"), /\(likely\)/); await w.answer({ "Which amount": "$1,000.00" }); await w.submit(); assert.match(w.$("out").textContent, /1 fee to confirm, out of 3/); assert.doesNotMatch(w.$("out").textContent, /too much/); assert.deepEqual(w.errors, []);
});
