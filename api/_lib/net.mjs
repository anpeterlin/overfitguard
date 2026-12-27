// Every call we make to another company's server has a time limit, so one that hangs can't take a request down with it.
export const LIMIT_MS = 9000;
export const timedFetch = (url, init = {}) => globalThis.fetch(url, { signal: AbortSignal.timeout(LIMIT_MS), ...init });
