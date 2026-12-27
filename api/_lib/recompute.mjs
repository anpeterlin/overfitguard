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
import OGIngest from '../../web/ingest.js';

// Python-style round-half-to-even — matches the engine's internal holdout split exactly.
function pyRound(x) {
  const f = Math.floor(x), d = x - f;
  if (d < 0.5) return f;
  if (d > 0.5) return f + 1;
  return (f % 2 === 0) ? f : f + 1;
}

const HOLDOUT_FRAC = 0.35;        // engine default (web/overfitguard.js validate())
const MAX_POINTS = 200000;        // guard against oversized payloads
// The annualization factor multiplies every signed Sharpe, so it can't be whatever the caller sends.
export const FREQUENCIES = { 252: 'daily', 52: 'weekly', 12: 'monthly' };

/** An input problem the issuer can fix; its message is shown to them. */
export class IssueError extends Error {}

/** Do the dates the issuer states fit the number of returns at this frequency? Throws IssueError if not. */
export function checkPeriod({ start, end, n, ppy }) {
  if (!start || !end) throw new IssueError('Enter the first and last date of the returns. They are printed on the report, so a reader can see whether it covers the whole track record.');
  if (!(Date.parse(start) >= Date.UTC(1900, 0, 1))) throw new IssueError('The first date is before 1900. Check the dates.');
  if (Date.parse(end) > Date.now() + 31 * 86400000) throw new IssueError('The track record end date is in the future. Check the dates.');
  if (ppy === 12) {      // months can be counted exactly, so a record with months left out is refused
    const [a, b] = [new Date(start), new Date(end)], months = (b.getUTCFullYear() - a.getUTCFullYear()) * 12 + b.getUTCMonth() - a.getUTCMonth() + 1;
    if (Math.abs(n - months) <= 1) return;                     // the first or last month may be partial
    throw new IssueError(`Those dates cover ${months} months, but there are ${n} monthly returns. `
      + 'Include every month (enter 0 for a month with no trading), or correct the return frequency or the dates.');
  }
  const years = (Date.parse(end) - Date.parse(start)) / (365.25 * 86400000);
  const ratio = n / Math.max(1, years * ppy);
  if (ratio >= 0.9 && ratio <= 1.6) return;                    // holidays, partial months, 365-day markets
  throw new IssueError(`Those dates span about ${years.toFixed(1)} years, which doesn't fit ${n} ${FREQUENCIES[ppy]} returns. `
    + 'Check the return frequency and the dates, and that no periods are left out.');
}

/**
 * Re-run the audit and derive the signable facts from the raw returns.
 * @param {number[]} returns
 * @param {{nTrials?:number, ppy?:number}} opts
 * @returns {{verdict:string, metrics:object, commitment:string, sealed:string}} `sealed` is the exact text the
 *          commitment is the SHA-256 of. It goes back to the issuer once, to reveal later; never store it.
 * @throws if the returns are missing/invalid/too large.
 */
export function recomputeForAttestation(returns, opts = {}) {
  if (!Array.isArray(returns) || returns.length < 2) throw new Error('returns required');
  if (returns.length > MAX_POINTS) throw new Error('too many return points');
  if (returns.some((x) => typeof x !== 'number' || !isFinite(x))) throw new IssueError('Every return must be a number. A blank is not a 0% return: enter 0 for a period with no trading.');
  const nums = returns.slice();
  // The page asks before it audits these. Never sign them, whoever sends them: a balance scores like a perfect strategy.
  if (['levels', 'cumulative', 'total'].includes(OGIngest.analyzeInput(nums).kind)) throw new IssueError('These numbers look like account balances, prices or a running total, not the return of each period. Convert them to returns and run the audit again before issuing.');

  if (OGIngest.analyzeInput(nums).kind === 'factor') throw new IssueError('These numbers look like growth factors, such as 1.004 for a gain of 0.4%. Subtract 1 from each (if they are near 100, divide by 100 first), and run the audit again. If 1.004 means 1.004%, divide each number by 100.');

  // The count is signed into the report. Never fill in 1 for a missing one: it is the most flattering value.
  const nTrials = Number(opts.nTrials);
  if (!(Number.isSafeInteger(nTrials) && nTrials >= 1)) throw new IssueError('Enter how many configurations you tried, as a whole number of 1 or more.');
  const ppy = Number(opts.ppy);
  if (!FREQUENCIES[ppy]) throw new IssueError('Choose daily, weekly or monthly as the return frequency.');

  const res = OG.validate(nums, { nTrials, periodsPerYear: ppy });

  if (OG.tooGood(res)) throw new IssueError('These numbers give a Sharpe ratio far above almost any real record, so we can’t sign a report for them. Check that they are the return of each period, not a win rate, a price or a score.');

  // A fingerprint of everything the verdict depends on, so whoever is shown this file can work the verdict out again.
  const n = nums.length;
  let split = pyRound(n * (1 - HOLDOUT_FRAC));
  split = Math.min(Math.max(split, 30), n - 30);
  const sealed = JSON.stringify({ returns: nums, split, n, ppy, trials: nTrials });
  const commitment = crypto.createHash('sha256').update(sealed).digest('hex');

  return {
    verdict: res.verdict,
    metrics: {
      dsr: res.deflatedSharpe,
      in_sharpe: res.inSampleSharpe,
      oos_sharpe: res.outOfSampleSharpe,
      n_periods: res.nPeriods,
      n_trials: res.nTrials,
      periods_per_year: ppy,
    },
    commitment,
    sealed,
  };
}
