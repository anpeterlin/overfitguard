// The few database calls the account, admin and email code needs (Supabase REST, service key). Throws on failure.
import { timedFetch } from './net.mjs';
const PAGE = 1000;                      // the database never returns more than this at once, whatever we ask for
const KEY = { accounts: 'email', firm_people: 'owner_email,person_email', toolkit_grants: 'id', page_views: 'day,page,source', proof_files: 'id', proof_checks: 'id', email_log: 'id', client_errors: 'id', leads: 'id', renewal_notices: 'key', buyers: 'email,spelling,customer_id', purchase_rules: 'purchase_id', bank_payments: 'purchase_id', attestations: 'id', entitlements: 'email', audit_history: 'id' };
export function dbFrom(env, fetchImpl = timedFetch) {
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_KEY) return null;
  const root = env.SUPABASE_URL.replace(/\/+$/, ''), key = env.SUPABASE_SERVICE_KEY;
  const auth = { apikey: key, Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' };
  async function call(path, init = {}, prefer = 'return=minimal') {
    const r = await fetchImpl(`${root}${path}`, { ...init, headers: { ...auth, Prefer: prefer } });
    if (!r.ok) throw new Error(`database ${init.method || 'GET'} ${path.split('?')[0].split('/').pop()} failed: ${r.status}`);
    return r;
  }
  const q = (o) => new URLSearchParams(o).toString();
  return {
    /** Every matching row, or the first `limit`. Lists longer than a page are read in pages, in a fixed order. */
    async select(table, params = {}) {
      const want = params.limit ? Number(params.limit) : Infinity, all = [];
      if (want <= PAGE) return (await call(`/rest/v1/${table}?${q(params)}`)).json();
      const order = [params.order, KEY[table]].filter(Boolean).join(',');
      while (all.length < want) {
        const n = Math.min(PAGE, want - all.length), l = await (await call(`/rest/v1/${table}?${q({ ...params, ...(order ? { order } : {}), limit: String(n), offset: String(all.length) })}`)).json();
        all.push(...l); if (l.length < n) break;
      }
      return all;
    },
    /** Adds a row and gives it back, with the id the database chose. */
    async add(table, row) { return (await (await call(`/rest/v1/${table}`, { method: 'POST', body: JSON.stringify(row) }, 'return=representation')).json())[0]; },
    /** -> true when the row is new, false when it was already there. */
    async insertNew(table, row) { const rows = await (await call(`/rest/v1/${table}`, { method: 'POST', body: JSON.stringify(row) }, 'return=representation,resolution=ignore-duplicates')).json(); return rows.length > 0; },
    async insert(table, row) { await call(`/rest/v1/${table}`, { method: 'POST', body: JSON.stringify(row) }); },
    async rpc(name, args) { await call(`/rest/v1/rpc/${name}`, { method: 'POST', body: JSON.stringify(args) }); },
    async update(table, params, patch) { await call(`/rest/v1/${table}?${q(params)}`, { method: 'PATCH', body: JSON.stringify(patch) }); },
    async remove(table, params) { if (!Object.keys(params).length) throw new Error('refusing to empty a table'); await call(`/rest/v1/${table}?${q(params)}`, { method: 'DELETE' }); },
    async users() { const all = []; for (let page = 1; page <= 200; page++) { const b = await (await call(`/auth/v1/admin/users?page=${page}&per_page=200`)).json(), l = b.users || []; all.push(...l); if (l.length < 200) break; } return all; },
    async user(id) { const r = await fetchImpl(`${root}/auth/v1/admin/users/${encodeURIComponent(id)}`, { headers: auth }); if (r.status === 404) return null; if (!r.ok) throw new Error(`database user failed: ${r.status}`); return r.json(); },
    async removeUser(id) { const r = await fetchImpl(`${root}/auth/v1/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE', headers: auth }); if (!r.ok && r.status !== 404) throw new Error(`database removeUser failed: ${r.status}`); },     // 404: already gone
  };
}
