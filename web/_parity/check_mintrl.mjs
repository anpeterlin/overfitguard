// Guards the public Minimum Track Record Length calculator: its from-summary-stats math MUST be the
// exact inverse of the engine's Probabilistic Sharpe Ratio (at n = MinTRL, the PSR equals the chosen
// confidence), and the page + routing must stay wired. Run: node --test web/_parity/check_mintrl.mjs
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync, existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import OG from "../overfitguard.js";

const repo = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const read = (p) => readFileSync(join(repo, p), "utf8");

// Independent reimplementation of the PSR-at-n, using only exported primitives, to cross-check MinTRL.
function psrAt(n, sharpe, ppy, skew, kurt, benchmarkSharpe) {
  const srPp = sharpe / Math.sqrt(ppy);
  const srStarPp = (benchmarkSharpe || 0) / Math.sqrt(ppy);
  const vr = (1 - skew * srPp + ((kurt - 1) / 4) * srPp * srPp) / (n - 1);
  return OG.normCdf((srPp - srStarPp) / Math.sqrt(vr));
}

test("at n = MinTRL the Probabilistic Sharpe Ratio equals the confidence (exact inverse)", () => {
  const cases = [
    { sharpe: 1.0, ppy: 252, confidence: 0.95, skew: 0, kurtosis: 3 },
    { sharpe: 2.0, ppy: 252, confidence: 0.95, skew: -0.5, kurtosis: 5 },
    { sharpe: 0.8, ppy: 12, confidence: 0.90, skew: 0, kurtosis: 3, benchmarkSharpe: 0.2 },
    { sharpe: 1.5, ppy: 52, confidence: 0.99, skew: 0.3, kurtosis: 4 },
    { sharpe: 1.5, ppy: 12, confidence: 0.95, skew: 0, kurtosis: 3 },
  ];
  for (const c of cases) {
    const r = OG.minTrackRecordLength(c);
    assert.ok(r.ok && isFinite(r.minTRL) && r.minTRL > 1, `expected a finite MinTRL for ${JSON.stringify(c)}`);
    const psr = psrAt(r.minTRL, c.sharpe, c.ppy, c.skew || 0, c.kurtosis == null ? 3 : c.kurtosis, c.benchmarkSharpe);
    // tolerance accounts only for the normInvCdf rational approximation used to get Z from the confidence
    assert.ok(Math.abs(psr - c.confidence) < 1e-6, `PSR(${r.minTRL.toFixed(3)}) = ${psr}, expected ${c.confidence}`);
    assert.ok(Math.abs(r.years - r.minTRL / c.ppy) < 1e-9, "years must equal periods / ppy");
  }
});

test("MinTRL grows with confidence and shrinks as the Sharpe rises", () => {
  const base = { ppy: 12, skew: 0, kurtosis: 3 };
  const byConf = [0.90, 0.95, 0.99].map((confidence) => OG.minTrackRecordLength({ ...base, sharpe: 1.5, confidence }).minTRL);
  for (let i = 1; i < byConf.length; i++) assert.ok(byConf[i] > byConf[i - 1], "higher confidence must need a longer record");
  const bySharpe = [0.5, 1.0, 2.0].map((sharpe) => OG.minTrackRecordLength({ ...base, sharpe, confidence: 0.95 }).minTRL);
  for (let i = 1; i < bySharpe.length; i++) assert.ok(bySharpe[i] < bySharpe[i - 1], "a higher Sharpe must need a shorter record");
});

test("an edge that doesn't beat the benchmark can never be proven (ok:false)", () => {
  assert.equal(OG.minTrackRecordLength({ sharpe: 0.2, ppy: 252, benchmarkSharpe: 0.5 }).ok, false);
  assert.equal(OG.minTrackRecordLength({ sharpe: 0.5, ppy: 252, benchmarkSharpe: 0.5 }).ok, false); // equal, not strictly greater
  assert.equal(OG.minTrackRecordLength({ sharpe: NaN, ppy: 252 }).ok, false);
  assert.equal(OG.minTrackRecordLength({ sharpe: 1.0, ppy: 252, confidence: 1.5 }).ok, false); // confidence out of range
});

test("the calculator page and its routing are wired", () => {
  assert.ok(existsSync(join(repo, "web/mintrl-calculator.html")), "web/mintrl-calculator.html missing");
  const h = read("web/mintrl-calculator.html");
  assert.match(h, /rel="canonical"\s+href="https:\/\/www\.overfitguard\.com\/tools\/minimum-track-record-length-calculator"/);
  assert.ok(h.includes("minTrackRecordLength"), "page must call the shared engine, not its own math");
  assert.ok(h.includes('src="/web/overfitguard.js"'), "page must load the real engine");
  assert.ok(/SoftwareApplication/.test(h) && /BreadcrumbList/.test(h), "structured data missing");
  const vercel = JSON.parse(read("vercel.json"));
  assert.ok(vercel.rewrites.some((r) => r.source === "/tools/minimum-track-record-length-calculator" && /mintrl-calculator\.html$/.test(r.destination)), "rewrite missing");
  assert.match(read("web/sitemap.xml"), /<loc>https:\/\/www\.overfitguard\.com\/tools\/minimum-track-record-length-calculator<\/loc>/, "sitemap entry missing");
});
