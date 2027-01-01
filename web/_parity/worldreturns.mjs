// Files of returns as the world writes them, each with the truth known beforehand. A random true record is laid out at random: headings from lists of synonyms, extra columns
// that add up, totals, titles, notes, several names, several tables, dates and numbers in every common style. For check_worldreturns.mjs and tests/test_world.py.
// Nothing here may come from the reader it tests: its words and its functions would hide its faults.

export function dice(seed) {
  let a = seed >>> 0; const next = () => { a = (a + 0x6d2b79f5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  for (let i = 0; i < 5; i++) next();
  const d = { next, int: (lo, hi) => lo + Math.floor(next() * (hi - lo + 1)), may: (p) => next() < p, one: (l) => l[Math.floor(next() * l.length)], some: (l, n) => d.mix(l).slice(0, n), mix: (l) => { const o = [...l]; for (let i = o.length - 1; i > 0; i--) { const j = Math.floor(next() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; } return o; }, normal: () => Math.sqrt(-2 * Math.log(1 - next())) * Math.cos(2 * Math.PI * next()) };
  return d;
}
const DAY = 864e5, iso = (t) => new Date(t).toISOString().slice(0, 10), two = (n) => String(n).padStart(2, "0"), utc = (y, m, d) => Date.UTC(y, m, d), round = (x, n) => Number(x.toFixed(n));
const LONG = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"], SHORT = LONG.map((m) => m.slice(0, 3));

// ---- words ----
const W = {
  date: ["Date", "As Of Date", "As of", "Month", "Month End", "Period", "Period End", "Period Ending", "Valuation Date", "Reporting Date", "Month Ending", "AsOfDate", "Performance Date", "Month-End Date", "Date (MM/DD/YYYY)", "Eval Date", "end_date", "Reporting Period", "Perf Month"],
  net: ["Net Return", "Net", "Net TWR", "Net of Fees", "Monthly Net Return", "Return (Net)", "Composite Net Return", "Net Performance", "Net ROR", "Rate of Return (Net)", "After Fees", "Portfolio Return (Net of Fees)", "TWR Net", "Net Rtn", "net_return", "Net Total Return", "Fund Net Return", "Net-of-Fee Return", "Return Net of Fees"],
  gross: ["Gross Return", "Gross", "Gross TWR", "Gross of Fees", "Return (Gross)", "Before Fees", "Gross Performance", "TWR Gross", "gross_return", "Composite Gross Return", "Return Gross of Fees"],
  solo: ["Return", "Returns", "Performance", "ROR", "Perf", "TWR", "Total Return", "Monthly Return", "Rtn", "Lakeside Core Equity", "Fund", "Portfolio Return", "Composite Return", "Time-Weighted Return", "Mthly Return", "Strategy", "Net"],
  bench: ["S&P 500", "S&P 500 TR", "Benchmark", "Russell 2000", "MSCI ACWI", "Index", "Policy Benchmark", "HFRI FWC", "60/40 Blend", "Bloomberg US Agg", "Benchmark Return", "SPX", "Blended Index", "Custom Benchmark"],
  open: ["Beginning Market Value", "Opening Value", "BMV", "Starting Balance", "Beg MV", "Beginning Value", "Opening Balance ($)", "Start Value"], close: ["Ending Market Value", "Closing Value", "EMV", "Ending Balance", "End MV", "Ending Value", "Closing Balance ($)", "Fund Assets", "AUM ($M)", "Composite Assets"],
  flow: ["Net Flows", "Contributions/Withdrawals", "Net Cash Flow", "Flows", "Net Additions"], fee: ["Fees", "Management Fee", "Advisory Fees", "Mgmt Fee ($)", "Expenses"], count: ["# of Accounts", "Number of Portfolios", "Accounts", "No. of Accts", "Portfolios"], ytd: ["YTD Return", "YTD", "Year to Date", "YTD %"], cum: ["Cumulative Return", "Since Inception", "ITD Return", "Cum. Return"], risk: ["Dispersion", "3 Yr Std Dev", "Internal Dispersion", "Volatility (12m)"], excess: ["Excess Return", "Difference", "Alpha", "Over/Under", "Value Added", "+/-"],
  status: ["Status", "Final?", "Est/Actual", "Data Status"], note: ["Notes", "Comment", "Comments", "Remarks"], owner: ["Custodian", "Portfolio Manager", "Currency", "Source", "Administrator"],
  name: ["Portfolio", "Account", "Account Name", "Composite", "Fund", "Fund Name", "Strategy", "Client", "Entity", "Share Class", "Series", "Product", "Sleeve", "Vehicle", "Group", "Ptf", "Description", "Investment", "Program", "Relationship", "Name", "Composite Name", "acct_name", "Mandate"], code: ["Account #", "Account Number", "Portfolio Code", "Acct No.", "Fund ID", "Composite ID", "Account ID", "Client Number"],
  firm: ["Lakeside Capital Management LLC", "Lakeside Core Equity LP", "Harbor Point Advisors", "Northgate Partners, L.P.", "Meridian Macro Fund", "Cedar Ridge Wealth"], report: ["Monthly Performance Report", "Performance Summary", "Historical Returns", "Monthly Returns", "Composite Performance", "Net Monthly Performance (%)", "Track Record", "Investor Report - November"],
  names: ["Smith IRA", "Jones Trust", "Total Portfolio", "Total Equity Composite", "Max Growth", "Min Vol Equity", "Average Risk", "Best Ideas", "Core Fixed Income", "Growth & Income", "Lakeside LP - Class A", "Sum of Accounts", "Mean Reversion", "Median Term Bond", "Smith Family Trust", "Household Total", "Annual Income Fund", "Positive Impact", "Cumulative Growth Fund", "Garcia 401(k)", "Large Cap Value", "High Yield", "Small Cap", "Core Plus", "Alpha", "Beta Neutral", "Dynamic Allocation", "Net Lease Fund", "Yearly Dividend Growers", "The Lee Foundation", "ESG Balanced", "Standard Deviation Partners", "Minimum Volatility", "Grand Total", "Total"],
  indexed: ["S&P 500 TR", "Russell 1000", "MSCI World", "Benchmark", "Blended Benchmark", "HFRX Global"],
  pre: ["Currency: USD", "Inception Date: 1/1/2015", "Account: 1234567", "Base Currency,USD", "Prepared by: Operations", "CONFIDENTIAL", "For institutional use only", "Report ID: 88213", "Run date: 12/02/2026 08:14"],
  foot: ["* Estimated", "Past performance is not indicative of future results.", "Source: fund administrator.", "Returns are net of a 1.50% management fee and a 20% incentive fee, and include dividends.", "Performance prior to 2016 is that of a predecessor account.", "Please see disclosures on page 4.", "Net returns reflect the deduction of actual fees.", "(e) = estimate", "Returns for periods of less than 1 year are not annualized."],
  stat: ["Annualized Return", "Annualized Volatility", "Sharpe Ratio", "Sortino Ratio", "Max Drawdown", "Best Month", "Worst Month", "Average", "Average Month", "Std Dev", "Total", "Cumulative Return", "Mean", "Median", "% Positive Months", "Correlation to S&P 500", "Beta", "Alpha", "Since Inception", "Count", "CAGR", "Up Months", "Downside Deviation", "Ann. Return", "Ann. Vol", "Skewness", "Winning Months", "Minimum", "Maximum", "Compound Annual Return"],
  span: ["1 Month", "3 Month", "QTD", "YTD", "1 Year", "3 Year", "5 Year", "Since Inception", "ITD", "MTD", "6 Mo", "1 Yr", "3 Yr", "Inception", "1Y", "3Y", "Last 3 Months", "Annualized", "10 Year"], lead: ["", "Annualized", "Trailing Returns", "Period", "As of 11/30/2026", "Performance", "Fund", "Returns (%)", "Class", "Trailing", "Annualized Returns", "Performance Summary", "Net of Fees", "Period Returns", "Total Return", "Name"],
  year: ["Year", "", "Calendar Year", "YEAR", "Yr", "Fiscal Year", "Date", "Net", "Returns", "Year / Month", "Net Returns", "Period", "Net (%)"], total: ["YTD", "Year", "Total", "Annual", "Full Year", "Cal Yr", "YTD Return", "Yr", "Year Total", "CY Return"],
};

// ---- the true record ----
function gone(y) {      // days on which New York is closed
  const nth = (m, wd, n) => { let d = utc(y, m, 1); while (new Date(d).getUTCDay() !== wd) d += DAY; return d + (n - 1) * 7 * DAY; }, last = (m, wd) => { let d = utc(y, m + 1, 0); while (new Date(d).getUTCDay() !== wd) d -= DAY; return d; }, seen = (d, sat = true) => { const w = new Date(d).getUTCDay(); return w === 6 ? (sat ? d - DAY : 0) : w === 0 ? d + DAY : d; };
  const a = y % 19, b = Math.floor(y / 100), c = y % 100, d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3), h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4, l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451), x = h + l - 7 * m + 114;
  return [seen(utc(y, 0, 1), false), nth(0, 1, 3), nth(1, 1, 3), utc(y, Math.floor(x / 31) - 1, (x % 31) + 1) - 2 * DAY, last(4, 1), ...(y > 2021 ? [seen(utc(y, 5, 19))] : []), seen(utc(y, 6, 4)), nth(8, 1, 1), nth(10, 4, 4), seen(utc(y, 11, 25)), ...(y === 2025 ? [utc(2025, 0, 9)] : []), ...(y === 2018 ? [utc(2018, 11, 5)] : [])];
}
function record(d, ppy) {
  let when = [];
  if (ppy === 12 || ppy === 4) { const n = ppy === 4 ? d.int(20, 60) : d.may(0.1) ? d.int(14, 40) : d.int(61, 130), end = utc(2026, 11, 0) - (d.may(0.5) ? 0 : d.int(0, 40) * 30 * DAY), y = new Date(end).getUTCFullYear(), m = new Date(end).getUTCMonth(), q = ppy === 4 ? m - (m % 3) - 1 : m; for (let i = n - 1; i >= 0; i--) when.push(utc(y, q + 1 - i * (12 / ppy), 0)); }
  else if (ppy === 52) { const n = d.int(70, 260); let t = utc(2026, 10, 27) - d.int(0, 60) * 7 * DAY; for (let i = n - 1; i >= 0; i--) when.push(t - i * 7 * DAY); }
  else { const y = d.int(2017, 2024), n = d.int(90, 480), shut = new Set([y, y + 1, y + 2].flatMap(gone)); for (let t = utc(y, d.int(0, 11), 3); when.length < n; t += DAY) if (new Date(t).getUTCDay() % 6 && !shut.has(t)) when.push(t); }
  const s = Math.sqrt(12 / ppy), mean = (0.9 * 12) / ppy, vol = d.one([1.1, 1.5, 1.9]) * s, make = (m, v) => when.map(() => round(Math.max(-14, Math.min(14, m + v * d.normal())), 2)), net = make(mean, vol);
  return { when, ppy, net, gross: net.map((x) => round(x + 1.2 / ppy + 0.01, 2)), bench: make(mean * 0.6, vol * 1.6), make: () => make(mean * 0.7, vol * 1.3) };
}

// ---- how a date and a number are written ----
const DATES = {      // `month`: only the month can be read back
  iso: (t) => iso(t), us: (t) => { const [y, m, x] = iso(t).split("-"); return `${m}/${x}/${y}`; }, us2: (t) => { const [y, m, x] = iso(t).split("-"); return `${+m}/${+x}/${y}`; }, usy: (t) => { const [y, m, x] = iso(t).split("-"); return `${+m}/${+x}/${y.slice(2)}`; }, eu: (t) => { const [y, m, x] = iso(t).split("-"); return `${x}/${m}/${y}`; }, dot: (t) => { const [y, m, x] = iso(t).split("-"); return `${x}.${m}.${y}`; },
  dmy: (t) => { const [y, m, x] = iso(t).split("-"); return `${x}-${SHORT[m - 1]}-${y}`; }, dmyy: (t) => { const [y, m, x] = iso(t).split("-"); return `${x}-${SHORT[m - 1]}-${y.slice(2)}`; }, words: (t) => { const [y, m, x] = iso(t).split("-"); return `${LONG[m - 1]} ${+x}, ${y}`; }, compact: (t) => iso(t).replace(/-/g, ""), clock: (t) => iso(t) + " 00:00:00",
  my: (t) => { const [y, m] = iso(t).split("-"); return `${SHORT[m - 1]} ${y}`; }, mdy: (t) => { const [y, m] = iso(t).split("-"); return `${SHORT[m - 1]}-${y.slice(2)}`; }, full: (t) => { const [y, m] = iso(t).split("-"); return `${LONG[m - 1]} ${y}`; }, ym: (t) => iso(t).slice(0, 7), yyyymm: (t) => iso(t).slice(0, 7).replace("-", ""), slash: (t) => { const [y, m] = iso(t).split("-"); return `${m}/${y}`; },
};
const WHOLE = ["iso", "us", "us2", "usy", "eu", "dot", "dmy", "dmyy", "words", "compact", "clock"], MONTHLY = ["my", "mdy", "full", "ym", "yyyymm", "slash"];
/** A way to write returns: { put: 0.46 -> its cell, units, head: what the heading must carry }. */
function numbers(d, comma) {
  const k = d.next(), minus = d.one(["-", "-", "-", "\u2212", "("]), wrap = (x, s) => (x < 0 ? (minus === "(" ? `(${s})` : minus + s) : s), at = (x, n) => { const s = Math.abs(x).toFixed(n); return comma ? s.replace(".", ",") : s; };
  if (k < 0.5) { const plus = d.may(0.06), gap = d.may(0.04) ? " " : ""; return { put: (x) => (plus && x > 0 ? "+" : "") + wrap(x, at(x, 2) + gap + "%"), units: "signed" }; }
  if (k < 0.72) return { put: (x) => wrap(x, at(x, 2)), units: "percent", head: true };
  if (k < 0.82) return { put: (x) => wrap(x, at(x, 2)), units: "percent" };
  return { put: (x) => wrap(x, at(x / 100, 4)), units: "decimal" };
}
const money = (d) => { const k = d.one(["$", "", ","]); return (x) => { const s = Math.abs(x).toFixed(2), t = k ? s.replace(/\B(?=(\d{3})+(?!\d))/g, ",") : s; return (x < 0 ? "-" : "") + (k === "$" ? "$" : "") + t; }; };
const grow = (l) => 100 * (l.reduce((a, x) => a * (1 + x / 100), 1) - 1), stat = (d, num) => (/ratio|beta|corr|skew|count/i.test("") ? "" : d.may(0.5) ? num.put(round(d.next() * 20 - 4, 2)) : (d.next() * 3).toFixed(2));

// ---- the parts of a sheet: a grid of cells, blank rows as [] ----
function preamble(d, w) { const o = []; if (d.may(0.45)) { o.push([d.one(W.firm)]); if (d.may(0.5)) o.push([d.one(W.report)]); for (const x of d.some(W.pre, d.int(0, 2))) o.push(x.split(",")); if (d.may(0.6)) o.push([]); } w.titles = o.filter((r) => r.length).map((r) => r[0]); return o; }
function footnotes(d) { return d.may(0.4) ? [...(d.may(0.6) ? [[]] : []), ...d.some(W.foot, d.int(1, 3)).map((x) => [x])] : []; }
function statistics(d, num, at) {      // `at`: the column of the returns, or a table of its own
  const l = d.some(W.stat, d.int(1, 6)); if (at !== undefined) return l.map((s) => { const r = [s]; while (r.length < at) r.push(""); r[at] = stat(d, num); return r; });
  return [[], ...(d.may(0.6) ? [[d.one(["Statistic", "Statistics", "Risk Statistics", "Measure", ""]), "Fund", d.one(W.bench)]] : []), ...l.map((s) => [s, stat(d, num), stat(d, num)])];
}
/** Returns to date below or above a year table: the block that was once read as tables of its own. */
function trailing(d, num, w) {
  const spans = d.some(W.span, d.int(3, 8)), who = d.some(["Fund", "Net", w.firm || "Lakeside LP", "Lakeside (Net)", "S&P 500", "S&P 500 TR", "Class A", "Gross", "Benchmark"], d.int(1, 3));
  return [...(d.may(0.3) ? [[d.one(["Trailing Returns", "Annualized Performance", "Period Returns", "Performance Summary"])]] : []), [d.one(W.lead), ...spans], ...who.map((n) => [n, ...spans.map(() => (d.may(0.08) ? d.one(["", "-", "N/A"]) : num.put(round(d.next() * 24 - 5, 2))))])];
}
function other(d, num) {      // what else a tear sheet holds
  const k = d.int(0, 4), ys = [2021, 2022, 2023, 2024, 2025];
  if (k === 0) return [["Top Holdings", d.one(["Weight", "% of Fund"])], ...["Apple Inc", "Microsoft Corp", "NVIDIA", "Amazon.com"].map((n) => [n, (2 + d.next() * 4).toFixed(1) + "%"])];
  if (k === 1) return [["Sector", "Fund", "Index"], ...["Technology", "Health Care", "Financials", "Energy"].map((n) => [n, (d.next() * 30).toFixed(1) + "%", (d.next() * 30).toFixed(1) + "%"])];
  if (k === 2) return [["Drawdowns"], ["Peak", "Trough", "Depth", "Recovery"], ["Feb 2020", "Mar 2020", num.put(-7.1), "Aug 2020"], ["Jan 2022", "Sep 2022", num.put(-9.3), "Jul 2023"]];
  if (k === 3) return [["Calendar Year Returns", ...ys.map(String)], ["Fund", ...ys.map(() => num.put(round(d.next() * 20, 2)))], ["S&P 500", ...ys.map(() => num.put(round(d.next() * 20, 2)))]];
  return [["Exposure", "Long", "Short", "Net"], ["Equity", "85.0%", "-32.0%", "53.0%"], ["Credit", "12.0%", "-4.0%", "8.0%"]];
}
const block = (d, rows) => [...Array.from({ length: d.int(1, 3) }, () => []), ...rows];

// ---- layouts ----
/** One row for each date. */
function long(d, w, rec, names) {
  const semi = w.semi = d.may(0.1), num = numbers(d, w.comma = semi && d.may(0.7)), cash = money(d), monthly = rec.ppy === 12, style = monthly && d.may(0.35) ? d.one(MONTHLY) : d.one(WHOLE), tag = (h) => (num.head ? d.one([h + " (%)", h + " %", "% " + h, h + " (pct)"]) : num.units === "decimal" && d.may(0.2) ? h + " (decimal)" : h);
  Object.assign(w, { units: num.units, dates: style }); const n = rec.when.length, cols = [], used = {}, col = (kind, cell, head) => { const h = head || d.one(W[kind].filter((x) => !used[x.toLowerCase()])); used[h.toLowerCase()] = 1; const c = { kind, head: h, cell }; cols.push(c); return c; };
  const both = d.may(0.45), returns = tag(d.one(both ? W.net : W.solo)); w.column = returns; used[returns.toLowerCase()] = 1; const own = (r, i) => r.v[i];
  if (names) names.columns.forEach((c, k) => col("name", (r) => r.name.cells[k], c)); else if (d.may(0.2)) { const one = d.one(W.names); w.constant = one; col("name", () => one); }
  const split = monthly && d.may(0.08), range = !split && monthly && d.may(0.07);
  if (split) { col("date", (r, i) => iso(r.when[i]).slice(0, 4), "Year"); const nm = d.may(0.5); col("date", (r, i) => { const m = +iso(r.when[i]).slice(5, 7); return nm ? SHORT[m - 1] : String(m); }, "Month"); }
  else if (range) { col("date", (r, i) => DATES[WHOLE.includes(style) ? style : "us"](utc(...iso(r.when[i]).split("-").map((x, k) => (k === 1 ? x - 1 : k === 2 ? 1 : +x)))), d.one(["Start Date", "Period Start", "From", "Begin Date"])); col("date", (r, i) => DATES[WHOLE.includes(style) ? style : "us"](r.when[i]), d.one(["End Date", "Period End", "To", "Thru"])); }
  else col("date", (r, i) => DATES[style](r.when[i]), rec.ppy === 12 ? undefined : d.one(["Date", "Trade Date", "Valuation Date", "As Of Date", "Period End"]));
  if (monthly && !split) w.exact = WHOLE.includes(style);
  if (!split && !range && w.exact && d.may(0.05)) { const j = d.one([" - ", " to ", " \u2013 "]), c = cols[cols.length - 1]; c.cell = (r, i) => DATES[style](utc(...iso(r.when[i]).split("-").map((x, k) => (k === 1 ? x - 1 : k === 2 ? 1 : +x)))) + j + DATES[style](r.when[i]); }
  cols.push({ kind: "net", head: returns, cell: (r, i) => num.put(own(r, i)) + (r.mark && r.mark[i] || "") });
  if (both && d.may(0.6)) col("gross", (r, i) => num.put(round(own(r, i) + 0.11, 2)), tag(d.one(W.gross)));
  if (d.may(0.25) && !(names && names.index)) col("bench", (r, i) => num.put(rec.bench[i]), d.may(0.5) ? tag(d.one(W.bench)) : undefined);
  if (d.may(0.2)) { const open = col("open", (r, i) => cash(r.worth[i][0])); col("flow", (r, i) => cash(r.worth[i][1])); const close = col("close", (r, i) => cash(r.worth[i][2])); if (d.may(0.3)) cols.splice(cols.indexOf(open), 1); void close; }
  if (d.may(0.08)) col("fee", (r, i) => cash(round(r.worth[i][0] * 0.0008, 2)));
  if (monthly && d.may(0.1)) col("ytd", (r, i) => { const y = iso(r.when[i]).slice(0, 4), l = r.v.filter((_, k) => k <= i && iso(r.when[k]).slice(0, 4) === y); return num.put(round(grow(l), 2)); });
  if (d.may(0.08)) col("cum", (r, i) => num.put(round(grow(r.v.slice(0, i + 1)), 2))); if (d.may(0.06)) col("count", (r, i) => String(12 + Math.floor(i / 9))); if (d.may(0.05)) col("risk", (r, i) => num.put(round(1 + (i % 7) / 9, 2))); if (d.may(0.05) && cols.some((c) => c.kind === "bench")) col("excess", (r, i) => num.put(round(own(r, i) - rec.bench[i], 2)));
  if (d.may(0.1)) { const words = d.one([["Final", "Estimate"], ["Actual", "Estimated"], ["F", "E"], ["Final", "Preliminary"]]), k = d.int(1, 2); w.estimated = k; col("status", (r, i) => (i >= r.when.length - k ? words[1] : words[0])); }
  if (d.may(0.07)) { const at = d.int(3, n - 3), t = d.one(["new prime broker", "fund restructured", "2 accounts joined", "Fee change to 1.25%"]); col("note", (r, i) => (i === at ? t : "")); } if (d.may(0.08)) { const v = d.one([["USD"], ["Schwab", "Fidelity"], ["J. Lee", "M. Ortiz"]]); col("owner", (r, i) => v[i < n / 2 ? 0 : v.length - 1], v[0] === "USD" ? "Currency" : v[0] === "Schwab" ? "Custodian" : "Portfolio Manager"); }
  let order = cols; if (d.may(0.35)) order = d.mix(cols); else if (names && d.may(0.4)) order = [...cols.filter((c) => c.kind === "date"), ...cols.filter((c) => c.kind !== "date")];
  if (range || split) { const dd = order.filter((c) => c.kind === "date").sort((a, b) => cols.indexOf(a) - cols.indexOf(b)); let k = 0; order = order.map((c) => (c.kind === "date" ? dd[k++] : c)); }
  if (d.may(0.04)) order.splice(d.int(1, order.length), 0, { kind: "blank", head: "", cell: () => "" });
  if (d.may(0.05)) order.unshift({ kind: "row", head: d.one(["#", "Row", ""]), cell: (r, i) => String(r.first + i + 1) });
  const down = w.down = d.may(0.25); let seq = 0; const series = (names ? names.list : [{ v: rec.net, when: rec.when }]).map((r) => { r.first = seq; seq += r.when.length; let v = d.one([1e6, 25e6, 480000]) * (1 + d.next()); r.worth = r.v.map((x) => { const o = round(v, 2), f = d.may(0.15) ? round((d.next() - 0.4) * 0.05 * v, 2) : 0; v = round(o * (1 + x / 100) + f, 2); return [o, f, v]; }); return r; });
  if (d.may(0.12)) { const k = d.int(1, 2), m = d.one([" (e)", "*", " (est.)", " est", "E", "A"]); for (const r of series) r.mark = r.v.map((_, i) => (i >= r.v.length - k ? m : "")); w.marks = m === "A" ? 0 : k; if (w.renamed) series[0].mark = []; }
  const row = (r, i) => order.map((c) => c.cell(r, i)); let body = [], at = order.findIndex((c) => c.kind === "net"), first = order.findIndex((c) => c.kind === "date"), years = !names && !w.damage && monthly && !split && !range && d.may(0.09), lines = !names && !w.damage && monthly && !split && !range && !years && d.may(0.05); if (lines) w.exact = false;
  const list = (r) => { const o = r.when.map((_, i) => row(r, i)); if (years) { const out = [], label = d.one([(y) => y + " Total", (y) => "Total " + y, (y) => "Year " + y, (y) => y, (y) => y + " YTD", (y) => "FY" + y]); r.when.forEach((t, i) => { out.push(o[i]); const y = iso(t).slice(0, 4), m = +iso(t).slice(5, 7); if (m === 12 || i === r.when.length - 1) { const s = order.map(() => ""); s[first] = label(y); s[at] = num.put(round(grow(r.v.filter((_, k) => k <= i && iso(r.when[k]).slice(0, 4) === y)), 2)); out.push(s); } }); return out; } return o; };
  if (names && names.mixed) { const all = series.flatMap((r) => r.when.map((t, i) => ({ t, r, i }))).sort((a, b) => a.t - b.t || series.indexOf(a.r) - series.indexOf(b.r)); body = all.map((x) => row(x.r, x.i)); if (down) body.reverse(); }
  else series.forEach((r, k) => { let l = list(r); if (down) l.reverse(); if (names && names.lines) { if (k && d.may(0.6)) body.push([]); body.push([r.name.cells[0]]); if (k === 0 || names.again) body.push(order.map((c) => c.head)); } else if (k && names && names.gap) body.push([]); if (lines) { const nm = d.one([SHORT, LONG]), ix = r.when.map((_, i) => i); if (down) ix.reverse(); let was = ""; l = l.flatMap((c, i) => { const [y, m] = iso(r.when[ix[i]]).split("-"), n = c.slice(); n[first] = nm[m - 1]; const o = y === was ? [n] : [order.map((_, q) => (q === first ? y : "")), n]; was = y; return o; }); } body.push(...l); if (names && names.sub) { const s = order.map(() => ""); s[0] = d.one(["Total", "Average", "Subtotal"]); s[at] = num.put(round(grow(r.v), 2)); if (at) body.push(s); } });
  const heads = order.map((c) => c.head), o = preamble(d, w); if (!(names && names.lines)) o.push(heads); else if (o.length && o[o.length - 1].length) o.push([]); o.push(...body);
  if (d.may(0.25) && at > 0 && !order.slice(0, at).some((c) => c.kind === "blank")) { if (d.may(0.4)) o.push([]); o.push(...statistics(d, num, at)); } o.push(...footnotes(d));
  w.single = order.filter((c) => ["net", "gross", "bench", "open", "flow", "close", "fee", "ytd", "cum", "count", "risk", "excess"].includes(c.kind)).length === 1; w.rounded = 1; return o;
}
function names(d, rec) {
  const kind = d.next(), n = d.int(2, 5), pool = d.some(W.names, n + 1), o = { list: [], columns: [], mixed: false }; let cells;
  if (kind < 0.5) { cells = pool.slice(0, n).map((x) => [x]); o.columns = [d.one(W.name)]; if (d.may(0.2)) { cells[n - 1] = [d.one(W.indexed)]; o.index = true; } }
  else if (kind < 0.62) { cells = pool.slice(0, n).map((_, i) => [String(10001234 + i * 77)]); o.columns = [d.one(W.code)]; }
  else if (kind < 0.74) { cells = pool.slice(0, n).map((x, i) => [String(5001 + i), x]); o.columns = [d.one(W.code), d.one(W.name)]; }
  else if (kind < 0.86) { cells = pool.slice(0, 2).flatMap((f) => ["A", "I"].map((c) => [f, c])); o.columns = [d.one(["Fund", "Fund Name", "Product"]), d.one(["Class", "Share Class", "Series"])]; }
  else { cells = pool.slice(0, n).map((x) => [x]); o.lines = true; o.again = d.may(0.6); }
  o.mixed = !o.lines && d.may(0.4); o.gap = d.may(0.2); o.sub = !o.mixed && !o.lines && d.may(0.12); const mine = d.int(0, cells.length - (o.index ? 2 : 1));
  o.list = cells.map((c, i) => { const late = i !== mine && d.may(0.3) ? d.int(1, Math.floor(rec.when.length / 2)) : 0; return { name: { cells: c }, v: (i === mine ? rec.net : rec.make()).slice(late), when: rec.when.slice(late) }; }); o.mine = cells[mine]; o.all = cells; return o;
}
/** A row for each year and a column for each month. */
function years(d, w, rec) {
  const num = numbers(d, false), blank = d.one(["", "", "", "-", "\u2022", "*", "\u2013", "N/A", "n/a", "--"]), mh = d.one([SHORT, SHORT, SHORT, SHORT.map((x) => x.toUpperCase()), LONG, SHORT.map((x) => x + "."), LONG.map((_, i) => String(i + 1)), LONG.map((_, i) => two(i + 1))]), quarters = d.may(0.07), total = d.may(0.75) ? d.one(W.total) : null, beside = d.may(0.15) ? d.one(["S&P 500", "Benchmark", "AUM ($M)", "Max DD", "Index YTD", "Std Dev"]) : null, up = d.may(0.6), kinds0 = d.next(), YH = d.one(kinds0 < 0.6 ? W.year : W.year.filter((x) => !/net/i.test(x)));
  w.units = num.units; const ys = [...new Set(rec.when.map((t) => iso(t).slice(0, 4)))]; if (!up) ys.reverse(); const lead = d.may(0.12) ? 1 : 0, kinds = kinds0, note = d.one(["", "", "", "", "*", " YTD", " (partial)"]);
  const mark = d.may(0.12) ? d.one([" (e)", "*", "E", " (est)", "A"]) : ""; if (mark && mark !== "A") w.marks = 1; if (num.units === "percent" && total && kinds0 < 0.6 && d.may(0.12)) rec.net = rec.net.map((x) => round(x / 8, 2));      // a quiet fund: 0.04 is 0.04%, and only the yearly totals show it
  const year = (y, v, before, label, first) => { const cell = (m) => { const i = rec.when.findIndex((t) => iso(t).slice(0, 7) === `${y}-${two(m)}`); return i < 0 ? null : i; }, ix = Array.from({ length: 12 }, (_, m) => cell(m + 1)), here = ix.filter((i) => i !== null).map((i) => v[i]); const cells = []; ix.forEach((i, m) => { cells.push(i === null ? blank : num.put(v[i]) + (mark && v === rec.net && i === rec.net.length - 1 ? mark : "")); if (quarters && m % 3 === 2) { const q = ix.slice(m - 2, m + 1).filter((x) => x !== null).map((x) => v[x]); cells.push(q.length ? num.put(round(grow(q), 2)) : blank); } });
    const yc = (first === false ? "" : y) + (first !== false && note && y === (up ? ys[ys.length - 1] : ys[0]) ? note : ""); return [...Array(lead).fill(""), ...(label === undefined ? [yc] : before ? [label, yc] : [yc, label]), ...cells, ...(total ? [num.put(round(grow(here), 2))] : []), ...(beside ? [beside === "AUM ($M)" ? String(d.int(20, 90)) : num.put(round(d.next() * 14, 2))] : [])]; };
  const head = (label, before) => [...Array(lead).fill(""), ...(label === undefined ? [YH] : before ? [label, YH || "Year"] : [YH, label]), ...mh.flatMap((m, i) => (quarters && i % 3 === 2 ? [m, "Q" + (i + 1) / 3] : [m])), ...(total ? [total] : []), ...(beside ? [beside] : [])];
  w.titles = []; let o = []; w.tables = 1;
  if (kinds < 0.6) {      // one table
    o = preamble(d, w); if (d.may(0.4)) { const t = d.one(["Monthly Returns (Net of Fees)", "Net of all fees", "Net Returns", "Monthly Performance, Net", "Lakeside LP - Net Returns"]); o.push([...Array(lead).fill(""), t]); w.titles.push(t); }
    if (d.may(0.08)) o.push(...trailing(d, num, w), []); o.push(head()); for (const y of ys) { o.push(year(y, rec.net)); if (d.may(0.01)) o.push([]); }
  } else if (kinds < 0.8) {      // a row for each of two or three, under each year
    const before = d.may(0.25), l = d.one([["Net", "Gross"], ["Gross", "Net"], ["Fund", "S&P 500"], ["Net", "Gross", "Benchmark"], ["Lakeside LP", "MSCI World"], ["Portfolio", "Index"]]), typed = d.may(0.5) || before, of = { Net: rec.net, Fund: rec.net, "Lakeside LP": rec.net, Portfolio: rec.net, Gross: rec.gross }; o = preamble(d, w); o.push(head(d.one(["", "Series", "Class", "Type"]), before));
    for (const y of ys) l.forEach((n, k) => o.push(year(y, of[n] || rec.bench, before, n, typed || !k ? undefined : false))); w.rows = l.find((n) => of[n] === rec.net); w.others = l.length - 1;
  } else {      // several tables, each with a title
    const l = d.one([["Net of fees", "Gross of fees"], ["Gross Returns", "Net Returns"], ["Lakeside LP (Net)", "S&P 500 TR"], ["Net", "Gross", "Benchmark"]]), again = d.may(0.8); o = preamble(d, w); l.forEach((t, k) => { if (k) o.push(...Array.from({ length: d.int(1, 2) }, () => [])); o.push([...Array(lead).fill(""), t]); if (!k || again) o.push(head()); const v = /net/i.test(t) ? rec.net : /gross/i.test(t) ? rec.gross : rec.bench; for (const y of ys) o.push(year(y, v)); }); w.table = l.find((t) => /net/i.test(t)); w.tables = l.length;
  }
  if (d.may(0.12)) { const l = d.one(["Average", "Mean", "Avg."]); o.push([...Array(lead).fill(""), l, ...(w.rows ? [""] : []), ...mh.map(() => num.put(round(0.4 + d.next(), 2)))]); if (quarters) o.pop(); }
  if (kinds < 0.6 && d.may(0.05)) { let g = d.one([1, 100, 1000, 10000]); const k = g === 1 ? 4 : 2; o.push(...block(d, [["Date", "Growth of $" + g], ...rec.when.map((t, i) => [DATES.my(t), (g *= 1 + rec.net[i] / 100).toFixed(k)])])); } if (d.may(0.4)) o.push(...block(d, trailing(d, num, w))); if (d.may(0.25)) o.push(...statistics(d, num)); if (d.may(0.2)) o.push(...block(d, other(d, num))); o.push(...footnotes(d)); w.lead = lead; return o;
}
/** A column for each year and a row for each month. */
function turned(d, w, rec) {
  const num = numbers(d, false), blank = d.one(["", "", "-", "N/A"]), mh = d.one([SHORT, LONG, SHORT.map((x) => x.toUpperCase())]), ys = [...new Set(rec.when.map((t) => iso(t).slice(0, 4)))]; if (d.may(0.3)) ys.reverse(); w.units = num.units; w.tables = 1;
  const o = preamble(d, w), at = (y, m) => rec.when.findIndex((t) => iso(t).slice(0, 7) === `${y}-${two(m + 1)}`); o.push([d.one(["", "Month", "Net Returns"]), ...ys]); mh.forEach((m, i) => o.push([m, ...ys.map((y) => { const k = at(y, i); return k < 0 ? blank : num.put(rec.net[k]); })]));
  if (d.may(0.7)) o.push([d.one(["YTD", "Year", "Total", "Annual"]), ...ys.map((y) => num.put(round(grow(rec.net.filter((_, k) => iso(rec.when[k]).slice(0, 4) === y)), 2)))]); if (d.may(0.25)) o.push(...statistics(d, num)); o.push(...footnotes(d)); return o;
}
/** Values instead of returns: a price per share, an account, or a running total. */
function values(d, w, rec) {
  const kind = d.one(["unit", "unit", "account", "growth", "total"]), cash = money(d), style = d.one(rec.ppy === 12 ? [...WHOLE, ...MONTHLY] : WHOLE), o = preamble(d, w), start = kind === "unit" ? d.one([10, 100, 1000]) : kind === "growth" ? d.one([1000, 10000]) : d.one([250000, 4e6]) * (1 + d.next()); w.dates = style;
  const first = rec.ppy === 12 ? utc(new Date(rec.when[0]).getUTCFullYear(), new Date(rec.when[0]).getUTCMonth(), 0) : null, all = kind === "total" || !first ? rec.when : [first, ...rec.when]; let v = start; const level = [v, ...rec.net.map((x) => (v *= 1 + x / 100))];
  if (kind === "total") { const num = numbers(d, false), h = d.one(["Cumulative Return", "Cumulative Net Return", "Return Since Inception", "Cumulative Performance"]) + (num.head ? " (%)" : ""); w.column = h; w.units = num.units; w.answer = "total"; o.push([d.one(W.date), h]); rec.when.forEach((t, i) => o.push([DATES[style](t), num.put(round(100 * (level[i + 1] / start - 1), 2))])); if (Math.abs(rec.net[0]) < 0.005) w.skip = 1; w.near = 3e-4; w.tail = 1; return o; }
  const h = kind === "unit" ? d.one(["NAV per Share", "NAV", "Unit Value", "NAV/Unit", "Share Price", "Net Asset Value Per Unit"]) : kind === "growth" ? `Growth of $${start.toLocaleString("en-US")}` : d.one(["Account Value", "Ending Balance", "Market Value", "Total Value", "Ending Market Value"]); w.column = h; w.flows = kind === "account" ? "flowsNone" : "flowsUnit"; w.answer = "level"; w.values = 1;
  o.push([d.one(W.date), h]); const p = first ? level : level.slice(1); all.forEach((t, i) => o.push([DATES[style](t), kind === "unit" ? p[i].toFixed(4) : cash(p[i])])); if (!first) w.skip = 1; w.near = kind === "unit" && start === 10 ? 2e-5 : 2e-5; if (d.may(0.2)) o.push(...footnotes(d)); return o;
}
/** Months across the top, a statement in sections: files that nobody can turn into one record of returns. */
function across(d, w, rec) { const num = numbers(d, false), l = d.some(W.names, d.int(2, 5)), f = d.one([DATES.my, DATES.mdy, DATES.ym]); w.refuse = /column for each month.*(dates in one column|head the columns)/; return [...preamble(d, w), [d.one(["Fund", "Portfolio", "Name"]), ...rec.when.map((t) => f(t))], ...l.map((n) => [n, ...rec.make().map((x) => num.put(x))])]; }
function broker(d, w, rec) {
  if (d.may(0.5)) {      // PortfolioAnalyst: a running total for each day, with the market beside it
    const run = (v) => { let g = 1; return v.map((x) => (100 * ((g *= 1 + x / 100) - 1)).toFixed(4)); }, a = run(rec.net), b = run(rec.bench), id = "U" + d.int(1000000, 9999999); w.answer = "total"; w.column = id + " Return"; w.units = "percent"; w.near = 3e-6; w.kind = "analyst"; if (Math.abs(rec.net[0]) < 0.005) w.skip = 1;
    return [["Introduction", "Header", "Name", "Account", "Alias", "BaseCurrency", "AccountType", "AnalysisPeriod", "PerformanceMeasure"], ["Introduction", "Data", "J Smith", id, "", "USD", "Individual", "Since Inception", "TWR"], ...(d.may(0.5) ? [["Allocation by Asset Class", "Header", "Date", "Equities", "Cash", "NAV"], ...rec.when.map((t) => ["Allocation by Asset Class", "Data", DATES.us2(t), "900.10", "100.00", "1000.10"])] : []), ["Cumulative Performance Statistics", "Header", "Date", w.column, "SPXTR Return"], ...rec.when.map((t, i) => ["Cumulative Performance Statistics", "Data", DATES.us2(t), a[i], b[i]])];
  }
  w.refuse = /Interactive Brokers/; const o = [["Statement", "Header", "Field Name", "Field Value"], ["Statement", "Data", "BrokerName", "Interactive Brokers LLC"], ["Statement", "Data", "Title", "Activity Statement"], ["Net Asset Value", "Header", "Asset Class", "Prior Total", "Current Long", "Current Total", "Change"], ...["Cash", "Stock", "Total"].map((n) => ["Net Asset Value", "Data", n, "10250.11", "11800.40", "11800.40", "1550.29"]), ["Trades", "Header", "DataDiscriminator", "Asset Category", "Symbol", "Date/Time", "Quantity", "Realized P/L"]];
  rec.when.slice(-40).forEach((t, i) => { o.push(["Trades", "Data", "Order", "Stocks", d.one(["AAPL", "MSFT", "SPY"]), iso(t) + ", 10:3" + (i % 10) + ":00", String(d.int(-100, 100)), (d.next() * 500 - 200).toFixed(2)]); if (i % 9 === 8) o.push(["Trades", "SubTotal", "", "Stocks", "AAPL", "", "0", (d.next() * 900).toFixed(2)]); }); o.push(["Trades", "Total", "", "Stocks", "", "", "", "1550.29"]); return o;
}

// ---- layouts that once went wrong in silence ----
const ROWS = [["Composite Gross", "Composite Net", "MSCI World (Net)"], ["Gross", "Net", "MSCI ACWI (Net)"], ["Net Zero Equity (Gross)", "Net Zero Equity (Net)", "Index"], ["Lakeside Composite Net", "Blended Benchmark", "Excess"], ["Net of fees", "Gross of fees", "MSCI EAFE Net TR"], ["Fund", "S&P 500 (Net)"], ["Composite Gross", "MSCI World (Net)"], ["Net Lease Fund", "MSCI World Net"]];
const ODD = { Ticker: ["ABCFX", "SPX", "QLTY", "MOM"], CUSIP: ["12345A108", "98765B208", "55555C308"], "Currency": ["USD", "EUR", "GBP"], Manager: ["J. Lee", "M. Ortiz", "Cedar Ridge"], Tranche: ["Senior", "Junior", "Equity"], Basis: ["Model", "Live"], Region: ["US", "Europe", "Asia"], PERMNO: ["14593", "84788", "10107"] };
const FACTS = [["Benchmark", "S&P 500", "Russell 3000"], ["Sample", "In-sample", "Out-of-sample"], ["Return Type", "Model fee", "Actual fee"], ["Regime", "Rising rates", "Falling rates"]];
const ODDLY = {
  /** A column of values in whole numbers under a name a strategy could have, beside its returns or on its own. */
  whole(d, w, rec) {
    const num = numbers(d, false), up = (v, s) => { let x = s; return v.map((r) => (x *= 1 + r / 100)); }, commas = d.may(0.4), put = (x) => (commas ? Math.round(x).toLocaleString("en-US") : String(Math.round(x))), name = d.one(["Fund", "Portfolio", "Composite", "Strategy", "Account", "Model", "Lakeside Core Equity"]), other = d.one(["S&P 500", "Benchmark", "Russell 2000"]), t = DATES[d.one(["iso", "us", "dmy"])], start = d.one([100000, 250000, 1000000]), a = up(rec.net, start), b = up(rec.bench, start);
    if (d.may(0.6)) { const h = d.one(["Net Return", "Monthly Net Return", "Return"]) + (num.head ? " (%)" : ""); w.column = h; w.units = num.units; return [["Date", h, name], ...rec.when.map((x, i) => [t(x), num.put(rec.net[i]), put(a[i])])]; }
    w.column = name; w.answer = "level"; w.values = 1; w.skip = 1; w.flows = "flowsUnit"; w.near = 2e-5; return [["Date", name, other], ...rec.when.map((x, i) => [t(x), put(a[i]), put(b[i])])];
  },
  /** Before and after fees and an index whose own name says net, in the rows of a year table; a year that begins in April, July or October; years that are hypothetical; months that are dates in Excel. */
  table(d, w, rec) {
    const num = numbers(d, false), kind = d.one(["rows", "rows", "fiscal", "fiscal", "unreal", "unreal", "dates"]), m0 = kind === "fiscal" ? d.one([3, 6, 9]) : 0, same = d.may(0.5), split = m0 && d.may(0.4), fy = m0 && !split && d.may(0.3) ? d.one(["FY", "FY "]) : "", rowOf = (t) => { const [y, m] = iso(t).split("-").map(Number); return m - 1 >= m0 ? y : y - 1; }, ys = [...new Set(rec.when.map(rowOf))], order = Array.from({ length: 12 }, (_, i) => (i + m0) % 12); w.units = num.units; w.tables = 1;
    const cells = (y, v) => order.map((m) => { const i = rec.when.findIndex((t) => iso(t).slice(0, 7) === `${m >= m0 ? y : y + 1}-${two(m + 1)}`); return i < 0 || v[i] === undefined ? "" : num.put(v[i]); }), name = (y) => (!m0 ? String(y) : split ? `${y}/${two((y + 1) % 100)}` : fy + String(same ? y : y + 1)), heads = order.map((m) => SHORT[m]), top = d.one(["", "", "Net of fees", "Net of fees", "Lakeside Net Zero Transition Equity", "After Dark Fund"]), o = top ? [[d.one(W.firm)], [top]] : []; if (top && !/of fees/.test(top)) w.unsaid = true;
    if (kind === "rows") { w.unsaid = false; const l = d.one(ROWS); if (l[0] === "Composite Gross" && l.length === 2) rec.net = rec.gross; if (/^(Fund|Net Lease Fund)$/.test(l[0])) w.unsaid = true; const of = (n) => (/index|msci|s&p|blend/i.test(n) ? rec.bench : /gross/i.test(n) ? rec.gross : /excess/i.test(n) ? rec.net.map((x, i) => round(x - rec.bench[i], 2)) : rec.net), typed = d.may(0.5); w.rows = l.find((n) => of(n) === rec.net); w.others = l.length - 1; const late = d.may(0.4) ? d.int(1, rec.when.length - 14) : 0, own = (v) => (v === rec.bench ? v : v.map((x, i) => (i < late ? undefined : x))), out = [["Year", "", ...heads], ...ys.flatMap((y) => l.map((n, k) => [typed || !k ? String(y) : "", n, ...cells(y, own(of(n)))]))];
      if (late) { w.late = true; for (const k of ["when", "net", "gross", "bench"]) rec[k] = rec[k].slice(late); } return out; }      // the fund is younger than its index
    if (kind === "fiscal") { if (fy) w.made = ys.flatMap((y) => [String(y), String(y + 1)]); if (!split) { w.first = `${same ? ys[ys.length - 1] : ys[ys.length - 1]}-${two(m0 + 1)}`; w.begins = `${LONG[m0]} ${ys[ys.length - 1]}`; } return [...o, [d.one(["Fiscal Year", "Financial Year", "FY", "Year"]), ...heads], ...ys.map((y) => [name(y), ...cells(y, rec.net)])]; }
    if (kind === "dates") { const at = (y, m, x) => iso(utc(y, m, x)), end = d.one(["", "-01-01", "-12-31"]); return [...o, [d.one(["Year", ""]), ...order.map((m) => at(ys[0], m, 1))], ...ys.map((y) => [y + end, ...cells(y, rec.net)])]; }
    const cut = ys[Math.min(ys.length - 1, d.int(1, 3))], how = d.int(0, 2), word = d.one(["Hypothetical", "Backtested", "Simulated performance", "Pro forma"]), live = d.one(["Actual", "Live"]); w.quoted = how === 2 ? [`* ${word} before ${cut}`] : how ? [word] : [word, live];
    return [...o, ["Year", ...heads], ...ys.flatMap((y) => [...(how ? [] : y === ys[0] ? [[word]] : y === cut ? [[live]] : []), [y + (y < cut ? ["", ` (${word})`, "*"][how] : ""), ...cells(y, rec.net)]]), ...(how === 2 ? [[w.quoted[0]]] : [])];
  },
  /** Rows told apart by a column no list of names holds; a fact that changes once; headings in two rows; a journal with the setup of each trade. */
  column(d, w, rec) {
    const num = numbers(d, false), t = DATES[d.one(["iso", "us", "dmy"])], kind = d.one(["odd", "odd", "fact", "fact", "two", "journal", "journal"]), h = "Net Return" + (num.head ? " (%)" : ""); w.units = num.units; w.column = h; w.single = true;
    if (kind === "odd") { const head = d.one(Object.keys(ODD)), l = ODD[head], mine = d.int(0, l.length - 1), by = l.map((n, k) => rec.when.map((x, i) => [n, t(x), num.put(k === mine ? rec.net[i] : 0)])), v = l.map((_, k) => (k === mine ? rec.net : rec.make())); by.forEach((r, k) => r.forEach((x, i) => { x[2] = num.put(v[k][i]); })); w.all = l.map((n) => [n]); w.who = w.all[mine]; w.names = l.length; return [[head, "Date", h], ...(d.may(0.5) ? by.flat() : rec.when.flatMap((_, i) => by.map((r) => r[i])))]; }
    if (kind === "fact") { const [head, a, b] = d.one(FACTS), cut = d.int(6, rec.when.length - 4); w.quoted = [a, b]; return [["Date", h, head], ...rec.when.map((x, i) => [t(x), num.put(rec.net[i]), i < cut ? a : b])]; }
    if (kind === "two") { w.single = false; w.column = "Lakeside Core " + h; w.made = ["Lakeside Core Gross Return", "S&P 500 TR " + h]; return [["", "Lakeside Core", "", "S&P 500 TR"], ["Date", "Gross Return", h, h], ...rec.when.map((x, i) => [t(x), num.put(rec.gross[i]), num.put(rec.net[i]), num.put(rec.bench[i])])]; }
    const days = [], start = utc(2024, d.int(0, 11), 1), sets = d.some(["Breakout", "Fade", "Gap fill", "Trend", "Reversal"], d.int(2, 3)), head = d.one(["Setup", "Strategy", "Tag", "Playbook"]), rows = [], sum = {}; for (let x = start; days.length < 130; x += DAY) if (new Date(x).getUTCDay() % 6) days.push(x);
    days.forEach((x, i) => { if (i && i < days.length - 1 && d.may(0.15)) return; for (const s of sets) if (s === sets[0] ? true : d.may(0.6)) { const r = round(0.05 + 0.6 * d.normal(), 2); rows.push([t(x), d.one(["ES", "NQ", "CL"]), s, num.put(r)]); sum[x] = round((sum[x] || 0) + r, 2); } }); w.column = h; w.who = null; w.sums = true; w.names = sets.length; w.exact = true; w.near = 1e-9; rec.ppy = 252; rec.when = days; rec.net = days.map((x) => sum[x] || 0); return [["Date", "Symbol", head, h], ...rows];
  },
};

// ---- words that change what a record is, beside the returns or about something else ----
const UNREAL = [["Backtest", "Live"], ["Simulated", "Actual"], ["Hypothetical", "Actual"], ["Back-tested", "Live"], ["Pro forma", "Actual"], ["Paper", "Live"], ["Model", "Live"]];
/** Lines that say nothing about these returns, and lines that may. */
const IDLE = ["The chart shows the growth of a hypothetical $10,000 investment made in January 2019.", "Returns shown are actual; no hypothetical or backtested performance is included.", "Hypothetical or simulated performance is not shown.", "Commercial paper and Treasury bills are held as cash.", "Growth of a hypothetical $10,000 investment is shown on page 2.", "Does not include simulated or back-tested results."];
const LOOSE = ["Returns before 2021 are hypothetical, back-tested results.", "Hypothetical performance has many inherent limitations.", "Results through the launch date are simulated, and no fees were paid."];
/** w.quoted: what the report must say. w.clean: nothing about these returns may be said at all. */
function wordy(d, w, rec) {
  const num = numbers(d, false), t = DATES[d.one(["iso", "us", "dmy"])], h = "Net Return" + (num.head ? " (%)" : ""), n = rec.when.length, cut = d.int(6, n - 4), kind = d.one(["column", "column", "column", "flag", "once", "title", "part", "mark", "idle", "idle", "loose", "others", "others", "tables", "live", "fine"]); w.units = num.units; w.column = h; w.single = true;
  const of = (i) => { const [y, m] = iso(rec.when[i]).split("-"); return `${LONG[m - 1]} ${y}`; }, span = `${cut} returns, from ${of(0)} to ${of(cut - 1)}`, whole = `${n} returns, from ${of(0)} to ${of(n - 1)}`, [bad, good] = d.one(UNREAL), rows = (f = () => []) => rec.when.map((x, i) => [t(x), num.put(rec.net[i]), ...f(i)]), down = (l) => (d.may(0.3) ? l.reverse() : l);
  if (kind === "column") { w.quoted = [`beside ${span}`, bad]; return [["Date", h, d.one(["Status", "Source", "Data Source", "Notes", "Comments", "Return Type", "Type", "Data"])], ...down(rows((i) => [i < cut ? bad : good === "Live" && d.may(0) ? "" : good]))]; }
  if (kind === "flag") { const [head, yes, no] = d.one([["Backtest", "Yes", "No"], ["Hypothetical?", "Y", "N"], ["Live", "No", "Yes"], ["Simulated", "X", ""], ["Is Backtest", "TRUE", "FALSE"], ["Backtest", "1", "0"], ["Actual/Hypothetical", "H", "A"]]); w.quoted = [`beside ${span}`, head]; return [["Date", h, head], ...down(rows((i) => [i < cut ? yes : no]))]; }
  if (kind === "once") { w.quoted = [`beside ${span}`, "Backtest"]; return [["Date", h, "Record"], ...rows((i) => [i === 0 ? "Backtest" : i === cut ? "Live" : ""])]; }
  if (kind === "title") { const x = d.one(["Simulated Strategy Returns", "Hypothetical Performance", "Lakeside Core - Backtest", "Pro Forma Net Returns"]); w.quoted = [`stands above ${whole}`, x]; return [[x], ["Date", h], ...rows()]; }
  if (kind === "part") { w.renamed = ["Backtest", "Live"]; w.names = 2; w.quoted = [`stands above ${span}`]; return [["Date", h], ["Backtest"], ...rows().slice(0, cut), ["Live"], ...rows().slice(cut)]; }
  if (kind === "mark") { const x = "* Hypothetical returns"; w.marks = cut; w.quoted = [`puts a mark beside ${span}`, x]; return [["Date", h], ...rec.when.map((x, i) => [t(x), num.put(rec.net[i]) + (i < cut ? "*" : "")]), [], [x]]; }
  if (kind === "live") { const x = d.one(["Live trading begins", "Live"]); w.quoted = [`${n - cut} returns, from ${of(cut)} to ${of(n - 1)}`, x]; return x === "Live" ? [["Date", h, "Status"], ...rows((i) => [i < cut ? "" : x])] : [["Date", h], ...rows().slice(0, cut), [x], ...rows().slice(cut)]; }
  if (kind === "loose") { const x = d.one(LOOSE); w.quoted = [x.replace(/\.$/, "")]; w.loose = true; return [["Date", h], ...rows(), [], [x]]; }
  w.clean = true;
  if (kind === "idle") { const x = d.one(IDLE); return d.may(0.3) ? [[x], ["Date", h], ...rows()] : [["Date", h], ...rows(), [], [x]]; }
  if (kind === "fine") { const [head, v] = d.one([["Status", "Live"], ["Hypothetical", "No"], ["Backtest", "N"], ["Live", "Yes"], ["Holdings", "Commercial paper"], ["Notes", "Not hypothetical"]]); return [["Date", h, head], ...rows(() => [v])]; }
  if (kind === "others") { w.single = false; const x = d.one(["Backtest Net Return", "Hypothetical 60/40 Benchmark", "Simulated Return"]) + (num.head ? " (%)" : ""); return [["Date", h, x], ...rows((i) => [num.put(rec.bench[i])])]; }
  // Two tables of years: the live one, and the backtest before it.
  w.kind = "years"; w.tables = 2; w.single = false; w.table = "Lakeside Core - Live Performance (Net)"; const year = (l, from) => [...new Set(rec.when.map((x) => iso(x).slice(0, 4)))].map((y) => [String(y - from), ...LONG.map((_, m) => { const i = rec.when.findIndex((x) => iso(x).slice(0, 7) === `${y}-${two(m + 1)}`); return i < 0 ? "" : num.put(l[i]); })]), a = [[w.table], ["Year", ...SHORT], ...year(rec.net, 0)], b = [["Lakeside Core - Hypothetical Backtest (Net)"], ["Year", ...SHORT], ...year(rec.bench, 12)]; w.clean = true; return d.may(0.5) ? [...a, [], ...b] : [...b, [], ...a];
}

/** A table of years with a column of text beside some of them, before or after the months: w.quoted holds every claim the file makes, each with its years, and w.claims how many there are. */
function beside(d, w, rec) {
  const num = numbers(d, false), ys = [...new Set(rec.when.map((t) => iso(t).slice(0, 4)))], kind = d.one(["status", "status", "status", "flag", "flag", "first", "plain", "no"]), down = d.may(0.3), total = d.may(0.6), put = d.one(["before", "middle", "after", "after", "last"]); w.units = num.units; w.tables = 1; w.kind = "side"; w.quoted = [];
  const [bad, good] = d.one(UNREAL.slice(0, 5).concat([["Audited by KPMG", "Audited by EY"], ["Audited", "Unaudited"]])), flag = d.one([["Backtest", "Yes", "No"], ["Hypothetical", "TRUE", "FALSE"], ["Simulated?", "Y", "N"], ["Audited", "Yes", "No"], ["Live", "No", "Yes"], ["Backtest", "1", "0"]]), order = down ? ys.slice().reverse() : ys, pick = d.one([[bad, good], [bad, ""], [bad, good, ""], ["", good]]);
  const say = (y) => (kind === "first" ? (y === order[0] ? bad : "") : kind === "no" ? flag[2] : kind === "flag" ? d.one([flag[1], flag[2], ""]) : kind === "plain" ? d.one(["", "", "Fund launched", "New benchmark", "S&P 500 index fund added"]) : d.one(pick)), of = Object.fromEntries(order.map((y) => [y, say(y)])), head = kind === "flag" || kind === "no" ? flag[0] : kind === "plain" ? "Notes" : d.one(["Status", "Basis", "Record", ...(kind === "first" ? [] : ["Notes", "", "Comments"])]);
  if (kind === "plain" && order.every((y) => of[y] === of[order[0]])) of[order[1]] = of[order[0]] ? "" : "Fund launched"; if (kind === "status" && order.every((y) => of[y] === of[order[0]])) of[order[0]] = of[order[0]] === bad ? "" : bad; w.claims = 0; const alone = (kind === "first" || kind === "status" && !/Notes|Comments/.test(head)) && of[order[0]] && order.slice(1).every((y) => !of[y]);
  for (const s of new Set(Object.values(of))) {
    if (!s || (kind === "flag" || kind === "no") && s !== flag[1]) continue; const mine = ys.filter((y) => of[y] === s), at = rec.when.map((t, i) => (mine.includes(iso(t).slice(0, 4)) ? i : -1)).filter((i) => i >= 0), name = (i) => { const [y, m] = iso(rec.when[i]).split("-"); return `${LONG[m - 1]} ${y}`; }, runs = []; for (const y of mine) { const l = runs[runs.length - 1]; if (l && +y === +l[1] + 1) l[1] = y; else runs.push([y, y]); }
    const span = runs.map(([a, b]) => (a === b ? a : `${a} to ${b}`)).join(", "), a = at[0], b = at[at.length - 1], count = at.length === 1 ? `1 return: ${name(a)}` : `${at.length} returns${b - a + 1 > at.length ? ` between ${name(a)} and ${name(b)}` : `, from ${name(a)} to ${name(b)}`}`; w.claims++; w.quoted.push(kind === "plain" ? `beside ${span} in the table.` : `beside ${span}${alone ? ", the first row of the table" : " in the table"}. That is ${count}.`, s);
  }
  if (!w.claims) w.clean = true; const row = (side, y, months, sum) => [...(put === "before" ? [side] : []), y, ...(put === "middle" ? [side] : []), ...months, ...(put === "after" ? [side] : []), ...(total ? [sum] : []), ...(put === "last" ? [side] : [])];
  return [row(head, "Year", SHORT, "YTD"), ...order.map((y) => { const l = LONG.map((_, m) => rec.when.findIndex((t) => iso(t).slice(0, 7) === `${y}-${two(m + 1)}`)); return row(of[y], y, l.map((i) => (i < 0 ? "" : num.put(rec.net[i]))), num.put(round(grow(l.filter((i) => i >= 0).map((i) => rec.net[i])), 2))); })];
}

/** Funds of one family in one daily file, the newer ones starting later: one must be chosen, and their prices are never added up. */
function funds(d, w, rec) {
  const num = numbers(d, false), t = DATES[d.one(["iso", "us", "dmy"])], n = rec.when.length, count = d.int(2, 3), mine = d.int(0, count - 1), price = d.may(0.5), head = d.one([["Ticker"], ["Symbol"], ["Fund Name"], ["Fund", "Ticker"], ["Fund Name", "Ticker"], ["Strategy"]]), all = [["Acme Growth ETF", "ACGR"], ["Acme Value ETF", "ACVL"], ["Acme Income ETF", "ACIN"]].slice(0, count), name = (k) => head.map((h) => all[k][/Ticker|Symbol/.test(h) ? 1 : 0]);
  const late = all.map((_, k) => (k === 0 ? 0 : d.int(0, Math.floor(n * 0.6)))), v = all.map((_, k) => (k === mine ? rec.net : rec.make())), shares = price && d.may(0.5), lists = all.map((_, k) => { let x = d.one([25, 48, 101]) * (1 + d.next()), left = 1000 * d.int(200, 4000); return rec.when.flatMap((day, i) => { if (i < late[k]) return []; x *= 1 + v[k][i] / 100; if (d.may(0.1)) left += 25000; return [[i, [t(day), ...name(k), price ? x.toFixed(4) : num.put(v[k][i]), ...(shares ? [String(left)] : [])]]]; }); }), h = price ? d.one(["NAV", "Price", "NAV per Share"]) : "Daily Return" + (num.head ? " (%)" : "");
  Object.assign(w, { column: h, all: all.map((_, k) => name(k)), names: count, single: !shares, exact: true }, price ? { answer: "level", values: 1, skip: 1, flows: "flowsUnit", near: 3e-5 } : { units: num.units }); w.who = w.all[mine]; rec.when = rec.when.slice(late[mine]); rec.net = rec.net.slice(late[mine]);
  return [["Date", ...head, h, ...(shares ? ["Shares Outstanding"] : [])], ...(d.may(0.5) ? lists.flat() : lists.flat().sort((a, b) => a[0] - b[0])).map((x) => x[1])];
}

/** An account whose code changes, or never does; dates under a heading of no kind; a workbook whose sheet's name says what the returns are. */
const CODES = [["Account Number", "8123-4567", "9911-2345"], ["Account", "U1234567", "U7654321"], ["Composite Code", "C01", "C02"], ["Account #", "Z23-456789", "X12-345678"], ["Account", "****1234", "****5678"], ["Portfolio ID", "P-7", "P-8"], ["Fund Code", "LCE", "LCG"], ["Acct No.", "00417", "00932"], ["Portfolio Number", "4", "9"], ["Composite", "A", "B"], ["Fund ID", "F2019", "F2022"], ["Account ID", "1001-A", "1001-B"]];
const TABS = { says: ["Backtest", "Hypothetical Returns", "Simulated", "Pro Forma", "Backtest 2019-2026", "Simulated Returns (Net)"], silent: ["Returns", "Sheet1", "Lakeside Core", "Live Returns", "Net 2026", "Data"] };
function coded(d, w, rec) {
  const num = numbers(d, false), t = DATES[d.one(["iso", "us", "dmy"])], kind = d.one(["change", "change", "same", "heading", "heading", "tab", "tab"]), h = "Net Return" + (num.head ? " (%)" : ""), rows = (f = () => []) => rec.when.map((x, i) => [t(x), ...f(i), num.put(rec.net[i])]); w.units = num.units; w.column = h; w.single = true;
  if (kind === "change" || kind === "same") { const [head, a, b] = d.one(CODES), cut = d.int(3, rec.when.length - 3); if (kind === "same") w.clean = true; else { w.renamed = [a, b]; w.names = 2; } return [["Date", head, h], ...rows((i) => [kind === "same" || i < cut ? a : b])]; }
  w.clean = true; if (kind === "heading") { w.single = false; const g = d.may(0.5); return [[d.one(["", "Unnamed: 0", "Return Date", "Period Ending", "Ending", "Timestamp", "Datum", "Time"]), ...(g ? ["Gross Return"] : []), h], ...rows((i) => (g ? [num.put(rec.gross[i])] : []))]; }
  const says = d.may(0.6); w.tab = d.one(says ? TABS.says : TABS.silent); w.tabSays = says; w.forced = true; return [["Date", h], ...rows()];
}

// ---- damage: a file with something wrong, which must be said ----
const DAMAGE = {
  month: { does: (rec, d) => { const i = d.int(5, rec.when.length - 5); for (const k of ["when", "net", "gross", "bench"]) rec[k].splice(i, 1); }, says: /missing|no return for|no row for|gap/ },
  twice: { does: (rec, d) => { const i = d.int(5, rec.when.length - 5); for (const k of ["when", "net", "gross", "bench"]) rec[k].splice(i, 0, rec[k][i]); }, says: /two returns|twice|same date|listed|two rows|more than once/ },
};

/** One file. -> { seed, kind, name, grid, text, truth: { v, when, ppy }, ... } */
export function world(seed) {
  const d = dice(seed), w = { seed, tables: 0, names: 0, marks: 0 }, k = d.next(), ppy = k < 0.3 || k > 0.62 ? 12 : d.one([12, 12, 12, 52, 252, 4]); let rec = record(d, k > 0.55 && k < 0.95 ? 12 : ppy), grid, kind; const make = rec.make;
  kind = k < 0.3 ? "long" : k < 0.38 ? "damaged" : k < 0.55 ? "names" : k < 0.6 ? "renamed" : k < 0.86 ? "years" : k < 0.9 ? "turned" : k < 0.96 ? "values" : k < 0.98 ? "across" : "broker"; if (["damaged", "renamed", "across", "broker"].includes(kind) && rec.ppy !== 12) rec = record(d, 12); void make;
  const e = dice(seed + 7000003), words = dice(seed + 9000011), side = dice(seed + 11000027), code = dice(seed + 13000027), aside = side.may(0.07), odd = aside ? "" : e.may(0.3) ? e.one(Object.keys(ODDLY)) : ""; if (odd) { if (rec.ppy !== 12) rec = record(d, 12); grid = ODDLY[odd](e, w, rec); kind = odd; }
  else if (code.may(0.1)) { rec = record(code, 12); grid = coded(code, w, rec); kind = "codes"; }
  else if (aside) { rec = record(side, 12); grid = beside(side, w, rec); kind = "side"; }
  else if (words.may(0.2)) { if (rec.ppy !== 12) rec = record(d, 12); grid = wordy(words, w, rec); kind = w.kind || "words"; }
  else if (words.may(0.06)) { rec = record(words, 252); grid = funds(words, w, rec); kind = "funds"; }
  else if (kind === "damaged") { const how = d.one(["month", "twice", "text"]); w.damage = how; if (DAMAGE[how]) { DAMAGE[how].does(rec, d); w.says = DAMAGE[how].says; grid = long(d, w, rec); } else { grid = long(d, w, rec); const h = grid.findIndex((r) => r.includes(w.column)), at = grid[h].indexOf(w.column), i = h + d.int(3, 10), t = d.one(["see note 4", "0.4.6%", "1,2,3", "err 5", "0.5 / 0.7", "??3"]); w.lostAt = w.down ? rec.when.length - (i - h) : i - h - 1; grid[i][at] = t; w.bad = i; w.says = /not a number we can read/; } }
  else if (kind === "names") { const n = names(d, rec); w.who = n.mine; w.all = n.all; w.names = n.all.length; grid = long(d, w, rec, n); }
  else if (kind === "renamed") { const code = words.may(0.4) ? words.one(W.code) : "", [a, b] = code ? ["1001", String(words.int(1002, 1900))] : d.some(W.names.slice(0, 32), 2), cut = d.int(6, rec.when.length - 4), l = [{ name: { cells: [a] }, v: rec.net.slice(0, cut), when: rec.when.slice(0, cut) }, { name: { cells: [b] }, v: rec.net.slice(cut), when: rec.when.slice(cut) }]; w.renamed = [a, b]; w.names = 2; const n = { list: l, columns: [code || d.one(["Strategy", "Composite", "Composite Name", "Fund", "Portfolio", "Account Name", "Product"])], mixed: true, index: true }; grid = long(d, w, rec, n); }
  else grid = { long, years, turned, values, across, broker }[kind](d, w, rec);
  if (kind === "words" && words.may(0.4)) { const [y, m] = iso(rec.when[words.int(0, rec.when.length - 1)]).split("-"); grid.push([words.one(["Year to Date", "Current Drawdown", "Since Inception", "Life to Date", "Last 12 Months", "AUM (current)", `Best Month (${SHORT[m - 1]} ${y})`, `Worst Month - ${SHORT[m - 1]} ${y}`, "Current NAV"]), w.units === "percent" ? "3.41" : w.units === "decimal" ? "0.0341" : "3.41%"]);}
  Object.assign(w, { kind, grid, truth: { v: rec.net.map((x) => x / 100), gross: rec.gross, bench: rec.bench, when: rec.when.map(iso), ppy: rec.ppy } }); if (w.skip) { w.truth.v = w.truth.v.slice(1); w.truth.when = w.truth.when.slice(1); }
  const long1 = Math.max(...grid.map((r) => r.length)), sep = w.semi ? ";" : d.may(0.1) ? "\t" : ",", pad = d.may(0.5), cell = (c) => (c.includes(sep) || c.includes('"') ? '"' + c.replace(/"/g, '""') + '"' : c), end = d.may(0.3) ? "\r\n" : "\n";
  w.text = grid.map((r) => { const c = r.map(cell); while (pad && c.length < long1) c.push(""); return c.join(sep); }).join(end) + (d.may(0.7) ? end : ""); w.name = `f${seed}.${sep === "\t" ? "txt" : "csv"}`; w.book = d.may(0.15) || !!w.forced; if (!w.book && d.may(0.08)) w.text = w.text.split(end).map((l) => (l || pad ? sep + l : l)).join(end);      // an empty column before everything
  return w;
}
