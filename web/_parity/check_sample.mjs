// Guards the two in-app demo samples so the "aha" and the Pro payoff can't silently break:
// the mirage must still FAIL out-of-sample, and the genuine-edge sample must still score LIKELY_REAL
// (which is what surfaces the "Issue Verified Report" upsell). Run: node --test web/_parity/check_sample.mjs
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import OG from '../overfitguard.js';

const repo = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (p) => readFileSync(join(repo, p), 'utf8');

// The exact generators used inline in web/index.html (mulberry32 + Box-Muller gauss).
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
function gauss(rnd) { let u = 0, v = 0; while (u === 0) u = rnd(); while (v === 0) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); }

// --- mirage sample: loadSample() — seed 7, n 800, cut 0.65, mu 0.0012→-0.0003, sig 0.009, trials 500 ---
function mirage() {
  const rnd = mulberry32(7), n = 800, cut = Math.floor(n * 0.65), out = [];
  for (let i = 0; i < n; i++) { const mu = i < cut ? 0.0012 : -0.0003; out.push(Number((mu + 0.009 * gauss(rnd)).toFixed(6))); }
  return out;
}
// --- genuine-edge sample: loadPassingSample() — seed 113, n 1200, mu 0.00068, sig 0.0085, trials 6 ---
function genuine() {
  const rnd = mulberry32(113), n = 1200, out = [];
  for (let i = 0; i < n; i++) out.push(Number((0.00068 + 0.0085 * gauss(rnd)).toFixed(6)));
  return out;
}

test('the mirage sample still FAILS out-of-sample (the core free-tier aha)', () => {
  const res = OG.validate(mirage(), { nTrials: 500, periodsPerYear: 252 });
  assert.equal(res.verdict, 'FAILS_OUT_OF_SAMPLE', `mirage verdict drifted to ${res.verdict}`);
});

test('the genuine-edge sample still scores LIKELY_REAL (surfaces the Verified Report upsell)', () => {
  const res = OG.validate(genuine(), { nTrials: 6, periodsPerYear: 252 });
  assert.equal(res.verdict, 'LIKELY_REAL', `genuine-edge verdict drifted to ${res.verdict}`);
  assert.ok(res.deflatedSharpe >= 0.95, `DSR fell below the LIKELY_REAL bar: ${res.deflatedSharpe}`);
  assert.ok(res.oosRetention >= 0.5, `OOS retention fell below 50%: ${res.oosRetention}`);
  const kf = OG.kfoldOosSharpe(genuine(), 5, { periodsPerYear: 252 });
  assert.equal(kf.consistent, true, 'genuine-edge sample should be consistent across all k-folds');
});

test('the app wires both samples and keeps the generator params in sync with this test', () => {
  const h = read('web/index.html');
  assert.ok(h.includes('id="samplePass"'), 'the "Load a genuine edge" button is missing');
  assert.ok(/function loadPassingSample\(\)/.test(h), 'loadPassingSample() is missing');
  assert.ok(h.includes("$('samplePass').addEventListener"), 'samplePass click is not wired');
  // the exact literals this test reproduces must appear in the page, or the two drift apart
  assert.ok(h.includes('mulberry32(113)') && h.includes('0.00068') && h.includes('0.0085'), 'genuine-edge params drifted from the test');
  assert.ok(h.includes('mulberry32(7)') && h.includes('0.0012'), 'mirage params drifted from the test');
});

test("the sample report's returns file is the data behind it, and gives the signed result", () => {
  const v = JSON.parse(read("examples/data/sample_attestation.json")), text = read("examples/data/sample_returns_file.json"), a = v.attestation, d = JSON.parse(text), r = OG.validate(d.returns, { nTrials: d.trials, periodsPerYear: d.ppy });
  assert.equal(createHash("sha256").update(text).digest("hex"), a.commitment); assert.deepEqual(JSON.parse(v.canonical), Object.fromEntries(Object.entries(a).filter(([k]) => k !== "created_at")));
  assert.deepEqual([r.verdict, r.deflatedSharpe, r.outOfSampleSharpe], [a.verdict, a.metrics.dsr, a.metrics.oos_sharpe]);
  for (const f of ["web/for-managers.html", "web/for-allocators.html", "web/backtest.html", "web/index.html"]) assert.ok(read(f).includes(a.id), f);
});
