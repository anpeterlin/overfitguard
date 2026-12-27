// The adviser pages as a person uses them: files added, buttons pressed, sign-in lost, a server that doesn't answer.
// Run: node --test web/_parity/check_pages.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { open, source } from "./page.mjs";
const TOOLS = ["/fee-billing", "/fee-check", "/fee-year", "/fact-sheet", "/track-record-check", "/proof"], soon = Math.floor(Date.now() / 1000) + 3600, PAT = { access_token: "a", refresh_token: "r", expires_at: soon, email: "pat@firm.com" };
/** Our server, with the answers a test wants to change. */
const server = (x = {}) => (p, q) => { const post = q.method === "POST"; if (/offer=1/.test(p)) return x.offer ? x.offer() : [200, { on_sale: true }]; if (p === "/api/seal" && post) return x.seal ? x.seal(q) : [200, { seal: { v: 1, id: "sf_1", sha256: JSON.parse(q.body).sha256, issued_at: "2026-12-27T01:00:00.000Z", key_id: "k1", scope: "s" }, signature: "x", timestamp: null, until: "2027-12-01" }]; if (p === "/api/seal") return x.mine ? x.mine() : [200, { purchases: [{ strategy: null, until: "2027-12-01" }] }]; return x.other ? x.other(p, q) : [200, {}]; };
const go = async (path, o = {}) => { const w = open(path, { ...o, api: o.api || server(o) }); await w.settle(); return w; };
const VALUES = "Account,Value\n1001,1000000\n1002,500000\n", FEES = "Account,Value,Fee\n1001,1000000,3000\n1002,500000,1250\n", many = (n, head, f) => head + "\n" + Array.from({ length: n }, (_, i) => f(2001 + i)).join("\n") + "\n";
const rate = (w, i = 0) => w.document.querySelectorAll("[data-r]")[i], upTo = (w, i = 0) => w.document.querySelectorAll("[data-u]")[i];
/** Fills in the form and works out the result. */
const bill = async (o = {}) => { const w = await go(o.path || "/fee-billing", o); w.type("firm", "Lee"); w.type(rate(w), "1"); await w.add("bill", ["mine.csv", o.csv || (o.path === "/fee-check" ? FEES : VALUES)]); await w.submit(); assert.ok(w.shown("res"), w.$("err").textContent); return w; };

test("2: every client's fee can be seen on screen, free, and the page says how many of them it shows", async () => {
  let w = await bill({ csv: many(30, "Account,Value", (n) => `${n},${n * 100}`) }), out = w.$("out"), seen = () => { const l = out.querySelectorAll("table"); return l[l.length - 1].querySelectorAll("tbody tr").length; };
  assert.equal(seen(), 8); assert.match(out.textContent, /Showing 8 of 30\. Show all 30 accounts/); assert.match(w.$("pages").textContent, /This is 1 of 30 bills/); await w.press(out.querySelector("[data-all=fees]")); assert.equal(seen(), 30); assert.doesNotMatch(out.textContent, /Showing \d/);
  w = await bill({ csv: many(20, "Account,Value,Date opened", (n) => `${n},${n * 100},2030-01-01`) }); out = w.$("out"); const n = +/of (\d+)\. Show all \d+ points/.exec(out.textContent)?.[1]; assert.ok(n >= 20, out.textContent.slice(0, 300)); assert.equal(out.querySelector("ul").children.length, 15); await w.press(out.querySelector("[data-all=look]")); assert.equal(out.querySelector("ul").children.length, n);
  w = await bill({ path: "/fee-check", csv: many(30, "Account,Value,Fee", (n) => `${n},${n * 1000},9${n}`) }); out = w.$("out"); assert.match(out.textContent, /Showing 12 of 30/); await w.press(out.querySelector("[data-all=look]")); assert.equal(seen(), 30);
  for (const f of ["feebill.js", "feecheck.js", "feeyear.js"]) assert.doesNotMatch(source("web/" + f), /more, in the saved record|in the files you save/);
});

test("4: signed out in another tab, Seal and save and Pay ask for the sign-in again instead of failing for ever", async () => {
  for (const [btn, mine] of [["sealBtn"], ["pay", () => [200, { purchases: [] }]]]) for (const lost of ["other tab", "server"]) {
    let out = false; const w = await bill({ session: PAT, mine, seal: () => (out ? [401, { error: "unauthenticated" }] : [500]), other: (p) => (/checkout/.test(p) ? [401, { error: "unauthenticated" }] : /token/.test(p) ? [400, {}] : [200, {}]) }); await w.press("getFile"); assert.ok(w.shown(btn));
    out = true; if (lost === "other tab") delete w.mem["og-session"]; await w.press(btn); assert.ok(w.shown("signin"), btn + lost); assert.ok(!w.shown(btn)); assert.ok(!w.shown("who")); assert.match(w.$("paidErr").textContent, /sign in again/);
  }
});

test("5: when we can't ask whether the files are on sale, nothing paid is given away and the paid set stays, with a way to try again", async () => {
  for (const down of ["offline", [500], [200, {}]]) for (const path of ["/fee-billing", "/fee-check"]) {
    let r = down; const w = await bill({ path, session: PAT, offer: () => r }); assert.ok(!w.shown("save"), path + down); assert.ok(w.shown("paid")); assert.ok(w.shown("noAnswer")); await w.press("getFile"); assert.ok(!w.shown("sealStep") && w.shown("noAnswer"));
    r = [200, { on_sale: true }]; await w.press("askAgain"); assert.ok(!w.shown("noAnswer") && w.shown("getFile") && !w.shown("save")); await w.press("getFile"); assert.ok(w.shown("sealStep"));
  }
  const slow = await bill({ offer: () => new Promise(() => {}) }); assert.ok(!slow.shown("save") && slow.shown("paid") && !slow.shown("noAnswer"));
  const off = await bill({ offer: () => [200, { on_sale: false }] }); assert.ok(off.shown("save") && !off.shown("paid"));
  for (const path of TOOLS) { const w = await go(path, { offer: () => "offline" }); await w.press("demo"); await w.settle(40); assert.ok(w.shown("res") && w.shown("paid") && !w.shown("freeSave"), path); }
});

test("6: interest typed after saving goes into the letters: the old set is no longer offered as finished", async () => {
  for (const path of ["/fee-check", "/fee-year"]) {
    const w = path === "/fee-check" ? await bill({ path, session: PAT }) : await go(path, { session: PAT }); if (path === "/fee-year") { w.type("first", "2025-01-01"); w.type(rate(w), "1"); await w.add("bill", ["fees Q1 2025.csv", FEES]); await w.submit(); assert.ok(w.shown("res"), w.$("err").textContent + w.$("billMsg").textContent); }
    await w.press("getFile"); await w.press("sealBtn"); assert.ok(w.shown("doneStep")); w.type("interest", "6"); assert.ok(!w.shown("doneStep"), path); await w.press("getFile"); await w.press("sealBtn"); assert.ok(w.shown("doneStep")); await w.press(w.document.querySelectorAll("#saves .more").find((b) => /refund letters/.test(b.textContent)));
    assert.match(await w.saved.pop().blob.text(), /[Ii]nterest at 6\.00% a year/);
    w.type("interest", "6 percent"); await w.press("getFile"); await w.press("sealBtn"); assert.match(w.$("paidErr").textContent, /Interest needs a number/);
  }
  const w = await go("/fee-check"); await w.press("demo"); await w.settle(40); w.type("interest", "6 percent"); await w.press("exLetters"); assert.match(w.$("interestMsg").textContent, /needs a number/); assert.equal(w.saved.length, 0); w.type("interest", "6"); assert.equal(w.$("interestMsg").textContent, ""); await w.press("exLetters"); assert.equal(w.saved.length, 1);
});
