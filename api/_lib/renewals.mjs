// Auto-renewal emails: the confirmation a subscriber can keep, and the yearly reminder before a renewal.
// Several states require both (e.g. Cal. Bus. & Prof. Code 17602; N.Y. Gen. Bus. Law 527-a: 15 to 45 days ahead).
// They restate the published Terms (billing and cancellation) and Refund Policy; keep all three in step.
import { ADDRESS, button, escapeHtml, layout } from './email.mjs';

const ACCOUNT_URL = 'https://www.overfitguard.com/web/?signin=1';
const REFUND_URL = 'https://www.overfitguard.com/web/refund.html';
const TERMS_URL = 'https://www.overfitguard.com/web/terms.html';
const DAY = 86400;

const money = (cents, currency) => new Intl.NumberFormat('en-US', { style: 'currency', currency: (currency || 'usd').toUpperCase() }).format((cents || 0) / 100);
const day = (sec) => new Date(sec * 1000).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'America/Chicago' });

/** The discounts on a subscription that still apply on the day it renews. Checkout accepts promotion codes, so there can be some.
 *  -> {cents, words} for the next charge, null when there are none, or {words} alone when Stripe didn't say enough to work it out. */
function discounted(sub, item, cents, currency, end) {
  const all = [...(sub.discounts || (sub.discount ? [sub.discount] : [])), ...(item.discounts || [])], words = []; let left = cents, sure = true;
  for (const d of all) {
    const c = d && (typeof d.coupon === 'object' && d.coupon || typeof d.source?.coupon === 'object' && d.source.coupon); if (!c || !c.percent_off && !(c.amount_off && c.currency === currency)) { sure = false; continue; }
    if (c.duration === 'once' ? !d.end || d.end <= end : d.end && d.end <= end) continue;                       // used up by then
    left = c.percent_off ? left * (1 - c.percent_off / 100) : left - c.amount_off;
    words.push(`${c.percent_off ? `${c.percent_off}% off` : `${money(c.amount_off, currency)} off`}, ${d.end ? `until ${day(d.end)}` : 'for as long as you keep the subscription'}`);
  }
  if (!sure) return { words: 'Your discount may lower the amount. Your invoice shows the exact figure.' };
  return words.length ? { cents: Math.max(0, Math.round(left)), words: words.join('; ') } : null;
}

/** Facts about a Stripe subscription, or null if it isn't one we can describe. */
export function termsOf(sub) {
  const item = sub?.items?.data?.[0], price = item?.price, end = item?.current_period_end || sub?.current_period_end;
  if (!price?.recurring || price.unit_amount == null || !end) return null;
  const n = price.recurring.interval_count || 1, unit = price.recurring.interval, cents = price.unit_amount * (item.quantity || 1), less = discounted(sub, item, cents, price.currency, end);
  return {
    plan: sub.metadata?.plan === 'team' ? 'OverfitGuard Team' : 'OverfitGuard Pro',
    price: money(cents, price.currency), discount: less?.words || null, every: n === 1 ? `every ${unit}` : `every ${n} ${unit}s`,
    long: unit === 'year' || (unit === 'month' && n >= 6), end, renews: day(end), next: `${day(end)}${less?.cents != null ? `: ${money(less.cents, price.currency)}, plus any taxes` : ''}`,
  };
}

const HOW_TO_CANCEL = 'Sign in, open the account menu at the top of the page, and choose "Manage subscription & billing". There is no fee, and you keep access until the end of the period you have paid for. You can also just reply to this email.';

function build({ subject, title, preview, intro, rows, after }) {
  const text = `${title}

${intro}

${rows.map(([k, v]) => `${k}: ${v}`).join('\n')}

How to cancel
${HOW_TO_CANCEL}
${ACCOUNT_URL}

${after}
Terms: ${TERMS_URL}
Refund policy: ${REFUND_URL}

${ADDRESS}
Questions? Reply to this email.`;
  const link = (u, t) => `<a href="${u}" style="color:#8f5609">${t}</a>`;
  const html = layout({ title, preview, body: `<p style="margin:0 0 16px">${escapeHtml(intro)}</p>
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #d6dde4;border-radius:9px;background:#f6f8fa">${rows.map(([k, v]) => `<tr><td style="padding:9px 14px;font-size:14px;color:#5b6773;vertical-align:top;width:38%">${k}</td><td style="padding:9px 14px;font-size:14px;font-weight:700">${escapeHtml(v)}</td></tr>`).join('')}</table>
<p style="margin:22px 0 6px;font-weight:700">How to cancel</p>
<p style="margin:0 0 14px">${escapeHtml(HOW_TO_CANCEL)}</p>
${button(ACCOUNT_URL, 'Sign in to my account')}
<p style="margin:22px 0 0;font-size:13px;color:#5b6773">${escapeHtml(after)} ${link(TERMS_URL, 'Terms')} &middot; ${link(REFUND_URL, 'Refund policy')}</p>` });
  return { subject, text, html };
}

const offOf = (terms) => (terms.discount ? [['Your discount', terms.discount]] : []);
export const confirmationEmail = ({ terms, paid }) => build({
  subject: `Your ${terms.plan} subscription: please keep this`, title: `Your ${terms.plan} subscription`,
  preview: `Renews automatically ${terms.every}. How to cancel is inside.`,
  intro: 'Thank you. Your subscription is active. Please keep this email: it sets out how renewal works.',
  rows: [['Paid today', paid], ['Price', `${terms.price} ${terms.every}, plus any taxes`], ...offOf(terms), ['Renews automatically', `${terms.every}, until you cancel`], ['Next charge', terms.next]],
  after: 'If you are unsatisfied within 14 days of your first Pro purchase, email us and we will refund that payment.',
});

export const reminderEmail = ({ terms }) => build({
  subject: `Your ${terms.plan} subscription renews on ${terms.renews}`, title: terms.long ? `Your subscription renews on ${terms.renews}` : 'Your yearly subscription reminder',
  preview: `${terms.discount ? 'The price and your discount' : `${terms.price}, ${terms.every}`}. How to cancel is inside.`,
  intro: terms.long ? 'This is a reminder that your subscription renews automatically. You don\'t need to do anything to keep it.' : 'Once a year we remind you that this subscription renews automatically. You don\'t need to do anything to keep it.',
  rows: [['Plan', terms.plan], ['Price', `${terms.price} ${terms.every}, plus any taxes`], ...offOf(terms), ['Next charge', terms.next]],
  after: `To avoid the next charge, cancel before ${terms.renews}.`,
});

/** Pure: which reminders are due? Long terms: 15 to 40 days ahead. Monthly: once a year, just before each anniversary. */
export function dueReminders(subs, nowSec) {
  const due = [];
  for (const s of subs) {
    if (s.status !== 'active' || s.cancel_at_period_end || s.cancel_at) continue;
    const terms = termsOf(s), to = (typeof s.customer === 'object' && s.customer?.email) || s.metadata?.email;
    if (!terms || !to) continue;
    const left = (terms.end - nowSec) / DAY;
    if (terms.long) { if (left >= 15 && left <= 40) due.push({ key: `${s.id}:${terms.end}`, to, terms }); continue; }
    const year = Math.floor((nowSec - (s.start_date || s.created || nowSec) + 15 * DAY) / (365 * DAY));
    if (year >= 1) due.push({ key: `${s.id}:year${year}`, to, terms });
  }
  return due;
}
