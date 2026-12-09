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
  assert.match(read("sitemap.xml"), /<loc>https:\/\/www\.overfitguard\.com\/tools\/deflated-sharpe-ratio-calculator<\/loc>/, "sitemap entry missing");
});
