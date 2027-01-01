// One company, two sites. OverfitGuard has the strategy tools, Obeloro the fee tools. They share this code, the accounts and the records.
// Which site is asking comes from the address of the request, and only ever picks one of these two: nothing else in a request reaches an email or a link.
export const BRANDS = {
  overfitguard: { key: 'overfitguard', name: 'OverfitGuard', site: 'https://www.overfitguard.com', plan: 'support_file', product: 'Adviser toolkit', areas: ['strategy'], color: '#8f5609', from: 'OverfitGuard <noreply@overfitguard.com>' },
  obeloro: { key: 'obeloro', name: 'Obeloro', site: 'https://www.obeloro.com', plan: 'obeloro', product: 'Obeloro toolkit', areas: ['fees'], color: '#76560f', from: 'Obeloro <noreply@overfitguard.com>' },
};
export const brandNamed = (key) => BRANDS[key] || BRANDS.overfitguard;
const HOST = /^(?:(?:www\.)?obeloro\.com|[a-z0-9-]*obeloro[a-z0-9-]*\.vercel\.app)(?::\d{1,5})?$/;      // the same hosts as in vercel.json
export const isObeloroHost = (host) => HOST.test(String(host || '').trim().toLowerCase());
export const brandOf = (req) => (isObeloroHost(req?.headers?.host) ? BRANDS.obeloro : BRANDS.overfitguard);

/** The switch. Until it is on, Obeloro sells nothing, and an OverfitGuard toolkit covers the fee tools too. */
export const isOpen = (env) => env?.OBELORO_OPEN === 'true';
/** What this site's own purchase is good for. */
export const areasOf = (brand, env) => (brand.key === 'overfitguard' && !isOpen(env) ? ['strategy', 'fees'] : brand.areas);
/** The product a Stripe object was sold as, or null when it isn't a toolkit. */
export const toolkitBrand = (metadata) => Object.values(BRANDS).find((b) => b.plan === metadata?.plan) || null;
/** What one sale covers. The server stamps `covers` on a toolkit sold after the switch; one sold before has no stamp, and covers both sites until it ends. */
export const coversOf = (metadata) => (metadata?.plan === 'obeloro' ? ['fees'] : metadata?.covers === 'strategy' ? ['strategy'] : ['strategy', 'fees']);

// Free access has no column for the product, so it is the first word of the owner's note: "[obeloro] trial". Without one it covers both.
const MARK = /^\[(obeloro|overfitguard)\] ?/;
export const grantCovers = (note) => BRANDS[MARK.exec(note || '')?.[1]]?.areas || ['strategy', 'fees'];
export const grantNote = (note, key) => `${BRANDS[key] ? `[${key}] ` : ''}${String(note || '').replace(/^[[\]\s]+/, '')}`;
export const overlaps = (a, b) => a.some((x) => b.includes(x));
