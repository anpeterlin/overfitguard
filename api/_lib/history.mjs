// Saved-audit history store: a per-email list of audit SUMMARIES (verdict + a few metrics) — never
// the raw returns, which stay in the browser. MemoryHistoryStore for local dev / tests;
// SupabaseHistoryStore (service-role key, bypasses RLS) for production. No runtime dependencies.
import { timedFetch } from './net.mjs';

const low = (e) => String(e).toLowerCase();

/** Every verdict the audit can give (web/overfitguard.js). Anything else is not one of ours. */
export const VERDICTS = new Set(['LIKELY_REAL', 'SURVIVES_DEFLATION_BUT_DECAYS_OOS', 'INCONCLUSIVE', 'FAILS_OUT_OF_SAMPLE', 'LIKELY_OVERFIT', 'INSUFFICIENT_DATA']);
/** Keep only the allow-listed summary fields, coerced to safe types. Returns null if unusable. */
export function sanitizeHistoryRow(raw = {}) {
  const num = (x) => (x == null || !isFinite(Number(x)) ? null : Number(x));
  const int = (x) => (x == null || !isFinite(Number(x)) ? null : Math.trunc(Number(x)));
  const verdict = VERDICTS.has(raw.verdict) ? raw.verdict : null;
  if (!verdict) return null;
  return {
    verdict,
    dsr: num(raw.dsr),
    in_sharpe: num(raw.in_sharpe),
    oos_sharpe: num(raw.oos_sharpe),
    n_periods: int(raw.n_periods),
    n_trials: int(raw.n_trials),
  };
}

const SELECT_COLS = 'verdict,dsr,in_sharpe,oos_sharpe,n_periods,n_trials,created_at';

export class MemoryHistoryStore {
  constructor() { this.m = new Map(); }
  async list(email, limit = 25) { return (this.m.get(low(email)) || []).slice(0, limit); }
  async add(email, row) {
    const k = low(email);
    const arr = this.m.get(k) || [];
    arr.unshift({ ...row, created_at: new Date().toISOString() });
    this.m.set(k, arr.slice(0, 100));
    return row;
  }
  async clear(email) { this.m.delete(low(email)); }
}

/**
 * Production store backed by Supabase (PostgREST) using the service-role key.
 * Table (RLS on, no policies — only the service role reaches it):
 *   create table audit_history (id bigint identity primary key, email text not null,
 *     created_at timestamptz default now(), verdict text not null,
 *     dsr double precision, in_sharpe double precision, oos_sharpe double precision,
 *     n_periods integer, n_trials integer);
 */
export class SupabaseHistoryStore {
  constructor({ url, serviceKey, table = 'audit_history', fetchImpl } = {}) {
    if (!url || !serviceKey) throw new Error('SupabaseHistoryStore requires url and serviceKey');
    this.url = url.replace(/\/+$/, '');
    this.key = serviceKey;
    this.table = table;
    this.fetch = fetchImpl || timedFetch;
  }
  _headers(extra = {}) {
    return { apikey: this.key, Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json', ...extra };
  }
  async list(email, limit = 25) {
    const u = `${this.url}/rest/v1/${this.table}?email=eq.${encodeURIComponent(low(email))}`
      + `&select=${SELECT_COLS}&order=created_at.desc&limit=${limit}`;
    const r = await this.fetch(u, { headers: this._headers() });
    if (!r.ok) throw new Error(`supabase history list failed: ${r.status}`);
    return await r.json();
  }
  async add(email, row) {
    const r = await this.fetch(`${this.url}/rest/v1/${this.table}`, {
      method: 'POST',
      headers: this._headers({ Prefer: 'return=minimal' }),
      body: JSON.stringify({ email: low(email), ...row }),
    });
    if (!r.ok) throw new Error(`supabase history add failed: ${r.status}`);
    return row;
  }
  async clear(email) {
    const r = await this.fetch(`${this.url}/rest/v1/${this.table}?email=eq.${encodeURIComponent(low(email))}`, {
      method: 'DELETE',
      headers: this._headers({ Prefer: 'return=minimal' }),
    });
    if (!r.ok) throw new Error(`supabase history clear failed: ${r.status}`);
  }
}

export function historyStoreFromEnv(env = process.env) {
  if (env.SUPABASE_URL && env.SUPABASE_SERVICE_KEY) {
    return new SupabaseHistoryStore({ url: env.SUPABASE_URL, serviceKey: env.SUPABASE_SERVICE_KEY });
  }
  return new MemoryHistoryStore();
}
