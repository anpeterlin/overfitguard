// Tests for server-side recomputation (uses the real audit engine, web/overfitguard.js).
// Run: node --test api/_lib/recompute.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { recomputeForAttestation } from './recompute.mjs';

// Deterministic generators (mulberry32 + Box–Muller), matching the app's sample helpers.
function gen(seed, n, mu, sd) {
  let a = seed;
  const r = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const g = () => { let u = 0, v = 0; while (!u) u = r(); while (!v) v = r(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const out = []; for (let i = 0; i < n; i++) out.push(mu + sd * g());
  return out;
}

test('recompute: a genuinely good series yields LIKELY_REAL + a 64-hex commitment', () => {
  const r = gen(42, 800, 0.0009, 0.006);
  const out = recomputeForAttestation(r, { nTrials: 1, ppy: 252 });
  assert.equal(out.verdict, 'LIKELY_REAL');
  assert.match(out.commitment, /^[0-9a-f]{64}$/);
  assert.ok(out.metrics.oos_sharpe > 0);
  assert.equal(out.metrics.n_periods, 800);
  assert.equal(out.metrics.n_trials, 1);
});

test('recompute: a mirage (great in-sample, dead out-of-sample) is NOT attestable', () => {
  // first 65% strongly positive, last 35% negative — the classic overfit shape
  const n = 800, cut = Math.floor(n * 0.65), r = [];
  let a = 7; const rnd = () => { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
  const g = () => { let u = 0, v = 0; while (!u) u = rnd(); while (!v) v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  for (let i = 0; i < n; i++) r.push((i < cut ? 0.0012 : -0.0003) + 0.009 * g());
  const out = recomputeForAttestation(r, { nTrials: 500, ppy: 252 });
  assert.notEqual(out.verdict, 'LIKELY_REAL');
});

test('recompute: the commitment is deterministic for identical input', () => {
  const r = gen(99, 400, 0.0007, 0.005);
  const a = recomputeForAttestation(r, { nTrials: 1, ppy: 252 });
  const b = recomputeForAttestation(r.slice(), { nTrials: 1, ppy: 252 });
  assert.equal(a.commitment, b.commitment);
});

test('recompute: rejects missing / non-finite / oversized input', () => {
  assert.throws(() => recomputeForAttestation(null));
  assert.throws(() => recomputeForAttestation([1]));                       // too short
  assert.throws(() => recomputeForAttestation([1, 2, Infinity, 3]));       // non-finite
  assert.throws(() => recomputeForAttestation(new Array(200001).fill(0.001))); // too large
});

test('a report is never signed with an assumed trial count', () => {
  const r = Array.from({ length: 200 }, (_, i) => 0.002 + 0.004 * Math.sin(i * 1.7));
  for (const nTrials of [undefined, null, '', 0, -5, 2.5, 'many', Infinity]) assert.throws(() => recomputeForAttestation(r, { nTrials, ppy: 252 }), /how many configurations/, String(nTrials));
  assert.equal(recomputeForAttestation(r, { nTrials: 40, ppy: 252 }).metrics.n_trials, 40);
});
