// Any address on Obeloro that has no page (the last rewrite for that host in vercel.json). A file can't be served with status 404, so this does it.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const PLAIN = '<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Page not found | Obeloro</title><h1>Page not found</h1><p><a href="/">Go to the Obeloro front page</a></p></html>';
export default function handler(req, res, deps = {}) {
  let page = PLAIN; try { page = readFileSync(join(deps.root || process.cwd(), 'obeloro/404.html'), 'utf8'); } catch { /* the plain one will do */ }
  res.setHeader('Content-Type', 'text/html; charset=utf-8'); res.setHeader('Cache-Control', 'no-store');
  return res.status(404).send(page);
}
