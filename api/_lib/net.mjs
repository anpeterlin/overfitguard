// Every call we make to another company's server has a time limit, so one that hangs can't take a request down with it.
export const LIMIT_MS = 9000;
/** The database's front door now and then refuses a good key (401) or is away (502 to 504) for a moment: twice on December 27,
 *  2026. So ask once more. A refused call did nothing, so any call may be repeated after a 401; after the others, only a read. */
export async function timedFetch(url, init = {}) {
  const go = () => globalThis.fetch(url, { signal: AbortSignal.timeout(LIMIT_MS), ...init }), r = await go(), read = !init.method || init.method === 'GET';
  if (!/^https:\/\/[^/]+\.supabase\.co\//.test(String(url)) || !(r.status === 401 || read && r.status >= 502 && r.status <= 504)) return r;
  await new Promise((ok) => setTimeout(ok, 300)); return go();
}
