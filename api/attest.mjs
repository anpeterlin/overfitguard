// /api/attest — issue and list Verified Report attestations (paid feature).
//   POST → issue a signed attestation for a PASSED audit (verdict LIKELY_REAL)
//   GET  → list the signed-in caller's own attestations
// Auth: the browser sends its Supabase access token as `Authorization: Bearer <jwt>`; we verify it
// and key attestations on the authenticated email. Issuance is gated to a PAID entitlement. We store
// SUMMARIES ONLY (verdict + a few metrics + an opaque commitment hash) — never raw returns, and the
// owner's email never appears on the public record returned for verification.
import { AWAY, callerOf } from './_lib/auth.mjs';
import { storeFromEnv } from './_lib/store.mjs';
import {
  ATTESTATION_VERSION, attestationRecord, attestationStoreFromEnv, canonicalJson, isAttestableVerdict,
  makeAttestationId, publicKeysFromEnv, recordFromRow, sanitizeAsserted, signRecord, signingKeyFromEnv, tokenTime,
} from './_lib/attest.mjs';
import { checkPeriod, IssueError, recomputeForAttestation } from './_lib/recompute.mjs';
import { cleanText } from './_lib/text.mjs';
import { requestTimestamp, sha256Hex } from './_lib/timestamp.mjs';

function baseUrl(env) {
  return (env.PUBLIC_BASE_URL || 'https://overfitguard.com').replace(/\/+$/, '');
}

/**
 * @param deps - test injection: { env, store, entitlements, verify, now } (all optional).
 */
export default async function handler(req, res, deps = {}) {
  const env = deps.env || process.env;
  if (res.setHeader) res.setHeader('Cache-Control', 'no-store');
  let payload; try { payload = await callerOf(req, env, deps.verify); } catch { return res.status(503).json({ error: AWAY }); }
  if (!payload) return res.status(401).json({ error: 'unauthenticated' });

  const email = payload.email;
  const store = deps.store || attestationStoreFromEnv(env);
  const method = (req.method || 'GET').toUpperCase();

  if (method === 'GET') {
    try {
      const rows = await store.listByEmail(email, 50);
      // Public shape only — never leak the stored email.
      const attestations = rows.map((row) => ({
        ...recordFromRow(row),
        created_at: row.created_at,
        signature: row.signature,
        verify_url: `${baseUrl(env)}/verify/${row.id}`,
      }));
      return res.status(200).json({ attestations });
    } catch {
      return res.status(503).json({ error: 'temporarily unavailable' }); // not an empty list: the reports still exist
    }
  }

  if (method === 'POST') {
    // Gate: issuance requires a paid entitlement.
    const entitlements = deps.entitlements || storeFromEnv(env);
    let ent;
    try { ent = await entitlements.get(email); } catch { return res.status(503).json({ error: 'We couldn’t check your plan just now. Please try again in a minute.' }); }
    if (!ent || !ent.pro) return res.status(403).json({ error: 'a paid plan is required to issue a Verified Report' });

    let body = {};
    try { body = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {}); } catch { /* ignore */ }

    // Server-side recompute: we re-run the audit from the submitted returns and derive the verdict,
    // metrics, and commitment OURSELVES — any client-claimed verdict is ignored. The returns are used
    // only here and never persisted (we store the summary + commitment only). This is what makes the
    // attestation trustworthy: the client cannot forge a passing verdict.
    const recompute = deps.recompute || recomputeForAttestation;
    let facts;
    try {
      facts = recompute(body.returns, { nTrials: body.n_trials, ppy: body.ppy });
    } catch (e) {
      if (e instanceof IssueError) return res.status(400).json({ error: e.message });
      return res.status(400).json({ error: 'a valid return series is required to issue a Verified Report' });
    }
    if (!isAttestableVerdict(facts.verdict)) {
      return res.status(422).json({ error: 'only a passing out-of-sample audit (LIKELY_REAL) can be attested', verdict: facts.verdict });
    }

    const signer = deps.signer || signingKeyFromEnv(env);
    if (!signer) return res.status(503).json({ error: 'attestation signing is not configured' });

    // Issuer-asserted identity/dates: bound into the signature (so they can't be altered after the
    // fact) but NOT verified by us — the record's `asserted` block + `scope` statement say exactly that.
    // Hidden characters come out here, not in sanitizeAsserted: that one also rebuilds old records, whose signatures must still match.
    const asserted = sanitizeAsserted(body.subject == null ? body : { ...body, subject: cleanText(body.subject) });

    try {
      const stated = checkPeriod({ start: asserted?.period_start, end: asserted?.period_end, n: facts.metrics.n_periods, ppy: facts.metrics.periods_per_year, dates: body.dates, returns: body.returns, said: body.said });
      if (stated.length) asserted.days = stated;      // the issuer's own statement, signed with the rest
    } catch (e) {
      return res.status(400).json({ error: e.message });
    }

    const id = makeAttestationId();
    const issued_at = (deps.now ? new Date(deps.now) : new Date()).toISOString();
    const record = attestationRecord({
      v: ATTESTATION_VERSION,
      id, verdict: facts.verdict, metrics: facts.metrics,
      commitment: facts.commitment, asserted, issued_at, key_id: signer.keyId,
    });
    const canonical = canonicalJson(record);
    let signature;
    try {
      signature = signRecord(record, signer.privateKey);
    } catch {
      return res.status(500).json({ error: 'attestation signing failed' });
    }

    // Best-effort RFC 3161 timestamp over the signed bytes: an independent third party (a public TSA)
    // attests the report existed at time T, so no one can backdate it. Never blocks issuance: a report without
    // one says so, everywhere it is shown.
    const requestTs = deps.requestTimestamp || requestTimestamp;
    const tsas = env.ATTEST_TSAS ? env.ATTEST_TSAS.split(',').map((s) => s.trim()).filter(Boolean) : undefined;
    let ts = null;
    try { ts = await requestTs(sha256Hex(canonical), tsas ? { tsas } : {}); } catch { ts = null; }

    try {
      await store.create({
        id, email, verdict: record.verdict,
        dsr: record.metrics.dsr, in_sharpe: record.metrics.in_sharpe, oos_sharpe: record.metrics.oos_sharpe,
        n_periods: record.metrics.n_periods, n_trials: record.metrics.n_trials,
        periods_per_year: record.metrics.periods_per_year,
        commitment: record.commitment, signature, key_id: record.key_id, issued_at, canonical,
        v: record.v,
        subject: asserted ? asserted.subject : null,
        period_start: asserted ? asserted.period_start : null,
        period_end: asserted ? asserted.period_end : null,
        timestamp: ts ? ts.token : null,
        timestamp_tsa: ts ? ts.tsa : null,
      });
    } catch {
      return res.status(502).json({ error: 'attestation save failed' });
    }

    return res.status(200).json({
      id, attestation: record, signature, verify_url: `${baseUrl(env)}/verify/${id}`,
      timestamp: ts ? ts.token : null, timestamp_tsa: ts ? ts.tsa : null, timestamp_time: ts ? tokenTime(ts.token) : null, timestamp_digest: ts ? sha256Hex(canonical) : null,
      canonical, public_key: publicKeysFromEnv(env)[record.key_id] || null,
      sealed_data: facts.sealed ?? null,   // the issuer's only copy; we don't keep one
    });
  }

  return res.status(405).json({ error: 'method not allowed' });
}
