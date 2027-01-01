// The state of the business in one object, for the admin page, the Monday summary and the daily alert.
import { chargeOf, completedSessions, toolkitPurchases, withFirstCharges } from './coverage.mjs';
import { emailLimit, emailsToday, ownerOf, SHARE } from './email.mjs';
import { localDay, money, orderNo } from './letters.mjs';
import { orderOf } from './sale.mjs';
import { onSale } from './supportfile.mjs';

const DAY = 86400, iso = localDay, stamp = (t) => String(t || '').slice(0, 16).replace('T', ' ');
const quiet = async (p, fallback) => { try { return await p; } catch (e) { return typeof fallback === 'function' ? fallback(e) : fallback; } };

/** Settings the live site can't work without. Names only, never values. */
export const missingSettings = (env) => ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'STRIPE_PRICE_SUPPORT_FILE', 'SUPABASE_URL', 'SUPABASE_SERVICE_KEY', 'RESEND_API_KEY', 'RESEND_WEBHOOK_SECRET', 'CRON_SECRET', 'ATTEST_SIGNING_KEY', 'ATTEST_PUBLIC_KEY', 'ATTEST_KEY_ID'].filter((k) => !env[k]);

/** Our own test orders: marked as one, or made with the owner's address. They are not customers. */
export const ourOwn = (s, env) => { const e = String(s.customer_details?.email || s.customer_email || '').trim().toLowerCase().replace(/\+[^@]*@/, '@'); return !!s.metadata?.internal_test || /selftest/.test(s.metadata?.offer || '') || e === ownerOf(env).toLowerCase(); };

/** Pure: sessions in, customer rows out, newest first. */
export function customerRows(sessions, nowSec) {
  const kit = Object.fromEntries(toolkitPurchases(sessions, nowSec).map((p) => [p.id, p])), seen = new Set();
  return sessions.filter((s) => !seen.has(s.id) && seen.add(s.id)).sort((a, b) => b.created - a.created).map((s) => {
    const o = orderOf(s), k = kit[s.id], c = chargeOf(s);
    return { id: s.id, order: orderNo(s.id), date: iso(s.created), created: s.created, email: o.email, name: o.name, firm: o.firm, what: o.what, amount: o.amount, cents: s.amount_total || 0, refunded_cents: c?.amount_refunded || 0, payment: o.payment || null, subscription: o.subscription || null,
      state: k ? k.state : c?.disputed && !s.dispute_over ? 'disputed' : c?.refunded ? 'refunded' : s.payment_status === 'unpaid' ? 'processing' : s.mode === 'subscription' ? 'subscription' : 'paid', until: k ? iso(k.until) : null, until_sec: k ? k.until : null, renewed: !!k?.renewed };
  });
}

/** Pure: what the owner should look at. {level: 'act' | 'look', text, today}. `today` = worth an email before Monday. */
export function alerts({ customers, emails, errors, lastRun, missing, sale, nowSec, stripeError, limit = emailLimit({}), sentToday = null }) {
  const out = [], act = (text, today = false) => out.push({ level: 'act', text, today }), look = (text) => out.push({ level: 'look', text }), recent = (t, d) => Date.parse(t) / 1000 > nowSec - d * DAY;
  if (stripeError) act(`Stripe can\u2019t be read: ${stripeError}`, true);
  missing.forEach((k) => act(`The setting ${k} is missing on the server.`, true)); if (!sale) act('The Adviser toolkit is switched off, so nobody can buy it.', true);
  customers.filter((c) => c.state === 'disputed').forEach((c) => act(`${c.email} disputed a payment of ${c.amount}. Answer it in Stripe.`));
  if (!lastRun || Date.parse(`${lastRun}T15:17:00Z`) / 1000 < nowSec - 2 * DAY) act(`The daily job that sends reminders last ran ${lastRun || 'never'}. It should run every day.`);
  const bad = emails.filter((e) => !e.ok && recent(e.created_at, 7)); if (bad.length) act(`${bad.length} ${bad.length === 1 ? 'email' : 'emails'} didn\u2019t arrive in the last 7 days: ${[...new Set(bad.map((e) => `${e.to_email} (${e.kind})`))].slice(0, 5).join(', ')}. Reach them another way, or correct the address.`, bad.some((e) => recent(e.created_at, 1.1)));
  // The email plan stops at so many emails a day, sign-in codes included. Speak up well before that.
  const day = sentToday ?? emails.filter((e) => recent(e.created_at, 1)).length; if (day >= limit * SHARE.alert) act(`We sent ${day} emails in the last day. The email plan stops at ${limit} a day, and then nobody can sign in. If these are real people, upgrade the plan at resend.com and set EMAIL_DAILY_LIMIT to the new number. Before that point we stop writing to people without an account, so customers can still sign in.`, true);
  const errs = errors.filter((e) => recent(e.created_at, 7)); if (errs.length) look(`${errs.length} ${errs.length === 1 ? 'error was' : 'errors were'} reported by customers\u2019 browsers in the last 7 days.`);
  // The same error three times in a day on one page is a page that doesn't work, not one odd browser. Anyone can send an error, so only the page's address is repeated, never the text.
  const same = {}; errors.filter((e) => recent(e.created_at, 1.1)).forEach((e) => { let at = ''; try { at = new URL(e.page_url).pathname; } catch {} if (!/^\/[\w/.-]{0,60}$/.test(at)) at = ''; const k = `${at} ${e.message}`; (same[k] ||= { at, n: 0 }).n++; });
  const broken = Object.values(same).filter((x) => x.n >= 3); if (broken.length) act(`A page may be broken. The same error came from customers\u2019 browsers ${Math.max(...broken.map((x) => x.n))} times in the last day${broken.some((x) => x.at) ? ` on ${[...new Set(broken.map((x) => x.at).filter(Boolean))].slice(0, 3).join(', ')}` : ''}. The owner\u2019s page shows it under \u201cErrors customers saw\u201d.`, true);
  customers.filter((c) => c.what === 'Manager Verification' && c.state === 'paid' && c.created > nowSec - 30 * DAY).forEach((c) => look(`${c.email} bought a Manager Verification on ${c.date}. The written review is due 5 business days after their materials arrive.`));
  customers.filter((c) => c.state === 'active' && !c.renewed && c.until_sec < nowSec + 30 * DAY).forEach((c) => look(`${c.email}\u2019s toolkit ends on ${c.until}. They are reminded by email.`));
  return out;
}

export async function overview({ env, db, now = Date.now(), fetchImpl }) {
  const nowSec = Math.floor(now / 1000), ago = (d) => new Date(now - d * DAY * 1000).toISOString(); let stripeError = null;
  const [sessions, dropped, accounts, users, files, checks, emails, errors, leads, ran, grants, people, views, sentToday] = await Promise.all([
    quiet(completedSessions({ secretKey: env.STRIPE_SECRET_KEY, db, fetchImpl }).then((l) => withFirstCharges({ secretKey: env.STRIPE_SECRET_KEY, sessions: l.filter((s) => !ourOwn(s, env)), fetchImpl })), (e) => { stripeError = e.message; return []; }),
    quiet(completedSessions({ secretKey: env.STRIPE_SECRET_KEY, since: nowSec - 30 * DAY, status: 'expired', expand: [], max: 3, fetchImpl }), []),
    db.select('accounts', { select: '*', order: 'created_at.desc', limit: '2000' }), quiet(db.users(), []), db.select('proof_files', { select: 'email,issued_at,tool', order: 'issued_at.desc', limit: '5000' }),
    db.select('proof_checks', { select: 'created_at', created_at: `gte.${ago(30)}`, limit: '10000' }), db.select('email_log', { select: '*', order: 'created_at.desc', limit: '200' }), db.select('client_errors', { select: 'created_at,message,context,page_url,release', order: 'created_at.desc', limit: '50' }),
    db.select('leads', { select: 'created_at,name,email,firm,notes,source', order: 'created_at.desc', limit: '50' }), db.select('renewal_notices', { select: 'key', key: 'like.ran:*', order: 'key.desc', limit: '1' }), db.select('toolkit_grants', { select: '*', order: 'created_at.desc', limit: '200' }), db.select('firm_people', { select: 'owner_email,person_email', removed_at: 'is.null', limit: '2000' }), db.select('page_views', { select: '*', day: `gte.${ago(30).slice(0, 10)}`, limit: '20000' }), emailsToday({ env, now, fetchImpl })]);
  const customers = customerRows(sessions, nowSec), last = Object.fromEntries(users.map((u) => [String(u.email || '').toLowerCase(), u.last_sign_in_at])), count = (l, k) => l.reduce((m, r) => { m[r[k]] = (m[r[k]] || 0) + 1; return m; }, {}), saved = count(files, 'email'), helpers = count(people, 'owner_email');
  const known = new Set(accounts.map((a) => a.email)), everyone = accounts.map((a) => ({ email: a.email, firm: a.firm || '', since: a.created_at.slice(0, 10) })).concat(users.filter((u) => u.email && !known.has(u.email.toLowerCase())).map((u) => ({ email: u.email.toLowerCase(), firm: '', since: String(u.created_at).slice(0, 10) })));
  const paidIn = (d) => customers.filter((c) => c.created > nowSec - d * DAY && c.state !== 'processing' && c.state !== 'failed'), sum = (l, k) => l.reduce((n, c) => n + c[k], 0), net = (d) => { const l = paidIn(d); return sum(l, 'cents') - sum(l, 'refunded_cents'); };
  const week = ago(7).slice(0, 10), visits = (l) => l.reduce((n, v) => n + v.visits, 0), group = (k) => Object.values(views.reduce((m, v) => { const g = m[v[k]] = m[v[k]] || { name: v[k], visits: 0, views: 0 }; g.visits += v.visits; g.views += v.views; return m; }, {}));
  const lastRun = ran[0] ? ran[0].key.slice(4) : null, finished = new Set(customers.map((c) => c.email.toLowerCase())), missing = missingSettings(env), sale = onSale(env);
  return {
    made: new Date(now).toISOString(), alerts: alerts({ customers, emails, errors, lastRun, missing, sale, nowSec, stripeError, limit: emailLimit(env), sentToday }),
    numbers: { sales_30: money(net(30)), sales_year: money(net(365)), new_sales_7: paidIn(7).length, new_accounts_7: everyone.filter((a) => a.since >= ago(7).slice(0, 10)).length, new_accounts_30: everyone.filter((a) => a.since >= ago(30).slice(0, 10)).length, accounts: everyone.length,
      active_toolkits: customers.filter((c) => c.state === 'active' && !c.renewed).length, checks_7: checks.filter((c) => c.created_at > ago(7)).length, checks_30: checks.length, visits_7: visits(views.filter((v) => v.day >= week)), visits_30: visits(views), files: files.length },
    pages: group('page').map(({ name, views: n }) => ({ page: name, views: n })).sort((a, b) => b.views - a.views).slice(0, 40), sources: group('source').filter((g) => g.visits).map(({ name, visits: n }) => ({ source: name || 'Typed in, or not known', visits: n })).sort((a, b) => b.visits - a.visits).slice(0, 40),
    customers: customers.map(({ created, cents, refunded_cents, until_sec, ...c }) => ({ ...c, refunded: refunded_cents ? money(refunded_cents) : null })),
    unfinished: dropped.filter((s) => !ourOwn(s, env)).map((s) => ({ date: iso(s.created), email: s.customer_details?.email || s.customer_email || '', what: orderOf(s).what, amount: orderOf(s).amount })).filter((s) => s.email && !finished.has(s.email.toLowerCase())),
    accounts: everyone.map((a) => ({ ...a, last: String(last[a.email] || '').slice(0, 10), files: saved[a.email] || 0, people: helpers[a.email] || 0 })),
    grants: grants.map((g) => ({ id: g.id, email: g.email, from: g.created_at.slice(0, 10), until: g.until.slice(0, 10), live: Date.parse(g.until) > now, note: g.note || '' })),
    emails: emails.slice(0, 100).map((e) => ({ at: stamp(e.created_at), to: e.to_email, kind: e.kind, ok: e.ok, error: e.error })), errors: errors.map((e) => ({ at: stamp(e.created_at), message: String(e.message || '').slice(0, 300), where: e.context || '', page: e.page_url || '' })), leads: leads.map((l) => ({ at: stamp(l.created_at), name: l.name, email: l.email, firm: l.firm, notes: String(l.notes || '').slice(0, 500), source: l.source })),
    system: { last_daily_run: lastRun, on_sale: sale, missing, stripe: !stripeError },
  };
}

/** The Monday email to the owner. */
export function weekly(o) {
  const n = o.numbers, act = o.alerts.filter((a) => a.level === 'act'), look = o.alerts.filter((a) => a.level === 'look');
  return { subject: act.length ? `Your week: ${act.length} ${act.length === 1 ? 'thing needs' : 'things need'} you` : `Your week: ${n.new_sales_7} ${n.new_sales_7 === 1 ? 'sale' : 'sales'}, nothing needs you`,
    text: `The last 7 days

Visits to the site: ${n.visits_7}
New sales: ${n.new_sales_7}
New accounts: ${n.new_accounts_7}
Checks finished on the site: ${n.checks_7}

Sales, last 30 days, without subscription renewals: ${n.sales_30}
Sales, last 12 months: ${n.sales_year}
Firms with a live toolkit: ${n.active_toolkits}
${act.length ? `\nNeeds you\n${act.map((a) => `- ${a.text}`).join('\n')}\n` : ''}${look.length ? `\nGood to know\n${look.map((a) => `- ${a.text}`).join('\n')}\n` : ''}${o.unfinished.length ? `\nStarted paying but didn\u2019t finish (30 days)\n${o.unfinished.slice(0, 10).map((u) => `- ${u.date}: ${u.email}, ${u.what}`).join('\n')}\n` : ''}
See everything: https://www.overfitguard.com/admin` };
}
