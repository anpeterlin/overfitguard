// The paid files: one payment to OverfitGuard covers one strategy for 12 months, one to Obeloro the fee files of one firm.
//
// The customer's holdings, prices and results never reach us. The browser sends the SHA-256 of the finished file
// and a one-way key for the strategy name; we sign the fingerprint and the date. Stripe is the record of who paid,
// so there is no second list of purchases that could disagree with it. The first file saved under a purchase fixes
// which strategy that purchase covers.
import crypto from 'node:crypto';
import { isOpen } from './brand.mjs';
import { completedSessions, left, MONTHS, PLAN, rulesFor, toolkitPurchases } from './coverage.mjs';
import { dbFrom } from './db.mjs';
import { timedFetch } from './net.mjs';

export { MONTHS, PLAN };
export const PRICE_CENTS = 49500;
export const MAX_FILES = 500;          // per purchase; far above any real use
// Fee checks cover the whole firm, so any live purchase allows them and saving one never uses up the choice of strategy.
export const FIRM_KEY = crypto.createHash('sha256').update('overfitguard-firm:fee-check').digest('hex');
// ('deleted' = a file whose owner deleted their account; it no longer says which strategy it was for.)
// `files` = rows with {purchase_id, strategy_key}: the rules kept in the database (purchase_rules).
export const boundTo = (files, purchaseId) => files.filter((f) => f.purchase_id === purchaseId && f.strategy_key !== FIRM_KEY && f.strategy_key && f.strategy_key !== 'deleted');
/** The strategy key a purchase is tied to, or null. A renewal takes over the strategy of the purchase it renews. */
export function strategyOf(purchase, files) {
  for (const id of [purchase.id, ...(purchase.renews || [])]) { const f = boundTo(files, id)[0]; if (f) return f.strategy_key; }
  return null;
}
export const TOOLS = ['proof', 'track', 'sheet', 'fees', 'billing', 'year'];   // which page a file was saved from
export const FEE_TOOLS = ['fees', 'billing', 'year'];
/** What a file needs: 'fees' for the whole firm, 'strategy' for one strategy. */
export const areaOf = (strategyKey) => (strategyKey === FIRM_KEY ? 'fees' : 'strategy');
const lower = (e) => String(e || '').trim().toLowerCase();

// Signed into every seal. APPEND-ONLY, like SCOPE_BY_VERSION: a published version's text never changes.
export const SEAL_VERSION = 1;
export const SEAL_SCOPE = {
  1: 'OverfitGuard received this fingerprint on the stated date. A file that matches it existed then and has not '
    + 'changed since. OverfitGuard did not receive the file and has not checked the data, the '
    + 'results or the disclosures in it. It is not an audit, an attestation by an accountant, a performance verification or '
    + 'an endorsement, and it must not be advertised as one. It is not a substitute for the advice of an attorney.',
  // saved on Obeloro
  2: 'Overfitguard, LLC, which runs Obeloro, received this fingerprint on the stated date. A file that matches it existed then and has '
    + 'not changed since. We did not receive the file and have not checked the data or the results in it. It is not an audit, an '
    + 'attestation by an accountant or an endorsement, and it must not be advertised as one. It is not a substitute for the advice of an attorney.',
};
export const OBELORO_SEAL = 2;

/** On sale only when both the switch and the price are set, so half a configuration sells nothing. */
export const onSale = (env) => env.SUPPORT_FILE_ON_SALE === 'true' && !!env.STRIPE_PRICE_SUPPORT_FILE && !!env.STRIPE_SECRET_KEY;
/** Obeloro's price is in the code, so the switch is all it needs. */
export const obeloroOnSale = (env) => isOpen(env) && !!env.STRIPE_SECRET_KEY;

/** Pure: paid Stripe sessions in, purchases that still allow new files out, the one that ends first first. */
export const livePurchases = (sessions, nowSec) => toolkitPurchases(sessions, nowSec).filter((p) => p.state === 'active').map((p) => ({ id: p.id, until: p.until, renewed: p.renewed, renews: p.renews, covers: p.covers, carried: p.carried })).sort((a, b) => a.until - b.until);

export async function purchasesFor({ secretKey, email, nowSec = Math.floor(Date.now() / 1000), fetchImpl = timedFetch }) {
  return livePurchases(await completedSessions({ secretKey, email, fetchImpl }), nowSec);
}

/** Which purchase covers this file? One sold for fee files never covers a strategy file, nor the reverse. For a strategy: one already tied to it, else one not tied yet (my own before a colleague's), else null. */
export function choosePurchase(all, files, strategyKey) {
  const area = areaOf(strategyKey), purchases = all.filter((p) => !p.covers || p.covers.includes(area));
  if (strategyKey === FIRM_KEY) return purchases[purchases.length - 1] || null;
  const tied = purchases.map((p) => [p, strategyOf(p, files)]), mine = tied.filter(([, k]) => k === strategyKey).map(([p]) => p);
  if (mine.length) return mine[mine.length - 1];                                              // the one that lasts longest
  const free = tied.filter(([p, k]) => k === null && left(p, area)).map(([p]) => p); return free.find((p) => p.mine !== false) || free[0] || null;
}

export function sealRecord({ id, sha256, issued_at, key_id, v = SEAL_VERSION }) {
  return { v, kind: 'support_file', id, sha256, issued_at, key_id, scope: SEAL_SCOPE[v] };
}
export const makeSealId = () => 'sf_' + crypto.randomBytes(16).toString('hex');

export class MemorySealStore {
  constructor() { this.rows = []; this.rules = []; }
  async rulesFor(ids) { return this.rules.filter((r) => ids.includes(r.purchase_id)); }
  async bind(purchase_id, strategy_key) { if (this.rules.some((r) => r.purchase_id === purchase_id)) return false; this.rules.push({ purchase_id, strategy_key }); return true; }
  async create(row) { this.rows.unshift(row); }
  async getById(id) { return this.rows.find((r) => r.id === id) || null; }
  async countFor(purchase_id) { return this.rows.filter((r) => r.purchase_id === purchase_id).length; }
  async listByEmail(email) { return this.rows.filter((r) => r.email === lower(email)); }
  async listFor(email, ids) { return this.rows.filter((r) => r.email === lower(email) || ids.includes(r.purchase_id)); }
}
/** Table proof_files: RLS on, no policies, service_role only. */
export class SupabaseSealStore {
  constructor({ url, serviceKey, fetchImpl }) { this.db = dbFrom({ SUPABASE_URL: url, SUPABASE_SERVICE_KEY: serviceKey }, fetchImpl); this.base = `${url.replace(/\/+$/, '')}/rest/v1/proof_files`; this.key = serviceKey; this.fetch = fetchImpl || timedFetch; }
  async _call(qs, init = {}) {
    const r = await this.fetch(this.base + qs, { ...init, headers: { apikey: this.key, Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json', Prefer: 'return=minimal' } });
    if (!r.ok) throw new Error(`supabase proof_files failed: ${r.status}`);
    return r;
  }
  rulesFor(ids) { return rulesFor(this.db, ids); }
  /** -> true when this purchase is now tied to this strategy, false when it was already tied to one. One row per purchase, so two saves at once can't both win. */
  bind(purchase_id, strategy_key) { return this.db.insertNew('purchase_rules', { purchase_id, strategy_key }); }
  async create(row) { await this._call('', { method: 'POST', body: JSON.stringify(row) }); }
  async getById(id) { return (await (await this._call(`?id=eq.${encodeURIComponent(id)}&select=id,sha256,issued_at,key_id,canonical,signature,timestamp,timestamp_tsa&limit=1`)).json())[0] || null; }
  /** How many files this purchase has, up to the limit. Counted by itself: a list of several purchases' files can be cut short. */
  async countFor(purchase_id) { return (await this.db.select('proof_files', { purchase_id: `eq.${purchase_id}`, select: 'id', limit: String(MAX_FILES) })).length; }
  /** This person's files, and every file saved under these purchases by anyone at the firm. */
  async listFor(email, ids) {
    const safe = ids.filter((i) => /^[A-Za-z0-9_]+$/.test(i)), who = lower(email).replace(/["\\]/g, '');
    const or = `(email.eq."${who}"${safe.length ? `,purchase_id.in.(${safe.join(',')})` : ''})`;
    return this.db.select('proof_files', { or, select: 'id,email,purchase_id,strategy_key,sha256,issued_at,tool', order: 'issued_at.desc', limit: '2000' });
  }
  async listByEmail(email) { return (await this._call(`?email=eq.${encodeURIComponent(lower(email))}&select=id,purchase_id,strategy_key,sha256,issued_at&order=issued_at.desc&limit=1000`)).json(); }
}
export const sealStoreConfigured = (env) => !!(env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY);
export const sealStoreFromEnv = (env) => new SupabaseSealStore({ url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_KEY });
