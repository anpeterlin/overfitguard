// /api/account: a customer's own page. Signed-in only, and only ever about the caller's own email.
//   GET                                     everything the account page shows
//   POST {action:'hello'}                   first sign-in: create the account and send the welcome email
//   POST {action:'save', firm, remind}      firm name, quarterly reminder
//   POST {action:'add'|'remove', person}    people at the firm who may use my purchases
//   POST {action:'delete', confirm:<email>} delete the account
import { jwksUrlFor, verifySupabaseJwt } from './_lib/auth.mjs';
import { chargeOf, completedSessions, coverageFor, PEOPLE_MAX, toolkitPurchases } from './_lib/coverage.mjs';
import { dbFrom } from './_lib/db.mjs';
import { deliver } from './_lib/email.mjs';
import { accountCreated, accountDeleted, money, personAdded } from './_lib/letters.mjs';
import { orderOf } from './_lib/sale.mjs';
import { cleanEmail } from './_lib/signin.mjs';
import { asOfNow } from './_lib/store.mjs';
import { boundTo, PRICE_CENTS } from './_lib/supportfile.mjs';
import { isAdmin } from './admin.mjs';

const iso = (sec) => new Date(sec * 1000).toISOString().slice(0, 10);
const oneLine = (v, n) => String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f<>]+/g, ' ').trim().slice(0, n);

/** Every payment by this email, newest first. */
async function purchasesOf({ env, email, nowSec, fetchImpl }) {
  const get = (expand) => completedSessions({ secretKey: env.STRIPE_SECRET_KEY, email, expand, fetchImpl });
  const all = await get(['data.payment_intent.latest_charge', 'data.invoice']).catch(() => get(['data.payment_intent.latest_charge']));
  const kit = Object.fromEntries(toolkitPurchases(all, nowSec).map((p) => [p.id, p])), seen = new Set();
  return all.filter((s) => !seen.has(s.id) && seen.add(s.id)).sort((a, b) => b.created - a.created).map((s) => {
    const o = orderOf(s), k = kit[s.id], c = chargeOf(s), inv = s.invoice && typeof s.invoice === 'object' ? s.invoice : null;
    return { id: s.id, what: o.support ? 'Adviser toolkit, 12 months' : o.what, date: iso(s.created), amount: o.amount, refunded: c?.amount_refunded ? money(c.amount_refunded, s.currency) : null,
      state: k ? k.state : s.mode === 'subscription' ? 'subscription' : c?.refunded ? 'refunded' : s.payment_status === 'unpaid' ? 'processing' : 'paid', until: k && (k.state === 'active' || k.state === 'ended') ? iso(k.until) : null,
      receipt: inv?.hosted_invoice_url || c?.receipt_url || null, pdf: inv?.invoice_pdf || null };
  });
}

/** @param deps - test injection: { env, verify, fetchImpl, db, now } */
export default async function handler(req, res, deps = {}) {
  const env = deps.env || process.env, fetchImpl = deps.fetchImpl, method = (req.method || 'GET').toUpperCase(), now = deps.now || Date.now(), nowSec = Math.floor(now / 1000);
  if (res.setHeader) res.setHeader('Cache-Control', 'no-store');
  if (method !== 'GET' && method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
  const h = req.headers.authorization || req.headers.Authorization || '';
  const who = await (deps.verify || ((t) => verifySupabaseJwt(t, { jwksUrl: jwksUrlFor(env.SUPABASE_URL) })))(h.startsWith('Bearer ') ? h.slice(7) : null).catch(() => null);
  if (!who || !who.email) return res.status(401).json({ error: 'unauthenticated' });
  const email = String(who.email).trim().toLowerCase(), db = deps.db || dbFrom(env, fetchImpl), mail = (m) => deliver(env, { fetchImpl, ...m }).catch((e) => console.error('[account]', m.kind, e && e.message));
  const down = (e) => { console.error('account:', e && e.message); return res.status(503).json({ error: 'We couldn\u2019t reach our records just now. Please try again in a minute.' }); };
  if (!db) return down(new Error('not configured'));
  const hello = async () => { if (await db.insertNew('accounts', { email })) await mail({ kind: 'account created', to: email, idempotencyKey: `hello-${who.sub || email}`, ...accountCreated() }); };
  const mine = `eq.${email}`;

  try {
    if (method === 'GET') {
      await hello();
      const [[acct], people, payments, covers, files, [ent]] = await Promise.all([db.select('accounts', { email: mine, select: '*' }), db.select('firm_people', { owner_email: mine, select: 'person_email,added_at', order: 'added_at' }),
        purchasesOf({ env, email, nowSec, fetchImpl }), coverageFor({ env, db, email, nowSec, fetchImpl }), db.select('proof_files', { email: mine, select: 'id,issued_at,tool,purchase_id,strategy_key', order: 'issued_at.desc', limit: '500' }),
        db.select('entitlements', { email: mine, select: '*' })]);
      const pro = asOfNow(ent, now);
      const used = covers.length ? await db.select('proof_files', { purchase_id: `in.(${covers.map((p) => p.id).filter((i) => /^[A-Za-z0-9_]+$/.test(i)).join(',')})`, select: 'purchase_id,strategy_key', limit: '2000' }) : [];
      return res.status(200).json({ email, firm: acct?.firm || '', since: (acct?.created_at || '').slice(0, 10), remind: !!acct?.remind_quarterly, admin: isAdmin(env, who), price_cents: PRICE_CENTS,
        toolkit: covers.filter((p) => !p.renewed).map((p) => ({ until: iso(p.until), days: Math.ceil((p.until - nowSec) / 86400), strategy_set: covers.some((q) => (q === p || q.renewed && q.owner === p.owner) && boundTo(used, q.id).length > 0), from: p.mine ? null : p.owner, free: !!p.free })),
        payments, files: files.map((f) => ({ id: f.id, date: f.issued_at.slice(0, 10), tool: f.tool || null })),
        people: people.map((p) => ({ email: p.person_email, since: p.added_at.slice(0, 10) })), people_max: PEOPLE_MAX, can_add: covers.some((p) => p.mine),
        pro: pro && pro.pro ? { plan: pro.plan, status: pro.status, until: pro.pro_until ? pro.pro_until.slice(0, 10) : null } : null, billing: payments.some((p) => p.state === 'subscription') });
    }

    let b = {}; try { b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {}; } catch { /* refused below */ }
    if (b.action === 'hello') { await hello(); return res.status(200).json({ ok: true }); }
    if (b.action === 'save') {
      await hello(); const patch = {}; if (typeof b.firm === 'string') patch.firm = oneLine(b.firm, 120) || null; if (typeof b.remind === 'boolean') patch.remind_quarterly = b.remind;
      if (Object.keys(patch).length) await db.update('accounts', { email: mine }, patch); return res.status(200).json({ ok: true });
    }
    if (b.action === 'add' || b.action === 'remove') {
      const person = cleanEmail(b.person); if (!person) return res.status(400).json({ error: 'Enter a valid email address.' });
      if (b.action === 'remove') { await db.remove('firm_people', { owner_email: mine, person_email: `eq.${person}` }); return res.status(200).json({ ok: true }); }
      if (person === email) return res.status(400).json({ error: 'That is your own address. You already have access.' });
      if (!(await coverageFor({ env, db, email, nowSec, fetchImpl })).some((p) => p.mine)) return res.status(402).json({ error: 'You can add people once you have the Adviser toolkit.' });
      const have = await db.select('firm_people', { owner_email: mine, select: 'person_email' });
      if (have.some((p) => p.person_email === person)) return res.status(200).json({ ok: true });
      if (have.length >= PEOPLE_MAX) return res.status(400).json({ error: `You can add up to ${PEOPLE_MAX} people. Remove someone first.` });
      await db.insertNew('firm_people', { owner_email: email, person_email: person });
      const [acct] = await db.select('accounts', { email: mine, select: 'firm' });
      await mail({ kind: 'added to a firm', to: person, replyTo: email, idempotencyKey: `added-${email}-${person}`.slice(0, 250), ...personAdded({ owner: email, firm: acct?.firm }) });
      return res.status(200).json({ ok: true });
    }
    if (b.action === 'delete') {
      if (String(b.confirm || '').trim().toLowerCase() !== email) return res.status(400).json({ error: 'Type your email address exactly to confirm.' });
      const pro = asOfNow((await db.select('entitlements', { email: mine, select: '*' }))[0], now);
      if (pro && pro.pro && !pro.pro_until) return res.status(409).json({ error: 'You have a subscription that renews. Cancel it first under \u201cManage my subscription\u201d, then delete your account.' });
      // Seals and issued reports must stay checkable, so their records stay and only the link to this person goes.
      await db.update('proof_files', { email: mine }, { email: 'deleted', strategy_key: 'deleted' }); await db.update('attestations', { email: mine }, { email: 'deleted' });
      for (const [t, c] of [['firm_people', 'owner_email'], ['firm_people', 'person_email'], ['audit_history', 'email'], ['client_errors', 'email'], ['leads', 'email'], ['entitlements', 'email'], ['email_log', 'to_email'], ['accounts', 'email']]) await db.remove(t, { [c]: mine });
      if (who.sub) await db.removeUser(who.sub);
      if (env.RESEND_API_KEY) await deliver({ RESEND_API_KEY: env.RESEND_API_KEY }, { kind: 'account deleted', fetchImpl, to: email, ...accountDeleted() }).catch(() => {});
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: 'unknown action' });
  } catch (e) { return down(e); }
}
