// Guards the public Deflated Sharpe Ratio calculator: its from-summary-stats math MUST equal the
// series-based engine (a wrong calculator would destroy the credibility that's the whole point), and
// the page + routing must stay wired. Run: node --test web/_parity/check_dsr.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import OG from "../overfitguard.js";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(join(repo, p), "utf8");

function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function gauss(rnd) { let u = 0, v = 0; while (u === 0) u = rnd(); while (v === 0) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }
function gen(seed, n, mu, sig) { const rnd = mulberry32(seed), out = []; for (let i = 0; i < n; i++) out.push(mu + sig * gauss(rnd)); return out; }

test("deflatedSharpeFromStats EXACTLY matches the series-based deflatedSharpeRatio", () => {
  const cases = [[1, 1000, 0.0005, 0.01, 100], [7, 800, 0.0012, 0.009, 500], [113, 1200, 0.00068, 0.0085, 6], [42, 500, 0.0, 0.01, 1000], [99, 2000, 0.0008, 0.012, 50]];
  for (const [seed, n, mu, sig, N] of cases) {
    const r = gen(seed, n, mu, sig);
    const fromSeries = OG.deflatedSharpeRatio(r, N, 252);
    const fromStats = OG.deflatedSharpeFromStats({
      sharpe: OG.annualizedSharpe(r, 252), periods: n, trials: N,
      skew: OG.pandasSkew(r), kurtosis: OG.pandasKurtExcess(r) + 3, ppy: 252,
    });
    assert.ok(fromStats.ok, `from-stats returned not-ok for seed ${seed}`);
    assert.ok(Math.abs(fromSeries - fromStats.dsr) < 1e-12, `DSR mismatch seed ${seed}: ${fromSeries} vs ${fromStats.dsr}`);
  }
});

test("the DSR is monotonically harder as the number of trials rises", () => {
  const base = { sharpe: 1.5, periods: 1000, skew: 0, kurtosis: 3, ppy: 252 };
  const vals = [1, 10, 100, 1000].map((N) => OG.deflatedSharpeFromStats({ ...base, trials: N }).dsr);
  for (let i = 1; i < vals.length; i++) assert.ok(vals[i] < vals[i - 1], "more trials must lower the DSR");
});

test("degenerate / insufficient inputs are rejected, not silently wrong", () => {
  assert.equal(OG.deflatedSharpeFromStats({ sharpe: 2, periods: 2, trials: 10, ppy: 252 }).ok, false); // n < 3
  assert.equal(OG.deflatedSharpeFromStats({ sharpe: NaN, periods: 1000, trials: 10 }).ok, false);
});

test("the calculator page and its routing are wired", () => {
  assert.ok(existsSync(join(repo, "web/dsr-calculator.html")), "web/dsr-calculator.html missing");
  const h = read("web/dsr-calculator.html");
  assert.match(h, /rel="canonical"\s+href="https:\/\/www\.overfitguard\.com\/tools\/deflated-sharpe-ratio-calculator"/);
  assert.ok(h.includes("deflatedSharpeFromStats"), "page must call the shared engine, not its own math");
  assert.ok(h.includes('src="/web/overfitguard.js"'), "page must load the real engine");
  assert.ok(/SoftwareApplication/.test(h) && /BreadcrumbList/.test(h), "structured data missing");
  const vercel = JSON.parse(read("vercel.json"));
  assert.ok(vercel.rewrites.some((r) => r.source === "/tools/deflated-sharpe-ratio-calculator" && /dsr-calculator\.html$/.test(r.destination)), "rewrite missing");
  assert.match(read("web/sitemap.xml"), /<loc>https:\/\/www\.overfitguard\.com\/tools\/deflated-sharpe-ratio-calculator<\/loc>/, "sitemap entry missing");
});

test("the authors' own example comes out at 0.900 with their inputs; carry-over matches the audit", () => {
  const paper = { sharpe: 2.5, periods: 1250, trials: 100, skew: -3, kurtosis: 10, ppy: 250 };
  assert.ok(Math.abs(OG.deflatedSharpeFromStats({ ...paper, trialVariance: 0.5 }).dsr - 0.9004) < 1e-4);
  assert.equal(OG.showPct(OG.deflatedSharpeFromStats({ ...paper, ppy: 252, trialVariance: 0.5 }).dsr), "90.0%");      // the calculator counts 252 days
  assert.ok(OG.deflatedSharpeFromStats(paper).dsr > 0.95);                                                             // without the variance it clears the bar: the page says so
  const v = read("web/_parity/fixtures/returns/ac.csv").trim().split("\n").map(Number), a = OG.validate(v, { nTrials: 3, periodsPerYear: 12 });
  const same = OG.deflatedSharpeFromStats({ sharpe: a.fullSharpe, periods: v.length, trials: 3, skew: OG.pandasSkew(v), kurtosis: OG.pandasKurtExcess(v) + 3, ppy: 12, autocorrelation: OG.autocorrelationInflation(v).rho });
  assert.ok(Math.abs(same.dsr - a.deflatedSharpe) < 1e-12);
  for (const bad of [{ trials: 0 }, { trials: -50 }, { trialVariance: 0 }, { trialVariance: -1 }, { autocorrelation: 1 }]) assert.equal(OG.deflatedSharpeFromStats({ ...paper, ...bad }).ok, false, JSON.stringify(bad));
});

test("a score is never shown as the bar it misses, and a missing edge has no retention", () => {
  assert.deepEqual([0.9497, 0.95, 0.4999, 0.99999, NaN].map((x) => OG.showPct(x)), ["94.9%", "95.0%", "49.9%", "99.9%", "\u2014"]);
  assert.equal(OG.showPct(0.4983, 0, 0.5), "49%");
  const r = [...Array(400)].map((_, i) => 0.01 * Math.sin(i * 7.3) + (i < 260 ? -0.0005 : 0.004)), v = OG.validate(r, {});
  assert.ok(v.inSampleSharpe < 0 && v.outOfSampleSharpe > 0 && Number.isNaN(v.oosRetention)); assert.ok(v.notes.some((n) => /earlier part of the record shows no edge/.test(n)));
  assert.equal(OG.validate([null, "", false, [], ...r.slice(0, 80)], {}).nPeriods, 80);                                 // a blank is not a 0% return
});

test("screener: a steady edge is not hidden by volatile noise", () => {
  const cols = {}; for (let j = 0; j < 20; j++) cols["c" + j] = gen(j + 1, 1000, j === 3 ? 0.0008 : 0, j === 3 ? 0.003 : 0.03);
  const r = OG.screen(cols, { nBootstrap: 300 }); assert.deepEqual([r.verdict, r.bestName], ["BEST_IS_SIGNIFICANT", "c3"]);
});

test("a skewness and kurtosis no returns can have are refused, in both calculators", () => {
  const base = { sharpe: 2, periods: 1000, trials: 10, ppy: 252 };
  for (const [skew, kurtosis] of [[3, 1], [0, 0.5], [0, 0], [-2, 4]]) { assert.equal(OG.deflatedSharpeFromStats({ ...base, skew, kurtosis }).ok, false, `${skew}/${kurtosis}`); assert.equal(OG.minTrackRecordLength({ sharpe: 2, ppy: 12, skew, kurtosis }).ok, false); }
  for (const [skew, kurtosis] of [[0, 3], [0, 1], [-3, 10], [2, 5.1]]) assert.ok(OG.deflatedSharpeFromStats({ ...base, skew, kurtosis }).ok, `${skew}/${kurtosis}`);
  for (const p of ["web/dsr-calculator.html", "web/mintrl-calculator.html"]) assert.match(read(p), /KURT leaves out 3, so add 3 to it/, p);
});

test("every page describes the screener's test as it is: return over volatility, not the raw mean", () => {
  for (const p of ["web/faq.html", "web/whites-reality-check.html", "web/methods.html"]) { const h = read(p); assert.match(h, /judge[sd] (each candidate )?by its mean return divided by its own volatility/, p); assert.ok(!/r̄_best|r&#772;<sub>best|scaled best mean/.test(h), p); }
});
