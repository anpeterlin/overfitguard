// Where Stripe sends a buyer back to (checkout success/cancel, billing-portal return).
//
// The request's Origin header is attacker-controlled: anyone can POST /api/checkout (pay-first path
// is unauthenticated) with `Origin: https://evil.example` and get back a genuine Stripe Checkout URL
// for OverfitGuard that redirects the payer to evil.example after they pay. So the Origin is honored
// ONLY when it is one of our own hosts; anything else falls back to APP_URL, then production.
import { BRANDS, isObeloroHost } from './brand.mjs';

// Our own hosts: the apex + www production domains of both sites, this Vercel team's preview deployments, and a
// local dev server. Vercel embeds the team slug in every preview hostname, and only this team can
// create deployments under it.
const OWN_ORIGIN = [
  /^https:\/\/(www\.)?overfitguard\.com$/,
  /^https:\/\/(www\.)?obeloro\.com$/,
  /^http:\/\/(localhost|127\.0\.0\.1)(:\d{1,5})?$/,
];

// Anyone could name a Vercel project so that its address ends like ours, so the live site never accepts these.
const PREVIEW = /^https:\/\/[a-z0-9-]+-over-fit-guard\.vercel\.app$/;

export function isOwnOrigin(origin, env = {}) {
  if (typeof origin !== 'string') return false;
  const o = origin.trim().toLowerCase().replace(/\/+$/, '');
  return OWN_ORIGIN.some((re) => re.test(o)) || (env.VERCEL_ENV !== 'production' && PREVIEW.test(o));
}

/** brand: the site it has to be on. What was bought for one site never sends its buyer back to the other. */
export function baseUrlFrom(req, env = {}, brand = BRANDS.overfitguard) {
  const origin = req?.headers?.origin || req?.headers?.Origin, obeloro = brand.key === 'obeloro';
  if (isOwnOrigin(origin, env) && isObeloroHost(origin.trim().replace(/^https?:\/\/|\/+$/g, '')) === obeloro) return origin.trim().toLowerCase().replace(/\/+$/, '');
  if (!obeloro && env.APP_URL && /^https:\/\//.test(env.APP_URL)) return env.APP_URL.replace(/\/+$/, '');
  return brand.site;
}
