// The audit page with a file in it, driven as a person would: add the file, answer what it asks, read what it shows, issue the report. The page and the
// server code are the real ones. For check_worldreturns.mjs, check_audit9.mjs and check_audit10.mjs.
import { createRequire } from "node:module";
import crypto from "node:crypto";
import { open } from "./page.mjs";
import attest from "../../api/attest.mjs";
import { MemoryAttestationStore } from "../../api/_lib/attest.mjs";

const XLSX = createRequire(import.meta.url)("../vendor/xlsx.full.min.js"), key = crypto.generateKeyPairSync("ed25519").privateKey, WHO = "pat@firm.com";
const store = { create: async (r) => r, listByEmail: async () => [] }, deps = { env: {}, store, entitlements: { get: async () => ({ pro: true }) }, verify: async () => ({ email: WHO }), signer: { privateKey: key, keyId: "k1" }, requestTimestamp: async () => null };
async function call(req) { let status = 200, body; const res = { setHeader() {}, status(c) { status = c; return res; }, json(b) { body = b; return res; } }; await attest(req, res, deps); return [status, body]; }
const flat = (s) => String(s || "").replace(/\s+/g, " ").trim();

export async function auditPage() {
  const seen = {}, w = open("/web/", { session: { access_token: "t", refresh_token: "r", expires_at: 4e9, user: { email: WHO } }, api: async (path, x) => (/^\/api\/attest$/.test(path) ? ((x.method || "GET") === "GET" ? [200, { attestations: [] }] : ((seen.sent = JSON.parse(x.body)), call({ method: "POST", headers: { authorization: "Bearer t" }, body: seen.sent }))) : /entitlement/.test(path) ? [200, { pro: true, plan: "pro", status: "active", email: WHO }] : [200, {}]) });
  await w.settle(); w.XLSX = XLSX;
  w.FileReader = class { readAsArrayBuffer(f) { this.onload({ target: { result: Uint8Array.from(f.bytes).buffer } }); } };
  const validate = w.OverfitGuard.validate, judged = w.OGIngest.judged; let first = null, read = null;
  w.OverfitGuard.validate = (v, o) => { first = first || { v: [...v], o }; return validate(v, o); }; w.OGIngest.judged = (r, v) => (read = judged(r, v));
  const on = (id) => { for (let e = w.$(id); e && e.style; e = e.parentNode) if (e.style.display === "none") return false; return !!w.$(id); }, say = (id) => (on(id) ? flat(w.$(id).textContent) : "");
  /** `answer`: ({ kind, text, options: [{ id, text }] }) -> the id of the option, or null to stop. -> what the page asked, showed and signed. */
  return { w, async go(name, bytes, answer, { trials = 1, issue = true } = {}) {
    w.$("clear").click(); w.$("freq").value = ""; w.$("trials").value = String(trials); w.$("unusedNote").style.display = w.$("readNote").style.display = w.$("reportWhy").style.display = "none"; first = read = null; delete seen.sent;
    w.$("file").files = [{ name, bytes: typeof bytes === "string" ? Buffer.from(bytes, "utf8") : bytes }]; w.$("file").fire("change"); const out = { asked: [], err: say("err") };
    if (!out.err) w.$("run").click();
    for (let i = 0; i < 9 && on("inputNotice"); i++) {
      const n = w.$("inputNotice"), radios = n.querySelectorAll("label"), go = n.querySelectorAll("button"), text = flat(n.textContent), pick = go.filter((b) => /^notice(Sheet|Name|Column|When)$/.test(b.id))[0];
      const q = { kind: pick ? pick.id.slice(6).toLowerCase() : "form", text, options: pick ? radios.map((l) => ({ id: l.querySelector("input").at.value, text: flat(l.textContent), name: flat(l.querySelector("b").textContent) })) : go.map((b) => ({ id: b.id || b.at["data-unit"], text: flat(b.textContent) })) };
      const a = await answer(q); out.asked.push({ ...q, answer: a }); if (a == null) { out.stopped = true; break; }
      const lost = n.innerHTML; if (pick) { radios.forEach((l) => { const x = l.querySelector("input"); x.checked = x.at.value === String(a); }); pick.click(); } else go.filter((b) => (b.id || b.at["data-unit"]) === a)[0].click();
      if (on("inputNotice") && w.$("inputNotice").innerHTML === lost) { out.stuck = true; break; }
    }
    out.err = say("err"); out.shown = on("result") && !on("inputNotice"); out.values = out.shown && first ? first.v : null; out.freq = +w.$("freq").value || null;
    out.days = out.shown && read && read.days ? read.days.map((d) => new Date(d).toISOString().slice(0, 10)) : null; if (!out.shown) return out;
    Object.assign(out, { verdict: say("verdict"), read: say("readNote"), unused: say("unusedNote"), notes: w.$("notes").children.map((x) => flat(x.textContent)) });
    const flows = ["flowsUnit", "flowsNone"].filter((id) => on(id) && !/Take back/.test(w.$(id).textContent)); if (flows.length) { const a = await answer({ kind: "flows", text: say("reportWhyText"), options: flows.map((id) => ({ id, text: flat(w.$(id).textContent) })) }); if (a) w.$(a).click(); }
    out.why = say("reportWhyText"); if (!issue || !on("issueReport")) return out;
    w.$("issueReport").click(); await w.settle(3); if (!w.$("attestOut").textContent) await w.settle(20);
    out.sent = seen.sent; const r = w.saved; out.banner = say("topBanner"); out.signed = seen.sent ? (await call({ method: "POST", headers: { authorization: "Bearer t" }, body: seen.sent }))[1] : null; return out;
  } };
}
