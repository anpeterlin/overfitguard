// RFC 3161 trusted timestamping for Verified Reports. We timestamp the SHA-256 of the attestation's
// canonical bytes with a public Time-Stamp Authority (TSA), so a third party can confirm the report
// existed at time T — independently of OverfitGuard's own clock, and so neither we nor the issuer can
// backdate it.
//
// BEST-EFFORT by design: issuance never fails if a TSA is slow or down. The timestamp is additive — a
// report with no timestamp is still a fully valid signed attestation. We bound the total added latency
// and move on. The signed token is stored RAW (base64) and verified OFFLINE by the skeptic with stock
// openssl against a TSA root already in every trust store:
//   openssl ts -verify -digest <sha256-of-canonical> -in token.tsr -CAfile <tsa-ca.pem>
//
// No runtime dependency: the RFC 3161 TimeStampReq has a tiny, fixed shape, so we hand-build the DER. Of the
// reply we read only what we must not get wrong: was it granted, and is it about our digest? The signature in
// it is checked offline by the recipient.
import crypto from 'node:crypto';

// Trusted public TSAs, tried in order. Their roots are already in OS/Adobe trust stores (same TSAs the
// whole code-signing ecosystem uses), so a skeptic verifies with stock tools. HTTP is fine — an RFC 3161
// token is self-verifying; TLS adds nothing to the token's integrity. Overridable via ATTEST_TSAS.
export const DEFAULT_TSAS = [
  'http://timestamp.digicert.com',      // trusted root, direct
  'http://timestamp.sectigo.com',       // trusted root, direct fallback
  'https://rfc3161.ai.moda/digicert',   // HTTPS failover proxying to a trusted root (validated end-to-end)
];

const HEX64 = /^[0-9a-f]{64}$/i;
// DER AlgorithmIdentifier { OID sha256 (2.16.840.1.101.3.4.2.1), NULL }.
const SHA256_ALGID = Buffer.from('300d06096086480165030402010500', 'hex');

function der(tag, content) {
  let len;
  if (content.length < 0x80) {
    len = Buffer.from([content.length]);
  } else {
    const bytes = [];
    let n = content.length;
    while (n > 0) { bytes.unshift(n & 0xff); n >>= 8; }
    len = Buffer.from([0x80 | bytes.length, ...bytes]);
  }
  return Buffer.concat([Buffer.from([tag]), len, content]);
}

/**
 * Build a DER RFC 3161 TimeStampReq for a SHA-256 digest (hex): version 1, certReq TRUE (so the reply
 * embeds the TSA cert for offline verification), no nonce (the digest is already unique per report, and
 * omitting it keeps the request deterministic/testable). Byte-identical to
 *   openssl ts -query -digest <hex> -sha256 -cert -no_nonce
 */
export function buildTimeStampReq(sha256Hex) {
  if (!HEX64.test(sha256Hex)) throw new Error('buildTimeStampReq needs a sha256 hex digest');
  const hashedMessage = Buffer.concat([Buffer.from([0x04, 0x20]), Buffer.from(sha256Hex, 'hex')]);
  const messageImprint = der(0x30, Buffer.concat([SHA256_ALGID, hashedMessage]));
  const version = Buffer.from([0x02, 0x01, 0x01]);   // INTEGER 1
  const certReq = Buffer.from([0x01, 0x01, 0xff]);   // BOOLEAN TRUE
  return der(0x30, Buffer.concat([version, messageImprint, certReq]));
}

/** SHA-256 (hex) of a string — the digest we timestamp (over the attestation's canonical bytes). */
export function sha256Hex(data) {
  return crypto.createHash('sha256').update(typeof data === 'string' ? Buffer.from(data, 'utf8') : data).digest('hex');
}

/** One DER element at `at`: { tag, from, to }, or null when it doesn't fit in the buffer. */
function element(buf, at, end) {
  if (at + 2 > end) return null;
  let n = buf[at + 1], from = at + 2;
  if (n > 0x84 || n === 0x80) return null;
  if (n > 0x80) { const k = n & 0x7f; if (from + k > end) return null; n = buf.readUIntBE(from, k); from += k; }
  return from + n > end ? null : { tag: buf[at], from, to: from + n };
}
/** Did the service grant a timestamp for this digest? A refusal is also a well-formed reply, with a status and no token (RFC 3161, 2.4.2). */
export function granted(reply, digestHex) {
  const buf = Buffer.isBuffer(reply) ? reply : Buffer.from(String(reply || ''), 'base64'), all = element(buf, 0, buf.length);
  if (!all || all.tag !== 0x30 || !HEX64.test(String(digestHex || ''))) return false;
  const info = element(buf, all.from, all.to), status = info && info.tag === 0x30 && element(buf, info.from, info.to);
  if (!status || status.tag !== 0x02 || status.to - status.from !== 1 || buf[status.from] > 1) return false;       // 0 = granted, 1 = granted with changes
  const token = element(buf, info.to, all.to);
  return !!token && token.tag === 0x30 && buf.subarray(token.from, token.to).includes(Buffer.from(`0420${digestHex}`, 'hex'));
}

/**
 * Request an RFC 3161 timestamp token for a digest, best-effort, within a total latency budget.
 * @param {string} digestHex sha256 hex to timestamp
 * @param {{tsas?:string[], fetchImpl?:function, perTryMs?:number, budgetMs?:number}} [opts]
 * @returns {Promise<{token:string, tsa:string, digest:string}|null>} base64 token + which TSA, or null.
 */
export async function requestTimestamp(digestHex, opts = {}) {
  if (!HEX64.test(String(digestHex || ''))) return null;
  const tsas = opts.tsas || DEFAULT_TSAS;
  const fetchImpl = opts.fetchImpl || globalThis.fetch;
  const perTryMs = opts.perTryMs || 2500;
  const budgetMs = opts.budgetMs || 4000;
  const deadline = Date.now() + budgetMs;
  let body;
  try { body = buildTimeStampReq(digestHex); } catch { return null; }

  for (const tsa of tsas) {
    const remaining = deadline - Date.now();
    if (remaining <= 50) break;                         // out of budget — proceed without a timestamp
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), Math.min(perTryMs, remaining));
    try {
      const r = await fetchImpl(tsa, {
        method: 'POST',
        headers: { 'Content-Type': 'application/timestamp-query', Accept: 'application/timestamp-reply' },
        body,
        signal: ctrl.signal,
      });
      if (!r.ok) continue;
      const buf = Buffer.from(await r.arrayBuffer());
      if (granted(buf, digestHex)) {
        return { token: buf.toString('base64'), tsa, digest: digestHex };
      }
    } catch {
      /* timeout / network / abort — try the next TSA within budget */
    } finally {
      clearTimeout(timer);
    }
  }
  return null;
}
