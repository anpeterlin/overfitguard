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

const RET = "Month,Gross,Net\n" + Array.from({ length: 36 }, (_, i) => `${new Date(Date.UTC(2023, i + 1, 0)).toISOString().slice(0, 10)},1.00%,0.90%`).join("\n") + "\n", BOX = { "/fact-sheet": ["ret", RET], "/track-record-check": ["ret", RET], "/proof": ["hold", "Date,SPY,AGG\n2024-01-31,60%,40%\n2024-02-29,50%,50%\n"], "/fee-check": ["bill", FEES], "/fee-year": ["bill", FEES], "/fee-billing": ["bill", VALUES] };
test("7: nothing a person typed is replaced without asking, and their own file clears only what the example filled in", async () => {
  for (const path of TOOLS) {
    const [box, csv] = BOX[path], firm = (w) => w.$("firm").value; let ok = false, w = await go(path, { confirm: () => ok });
    w.type("firm", "Lee Advisers"); await w.press("demo"); assert.equal(firm(w), "Lee Advisers", path); assert.equal(w.asked.length, 1); assert.ok(!w.shown("res")); ok = true; await w.press("demo"); await w.settle(40); assert.match(firm(w), /^Example Advisers/, path); assert.ok(w.shown("res"));
    await w.press("demo"); await w.settle(40); assert.equal(w.asked.length, 2, path + ": an untouched example needs no question");
    const typed = path === "/fact-sheet" ? "about" : path.startsWith("/fee") ? "min" : "fee", example = w.$("strategy") && "strategy"; w.type("firm", "Lee Advisers"); w.type(typed, "2400"); await w.add(box, ["mine.csv", csv]);
    assert.equal(firm(w), "Lee Advisers", path); assert.equal(w.$(typed).value, "2400"); if (example) assert.equal(w.$(example).value, ""); assert.match(w.$("wiped").textContent, /We cleared the example’s settings and kept what you typed/, path); assert.equal(w.asked.length, 2);
    w = await go(path); await w.press("demo"); await w.settle(40); await w.add(box, ["mine.csv", csv]); assert.equal(firm(w), ""); assert.match(w.$("wiped").textContent, /settings\. Enter your own/); assert.equal(w.asked.length, 0);
    w = await go(path, { confirm: () => false }); await w.add(box, ["mine.csv", csv]); await w.press("demo"); assert.equal(w.asked.length, 1, path + ": a file is work too"); assert.equal(firm(w), "");
  }
});

test("7: the example's fee schedule never mixes with the person's unseen, typed dates stay, and a last record asks first", async () => {
  let w = await go("/fee-billing"); await w.press("demo"); await w.settle(40); assert.ok(upTo(w).value && rate(w, 1).value); w.type(rate(w), "1.25"); await w.add("bill", ["mine.csv", VALUES]); assert.equal(rate(w).value, "1.25"); assert.equal(upTo(w).value, ""); assert.equal(rate(w, 1).value, "");
  await w.submit(); assert.ok(!w.shown("res")); assert.match(w.$("err").textContent, /Check the schedule/); await w.submit(); assert.ok(w.shown("res"), w.$("err").textContent); assert.match(w.$("out").textContent, /\$4,687\.50 to bill/);
  for (const path of ["/fee-billing", "/fee-check"]) { w = await go(path); const was = w.$("from").value; w.type("ppy", "12"); assert.notEqual(w.$("from").value, was); w.type("from", "2026-10-01"); w.type("to", "2026-10-31"); w.type("ppy", "4"); w.type("ppy", "12"); w.type("basis", "start"); assert.equal(w.$("from").value + w.$("to").value, "2026-10-012026-10-31"); }
  w = await bill({ session: PAT }); await w.press("getFile"); await w.press("sealBtn"); await w.press([...w.document.querySelectorAll("#saves .more")].find((b) => /Save the record/.test(b.textContent))); const file = await w.saved.pop().blob.text(); let ok = false;
  w = await go("/fee-billing", { confirm: () => ok }); w.type("firm", "New name"); w.type("min", "500"); await w.add("last", ["r.html", file]); assert.equal(w.$("firm").value, "New name"); assert.equal(w.asked.length, 1); assert.match(w.$("lastMsg").textContent, /^Optional/); ok = true; await w.add("last", ["r.html", file]); assert.equal(w.$("firm").value, "Lee"); assert.equal(w.$("min").value, "");
  ok = false; await w.press("demo"); assert.equal(w.$("firm").value, "Lee"); assert.equal(w.asked.length, 3);
});

test("8: Back can't put values in the wrong boxes, the payment box opens links beside the results, and leaving with a file asks first", async () => {
  for (const path of TOOLS) {
    const w = await go(path); assert.equal(w.$("f").getAttribute("autocomplete"), "off", path); for (const e of w.$("f").elements) if (e.autocomplete && e.autocomplete !== "off") assert.ok(e.name, `${path} ${e.id}: restored by its name, not its place`);
    const links = w.$("paid").querySelectorAll("a"); assert.ok(links.length > 5); for (const a of links) assert.equal(a.target, "_blank", a.href);
    const leave = () => { const e = { type: "beforeunload", preventDefault() { this.stopped = true; } }; (w.on.beforeunload || []).forEach((x) => x.f(e)); return !!e.stopped; };
    assert.equal(leave(), false); await w.press("demo"); await w.settle(40); assert.equal(leave(), false, path + ": the example is nobody's work"); await w.add(BOX[path][0], ["mine.csv", BOX[path][1]]); assert.equal(leave(), true, path);
  }
  const w = await bill({ session: PAT }), leave = () => { let stop = false; w.on.beforeunload.forEach((x) => x.f({ preventDefault: () => (stop = true) })); return stop; }; assert.ok(leave()); await w.press("getFile"); await w.press("sealBtn"); assert.ok(!leave(), "everything is saved"); w.type("firm", "Lee 2"); assert.ok(leave());
});

test("9: a browser that blocks storage can still sign in and save, and is told why it must sign in on every page", async () => {
  const other = (p) => (/verify/.test(p) ? [200, { access_token: "a.b.c", refresh_token: "r", expires_in: 3600, user: { email: "pat@firm.com" } }] : /signin/.test(p) ? [200, { code: true }] : /account/.test(p) ? [200, { email: "pat@firm.com", toolkit: [], people: [], payments: [], files: [], firm: "" }] : [200, {}]);
  let w = await bill({ store: false, other }); await w.press("getFile"); assert.ok(w.shown("signin")); w.type("email", "pat@firm.com"); w.$("signin").querySelector("button").click(); await w.settle(); w.type("code", "12345678"); w.$("codeForm").querySelector("button").click(); await w.settle();
  assert.ok(w.shown("sealStep")); assert.match(w.$("who").textContent, /blocking storage/); await w.press("sealBtn"); assert.ok(w.shown("doneStep")); await w.press("out2"); assert.ok(w.shown("signin")); assert.equal(w.OGAuth.getSession(), null);
  w = await go("/account", { store: false, other }); w.type("email", "pat@firm.com"); await w.press("sendBtn"); w.type("code", "12345678"); await w.press("codeBtn"); assert.ok(w.shown("inn")); assert.match(w.$("note").textContent, /blocking storage/);
  w = await go("/account", { session: PAT, other }); assert.ok(w.shown("inn") && !w.shown("note")); await w.press("leave"); assert.equal(w.OGAuth.getSession(), null);
});

test("10: rates in the account values file: the page stops and asks, and does what it is told", async () => {
  const csv = "Household,Account Number,Billable Value,Annual Fee %,Quarterly Fee,Adjustments\nLee,10004,3200000,0.85%,6800,5\nSmith,10001,980000,1.00%,2450,\nSmith,10002,500000,,1250,\n", pick = async (w, name, v) => { const s = w.document.querySelectorAll(".coluse select").find((x) => x.getAttribute("aria-label") === `How we use \u201c${name}\u201d`); s.value = v; s.fire("change"); await w.settle(); }, start = async (v) => { const w = await go("/fee-billing"); w.type(rate(w), "1"); await w.add("bill", ["orion.csv", csv]); await pick(w, "Adjustments", ""); if (v != null) { await pick(w, "Annual Fee %", v); await w.submit(); } return w; };
  let w = await start(); await w.submit("is"); assert.ok(!w.shown("res")); assert.match(w.$("err").textContent, /Look over how we read your account values file/); await w.submit(); assert.ok(!w.shown("res")); assert.match(w.$("billMap").textContent, /Choose a use for “Annual Fee %” first/);
  w = await start("rate"); assert.ok(w.shown("res"), w.$("err").textContent); assert.match(w.$("out").textContent, /\$6,800\.00/); assert.match(w.$("out").textContent, /10002Smith/); assert.match(w.$("out").textContent, /We charged the rates under “Annual Fee %” in your values file/);
  w = await start(""); assert.match(w.$("out").textContent, /\$8,000\.00/); assert.match(w.$("out").textContent, /you said clients didn’t agree/); await pick(w, "Annual Fee %", "rate"); assert.ok(!w.shown("res")); await w.submit(); assert.match(w.$("out").textContent, /\$6,800\.00/);
});

test("every column of a file is confirmed before any fee is shown: once for the same headings, again for a new one, a changed answer or another person's record", async () => {
  const waits = (w) => w.document.querySelectorAll(".right .btn").length, pick = async (w, name, v) => { const s = w.document.querySelectorAll(".coluse select").find((x) => x.getAttribute("aria-label") === `How we use \u201c${name}\u201d`); s.value = v; s.fire("change"); await w.settle(); }, V = "Account,Client,Value\n1001,Ann,1000000\n1002,Bo,500000\n", T = "Account,Household,Min Qtr Fee $\n1001,,\n1002,,3000\n";
  for (const path of ["/fee-billing", "/fee-check", "/fee-year"]) { const w = await go(path); w.type(rate(w), "1"); if (path === "/fee-year") w.type("first", "2025-01-01"); await w.add("bill", ["fees Q1 2025.csv", path === "/fee-billing" ? VALUES : FEES]); assert.equal(waits(w), 1, path); await w.submit("is"); assert.ok(!w.shown("res"), path); assert.match(w.$("err").textContent, /This is right/); await w.right(); assert.equal(waits(w), 0); await w.submit("is"); assert.ok(w.shown("res"), path + w.$("err").textContent); }
  const w = await go("/fee-billing"); w.type(rate(w), "1"); await w.add("bill", ["a.csv", V]); assert.deepEqual(w.document.querySelectorAll(".coluse tbody th").map((x) => x.textContent), ["Account", "Client", "Value"]); await w.right(); await w.add("terms", ["t.csv", T]); assert.match(w.$("termsMap").textContent, /“3000” is \$3,000\.00 each quarter = \$12,000\.00 a year\./); await w.right(); await w.submit("is"); assert.match(w.$("out").textContent, /\$3,000\.00/);
  await w.add("bill", ["b.csv", V.replace("500000", "600000")]); assert.equal(waits(w), 0, "the same headings again"); await w.submit("is"); assert.ok(w.shown("res")); await w.add("bill", ["c.csv", V.replace("Client", "Fee cap").replace("Ann", "2000").replace("Bo", "")]); assert.equal(waits(w), 1, "a new heading"); await w.right();
  await pick(w, "Fee cap", ""); assert.ok(!w.shown("res")); assert.equal(waits(w), 1, "a changed answer"); await w.submit("is"); assert.ok(!w.shown("res")); await w.right(); await w.submit("is"); assert.match(w.$("out").textContent, /\$2,500\.00/); assert.doesNotMatch(w.$("out").textContent, /Fee cap”.*lowered/);
  for (const path of ["/fee-billing", "/fee-check", "/fee-year"]) { const x = await go(path); await x.press("demo"); await x.settle(40); assert.ok(x.shown("res"), path); assert.equal(waits(x), 0, path + ": the example needs no confirmation"); }
});

test("fact sheet and track record check: every column is confirmed once before any figure, except a date and plainly named returns; the record holds it and fills it in again", async () => {
  const Y = new Date().getUTCFullYear() - 2, waits = (w) => w.document.querySelectorAll(".right .btn").length, pick = async (w, name, v) => { const s = w.document.querySelectorAll(".coluse select").find((x) => x.getAttribute("aria-label") === `How we use \u201c${name}\u201d`); s.value = v; s.fire("change"); await w.settle(); };
  const file = (head, f) => head + "\n" + Array.from({ length: 24 }, (_, i) => new Date(Date.UTC(Y, i + 1, 0)).toISOString().slice(0, 10) + "," + f(i)).join("\n"), r = (i) => ((i % 5) - 1.5).toFixed(2) + "%", PLAIN = file("Date,Gross,Net", (i) => r(i) + "," + r(i)), DAILY = file("Date,Daily Return,Accounts", (i) => r(i) + ",12"), ACC = "Month,Account,Value,Flow,Notes\n" + Array.from({ length: 48 }, (_, i) => new Date(Date.UTC(Y, (i >> 1) + 1, 0)).toISOString().slice(0, 10) + `,A${i % 2},${1000 + i * (i % 3)},${i % 7 ? 0 : 10},x`).join("\n");
  const form = async (path, o) => { const w = await go(path, o); w.type("strategy", "Core"); if (path === "/fact-sheet") { for (const [k, v] of Object.entries({ fee: "1", firm: "Lee", about: "Large companies.", risks: "It can lose money.", contact: "lee.com", minimum: "$1" })) w.type(k, v); w.type("dividends", "yes"); w.type("cover", "all"); } else for (const [k, v] of Object.entries({ fee: "1", asof: `${Y + 1}-12-31`, g1: "1", n1: "1" })) w.type(k, v); return w; };
  for (const path of ["/fact-sheet", "/track-record-check"]) {
    let w = await form(path); await w.add("ret", ["plain.csv", PLAIN]); assert.equal(waits(w), 0, path + ": a plain file"); assert.match(w.$("retMsg").textContent, /^Read 24/); w.type("feeKind", w.$("feeKind").options[1].value); await w.submit("is"); assert.ok(w.shown("res"), path + w.$("err").textContent);
    w = await form(path); await w.add("ret", ["daily.csv", DAILY]); assert.equal(waits(w), 1, path); assert.deepEqual(w.document.querySelectorAll(".coluse tbody th").map((x) => x.textContent), ["Daily Return", "Date", "Accounts"]); await w.submit("is"); assert.ok(!w.shown("res")); await w.right(); assert.equal(waits(w), 1, "it doesn't say before or after fees"); assert.match(w.$("retMap").textContent, /Choose a use for \u201cDaily Return\u201d first/); assert.equal(w.$("retMap-q"), null, "one place, not two");
    await pick(w, "Daily Return", "gross"); assert.equal(waits(w), 1); await w.submit("is"); assert.ok(!w.shown("res")); assert.match(w.$("err").textContent, /This is right/); await w.right(); assert.equal(waits(w), 0); await w.submit("is"); assert.ok(w.shown("res"), path + w.$("err").textContent);
    await w.add("ret", ["again.csv", DAILY.replace("-1.50%", "-1.40%")]); assert.equal(waits(w), 0, "the same headings again"); await w.submit("is"); assert.ok(w.shown("res")); await w.add("ret", ["other.csv", DAILY.replace("Accounts", "Assets")]); assert.equal(waits(w), 1, "a new heading");
    w = await go(path); await w.press("demo"); await w.settle(40); assert.ok(w.shown("res"), path); assert.equal(waits(w), 0, path + ": the example");
  }
  const w = await form("/fact-sheet"); await w.add("ret", ["accounts.csv", ACC]); assert.equal(waits(w), 1); await w.right(); await w.add("ben", ["b.csv", file("Date,Index Level,Volume", (i) => 100 + i + ",5")]); w.type("benchName", "Index"); assert.equal(waits(w), 1); await w.submit("is"); assert.match(w.$("err").textContent, /benchmark file/); assert.ok(!w.shown("res")); await w.submit(); assert.ok(w.shown("res"), w.$("err").textContent);
  const x = await form("/fact-sheet", { session: PAT }); await x.add("ret", ["daily.csv", DAILY]); await pick(x, "Daily Return", "gross"); await x.submit(); await x.press("getFile"); await x.press("sealBtn"); assert.ok(x.shown("doneStep"), x.$("paidErr").textContent); for (const b of x.document.querySelectorAll("#saves .more")) await x.press(b);
  const texts = await Promise.all(x.saved.filter((f) => /html$/.test(f.name)).map((f) => f.blob.text())), rec = texts.find((t) => /How the files were read/.test(t)); assert.ok(rec, x.saved.map((f) => f.name).join()); assert.match(rec, /On 20\d\d-\d\d-\d\d the person who made this pressed \u201cThis is right\u201d under a table of every column, what is in it and how it is used\.[\s\S]*Daily Return<\/th><td>Returns before fees<[\s\S]*Accounts<\/th><td>Not used</);
  for (const [t, n] of [[rec, 0], [rec.replace(/"columns":\[.*?\}\]\}\]/, '"columnsx":[]'), 1]]) { const y = await go("/fact-sheet"); await y.add("last", ["record.html", t]); assert.match(y.$("lastMsg").textContent, /^Filled in/); await y.add("ret", ["next.csv", DAILY]); assert.equal(waits(y), n); if (!n) assert.match(y.$("retMap").textContent, /Read the way you confirmed on /); }
  // what every row holds, not only the first ones; and another kind of entry in a column we use is asked about again
  const long = file("Date,Daily Return,Accounts", (i) => r(i) + "," + (i === 23 ? "left" : 12)).replace(/-1\.50%(?![\s\S]*-1\.50%)/, "-9.75%"), y = await go("/fact-sheet"); await y.add("last", ["record.html", rec]); await y.add("ret", ["next.csv", long]); assert.equal(waits(y), 0); assert.match(y.$("retMap").textContent, /Lowest \u201c-9\.75%\u201d, highest \u201c2\.50%\u201d/); assert.ok(y.$("retMap").textContent.includes(`First \u201c${Y}-01-31\u201d, last \u201c${Y + 1}-12-31\u201d`)); assert.match(y.$("retMap").textContent, /Lowest \u201c12\u201d, highest \u201c12\u201d, \u201cleft\u201d/);
  await y.add("ret", ["next.csv", long.replace("-9.75%", "n/m")]); assert.equal(waits(y), 1); assert.match(y.$("retMap").textContent, /New since last time: entries that aren\u2019t numbers\./);
});

test("11, 12: file messages are announced, hints belong to their fields, and an error is shown at its field, which gets the focus", async () => {
  for (const path of TOOLS) {
    const w = await go(path); for (const m of w.document.querySelectorAll("p").filter((p) => /Msg$/.test(p.id) && p.id !== "sealMsg" && p.id !== "doneMsg" && p.id !== "buyMsg")) assert.ok(m.getAttribute("role"), path + " " + m.id); assert.equal(w.$("res").getAttribute("aria-live"), null, "the result takes the focus, so it isn't read twice");
    for (const h of w.$("f").querySelectorAll(".fld > .hint")) assert.ok(w.document.querySelectorAll("[aria-describedby]").some((x) => x.getAttribute("aria-describedby").split(" ").includes(h.id)), `${path}: ${h.textContent}`);
    await w.submit(); const box = w.$(BOX[path][0]); assert.equal(w.document.activeElement, box, path); assert.equal(box.getAttribute("aria-invalid"), "true"); assert.match(box.getAttribute("aria-describedby"), /^fieldErr /); assert.equal(w.$("fieldErr").textContent, w.$("err").textContent);
    await w.add(BOX[path][0], ["mine.csv", BOX[path][1]]); assert.equal(w.$("fieldErr"), null); assert.equal(box.getAttribute("aria-invalid"), null); assert.doesNotMatch(box.getAttribute("aria-describedby"), /fieldErr/);
  }
  const w = await go("/fee-billing"); await w.add("bill", ["mine.csv", VALUES]); w.type(upTo(w), "1000000"); w.type(rate(w), "1"); w.type(rate(w, 1), "0.8x"); await w.submit(); assert.equal(w.$("err").textContent, "The rate on line 2 of the schedule needs a number."); assert.equal(w.document.activeElement, rate(w, 1)); w.type(rate(w, 1), ""); w.type(upTo(w, 1), "5000000"); await w.submit(); assert.equal(w.$("err").textContent, "Line 2 of the schedule needs a rate."); w.type(upTo(w, 1), ""); w.type(upTo(w), ""); w.type("to", ""); await w.submit(); assert.equal(w.document.activeElement, w.$("from"));
});

test("16, 19, 20, 23: the payment steps keep the focus, look busy while they work, use our own words, and can send a new code", async () => {
  let net = true; const other = (p) => (!net ? "offline" : /verify/.test(p) ? [403, {}] : [200, { code: true }]), hold = {}, w = await bill({ other, seal: () => (net ? new Promise((k) => (hold.go = k)) : "offline"), mine: () => (net ? [200, { purchases: [{ strategy: null, until: "2027-12-01" }] }] : "offline") });
  await w.press("getFile"); assert.equal(w.document.activeElement, w.$("email")); w.type("email", "pat@firm.com"); w.$("signin").querySelector("button").click(); await w.settle(); assert.equal(w.document.activeElement, w.$("code")); assert.match(w.$("code").getAttribute("aria-describedby"), /codeMsg/); await w.press("newCode"); assert.ok(w.shown("signin")); assert.equal(w.document.activeElement, w.$("email"));
  w.mem["og-session"] = JSON.stringify(PAT); await w.press("getFile"); assert.equal(w.document.activeElement, w.$("sealMsg")); await w.press("sealBtn"); assert.equal(w.$("sealBtn").textContent, "Saving…"); assert.ok(w.$("sealBtn").disabled); hold.go([500]); await w.settle(); assert.equal(w.$("sealBtn").textContent, "Seal and save"); assert.ok(!w.$("sealBtn").disabled);
  net = false; await w.press("sealBtn"); assert.match(w.$("paidErr").textContent, /^We couldn’t reach our server\. Check your connection/); w.mem["og-session"] = JSON.stringify({ ...PAT, expires_at: 1 }); await w.press("sealBtn"); assert.match(w.$("paidErr").textContent, /^We couldn’t reach our server/);
  const a = await go("/account", { session: PAT, api: () => "offline" }); assert.ok(a.shown("fail")); assert.match(a.$("failMsg").textContent, /^We couldn’t reach our server/);
});

test("16: on the account page the focus goes to what replaced the old content", async () => {
  const people = ["ann@firm.com"], api = (p, q) => { const b = q.body && JSON.parse(q.body); if (/verify/.test(p)) return [200, { access_token: "a.b.c", refresh_token: "r", expires_in: 3600, user: { email: "pat@firm.com" } }]; if (b?.action === "remove") people.pop(); if (b?.action === "add") people.push(b.person); return [200, { code: true, email: "pat@firm.com", toolkit: [], people: people.map((email) => ({ email })), people_max: 4, can_add: true, payments: [], files: [], firm: "" }]; };
  const w = await go("/account", { api }), at = () => w.document.activeElement; assert.equal(at(), null, "nothing moves on its own"); w.type("email", "pat@firm.com"); await w.press("sendBtn"); assert.equal(at(), w.$("code")); w.type("code", "12345678"); await w.press("codeBtn"); assert.equal(at(), w.$("whoAmI"));
  await w.press(w.$("people").querySelector("button")); assert.equal(at(), w.$("people")); assert.match(w.$("personMsg").textContent, /Removed ann@firm\.com/); w.type("person", "bo@firm.com"); await w.press("addBtn"); assert.equal(at(), w.$("person")); await w.press("leave"); assert.equal(at(), w.$("email"));
});

test("20, 21: a file that is still being read, can't be opened or is broken is named in plain words", async () => {
  const slow = (name) => ({ name, arrayBuffer: () => new Promise(() => {}), text: () => new Promise(() => {}) }), gone = (name) => { const no = async () => { throw new DOMException("The requested file could not be read, typically due to permission problems", "NotReadableError"); }; return { name, arrayBuffer: no, text: no }; };
  for (const path of TOOLS) for (const [f, want] of [[slow("a.csv"), /still reading your file/], [gone("a.csv"), /note under it|One of these|Add the files/]]) { const w = await go(path), box = BOX[path][0], e = w.$(box); w.type(path.startsWith("/fee") ? rate(w) : "firm", "1"); e.files = [f]; e.fire("input"); e.fire("change"); await w.settle(); await w.submit(); assert.match(w.$("err").textContent, want, path); assert.doesNotMatch(w.$(box + "Msg").textContent, /requested file/); }
  const w = await go("/fee-billing"); w.type(rate(w), "1"); await w.add("bill", ["v.csv", VALUES]); await w.add("terms", ["t.csv", "foo\n1\n"]); await w.submit(); assert.match(w.$("err").textContent, /agreements file yet/); assert.equal(w.document.activeElement, w.$("terms"), "25: the message leads to the note");
});

test("17: page 2 of the fact sheet can be read by someone who can't see it", async () => {
  const w = await go("/fact-sheet"); await w.press("demo"); await w.settle(40); const t = w.$("pages").querySelectorAll("svg")[1].getAttribute("aria-label"); assert.match(t, /^Page 2 of the fact sheet\. Calendar years\. 20\d\d: before fees -?\d+\.\d\d%, after fees -?\d+\.\d\d%, Example Large Company Index/); assert.match(t, /Notes\. /); assert.ok(t.length > 1000);
});

test("22: an optional file, a last record and an extra schedule can be taken out again", async () => {
  const w = await go("/fee-billing"), drop = (id) => w.$(id + "Msg").parentNode.querySelectorAll("button").find((b) => b.textContent === "Remove this file"); w.type(rate(w), "1"); await w.add("bill", ["v.csv", VALUES]); assert.ok(drop("flows").hidden); await w.add("flows", ["d.csv", "Account,Date,Amount\n1001," + w.$("from").value + ",-900000\n"]); assert.ok(!drop("flows").hidden); await w.press(drop("flows")); assert.ok(drop("flows").hidden); assert.match(w.$("flowsMsg").textContent, /^Optional/); assert.equal(w.document.activeElement, w.$("flows"));
  await w.press("addPlan"); w.type(rate(w, 5), "9"); const l = w.$("plans").querySelectorAll("[data-drop]"); assert.ok(!l[0].hidden); await w.press(l[1]); assert.equal(w.$("plans").children.length, 1); assert.ok(l[0].hidden); await w.submit(); assert.match(w.$("out").textContent, /\$3,750\.00 to bill/);
  await w.add("terms", ["t.csv", "foo\n1\n"]); await w.press(drop("terms")); await w.submit(); assert.ok(w.shown("res"), "a file that couldn't be read can go too");
});

test("24: files for another year say so, and the page offers that year", async () => {
  const w = await go("/fee-year"); w.type("first", "2026-01-01"); w.type(rate(w), "1"); await w.add("bill", ["fees Q1 2025.csv", FEES], ["fees Q2 2025.csv", FEES.replace("3000", "3100")]); await w.submit(); assert.match(w.$("err").textContent, /Your files are for 2025, but you are testing 2026/); assert.match(w.$("billList").textContent, /Test 2025 instead/); assert.equal(w.document.activeElement.textContent, "Test 2025 instead");
  await w.press(w.document.activeElement); assert.equal(w.$("first").value, "2025-01-01"); await w.submit(); assert.ok(w.shown("res"), w.$("err").textContent);
});

test("26: a schedule copied from a spreadsheet goes into its lines", async () => {
  const paste = (w, x, t) => x.fire("paste", { clipboardData: { getData: () => t } }), cells = (w) => w.document.querySelectorAll("[data-u]").slice(0, 7).map((u, i) => u.value + "|" + rate(w, i).value).filter((x) => x !== "|");
  let w = await go("/fee-billing"); await w.add("bill", ["v.csv", VALUES]); paste(w, upTo(w), "Up to\tRate\r\n1,000,000\t1.00%\r\n3,000,000\t0.80%\r\nAbove\t0.60%\r\n"); assert.deepEqual(cells(w), ["1,000,000|1.00%", "3,000,000|0.80%", "|0.60%"]); await w.submit(); assert.match(w.$("out").textContent, /\$3,750\.00 to bill/);
  w = await go("/fee-billing"); paste(w, rate(w), "1.00\n0.80\n0.70\n0.60\n0.50\n0.40"); assert.equal(cells(w).length, 6);
  w = await go("/fee-billing"); paste(w, upTo(w), "1000000\t0.01\n\t0.008"); assert.deepEqual(cells(w), ["1000000|"]); assert.match(w.$("err").textContent, /such as 0\.01, have no percent sign/); paste(w, upTo(w), "0\t1000000\t1%"); assert.match(w.$("err").textContent, /two columns only/); assert.equal(paste(w, rate(w), "1.25"), true);
});

test("30: a printed page holds the result, not the form", () => { const css = source("web/check.css"), print = css.slice(css.indexOf("@media print")); assert.match(print, /main > :not\(#res\)/); assert.match(print, /#paidBox/); for (const p of TOOLS) assert.match(source(`web${p}.html`), /<\/form>\s+<section id="res" hidden>/); });

test("two files with the same headings share one table, which shows what is in both", async () => {
  const w = await go("/fee-billing"), H = "Account,Value,Do not bill,Family\n"; w.type(rate(w), "1"); await w.add("bill", ["a.csv", H + "1001,400000,No,Lee\n1002,500000,,Ng\n"], ["b.csv", H + "2001,300000,Yes,Lee\n2002,200000,No,Kim\n"]); const t = w.$("billMap").textContent; assert.equal(w.document.querySelectorAll(".coluse").length, 1);
  assert.match(t, /1 account isn’t billed because of it: 2001\./); assert.match(t, /It puts 2 accounts into one family: Lee \(1001, 2001\)\./); assert.match(t, /No \(2\), Yes \(1\)/); await w.submit(); assert.match(w.$("out").textContent, /Not billed/); assert.match(w.$("out").textContent, /for 4 accounts/);
});

test("backtest check: with one row for each symbol, the page says which columns it used", async () => {
  const w = await go("/proof"), D = Array.from({ length: 30 }, (_, i) => new Date(Date.UTC(2024, 0, 2 + i)).toISOString().slice(0, 10)).filter((d) => new Date(d).getUTCDay() % 6), box = w.document.querySelectorAll("input[type=file]").map((x) => x.id);
  await w.add(box.find((x) => /mkt|market|price/i.test(x)), ["p.csv", "Date,Symbol,Close,Adj Close\n" + D.flatMap((d, i) => ["A", "B"].map((s) => `${d},${s},${100 + i},${50 + (i % 4)}`)).join("\n")]); await w.add(box.find((x) => /hold/i.test(x)), ["h.csv", `Date,Ticker,Shares,Weight\n${D[0]},A,10,0.6\n${D[0]},B,5,0.4\n`]);
  const t = w.document.body.textContent; assert.match(t, /We used the columns \u201cSymbol\u201d and \u201cAdj Close\u201d\./); assert.match(t, /We used the columns \u201cTicker\u201d and \u201cWeight\u201d\./);
});

test("a saved record: the same columns and entries are read the way they were confirmed, and it says so; a new entry is marked and asked about", async () => {
  const { createRequire } = await import("node:module"), require = createRequire(import.meta.url), F = require("../feecheck.js"), B = require("../feebill.js"), V = "Account,Value\n1001,900000\n1002,500000\n", T = "Account,Household,How paid\n1001,Lee,Deduct\n1002,Ng,Invoice\n", cols = (g) => { const a = F.columns(g), l = F.columns(g, a); return F.confirmed(l, a).map((q) => ({ ...q, on: "2026-07-05" })); };
  const b = B.run({ billing: V, terms: T, ppy: 4, days: "period", basis: "end", from: "2026-04-01", to: "2026-06-30", households: true, minimum: 0, tolerance: 1, schedules: [{ name: "", method: "tiered", tiers: [{ upTo: Infinity, rate: 0.01 }] }] }), rec = B.reportHtml(b, { firm: "Lee", prepared: "2026-07-06", files: [], full: true, columns: [{ kind: "values", role: "Account values", name: "v.csv", on: "2026-07-05", cols: cols(F.values(V)) }, { kind: "terms", role: "Agreements", name: "t.csv", on: "2026-07-05", cols: cols(F.agreed(T, null, [], NaN, NaN).g) }] });
  const start = async () => { const w = await go("/fee-billing"); await w.add("last", ["r.html", rec]); await w.settle(30); return w; }, waits = (w) => w.document.querySelectorAll(".right .btn").length;
  let w = await start(); await w.add("bill", ["q3.csv", V.replace("500000", "510000")]); assert.equal(waits(w), 0, w.$("termsMap").textContent); assert.match(w.$("billMap").textContent, /Read the way you confirmed on July 5, 2026: “q3\.csv”/); assert.doesNotMatch(w.$("billMap").textContent, /You confirmed/); await w.submit("is"); assert.ok(w.shown("res"), w.$("err").textContent);
  w = await start(); await w.add("bill", ["q3.csv", V]); await w.add("terms", ["q3t.csv", T.replace("Invoice", "Zelle")]); assert.equal(waits(w), 1); assert.match(w.$("termsMap").textContent, /How paidNew since last time: “zelle”\./); await w.submit("is"); assert.ok(!w.shown("res")); await w.right(); await w.submit("is"); assert.ok(w.shown("res")); assert.doesNotMatch(w.$("termsMap").textContent, /New since/); assert.match(w.$("termsMap").textContent, /You confirmed how we read “q3t\.csv”/);
  w = await start(); await w.add("bill", ["q3.csv", V]); await w.add("terms", ["q3t.csv", T.replace("1002,Ng,Invoice", "1002,Ng,Deduct")]); assert.equal(waits(w), 0); await w.submit("is"); assert.match(w.$("out").textContent, /1002\. Last time the client got a bill to pay \(“Invoice”\)\. Now the fee is taken from the account/);
});

test("a toolkit bought in another tab is not sold twice: the page says so, sells nothing and shows the way to the account", async () => {
  const words = "You already have the Adviser toolkit, until 2027-12-01. You were not charged."; let have = false;
  const w = await bill({ session: PAT, mine: () => [200, { purchases: have ? [{ strategy: null, until: "2027-12-01" }] : [] }], other: (p) => (/checkout/.test(p) ? [409, { covered: true, error: words }] : [200, {}]) }); await w.press("getFile"); assert.ok(w.shown("pay"));
  have = true; await w.press("pay"); assert.ok(w.shown("sealBtn")); assert.ok(!w.shown("pay")); assert.match(w.$("paidErr").textContent, /already have the Adviser toolkit/); assert.equal(w.$("paidErr").querySelector("a").at.href, "/account");
  let owns = false; const me = () => ({ email: "pat@firm.com", toolkit: owns ? [{ until: "2027-12-01", days: 336 }] : [], covered: owns, people: [], people_max: 4, payments: [], files: [], firm: "" });
  const a = await go("/account", { session: PAT, api: (p) => (/checkout/.test(p) ? [409, { covered: true, error: words }] : [200, me()]) }); assert.ok(a.shown("buyBtn")); owns = true; await a.press("buyBtn"); assert.ok(!a.shown("buyBtn")); assert.ok(a.shown("buyMsg")); assert.equal(a.$("buyMsg").textContent, words);
});

test("after the browser's Back button from the payment page, every button that led there works again", async () => {
  for (const [id, call, label] of [["buyPro", "startCheckout"], ["payGo", "startCheckout"], ["miBilling", "openBillingPortal"], ["manageBilling", "openBillingPortal"]]) {
    const w = await go("/web/", { session: id === "payGo" ? null : PAT }); let went = 0; w.OGAuth[call] = async () => { went++; return "https://pay.example/" + went; }; const b = w.$(id), was = b.textContent; void label;
    if (id === "payGo") { await w.press("buyPro"); w.type("payEmail", "pat@firm.com"); } await w.press(b); assert.equal(went, 1, id); assert.notEqual(b.textContent, was, id);
    (w.on.pageshow || []).forEach((x) => x.f({ type: "pageshow", persisted: true })); assert.equal(b.textContent, was, id); assert.ok(!b.disabled && !b.style.pointerEvents, id); await w.press(b); assert.equal(went, 2, id);
  }
});
