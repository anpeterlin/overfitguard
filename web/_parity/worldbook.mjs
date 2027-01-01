// The same file as a workbook, with numbers, percents and dates typed as Excel holds them, sometimes among other sheets.
import { createRequire } from "node:module";
import { dice } from "./worldreturns.mjs";
const XLSX = createRequire(import.meta.url)("../vendor/xlsx.full.min.js"), flat = (s) => String(s).replace(/\s+/g, " ").trim();
const DAY = 864e5, serial = (y, m, d) => (Date.UTC(y, m - 1, d) - Date.UTC(1899, 11, 30)) / DAY, MON = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
function typed(c, w, d) {
  if (c === "") return null; if (w.comma || /^0\d/.test(c)) return { t: "s", v: c }; let m; const neg = (s) => /^[(\-\u2212]/.test(s), n = c.replace(/[()\u2212\-$,+%\s]/g, "");
  if (/^\(?[+\-\u2212]?\d+\.\d+ ?%\)?$/.test(c)) return { t: "n", v: Number(((neg(c) ? -1 : 1) * Number(n) / 100).toPrecision(12)), z: "0.00%" };
  if (w.dates !== "eu" && (m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(c))) return { t: "n", v: serial(+m[3], +m[1], +m[2]), z: d.fmt }; if ((m = /^(\d{4})-(\d\d)-(\d\d)$/.exec(c))) return { t: "n", v: serial(+m[1], +m[2], +m[3]), z: "yyyy-mm-dd" };
  if ((m = /^([A-Z][a-z]{2})[ -](\d{2}|\d{4})$/.exec(c)) && MON.includes(m[1]) && w.dates !== "mdy") return { t: "n", v: serial(+m[2] < 100 ? 2000 + +m[2] : +m[2], MON.indexOf(m[1]) + 1, 1), z: "mmm yyyy" };
  if (/^\(?[+\-\u2212]?\$?\d[\d,]*(\.\d+)?\)?$/.test(c) && !/,\d{1,2}$/.test(c) && !/^\d{6,8}$/.test(c)) return { t: "n", v: (neg(c) ? -1 : 1) * Number(n), z: /\$/.test(c) ? '"$"#,##0.00' : /\./.test(c) ? "0.00##" : "General" }; return { t: "s", v: c };
}
export function workbook(w) {
  const d = dice(w.seed + 9e6); d.fmt = d.one(["m/d/yyyy", "mm/dd/yyyy", "mmm-yy", "d-mmm-yyyy"]); const down = d.may(0.2) ? d.int(1, 3) : 0, right = d.may(0.15) ? 1 : 0, ws = {}, cells = new Set(); let C = 0;
  w.grid.forEach((r, i) => r.forEach((c, j) => { const x = typed(c, w, d); C = Math.max(C, j); if (x) { ws[XLSX.utils.encode_cell({ r: i + down, c: j + right })] = x; cells.add(flat(c)); } })); ws["!ref"] = XLSX.utils.encode_range({ s: { r: 0, c: 0 }, e: { r: w.grid.length + down, c: C + right } });
  const wb = XLSX.utils.book_new(), k = d.next(), sheet = w.tab || d.one(["Returns", "Net", "Sheet1", "Monthly", "Data"]), cover = XLSX.utils.aoa_to_sheet([["Lakeside Capital"], ["Investor report"], ["Contact", "ops@example.com"]]), notes = XLSX.utils.aoa_to_sheet([["Notes"], ["Net of a 1.50% fee"], ["Assets", 25.4]]);
  if (k < 0.3) XLSX.utils.book_append_sheet(wb, cover, "Cover"); XLSX.utils.book_append_sheet(wb, ws, sheet); if (k > 0.15 && k < 0.45) XLSX.utils.book_append_sheet(wb, notes, "Notes"); return { bytes: XLSX.write(wb, { type: "buffer", bookType: "xlsx" }), name: `f${w.seed}.xlsx`, sheet, cells };
}
