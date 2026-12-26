// For tests only: a stand-in for Supabase, Stripe and Resend, behind one fetch(). It understands just the calls we make.
const reply = (status, body, headers = {}) => ({ ok: status < 400, status, json: async () => body, headers: { get: (k) => headers[k.toLowerCase()] ?? null } });

export function world({ sessions = [], subscriptions = [], disputes = {}, invoices = {}, tables = {}, users = [], mail = () => 200, stripe = 200, database = 200, now = Date.now() } = {}) {
  const w = { gone: new Set(), sent: [], calls: [], users, tables: { accounts: [], firm_people: [], toolkit_grants: [], no_email: [], page_views: [], email_log: [], proof_files: [], proof_checks: [], client_errors: [], leads: [], renewal_notices: [], entitlements: [], audit_history: [], attestations: [], ...tables } };
  const KEY = { accounts: ['email'], firm_people: ['owner_email', 'person_email'], renewal_notices: ['key'], entitlements: ['email'], no_email: ['code'] };
  const test = (row, k, cond) => { const m = /^(eq|is|gte|in|like)\.(.*)$/s.exec(cond), v = row[k]; if (!m) throw new Error(`testkit: ${k}=${cond}`);
    return m[1] === 'eq' ? String(v) === m[2] : m[1] === 'is' ? String(v ?? null) === m[2] : m[1] === 'gte' ? String(v) >= m[2] : m[1] === 'like' ? new RegExp(`^${m[2].replace(/\*/g, '.*')}$`).test(v) : m[2].slice(1, -1).split(',').map((x) => x.replace(/^"|"$/g, '')).includes(String(v)); };
  const filter = (rows, q) => rows.filter((r) => [...q].every(([k, c]) => ['select', 'order', 'limit'].includes(k) ? true : k === 'or' ? (() => { const a = /email\.eq\."([^"]*)"/.exec(c), b = /purchase_id\.in\.\(([^)]*)\)/.exec(c); return r.email === (a && a[1]) || !!b && b[1].split(',').includes(r.purchase_id); })() : test(r, k, c)));
  w.fetch = async (url, init = {}) => {
    const u = new URL(url), method = init.method || 'GET', form = typeof init.body === 'string' && init.body[0] === '{' ? JSON.parse(init.body) : init.body; w.calls.push(`${method} ${u.host}${u.pathname}`);
    if (u.host === 'api.resend.com') { const s = mail(form); if (s < 400) w.sent.push({ ...form, key: init.headers['Idempotency-Key'] }); return reply(s, {}); }
    if (u.host === 'api.stripe.com') {
      if (stripe >= 400) return reply(stripe, { error: { message: 'stripe is down' } });
      if (u.pathname === '/v1/checkout/sessions') { const e = u.searchParams.get('customer_details[email]'), want = u.searchParams.get('status'); return reply(200, { data: sessions.filter((s) => (s.status || 'complete') === want && (!e || (s.customer_details?.email || s.customer_email) === e)), has_more: false }); }
      if (u.pathname === '/v1/subscriptions') return reply(200, { data: subscriptions, has_more: false });
      if (u.pathname === '/v1/customers') return reply(200, { data: [{ id: 'cus_1', email: u.searchParams.get('email'), subscriptions: { data: subscriptions } }] });
      if (u.pathname === '/v1/disputes') return reply(200, { data: disputes[u.searchParams.get('payment_intent')] || [] });
      if (u.pathname.startsWith('/v1/subscriptions/')) return reply(200, subscriptions[0]);
      if (u.pathname.startsWith('/v1/invoices/')) { const i = invoices[u.pathname.split('/').pop()]; return i ? reply(200, i) : reply(404, {}); }
      if (u.pathname.startsWith('/v1/prices/')) return reply(200, { active: true, unit_amount: 49500, currency: 'usd' });
      return reply(404, {});
    }
    if (database >= 400) return reply(database, {});
    if (u.pathname === '/auth/v1/admin/users') return reply(200, { users: w.users });
    if (u.pathname.startsWith('/auth/v1/admin/users/')) { const id = u.pathname.split('/').pop(), at = w.users.find((x) => x.id === id) || (w.gone.has(id) ? null : { id }); if (method === 'GET') return at ? reply(200, at) : reply(404, {}); w.gone.add(id); w.users = w.users.filter((x) => x.id !== id); return reply(200, {}); }
    if (u.pathname === '/rest/v1/rpc/count_view') { w.tables.page_views.push({ day: new Date(now).toISOString().slice(0, 10), page: form.p_page, source: form.p_source, views: 1, visits: form.p_first ? 1 : 0 }); return reply(204, null); }
    const t = u.pathname.split('/').pop(), rows = w.tables[t]; if (!rows) return reply(404, {});
    if (method === 'GET') { let l = filter(rows, u.searchParams); const o = u.searchParams.get('order'); if (o) { const [k, d] = o.split('.'); l = [...l].sort((a, b) => (a[k] < b[k] ? -1 : a[k] > b[k] ? 1 : 0) * (d === 'desc' ? -1 : 1)); } const n = +u.searchParams.get('limit'); return reply(200, n ? l.slice(0, n) : l); }
    if (method === 'POST') { const has = KEY[t] && rows.some((r) => KEY[t].every((k) => r[k] === form[k])); if (has) return (init.headers.Prefer || '').includes('ignore') ? reply(200, []) : reply(409, {});
      if (t === 'firm_people' && rows.filter((r) => r.owner_email === form.owner_email && !r.removed_at).length >= 4) return reply(400, { message: 'people limit reached' });      // the database's own rule
      const at = new Date(now).toISOString(), row = { ...(t === 'firm_people' ? { added_at: at } : { created_at: at }), ...(t === 'toolkit_grants' ? { id: `grant_${String(rows.length).padStart(32, '0')}` } : {}), ...form }; rows.push(row); return reply(201, [row]); }
    if (method === 'PATCH') { filter(rows, u.searchParams).forEach((r) => Object.assign(r, form)); return reply(204, null); }
    if (method === 'DELETE') { const gone = filter(rows, u.searchParams); w.tables[t] = rows.filter((r) => !gone.includes(r)); return reply(204, null); }
    return reply(405, {});
  };
  return w;
}
export const ENV = { SUPABASE_URL: 'https://db.test', SUPABASE_SERVICE_KEY: 'k', RESEND_API_KEY: 'r', STRIPE_SECRET_KEY: 's', STRIPE_WEBHOOK_SECRET: 'w', STRIPE_PRICE_SUPPORT_FILE: 'p', SUPPORT_FILE_ON_SALE: 'true', CRON_SECRET: 'c', ATTEST_SIGNING_KEY: 'a' };
export const resp = () => ({ h: {}, code: 0, setHeader(k, v) { this.h[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; }, end() { return this; } });
