// Which reminders are due today: toolkits about to end, and the quarterly note people asked for.
import crypto from 'node:crypto';
import { buyerOf, toolkitPurchases } from './coverage.mjs';
import { quarterReminder, toolkitEnding } from './letters.mjs';

const DAY = 86400, lower = (e) => String(e || '').trim().toLowerCase();
/** 30 days before, 7 days before, and the week after it ended. A day the job missed is caught up. */
const stage = (left) => (left > 30 ? null : left > 7 ? '30' : left > 0 ? '7' : left > -7 ? 'end' : null);

export function dueToolkit({ sessions = [], grants = [], nowSec }) {
  const by = {}, due = [];
  sessions.forEach((s) => { const e = buyerOf(s); if (e) (by[e] = by[e] || []).push(s); });
  const covered = {};                                                              // the last day anyone is covered, so nobody with a later purchase is told they are out
  for (const [to, l] of Object.entries(by)) for (const p of toolkitPurchases(l, nowSec)) if (p.state === 'active' || p.state === 'ended') { covered[to] = Math.max(covered[to] || 0, p.until); due.push({ to, id: p.id, until: p.until, renewed: p.renewed }); }
  grants.forEach((g) => { const until = Math.floor(Date.parse(g.until) / 1000), to = lower(g.email); if (until - Date.parse(g.created_at) / 1000 < DAY * 20) return; due.push({ to, id: g.id, until, free: true, renewed: (covered[to] || 0) > until }); });
  return due.map((d) => ({ ...d, kind: stage((d.until - nowSec) / DAY) })).filter((d) => d.kind && !d.renewed)
    .map((d) => ({ key: `kit:${d.id}:${d.kind}`, kind: `toolkit: ${d.kind === 'end' ? 'ended' : `ends in ${d.kind} days`}`, to: d.to, ...toolkitEnding({ kind: d.kind, until: d.until, free: d.free }) }));
}

/** In the first week after a quarter ends, to people who turned the reminder on. The key holds a one-way code, not the address. */
export function dueQuarterly({ accounts = [], nowSec }) {
  const d = new Date(nowSec * 1000), m = d.getUTCMonth(); if (m % 3 || d.getUTCDate() < 2 || d.getUTCDate() > 8) return [];
  const y = m ? d.getUTCFullYear() : d.getUTCFullYear() - 1, q = m ? m / 3 : 4, quarter = `Q${q} ${y}`;
  return accounts.filter((a) => a.remind_quarterly).map((a) => ({ key: `quarter:${y}q${q}:${crypto.createHash('sha256').update(`quarter:${a.email}`).digest('hex').slice(0, 24)}`, kind: 'quarterly reminder', to: a.email, ...quarterReminder({ quarter, january: q === 4 }) }));
}
