// The fee check: fees worked by hand, how rates and files are read, each cause, and a measured detection rate.
// Run: node --test web/_parity/check_feecheck.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url), F = require("../feecheck.js"), P = require("../proof.js"), T = require("../trackrecord.js");
const near = (a, b, m, e = 1e-6) => assert.ok(Math.abs(a - b) < e, `${m || ""} ${a} vs ${b}`);
const S = { method: "tiered", tiers: [{ upTo: 1e6, rate: 0.01 }, { upTo: 3e6, rate: 0.008 }, { upTo: Infinity, rate: 0.006 }] };
const base = { ppy: 4, days: "period", from: "2026-07-01", to: "2026-09-30", households: true, schedule: S, minimum: 0, tolerance: 1 };
const go = (rows, terms, x = {}) => F.check({ ...base, billing: "Account,Value,Fee\n" + rows.map((r) => r.join(",")).join("\n"), terms, ...x });
const stops = (f, re) => assert.throws(f, (e) => e instanceof P.ProofError && re.test(e.message), String(re));

test("the schedule, by hand: slices, whole balance, and a smallest fee", () => {
  near(F.yearly(S, 5e6), 10000 + 16000 + 12000); near(F.yearly({ ...S, method: "whole" }, 5e6), 30000); near(F.yearly({ ...S, method: "whole" }, 1e6), 10000); near(F.yearly(S, 0), 0);
  const r = go([["A", 5e6, 9500], ["B", 1e5, 1250]], null, { minimum: 5000 }); assert.equal(r.bad.length, 0); near(r.expected, 9500 + 1250);
});

test("families, agreed rates, assets left out, and part periods, by hand", () => {
  const t = "Account,Agreed rate,Household,Excluded,Opened,Closed\nA,,Smith,,,\nB,,SMITH,,,\nC,0.75%,,,,\nD,,,200000,,\nE,,,,2026-08-16,\nF,,,,,2026-07-31\n";
  const r = go([["A", 1e6, 1], ["B", 1e6, 1], ["C", 8e5, 1], ["D", 1e6, 1], ["E", 4e5, 1], ["F", 4e5, 1]], t), e = Object.fromEntries(r.rows.map((x) => [x.id, x.expected]));
  near(e.A, 18000 / 2 / 4); near(e.C, 1500); near(e.D, 2000); near(e.E, 1000 * 46 / 92); near(e.F, 1000 * 31 / 92); assert.equal(r.houses, 1);
  near(go([["A", 1e6, 1], ["B", 1e6, 1]], t, { households: false }).rows[0].expected, 2500);
  near(go([["A", 1e6, 1]], null, { days: "365" }).rows[0].expected, 10000 * 92 / 365);
  // a refund on its own row is counted against the charge
  assert.equal(go([["F", 4e5, 1000], ["F", 4e5, -(1000 - 1000 * 31 / 92).toFixed(2)]], t.replace(/\nA.*\nB.*\nC.*\nD.*\nE.*/, "")).bad.length, 0);
});

test("each cause is named, with the right sign", () => {
  const t = (s) => "Account,Agreed rate,Household,Excluded,Opened,Closed\n" + s, one = (rows, terms, x) => { const r = go(rows, terms, x), b = r.bad[0]; assert.ok(b, "nothing found"); assert.ok(F.why(b).length > 10); return [b.cause, Math.sign(b.diff)]; };
  assert.deepEqual(one([["A", 5e5, 2500]], null), ["twice", 1]); assert.deepEqual(one([["A", 5e5, 1250], ["A", 5e5, 1250]], null), ["twice", 1]); assert.deepEqual(one([["A", 5e5, 0]], null), ["missed", -1]);
  assert.deepEqual(one([["A", 5e5, 1250]], t("A,,,,,2026-06-15")), ["closed", 1]); assert.deepEqual(one([["A", 5e5, 1250]], t("A,,,,,2026-08-15")), ["refund", 1]); assert.deepEqual(one([["A", 5e5, 1250]], t("A,,,,2026-08-15,")), ["prorate", 1]);
  assert.deepEqual(one([["A", 5e5, 1250]], t("A,,,100000,,")), ["excluded", 1]); assert.deepEqual(one([["A", 1e6, 2500], ["B", 1e6, 2250]], t("A,,H,,,\nB,,H,,,")), ["house", 1]);
  assert.deepEqual(one([["A", 2e6, 4000]], null), ["method", -1]); assert.deepEqual(one([["A", 5e5, 1250]], t("A,0.8%,,,,")), ["standard", 1]); assert.deepEqual(one([["A", 5e5, 416.67]], null), ["period", -1]);
  assert.deepEqual(one([["A", 5e5, 12500]], null), ["decimal", 1]); assert.deepEqual(one([["A", 5e5, 1100]], null), ["rate", -1]); assert.deepEqual(one([["A", 5e6, 12500]], null), ["flat", 1]);
  const c = F.check({ ...base, billing: "Account,Value,Fee,Custodian value\nA,500000,1250,400000\nB,500000,1250,500100" }); assert.deepEqual(c.bad.map((x) => [x.id, x.cause, Math.round(x.diff)]), [["A", "stale", 250]]);
  const l = go([["A", 5e5, 1250], ["Z", 5e5, 1250]], "Account,Agreed rate,Value\nA,,\nM,1%,400000\nFree,0%,9\n"); assert.deepEqual(l.loose.map((x) => [x.id, x.cause]), [["Z", "unlisted"], ["M", "unbilled"]]); near(l.loose[1].est, 1000); near(l.under, 1000);
});

test("rates and exports are read as people write them", () => {
  const r = (h, v) => F.readTerms(`Account,${h}\n` + v.map((x, i) => `${i},${x}`).join("\n")).by[0].rate;
  for (const [h, v] of [["Rate", ["1.00%", "0.75%"]], ["Rate", ["1.00", "0.75"]], ["Annual fee %", ["1", "0.8"]], ["Rate", ["0.01", "0.0075"]], ["Rate (bps)", ["100", "75"]], ["Fee rate", ["100", "75"]]]) near(r(h, v), 0.01, h + v);
  const x = F.readBilling("Quarterly billing\nRun 10/2/2026\nAccount Number,Account Name,Billable Value,Total Account Value,Advisory Fee\n\"12-3\",Core,\"$1,000,000.00\",\"$1,200,000.00\",\"($2,500.00)\"\n4,Core,500000,500000,(1250)\nTotal,,1500000,,(3750)\n");
  assert.equal(x.order.length, 2); assert.equal(x.by["12-3"].value, 1e6); assert.deepEqual(x.by["12-3"].fees, [2500]);
  near(F.readBilling("Client\tAUM\tFee charged\nA\t100\t1\n").by.A.value, 100);
});

test("files and settings that can't give an answer stop with a message that says what to fix", () => {
  stops(() => go([["A", 1e5, 250]], null, { schedule: null }), /fee schedule, or add a column named Rate/); stops(() => go([["A", 1e5, 250]], "Account,Agreed rate\nB,1%", { schedule: null }), /Account A has no agreed rate/);
  stops(() => go([["A", "n\/a", 250]], null), /Account A has no value/); stops(() => go([["A", "abc", 250]], null), /no readable number under Value/); stops(() => F.check({ ...base, billing: "Account,Value\nA,1" }), /column named Fee/);
  stops(() => go([["A", 1e5, 250]], null, { to: "2026-12-31" }), /which isn\u2019t a quarter/); stops(() => go([["A", 1e5, 250]], null, { schedule: { method: "tiered", tiers: [{ upTo: 1e6, rate: 0.01 }] } }), /empty on the last line/); stops(() => go([["A", 1e5, 250]], null, { schedule: { method: "tiered", tiers: [{ upTo: 1e6, rate: 0.01 }, { upTo: 5e5, rate: 0.01 }] } }), /must go up/);
  stops(() => go([["A", 1e5, 250]], "Account,Agreed rate\nA,25%"), /yearly rate of 25/); stops(() => go([["A", 1e5, 250]], "Account,Excluded\nA,200000"), /leaves out more than it holds/);
  assert.equal(go([["A", 1e5, 250]], "Account,Agreed rate\nA,1%", { schedule: null }).bad.length, 0);
});

const PLANTS = ["twice", "missed", "closed", "refund", "prorate", "excluded", "house", "standard", "stale", "rate"], FIRMS = 200;
test("measured: every planted mistake is found and named, with no false alarms (200 made-up firms)", () => {
  let seed = 3; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296, d = (n) => new Date(Date.UTC(2026, 6, 1) + n * 864e5).toISOString().slice(0, 10), cents = (x) => Math.round(x * 100) / 100;
  let planted = 0, found = 0, named = 0, alarms = 0, clean = 0;
  for (let f = 0; f < FIRMS; f++) {
    const r1 = 0.009 + 0.004 * rnd(), sch = { method: rnd() < 0.7 ? "tiered" : "whole", tiers: [{ upTo: 1e6, rate: r1 }, { upTo: 2.5e6, rate: r1 - 0.002 }, { upTo: Infinity, rate: r1 - 0.004 }] };
    const rate = (V) => { const t = sch.tiers; return sch.method === "whole" ? V * t.find((x) => V <= x.upTo).rate : Math.min(V, 1e6) * t[0].rate + Math.max(0, Math.min(V, 2.5e6) - 1e6) * t[1].rate + Math.max(0, V - 2.5e6) * t[2].rate; };
    const acc = Array.from({ length: 50 }, (_, i) => ({ id: "K" + i, v: cents(3e5 + 9e5 * rnd()), h: i < 20 ? "H" + (i >> 1) : "", r: i >= 20 && i < 26 ? r1 - 0.0031 : null, x: i === 26 || i === 27 ? 150000 : 0, o: i === 28 || i === 29 ? 20 + Math.floor(rnd() * 50) : null, c: i === 30 || i === 31 ? 10 + Math.floor(rnd() * 60) : i === 32 ? -10 : null })), tot = {}; for (const a of acc) tot[a.h || a.id] = (tot[a.h || a.id] || 0) + a.v - a.x;
    const fee = (a, o = {}) => { const b = a.v - (o.excluded ? 0 : a.x), H = o.house ? b : tot[a.h || a.id] + (o.excluded ? a.x : 0), y = a.r != null && !o.standard ? b * a.r : rate(H) * b / H, s = a.o != null && !o.prorate ? a.o : 0, e = a.c != null && !o.refund && !o.closed ? a.c : 91; return e < s ? 0 : y / 4 * (e - s + 1) / 92; };
    const at = { twice: 40, missed: 41, closed: 32, refund: 30, prorate: 28, excluded: 26, house: 2 * Math.floor(rnd() * 10), standard: 20, stale: 43, rate: 44 }, use = f % 4 === 3 ? [] : PLANTS.filter(() => rnd() < 0.5), truth = {};
    // a family mistake only exists when adding the accounts together changes the fee by more than the $1 the check ignores
    const rows = acc.map((a, i) => { const k = use.find((p) => at[p] === i); let v = cents(fee(a)), cust = a.v; if (k) { v = k === "twice" ? 2 * v : k === "missed" ? 0 : k === "rate" ? cents(v * (0.6 + 0.25 * rnd())) : k === "stale" ? v : cents(fee(a, { [k]: 1 })); if (k === "stale") cust = cents(a.v * 0.9); if (k === "stale" || Math.abs(v - fee(a)) > 1) truth[a.id] = k; } return [a.id, a.v, v, cust].join(","); });
    const terms = "Account,Household,Agreed rate,Excluded,Opened,Closed\n" + acc.map((a) => [a.id, a.h, a.r == null ? "" : (a.r * 100).toFixed(6) + "%", a.x || "", a.o == null ? "" : d(a.o), a.c == null ? "" : d(a.c)].join(",")).join("\n");
    const r = F.check({ ...base, schedule: sch, billing: "Account,Value,Fee,Custodian value\n" + rows.join("\n"), terms }), got = Object.fromEntries(r.bad.map((x) => [x.id, x.cause]));
    for (const [id, k] of Object.entries(truth)) { planted++; if (got[id]) found++; if (got[id] === k) named++; else console.log(f, id, k, got[id]); } alarms += Object.keys(got).filter((id) => !truth[id]).length + r.loose.length; clean += 50 - Object.keys(truth).length;
  }
  console.log(`planted ${planted}, found ${found}, named ${named}, false alarms ${alarms} of ${clean}`); assert.equal(found, planted); assert.equal(named, planted); assert.equal(alarms, 0);
  const page = readFileSync(new URL("../fee-check.html", import.meta.url), "utf8"); assert.ok(page.includes(`In our own test on ${FIRMS} made-up firms, it found all ${planted.toLocaleString("en-US")} planted mistakes`), `the page must quote ${planted}`);
});

test("the example, the record and the page", () => {
  for (const d of ["2026-12-25", "2027-01-05", "2027-04-02", "2028-03-01"]) { const r = F.check(F.sample(d)); assert.deepEqual([...new Set(r.bad.concat(r.loose).map((x) => x.cause))].sort(), ["closed", "excluded", "house", "missed", "prorate", "rate", "refund", "stale", "standard", "twice", "unbilled"], d); assert.equal(r.bad.length + r.loose.length, 12); }
  const s = F.sample("2026-12-25"), r = F.check(s), m = { firm: "<b>x</b></script>", prepared: "2026-12-25", full: true, sample: true, files: [{ role: "Billing", name: "a<b", sha256: "1".repeat(64) }] }, h = F.reportHtml(r, m);
  assert.ok(!h.includes("<b>x</b>") && h.includes("a&lt;b") && !/NaN|undefined|Infinity/.test(h)); for (const w of ["C-1001", "C-1060", "Action taken", "Before you refund or bill anyone", "not a substitute for the advice of an attorney", "overfitguard.com/fee-check"]) assert.ok(h.includes(w), w);
  const old = F.readSnapshot(h); assert.equal(old.settings.schedule.tiers[2][0], null); const fixed = F.check({ ...s, billing: s.billing.replace(/C-1049[^\n]*\n(?=C-1049)/, "") }); assert.match(F.reportHtml(fixed, { ...m, previous: old }), /No longer flagged:<\/b> Charged twice/);
  stops(() => F.readSnapshot("<p>"), /not a fee check record/); stops(() => T.readSnapshot(h), /not a track record file/);
  const csv = F.csv(r).trim().split("\n"); assert.equal(csv.length, 62); const evil = F.csv(F.check({ ...base, billing: "Account,Value,Fee\n=cmd(),500000,1250" })); assert.ok(evil.includes("'=cmd()"));
  const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8"), p = read("web/fee-check.html"), v = JSON.parse(read("vercel.json"));
  assert.ok(v.rewrites.some((x) => x.source === "/fee-check" && x.destination === "/web/fee-check.html") && read("sitemap.xml").includes("/fee-check<") && read("index.html").includes('href="/fee-check"')); assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon/.test(p + read("web/feecheck.js")));
  for (const w of ["Nothing is uploaded", "not a substitute for the advice of an attorney"]) assert.ok(p.includes(w)); assert.match(read("web/terms.html"), /does not decide what anyone owes/);
});
