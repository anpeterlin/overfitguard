// More files as people really write them, added to the audit page as a person would. Each once lost a column or rows without a word, got a false sentence signed, or was refused though it says everything.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { auditPage } from "./auditpage.mjs";

const I = createRequire(import.meta.url)("../ingest.js");
const p = await auditPage(), N = 95, pct = (x) => x.toFixed(2) + "%";
const R = Array.from({ length: N }, (_, i) => +(0.7 + 1.9 * Math.sin(i * 1.7) + 0.6 * Math.cos(i * 0.61)).toFixed(2)), B = R.map((x, i) => +(x * 0.8 + 0.3 * Math.sin(i)).toFixed(2));
const day = (i) => new Date(Date.UTC(2019, i + 1, 0)).toISOString().slice(0, 10), us = (i) => day(i).replace(/(\d+)-(\d+)-(\d+)/, "$2/$3/$1"), grown = (l, from = 10000) => { let v = from; return l.map((x) => Math.round(v *= 1 + x / 100)); };
const none = () => { throw new Error("no question was due"); }, reads = (r, l = R) => { assert.equal(r.err, ""); assert.ok(r.shown, "a result"); assert.deepEqual(r.values.map((x) => +(x * 100).toFixed(2)), l); };
const signed = (r) => { assert.ok(r.signed && r.signed.attestation, r.why || r.banner || JSON.stringify(r.signed)); return r.signed.attestation.asserted.submitted.text; };
const choose = (...names) => { const l = [...names]; return (q) => { if (q.kind === "flows") return "flowsNone"; const n = l.shift(), o = q.options.find((x) => x.name === n || x.id === n || x.text === n); assert.ok(o, `“${n}” among ${q.options.map((x) => x.name || x.text || x.id).join(" | ")}`); return o.id; }; };

test("whole numbers under Fund, Portfolio or Account are a value the person can choose, and are never set aside in silence", () => {
  const P = grown(R), S = grown(B);
  for (const [a, b] of [["ABC Growth Fund", "S&P 500 TR"], ["Portfolio", "Benchmark"], ["Composite", "Index"], ["Account", "Deposits"], ["Fund", "Market"], ["Model Portfolio", "SPY"], ["Class A", "Russell 2000"]]) {
    const r = I.parseInput([`Date,${a},${b}`, ...P.map((x, i) => `${us(i)},${x},${S[i]}`)].join("\n")); assert.deepEqual(r.choices.map((c) => c.name), [a, b], a); assert.equal(r.ask, true, a);
  }
  const flat = I.parseInput(["Date,Portfolio,Benchmark", ...grown(R, 100).map((x, i) => `${us(i)},${x},${S[i]}`)].join("\n")); assert.equal(flat.choices[0].name, "Portfolio", "an index of 100 in whole numbers comes back to the same number");
  const first = I.parseInput(["Portfolio,Date,Benchmark", ...P.map((_, i) => `${10000 + i * i},${us(i)},${S[i]}`)].join("\n")); assert.equal(first.choices.length, 2, "a value that only rises is no row number");
});

test("account numbers and row numbers are no returns, and the person is told", () => {
  const two = (head, a, b) => I.parseInput([`${head},Date,Net`, ...[a, b].flatMap((n) => R.map((x, i) => `${n},${us(i)},${pct(x)}`))].join("\n"));
  for (const head of ["Account", "Portfolio", "Account Number", "Fund Code"]) assert.deepEqual(two(head, 10001, 10002).names.list.map((x) => x.name), ["10001", "10002"], head);
  const one = (head, f) => I.parseInput([`${head},Date,Net`, ...R.map((x, i) => `${f(i)},${us(i)},${pct(x)}`)].join("\n"));
  for (const [head, f, why] of [["Account", () => 12345678, /account numbers/], ["Portfolio ID", () => 7, /account numbers/], ["Trade ID", (i) => 900 + ((i * 37) % 95), /account numbers/], ["Row", (i) => i + 1, /row numbers/], ["", (i) => i, /row numbers/]]) { const r = one(head, f); assert.deepEqual(r.choices.map((c) => c.name), ["Net"], head); assert.match(I.unusedNote(r).rest, why, head); assert.equal(I.unusedNote(r).stop, ""); }
});

test("a column of whole, rising dates is the dates, whatever its heading adds", () => {
  const c = (i) => day(i).replace(/-/g, "");
  for (const [head, f] of [["Date ID", c], ["Period ID", (i) => c(i).slice(0, 6)], ["Account Month", (i) => c(i).slice(0, 6)], ["Portfolio Date", c], ["Date Code", c], ["Month No.", (i) => c(i).slice(0, 6)], ["Fund", c]]) { const r = I.parseInput([`${head},Net Return`, ...R.map((x, i) => `${f(i)},${pct(x)}`)].join("\n")); assert.equal(r.ppy, 12, head); assert.equal(r.to, "2026-11-30", head); }
  const acct = I.parseInput(["Account,Date,Net", ...R.map((x, i) => `20190131,${us(i)},${pct(x)}`)].join("\n")); assert.equal(acct.from, "2019-01-31"); assert.equal(acct.ppy, 12);
});

test("the last month under a word we can’t place is named and stops a report; words that name figures don’t", async () => {
  const f = (last) => ["Month,Net Return", ...R.slice(0, 94).map((x, i) => `${us(i)},${pct(x)}`), ...last].join("\n");
  for (const w of ["November", "Nov", "Nov*", "Nov Est", "Nov. Est.", "November (est)", "Estimate", "Estimated", "Flash", "Preliminary", "Unaudited", "Period to date", "Most recent", "Newest", "Month", "Final month", "September", "Nov 2026 (flash)"]) { const r = I.parseInput(f([w + ",0.86%"])); assert.equal(r.values.length, 94, w); assert.match(I.unusedNote(r).stop, /row 96 .*0\.86%/, w); assert.match(I.reportProblem({ ppy: 12, dated: true, unused: r.unused }), /didn\u2019t use everything/); }
  const r = await p.go("nov.csv", f(["November,0.86%"]), none); assert.ok(r.shown); assert.match(r.unused, /row 96 “November, 0.86%”.*without a date/); assert.match(r.why, /didn’t use everything/); assert.ok(!r.signed);
  for (const w of ["Average", "Information ratio", "Best month", "Win rate", "Management fee", "3 Month", "Ann. Vol", "Downside Deviation", "Tail Score"]) assert.equal(I.unusedNote(I.parseInput(f([w + ",1.2%"]))).stop, "", w);
  const t = await p.go("more.csv", ["Date,Net Return", ...R.map((x, i) => `${us(i)},${pct(x)}`), "Ann. Vol,2.88%", "Tail Score,11", "Average,0.7%"].join("\n"), none); reads(t); assert.match(t.unused, /Ann\. Vol, 2\.88%.*Tail Score.*a row without a date/); assert.equal(signed(t).at(-1), "These rows of the file have no date and aren’t included: “Ann. Vol”, “Tail Score”.");
});

test("In and Out, Open and Close beside one return a month are no pairs of a trade list", async () => {
  for (const [head, a, b] of [["Data", "In", "Out"], ["Sample", "In-Sample", "Out-of-Sample"], ["Period", "In-sample", "Out-of-sample"], ["Position", "In", "Out"], ["Market", "In market", "Out of market"], ["Signal", "Open", "Close"]]) for (const mix of [(i) => i < 60, (i) => i % 3 > 0]) {
    const r = I.parseInput([`Date,Net Return,Index Price,${head}`, ...R.map((x, i) => `${us(i)},${pct(x)},${3000 + i * ((i % 3) - 1)},${mix(i) ? a : b}`)].join("\n")); assert.equal(r.values.length, N, head); assert.equal(r.tradeLog, false, head);
  }
  const days = Array.from({ length: 60 }, (_, i) => new Date(Date.UTC(2024, 0, 1 + 3 * i)).toISOString().slice(0, 10)), tv = I.parseInput(["Trade #,Type,Date,Profit %", ...days.flatMap((d, i) => [`${i + 1},Entry long,${d},1.${i}%`, `${i + 1},Exit long,${d},1.${i}%`])].join("\n")); assert.equal(tv.trades, 60);
});

const monthly = (head, a, b) => [`${head},Date,Net Return`, ...[a, b].flatMap((n, k) => R.map((_, i) => `${n},${us(i)},${pct((k ? B : R)[i])}`))].join("\n");
test("any column that tells the rows of one date apart is used to ask whose they are, whatever it is called", async () => {
  for (const [head, a, b] of [["Ticker", "ABCFX", "SPX"], ["Symbol", "ABCFX", "SPX"], ["CUSIP", "12345A108", "98765B208"], ["ISIN", "IE00B4L5Y983", "IE00B4L5YC18"], ["PERMNO", "14593", "84788"], ["Currency", "USD", "EUR"], ["Manager", "Acme Capital", "Beta Capital"], ["Asset Class", "Total Portfolio", "US Equity"], ["Sector", "Total", "Energy"], ["Source", "Strategy", "Benchmark"], ["Benchmark Name", "Acme LCG", "Russell 1000"], ["Period", "1 Month", "3 Month"], ["Series", "A", "F"], ["Share Class", "A", "Y"]]) {
    const r = I.parseInput(monthly(head, a, b)); assert.equal(r.hint, "", head); assert.deepEqual(r.names.list.map((x) => x.name), [a, b], head); assert.equal(r.names.ask, true, head); assert.equal(r.names.sums, false, head);
  }
  const r = await p.go("t.csv", monthly("Ticker", "ABCFX", "SPX"), choose("ABCFX")); reads(r); assert.match(signed(r)[1], /where “Ticker” is “ABCFX”\. Not included: “SPX”/);
  const days = Array.from({ length: 120 }, (_, i) => new Date(Date.UTC(2024, 0, 1 + i))).filter((d) => d.getUTCDay() % 6).map((d) => d.toISOString().slice(0, 10)), panel = I.parseInput(["Date,Ticker,Return", ...days.flatMap((d, i) => ["AAA", "BBB", "CCC"].map((n, k) => `${d},${n},${pct(R[i % 95] / (k + 2))}`))].join("\n")); assert.deepEqual(panel.names.list.map((x) => x.name), ["AAA", "BBB", "CCC"], "every day has every ticker: no trades to add up");
});

test("a fact that changes over time is stated as it stands, never as the name of the rows", async () => {
  for (const [head, a, b] of [["Benchmark", "S&P 500", "Russell 3000"], ["Number of Portfolios", "Five or fewer", "8"], ["Checked", "By an auditor", "Not yet"], ["Return Type", "Model fee", "Actual fee"], ["Sample", "In-sample", "Out-of-sample"]]) {
    const r = await p.go("fact.csv", [`Date,Net Return,${head}`, ...R.map((x, i) => `${us(i)},${pct(x)},${i < 60 ? a : b}`)].join("\n"), none); reads(r); const text = signed(r);
    assert.equal(text[1], `The column “${head}” changes over time, from “${a}” to “${b}”.`); assert.doesNotMatch(text.join(" "), /name|one record/); assert.match(r.read, /changes over time, from/);
  }
});

test("a journal with a name for each trade: one name or all of them added up by day, and no Verified Report either way", async () => {
  const days = Array.from({ length: 840 }, (_, i) => new Date(Date.UTC(2023, 0, 2 + i))).filter((d) => d.getUTCDay() % 6).map((d) => d.toISOString().slice(0, 10)), x = (i) => +(200 + 400 * Math.sin(i * 1.7) + 100 * Math.cos(i * 0.61)).toFixed(2), sum = (l) => +l.reduce((a, b) => a + b, 0).toFixed(2);
  for (const [head, both, cell] of [["Date,Setup,P&L", () => true, (d, n, v) => `${d},${n},${v}`], ["Date,Symbol,Strategy,P&L", (i) => i % 3, (d, n, v) => `${d},ES,${n},${v}`], ["Close Date,Account Name,Symbol,Net P&L", (i) => i % 3, (d, n, v) => `${d},${n},AAPL,${v}`], ["Date,Session,Net P&L", (i) => i % 4, (d, n, v) => `${d},${n},${v}`]]) {
    const rows = days.flatMap((d, i) => [[d, "Breakout", x(i)], ...(both(i) ? [[d, "Fade", x(i + 7)]] : [])]), text = [head, ...rows.map((r) => cell(...r))].join("\n");
    const all = I.parseInput(text, null, "all"); assert.equal(I.parseInput(text).names.sums, true, head); assert.equal(all.names.ask, false); assert.equal(sum(all.values), sum(rows.map((r) => r[2]))); assert.equal(all.values.length, days.length);
    for (const name of ["All of them, added up by day", "Breakout"]) { const r = await p.go("journal.csv", text, (q) => (q.kind === "name" ? choose(name)(q) : (p.w.$("noticeCapital") && (p.w.$("noticeCapital").value = "100000"), q.options.find((o) => /^Convert/.test(o.text)).id))); assert.ok(r.shown, head + name + r.err); assert.match(r.why, /list of trades/, head + name); assert.ok(!r.signed); }
  }
  const acct = I.parseInput(["Date,Account,P&L", ...days.flatMap((d, i) => [`${d},Smith IRA,${x(i)}`, `${d},Jones Trust,${x(i + 3)}`])].join("\n")); assert.equal(acct.tradeLog, false, "the daily profit of each account is no list of trades");
});

const MON = "Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct,Nov,Dec", YEARS = [2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026], months = (y, l = R) => Array.from({ length: 12 }, (_, m) => l[(y - 2019) * 12 + m]).map((x) => (x === undefined ? "" : pct(x))).join(",");
test("what a year table writes about some of its years is shown and signed as it stands", async () => {
  const t = (f) => [`Year,${MON}`, ...YEARS.flatMap(f)].join("\n"), part = (l) => l.filter((x) => /stands|mark|says/.test(x)).join(" ");
  for (const [text, want] of [[t((y) => [...(y === 2019 ? ["Hypothetical (Backtested)"] : y === 2023 ? ["Actual"] : []), `${y},${months(y)}`]), "“Hypothetical (Backtested)” stands above 2019 to 2022 in the table. That is 48 returns, from January 2019 to December 2022. “Actual” stands above 2023 to 2026 in the table. That is 47 returns, from January 2023 to November 2026."],
    [t((y) => `${y}${y < 2023 ? " (backtest)" : ""},${months(y)}`), "“(backtest)” stands beside 2019 to 2022 in the table. That is 48 returns, from January 2019 to December 2022."], [t((y) => `${y}${y < 2023 ? "*" : ""},${months(y)}`) + "\n* Returns before 2023 are hypothetical", "The file puts a mark beside 2019 to 2022 in the table. That is 48 returns, from January 2019 to December 2022. The file says: “* Returns before 2023 are hypothetical”."],
    [t((y) => `${y},${months(y)}`) + "\nSimulated performance has limits.", "The file says: “Simulated performance has limits.”. It may not be about these returns."], [`Year,Basis,${MON}\n` + YEARS.map((y) => `${y},${y < 2023 ? "Model" : "Live"},${months(y)}`).join("\n"), "“Model” stands beside 2019 to 2022 in the table. That is 48 returns, from January 2019 to December 2022. “Live” stands beside 2023 to 2026 in the table. That is 47 returns, from January 2023 to November 2026."]]) {
    const r = await p.go("years.csv", text, none); reads(r); const s = signed(r); assert.equal(part(s), want); assert.ok(r.read.includes(want.replace(/The file (says|puts)/g, "Your file $1").replace("It may not be about these returns.", "Check whether it is about these returns.")), r.read); assert.doesNotMatch(s[0], /in the rows/);
  }
  const plain = await p.go("years.csv", t((y) => `${y},${months(y)}`) + "\nPast performance is no guide.", none); assert.equal(signed(plain).length, 2);
  const long = await p.go("long.csv", ["Date,Net Return", ...R.map((x, i) => `${us(i)},${pct(x)}`), "Returns before 2023 are backtested."].join("\n"), none); reads(long); assert.match(signed(long).join(" "), /The file says: “Returns before 2023 are backtested\.”/);
});

test("a table whose year begins in July: the file settles which year, or the person does, and the report says so", async () => {
  const FY = "Jul,Aug,Sep,Oct,Nov,Dec,Jan,Feb,Mar,Apr,May,Jun", rows = (head, name, n) => [`${head},${FY}`, ...Array.from({ length: n }, (_, k) => `${name(k)},${Array.from({ length: 12 }, (_, m) => (R[k * 12 + m] === undefined ? "" : pct(R[k * 12 + m]))).join(",")}`)].join("\n");
  const ask = rows("Fiscal Year", (k) => 2015 + k, 7), want = R.slice(0, 84);
  for (const answer of ["July 2020", "July 2021"]) { const r = await p.go("fy.csv", ask, choose(answer)); reads(r, want); assert.match(r.asked[0].text, /In the row “2021”, is the first month July 2020 or July 2021\?/); assert.equal(r.days[0], answer === "July 2020" ? "2014-07-31" : "2015-07-31"); assert.ok(signed(r).includes(`The issuer says that the row “2021” begins with ${answer}.`)); assert.match(r.read, new RegExp(`You told us that the row “2021” begins with ${answer}`)); }
  const two = await p.go("fy.csv", rows("Financial Year", (k) => `${2019 + k}/${20 + k}`, 7), none); reads(two, want); assert.equal(two.days[0], "2019-07-31"); signed(two);
  const d = new Date(), last = d.getUTCFullYear() + (d.getUTCMonth() > 6 ? 1 : 0), open = I.parseInput([`FY,${FY}`, ...[3, 2, 1].map((k) => `${last - k},${months(2019 + k)}`), `${last},1.5%`].join("\n")); assert.equal(open.fiscal, null, "read the other way, the last July is still to come"); assert.equal(new Date(open.days.at(-1)).toISOString().slice(0, 7), `${last - 1}-07`);
});

test("months and years that are dates in Excel are months and years; quarters across the top say what to do", () => {
  const head = Array.from({ length: 12 }, (_, m) => `2019-${String(m + 1).padStart(2, "0")}-01`).join(",");
  for (const y of [(x) => x, (x) => `${x}-01-01`, (x) => `${x}-12-31`]) for (const h of [head, MON]) { const r = I.parseInput([`Year,${h},YTD`, ...YEARS.map((x) => `${y(x)},${months(x)},5%`)].join("\n")); assert.equal(r.values.length, N); assert.equal(new Date(r.days[0]).toISOString().slice(0, 10), "2019-01-31"); assert.deepEqual(r.unused, []); }
  for (const q of ["Q1,Q2,Q3,Q4,Year", "1Q,2Q,3Q,4Q", "1st Quarter,2nd Quarter,3rd Quarter,4th Quarter,Total"]) assert.match(I.parseInput(`Year,${q}\n` + YEARS.map((y) => `${y},1%,2%,3%,-1%${/Y|T/.test(q) ? ",5%" : ""}`).join("\n")).hint, /a row for each year and a column for each quarter\. .*such as 2019 Q1/, q);
});

test("headings in two rows are one name for each column; a line of text above the table is none; money added is no return", () => {
  const f = (...heads) => [...heads, ...R.map((x, i) => `${us(i)},${pct(x + 0.0008)},${pct(x)},${pct(x + 0.001)},${pct(x + 0.0005)}`)].join("\n"), names = (t) => I.parseInput(t).choices.map((c) => c.name).sort();
  assert.deepEqual(names(f(",Class A,,Class I,", "Date,Gross,Net,Gross,Net")), ["Class A Gross", "Class A Net", "Class I Gross", "Class I Net"]);
  assert.deepEqual(names(f(",Composite,,Benchmark,", "Date,Gross,Net,Return,S&P 500")), ["Benchmark Return", "Composite Gross", "Composite Net", "S&P 500"]);
  assert.deepEqual(names(f("Price,Close,High,Low,Open", "Ticker,ACME,ACME,ACME,ACME")), ["Close ACME", "High ACME", "Low ACME", "Open ACME"]);
  for (const top of ["Acme Fund,,,,", "Acme Fund,Monthly returns,,,", "Client: Smith,Currency: USD,,,"]) assert.deepEqual(names(f(top, "Date,Gross,Net,Model,Other")), ["Gross", "Model", "Net", "Other"], top);
  assert.match(I.parseInput(f("Date,Net Additions,Net TWR,Gross TWR,Ending Value")).choices[0].name, /Net TWR/);
});
