// What vercel.json does with an address, for the mock site and the tests. In Vercel's order: redirects, then real files, then rewrites.
/** A `source` from vercel.json (":name", ":name(a|b)", ":name*", "(.*)") as a pattern, with the names of its parts. */
export function pattern(source) {
  const names = []; let re = '', i = 0;
  while (i < source.length) {
    const m = /^(\/?):([a-zA-Z]+)(\((?:\\.|[^()\\]|\((?:\\.|[^()\\])*\))*\))?(\*)?/.exec(source.slice(i)), g = !m && /^\((?:\\.|[^()\\]|\((?:\\.|[^()\\])*\))*\)/.exec(source.slice(i));
    if (m) { names.push(m[2]); re += m[4] ? `(?:${m[1]}([^/]+(?:/[^/]+)*))?` : `${m[1]}${m[3] || '([^/]+?)'}`; i += m[0].length; }
    else if (g) { names.push(String(names.length + 1)); re += g[0]; i += g[0].length; }
    else re += source[i++].replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  }
  return { re: new RegExp(`^${re}$`), names };
}
const onHost = (l, host) => (l || []).every((c) => c.type === 'host' && new RegExp(`^(?:${c.value})$`).test(host));
/** Does this rule apply here? -> the parts of the address, or null */
export function match(rule, host, path) {
  if (rule.has && !onHost(rule.has, host) || rule.missing && onHost(rule.missing, host)) return null;
  const { re, names } = pattern(rule.source), m = re.exec(path); return m && Object.fromEntries(names.map((n, i) => [n, m[i + 1] || '']));
}
const fill = (to, parts) => to.replace(/:([a-zA-Z]+)\*?(?!\/\/)/g, (all, n) => (n in parts ? parts[n] : all));
/** -> { redirect, permanent } | { file } | { api } | { missing: true }. `isFile(path)` says whether the project has that file. */
export function route(v, host, path, isFile) {
  for (const r of v.redirects) { const p = match(r, host, path); if (p) return { redirect: fill(r.destination, p), permanent: r.permanent }; }
  const at = (p) => (p.startsWith('/api/') ? { api: p } : isFile(p) ? { file: p } : isFile(`${p.replace(/\/$/, '')}/index.html`) ? { file: `${p.replace(/\/$/, '')}/index.html` } : null), real = at(path); if (real) return real;
  for (const r of v.rewrites) { const p = match(r, host, path); if (p) return at(fill(r.destination, p)) || { missing: true }; }
  return { missing: true };
}
export const headersFor = (v, host, path) => Object.assign({}, ...v.headers.filter((h) => match(h, host, path)).map((h) => Object.fromEntries(h.headers.map((x) => [x.key, x.value]))));
