// Unit tests for the pure helpers in web/auth.js (hash parsing, session/expiry math, entitlement
// gating) — the browser-agnostic logic that decides whether Pro is on. Network calls (sendLink,
// verifyCode, getEntitlement) are thin fetch wrappers exercised by the deployed app, not here.
// Run: node --test web/_parity/check_auth.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { parseAuthHash, sessionFromTokens, isSessionExpired, decodeJwtPayload, gate } = require("../auth.js");

function b64url(obj) {
  return Buffer.from(JSON.stringify(obj)).toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
// A syntactically valid (unsigned-for-test) JWT carrying email + exp.
function jwt(payload) {
  return `${b64url({ alg: "HS256", typ: "JWT" })}.${b64url(payload)}.sig`;
}

test("parseAuthHash: extracts tokens from a magic-link fragment", () => {
  const out = parseAuthHash("#access_token=AAA&refresh_token=RRR&expires_in=3600&token_type=bearer&type=magiclink");
  assert.equal(out.access_token, "AAA");
  assert.equal(out.refresh_token, "RRR");
  assert.equal(out.expires_in, "3600");
});

test("parseAuthHash: surfaces an error fragment", () => {
  const out = parseAuthHash("#error=access_denied&error_description=Email+link+is+invalid+or+has+expired");
  assert.equal(out.error, "access_denied");
  assert.match(out.error_description, /invalid or has expired/);
});

test("parseAuthHash: returns null when there is no auth payload", () => {
  assert.equal(parseAuthHash(""), null);
  assert.equal(parseAuthHash("#"), null);
  assert.equal(parseAuthHash("#section=pricing"), null);
});

test("decodeJwtPayload: decodes the claims; tolerant of junk", () => {
  const p = decodeJwtPayload(jwt({ email: "quant@fund.com", exp: 111 }));
  assert.equal(p.email, "quant@fund.com");
  assert.equal(p.exp, 111);
  assert.deepEqual(decodeJwtPayload("not-a-jwt"), {});
  assert.deepEqual(decodeJwtPayload(null), {});
});

test("sessionFromTokens: derives expires_at from expires_in and email from the JWT", () => {
  const now = 1_000_000;
  const s = sessionFromTokens({ access_token: jwt({ email: "a@b.com" }), refresh_token: "R", expires_in: 3600 }, now);
  assert.equal(s.expires_at, now + 3600);
  assert.equal(s.email, "a@b.com");
  assert.equal(s.refresh_token, "R");
});

test("sessionFromTokens: prefers an explicit expires_at, then the JWT exp", () => {
  const now = 500;
  assert.equal(sessionFromTokens({ access_token: jwt({}), expires_at: 4242 }, now).expires_at, 4242);
  assert.equal(sessionFromTokens({ access_token: jwt({ exp: 777 }) }, now).expires_at, 777);
  assert.equal(sessionFromTokens({ access_token: "" }, now), null);
});

test("isSessionExpired: honors the clock and the skew window", () => {
  assert.equal(isSessionExpired(null), true);
  assert.equal(isSessionExpired({ access_token: "x" }), false); // unknown expiry → server decides
  assert.equal(isSessionExpired({ access_token: "x", expires_at: 1000 }, 900), false);
  assert.equal(isSessionExpired({ access_token: "x", expires_at: 1000 }, 980, 30), true); // inside 30s skew
  assert.equal(isSessionExpired({ access_token: "x", expires_at: 1000 }, 1200), true);
});

test("gate: Pro only when the server says so; free otherwise", () => {
  assert.deepEqual(gate(null), { pro: false, plan: "free", status: null, email: null });
  const g = gate({ pro: true, plan: "pro", status: "active", email: "a@b.com" });
  assert.equal(g.pro, true);
  assert.equal(g.plan, "pro");
  assert.equal(g.email, "a@b.com");
  assert.equal(gate({ pro: false, plan: "free" }).pro, false);
});

// ---- outages: "we can't check" must never turn into "free plan", "no reports" or a sign-out ----
const { OGAuth } = require("../auth.js");
function browser({ session, respond }) {
  const mem = { "og-session": session ? JSON.stringify(session) : null };
  globalThis.localStorage = { getItem: (k) => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; }, removeItem: (k) => { delete mem[k]; } };
  globalThis.fetch = async (url) => { const r = respond(String(url)); if (r === "offline") throw new TypeError("Failed to fetch"); return { ok: r[0] < 400, status: r[0], json: async () => r[1] || {} }; };
  return mem;
}
const live = { access_token: "a", refresh_token: "r", expires_at: Math.floor(Date.now() / 1000) + 3600, email: "m@fund.com" };
const stale = { ...live, expires_at: 1 };

test("a server outage is reported as unavailable, not as the free plan", async () => {
  for (const r of [[503], [500], "offline"]) {
    browser({ session: live, respond: () => r });
    const g = await OGAuth.getEntitlement();
    assert.equal(g.unavailable, true, String(r)); assert.equal(g.pro, false);
  }
  browser({ session: live, respond: () => [200, { pro: false, plan: "free" }] });
  assert.ok(!(await OGAuth.getEntitlement()).unavailable);
});

test("only a real refusal signs the customer out when a session renews", async () => {
  for (const r of [[503], [429], "offline"]) {
    const mem = browser({ session: stale, respond: () => r });
    assert.equal((await OGAuth.getEntitlement()).unavailable, true, String(r));
    assert.ok(mem["og-session"], `${r}: session must survive`);
  }
  const mem = browser({ session: stale, respond: () => [400, { error: "invalid_grant" }] });
  assert.ok(!(await OGAuth.getEntitlement()).unavailable);
  assert.ok(!mem["og-session"]);
});

test("the issued-reports list fails loudly instead of looking empty", async () => {
  browser({ session: live, respond: () => [503] });
  await assert.rejects(() => OGAuth.attestList());
  browser({ session: live, respond: () => [200, { attestations: [] }] });
  assert.deepEqual(await OGAuth.attestList(), []);
});

test("signing out, anywhere, clears what the next person must not see; the code that names nobody stays", async () => {
  const mem = browser({ session: live, respond: () => [200] }), code = "a".repeat(64); Object.assign(mem, { "og-history": "[1]", "og-pay-email": "ann@fund.com", "og-intent-checkout": "{}", "og-theme": "dark" }); OGAuth.keepDevice(code);
  await OGAuth.signOut(); assert.deepEqual(Object.keys(mem).filter((k) => mem[k]).sort(), ["og-devices", "og-theme"]); assert.ok(!JSON.stringify(mem).includes("fund.com"));
  for (const x of [null, "x", { a: 1 }, "<b>"]) OGAuth.keepDevice(x); assert.deepEqual(OGAuth.devices(), [code]); for (let i = 0; i < 9; i++) OGAuth.keepDevice(String(i).repeat(64)); assert.equal(OGAuth.devices().length, 5); OGAuth.forgetDevice("8".repeat(64)); assert.equal(OGAuth.devices().length, 4); mem["og-devices"] = "{bad"; assert.deepEqual(OGAuth.devices(), []);
});

test("saved history: a list that can't be read is an error, not an empty list; a failed save or erase says so", async () => {
  for (const r of [[503, { error: "x" }], [502], "offline"]) { browser({ session: live, respond: () => r }); await assert.rejects(OGAuth.historyList(), String(r)); assert.equal(await OGAuth.historyClear(), false); assert.equal(await OGAuth.historySave({}), false); }
  browser({ session: live, respond: () => [200, { history: [], cleared: true }] }); assert.deepEqual(await OGAuth.historyList(), []); assert.equal(await OGAuth.historyClear(), true);
});

test("asking for a sign-in email sends this browser's codes, and says what to do when one is already in the inbox", async () => {
  let sent; const go = async (r, code) => { browser({ session: null, respond: () => r }); const f = globalThis.fetch; globalThis.fetch = (u, o) => { sent = JSON.parse(o.body); return f(u, o); }; if (code) OGAuth.keepDevice(code); return OGAuth.sendLink("m@fund.com", "account"); };
  assert.deepEqual(await go([200, { sent: true, code: true }], "b".repeat(64)), { code: true }); assert.deepEqual(sent, { email: "m@fund.com", page: "account", devices: ["b".repeat(64)] }); await go([200]); assert.deepEqual(sent, { email: "m@fund.com", page: "account" });
  const r = await go([200, { sent: false, code: true, recent: true, minutes: 7 }]); assert.equal(r.code, true); assert.match(r.note, /already emailed a code to m@fund\.com.*Use the newest one.*in 7 minutes\.$/); await assert.rejects(go([429, { error: "busy" }]), /write to support@/); await assert.rejects(go([429, { error: "rate limit" }]), /^Error: rate limit$/);
});

test("the app: history belongs to one address, and what it prints is escaped", async () => {
  const { readFileSync } = await import("node:fs"), h = readFileSync(new URL("../index.html", import.meta.url), "utf8"), part = h.slice(h.indexOf("  // The copy says whose it is"), h.indexOf("  function saveHistory(res){")), draw = h.slice(h.indexOf("  function renderHistoryRows(h, unread){"), h.indexOf("  $('clearHist')"));
  let who = "ann@firm.com"; const mem = { "og-history": '[{"verdict":"LIKELY_REAL"}]' }, el = {}, env = { localStorage: { getItem: (k) => mem[k] ?? null, setItem: (k, v) => { mem[k] = v; } }, window: { OGAuth: 1 }, OGAuth: { currentEmail: () => who }, $: () => el };
  const make = new Function("localStorage", "window", "OGAuth", "$", "fmt", "esc", "pctOf", `${part};${draw};return {cacheHist,readCache,renderHistoryRows}`), A = make(env.localStorage, env.window, env.OGAuth, env.$, String, (s) => String(s).replace(/</g, "&lt;"), String);
  assert.deepEqual(A.readCache(), []);                                  // a copy from before we wrote down whose it is
  A.cacheHist([{ verdict: "LIKELY_REAL" }]); assert.equal(A.readCache().length, 1); who = "Bob@other.com"; assert.deepEqual(A.readCache(), []);
  A.renderHistoryRows([{ verdict: "<img src=x onerror=1>", n_periods: "<b>", n_trials: "<i>" }]); assert.doesNotMatch(el.innerHTML, /<img|<b>|<i>/); A.renderHistoryRows([], true); assert.doesNotMatch(el.innerHTML, /No audits yet/);
});

test("an expired sign-in link is remembered so the page can explain it", () => {
  browser({ session: null, respond: () => [200] });
  globalThis.history = { replaceState() {} };
  globalThis.location = { hash: "#error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid", pathname: "/web/", search: "" };
  assert.equal(OGAuth.handleRedirect(), false);
  assert.equal(OGAuth.linkError, "otp_expired");
});

test("opening the emailed link spends nothing and hides the token; the button spends it", async () => {
  const calls = [], T = "a1b2c3d4e5f6a1b2c3d4e5f6";
  const mem = browser({ session: null, respond: (u) => { calls.push(u); return [200, { access_token: jwt({ email: "m@fund.com" }), refresh_token: "r", expires_in: 3600 }]; } });
  const ss = {}; globalThis.sessionStorage = { getItem: (k) => ss[k] ?? null, setItem: (k, v) => { ss[k] = v; }, removeItem: (k) => { delete ss[k]; } };
  let url = null; globalThis.history = { replaceState: (a, b, u) => { url = u; } };
  globalThis.location = { hash: `#signin=${T}`, pathname: "/web/", search: "" };
  assert.equal(OGAuth.handleRedirect(), false);
  assert.equal(OGAuth.takeLink(), T);
  assert.equal(url, "/web/"); assert.equal(calls.length, 0);
  await OGAuth.verifyLink(T);
  assert.equal(calls.length, 2); assert.match(calls[1], /\/api\/account$/);       // the second tells our server, so a first sign-in gets its welcome email
  assert.ok(mem["og-session"]); assert.equal(ss["og-link"], undefined);
  globalThis.location = { hash: "#signin=<script>", pathname: "/web/", search: "" };
  assert.equal(OGAuth.takeLink(), null);
});

test("sign-in email: falls back to the provider if ours fails, never on a rate limit; a refusal differs from an outage", async () => {
  const run = async (ours) => { const calls = []; browser({ session: null, respond: (u) => { calls.push(u); return u.includes("/api/signin") ? ours : [200]; } }); try { return [await OGAuth.sendLink("m@fund.com"), calls.length]; } catch (e) { return [e.message, calls.length]; } };
  assert.deepEqual(await run([200]), [{ code: true }, 1]);
  for (const down of [[502], [503], [404], "offline"]) assert.deepEqual(await run(down), [{ code: false }, 2], String(down));
  assert.deepEqual(await run([429]), ["rate limit", 1]);
  for (const [r, refused] of [[[403], true], [[500], false], [[429], false]]) { browser({ session: null, respond: () => r }); await assert.rejects(OGAuth.verifyCode("m@fund.com", "123 456"), (e) => e.refused === refused); }
});
