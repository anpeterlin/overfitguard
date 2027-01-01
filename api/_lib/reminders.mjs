// Which reminders are due today: toolkits about to end, and the quarterly note people asked for.
import crypto from 'node:crypto';
import { BRANDS, grantCovers } from './brand.mjs';
import { buyerOf, left, toolkitPurchases } from './coverage.mjs';
import { daysUntil, localDay } from './dates.mjs';
import { quarterReminder, toolkitEnding } from './letters.mjs';

const DAY = 86400, lower = (e) => String(e || '').trim().toLowerCase();
/** 30 days before, 7 days before, and the week after its last day. A day the job missed is caught up. */
const stage = (left) => (left > 30 ? null : left > 7 ? '30' : left >= 0 ? '7' : left > -8 ? 'end' : null);

/** Looks at everything a person has before writing to them, so nobody who is still covered is told they are not.
 *  `closed`: purchases of people who deleted their account. They don't hear from us. `open`: Obeloro sells the fee tools by themselves. */
export function dueToolkit({ sessions = [], grants = [], closed = new Set(), nowSec, open = false }) {
  const people = {}, of = (e) => (people[e] = people[e] || { sessions: [], grants: {} }), due = [];
  sessions.forEach((s) => { const e = buyerOf(s); if (e && !closed.has(s.id)) of(e).sessions.push(s); });
  grants.forEach((g) => { const e = lower(g.email), until = Math.floor(Date.parse(g.until) / 1000), given = (until - Date.parse(g.created_at) / 1000) / DAY; if (e !== 'deleted' && until) { const covers = grantCovers(g.note), had = of(e).grants[covers]; if (!had || until > had.until) of(e).grants[covers] = { id: g.id, until, given, covers }; } });
  for (const [to, p] of Object.entries(people)) {
    const kits = toolkitPurchases(p.sessions, nowSec); const coming = kits.filter((k) => k.state === 'processing').flatMap((k) => k.covers);       // they have paid again and the bank is on it
    const have = kits.filter((k) => k.state === 'active' || k.state === 'ended').map((k) => ({ id: k.id, until: k.until, renewed: k.renewed, carried: k.carried, covers: k.covers }));
    Object.values(p.grants).forEach((g) => have.push({ ...g, free: true }));
    for (const d of have) {
      const covers = d.covers.filter((a) => left(d, a) && !coming.includes(a)); if (!covers.length) continue;
      const kind = stage(daysUntil(d.until, nowSec)), need = covers.includes('fees') ? 'fees' : 'strategy', other = have.filter((o) => o !== d && left(o, need) && o.until > d.until && o.until > nowSec).sort((a, b) => b.until - a.until)[0];
      if (!kind || other && covers.length === 1 && need === 'fees' || d.free && (other || d.given < (kind === '30' ? 60 : 20))) continue;                 // a month of free access isn't announced as ending the day after it was given
      due.push({ key: `kit:${d.id}:${kind}${d.free ? `:${localDay(d.until)}` : ''}`, kind: `toolkit: ${kind === 'end' ? 'ended' : `ends in ${kind} days`}`, to, ...toolkitEnding({ kind, until: d.until, free: d.free, other: other?.until || null, otherFree: !!other?.free, covers, open }) });
    }
  }
  return due;
}

/** In the first week after a quarter ends, to people who turned the reminder on. The key holds a one-way code, not the address, and
 *  one that can't be tested against a guessed address without our server's secret. */
export function dueQuarterly({ accounts = [], nowSec, secret, open = false }) {
  const d = new Date(nowSec * 1000), m = d.getUTCMonth(); if (m % 3 || d.getUTCDate() < 2 || d.getUTCDate() > 8) return [];
  const y = m ? d.getUTCFullYear() : d.getUTCFullYear() - 1, q = m ? m / 3 : 4, quarter = `Q${q} ${y}`;
  return accounts.filter((a) => a.remind_quarterly).map((a) => ({ key: `quarter:${y}q${q}:${crypto.createHmac('sha256', String(secret)).update(`quarter:${a.email}`).digest('hex').slice(0, 24)}`, kind: 'quarterly reminder', to: a.email, ...quarterReminder({ quarter, january: q === 4, brand: open ? BRANDS.obeloro : undefined }) }));
}
