// Tests for server-side recomputation (uses the real audit engine, web/overfitguard.js).
// Run: node --test api/_lib/recompute.test.mjs
import assert from 'node:assert/strict';
import test from 'node:test';

import { checkPeriod, recomputeForAttestation } from './recompute.mjs';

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

test('checkPeriod: a monthly record must have every month; future end dates are refused', () => {
  const at = (n, start, end, ppy = 12) => () => checkPeriod({ start, end, n, ppy });
  for (const [n, s, e] of [[60, '2020-01-31', '2024-12-31'], [60, '2020-01-01', '2025-01-01'], [59, '2020-01-31', '2024-12-31']]) assert.doesNotThrow(at(n, s, e));
  assert.throws(at(54, '2020-01-31', '2024-12-31'), /cover 60 months, but there are 54 monthly returns/);
  assert.throws(at(1100, '2020-01-02', '2024-12-31', 252), /no periods are left out/);
  // 2020 to 2024: 1,258 New York days, 1,304 weekdays, 1,565 days but Saturdays, 1,826 days. London had 1,265.
  for (const n of [1258, 1257, 1254, 1265, 1304, 1565, 1557, 1826]) assert.doesNotThrow(at(n, '2020-01-02', '2024-12-31', 252), String(n));
  assert.throws(at(1218, '2020-01-02', '2024-12-31', 252), /cover 1,258 trading days in New York, but there are 1,218 daily returns, so 40 are missing/);
  for (const n of [1238, 1400, 1700, 1790]) assert.throws(at(n, '2020-01-02', '2024-12-31', 252), /Those dates cover/, String(n));
  assert.doesNotThrow(at(261, '2020-01-03', '2024-12-27', 52)); assert.throws(at(250, '2020-01-03', '2024-12-27', 52), /cover 261 weeks, but there are 250 weekly returns/);
  assert.throws(at(60, '2096-01-31', '2100-12-31'), /in the future/);
});

test('recompute: balances, running totals and blanks are refused, smoothed fund returns are not', () => {
  const r = gen(42, 800, 0.0009, 0.006), curve = [], total = []; let e = 1;
  for (const x of r) { e *= 1 + x; curve.push(100 * e); total.push(e - 1); }
  for (const bad of [curve, curve.map((x) => x / 100), total, total.map((x) => x * 100)]) assert.throws(() => recomputeForAttestation(bad, { nTrials: 1, ppy: 252 }), /not the return of each period/);
  for (const v of [null, '', false, [], '0.01', undefined]) assert.throws(() => recomputeForAttestation([...r.slice(0, 99), v], { nTrials: 1, ppy: 252 }), /A blank is not a 0% return/);
  let s = 0; const credit = gen(3, 84, 0, 0.002).map((x) => 0.0085 + (s = 0.6 * s + x));
  assert.equal(recomputeForAttestation(credit, { nTrials: 1, ppy: 12 }).verdict, 'LIKELY_REAL');
  assert.equal(recomputeForAttestation(credit.map((x) => x * 100), { nTrials: 1, ppy: 12 }).verdict, 'LIKELY_REAL');
});
