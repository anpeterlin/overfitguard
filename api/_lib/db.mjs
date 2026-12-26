// The few database calls the account, admin and email code needs (Supabase REST, service key). Throws on failure.
export function dbFrom(env, fetchImpl = globalThis.fetch) {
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
    async select(table, params = {}) { return (await call(`/rest/v1/${table}?${q(params)}`)).json(); },
    /** -> true when the row is new, false when it was already there. */
    async insertNew(table, row) { const rows = await (await call(`/rest/v1/${table}`, { method: 'POST', body: JSON.stringify(row) }, 'return=representation,resolution=ignore-duplicates')).json(); return rows.length > 0; },
    async insert(table, row) { await call(`/rest/v1/${table}`, { method: 'POST', body: JSON.stringify(row) }); },
    async rpc(name, args) { await call(`/rest/v1/rpc/${name}`, { method: 'POST', body: JSON.stringify(args) }); },
    async update(table, params, patch) { await call(`/rest/v1/${table}?${q(params)}`, { method: 'PATCH', body: JSON.stringify(patch) }); },
    async remove(table, params) { if (!Object.keys(params).length) throw new Error('refusing to empty a table'); await call(`/rest/v1/${table}?${q(params)}`, { method: 'DELETE' }); },
    async users() { const all = []; for (let page = 1; page <= 20; page++) { const b = await (await call(`/auth/v1/admin/users?page=${page}&per_page=200`)).json(), l = b.users || []; all.push(...l); if (l.length < 200) break; } return all; },
    async user(id) { const r = await fetchImpl(`${root}/auth/v1/admin/users/${encodeURIComponent(id)}`, { headers: auth }); if (r.status === 404) return null; if (!r.ok) throw new Error(`database user failed: ${r.status}`); return r.json(); },
    async removeUser(id) { await call(`/auth/v1/admin/users/${encodeURIComponent(id)}`, { method: 'DELETE' }); },
  };
}
