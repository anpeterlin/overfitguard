// The paid backtest support file: one payment covers one strategy for 12 months.
//
// The customer's holdings, prices and results never reach us. The browser sends the SHA-256 of the finished file
// and a one-way key for the strategy name; we sign the fingerprint and the date. Stripe is the record of who paid,
// so there is no second list of purchases that could disagree with it. The first file saved under a purchase fixes
// which strategy that purchase covers.
import crypto from 'node:crypto';
import { addMonths } from './entitlements.mjs';

export const PLAN = 'support_file';
export const PRICE_CENTS = 49500;
export const MONTHS = 12;
export const MAX_FILES = 500;          // per purchase; far above any real use
// Fee checks cover the whole firm, so any live purchase allows them and saving one never uses up the choice of strategy.
export const FIRM_KEY = crypto.createHash('sha256').update('overfitguard-firm:fee-check').digest('hex');
export const boundTo = (files, purchaseId) => files.filter((f) => f.purchase_id === purchaseId && f.strategy_key !== FIRM_KEY);
const API = 'https://api.stripe.com/v1';
const lower = (e) => String(e || '').trim().toLowerCase();

// Signed into every seal. APPEND-ONLY, like SCOPE_BY_VERSION: a published version's text never changes.
export const SEAL_VERSION = 1;
export const SEAL_SCOPE = {
  1: 'OverfitGuard received this fingerprint on the stated date. A file that matches it existed then and has not '
    + 'changed since. OverfitGuard did not receive the file and has not checked the data, the '
    + 'results or the disclosures in it. It is not an audit, an attestation by an accountant, a performance verification or '
    + 'an endorsement, and it must not be advertised as one. It is not a substitute for the advice of an attorney.',
};

/** On sale only when both the switch and the price are set, so half a configuration sells nothing. */
export const onSale = (env) => env.SUPPORT_FILE_ON_SALE === 'true' && !!env.STRIPE_PRICE_SUPPORT_FILE && !!env.STRIPE_SECRET_KEY;

/** Pure: paid Stripe sessions in, purchases that still allow new files out, oldest first. */
export function livePurchases(sessions, nowSec) {
  const seen = new Set();
  return (sessions || []).filter((s) => {
    if (seen.has(s.id) || s.mode !== 'payment' || s.payment_status !== 'paid' || s.metadata?.plan !== PLAN) return false;
    seen.add(s.id);
    const charge = s.payment_intent?.latest_charge;
    return !charge?.refunded && !charge?.disputed && addMonths(s.created, MONTHS) > nowSec;
  }).map((s) => ({ id: s.id, until: addMonths(s.created, MONTHS) })).sort((a, b) => a.until - b.until);
}

export async function purchasesFor({ secretKey, email, nowSec = Math.floor(Date.now() / 1000), fetchImpl = globalThis.fetch }) {
  if (!secretKey) throw new Error('purchasesFor requires secretKey');
  const all = [];
  for (const e of new Set([lower(email), String(email).trim()])) {
    let after = null;
    do {
      const q = new URLSearchParams({ 'customer_details[email]': e, status: 'complete', limit: '100', 'expand[]': 'data.payment_intent.latest_charge' });
      if (after) q.set('starting_after', after);
      const r = await fetchImpl(`${API}/checkout/sessions?${q}`, { headers: { Authorization: `Bearer ${secretKey}` } });
      const body = await r.json().catch(() => ({}));
      if (!r.ok) throw new Error(body?.error?.message || `stripe sessions failed (${r.status})`);
      all.push(...(body.data || []));
      after = body.has_more && body.data.length ? body.data[body.data.length - 1].id : null;
    } while (after);
  }
  return livePurchases(all, nowSec);
}

/** Which purchase covers this strategy? One already used for it, else one not used yet, else null. */
export function choosePurchase(purchases, files, strategyKey) {
  if (strategyKey === FIRM_KEY) return purchases[purchases.length - 1] || null;
  const bound = (p) => boundTo(files, p.id);
  const mine = purchases.filter((p) => bound(p).some((f) => f.strategy_key === strategyKey));
  return mine[mine.length - 1] || purchases.find((p) => bound(p).length === 0) || null;     // the one that lasts longest
}

export function sealRecord({ id, sha256, issued_at, key_id, v = SEAL_VERSION }) {
  return { v, kind: 'support_file', id, sha256, issued_at, key_id, scope: SEAL_SCOPE[v] };
}
export const makeSealId = () => 'sf_' + crypto.randomBytes(16).toString('hex');

export class MemorySealStore {
  constructor() { this.rows = []; }
  async create(row) { this.rows.unshift(row); }
  async getById(id) { return this.rows.find((r) => r.id === id) || null; }
  async listByEmail(email) { return this.rows.filter((r) => r.email === lower(email)); }
}
/** Table proof_files: RLS on, no policies, service_role only. */
export class SupabaseSealStore {
  constructor({ url, serviceKey, fetchImpl }) { this.base = `${url.replace(/\/+$/, '')}/rest/v1/proof_files`; this.key = serviceKey; this.fetch = fetchImpl || globalThis.fetch; }
  async _call(qs, init = {}) {
    const r = await this.fetch(this.base + qs, { ...init, headers: { apikey: this.key, Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' } });
    if (!r.ok) throw new Error(`supabase proof_files failed: ${r.status}`);
    return r;
  }
  async create(row) { await this._call('', { method: 'POST', body: JSON.stringify(row) }); }
  async getById(id) { return (await (await this._call(`?id=eq.${encodeURIComponent(id)}&select=id,sha256,issued_at,key_id,canonical,signature,timestamp,timestamp_tsa&limit=1`)).json())[0] || null; }
  async listByEmail(email) { return (await this._call(`?email=eq.${encodeURIComponent(lower(email))}&select=id,purchase_id,strategy_key,sha256,issued_at&order=issued_at.desc&limit=1000`)).json(); }
}
export const sealStoreConfigured = (env) => !!(env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY);
export const sealStoreFromEnv = (env) => new SupabaseSealStore({ url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_KEY });
