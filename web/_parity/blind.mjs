// Billing files made up with a known truth: one to five more columns of money, or more rows, in any order, under names we know, names we don't and nonsense.
// A clerk answers every question by that truth. What must never happen: a wrong fee called wrong by another sum than the real one, a right fee called wrong,
// "all match" over a planted error, or money taken that nothing explains without a word. A heading may add a question, but never change a given answer's result.
// Used by check_feeblind.mjs.
import { createRequire } from "node:module";
const require = createRequire(import.meta.url), F = require("../feecheck.js"), P = require("../proof.js");
const S = { name: "Standard", method: "tiered", tiers: [{ upTo: 1e6, rate: 0.01 }, { upTo: 3e6, rate: 0.008 }, { upTo: Infinity, rate: 0.006 }] };
const base = { ppy: 4, days: "period", from: "2026-07-01", to: "2026-09-30", households: true, schedules: [S], minimum: 0, tolerance: 1, basis: "end" }, when = { from: Date.parse(base.from), to: Date.parse(base.to) };
export const r2 = (x) => Math.round((x + (x < 0 ? -1e-9 : 1e-9)) * 100) / 100, due = (v) => { let lo = 0, f = 0; for (const t of S.tiers) { f += Math.max(0, Math.min(v, t.upTo) - lo) * t.rate; lo = t.upTo; } return r2(f / 4); };
export const random = (seed) => { let s = seed >>> 0 || 1; const r = () => { s ^= s << 13; s >>>= 0; s ^= s >>> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; }; r(); r(); return r; };

const NAMES = {
  fee: ["Advisory Fee", "Management Fee", "Fee", "Asset Management Fee", "Asset-Based Fee", "Fee on Assets", "Investment Consulting Fee", "Service Fee", "Retainer Fee", "Wealth Planning Fee", "Platform Fee", "Calculated Fee", "Quarterly Fee", "Base Fee", "Q3 Fee", "Charge"],
  aside: ["Financial Planning Fee", "Other Fees", "Trustee Fee", "Trust Fee", "Account Fee", "Concierge Fee", "Legal Fee", "Sales Tax", "GST", "Referral Fee", "Alternatives Fee", "Document Fee", "Membership Fee", "Coaching Fee", "Platform Fee", "Technology", "Late Charge", "Bookkeeping"],
  past: ["Prior Period Adjustment", "Q2 True-up", "Carry Forward", "Adjustment", "Correction", "Balance Forward", "Other", "Misc Adjustment", "Past Due", "Retro"],
  back: ["Prior Period Credit", "Credit", "Refund", "Credits", "Fee Reversal", "Goodwill Credit", "Rebate"],
  total: ["Total Fee", "Total Due", "Net Fee", "Total", "Amount Billed", "Invoice Total", "Net Due", "Billed Fee"],
  taken: ["Amount Debited", "Amount Collected", "Amount Paid", "Debit", "Total Debit", "Collected"],
  none: ["Number of Meetings", "Household Members", "Service Hours", "Tenure"],
  odd: ["Column7", "Zeta", "Amt 2", "Xfer", "Blue", "FLD_19", "Kappa", "Pos 4", "QQ", "Omega", "Tango", "V3", "Lima", "Echo", "Delta1"],
};
/** One file. x.cols = [{h, kind, v}], x.N = the advisory fee really billed, x.e = the planted error, x.gap = money taken that nothing explains. */
export function make(seed) {
  const r = random(seed), pick = (l) => l[Math.floor(r() * l.length)], n = 5 + Math.floor(r() * 9), V = Array.from({ length: n }, () => r2(60000 + Math.pow(r(), 2.5) * 4e6)), id = V.map((_, i) => String(41000001 + i)), e = V.map(() => 0), gap = V.map(() => 0);
  if (r() < 0.6) for (let k = 1 + Math.floor(r() * 2); k; k--) e[Math.floor(r() * n)] = r2((r() < 0.7 ? 1 : -1) * (20 + r() * 300)); const N = V.map((v, i) => Math.max(5, r2(due(v) + e[i]))); N.forEach((x, i) => (e[i] = r2(x - due(V[i]))));
  const many = 1 + Math.floor(r() * 4), cols = [], amount = () => pick([150, 250, 300, r2(20 + r() * 400), r2(20 + r() * 400)]), fill = (share, sign) => N.map((x, i) => (r() < share ? r2(sign(i) * amount()) : 0)), rows = r() < 0.18;
  for (let k = 0; k < many; k++) { const t = r(), share = pick([0.15, 0.3, 0.5, 0.9, 1]); if (t < 0.4) cols.push({ kind: "aside", s: 1, v: fill(share, () => 1) }); else if (t < 0.7) cols.push({ kind: "past", s: 1, v: fill(Math.min(share, 0.5), () => (r() < 0.5 ? 1 : -1)) }); else if (t < 0.9) cols.push({ kind: "back", s: r() < 0.5 ? -1 : 1, v: fill(Math.min(share, 0.5), () => 1) }); else cols.push({ kind: "none", s: 0, v: N.map(() => 1 + Math.floor(r() * 9)) }); }
  cols.forEach((c) => { if (c.kind === "back" && c.s === 1) c.v = c.v.map((x) => -x || 0); }); const all = N.map((x, i) => r2(x + cols.reduce((s, c) => s + c.s * c.v[i], 0))), style = r(), total = style < 0.6, hid = style >= 0.6 && style < 0.75, real = cols.filter((c) => c.s);
  // the fee itself is a column of its own, or only the total is there, with what else is in it beside it
  const inside = hid && real.some((c) => c.v.some(Boolean)); if (inside) cols.push({ kind: "total", s: 0, v: all, main: true }); else { cols.push({ kind: "fee", s: 0, v: N, main: true }); if (total && real.length) cols.push({ kind: "total", s: 0, v: all, sum: true }); }
  if (r() < 0.35) { if (r() < 0.6) { const i = Math.floor(r() * n); gap[i] = r2((r() < 0.8 ? 1 : -1) * (15 + r() * 200)); } cols.push({ kind: "taken", s: 0, v: all.map((x, i) => r2(x + gap[i])) }); }
  // a planted error hidden by something else: what was overcharged is given back under another heading
  for (let i = cols.length - 1; i > 0; i--) { const j = Math.floor(r() * (i + 1)); [cols[i], cols[j]] = [cols[j], cols[i]]; } const used = {}; cols.forEach((c) => { let h; for (let i = 0; i < 40; i++) { h = pick(r() < 0.25 ? NAMES.odd : NAMES[c.kind]); if (!used[h]) break; } while (used[h]) h += " B"; used[h] = 1; c.h = h; });
  const kinds = rows ? pick([[["Advisory Fee", "Financial Planning"]], [["Management fee", "Prior quarter credit"]], [["Zeta", "Blue"]], [["Fee", "Retainer"]]])[0] : null, second = rows ? N.map(() => (r() < 0.4 ? r2((kinds[1].includes("credit") ? -1 : 1) * amount()) : 0)) : null;
  return { seed, V, id, e, N, cols, gap, inside, kinds, second, tell: rows && r() < 0.85 };
}
const line = (l) => l.map((x) => (/[",]/.test(String(x)) ? `"${x}"` : x)).join(",");
/** The file as text. bare = nonsense for every heading of money. */
export function text(x, bare) { const H = x.cols.map((c, i) => (bare ? "Zq" + String.fromCharCode(65 + i) + i : c.h)), L = [line(["Account Number", ...(x.kinds && x.tell ? ["Line"] : []), "Market Value", ...H])]; x.id.forEach((id, i) => { L.push(line([id, ...(x.kinds && x.tell ? [x.kinds[0]] : []), x.V[i], ...x.cols.map((c) => c.v[i])])); if (x.kinds && x.second[i]) L.push(line([id, ...(x.tell ? [x.kinds[1]] : []), x.V[i], ...x.cols.map((c) => (c.main ? x.second[i] : c.kind === "total" || c.kind === "taken" ? x.second[i] : 0))])); }); return { csv: L.join("\n") + "\n", H }; }
/** What an honest clerk says: by the truth, never by the heading. null = no answer is true. */
function honest(x, H, q, l) {
  const has = (v) => q.opts.some((o) => o[0] === v), col = (j) => x.cols[H.indexOf(l.find((c) => c.j === j)?.name)], same = (a, b) => a && b && a.v.every((y, i) => Math.abs(Math.abs(y) - Math.abs(b.v[i])) < 0.011), main = x.cols.find((c) => c.main);
  if (q.id === "fee") { const o = q.opts.find((o) => o[0] !== "some" && same(col(+o[0].slice(1)), main)); return o ? o[0] : null; }
  if (q.id === "rows") return x.tell ? "only:" + x.kinds[0].toLowerCase() : "no"; const c = col(q.cols[0]), plus = c.v.every((y) => y >= 0), tell = (l) => l.find(has) || null;
  if (c.kind === "none") return tell(["none"]); if (c.kind === "total" || c.kind === "taken") return tell(["paid"]); if (c.kind === "fee") return null; return x.inside ? tell(c.s === -1 && plus ? ["back"] : ["in", "back"]) : tell(c.s === -1 && plus ? ["gone"] : ["apart", "gone"]); }
export function judge(x, bare, again) {
  const { csv, H } = text(x, bare), out = { asked: [], likely: 0, csv }; let l, g; try { g = F.billing(csv, null, "end", null, when); } catch (e) { if (!(e instanceof P.ProofError)) throw e; if (!e.grid) return { ...out, stop: e.message }; g = e.grid; } l = again || F.columns(g);
  for (let i = 0; i < 20; i++) { const q = (l.quiz || []).find((q) => !q.v); if (!q) break; const v = honest(x, H, q, l); out.asked.push(q.ask); if (v === q.likely) out.likely++; if (v == null) return { ...out, none: q.ask + " " + q.opts.map((o) => o.join("=")).join(" | ") }; l = F.reply(l, q.id, v); }
  const un = F.unsaid(l); if (un) return { ...out, stop: un }; try { out.r = F.check({ ...base, billing: csv, maps: { billing: F.mapOf(l) } }); } catch (e) { if (!(e instanceof P.ProofError)) throw e; return { ...out, stop: e.message }; } out.l = l; if (!out.r.partAsks.length || again) return out;
  // the questions beside the result: what a column next to the fee is for
  for (const q of out.r.partAsks) { out.asked.push("What is " + q.head + " for?"); l = F.choose(l, l.find((c) => c.name === q.head).j, "aside"); } const z = judge(x, bare, l); return { ...z, asked: out.asked, likely: out.likely }; }
/** What is wrong with the result, or "". */
export function wrong(x, z) {
  if (z.stop) return x.kinds && !x.tell && /tells the rows of one account apart/.test(z.stop) ? "" : "stopped: " + z.stop; if (z.none) return "no true answer: " + z.none; const r = z.r, want = x.id.map((id, i) => [id, x.e[i]]).filter((q) => Math.abs(q[1]) > 1.001), got = r.bad.map((q) => [q.id, r2(q.diff)]), B = Object.fromEntries(got), W = Object.fromEntries(want);
  for (const [id, d] of want) if (B[id] == null) { if (!r.loose.some((q) => q.id === id && !/^(gap|short)$/.test(q.cause))) return `missed ${id} ${d}`; } else if (Math.abs(B[id] - d) > 0.02) return `wrong sum ${id}: ${B[id]}, not ${d}`; for (const [id, d] of got) if (W[id] == null && !(Math.abs(d) < 1.02)) return `false letter ${id} ${d}`;
  const taken = x.cols.some((c) => c.kind === "taken"); if (taken) { const G = Object.fromEntries(r.gaps.map((q) => [q.id, q.gap])); for (let i = 0; i < x.id.length; i++) if (Math.abs((G[x.id[i]] || 0) - x.gap[i]) > 0.02) return `difference ${x.id[i]}: ${G[x.id[i]]}, not ${x.gap[i]}`; }
  if (/All \d+ fees? match/.test(F.body(r, { firm: "", prepared: "2026-10-01", files: [] })) && (want.length || x.gap.some(Boolean) && taken)) return "says all match"; return ""; }
