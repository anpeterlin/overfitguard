# Changelog

All notable changes to this project are documented here. The format is based on
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to
[Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added
- **Web app accounts + server-verified Pro.** The browser app now signs in with Supabase (email
  magic-link or 6-digit code) and gates Pro on `GET /api/entitlement`, replacing the bypassable
  client-side flag — a devtools/localStorage edit can no longer fake Pro. New dependency-free client
  (`web/auth.js`, GoTrue REST) and public config (`web/config.js`); activates when config is filled in
  (see `web/AUTH_SETUP.md`), and until then runs in "accounts launching soon" mode (free audit fully
  functional, Pro locked; owner `?preview` unlock is tab-only and never persisted). Covered by a
  headless-browser smoke test and unit tests (`web/_parity/check_auth.mjs`, wired into CI).
- **Asymmetric (JWKS) access-token verification.** `/api/entitlement` now verifies the Supabase
  access token's signature against the project's public JWKS
  (`${SUPABASE_URL}/auth/v1/.well-known/jwks.json`; ES256/RS256), matching Supabase's current default
  and removing the need for a shared `SUPABASE_JWT_SECRET` — the backend holds only a public key. The
  JWKS is fetched and cached (with rotation-aware refetch); symmetric `alg` and `alg:"none"` are
  rejected. Uses the new publishable/secret API keys (legacy `anon`/`service_role` still work).
- **Backend scaffolding** (`/api`, Vercel serverless) for real, server-verified Pro entitlement
  replacing the bypassable client-side flag: a Lemon Squeezy webhook (raw-body HMAC-verified), a
  Supabase-backed entitlement store (`MemoryStore` fallback for local dev), and a Supabase-JWT-gated
  `/api/entitlement` endpoint. No runtime dependencies; full local test suite
  (`node --test api/_lib/backend.test.mjs`) plus a CI job. Activates on setting the Tier-0 env vars
  (see `BACKEND.md` / `.env.example`) — no code change needed. Not shipped in the pip package.

### Removed
- **Lemon Squeezy.** Payments run on Stripe, so the old `/api/webhook` endpoint, its event mapping, its tests and the
  `LEMONSQUEEZY_WEBHOOK_SECRET` setting are gone. Stripe checkout, webhook, entitlement and billing portal are unchanged.

## [0.7.6] — not published yet

### Changed
- **Two columns of dates**: the one that ends the period gives the dates, and the other is named. When the days
  themselves don't decide it, you are asked. Before, the first column won. The same holds for the price file of the
  backtest, for benchmark files, and on the command line (`--date-column`, `--benchmark-date-column`).
- **A total that starts again each year or quarter is recognized by its numbers**, not by its heading. You are asked
  whether each number is the return of its own period (`--period-returns` on the command line).
- **A count is no longer taken for a name.** "Accounts in Composite: 5, 6, 7" says nothing about whose record it is.
  When a whole number could be either, you are asked (`--count`).
- **A workbook with a sheet for each year**: every sheet with numbers that is not part of the record is named with the
  reason, on the page and in the signed text. Sheets headed "Returns" and "Return", sheets with one more column, and
  sheets with a line above the headings can be joined now, and that line is quoted. Returns before fees and after fees
  are offered as two records, side by side.

## [0.7.5] — 2027-01-01

### Added
- **A pass that hangs on one return says so**: "Without its best month (March 2021, +62.0%), this record would not pass."
  It stands on the page, in the command line and in the signed report. The verdict itself does not change, and reports
  that are already signed keep their text.
- **A return far larger than all the others is asked about first**: one above 50% and more than ten times the typical
  size. On the web you confirm it. The command line needs `--confirm-large`. A signed report names these returns and says
  that the issuer confirmed them.
- A workbook with one sheet for each year can be read as one record.
- A file with values per unit, such as a NAV, gets a reminder: if the values leave out distributions, so do the returns.

### Fixed
- **Every change under a heading for an account, portfolio, composite or fund number is asked about**, whatever the
  number looks like. The fact sheet and the track record check point it out too.
- **"Pro forma" or "simulated" beside a fee is about the fee, not the returns.** The fact sheet and the track record check
  ask you to check that the fee meets the test for a model fee, and that the sheet says so.
- A sheet's name, such as "Backtest", counts as a title above its returns.
- A date column that you choose yourself is used in every step. Dates are also found under headings such as "Return Date",
  "Period Ending", "Timestamp" or no heading at all.
- A column of text in a year table that isn't used is named, before or after the months.
- A heading with "bps" or "basis points" is read as basis points on the fact sheet and the track record check too.
- Rows for gross and net returns are called returns before and after fees, not names.
- A column hidden in Excel that we used is mentioned. So are month names that aren't in English.
- "MTD" for a month that is in the file is a figure about the record, and no longer stops a report.
- A holding whose prices end halfway gets a hint: it may only have changed its symbol.

## [0.7.4] — 2027-01-01

### Fixed
- **A word such as "Audited" or "Hypothetical" beside some years of a year table was carried down to later years with an
  empty cell.** It is now said only about the years where it stands, with the number of returns and their dates. A column
  of Yes and No is read as an answer to its heading. Text after the months is read like text before them.

## [0.7.3] — 2027-01-01

### Fixed
- **Words such as "hypothetical" or "backtest" are tied to the returns they stand beside**: how many returns, and from
  when to when. Words about a part of the file that isn't used are no longer said about the record. A loose line of text
  is quoted in full for you to check, with no claim.
- **Prices, NAVs and account values of several funds in one daily file are never added up.** You are asked which to read.
- Account numbers that change during one record are asked about.
- Statistics below the record, such as "Average Month" or a later NAV, no longer stop the run. They are named.
- Empty years at the start or end of a year table are no longer counted as missing months.
- Years written FY2020, FY20 or "Fiscal 2020" are read in tables whose months begin in July or another month.
- A yearly total headed "Yr" now settles whether the months are percents, as "YTD" did.
- "USD Gross" and "USD Net" are read as "Gross" and "Net". A number of accounts is called a count.

## [0.7.2] — 2027-01-01

### Fixed
- **A column of whole-number values headed Fund, Portfolio or Account was taken for account numbers**, so the benchmark
  beside it was read instead, without a question. You are asked which column to read.
- A last month whose date can't be read stops the run; it was left out. Other lines below the record are named.
- Names in any column that tells rows of one date apart are asked about, and dates are read under any date-like heading.
- "In" and "Out" beside monthly returns are no longer taken for a list of trades.
- Words a year table writes about its years ("Hypothetical", "2019*" and its note) are printed with the years they are about.

### Added
- **`--first-month`** for year tables whose months begin in July or another month, when the file doesn't settle the year.

## [0.7.1] — 2027-01-01

### Added
- **`--name` and `--benchmark-name`** say whose rows to read when a file has rows for several names: the accounts of a
  household, a fund and its index, share classes. The names are listed with their dates. `--name all` joins a record that
  was renamed. Daily rows of several names were added up before.
- Files of Interactive Brokers' PortfolioAnalyst are read. For its activity statement, and for files with a column for
  each month, the command line says what to do instead.

### Fixed
- Returns to date below a table of years ("1 Month, 3 Month, YTD") are no longer read as a table of their own.
- The years of such a table may stand in any column before the months, and the months may be headed 1 to 12.
- Totals of a year or a quarter between the months, and figures below the record, are left out and named. A total of
  months that aren't in the file stops the command line.
- A row with a date is never left out because of its name, such as "Total Portfolio" or "Max Growth".
- A cell without a percent sign among cells that have one is read in the same unit. It was read 100 times too large.
- A record with the start and the end of each period takes the end as its date.
- Estimates that a column such as "Status" marks are named, like a mark beside the number. "A" for actual is not a mark.
- Account numbers are neither dates nor returns. Bullets and stars are blank cells.
- Returns without a percent sign are asked about from 60% of movement a year (it was 100%), or a loss of half in one
  period, or when the yearly totals beside them only fit percents.
- A last month that ends before the other dates do, such as December 24 in a record of month ends, is pointed out.

## [0.7.0] — 2026-12-28

### Changed
- **`validate()`, `screen()`, `kfold_oos_sharpe()` and `annualized_sharpe()` take the frequency from the dates** in a
  DatetimeIndex or PeriodIndex. Without dates `periods_per_year` must be given; leaving it out is now an error. It was
  taken as 252, so monthly returns showed a Sharpe ratio 4.6 times too high, also when they had monthly dates.
- **Dated returns that are not in order** are put in order first, and a note says so.
- **Numbers that look like percents without a sign** stop the command line, with what to add: `--percent` or `--as-is`.
- The report says how many returns were scored separately ("the last 30 of them"), not "35%". Each part of a record
  keeps at least 30 returns, so for 60 monthly returns it was never 35%.
- The report says that Sharpe ratios are measured against zero.

### Fixed
- **Nothing that looks like a return is left out in silence.** In a year-by-month table with the year typed only once
  for a fund and its benchmark, the second row was dropped, and the benchmark could be audited as the fund. Such tables
  are now listed by name. A latest month marked as an estimate, `-14.80% (e)` or `-14.80%*`, was dropped; it is now read,
  and a note says so. Other text where a return should be, a month below the table or a second record beside it is named,
  and the command stops unless you add `--allow-unread`.
- The name suggested for `--column` when a file has several tables was the last one, which could be the benchmark.
- A month whose date is the next working day (March 2 for February) counts for the month it closes. A week dated Sunday
  has ended that day.

## [0.6.1] — 2026-12-28

### Changed
- **Numbers without dates need `--periods`**, in `validate` and `screen`. They were taken as daily, with a note, and
  monthly returns then showed a Sharpe ratio 4.6 times too high.

### Fixed
- **A file with several year-by-month tables**, such as gross above net, was read from the first one, with a note. It
  now stops and lists the tables with their titles; choose with `--column "Net of fees"`. A table that goes on under a
  repeated heading is read as one.
- **`--capital`** says that profits were converted, and that money added or taken out makes the result wrong.
- A month, week or quarter that hasn't ended is left out, and a note says so.
- An Excel file is called a workbook, with what to do, instead of "No numeric return column found".

## [0.6.0] — 2026-12-28

If you use 0.5.1 or older, update: those versions misread some files. A file with several columns of numbers now needs
`--column`. 0.5.2 and 0.5.3 were never published.

### Fixed
- **Files are read the way the website reads them.** Losses written `(0.40%)` were read as -40%. Total rows and title
  lines were counted as returns, and dates such as `Jan-17` were called "not in order", so monthly files were scored as
  daily. Day-first dates on the 1st of each month (`01/02/2018`) are read as monthly. Year-by-month tables work, also
  with years across the top. If you audited such a file with an earlier version, run it again.
- **Returns since the start.** A cumulative, since-inception, year-to-date, quarter-to-date or month-to-date column could
  be audited as if each value were one period's return, and passed easily. A periodic column is now preferred. A running
  total is refused until you say how to convert it with `--cumulative`, also when the heading doesn't say so.
  `validate()` adds a note when it is given balances or a running total.
- **`--benchmark`** matches the two files by date instead of taking the longer file's first rows, and accepts prices.
  Without dates, both files must have the same number of rows. `validate()` matches two dated Series the same way and
  ignores a benchmark of another length.
- Dates that can't be read stop the audit unless you give `--periods`. Daily was assumed before. So do several rows with
  the same month or year, which used to be added up as trades.
- **Which column is the strategy is no longer guessed.** If a file has several columns of numbers, `validate` stops and
  lists every one; choose with `--column`. It goes on without asking only when one heading is plainly the net return and
  the others plainly aren't a strategy, such as `Net Return, Account Value`. `--benchmark-column` does the same for the
  benchmark file. A conversion from balances says that deposits and withdrawals count as gains and losses.
- **Missing days are named.** A daily file is checked against the days New York, the US bond market, London, Toronto,
  Frankfurt or Tokyo was open since 1986, whichever fits, or every weekday or every day if the file has those. Leaving
  out the 40 worst days of five years turned a fail into a pass in silence. Days are called missing only when the
  calendar is certainly American, or has a row every day. Otherwise the note asks whether your market was closed, or
  says that no market we know has that many holidays. Before 1986 the days are counted, not named. A date before 1900
  is pointed out.
- **`--capital` stops when the losses reach the starting value**, and names the date. A loss divided by a negative
  account value looked like a gain.
- In a broker file with several sections, such as Interactive Brokers' performance report, the headings of the next
  section are skipped. They used to stop the audit.
- **Returns on closed days are asked about**: at weekends in a file without weekend rows, or on holidays when they are far
  better than ordinary days. Good days copied onto Saturdays or holidays passed in silence.
- MetaTrader statements and other web pages are refused with what works instead. Totals and open trades could be read as
  returns.
- `screen` leaves out a column named only after a benchmark, such as `S&P 500`, and says so.
- `Nov 2026` and `Q4 2026` run to the last day of the month in the printed dates.
- More date styles are read: `201801`, `31JAN2018`, `31st January 2018`, `2018 Jan`, `2018M01`, `18-Jan`, `01/18`,
  `1Q18`, `01312018`, and a year with a month, day, week or quarter in columns of their own. Quarterly files are scored
  as quarterly.
- A cumulative return keeps its first period, and columns in basis points are read as such.
- HTML reports carry the notes, and `overfitguard demo` shows the example it describes.
- A score below 95% is never printed as 95.0%.

### Changed
- **`screen` compares candidates by return for the volatility they took.** Raw average returns let the most volatile
  candidate win: a genuine Sharpe of 4 at 0.3% daily volatility was never found among noise at 3%. On searches with no
  edge it still calls the best one significant in about 5% of cases. The report warns when the winner almost never lost
  money. Results differ from earlier versions when candidates have different volatility.
- `oos_retention` is `nan`, printed as a dash, when the earlier part of the record had no edge. It was 1.0.
- K-fold results are marked as information that does not change the verdict.

## [0.5.2] — never published on its own

### Fixed
- **Trade lists.** TradingView writes an entry and an exit row for each trade and repeats the profit on both, so every
  trade counted twice. Each trade now counts once, on the day it closed, and results are added up by weekday. MetaTrader
  deposits and withdrawals are no longer read as profit. The website does the same.

## [0.5.1] — 2026-12-23

### Fixed
- **`overfitguard screen` on equity curves.** A file with one balance or price column per strategy was screened as if
  the balances were returns, so ten random curves came back `BEST_IS_SIGNIFICANT`. Such columns are now converted to
  the change each period, and the tool says so. Money amounts are refused. `--as-is` turns this off. (The Python
  function `screen()` is unchanged: pass it returns.)

## [0.5.0] — 2026-12-23

### Fixed
- **The command line could audit the wrong column.** `validate` took the first numeric column, so a file with a
  balance, price or timestamp column before the returns got a verdict on that column: random noise came back
  `LIKELY_REAL`. It now picks the column that looks like returns, prints which one it read, and refuses balances,
  prices and money amounts unless you say how to convert them (`--balances`, `--capital`) or insist (`--as-is`).
  If you ran 0.4.1 or earlier on a file with several columns, run it again.
- `screen` no longer ranks row numbers, Unix timestamps, Excel day numbers or Year/Month columns as candidates.
- Returns written as `0.4%`, and files with no header row, are read correctly.

### Changed
- `--periods` defaults to what the dates say (daily, weekly or monthly) instead of always 252.
- Missing, repeated and future periods are named, and leaving out `--trials` prints a warning.
- `validate()` raises `ValueError` for `n_trials` below 1; 0 used to be treated as 1.

## [0.4.1] — 2026-12-21

### Changed
- **`screen` holds its 5% line on short records.** The block length now defaults to the cube root of the
  number of periods instead of a fixed 20, and a candidate's resampled spread can't fall below its own
  standard error. On 84 months of pure noise it called the best of 10 significant 10-13% of the time; now
  about 4%. Pass `block=` to choose your own.

## [0.4.0] — 2026-12-21

### Changed
- **`validate` adjusts for autocorrelated returns.** Smoothed or overlapping returns hold less independent
  evidence than their count suggests. When lag-1 autocorrelation is positive and significant, the variance
  of the Sharpe estimate is widened by (1+rho)/(1-rho) (Lo 2002) and a note says so. Zero-edge series with
  autocorrelation 0.4 used to pass about 9% of the time; now under 5%. Independent returns are unaffected.
- The CLI reads newest-first CSVs oldest first.

### Added
- `overfitguard demo`: a real verdict on built-in data, no files needed.
- HTML reports carry a "not financial advice" statement and read correctly in dark mode and to screen readers.
- A test that this library and the browser engine at overfitguard.com give the same verdicts and figures.

## [0.3.2] — 2026-07-13

### Added
- **Branded, print-optimized HTML reports.** `html_report(...)` now includes the OverfitGuard logo/
  wordmark header and a print stylesheet so reports export cleanly to PDF (browser → Print → Save as
  PDF), with color-accurate verdict/fold chips. The web app's downloaded report is branded too and adds
  a "Print / Save as PDF" button. Bundled example reports regenerated to showcase branding + K-fold.

## [0.3.1] — 2026-07-13

### Added
- The **K-fold cross-validation** section now renders in the HTML report (`html_report(result, kfold=...)`),
  the CLI (`validate ... --kfold K --html out.html` embeds it), and the browser web app (shown in the
  result panel and included in the downloaded report) — surfacing the 0.3.0 engine feature on every UI.

## [0.3.0] — 2026-07-13

### Added
- **K-fold cross-validation of the out-of-sample Sharpe** — `kfold_oos_sharpe(returns, k=5, embargo=0)`
  (exported at the top level) and a `KFoldResult` with per-fold Sharpes, `mean`/`min`/`std`, the fraction
  of positive folds, and a strict `consistent` flag (every fold positive). A single tail holdout is
  noisy; this shows whether an edge holds *across time* rather than in one lucky window. Exposed on the
  CLI as `overfitguard validate ... --kfold K [--embargo E]`, mirrored in the browser engine
  (`OverfitGuard.kfoldOosSharpe`) to floating-point parity, and documented in `docs/METHODS.md`.

## [0.2.1] — 2026-07-13

### Fixed
- **Zero-variance (constant) return series no longer report a spurious ~1e17 "infinite Sharpe."**
  A flat line could previously read `LIKELY_REAL` in `validate()` or report a `~1e17` best Sharpe in
  `screen()`, because floating-point rounding left the standard deviation just above zero. Sharpe is
  now gated on the actual range (`max == min` / `np.ptp == 0`) in both the Python library
  (`core.py`, `screen.py`) and the browser engine (`web/overfitguard.js`); a constant series returns
  Sharpe `0` deterministically.
- **`validate()` no longer silently drops a mismatched-length benchmark.** A benchmark shorter than
  the strategy is skipped with an explicit note (it cannot be aligned to the sealed holdout); a longer
  one is aligned to the strategy's first *n* periods (also noted), instead of comparing a misaligned
  window.
- Corrected the web app: the engine file (`overfitguard.js`) had been misnamed, leaving the
  "Run audit" button silently non-functional.

### Added
- Continuous integration: `pytest` on Python 3.9 / 3.11 / 3.12 plus a standalone JavaScript
  degenerate-input regression sweep, on every push and pull request.
- The PyPI publish workflow is now gated on the full test matrix and validates artifacts
  (`twine check`) before upload.
- Regression coverage for the constant-series and benchmark-alignment fixes, and a self-contained
  JS gate at `web/_parity/check_degenerate.js`.
- "Open the web app" calls-to-action on the landing page.
- Repository hygiene: `CONTRIBUTING.md`, `SECURITY.md`, this changelog, and issue/PR templates.

## [0.2.0]

### Added
- Initial public release: Deflated Sharpe Ratio (Bailey & López de Prado) and Probabilistic Sharpe
  Ratio, a sealed out-of-sample holdout, and White's Reality Check for multi-candidate searches.
- `overfitguard` CLI (`validate` / `screen`) with self-contained HTML reports.
- A browser engine (a faithful JavaScript port of the core) and web app.
- The "Fooled by Backtests" companion course with hands-on labs.
