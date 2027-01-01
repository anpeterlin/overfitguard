// The permanent test of the audit's reader: random files of returns as the world writes them (worldreturns.mjs), added to the real page and answered honestly. For each file the tool must give the
// true record, or ask a question whose honest answer leads there, or refuse and name the real reason. It must not say anything about the file that isn't so.
// In CI: 400 fixed files. By hand: WORLD=5000 FROM=100000 node --test web/_parity/check_worldreturns.mjs, which prints the seed of every file it got wrong.
import { test } from "node:test";
import assert from "node:assert/strict";
import { auditPage } from "./auditpage.mjs";
import { world } from "./worldreturns.mjs";
import { createRequire } from "node:module";
import { workbook } from "./worldbook.mjs";

const flat = (s) => String(s).replace(/\s+/g, " ").trim(), num = (s) => { const t = flat(s).replace(/\u2212/g, "-"), neg = /^\(.*\)/.test(t), v = parseFloat(t.replace(/[()$%+]/g, "").replace(",", ".")); return neg ? -v : v; };
const firstOf = (w) => { const v = w.truth.v[0]; return w.units === "decimal" ? v : v * 100; };
/** What a person who knows the file would answer, or an Error when no answer is true. */
export function honest(w) {
  return (q) => {
    const by = (id) => q.options.find((o) => o.id === id), pick = (l, what) => { if (l.length > 1) { const f = l.filter((o) => Math.abs(num((/first entry (\S+)/.exec(o.text) || [])[1]) - firstOf(w)) < 6e-3); if (f.length === 1) return f[0].id; } if (l.length !== 1) throw new Error(`${what}: ${l.length} answers fit among ${q.options.map((o) => o.text).join(" | ")}`); return l[0].id; };
    if (q.kind === "sheet") return pick(q.options.filter((o) => o.name === w.sheet), "sheet " + w.sheet);
    if (q.kind === "name") { if (!w.names) throw new Error("asked for a name in a file without several"); if (w.sums) return pick(q.options.filter((o) => o.id === "all"), "all of them, added up"); return w.renamed ? pick(q.options.filter((o) => o.id === "all"), "one record") : pick(q.options.filter((o) => o.name.split(", ").every((x) => w.who.includes(x)) && !w.all.some((a) => a !== w.who && o.name.split(", ").every((x) => a.includes(x)))), "name " + w.who); }
    if (q.kind === "column") {
      if (w.kind === "years" || w.kind === "turned" || w.kind === "table") { const label = w.rows || w.table; if (!label && w.tables < 2) { throw new Error("asked which table in a file with one: " + q.options.map((o) => o.name).join(" | ")); } const own = q.options.filter((o) => o.name === label); return pick(own.length ? own : q.options.filter((o) => o.name.includes(label)), "table " + label); }
      if (w.single) throw new Error("asked which column in a file with one: " + q.options.map((o) => o.name).join(" | ")); return pick(q.options.filter((o) => o.name === flat(w.column)), "column " + w.column);
    }
    if (/first month/.test(q.text)) { if (!w.begins) throw new Error("asked which year a table begins in"); return pick(q.options.filter((o) => o.text.includes(w.begins)), "the first month"); }
    if (q.kind === "flows") return w.flows || null; const f = (s) => { const m = /^(Up|Down) ([\d,.]+)%/.exec(s); return m ? (m[1] === "Up" ? 1 : -1) * parseFloat(m[2].replace(/,/g, "")) : NaN; };
    if (/percents\?/.test(q.text) && by("noticePct") && !by("noticeDollar")) { if (w.units === "signed" || w.values) throw new Error("asked about percents: " + q.text); if (w.units === "percent") return "noticePct"; if (by("noticeDecimal")) return "noticeDecimal"; throw new Error("no true answer about percents"); }
    if (/running total/.test(q.text)) { if (w.answer === "total") { const o = q.options.filter((x) => x.id !== "noticeAsis"); if (o.length === 1) return o[0].id; const up = 100 * (w.truth.v.reduce((a, x) => a * (1 + x), 1) - 1), p = o.filter((x) => Math.abs(f(x.text) - up) < 0.02 * Math.abs(up) + 0.02); if (p.length !== 1) throw new Error("running total: " + q.text); return p[0].id; } if (w.answer === "level") { const o = by("level"); if (!o) throw new Error("no true answer: " + q.text); return o.id; } return by("noticeAsis") ? "noticeAsis" : null; }
    if (by("noticeConvert") && w.answer === "level") return "noticeConvert"; if (/Sharpe ratio would be/.test(q.text)) return "noticeAsis"; throw new Error("no true answer to: " + q.text);
  };
}
/** The returns that a mark, or a column such as Status, says are estimates. */
const marked = (w) => (w.renamed ? (w.estimated || 0) + Math.max(w.marks || 0, w.estimated || 0) : Math.max(w.marks || 0, w.estimated || 0));
/** What is wrong with what the page did. [] when nothing is. */
export function faults(w, r) {
  const o = [], t = w.truth, all = [r.err, r.read, r.unused, r.why, ...(r.notes || [])].filter(Boolean).join(" "); if (r.stuck) return ["a question that comes back"];
  if (w.refuse) return w.refuse.test(r.err) ? [] : [r.shown ? "read a file that can’t be read" : "refused for another reason: " + (r.err || JSON.stringify(r.asked))];
  if (!r.shown) return w.damage && w.says.test(r.err) ? [] : ["refused: " + (r.err || "?")];
  const lost = w.damage === "text", want = t.v.map((v, i) => [v, t.when[i]]).filter((x, i) => !lost || i !== w.lostAt), near = w.near || 1e-9;
  if (r.values.length !== want.length) o.push(`${r.values.length} returns, not ${want.length}`); else { const i = r.values.findIndex((x, k) => Math.abs(x - want[k][0]) > near); if (i >= 0) o.push(`return ${i} is ${r.values[i]}, not ${want[i][0]}`); }
  if (w.damage) { if (!w.says.test(all)) o.push("the damage isn’t named: " + all.slice(0, 200)); if (r.signed && r.signed.attestation) o.push("a report for a damaged file"); return w.damage === "twice" ? o.filter((x) => !/returns, not/.test(x)) : o; }
  if (r.freq !== t.ppy) o.push(`frequency ${r.freq}, not ${t.ppy}`);
  if (w.sums) return r.signed && r.signed.attestation ? [...o, "a report for a list of trades"] : o;      // added up by day on the page, and never signed
  if (!r.days) o.push("no dates"); else if (!o.length) { const k = t.ppy === 12 && !w.exact ? 7 : 10, i = r.days.findIndex((x, j) => x.slice(0, k) !== want[j][1].slice(0, k)); if (i >= 0 && t.ppy !== 4) o.push(`date ${i} is ${r.days[i]}, not ${want[i][1]}`); }
  const text = r.signed && r.signed.attestation ? r.signed.attestation.asserted.submitted.text : [], says = r.read + " " + r.unused, bad = /didn\u2019t use everything|missing|not in order|could not read|in the future|before 1900|two returns|looks closed|no row for|no return for|don\u2019t show how often/.exec(all); if (bad) o.push("a false alarm: " + all.slice(Math.max(0, bad.index - 60), bad.index + 260));
  if (t.ppy !== 4 && /REAL/.test(r.verdict) && !/CURVE|LIKELY OVERFIT/.test(r.verdict) && !text.length) o.push("no report: " + (r.why || (r.signed && r.signed.error) || r.banner));
  const cells = new Set(w.cells || w.grid.flat().map(flat)), quotes = [...(text.join(" ") + " " + r.read).matchAll(/\u201c([^\u201d]*)\u201d/g)].map((m) => flat(m[1])); for (const x of quotes) if (!cells.has(x) && x !== w.name && x !== flat(w.column || "") && !(w.made || []).includes(x) && ![...cells].some((c) => /^\d{4}\W/.test(c) && c.slice(4).trim() === x) && x !== w.sheet && !x.endsWith("\u2026")) o.push(`quotes “${x}”, which isn’t in the file`);
  const says2 = text.join(" "), count = (re) => { const m = re.exec(says2); return m && Number(m[1].replace(/,/g, "")); }, tables = count(/file has (\d+) such tables/), rows = count(/rows for ([\d,]+) names/), marks = count(/marks (\d+) return/);
  if (tables && tables !== w.tables) o.push(`says ${tables} tables, not ${w.tables}`); if (rows && rows !== w.names) o.push(`says ${rows} names, not ${w.names}`); if (text.length && w.names && !w.renamed && !w.sums && !rows) o.push("doesn’t say whose rows"); if (text.length && w.renamed && !/one record/.test(says2)) o.push("doesn’t say that the names are one record"); if (text.length && w.tables > 1 && !tables) o.push("doesn’t say how many tables");
  if (text.length) for (const x of w.quoted || []) if (!text.join(" ").includes(x)) o.push(`the report doesn’t say “${x}”`);
  const claims = (says2.match(/(stands|says [^.]*) beside \d/g) || []).length; if (w.claims !== undefined && text.length && claims !== w.claims) o.push(`makes ${claims} claims, not ${w.claims}: ` + says2.slice(0, 400));
  const about = /\u201d stands |\u201d says |puts a mark|The file says/.exec(says2), claim = /puts a mark|stands (above|beside) \d|says \u201c[^\u201d]*\u201d beside/.exec(says2); if (w.clean && about) o.push("says something about the returns that the file doesn’t: " + says2.slice(Math.max(0, about.index - 80), about.index + 160)); if (w.loose && text.length && (claim || !/It may not be about these returns/.test(says2))) o.push("takes a loose line for a fact");
  if (text.length && (marks || 0) !== marked(w)) o.push(`says ${marks || 0} marked returns, not ${marked(w)}`); void says; return o;
}
const p = await auditPage(), T = createRequire(import.meta.url)("../trackrecord.js");
export async function trial(seed, book) {
  const w = world(seed); let file = w.text, name = w.name; if (w.book || book) { const b = workbook(w); file = b.bytes; name = b.name; Object.assign(w, { name, sheet: b.sheet, cells: b.cells }, w.tabSays ? { clean: false, quoted: [`The sheet is named “${w.tab}”`] } : {}); }
  let r; try { r = await p.go(name, file, honest(w)); } catch (e) { return { w, r: { asked: [] }, bad: [/ReferenceError|TypeError|RangeError/.test(e.name) || !/^(asked|no true|sheet|name|table|column|one record|running)/.test(e.message) ? "crash: " + e.stack.slice(0, 300) : e.message] }; } return { w, r, bad: faults(w, r) };
}
if (!process.env.LIB) test("random files of returns: read right, asked about, or refused for the real reason", async () => {
  const n = Number(process.env.WORLD) || 400, from = Number(process.env.FROM) || 1, c = { files: n, asked: 0, refused: 0, right: 0, reports: 0, books: 0 }, wrong = [];
  for (let s = from; s < from + n; s++) { const { w, r, bad } = await trial(s); c.books += w.book ? 1 : 0; if (r.asked.some((q) => q.kind !== "flows")) c.asked++; if (!r.shown) c.refused++; if (r.signed && r.signed.attestation) c.reports++; if (bad.length) wrong.push(`seed ${s} (${w.kind}${w.book ? ", workbook" : ""}): ${bad.join("; ").slice(0, 420)}`); else c.right++; }
  console.log(JSON.stringify(c)); if (wrong.length) console.log(wrong.join("\n")); assert.equal(wrong.length, 0, wrong.length + " files, their seeds above");
});
/** The same files in the fact sheet and the track record check: what we say a column holds before the person has answered, and what it really holds. */
export function firm(w) {
  let g, r = null; try { r = T.read(w.text); g = r.grid; } catch (e) { if (e.name !== "ProofError") throw e; g = e.grid; if (w.late && /has nothing (on|for)/.test(e.message)) return ["refuses a fund that is younger than its index: " + e.message]; } if (!g) return null; const t = w.truth, net = t.v.map((v) => v * 100), same = (l, v) => l.length > 5 && l.filter((x) => v.some((y) => Math.abs(x - y) < 6e-3)).length > 0.98 * l.length, o = [];
  if (w.late && r && r.D.length !== t.v.length) o.push(`${r.D.length} months of a younger fund, not ${t.v.length}`);
  for (const q of T.columnTable.columns(g)) { if (!["gross", "net", "bench"].includes(q.use)) continue; const k = w.units === "decimal" ? 100 : 1, l = g.rows.map((r) => num(r.c[q.j] || "") * k).filter(isFinite), is = [["net", net], ["gross", t.gross], ["bench", t.bench]].filter(([, v]) => same(l, v)).map(([n]) => n); if (w.unsaid && q.use !== "bench") o.push(`takes “${q.name}” for ${q.use}, which nothing says`); if (is.length === 1 && is[0] !== q.use) o.push(`takes “${q.name}” for ${q.use}, and it is ${is[0]}`); }
  return o;
}
if (!process.env.LIB) test("the same files in the fact sheet and the track record check: no column is taken for what it isn't", () => {
  const n = (Number(process.env.WORLD) || 400) * 3, from = Number(process.env.FROM) || 1, wrong = []; let read = 0; for (let s = from; s < from + n; s++) { const w = world(s); if (["across", "broker", "analyst", "values", "whole"].includes(w.kind) || w.sums || w.names > 1) continue; const bad = firm(w); if (!bad) continue; read++; if (bad.length) wrong.push(`seed ${s} (${w.kind}): ${bad.join("; ")}`); }
  if (wrong.length) console.log(wrong.slice(0, 40).join("\n")); assert.equal(wrong.length, 0, wrong.length + " files"); assert.ok(read > n / 3, read + " files were read");
});
