// POST /api/visit: add one to today's total for a page. Stores only totals by page and by the site people came from:
// no address, no browser, no person. Answers 204 whatever happens, so counting can never get in a visitor's way.
import { dbFrom } from './_lib/db.mjs';

export const config = { api: { bodyParser: { sizeLimit: '1kb' } } };
const HOST = /^[a-z0-9.-]{3,80}$/;
/** Pure: what we count, or null. Reports people open at /verify/<id> are one page, so no report is named. */
export function viewOf(b) {
  let page = typeof b?.page === 'string' ? b.page.toLowerCase() : ''; if (!/^\/[a-z0-9/._-]{0,79}$/.test(page)) return null;
  if (page.startsWith('/verify/')) page = '/verify'; page = page.replace(/\.html$/, '').replace(/(.)\/$/, '$1');
  if (page === '/admin' || page.startsWith('/api')) return null;
  const s = typeof b.source === 'string' ? b.source.toLowerCase().replace(/^www\./, '') : ''; return { page, source: HOST.test(s) && !/overfitguard\.com$/.test(s) ? s : '', first: b.first === true };
}
/** @param deps - test injection: { env, fetchImpl } */
export default async function handler(req, res, deps = {}) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'method not allowed' });
  let b = req.body; try { if (typeof b === 'string') b = JSON.parse(b); else if (Buffer.isBuffer(b)) b = JSON.parse(b.toString('utf8')); } catch { b = null; }
  const v = viewOf(b), db = dbFrom(deps.env || process.env, deps.fetchImpl);
  if (v && db) await db.rpc('count_view', { p_page: v.page, p_source: v.source, p_first: v.first }).catch((e) => console.error('[visit]', e && e.message));
  return res.status(204).end();
}
