// The free app (web/index.html) run whole, with a stand-in for the browser: what a visitor does, and what is then on screen.
// Run: node --test web/_parity/check_app.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
const require = createRequire(import.meta.url), HTML = readFileSync(new URL("../index.html", import.meta.url), "utf8"), OG = require("../overfitguard.js"), ING = require("../ingest.js");

function app() {
  const js = [...HTML.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m) => m[1]).find((s) => s.includes("function loadSample(")), els = {};
  const el = (id = "") => {
    const on = {}, cls = new Set(), kids = {};
    return { id, value: "", style: {}, textContent: "", innerHTML: "", files: [], onclick: null, setAttribute() {}, getAttribute: () => null, removeAttribute() {}, appendChild() {}, focus() {}, scrollIntoView() {}, remove() {},
      classList: { add: (c) => cls.add(c), remove: (c) => cls.delete(c), contains: (c) => cls.has(c), toggle: (c, want) => ((want === undefined ? !cls.has(c) : want) ? cls.add(c) : cls.delete(c)) },
      addEventListener: (n, f) => (on[n] ||= []).push(f), fire(n, e = {}) { (on[n] || []).forEach((f) => f.call(this, { target: this, preventDefault() {}, stopPropagation() {}, ...e })); if (n === "click" && this.onclick) this.onclick(); },
      querySelector: (q) => (kids[q] ||= el()), querySelectorAll: () => [], set(v) { this.value = String(v); this.fire("input"); this.fire("change"); } };
  };
  const ids = new Set([...HTML.matchAll(/\bid="([^"]+)"/g)].map((m) => m[1])), $ = (id) => (ids.has(id) || els[id] ? (els[id] ||= el(id)) : null), store = { getItem: () => null, setItem() {}, removeItem() {} };
  Object.assign($("trials"), { value: "1" }); Object.assign($("freq"), { value: "252" }); Object.assign($("sfreq"), { value: "252" }); Object.assign($("boot"), { value: "200" }); $("result").style.display = $("screenResult").style.display = "none";
  const doc = { documentElement: el(), head: el(), body: el(), getElementById: $, createElement: () => el(), querySelector: () => null, querySelectorAll: () => [], addEventListener() {} };
  class FileReader { readAsText(f) { this.onload({ target: { result: f.text } }); } readAsArrayBuffer(f) { this.onload({ target: { result: f.bytes || new Uint8Array(0) } }); } }
  new Function("window", "document", "localStorage", "sessionStorage", "location", "matchMedia", "history", "FileReader", "setTimeout", "OverfitGuard", "OGIngest", js)({ XLSX: {} }, doc, store, store, { search: "", pathname: "/web/", hash: "" }, () => ({ matches: false }), { replaceState() {} }, FileReader, (f) => f(), OG, ING);
  return { $, shown: (id = "result") => $(id).style.display === "block" && !$(id).classList.contains("stale"), file: (text, name = "r.csv") => { $("file").files = [{ name, text }]; $("file").fire("change"); } };
}
const LOSING = Array.from({ length: 90 }, (_, i) => (i % 2 ? 0.004 : -0.005)).join("\n");

test("a verdict never stays beside inputs it was not worked out from", () => {
  const change = { "other returns": (a) => a.$("data").set(LOSING), "another count": (a) => a.$("trials").set(5000), "another frequency": (a) => a.$("freq").set(12), "a file": (a) => a.file("returns\n" + LOSING), "the sample": (a) => a.$("sample").fire("click"),
    "the grid's count": (a) => a.$("gridApply").fire("click"), "Clear": (a) => a.$("clear").fire("click") };
  for (const [what, go] of Object.entries(change)) {
    const a = app(); a.$("samplePass").fire("click"); assert.ok(a.shown()); assert.equal(a.$("verdict").textContent, "LIKELY REAL");
    go(a); assert.ok(!a.shown(), what);
    if (what !== "Clear") { a.$("run").fire("click"); assert.ok(a.shown(), what + ", then run again"); }
  }
  const a = app(); a.$("samplePass").fire("click"); a.$("trials").set(5000); a.$("run").fire("click"); assert.notEqual(a.$("verdict").textContent, "LIKELY REAL");      // the new inputs, not the old ones
  a.$("trials").set(6); assert.ok(!a.shown()); a.$("trials").set(5000); assert.ok(a.shown(), "the same inputs again bring their own verdict back");
  assert.match(HTML, /#result\.stale \.card-b > :not\(\.stale-note\)[^{]*\{display:none!important\}/); assert.match(HTML, /class="inote stale-note"[^>]*>You changed the inputs/);
});

test("the screener's result goes the same way", () => {
  const cols = "a,b\n" + Array.from({ length: 80 }, (_, i) => `${(i % 3 - 0.9) / 100},${(i % 5 - 2) / 100}`).join("\n");
  for (const [id, v] of [["screenData", "a,b\n1,2"], ["boot", 300], ["block", 9], ["sfreq", 12]]) { const a = app(); a.$("screenData").set(cols); a.$("runScreen").fire("click"); assert.ok(a.shown("screenResult"), a.$("screenErr").textContent); a.$(id).set(v); assert.ok(!a.shown("screenResult"), id); }
});

test("a question about the old numbers goes away when new ones are put in, so it can't overwrite them", () => {
  const a = app(); a.$("data").set(Array.from({ length: 80 }, (_, i) => 10000 + i * 7 - (i % 5) * 30).join("\n")); a.$("run").fire("click"); assert.equal(a.$("inputNotice").style.display, "block"); assert.ok(!a.shown());
  a.$("data").set(LOSING); assert.equal(a.$("inputNotice").style.display, "none");
});
