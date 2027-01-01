// Opens one of our pages with just enough of a browser to press its buttons: no packages, no layout. For check_pages.mjs.
import vm from "node:vm";
import { readFileSync, existsSync } from "node:fs";
import { webcrypto } from "node:crypto";
const R = new URL("../../", import.meta.url), read = (f) => readFileSync(new URL(f, R), "utf8"), REWRITES = JSON.parse(read("vercel.json")).rewrites;
const VOID = /^(input|br|hr|meta|link|img|col|wbr|area|base|source)$/, REFLECT = { id: "id", className: "class", type: "type", name: "name", href: "href", placeholder: "placeholder", tabIndex: "tabindex", target: "target", autocomplete: "autocomplete", title: "title", src: "src", htmlFor: "for", download: "download", scope: "scope" };
const ENT = { amp: "&", lt: "<", gt: ">", quot: '"', nbsp: "\u00a0", middot: "\u00b7", hellip: "\u2026", times: "\u00d7", larr: "\u2190", rarr: "\u2192" }, text = (s) => s.replace(/&(#\d+|\w+);/g, (m, e) => (e[0] === "#" ? String.fromCodePoint(+e.slice(1)) : ENT[e] ?? m));
const enc = (s) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"), camel = (s) => s.replace(/-(\w)/g, (_, c) => c.toUpperCase()), kebab = (s) => s.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase());

class Text { constructor(t) { this.data = t; this.parentNode = null; } get textContent() { return this.data; } remove() { el.drop(this); } }
class El {
  constructor(tag, win) { this.tag = tag.toLowerCase(); this.win = win; this.at = {}; this.childNodes = []; this.parentNode = null; this.on = {}; this.style = {}; this.kept = {}; this.files = []; }
  get tagName() { return this.tag.toUpperCase(); } get nodeName() { return this.tagName; }
  getAttribute(k) { return k in this.at ? this.at[k] : null; } setAttribute(k, v) { this.at[k.toLowerCase()] = String(v); } removeAttribute(k) { delete this.at[k]; } hasAttribute(k) { return k in this.at; }
  get hidden() { return "hidden" in this.at; } set hidden(v) { if (v) this.at.hidden = ""; else delete this.at.hidden; }
  get disabled() { return "disabled" in this.at; } set disabled(v) { if (v) this.at.disabled = ""; else delete this.at.disabled; }
  get multiple() { return "multiple" in this.at; } set multiple(v) { if (v) this.at.multiple = ""; else delete this.at.multiple; }
  get open() { return "open" in this.at; } set open(v) { if (v) this.at.open = ""; else delete this.at.open; }
  get checked() { return this.kept.checked ?? "checked" in this.at; } set checked(v) { this.kept.checked = !!v; }
  get dataset() { const t = this; return new Proxy({}, { get: (_, k) => t.at["data-" + kebab(String(k))], set: (_, k, v) => { t.at["data-" + kebab(k)] = String(v); return true; }, has: (_, k) => "data-" + kebab(String(k)) in t.at }); }
  get classList() { const t = this, l = () => t.className.split(/\s+/).filter(Boolean); return { contains: (c) => l().includes(c), add: (c) => { if (!l().includes(c)) t.className = l().concat(c).join(" "); }, remove: (c) => { t.className = l().filter((x) => x !== c).join(" "); }, toggle(c, on = !this.contains(c)) { this[on ? "add" : "remove"](c); return on; } }; }
  get children() { return this.childNodes.filter((n) => n instanceof El); } get firstChild() { return this.childNodes[0] || null; } get lastChild() { return this.childNodes[this.childNodes.length - 1] || null; }
  get nextSibling() { const l = this.parentNode?.childNodes || []; return l[l.indexOf(this) + 1] || null; } get nextElementSibling() { const l = this.parentNode?.children || []; return l[l.indexOf(this) + 1] || null; }
  get isConnected() { let e = this; while (e.parentNode) e = e.parentNode; return e === this.win.document.root; }
  get textContent() { return this.childNodes.map((n) => n.textContent).join(""); } set textContent(t) { this.empty(); if (t !== "" && t != null) this.appendChild(new Text(String(t))); }
  get innerText() { return this.textContent; }
  empty() { this.childNodes.forEach((n) => (n.parentNode = null)); this.childNodes = []; }
  get innerHTML() { return this.childNodes.map((n) => (n instanceof El ? n.outerHTML : enc(n.data))).join(""); } set innerHTML(h) { this.empty(); parse(h, this, this.win); }
  get outerHTML() { return `<${this.tag}${Object.keys(this.at).map((k) => ` ${k}="${enc(this.at[k])}"`).join("")}>${VOID.test(this.tag) ? "" : this.innerHTML + `</${this.tag}>`}`; }
  get options() { return this.querySelectorAll("option"); } get rows() { return this.querySelectorAll("tr"); } get elements() { return this.querySelectorAll("input,select,textarea,button"); } get form() { return this.closest("form"); }
  get value() {
    if (this.tag === "select") { const o = this.options, c = this.kept.value; return c !== undefined && o.some((x) => x.value === c) ? c : c !== undefined ? "" : (o.filter((x) => "selected" in x.at)[0] || o[0] || { value: "" }).value; }
    if (this.tag === "option") return "value" in this.at ? this.at.value : this.textContent; if (this.type === "file") return this.files.length ? "C:\\fakepath\\" + this.files[0].name : ""; return this.kept.value ?? (this.tag === "textarea" ? this.textContent : this.at.value ?? "");
  }
  set value(v) { if (this.type === "file") this.files = []; else if (this.tag === "option") this.at.value = String(v); else this.kept.value = v == null ? "" : String(v); }
  appendChild(n) { return this.insertBefore(n, null); }
  insertBefore(n, ref) { drop(n); const i = ref ? this.childNodes.indexOf(ref) : this.childNodes.length; this.childNodes.splice(i, 0, n); n.parentNode = this; return n; }
  insertAdjacentElement(w, n) { const p = this.parentNode; if (w === "afterend") p.insertBefore(n, this.nextSibling); else if (w === "beforebegin") p.insertBefore(n, this); else if (w === "beforeend") this.appendChild(n); else this.insertBefore(n, this.firstChild); return n; }
  removeChild(n) { drop(n); return n; } remove() { drop(this); } contains(n) { for (; n; n = n.parentNode) if (n === this) return true; return false; }
  matches(s) { return list(s).some((q) => fits(this, q)); } closest(s) { let e = this; while (e instanceof El) { if (e.matches(s)) return e; e = e.parentNode; } return null; }
  querySelectorAll(s) { const q = list(s), out = [], walk = (e) => e.children.forEach((c) => { if (q.some((x) => fits(c, x))) out.push(c); walk(c); }); walk(this); return out; } querySelector(s) { return this.querySelectorAll(s)[0] || null; }
  addEventListener(n, f, o) { (this.on[n] = this.on[n] || []).push({ f, cap: o === true || !!o?.capture, once: !!o?.once }); } removeEventListener(n, f) { this.on[n] = (this.on[n] || []).filter((x) => x.f !== f); }
  dispatchEvent(ev) {
    const n = ev.type, path = []; for (let e = this; e; e = e.parentNode) path.push(e); path.push(this.win.document, this.win); ev.target = ev.target || this; let stop = false; ev.stopPropagation = () => (stop = true); ev.preventDefault = () => (ev.defaultPrevented = true);
    const run = (e, cap, own) => { ev.currentTarget = e; (e.on?.[n] || []).slice().forEach((x) => { if (own || x.cap === cap) x.f.call(e, ev); }); if (!cap || own) { const h = e["on" + n]; if (typeof h === "function" && h.call(e, ev) === false) ev.preventDefault(); } };
    for (const e of path.slice(1).reverse()) { run(e, true); if (stop) return !ev.defaultPrevented; } run(this, false, true); if (ev.bubbles !== false) for (const e of path.slice(1)) { if (stop) break; run(e, false); } return !ev.defaultPrevented;
  }
  click() { if (this.disabled) return; if (this.type === "checkbox") { this.checked = !this.checked; this.fire("input"); this.fire("change"); } if (this.fire("click") && this.tag === "button" && this.type === "submit" && this.form) this.form.fire("submit"); if (this.tag === "a" && this.download) this.win.saved.push({ name: this.download, blob: this.win.blobs[this.href] }); }
  fire(type, x) { return this.dispatchEvent({ type, bubbles: true, ...x }); }
  focus() { this.win.document.activeElement = this; } blur() {} scrollIntoView() { this.win.scrolled = this; } select() {} getContext() { return null; }
}
for (const [p, a] of Object.entries(REFLECT)) Object.defineProperty(El.prototype, p, { get() { return this.at[a] ?? (p === "type" ? (this.tag === "button" ? "submit" : this.tag === "input" ? "text" : "") : ""); }, set(v) { this.at[a] = String(v); } });
const drop = (n) => { const p = n.parentNode; if (p) p.childNodes.splice(p.childNodes.indexOf(n), 1); n.parentNode = null; }, el = { drop };
/** a, #a, .a, [a], [a="b"], :not(...), :checked and spaces between them */
const LISTS = new Map(), PARTS = new Map(), kept = (m, k, f) => { if (!m.has(k)) m.set(k, f()); return m.get(k); };
const list = (s) => kept(LISTS, s, () => s.split(/,(?![^(]*\))/).map((x) => x.trim().split(/\s+(?![^[]*\])/)));
function one(e, s) { return kept(PARTS, s, () => [...s.matchAll(/^[a-z][\w-]*|[#.][\w-]+|\[([\w-]+)(?:(\^|\$)?="?([^"\]]*)"?)?\]|:not\(([^)]*)\)|:checked|\*/gi)]).every((m) => { const t = m[0]; return t === "*" || (t[0] === "#" ? e.id === t.slice(1) : t[0] === "." ? e.classList.contains(t.slice(1)) : t[0] === "[" ? m[1] in e.at && (m[3] === undefined || (m[2] === "^" ? e.at[m[1]].startsWith(m[3]) : e.at[m[1]] === m[3])) : t === ":checked" ? e.checked : t[0] === ":" ? !e.matches(m[4]) : e.tag === t.toLowerCase()); }); }
function fits(e, q) { let i = q.length - 1; if (!one(e, q[i])) return false; for (let p = e.parentNode; i > 0; p = p.parentNode) { if (!p) return false; if (one(p, q[i - 1])) i--; } return true; }
function parse(h, into, win) {
  const st = [into], re = /<!--[\s\S]*?-->|<!doctype[^>]*>|<(\/?)([a-z][\w-]*)((?:\s+[^\s=>\/]+(?:\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+))?)*)\s*\/?>|[^<]+|</gi; let m;
  while ((m = re.exec(h))) { const top = st[st.length - 1]; if (!m[2]) { if (m[0][0] !== "<" || m[0] === "<") top.appendChild(new Text(text(m[0]))); continue; }
    if (m[1]) { const i = st.map((e) => e.tag).lastIndexOf(m[2].toLowerCase()); if (i > 0) st.length = i; continue; }
    const e = new El(m[2], win); for (const a of m[3].matchAll(/([^\s=>\/]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)) e.at[a[1].toLowerCase()] = text(a[2] ?? a[3] ?? a[4] ?? ""); if (/^(p|li|tr|td|th|option)$/.test(e.tag) && top.tag === e.tag) st.pop(); st[st.length - 1].appendChild(e);
    if (/^(script|style)$/.test(e.tag)) { const end = h.toLowerCase().indexOf(`</${e.tag}`, re.lastIndex); e.appendChild(new Text(h.slice(re.lastIndex, end))); re.lastIndex = h.indexOf(">", end) + 1; } else if (!VOID.test(e.tag)) st.push(e); }
}

/** @param o {api(path, options) -> [status, body] | "offline", store: false for a browser that blocks storage, session, confirm} -> the page's window, with helpers */
export function open(path, o = {}) {
  const [name, query = ""] = path.split("?"), file = name === "/web/" ? "web/index.html" : (REWRITES.find((r) => r.source === name && !r.has) || {}).destination?.slice(1), win = { on: {}, saved: [], blobs: {}, asked: [], said: [], errors: [], mem: o.session ? { "og-session": JSON.stringify(o.session) } : {} };
  const doc = (win.document = { on: {}, addEventListener: El.prototype.addEventListener, removeEventListener: El.prototype.removeEventListener, activeElement: null, createElement: (t) => new El(t, win), createTextNode: (t) => new Text(String(t)), getElementById: (id) => doc.root.querySelectorAll("[id]").filter((e) => e.id === id)[0] || null, querySelector: (s) => doc.root.querySelector(s), querySelectorAll: (s) => doc.root.querySelectorAll(s) });
  doc.root = new El("#root", win); parse(read(file), doc.root, win); doc.documentElement = doc.root.children[0]; doc.head = doc.querySelector("head"); doc.body = doc.querySelector("body");
  const store = (m) => { const no = () => { if (o.store === false) throw new Error("The operation is insecure."); }; return { getItem: (k) => (no(), m[k] ?? null), setItem: (k, v) => { no(); m[k] = String(v); }, removeItem: (k) => { no(); delete m[k]; } }; };
  Object.assign(win, { addEventListener: El.prototype.addEventListener, removeEventListener: El.prototype.removeEventListener, localStorage: store(win.mem), sessionStorage: store({}), location: { search: query ? "?" + query : "", hash: "", pathname: name, origin: "https://x.test", href: "" }, history: { replaceState() {} }, navigator: { userAgent: "test" }, scrollTo() {}, open: () => ({ close() {}, location: "" }), print() {}, crypto: webcrypto, TextEncoder, TextDecoder, Blob, console: { ...console, error: (e) => win.errors.push(e) }, setTimeout, clearTimeout, performance,
    URL: { createObjectURL: (b) => { const k = "blob:" + Object.keys(win.blobs).length; win.blobs[k] = b; return k; }, revokeObjectURL() {} }, confirm: (t) => { win.asked.push(t); return o.confirm ? o.confirm(t) : true; }, atob, btoa, DataTransfer: class { constructor() { this.files = []; this.items = { add: (f) => this.files.push(f) }; } }, Event: class { constructor(type, x) { Object.assign(this, { bubbles: false }, x, { type }); } },
    fetch: async (u, x = {}) => { win.calls.push([String(u).replace(/^https?:\/\/[^/]+/, ""), x]); const r = await (o.api || (() => [200, {}]))(String(u).replace(/^https?:\/\/[^/]+/, ""), x); if (r === "offline") throw new TypeError("Failed to fetch"); return { ok: r[0] < 400, status: r[0], json: async () => { if (r[1] === undefined) throw new Error("not json"); return JSON.parse(JSON.stringify(r[1])); } }; }, calls: [] });
  win.window = win.self = win; vm.createContext(win); win.$ = (id) => doc.getElementById(id);
  for (const s of doc.querySelectorAll("script")) { if (s.at.type && !/javascript/.test(s.at.type) || /^\/_vercel|visit\.js|vendor/.test(s.src)) continue; vm.runInContext(s.src ? read(s.src[0] === "/" ? s.src.slice(1) : "web/" + s.src) : s.textContent, win, { filename: s.src || file }); }
  El.prototype.fire.call({ win, dispatchEvent: (e) => (win.on.load || []).forEach((x) => x.f(e)) }, "load");
  /** Lets every promise under way finish. */
  win.settle = async (n = 12) => { for (let i = 0; i < n; i++) await new Promise((k) => setTimeout(k, 2)); };
  win.type = (e, v) => { e = typeof e === "string" ? win.$(e) : e; e.value = v; e.fire("input"); e.fire("change"); };
  win.add = async (e, ...files) => { e = win.$(e); e.files = files.map(([n, t]) => new File([t], n)); e.fire("input"); e.fire("change"); await win.settle(); };
  win.press = async (e) => { (typeof e === "string" ? win.$(e) : e).click(); await win.settle(); };
  /** Presses "This is right" under every file that waits for it. */
  /** Answers the questions above the tables of columns: said = {part of the question: part of the answer}, else the one marked as likely. */
  win.answer = async (said = {}) => { for (let i = 0; i < 30; i++) { const s = win.document.querySelectorAll("select[data-z]").find((x) => x.value === "?"); if (!s) return; const ask = s.parentNode.textContent, k = Object.keys(said).find((q) => ask.includes(q)), o = s.options.find((x) => (k ? x.textContent.includes(said[k]) : /\(likely\)/.test(x.textContent))); if (!o) throw new Error("no such answer: " + ask); s.value = o.value; s.fire("input"); s.fire("change"); await win.settle(); } };
  win.right = async () => { await win.answer(); for (let i = 0; i < 12; i++) { const b = win.document.querySelector(".right .btn"); if (!b) return; b.click(); await win.settle(); if (win.document.querySelector(".right .btn") === b) return; } };
  /** Works out the result. as = "is": without confirming the columns first. */
  win.submit = async (as) => { if (as !== "is") await win.right(); win.$("f").querySelector("button[type=submit]").click(); await win.settle(); };
  win.shown = (id) => { for (let e = win.$(id); e; e = e.parentNode) if (e.hidden) return false; return !!win.$(id); };
  return win;
}
export const exists = (f) => existsSync(new URL(f, R)), source = read;
