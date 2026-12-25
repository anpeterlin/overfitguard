// The track record check: hand-worked figures, the rule's dates and periods, and a measured detection rate.
// Run: node --test web/_parity/check_trackrecord.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { readFileSync } from "node:fs";
const require = createRequire(import.meta.url), T = require("../trackrecord.js"), P = require("../proof.js");
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 1e-9, `${m || ""} ${a} vs ${b}`);
const me = (y, m) => new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10);
const months = (y0, n, f, head = "Month,Gross") => head + "\n" + Array.from({ length: n }, (_, i) => me(y0, i + 1) + "," + f(i)).join("\n");
const ids = (c) => c.findings.filter((f) => f.level === "fix").map((f) => f.id);
const go = (x) => T.check({ today: "2026-12-24", asOf: "2025-12-31", kind: "accounts", fee: 0.01, ad: { net: { 1: 0 } }, ...x });

test("one, five and ten years and since the start, worked by hand", () => {
  // 1% every month from January 2014: every yearly rate is 1.01^12 - 1
  const c = go({ returns: months(2014, 155, () => "1.00%") }), y = Math.pow(1.01, 12) - 1, f = c.at.rows;
  for (const k of ["1", "5", "10", "life"]) { near(f[k].gross, y, k); near(f[k].net, (1 + y) * 0.99 - 1, k + " net"); }       // a 1% yearly fee, spread evenly
  assert.deepEqual(c.at.need, ["1", "5", "10"]); assert.equal(c.from, "2014-01-01"); assert.equal(c.to, "2026-11-30");
  // only 2025 differs: +2% a month in 2025, 0 before
  const d = go({ returns: months(2014, 155, (i) => (i >= 132 && i < 144 ? "2%" : "0%")) }).at.rows, t = Math.pow(1.02, 12);
  near(d["1"].gross, t - 1); near(d["5"].gross, Math.pow(t, 1 / 5) - 1); near(d["10"].gross, Math.pow(t, 0.1) - 1); near(d.life.gross, Math.pow(t, 1 / 12) - 1);
});

test("a younger portfolio uses its whole life in place of the missing periods; under a year it is a total", () => {
  const c = go({ returns: months(2023, 47, () => "1%"), ad: { gross: { 1: 0.1268 }, net: { 1: 0.1156 } } });
  assert.deepEqual(c.at.need, ["1", "life"]); assert.match(c.findings.find((f) => f.id === "periods").text, /since the portfolio began, because it is under five years old/);
  const s = go({ returns: months(2025, 23, (i) => "1%"), asOf: "2025-06-30", ad: { net: { life: 0.06 } } }); assert.deepEqual(s.at.need, ["life"]); near(s.at.rows.life.gross, Math.pow(1.01, 6) - 1);
});

test("the date: stale figures, the January month of grace, later dates, and private funds", () => {
  const r = months(2014, 156, () => "1%"), ad = { net: { 1: 0.1156, 5: 0.1156, 10: 0.1156 } };
  assert.deepEqual(ids(go({ returns: r, ad })), []); assert.deepEqual(ids(go({ returns: r, ad, asOf: "2026-06-30" })), []);
  const old = go({ returns: r, ad, asOf: "2024-12-31" }); assert.deepEqual(ids(old), ["stale"]); assert.equal(new Date(old.use.end).toISOString().slice(0, 10), "2025-12-31");
  const jan = go({ returns: r, ad, today: "2027-01-15", asOf: "2026-09-30" }); assert.deepEqual(ids(jan), []); assert.ok(jan.findings.some((f) => f.id === "january"));
  assert.deepEqual(ids(go({ returns: r, ad, today: "2027-01-15", asOf: "2026-06-30" })), ["stale"]); assert.deepEqual(ids(go({ returns: r, ad, today: "2027-02-01", asOf: "2026-09-30" })), ["stale"]);
  assert.deepEqual(ids(go({ returns: r, ad: { net: { life: 0.1156 } }, asOf: "2024-12-31", kind: "fund" })), []);
});

test("wrong figures are caught and the likely cause is named", () => {
  const r = months(2014, 155, () => "1%"), why = (ad) => go({ returns: r, ad: { net: { 1: 0.1156, 5: 0.1156, 10: 0.1156, ...ad.net }, gross: ad.gross || {} } }).findings.filter((f) => f.id === "number").map((f) => f.text).join();
  assert.match(why({ net: { 5: 0.1268 } }), /before fees/); assert.match(why({ gross: { 5: Math.pow(1.01, 60) - 1 } }), /total for the whole period/); assert.match(why({ gross: { 10: (Math.pow(1.01, 120) - 1) / 10 } }), /divides the total/); assert.match(why({ net: { 1: 0.2 } }), /Correct it/);
  assert.deepEqual(ids(go({ returns: r, ad: { gross: { 1: 0.1268, 5: 0.1268, 10: 0.1268 } } })), ["net"]);
});

test("net returns that don't take out the whole fee, or beat gross, are caught", () => {
  const two = (fee) => months(2014, 155, () => `1%,${(1 - fee * 100 / 12 / 1.01).toFixed(5)}%`, "Month,Gross,Net"), ad = (c) => ({ net: Object.fromEntries(["1", "5", "10"].map((k) => [k, c.at.rows[k].net])) });
  const f = (sheet, fee) => { const c = go({ returns: sheet, fee }); return ids(go({ returns: sheet, fee, ad: ad(c) })); };
  assert.deepEqual(f(two(0.01), 0.01), []); assert.deepEqual(f(two(0.005), 0.01), ["feeshort"]);
  const c = go({ returns: two(0.005), fee: 0.01 }), y = Math.pow(1.01, 12) - 1; near(c.use.rows["10"].net, (1 + y) * 0.99 - 1, "figures to use take out the whole fee"); assert.ok(c.at.rows["10"].net > c.use.rows["10"].net + 0.004); assert.equal(go({ returns: two(-0.01) }).use, null); assert.deepEqual(f(two(-0.01), 0.01), ["netabove"]);
});

test("account values, decimals, quarterly and daily files, and a benchmark are read", () => {
  let v = 100; const lv = "Date,Account value\n" + ["2013-12-31,100", ...Array.from({ length: 155 }, (_, i) => me(2014, i + 1) + "," + (v *= 1.01).toFixed(8))].join("\n"), y = Math.pow(1.01, 12) - 1;
  assert.ok(Math.abs(go({ returns: lv }).at.rows["10"].gross - y) < 1e-6); near(go({ returns: months(2014, 155, () => "0.01") }).at.rows["5"].gross, y);
  const q = "Quarter end,Gross,S&P 500\n" + Array.from({ length: 48 }, (_, i) => me(2014, (i + 1) * 3) + ",2%,1%").join("\n"), c = go({ returns: q }); near(c.at.rows["10"].gross, Math.pow(1.02, 4) - 1); near(c.at.rows["10"].bench, Math.pow(1.01, 4) - 1);
  const days = []; for (let t = Date.UTC(2020, 0, 2); t <= Date.UTC(2026, 11, 23); t += 864e5) { const w = new Date(t).getUTCDay(); if (w && w < 6) days.push(new Date(t).toISOString().slice(0, 10) + ",0.0004"); }
  const d = go({ returns: "Date,Net\n" + days.join("\n") }); assert.deepEqual(d.at.need, ["1", "5", "life"]); const n = days.filter((x) => x.slice(0, 10) > "2024-12-31" && x < "2026").length; near(d.at.rows["1"].net, Math.pow(1.0004, n) - 1);
});

test("files that can't support an answer stop with a clear message", () => {
  const r = months(2014, 155, () => "1%");
  for (const [x, re] of [[{ returns: r, fee: null }, /Enter the yearly fee/], [{ returns: r.replace(/\n2020-05[^\n]*/, "") }, /gap after 2020-04/], [{ returns: r, asOf: "2012-12-31" }, /can’t check figures that run to 2012/], [{ returns: r, asOf: "2027-01-31" }, /in the future/],
    [{ returns: r, ad: {} }, /at least one return/], [{ returns: months(2014, 30, () => "1%,2%", "Month,Core,Growth") }, /which column holds returns before fees/], [{ returns: r.replace("2020-05-31,1%", "2020-05-31,n\/a") }, /no readable number/], [{ returns: r, asOf: "" }, /Enter the date/]])
    assert.throws(() => go(x), (e) => e instanceof P.ProofError && re.test(e.message), String(re));
});

test("measured: 100% of planted mistakes caught and no false alarms on correct ads (1,000 made-up ads)", () => {
  let seed = 5; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }, g = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd()), r4 = (x) => Math.round(x * 1e4) / 1e4;
  const plant = { stale: (a) => { a.asOf = "2024-12-31"; }, periods: (a) => { delete a.ad.net["5"]; delete a.ad.gross["5"]; }, net: (a) => { delete a.ad.net["1"]; }, number: (a) => { a.ad.net["10"] = r4(a.ad.net["10"] + 0.0025); }, feeshort: (a) => { a.fee += 0.004; } };
  const kinds = Object.keys(plant); let caught = 0, planted = 0, falseAlarms = 0, clean = 0;
  for (let i = 0; i < 1000; i++) {
    const fee = 0.004 + 0.012 * rnd(), mu = 0.002 + 0.008 * rnd(), sd = 0.01 + 0.04 * rnd(), returns = months(2012, 179, () => { const x = mu + sd * g(); return `${(x * 100).toFixed(4)}%,${((x - fee / 12) * 100).toFixed(4)}%`; }, "Month,Gross,Net"), k = i % 2 ? kinds[(i >> 1) % 5] : null;
    const a = { returns, fee: fee * 0.98, today: "2026-12-24", asOf: k === "stale" ? "2024-12-31" : "2025-12-31", kind: "accounts", ad: { net: { 1: 0 } } }, f = T.check(a).at.rows;
    a.ad = { gross: {}, net: {} }; for (const p of ["1", "5", "10"]) { a.ad.gross[p] = r4(f[p].gross); a.ad.net[p] = r4(f[p].net); }
    if (k) plant[k](a); const got = ids(T.check(a)); if (k) { planted++; if (got.includes(k)) caught++; } else { clean++; if (got.length) falseAlarms++; }
  }
  assert.deepEqual([planted, caught, clean, falseAlarms], [500, 500, 500, 0]);
});

test("the example shows five mistakes; the saved file is complete, escaped and comparable; the reminder is valid", () => {
  for (const today of ["2026-12-24", "2027-01-10", "2027-07-01"]) { const s = T.sample(today), c = T.check(s); assert.deepEqual([...new Set(ids(c))].sort(), ["feeshort", "net", "number", "periods", "stale"], today); }
  const s = T.sample("2026-12-24"), m = { firm: s.firm, strategy: "<b>x</b></script>", prepared: "2026-12-24", fee: s.fee, sample: true, full: true, files: [{ role: "Returns", name: "a<b", sha256: "1".repeat(64) }] }, h = T.reportHtml(T.check(s), m);
  assert.ok(!h.includes("<b>x</b>") && h.includes("a&lt;b") && !/NaN|undefined|Infinity/.test(h)); for (const w of ["example with made-up data", "Figures to use", "2025-12-31", "not a substitute for the advice of an attorney", "overfitguard.com/track-record-check"]) assert.ok(h.includes(w), w);
  const old = T.readSnapshot(h), right = T.check({ ...s, fee: 0.0084 }).use.rows, fixed = T.check({ ...s, asOf: "2025-12-31", fee: 0.0084, ad: { net: Object.fromEntries(["1", "5", "10"].map((k) => [k, right[k].net])) } }); assert.equal(fixed.fixes, 0);
  const n = T.reportHtml(fixed, { ...m, prepared: "2027-01-05", previous: old }); assert.match(n, /No longer flagged:<\/b> The figures are out of date/); assert.match(n, /<td>2024-12-31<\/td><td>2025-12-31<\/td>/);
  assert.throws(() => T.readSnapshot(P.reportHtml(P.build(P.sample()), { ...m, trials: 1, cost: 0, allowed: "" })), /not a track record file/); assert.throws(() => P.readSnapshot(h), /not a support file/);
  assert.match(T.reminder("A;b,c"), /RRULE:FREQ=YEARLY\r\nSUMMARY:/);
});

test("the page is wired, sends nothing, and quotes the detection rate this file measures", () => {
  const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8"), h = read("web/track-record-check.html"), v = JSON.parse(read("vercel.json"));
  assert.ok(v.rewrites.some((r) => r.source === "/track-record-check" && r.destination === "/web/track-record-check.html") && read("sitemap.xml").includes("/track-record-check<") && read("web/proof.html").includes('href="/track-record-check"'));
  assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon/.test(h)); for (const w of ["1,000 made-up ads", "all 500 planted mistakes", "not a substitute for the advice of an attorney", "Nothing is uploaded"]) assert.ok(h.includes(w), w);
  assert.match(read("web/terms.html"), /covers one strategy, in the fact sheet builder and in both performance checks, and fee billing and fee checks for one advisory firm, for 12 months/);
});
