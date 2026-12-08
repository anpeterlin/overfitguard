// Server-side recomputation for Verified Report issuance. When a user issues an attestation, the
// browser sends the raw return series ONCE; we re-run the SAME audit engine here (web/overfitguard.js
// — the single source of truth, kept in lockstep with the Python core) and derive the verdict,
// metrics, and holdout commitment ourselves. This is what makes "verified" mean *we checked* rather
// than *we were told*: the client cannot forge a passing verdict.
//
// Privacy: the returns are used transiently to compute and sign, then discarded by the caller — only
// the SUMMARY (verdict + a few metrics) and the opaque commitment hash are ever stored. We never log
// or persist the raw series.
import crypto from 'node:crypto';
import OG from '../../web/overfitguard.js';

// Python-style round-half-to-even — matches the engine's internal holdout split exactly.
function pyRound(x) {
  const f = Math.floor(x), d = x - f;
  if (d < 0.5) return f;
  if (d > 0.5) return f + 1;
  return (f % 2 === 0) ? f : f + 1;
}

const HOLDOUT_FRAC = 0.35;        // engine default (web/overfitguard.js validate())
const MAX_POINTS = 200000;        // guard against oversized payloads

/**
 * Re-run the audit and derive the signable facts from the raw returns.
 * @param {number[]} returns
 * @param {{nTrials?:number, ppy?:number}} opts
 * @returns {{verdict:string, metrics:object, commitment:string}}
 * @throws if the returns are missing/invalid/too large.
 */
export function recomputeForAttestation(returns, opts = {}) {
  if (!Array.isArray(returns) || returns.length < 2) throw new Error('returns required');
  if (returns.length > MAX_POINTS) throw new Error('too many return points');
  const nums = returns.map(Number);
  if (nums.some((x) => !isFinite(x))) throw new Error('returns must be finite numbers');

  const nTrials = Math.max(1, Math.floor(Number(opts.nTrials) || 1));
  const ppy = Number(opts.ppy) || 252;

  const res = OG.validate(nums, { nTrials, periodsPerYear: ppy });

  // The sealed out-of-sample segment the engine evaluated — same split, so the commitment is a
  // reproducible fingerprint anyone can recompute from the revealed data + the open-source algorithm.
  const n = nums.length;
  let split = pyRound(n * (1 - HOLDOUT_FRAC));
  split = Math.min(Math.max(split, 30), n - 30);
  const oos = nums.slice(split);
  const commitment = crypto.createHash('sha256')
    .update(JSON.stringify({ oos, split, n, ppy }))
    .digest('hex');

  return {
    verdict: res.verdict,
    metrics: {
      dsr: res.deflatedSharpe,
      in_sharpe: res.inSampleSharpe,
      oos_sharpe: res.outOfSampleSharpe,
      n_periods: res.nPeriods,
      n_trials: res.nTrials,
    },
    commitment,
  };
}
