// /api/account: a customer's own page. Signed-in only, and only ever about the caller's own email.
//   GET                                     everything the account page shows
//   POST {action:'hello'}                   first sign-in: create the account and send the welcome email
//   POST {action:'save', firm, remind}      firm name, quarterly reminder
//   POST {action:'add'|'remove', person}    people at the firm who may use my purchases
//   POST {action:'delete', confirm:<email>} delete the account
import { AWAY, callerOf } from './_lib/auth.mjs';
import { areasOf, brandOf, isOpen, overlaps } from './_lib/brand.mjs';
import { chargeOf, chargesAgain, completedSessions, coverageFor, customersOf, EARLY_DAYS, knownAs, left, PEOPLE_MAX, rulesFor, subscriptionsOf, toolkitPurchases, withFirstCharges } from './_lib/coverage.mjs';
import { daysUntil } from './_lib/dates.mjs';
import { dbFrom } from './_lib/db.mjs';
import { deliver } from './_lib/email.mjs';
import { accountCreated, accountDeleted, localDay, money, personAdded } from './_lib/letters.mjs';
import { orderOf } from './_lib/sale.mjs';
import { cleanEmail, deviceCode } from './_lib/signin.mjs';
import { asOfNow } from './_lib/store.mjs';
import { cleanText } from './_lib/text.mjs';
import { obeloroOnSale, PRICE_CENTS, strategyOf } from './_lib/supportfile.mjs';
import { isAdmin } from './admin.mjs';

const iso = localDay, INVITES = 12;                     // invitations a month, so nobody can use our address to write to strangers
const oneLine = (v, n) => cleanText(String(v == null ? '' : v).replace(/[<>]+/g, ' '), n);

/** Every payment by this email, newest first. */
async function purchasesOf({ env, db, email, nowSec, fetchImpl }) {
  const { emails } = await knownAs(db, email), get = (expand) => completedSessions({ secretKey: env.STRIPE_SECRET_KEY, db, emails, expand, fetchImpl });
  const all = await get(['data.payment_intent.latest_charge', 'data.invoice']).catch(() => get(['data.payment_intent.latest_charge']));
  await withFirstCharges({ secretKey: env.STRIPE_SECRET_KEY, sessions: all, fetchImpl }).catch((e) => console.error('[account] first charges', e && e.message));      // without it the row only lacks its refund
  const kit = Object.fromEntries(toolkitPurchases(all, nowSec).map((p) => [p.id, p])), seen = new Set(), closed = new Set((await rulesFor(db, Object.keys(kit))).filter((r) => r.closed).map((r) => r.purchase_id));
  return all.filter((s) => !seen.has(s.id) && seen.add(s.id)).sort((a, b) => b.created - a.created).map((s) => {
    const o = orderOf(s), k = kit[s.id], c = chargeOf(s), inv = s.invoice && typeof s.invoice === 'object' ? s.invoice : null;
    return { id: s.id, ...(o.support ? { covers: o.covers } : {}), what: o.support ? `${o.what}, 12 months` : o.what, date: iso(s.created), amount: o.amount, refunded: c?.amount_refunded ? money(c.amount_refunded, s.currency) : null,
      state: closed.has(s.id) ? 'closed' : k ? k.state : s.payment_status === 'unpaid' && ['requires_payment_method', 'canceled'].includes(s.payment_intent?.status) ? 'failed' : c?.refunded ? 'refunded' : s.mode === 'subscription' ? 'subscription' : s.payment_status === 'unpaid' ? 'processing' : 'paid', until: k && (k.state === 'active' || k.state === 'ended') ? iso(k.until) : null,
      receipt: inv?.hosted_invoice_url || c?.receipt_url || null, pdf: inv?.invoice_pdf || null };
  });
}

/** @param deps - test injection: { env, verify, fetchImpl, db, now } */
export default async function handler(req, res, deps = {}) {
  const env = deps.env || process.env, fetchImpl = deps.fetchImpl, method = (req.method || 'GET').toUpperCase(), now = deps.now || Date.now(), nowSec = Math.floor(now / 1000);
  if (res.setHeader) res.setHeader('Cache-Control', 'no-store');
  if (method !== 'GET' && method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
  let who; try { who = await callerOf(req, env, deps.verify); } catch { return res.status(503).json({ error: AWAY }); }
  if (!who) return res.status(401).json({ error: 'unauthenticated' });
  const email = String(who.email).trim().toLowerCase(), db = deps.db || dbFrom(env, fetchImpl), mail = (m) => deliver(env, { fetchImpl, ...m }).then(() => true, (e) => { console.error('[account]', m.kind, e && e.message); return false; });
  const down = (e) => { console.error('account:', e && e.message); return res.status(503).json({ error: 'We couldn\u2019t reach our records just now. Please try again in a minute.' }); };
  if (!db) return down(new Error('not configured'));
  const mine = `eq.${email}`, brand = brandOf(req), areas = areasOf(brand, env), open = isOpen(env);      // the account is the same on both sites; each shows what its own tools need
  // Creates the account and sends one welcome. Another tab that is still signed in must not bring a deleted account back.
  const hello = async () => {
    if ((await db.select('accounts', { email: `eq.${email}`, select: 'email' })).length) return true;
    if (who.sub && !(await db.user(who.sub))) return false;
    if (await db.insertNew('accounts', { email })) { await mail({ kind: 'account created', to: email, idempotencyKey: `hello-${who.sub || email}`, ...accountCreated({ brand, open }) }); }
    return true;
  };

  try {
    let b = {}; try { b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : req.body || {}; } catch { /* refused below */ }
    if (!(method === 'POST' && b.action === 'delete') && !(await hello())) return res.status(401).json({ error: 'unauthenticated' });     // deleting must not first make a new account
    const device = env.SUPABASE_SERVICE_KEY ? deviceCode(email, env.SUPABASE_SERVICE_KEY) : null;        // the browser keeps it: strangers asking for this address can't use up its turns to sign in
    if (method === 'GET') {
      const [[acct], people, payments, all, files, [ent]] = await Promise.all([db.select('accounts', { email: mine, select: '*' }), db.select('firm_people', { owner_email: mine, removed_at: 'is.null', select: 'person_email,added_at', order: 'added_at' }),
        purchasesOf({ env, db, email, nowSec, fetchImpl }), coverageFor({ env, db, email, nowSec, fetchImpl }), db.select('proof_files', { email: mine, select: 'id,issued_at,tool,purchase_id,strategy_key', order: 'issued_at.desc', limit: '500' }),
        db.select('entitlements', { email: mine, select: '*' })]);
      const pro = asOfNow(ent, now), covers = all.filter((p) => overlaps(p.covers, areas)), last = (p) => !areas.some((a) => left(p, a));       // last: a later purchase has taken over what matters here
      // The buyer also sees what colleagues sealed under the firm's purchases: those are the firm's records.
      const due = covers.find((p) => p.mine && !p.free && !last(p) && daysUntil(p.until, nowSec) <= EARLY_DAYS);          // renews_part: this site's renewal carries on only its own half of it
      const own = [...payments.filter((p) => p.covers).map((p) => p.id), ...all.filter((p) => p.mine).map((p) => p.id)].filter((i) => /^[A-Za-z0-9_]+$/.test(i));
      const [used, firms] = await Promise.all([rulesFor(db, covers.flatMap((p) => [p.id, ...(p.renews || [])])), own.length ? db.select('proof_files', { purchase_id: `in.(${own.join(',')})`, select: 'id,issued_at,tool,email', order: 'issued_at.desc', limit: '500' }) : []]);
      const seals = [...new Map([...files.map((f) => ({ ...f, email })), ...firms].map((f) => [f.id, f])).values()].sort((x, y) => (x.issued_at < y.issued_at ? 1 : -1)).slice(0, 500);
      return res.status(200).json({ email, device, firm: acct?.firm || '', since: acct?.created_at ? iso(Date.parse(acct.created_at) / 1000) : '', remind: !!acct?.remind_quarterly, admin: isAdmin(env, who), price_cents: PRICE_CENTS, ...(brand.key === 'obeloro' ? { on_sale: obeloroOnSale(env) } : {}),
        toolkit: covers.filter((p) => !last(p)).map((p) => ({ until: iso(p.until), days: daysUntil(p.until, nowSec), strategy_set: strategyOf(p, used) !== null, from: p.mine ? null : p.owner, free: !!p.free, ...(open ? { covers: p.covers } : {}) })),
        // the purchase that "Add 12 months" would carry on from
        renewable: due ? iso(due.until) : null, ...(open && due && due.covers.some((x) => left(due, x) && !brand.areas.includes(x)) ? { renews_part: true } : {}), covered: covers.some((p) => p.mine && !last(p) && daysUntil(p.until, nowSec) > EARLY_DAYS),
        pending: payments.some((p) => p.covers && overlaps(p.covers, areas) && p.state === 'processing'),
        payments: payments.map(({ covers: _, ...p }) => p), files: seals.map((f) => ({ id: f.id, date: f.issued_at.slice(0, 10), tool: f.tool || null, by: f.email === email ? null : f.email === 'deleted' ? 'a former colleague' : f.email })),
        people: people.map((p) => ({ email: p.person_email, since: iso(Date.parse(p.added_at) / 1000) })), people_max: PEOPLE_MAX, can_add: covers.some((p) => p.mine),
        pro: pro && pro.pro ? { plan: pro.plan, status: pro.status, until: pro.pro_until ? iso(Date.parse(pro.pro_until) / 1000) : null } : null, billing: payments.some((p) => p.state === 'subscription') });
    }

    if (b.action === 'hello') return res.status(200).json({ ok: true, device });
    if (b.action === 'save') {
      const patch = {}; if (typeof b.firm === 'string') patch.firm = oneLine(b.firm, 120) || null; if (typeof b.remind === 'boolean') patch.remind_quarterly = b.remind;
      if (Object.keys(patch).length) await db.update('accounts', { email: mine }, patch); return res.status(200).json({ ok: true });
    }
    if (b.action === 'add' || b.action === 'remove') {
      const person = cleanEmail(b.person); if (!person) return res.status(400).json({ error: 'Enter a valid email address.' });
      if (b.action === 'remove') { await db.update('firm_people', { owner_email: mine, person_email: `eq.${person}` }, { removed_at: new Date(now).toISOString() }); return res.status(200).json({ ok: true }); }
      if (person === email) return res.status(400).json({ error: 'That is your own address. You already have access.' });
      if (!(await coverageFor({ env, db, email, nowSec, fetchImpl })).some((p) => p.mine && overlaps(p.covers, areas))) return res.status(402).json({ error: `You can add people once you have the ${brand.product}.` });
      const all = await db.select('firm_people', { owner_email: mine, select: 'person_email,added_at,removed_at' }), had = all.find((p) => p.person_email === person), full = () => res.status(400).json({ error: `You can add up to ${PEOPLE_MAX} people. Remove someone first.` });
      if (had && !had.removed_at) return res.status(200).json({ ok: true, emailed: true });
      if (all.filter((p) => !p.removed_at).length >= PEOPLE_MAX) return full();
      if (!had && all.length >= INVITES) return res.status(429).json({ error: 'You\u2019ve added many people this month. Write to support@overfitguard.com to add more.' });
      try { if (had) await db.update('firm_people', { owner_email: mine, person_email: `eq.${person}` }, { removed_at: null }); else await db.insertNew('firm_people', { owner_email: email, person_email: person }); }
      catch (e) { if (/failed: 400/.test(e.message)) return full(); throw e; }                                // the database holds the limit when two requests race
      if (had) return res.status(200).json({ ok: true, emailed: false });                                   // back on the list: they already know how to sign in
      const [acct] = await db.select('accounts', { email: mine, select: 'firm' }), firm = /[/@]|www\.|\.\w{2,}/i.test(acct?.firm || '') ? null : acct?.firm;
      return res.status(200).json({ ok: true, emailed: await mail({ kind: 'added to a firm', to: person, replyTo: email, idempotencyKey: `added-${email}-${person}`.slice(0, 250), ...personAdded({ owner: email, firm, brand, open }) }) });
    }
    if (b.action === 'delete') {
      if (String(b.confirm || '').trim().toLowerCase() !== email) return res.status(400).json({ error: 'Type your email address exactly to confirm.' });
      const known = await knownAs(db, email), secretKey = env.STRIPE_SECRET_KEY, customers = await customersOf({ secretKey, ...known, fetchImpl });
      if (subscriptionsOf(customers).some(chargesAgain)) return res.status(409).json({ error: 'You have a subscription that renews. Cancel it first under \u201cManage my subscription\u201d, then delete your account.' });
      const bought = await completedSessions({ secretKey, db, emails: known.emails, fetchImpl });
      if (bought.some((s) => s.mode === 'payment' && s.payment_status === 'unpaid' && !['requires_payment_method', 'canceled'].includes(s.payment_intent?.status))) return res.status(409).json({ error: 'A bank payment from you is on its way. If you delete your account now, you would pay and have nothing for it. Wait until it arrives, usually within 4 business days, then delete your account. To cancel the order instead, write to support@overfitguard.com.' });
      // Seals and issued reports must stay checkable, so their records stay and only the link to this person goes. Their own
      // purchases are closed: they give no more access and get no more reminders. Their payments and customer numbers are marked too, so
      // that news from Stripe about them later doesn't write the address down again (leftUs).
      const own = [...bought.flatMap((s) => [s.id, s.payment_intent?.id]), ...customers.map((c) => c.id), ...known.customers, ...(await db.select('toolkit_grants', { email: mine, select: 'id' })).map((g) => g.id)].filter((i, n, all) => /^[A-Za-z0-9_]+$/.test(i || '') && all.indexOf(i) === n);
      await db.rpc('close_account', { p_email: email, p_purchases: own });            // all of it or nothing: half a deletion would close what they paid for and leave the account
      if (who.sub) await db.removeUser(who.sub);
      if (env.RESEND_API_KEY) await deliver({ RESEND_API_KEY: env.RESEND_API_KEY }, { kind: 'account deleted', fetchImpl, to: email, ...accountDeleted({ brand }) }).catch(() => {});
      return res.status(200).json({ ok: true });
    }
    return res.status(400).json({ error: 'unknown action' });
  } catch (e) { return down(e); }
}
