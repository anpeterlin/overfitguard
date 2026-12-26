// Which reminders are due today: toolkits about to end, and the quarterly note people asked for.
import crypto from 'node:crypto';
import { buyerOf, toolkitPurchases } from './coverage.mjs';
import { localDay, quarterReminder, toolkitEnding } from './letters.mjs';

const DAY = 86400, lower = (e) => String(e || '').trim().toLowerCase();
/** 30 days before, 7 days before, and the week after it ended. A day the job missed is caught up. */
const stage = (left) => (left > 30 ? null : left > 7 ? '30' : left > 0 ? '7' : left > -7 ? 'end' : null);

/** Looks at everything a person has before writing to them, so nobody who is still covered is told they are not. */
export function dueToolkit({ sessions = [], grants = [], nowSec }) {
  const people = {}, of = (e) => (people[e] = people[e] || { sessions: [], grant: null }), due = [];
  sessions.forEach((s) => { const e = buyerOf(s); if (e) of(e).sessions.push(s); });
  grants.forEach((g) => { const e = lower(g.email), until = Math.floor(Date.parse(g.until) / 1000), long = until - Date.parse(g.created_at) / 1000 >= DAY * 20; if (e !== 'deleted' && until && (!of(e).grant || until > of(e).grant.until)) of(e).grant = { id: g.id, until, long }; });
  for (const [to, p] of Object.entries(people)) {
    const kits = toolkitPurchases(p.sessions, nowSec); if (kits.some((k) => k.state === 'processing')) continue;       // they have paid again and the bank is on it
    const have = kits.filter((k) => k.state === 'active' || k.state === 'ended').map((k) => ({ id: k.id, until: k.until, renewed: k.renewed }));
    if (p.grant) have.push({ ...p.grant, free: true });
    for (const d of have) {
      const kind = stage((d.until - nowSec) / DAY), other = Math.max(0, ...have.filter((o) => o !== d && !o.renewed && o.until > d.until && o.until > nowSec).map((o) => o.until)); if (!kind || d.renewed || d.free && (other || !d.long)) continue;
      due.push({ key: `kit:${d.id}:${kind}${d.free ? `:${localDay(d.until)}` : ''}`, kind: `toolkit: ${kind === 'end' ? 'ended' : `ends in ${kind} days`}`, to, ...toolkitEnding({ kind, until: d.until, free: d.free, other: other || null }) });
    }
  }
  return due;
}

/** A one-way code for an address, to remember who must not be written to without keeping the address. */
export const emailCode = (email) => crypto.createHash('sha256').update(`no-email:${lower(email)}`).digest('hex');

/** In the first week after a quarter ends, to people who turned the reminder on. The key holds a one-way code, not the address. */
export function dueQuarterly({ accounts = [], nowSec }) {
  const d = new Date(nowSec * 1000), m = d.getUTCMonth(); if (m % 3 || d.getUTCDate() < 2 || d.getUTCDate() > 8) return [];
  const y = m ? d.getUTCFullYear() : d.getUTCFullYear() - 1, q = m ? m / 3 : 4, quarter = `Q${q} ${y}`;
  return accounts.filter((a) => a.remind_quarterly).map((a) => ({ key: `quarter:${y}q${q}:${crypto.createHash('sha256').update(`quarter:${a.email}`).digest('hex').slice(0, 24)}`, kind: 'quarterly reminder', to: a.email, ...quarterReminder({ quarter, january: q === 4 }) }));
}
