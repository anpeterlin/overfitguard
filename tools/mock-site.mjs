// The whole site on this computer, for trying it in a browser: the real pages and the real server code, with stand-ins for the
// database, payments and email (api/_lib/testkit.mjs). Nothing leaves the machine. Any sign-in code works.
//   PORT=8000 node tools/mock-site.mjs            then open http://localhost:8000, and http://obeloro.localhost:8000 for Obeloro
//   (or send the header "Host: www.obeloro.com")  OBELORO_OPEN=true  as if Obeloro were open
//   PRO=1  everyone who signs in has Pro           ROOT=<folder>  serve another checkout
import http from 'node:http';
import crypto from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, normalize, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { headersFor, route } from './route.mjs';

const ROOT = resolve(process.env.ROOT || new URL('..', import.meta.url).pathname), PORT = Number(process.env.PORT || 8000), HOME = `http://localhost:${PORT}`, OB = `http://obeloro.localhost:${PORT}`;
const local = (url) => String(url).replace(/^https:\/\/www\.obeloro\.com(?=\/|$)/, OB).replace(/^https:\/\/www\.overfitguard\.com(?=\/|$)/, HOME);
const load = (f) => import(pathToFileURL(join(ROOT, f)));
const { ENV, world } = await load('api/_lib/testkit.mjs');
Object.assign(process.env, ENV, { SUPABASE_URL: HOME, PUBLIC_BASE_URL: HOME, APP_URL: `${HOME}/web/`, STRIPE_PRICE_PRO_ANNUAL: 'price_pro', STRIPE_PRICE_ID: 'price_pro', ADMIN_EMAILS: 'admin@overfitguard.com' });

// ---- the stand-ins ----
const sessions = [], w = world({ sessions }), key = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }), jwk = { ...key.publicKey.export({ format: 'jwk' }), kid: 'mock', alg: 'ES256', use: 'sig' };
w.tables.attestations ||= []; w.tables.audit_history ||= []; w.tables.leads ||= []; w.tables.client_errors ||= []; w.tables.entitlements ||= [];
const reply = (status, body) => new Response(body == null ? null : JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
globalThis.fetch = async (url, init = {}) => {
  const u = new URL(String(url)), method = init.method || 'GET';
  if (u.pathname.endsWith('/.well-known/jwks.json')) return reply(200, { keys: [jwk] });
  if (u.pathname === '/auth/v1/admin/generate_link') return reply(200, { hashed_token: 'mock-site-token-0123456789', email_otp: '12345678', verification_type: 'magiclink', properties: { hashed_token: 'mock-site-token-0123456789', email_otp: '12345678', verification_type: 'magiclink' } });
  if (u.host === 'api.stripe.com' && u.pathname === '/v1/checkout/sessions' && method === 'POST') {          // paid at once; the buyer comes straight back
    const f = new URLSearchParams(String(init.body)), id = `cs_mock_${sessions.length + 1}`, email = f.get('customer_email') || f.get('customer') || '', plan = f.get('metadata[plan]') || 'pro', kit = plan === 'support_file' || plan === 'obeloro';
    sessions.push({ id, mode: f.get('mode'), status: 'complete', payment_status: 'paid', created: Math.floor(Date.now() / 1000), amount_total: kit ? 49500 : 14900, currency: 'usd', metadata: Object.fromEntries([...f].filter(([k]) => k.startsWith('metadata[')).map(([k, v]) => [k.slice(9, -1), v])), customer_details: { email, name: 'Pat Lee', business_name: 'Lee Advisers' }, payment_intent: `pi_${id}` });
    if (!kit) grantPro(email);
    return reply(200, { id, url: local(f.get('success_url')).replace('{CHECKOUT_SESSION_ID}', id) });
  }
  if (u.origin === HOME || /^(api\.stripe\.com|api\.resend\.com)$/.test(u.host)) return w.fetch(String(url), init);
  throw new Error(`mock site: no calls to ${u.host}`);
};
function grantPro(email) { const e = String(email).toLowerCase(); if (!w.tables.entitlements.some((r) => r.email === e)) w.tables.entitlements.push({ email: e, pro: true, plan: 'pro', source: 'stripe', updated_at: new Date().toISOString() }); }

const b64 = (x) => Buffer.from(typeof x === 'string' ? x : JSON.stringify(x)).toString('base64url');
function session(email) {
  const now = Math.floor(Date.now() / 1000), id = crypto.createHash('sha256').update(email).digest('hex').replace(/^(.{8})(.{4})(.{4})(.{4})(.{12}).*/, '$1-$2-$3-$4-$5');
  const head = `${b64({ alg: 'ES256', kid: 'mock', typ: 'JWT' })}.${b64({ sub: id, email, aud: 'authenticated', role: 'authenticated', iss: `${HOME}/auth/v1`, iat: now, exp: now + 3600, email_confirmed_at: new Date().toISOString() })}`;
  if (!w.users.some((x) => x.id === id)) w.users.push({ id, email, created_at: new Date().toISOString(), email_confirmed_at: new Date().toISOString() });
  if (process.env.PRO) grantPro(email);
  return { access_token: `${head}.${crypto.sign('sha256', Buffer.from(head), { key: key.privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url')}`, refresh_token: `r:${email}`, token_type: 'bearer', expires_in: 3600, expires_at: now + 3600, user: { id, email } };
}
let lastEmail = 'pat@firm.com';
function auth(path, body, q) {
  if (body.email) lastEmail = String(body.email).trim().toLowerCase();
  if (path.endsWith('/otp') || path.endsWith('/logout')) return [200, {}];
  if (path.endsWith('/verify')) return /^\d{6,10}$/.test(body.token || '') || body.token_hash ? [200, session(lastEmail)] : [400, { error_description: 'Token has expired or is invalid' }];
  if (path.endsWith('/token')) return q.get('grant_type') === 'refresh_token' ? [200, session(String(body.refresh_token).replace(/^r:/, ''))] : [400, {}];
  if (path.endsWith('/user')) return [200, { email: lastEmail }];
  return [404, {}];
}

// ---- pages and server code ----
const V = JSON.parse(readFileSync(join(ROOT, 'vercel.json'), 'utf8')), TYPE = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.mjs': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.xml': 'application/xml', '.txt': 'text/plain', '.csv': 'text/csv', '.woff2': 'font/woff2' };
const isFile = (p) => { const f = normalize(join(ROOT, p)); return f.startsWith(ROOT) && existsSync(f) && statSync(f).isFile(); };
function send(res, status, body, type, path) {
  for (const [k, v] of Object.entries(headersFor(V, res.at, path))) if (k !== 'Strict-Transport-Security' && !(k === 'Cache-Control' && res.hasHeader(k))) res.setHeader(k, k === 'Content-Security-Policy' ? v.replace(/https:\/\/\S+supabase\.co/, '') : v);
  if (type) res.setHeader('Content-Type', type); res.statusCode = status; res.end(body);
}
const server = http.createServer(async (req, res) => {
  const u = new URL(req.url, HOME), path = decodeURIComponent(u.pathname), host = String(req.headers.host || '').toLowerCase().replace(/:\d+$/, ''), ob = host.includes('obeloro');
  res.at = host === 'obeloro.localhost' ? 'www.obeloro.com' : ob ? host : 'www.overfitguard.com';
  try {
    let raw = ''; for await (const c of req) raw += c;
    if (path.startsWith('/auth/v1/')) { const [s, b] = auth(path, raw ? JSON.parse(raw) : {}, u.searchParams); return send(res, s, JSON.stringify(b), 'application/json', path); }
    const to = route(V, res.at, path, isFile);
    if (to.redirect) { res.setHeader('Location', local(to.redirect) + u.search); return send(res, to.permanent ? 308 : 307, '', null, path); }
    if (to.api) {
      const f = `${to.api.slice(1)}.mjs`; if (!/^api\/[a-z-]+\.mjs$/.test(f) || !existsSync(join(ROOT, f))) return send(res, 404, '{}', 'application/json', path);
      const out = { setHeader: (k, v) => res.setHeader(k, v), getHeader: (k) => res.getHeader(k), status(c) { res.statusCode = c; return out; }, json(b) { send(res, res.statusCode, JSON.stringify(b), 'application/json', path); return out; }, send(b) { send(res, res.statusCode, b, null, path); return out; }, end(b) { res.end(b); return out; } };
      let body = raw; try { if (raw && /json/.test(req.headers['content-type'] || '')) body = JSON.parse(raw); } catch { /* the server code answers */ }
      return await (await load(f)).default({ method: req.method, url: req.url, headers: { ...req.headers, ...(ob ? { host: res.at, origin: req.headers.origin && `https://${res.at}` } : {}), 'x-forwarded-for': '127.0.0.1' }, query: Object.fromEntries(u.searchParams), body, socket: req.socket }, out);
    }
    if (to.missing) return send(res, 404, readFileSync(join(ROOT, '404.html')), TYPE['.html'], path);
    let body = readFileSync(join(ROOT, to.file)); if (to.file === '/web/config.js') body = String(body).replace(/SUPABASE_URL: "[^"]*"/, `SUPABASE_URL: "${ob ? OB : HOME}"`);
    send(res, 200, body, TYPE[extname(to.file)] || 'application/octet-stream', path);
  } catch (e) { console.error(path, e); if (!res.headersSent) send(res, 500, '{"error":"mock site"}', 'application/json', path); }
});
server.listen(PORT, () => console.log(`${HOME}  ${OB}  (${ROOT})`));
