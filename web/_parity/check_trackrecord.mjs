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
  assert.deepEqual(c.at.need, ["1", "life"]); assert.match(c.findings.find((f) => f.id === "periods").text, /since the portfolio began, because your file goes back less than five years/); assert.match(c.findings.find((f) => f.id === "start").text, /Your file starts on 2023-01-01\. If the portfolio is older, add the earlier returns\. The five- and ten-year returns are then required too/); assert.ok(!go({ returns: months(2014, 155, () => "1%") }).findings.some((f) => f.id === "start"));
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
  assert.deepEqual(f(two(0.01), 0.01), []); assert.deepEqual(f(two(0.005), 0.01), []); assert.deepEqual(f(two(0), 0.01), ["nofee"]);
  const c = go({ returns: two(0.005), fee: 0.01 }), y = Math.pow(1.01, 12) - 1, s = c.findings.find((x) => x.id === "feeshort"); assert.equal(s.level, "check"); assert.match(s.text, /\u201cdepends on all of the facts and circumstances of a specific advertisement, including, but not limited to, relevant disclosures.\u201d/);
  near(c.full.rows["10"].net, (1 + y) * 0.99 - 1, "the second set of figures takes out the whole fee"); near(c.use.rows["10"].net, c.at.rows["10"].net); const h = T.body(c, { prepared: "x", files: [] }); assert.ok(h.includes("Figures to use, with the fees in your file") && h.includes("Figures to use, with the full 1.00% fee"));
  // an ad that already uses the full fee is right as it stands
  const full = go({ returns: two(0.005), fee: 0.01, ad: { net: Object.fromEntries(["1", "5", "10"].map((k) => [k, c.full.rows[k].net])) } }); assert.deepEqual(ids(full), []); assert.ok(full.rows.every((r) => r.ok));
  near(go({ returns: two(0), fee: 0.01 }).use.rows["10"].net, (1 + y) * 0.99 - 1, "figures to use take out the whole fee"); assert.equal(go({ returns: two(-0.01) }).use, null); assert.deepEqual(f(two(-0.01), 0.01), ["netabove"]);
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
    [{ returns: r, ad: {} }, /at least one return/], [{ returns: months(2014, 30, () => "1%,2%", "Month,Core,Growth") }, /which column holds returns before fees/], [{ returns: r.replace("2020-05-31,1%", "2020-05-31,n\/a") }, /“Gross” in the returns file has nothing on line 78 \(2020-05-31\)\.$/], [{ returns: r, asOf: "" }, /Enter the date/]])
    assert.throws(() => go(x), (e) => e instanceof P.ProofError && re.test(e.message), String(re));
});

test("measured: 100% of planted mistakes caught and no false alarms on correct ads (1,000 made-up ads)", () => {
  let seed = 5; const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; }, g = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd()), r4 = (x) => Math.round(x * 1e4) / 1e4;
  const plant = { stale: (a) => { a.asOf = "2024-12-31"; }, periods: (a) => { delete a.ad.net["5"]; delete a.ad.gross["5"]; }, net: (a) => { delete a.ad.net["1"]; }, number: (a) => { a.ad.net["10"] = r4(a.ad.net["10"] + 0.0025); }, nofee: (a) => { a.returns = a.returns.split("\n").map((l, i) => (i ? l.replace(/,([^,]*),.*/, ",$1,$1") : l)).join("\n"); a.ad.net = { ...a.ad.gross }; } };
  const kinds = Object.keys(plant); let caught = 0, planted = 0, falseAlarms = 0, clean = 0;
  for (let i = 0; i < 1000; i++) {
    const fee = 0.004 + 0.012 * rnd(), mu = 0.002 + 0.008 * rnd(), sd = 0.01 + 0.04 * rnd(), returns = months(2012, 179, () => { const x = mu + sd * g(); return `${(x * 100).toFixed(4)}%,${((x - fee / 12) * 100).toFixed(4)}%`; }, "Month,Gross,Net"), k = i % 2 ? kinds[(i >> 1) % 5] : null;
    const a = { returns, fee: fee * 0.98, today: "2026-12-24", asOf: k === "stale" ? "2024-12-31" : "2025-12-31", kind: "accounts", ad: { net: { 1: 0 } } }, f = T.check(a).at.rows;
    a.ad = { gross: {}, net: {} }; for (const p of ["1", "5", "10"]) { a.ad.gross[p] = r4(f[p].gross); a.ad.net[p] = r4(f[p].net); }
    if (k) plant[k](a); const got = ids(T.check(a)); if (k) { planted++; if (got.includes(k)) caught++; } else { clean++; if (got.length) falseAlarms++; }
  }
  assert.deepEqual([planted, caught, clean, falseAlarms], [500, 500, 500, 0]);
});

test("the example shows four mistakes and a fee to look at; the saved file is complete, escaped and comparable; the reminder is valid", () => {
  for (const today of ["2026-12-24", "2027-01-10", "2027-07-01"]) { const s = T.sample(today), c = T.check(s); assert.deepEqual([...new Set(ids(c))].sort(), ["net", "number", "periods", "stale"], today); for (const today of ["2026-12-24", "2027-01-10"]) assert.ok(T.check(T.sample(today)).findings.some((f) => f.id === "feeshort" && f.level === "check")); }
  const s = T.sample("2026-12-24"), m = { firm: s.firm, strategy: "<b>x</b></script>", prepared: "2026-12-24", fee: s.fee, sample: true, full: true, files: [{ role: "Returns", name: "a<b", sha256: "1".repeat(64) }] }, h = T.reportHtml(T.check(s), m);
  assert.ok(!h.includes("<b>x</b>") && h.includes("a&lt;b") && !/NaN|undefined|Infinity/.test(h)); for (const w of ["example with made-up data", "Figures to use", "2025-12-31", "not a substitute for the advice of an attorney", "overfitguard.com/track-record-check"]) assert.ok(h.includes(w), w);
  const old = T.readSnapshot(h), right = T.check({ ...s, fee: 0.0084 }).use.rows, fixed = T.check({ ...s, asOf: "2025-12-31", fee: 0.0084, ad: { net: Object.fromEntries(["1", "5", "10"].map((k) => [k, right[k].net])) } }); assert.equal(fixed.fixes, 0);
  const n = T.reportHtml(fixed, { ...m, prepared: "2027-01-05", previous: old }); assert.match(n, /No longer flagged:<\/b> The figures are out of date/); assert.match(n, /<td>2024-12-31<\/td><td>2025-12-31<\/td>/);
  assert.throws(() => T.readSnapshot(P.reportHtml(P.build(P.sample()), { ...m, trials: 1, cost: 0, allowed: "" })), /not a track record file/); assert.throws(() => P.readSnapshot(h), /not a support file/);
  assert.match(T.reminder("A;b,c"), /RRULE:FREQ=YEARLY\r\nSUMMARY:/);
});

// ---- daily files: which day do the figures really run to, and what is missing ----
const DAY = 864e5, I = require("../ingest.js"), iso = (d) => new Date(d).toISOString().slice(0, 10);
const open = (a, b, is = I.tradingDay) => { const o = []; for (let d = Date.parse(a); d <= Date.parse(b); d += DAY) if (is(d)) o.push(iso(d)); return o; };
const daily = (ds, f, head = "Date,Gross") => head + "\n" + ds.map((d, i) => d + "," + f(d, i)).join("\n");
const wave = (d) => (((Date.parse(d) / DAY) * 7) % 11 - 4.6) / 10 + "%", right = (x) => { const f = go(x).at.rows, o = { gross: {}, net: {} }; for (const k of ["1", "5", "10", "life"]) if (f[k]) for (const g of ["gross", "net"]) if (f[k][g] != null) o[g][k] = f[k][g]; return o; };

test("the market calendar: New York's closings, other countries, every weekday and every day", () => {
  const shut = (y) => { const o = []; for (let d = Date.UTC(y, 0, 1); d < Date.UTC(y + 1, 0, 1); d += DAY) if (new Date(d).getUTCDay() % 6 && !I.tradingDay(d)) o.push(iso(d).slice(5)); return o.join(" "); };
  assert.equal(shut(2021), "01-01 01-18 02-15 04-02 05-31 07-05 09-06 11-25 12-24"); assert.equal(shut(2022), "01-17 02-21 04-15 05-30 06-20 07-04 09-05 11-24 12-26"); assert.equal(shut(2025), "01-01 01-09 01-20 02-17 04-18 05-26 06-19 07-04 09-01 11-27 12-25"); assert.equal(shut(2027), "01-01 01-18 02-15 03-26 05-31 06-18 07-05 09-06 11-25 12-24");
  const gone = (ds) => { const D = ds.map(Date.parse); return I.calendar(D).missed(D[0], D.at(-1)).map(iso); }, wk = (d) => new Date(d).getUTCDay() % 6 > 0;
  assert.deepEqual(gone(open("2015-01-01", "2025-12-31")), []); assert.deepEqual(gone(open("2015-01-01", "2025-12-31", wk)), []); assert.deepEqual(gone(open("2015-01-01", "2025-12-31", () => true)), []);
  assert.deepEqual(gone(open("2015-01-01", "2025-12-31", (d) => I.tradingDay(d) && !/-11-11$/.test(iso(d)) && !(/-10-(0[89]|1[0-4])$/.test(iso(d)) && new Date(d).getUTCDay() === 1))), []);        // bond markets also close on Columbus Day and Veterans Day
  assert.deepEqual(gone(open("2015-01-01", "2025-12-31").filter((d) => d !== "2020-03-10")), ["2020-03-10"]); assert.deepEqual(gone(open("2020-01-01", "2020-12-31", () => true).filter((d) => d !== "2020-03-08")), ["2020-03-08"]);
  // Frankfurt has no trading on December 24 or 31, so a file that ends on December 30 runs to the year end
  const D = open("2015-01-01", "2025-12-31", (d) => wk(d) && !/-(01-01|05-01|12-24|12-25|12-26|12-31)$/.test(iso(d))).map(Date.parse); assert.equal(iso(D.at(-1)), "2025-12-30"); assert.deepEqual(I.calendar(D).missed(D.at(-1), Date.UTC(2025, 11, 31)), []);
});

test("a daily file that stops before the ad's date is refused, and the missing days are named", () => {
  const all = open("2015-12-31", "2025-12-31"), cut = (n) => daily(all.slice(0, all.length - n), wave), x = { today: "2026-12-27" };
  assert.throws(() => go({ ...x, returns: cut(2) }), (e) => e instanceof P.ProofError && /no row for 2025-12-30 or 2025-12-31, so we can\u2019t check figures that run to 2025-12-31/.test(e.message)); assert.throws(() => go({ ...x, returns: cut(4) }), /no row for 2025-12-26 to 2025-12-31/);
  assert.equal(iso(go({ ...x, returns: cut(0) }).at.end), "2025-12-31"); const b = open("2015-12-31", "2023-12-31"); assert.equal(go({ ...x, returns: daily(b, wave), today: "2024-06-01", asOf: "2023-12-31" }).at.need.at(-1), "life");        // Friday, December 29, 2023 was the last close
});

test("a daily record that starts on the first trading day of a year reaches back to the close before it", () => {
  const c = go({ returns: daily(open("2016-01-04", "2025-12-31"), wave) }); assert.deepEqual(c.at.need, ["1", "5", "10"]); near(c.at.rows["10"].gross, c.at.rows.life.gross); assert.equal(c.from, "2016-01-01");
  assert.deepEqual(go({ returns: daily(open("2016-01-05", "2025-12-31"), wave) }).at.need, ["1", "5", "life"]);
});

test("missing trading days are reported: three or more in a row is something to fix", () => {
  const all = open("2015-12-31", "2025-12-31"), without = (re) => { const r = daily(all.filter((d) => !re.test(d)), wave); return go({ returns: r, ad: right({ returns: r }) }).findings.find((f) => f.id === "days"); };
  const w = without(/^2020-03-(09|1[0-3])$/); assert.equal(w.level, "fix"); assert.match(w.title, /no row for 5 trading days/); assert.match(w.text, /2020-03-09 to 2020-03-13/); assert.equal(without(/^2020-03-10$/).level, "check"); assert.equal(without(/^never$/), undefined);
  let v = 100; const px = daily(all.filter((d) => d !== "2020-03-10"), () => (v *= 1.0003).toFixed(6), "Date,Account value"); assert.ok(!go({ returns: px }).findings.some((f) => f.id === "days"), "an account value carries the day over");
});

test("the fee: required for client accounts, and checked for each period and each year", () => {
  const eq = months(2020, 72, () => "1.00%,1.00%", "Month,Gross,Net"), y = 1.01 ** 12 - 1, ad = { gross: { 1: y, 5: y, life: y }, net: { 1: y, 5: y, life: y } }; assert.throws(() => go({ returns: eq, ad, fee: null }), /Enter the yearly fee. We use it to check/);
  const same = go({ returns: eq, ad }); assert.deepEqual(ids(same), ["nofee"]); assert.match(same.findings[0].text, /the same as the returns before fees since it began\. The fee you entered is 1\.00%/); assert.deepEqual(same.rows.filter((r) => !r.ok).map((r) => r.s), ["after fees", "after fees", "after fees"]); const fund = go({ returns: eq, ad, fee: null, kind: "fund" }); assert.deepEqual(ids(fund), ["nofee"]); assert.ok(fund.findings.some((f) => f.id === "feeunknown"));
  const last = months(2020, 72, (i) => "1.00%," + (i < 60 ? "0.80%" : "1.00%"), "Month,Gross,Net"), c = go({ returns: last, ad: right({ returns: last }) }); assert.deepEqual(ids(c), ["nofee"]); assert.match(c.findings.find((f) => f.id === "nofee").text, /over the last year/);
  const mid = months(2018, 96, (i) => "1.00%," + (i >= 24 && i < 36 ? "1.00%" : "0.91%"), "Month,Gross,Net"); assert.match(go({ returns: mid, ad: right({ returns: mid }) }).findings.find((f) => f.id === "nofee").text, /in 2020/);
  // fees taken as a share of the starting value, in years with large gains, and returns rounded to one decimal place, are not a shortfall
  const big = months(2014, 144, (i) => { const g = i % 24 < 12 ? 4 : -1; return `${g}%,${(g - 1 / 12).toFixed(6)}%`; }, "Month,Gross,Net"), rough = months(2014, 144, (i) => { const g = ((i * 37) % 71) / 10 - 3; return `${g.toFixed(1)}%,${(g - 1 / 12).toFixed(1)}%`; }, "Month,Gross,Net"); for (const r of [big, rough]) assert.ok(!go({ returns: r }).findings.some((f) => /fee(short|file)|nofee/.test(f.id)));
});

test("after-fee returns: the fees clients paid or a model fee is asked, kept, and changes what a shortfall means", () => {
  const r = months(2014, 144, () => "1%,0.95%", "Month,Gross,Net"), x = { returns: r, fee: 0.01, ad: right({ returns: r }) }, m = { prepared: "x", full: true, files: [] };
  const no = go(x), paid = go({ ...x, feeKind: "paid" }), model = go({ ...x, feeKind: "model" }); assert.ok(no.findings.some((f) => f.id === "feekind")); assert.ok(!paid.findings.some((f) => f.id === "feekind")); assert.deepEqual(ids(paid), []); assert.ok(paid.findings.some((f) => f.id === "feeshort")); assert.deepEqual(ids(model), ["modelshort"]); near(model.use.rows["10"].net, 1.01 ** 12 * 0.99 - 1);
  assert.deepEqual(T.readSnapshot(T.reportHtml(model, m)).rows.find((q) => /^Fees in/.test(q[0])), ["Fees in the returns after fees", "a model fee"]); assert.ok(!go({ returns: months(2014, 144, () => "1%") }).findings.some((f) => f.id === "feekind"));
});

test("a portfolio exactly one or five years old needs no separate figure since it began", () => {
  for (const [y0, n, k] of [[2021, 60, ["1", "5"]], [2025, 12, ["1"]]]) { const r = months(y0, n, () => "1%"), all = right({ returns: r }), ad = { gross: {}, net: {} }; for (const p of k) for (const g of ["gross", "net"]) ad[g][p] = all[g][p]; const c = go({ returns: r, ad }); assert.deepEqual(ids(c), []); assert.match(c.findings.find((f) => f.id === "whole").text, /\(since it began\)/); }
  const r = months(2021, 60, () => "1%"), a = right({ returns: r }); for (const g of ["gross", "net"]) delete a[g]["5"]; assert.deepEqual(ids(go({ returns: r, ad: a })), []);
  assert.deepEqual(ids(go({ returns: months(2020, 72, () => "1%"), ad: { net: { 1: 0.1156, 5: 0.1156 } } })), ["periods"]);
});

test("the ad is never said to match while one of its figures was not checked, on screen or in the sealed record", () => {
  const r = months(2014, 155, () => "0.9%", "Month,Net"), n = 1.009 ** 12 - 1, ad = { gross: { 1: 0.99, 5: 0.88, 10: 0.77 }, net: { 1: n, 5: n, 10: n } }, c = go({ returns: r, ad }), m = { prepared: "2026-12-24", full: true, files: [] }; assert.equal(c.fixes, 0); assert.equal(c.open, 3);
  const h = T.reportHtml(c, m); assert.ok(!/match your returns/.test(h) && h.includes('<p class="v">The returns after fees match your file. We could not check the returns before fees</p>')); const s = T.readSnapshot(h); assert.equal(s.open, 3); assert.ok(s.rows.some((x) => x[0] === "Figures not checked" && x[1] === "3"));
  assert.match(T.body(go({ returns: r, ad: { ...ad, net: { ...ad.net, 1: 0.2 } } }), m), /1 thing to fix in this ad, and 3 figures we could not check/); assert.match(T.body(go({ returns: r, ad: { net: ad.net } }), m), /class="v good">The figures in the ad match your returns/);
});

test("European decimals with three places are read as decimals", () => {
  const v = [0.512, 1.234, -0.875, 1.125, -0.25], w = [1.234, -2.875, 1.125, 3.25], by = (l, end, sep = ";") => "Date" + sep + "Gross\n" + Array.from({ length: 144 }, (_, i) => me(2014, i + 1) + sep + l[i % l.length].toFixed(3).replace(".", ",") + end).join("\n"), want = (l) => { let x = 1; for (let i = 132; i < 144; i++) x *= 1 + l[i % l.length] / 100; return x - 1; };
  for (const l of [v, w]) for (const [e, s] of [["", ";"], ["%", ";"], ["%", "\t"]]) near(go({ returns: by(l, e, s) }).at.rows["1"].gross, want(l), e + s);
  let x = 900; const us = "Date;Account value\n" + Array.from({ length: 156 }, (_, i) => me(2013, i + 1) + ";" + Math.round(x *= 1.01).toLocaleString("en-US")).join("\n"); assert.ok(Math.abs(go({ returns: us }).at.rows["1"].gross - (1.01 ** 12 - 1)) < 0.002, "grouped thousands stay thousands");
});

test("blank cells on days New York was closed are skipped; others are named by their own heading and line", () => {
  const all = open("2014-12-31", "2025-12-31", (d) => new Date(d).getUTCDay() % 6 > 0), tr = new Set(open("2014-12-31", "2025-12-31")), clean = go({ returns: daily([...tr], wave, "Date,Daily Return") }).at.rows; for (const b of ["", ".", "n/a"]) { const R = go({ returns: daily(all, (d) => (tr.has(d) ? wave(d) : b), "Date,Daily Return") }); near(R.at.rows["10"].gross, clean["10"].gross); assert.ok(!R.findings.some((f) => f.id === "days")); }
  assert.throws(() => go({ returns: "Broker report\nRun by,me\n\n" + daily(all, (d) => (d === "2015-01-07" ? "" : tr.has(d) ? wave(d) : ""), "Date,Daily Return") }), /“Daily Return” in the returns file has nothing on line 10 \(2015-01-07\)\. If your market was closed/);
});

test("dates that only a whole column can settle are read as on the audit page", () => {
  const M = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" "), want = go({ returns: months(2014, 144, (i) => (i % 5) - 1.5 + "%") }).at.rows["10"].gross, f = (g) => "Month,Gross\n" + Array.from({ length: 144 }, (_, i) => { const y = 2014 + Math.floor(i / 12), m = i % 12; return g(y, m) + "," + ((i % 5) - 1.5) + "%"; }).join("\n"), p = (n) => ("0" + n).slice(-2);
  for (const g of [(y, m) => `${y}${p(m + 1)}`, (y, m) => `${p(y % 100)}-${M[m]}`, (y, m) => `${p(m + 1)}/${p(y % 100)}`, (y, m) => `${y}M${p(m + 1)}`, (y, m) => `${y} ${M[m]}`]) near(go({ returns: f(g) }).at.rows["10"].gross, want, g(2018, 0));
});

test("a running total is never compounded as if it were each period's return, whatever it is called", () => {
  const n = 48, r = Array.from({ length: n }, (_, i) => ((i * 7) % 11 - 4) / 1000), pc = (x) => (x * 100).toFixed(6) + "%", so = (k, a = r) => { let v = 1; return a.map((x, i) => { if (k && i % k === 0) v = 1; return (v *= 1 + x) - 1; }); }, file = (h, ...cols) => "Date," + h + "\n" + r.map((_, i) => me(2022, i + 1) + "," + cols.map((c) => pc(c[i])).join(",")).join("\n"), yr = r.slice(-12).reduce((v, x) => v * (1 + x), 1) - 1, x = { ad: { gross: { 1: yr }, net: { 1: (1 + yr) * 0.99 - 1 } } };
  for (const h of ["Cumulative Return", "Cum. Gross", "Gross Since Inception", "Gross ITD", "GrossITD", "Inception-to-Date Gross", "Net_Cumulative", "Gross since launch"]) assert.throws(() => go({ ...x, returns: file(h, so(0)) }), (e) => e instanceof P.ProofError && /is a running total since the start, not the return of each month/.test(e.message) && !!e.grid, h);
  for (const h of ["YTD Return", "YTDReturn", "Gross (YTD)", "Net FYTD", "Year to date gross"]) assert.throws(() => go({ ...x, returns: file(h, so(12)) }), /is the total for the year so far/, h); assert.throws(() => go({ ...x, returns: file("QTD Gross", so(3)) }), /quarter so far/);
  for (const h of ["Gross QTD,Gross MTD", "Gross YTD,Gross Return", "QTD Return,Monthly Return", "Cumulative Return,MTD Return"]) near(go({ ...x, returns: file(h, h[0] === "C" ? so(0) : so(/YTD/.test(h) ? 12 : 3), r) }).at.rows["1"].gross, yr, h);
  assert.throws(() => T.read(file("Gross YTD,Gross MTD", so(12), r), { map: { when: 0, gross: 1, net: -1, bench: -1 } }), /“Gross YTD”.*year so far/, "chosen by hand, it is still refused");
  const q = "Date,Gross QTD\n" + Array.from({ length: 48 }, (_, i) => me(2014, 3 * (i + 1)) + ",2%").join("\n"); near(go({ returns: q }).at.rows["1"].gross, 1.02 ** 4 - 1, "quarter to date is the quarter's return at its end"); assert.throws(() => go({ returns: q.replace("QTD", "MTD") }), /month so far/); assert.throws(() => go({ returns: daily(open("2020-01-01", "2025-12-31"), wave, "Date,Gross MTD") }), /month so far, not the return of each day/);
  const b = go({ ...x, returns: file("Gross,Benchmark YTD", r, so(12)) }); assert.equal(b.R.bench, null); assert.match(b.findings.find((f) => f.id === "totalcol").title, /We didn’t use “Benchmark YTD”/);
  let v = 1; near(go({ ...x, returns: "Date,Cumulative growth of $1\n2021-12-31,1\n" + r.map((y, i) => me(2022, i + 1) + "," + (v *= 1 + y).toFixed(12)).join("\n") }).at.rows["1"].gross, yr, "a growth of $1 is a level");
});

test("steady returns are not taken for account values; when the numbers could mean two things we ask", () => {
  let seed = 3; const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296, g = () => Math.sqrt(-2 * Math.log(rnd() + 1e-12)) * Math.cos(2 * Math.PI * rnd()), f = (n, x, dp, h = "Gross") => months(2018, n, (i) => x(i).toFixed(dp), "Month," + h);
  for (let k = 0; k < 60; k++) for (const [u, dp] of [[1, 2], [0.01, 4]]) { const R = T.read(f(96, () => Math.max(0.05, 0.85 + 0.1 * g()) * u, dp)); assert.equal(R.units, u === 1 ? "percent" : "fraction"); assert.ok(!R.ask); assert.equal(R.D.length, 96); }
  let v = 1; const lv = Array.from({ length: 96 }, () => (v *= 1.008 + 0.02 * g())); assert.equal(T.read(f(96, (i) => lv[i], 4)).ask, true); for (const h of ["Growth of $1 gross", "Net asset value (NAV)"]) { const R = T.read(f(96, (i) => lv[i], 4, h)); assert.ok(R.units === "value" && !R.ask, h); } const big = T.read(f(96, (i) => lv[i] * 1000, 2)); assert.ok(big.units === "value" && big.sure);
  const fac = f(96, (i) => (i % 3 ? 1.02 : 0.98) + (i % 5) / 1000, 4); assert.equal(T.read(fac).ask, true); near(T.read(fac, { units: "factor" }).gross[1], 0.021); assert.throws(() => go({ returns: fac }), (e) => e instanceof P.ProofError && /We can’t tell what the numbers in your returns file are/.test(e.message)); assert.equal(go({ returns: fac, units: "percent" }).at.rows["1"].gross > 0, true);
  const cash = daily(open("2021-01-01", "2025-12-31"), (d, i) => (0.013 + (i % 7) / 1000).toFixed(4)); assert.ok(T.read(cash).units === "percent" && !T.read(cash).ask); assert.equal(T.read(daily(open("2021-01-01", "2025-12-31"), () => (0.045 * g()).toFixed(4))).ask, true);
  for (const p of ["web/fact-sheet.html", "web/track-record-check.html"]) assert.ok(readFileSync(new URL("../../" + p, import.meta.url), "utf8").includes("must:raw.ask"), p);
});

test("a fee is taken by the calendar: rows on weekends and holidays cost nothing extra", () => {
  const all = open("2020-01-01", "2025-12-31", () => true), tr = new Set(open("2020-01-01", "2025-12-31")), ret = (d) => (tr.has(d) ? wave(d) : "0%"), nets = [[...tr], open("2020-01-01", "2025-12-31", (d) => new Date(d).getUTCDay() % 6 > 0), all].map((ds) => go({ returns: daily(ds, ret), fee: 0.02 }).at.rows); let v = 1; for (const d of tr) if (d > "2024-12-31") v *= 1 + parseFloat(wave(d)) / 100;
  for (const r of nets) { near(r["1"].net, v * 0.98 - 1); near(1 + r["5"].net, (1 + r["5"].gross) * 0.98); }
});

test("markets that trade on Sundays, and a Veterans Day on a Sunday", () => {
  const wk = (l, nyse) => (d) => l.includes(new Date(d).getUTCDay()) && (!nyse || new Date(d).getUTCDay() === 0 || I.tradingDay(d)), gone = (ds) => { const D = ds.map(Date.parse); return I.calendar(D).missed(D[0], D.at(-1)).map(iso); };
  const fut = wk([0, 1, 2, 3, 4, 5], true), D = open("1999-01-01", "2026-11-30", fut); assert.deepEqual(gone(D), []); assert.deepEqual(gone(open("2015-01-01", "2025-12-31", wk([0, 1, 2, 3, 4]))), []); assert.deepEqual(gone(D.filter((d) => !["2025-06-08", "2025-06-10"].includes(d))), ["2025-06-08", "2025-06-10"]);
  const c = I.calendar(D.map(Date.parse)); assert.ok(c.sure && c.ny); assert.deepEqual(c.missed(Date.UTC(2026, 9, 30), Date.UTC(2026, 9, 31)), []); assert.deepEqual(go({ returns: daily(open("2025-01-02", "2025-12-31", fut), wave) }).at.need, ["1"]);
  assert.deepEqual(gone([...open("2020-01-01", "2022-12-31"), ...open("2023-01-01", "2025-12-31", () => true)]), [], "a market that starts to trade every day");
  const bond = (d) => { const x = new Date(d), y = x.getUTCFullYear(), v = Date.UTC(y, 10, 11); return I.tradingDay(d) && !(x.getUTCMonth() === 9 && x.getUTCDay() === 1 && x.getUTCDate() > 7 && x.getUTCDate() < 15) && d !== v + (new Date(v).getUTCDay() === 0 ? DAY : 0); }; assert.deepEqual(gone(open("2001-01-01", "2024-12-31", bond)), []);
});

test("the first of each month written day first is read as months, in either order and with any mark", () => {
  const f = (n, mark, step = 1, rev = false, us = false) => { const l = Array.from({ length: n }, (_, i) => { const [y, m, d] = iso(Date.UTC(2018, i * step, 1)).split("-"); return (us ? [m, d, y] : [d, m, y]).join(mark) + ",1%"; }); if (rev) l.reverse(); return "Date,Gross\n" + l.join("\n"); };
  for (const [n, s] of [[96, 1], [10, 1], [12, 1], [32, 3]]) for (const m of ["/", ".", "-"]) for (const rev of [false, true]) for (const us of [false, true]) { const R = T.read(f(n, m, s, rev, us)); assert.equal(R.ppy, 12 / s, `${n} ${m} ${rev} ${us}`); assert.equal(R.D.length, n); assert.equal(iso(R.D[0]), "2018-01-31"); }
});

test("the page is wired, sends nothing, and quotes the detection rate this file measures", () => {
  const read = (f) => readFileSync(new URL("../../" + f, import.meta.url), "utf8"), h = read("web/track-record-check.html"), v = JSON.parse(read("vercel.json"));
  assert.ok(v.rewrites.some((r) => r.source === "/track-record-check" && r.destination === "/web/track-record-check.html") && read("web/sitemap.xml").includes("/track-record-check<") && read("web/proof.html").includes('href="/track-record-check"'));
  assert.ok(!/fetch\(|XMLHttpRequest|sendBeacon/.test(h)); assert.ok(h.indexOf("OGTrack.sample(today()).returns).then") > 0, "the example's fingerprint is made when the page opens"); for (const w of ["1,000 made-up ads", "all 500 planted mistakes", "not a substitute for the advice of an attorney", "Nothing is uploaded"]) assert.ok(h.includes(w), w);
  assert.match(read("web/terms.html"), /covers one strategy, in the fact sheet builder and in both performance checks, and fee billing and fee checks for one advisory firm, for 12 months/);
});

test("returns dated on days the market was closed are reported; ordinary records are not", () => {
  const all = open("2015-12-31", "2025-12-31"), look = (more) => go({ returns: daily([...all, ...more].sort(), (d) => (more.includes(d) ? "1.10%" : wave(d))) }).findings.find((f) => f.id === "closed");
  const sats = open("2021-01-01", "2021-12-31", (d) => new Date(d).getUTCDay() === 6).slice(0, 12), hit = look(sats); assert.equal(hit.level, "fix"); assert.match(hit.title, /has a return on 12 days when its market was closed/); assert.ok(hit.text.startsWith(sats[0]) && /and 7 other days/.test(hit.text));
  assert.equal(look(["2021-07-04"]).level, "check"); assert.equal(look([]), undefined);
  assert.equal(go({ returns: daily(open("2015-12-31", "2025-12-31", () => true), wave) }).findings.find((f) => f.id === "closed"), undefined);
});

test("a year and a month in two columns make one date, however they are written, and a year merged over its months counts for each", () => {
  const N = ["Jan", "Feb.", "March", "Apr", "May", "Jun", "Jul", "Aug", "Sept", "Oct", "Nov", "December"], r = (i) => (((i * 7) % 11) - 4) / 5, file = (h, f, n = 36) => h + "\n" + Array.from({ length: n }, (_, i) => f(2023 + Math.floor(i / 12), (i % 12) + 1, i) + `,${r(i)}%,${(r(i) - 0.1).toFixed(2)}%`).join("\n");
  const two = (n) => String(n).padStart(2, "0"), want = T.read(file("Date,Gross,Net", (y, m) => `${y}-${two(m)}-28`), {}).gross;
  for (const [h, f] of [["Year,Month", (y, m) => `${y},${m}`], ["Year,Month", (y, m) => `${m === 1 ? y : ""},${N[m - 1]}`], ["Month,Year", (y, m) => `${N[m - 1]},${y}`], ["YEAR,MONTH", (y, m) => `${y} (one merged cell over 12 rows),${two(m)}`], ["Year,Month,Day", (y, m) => `${y},${m},28`]]) {
    const g = T.read(file(h + ",Gross,Net", f), {}); assert.deepEqual(g.gross, want, h); assert.equal(g.ppy, 12); const l = T.columnTable.columns(g.grid); assert.equal(l.find((q) => /year/i.test(q.name)).fixed, "Part of the date"); assert.ok(T.columnTable.plain(l), h); assert.equal(new Date(g.start).getUTCFullYear(), 2022);
  }
  assert.equal(T.read(file("Year,Quarter,Gross,Net", (y, m, i) => `${2015 + (i >> 2)},Q${(i % 4) + 1}`, 20), {}).ppy, 4);
  assert.deepEqual(T.read(file("Date,Year,Month,Gross,Net", (y, m) => `${y}-${two(m)}-28,1999,x`), {}).gross, want, "a whole date in the file is the one we use");
  assert.throws(() => T.read(file("Year,Month,Gross,Net", (y, m) => `,${m}`), {}), /couldn\u2019t find the Date column/); assert.throws(() => T.read(file("Year,Month,Gross,Net", (y, m) => `2023,${m}`), {}), /more than once/);
});

test("a table with a row for each year and a column for each month is read; one row a year is refused with the reason", () => {
  const MON = "Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct,Nov,Dec", v = (y, m, less = 0) => (((y * 7 + m * 5) % 9) - 3 - less) / 2, row = (y, less, name = "") => y + name + "," + Array.from({ length: 12 }, (_, m) => v(y, m, less).toFixed(2) + "%").join(","), Y3 = [2023, 2024, 2025], flat = (less) => Y3.flatMap((y) => Array.from({ length: 12 }, (_, m) => v(y, m, less) / 100));
  const same = (a, b) => { assert.equal(a.length, b.length); a.forEach((x, i) => near(x, b[i], i)); }, table = (t, less) => `${t}\nYear,${MON},YTD\n` + Y3.map((y) => row(y, less) + ",9.99%").join("\n") + "\n";
  const net = T.read(table("Harbor Core Composite\nNet of fees", 0)); same(net.net, flat(0)); assert.ok(!net.gross); assert.equal(new Date(net.D[0]).toISOString().slice(0, 10), "2023-01-31");
  const two = T.read(table("Gross returns", 0) + "\n" + table("Net returns", 0.1)); same(two.gross, flat(0)); same(two.net, flat(0.1)); const rows = T.read(`Year,,${MON}\n` + Y3.map((y) => row(y, 0, ",Gross") + "\n" + row(y, 0.1, ",Net")).join("\n") + "\n"); same(rows.gross, flat(0)); same(rows.net, flat(0.1));
  // nothing says which: ask, and the answer is followed
  let e; try { T.read(table("Harbor", 0)); } catch (x) { e = x; } assert.match(e.message, /^Are the returns in your table of years and months before or after fees\?/); assert.ok(e.grid); same(T.read(table("Harbor", 0), { map: { when: 0, gross: -1, net: 1 } }).net, flat(0));
  assert.throws(() => T.read(table("", 0) + "\n" + table("", 0.1)), /2 tables with a row for each year, and we can\u2019t tell which returns are before fees/); assert.throws(() => T.read(table("Net", 0).replace(row(2024, 0), row(2024, 0).replace(/,[^,]*%/, ",x1"))), /Line 4 has \u201cx1\u201d: not a number we can read/);
  for (const h of ["Year,Composite Gross Return,Composite Net Return", "Calendar Year,Gross,Net", "Date,Gross,Net", "Period,Gross,Net"]) assert.throws(() => T.read(h + "\n2021,9%,8%\n2022,-4%,-5%\n2023,12%,11%\n2024,7%,6%\n"), /Your returns file has one row for each year\. We need a return for each month or each quarter/, h);
  assert.throws(() => T.read("Year,Q1,Q2,Q3,Q4,YTD\n" + Y3.map((y) => y + ",1%,2%,-1%,0.5%,2%").join("\n") + "\n"), /a column for each quarter\. Put the quarters in one column, such as 2019 Q1/); assert.equal(T.read("Quarter,Gross\n" + Y3.flatMap((y) => [1, 2, 3, 4].map((q) => `${y} Q${q},1%`)).join("\n") + "\n").D.length, 12);
  // a file by quarter or month that also has a year column is no yearly file
  assert.equal(T.read("Year,Quarter,Gross\n" + Y3.flatMap((y) => [1, 2, 3, 4].map((q) => `${y},Q${q},1%`)).join("\n") + "\n").D.length, 12);
});

test("before or after fees is said by a label, never by a word inside a name, and an index is never the fund", () => {
  for (const h of ["Net", "Net of Fees", "Net-of-Fee Return", "Fund (Net)", "Acme Growth - Net", "Acme Growth, net of all fees", "Net Returns", "Monthly Net Return", "Composite Net", "Return After Fees", "After-Fee Return", "Net TWR (%)", "Net Zero Equity (Net)", "Net 3Y Ann", "Acme Gross Domestic Fund (Net)", "Net USD", "Acme Value Net"]) assert.equal(T.side(h), "net", h);
  for (const h of ["Gross", "Gross of Fees", "Before fees", "Net Zero Equity (Gross)", "Gross of fees (net of transaction costs)", "Composite, gross of fees vs MSCI ACWI net", "GROSS_RETURN", "Gross: Acme Growth"]) assert.equal(T.side(h), "gross", h);
  for (const h of ["Net Zero Equity", "Acme Net Zero Transition Equity", "Net Lease Fund", "MSCI World (Net)", "MSCI ACWI Net TR", "S&P 500 Net", "Benchmark net of fees", "After Tax Return", "Gross and Net", "Return", "Network Fund", "Internet Gross Margin Fund", "Sunset After Dark"]) assert.equal(T.side(h), "", h);
  assert.equal(T.side("Acme Safety Net", true), "", "the last word of a title is no label on its own");
  const r = (h) => "Date," + h + "\n" + Array.from({ length: 24 }, (_, i) => `${2023 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, "0")}-28` + h.split(",").map((_, k) => `,${((i * 7 + k) % 9) - 3}.1%`).join("")).join("\n") + "\n", uses = (t) => { let g; try { g = T.read(t).grid; } catch (e) { g = e.grid; } return T.columnTable.columns(g).map((q) => q.use); };
  assert.deepEqual(uses(r("Net Zero Equity")), ["when", null]); assert.deepEqual(uses(r("Gross,MSCI World (Net)")), ["when", "gross", "bench"]); assert.deepEqual(uses(r("Net Lease Fund (Gross),Net Lease Fund (Net)")), ["when", "gross", "net"]);
});

test("a year table shows its rows as columns under their own names; marks, notes and the month it begins in are told", () => {
  const MON = "Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct,Nov,Dec", Y = [2022, 2023, 2024], v = (y, k, m) => ((((y * 7 + m * 5 + k * 3) % 9) - 3) / 2).toFixed(2) + "%", row = (y, k, name) => `${y}${name == null ? "" : "," + name},` + Array.from({ length: 12 }, (_, m) => v(y, k, m)).join(",");
  const t = (top, names) => (top ? top + "\n" : "") + `Year,,${MON}\n` + Y.map((y) => names.map((n, k) => row(k ? "" : y, k, n).replace(/^,/, ",")).join("\n")).join("\n") + "\n", read = (x) => { let g; try { g = T.read(x).grid; } catch (e) { g = e.grid; if (!g) throw e; } const l = T.columnTable.columns(g); return [l.slice(1).map((q) => `${q.name}=${q.use}`), T.columnTable.plain(l)]; };
  for (const [top, names, want, plain] of [["Acme Composite (Net of Fees)", ["Fund", "S&P 500"], ["Fund (Net of fees)=net", "S&P 500=bench"], false], ["", ["Gross", "Net"], ["Gross=gross", "Net=net"], true], ["", ["Gross", "Net", "MSCI ACWI (Net)"], ["Gross=gross", "Net=net", "MSCI ACWI (Net)=bench"], false], ["Acme Global", ["Composite Gross", "MSCI World (Net)"], ["Composite Gross=gross", "MSCI World (Net)=bench"], false],
    ["", ["Net Zero Equity (Gross)", "Net Zero Equity (Net)", "Index"], ["Net Zero Equity (Gross)=gross", "Net Zero Equity (Net)=net", "Index=bench"], false], ["", ["Acme Composite Net", "Blended Benchmark", "Excess"], ["Acme Composite Net=net", "Blended Benchmark=bench", "Excess="], false], ["Acme, gross of fees vs MSCI ACWI net", ["Composite", "Index"], ["Composite (Gross of fees)=gross", "Index=bench"], true], ["", ["Net Zero Equity", "Index"], ["Net Zero Equity=null", "Index=bench"], false]]) assert.deepEqual(read(t(top, names)), [want, plain], top + names);
  const one = (top, f = (y) => y) => `${top}\nYear,${MON}\n` + Y.map((y) => `${f(y)},` + row(y, 0).slice(5)).join("\n") + "\n"; assert.deepEqual(read(one("Acme Net Zero Transition Equity")), [["Monthly returns=null"], false]); assert.deepEqual(read(one("Acme Safety Net")), [["Acme Safety Net=net"], false]);
  const ad = (returns) => T.check({ returns, fee: 0.01, today: "2025-06-10", asOf: "2024-12-31", kind: "accounts", feeKind: "paid", map: { when: 0, gross: -1, net: 1, bench: -1 }, ad: { gross: {}, net: { 1: 0.1 } } }).findings.filter((f) => /marked|filenotes/.test(f.id)).map((f) => f.title + ". " + f.text).join(" ");
  assert.equal(ad(one("Net of fees")), ""); assert.match(ad(one("Net of fees").replace(/%\n$/, "%E\n")), /marks a return as an estimate or with a note\. We used the number as it is/); assert.match(ad(one("Net of fees", (y) => (y < 2024 ? y + "*" : y)) + "* Returns before 2024 are hypothetical\n"), /puts a mark beside 2022 to 2023 in the table\. That is 24 returns, from January 2022 to December 2023\. Your file says: \u201c\* Returns before 2024 are hypothetical\u201d\. These pages are for returns of real accounts/);
  const FY = "Jul,Aug,Sep,Oct,Nov,Dec,Jan,Feb,Mar,Apr,May,Jun", fy = (f) => one("Net of fees", f).replace(MON, FY); assert.throws(() => T.read(fy((y) => y)), /whether the row \u201c2024\u201d begins in 2023 or in 2024\. Write each year as 2023\/24, with the year it begins in first/); assert.equal(new Date(T.read(fy((y) => `${y}/${y - 1999}`)).D[0]).toISOString().slice(0, 7), "2022-07");
});

test("headings in two rows give each column both, so two columns called Gross can be told apart", () => {
  const t = ",Class A,,Class I,\nDate,Gross,Net,Gross,Net\n" + Array.from({ length: 24 }, (_, i) => `${2023 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, "0")}-28,${i % 5}.3%,${i % 5}.2%,${i % 5}.3%,${i % 5}.25%`).join("\n") + "\n"; let g; try { g = T.read(t).grid; } catch (e) { g = e.grid; }
  assert.deepEqual(T.columnTable.columns(g).map((q) => [q.name, q.use]), [["Date", "when"], ["Class A Gross", null], ["Class A Net", null], ["Class I Gross", null], ["Class I Net", null]]);
});

test("rows for two portfolios, and a row without a date, are named", () => {
  const two = (n) => `Portfolio,Date,Gross,Net\n` + n.flatMap((p, k) => Array.from({ length: 24 }, (_, i) => `${p},${2023 + Math.floor(i / 12)}-${String(i % 12 + 1).padStart(2, "0")}-28,${i % 5}.${k}%,${i % 5 - 1}.${k}%`)).join("\n") + "\n";
  assert.throws(() => T.read(two(["Smith IRA", "Acme LCG"])), /^ProofError: Your returns file has rows for 2 names under \u201cPortfolio\u201d: \u201cSmith IRA\u201d, \u201cAcme LCG\u201d\. Keep the rows of one of them/);
  assert.throws(() => T.read(two(["Acme LCG"]) + "YTD 2026,,4%,3%\n"), /Line 26 of the returns file has no date: \u201cYTD 2026\u201d\. If it is a total for a longer period, take the row out/);
});
