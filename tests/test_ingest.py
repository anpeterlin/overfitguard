"""Files people really have. Each case here once produced a confident verdict about the wrong numbers."""
import json
import math
import shutil
import subprocess
from datetime import date, timedelta
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from overfitguard import validate
from overfitguard.cli import main
from overfitguard.ingest import (
    _closing,
    _index,
    _still_open,
    benchmarks,
    check_dates,
    kind_of,
    pick_column,
    prepare,
    read_table,
    strategy_column,
)
from overfitguard.market_days import _MARKETS, DayCheck, _shuts, day_check, trading_day
from overfitguard.market_days import day as market_day
from overfitguard.market_days import weekday as _weekday

READER = Path(__file__).resolve().parents[1] / "web" / "ingest.js"
N = 90
X = np.random.default_rng(3).normal(0, 0.01, N).round(5)
BALANCE = (100_000 * np.cumprod(1 + X)).round(2)
DAYS = pd.bdate_range("2023-01-02", periods=N)
MONTHS = pd.date_range("2015-01-01", periods=N, freq="MS") + pd.offsets.MonthEnd(0)
UNIX = 1704067200 + np.arange(N) * 86400

FILES = {
    "balance before return": pd.DataFrame({"Date": DAYS, "Balance": BALANCE, "Return": X}),
    "benchmark before strategy": pd.DataFrame({"Date": DAYS, "S&P 500 Return": X[::-1], "Net Return": X}),
    "percent signs": pd.DataFrame({"Date": DAYS, "Return": [f"{v * 100:.3f}%" for v in X]}),
    "unix timestamps": pd.DataFrame({"timestamp": UNIX, "Return": X}),
    "unix, newest first": pd.DataFrame({"timestamp": UNIX, "Return": X}).iloc[::-1],
    "excel day numbers": pd.DataFrame({"Date": 45292 + np.arange(N), "Return": X}),
    "day first": pd.DataFrame({"Date": DAYS.strftime("%d/%m/%Y"), "Return": X}),
    "starts in May": pd.DataFrame({"Date": pd.bdate_range("2023-05-01", periods=N).strftime("%d-%b-%Y"), "Return": X}),
    "year and month": pd.DataFrame({"Year": MONTHS.year, "Month": MONTHS.month, "Return": X}),
    "monthly, newest first": pd.DataFrame({"Date": MONTHS, "Return": X}).iloc[::-1],
    "months missing": pd.DataFrame({"Date": MONTHS, "Return": X}).drop(range(30, 36)),
    "bare numbers": pd.DataFrame({"x": X}),
}


def _write(tmp_path, name):
    p = tmp_path / "f.csv"
    FILES[name].to_csv(p, index=False, header=name != "bare numbers")
    return str(p)


@pytest.mark.parametrize("name", FILES)
def test_the_returns_are_read_from_ordinary_files(tmp_path, name):
    table = read_table(_write(tmp_path, name))
    want = np.delete(X, range(30, 36)) if name == "months missing" else X
    np.testing.assert_allclose(table.frame[pick_column(table.frame)].to_numpy(), want, atol=1e-9)


@pytest.mark.skipif(shutil.which("node") is None or not READER.exists(), reason="needs node and the web/ reader")
def test_the_website_reads_the_same_files_the_same_way(tmp_path):
    js = ("const I=require(process.argv[1]);const f=JSON.parse(require('fs').readFileSync(0,'utf8'));"
          "console.log(JSON.stringify(f.map(t=>{const r=I.parseInput(t);return [r.values,r.ppy,!!I.dateProblem(r)]})))")
    texts = [Path(_write(tmp_path, n)).read_text() for n in FILES]
    out = subprocess.run(["node", "-e", js, str(READER)], input=json.dumps(texts),
                         capture_output=True, text=True, check=True)
    for name, (values, ppy, problem) in zip(FILES, json.loads(out.stdout)):
        table = read_table(_write(tmp_path, name))
        mine = check_dates(table.dates) if table.dates is not None else (None, [])
        np.testing.assert_allclose(table.frame[pick_column(table.frame)].to_numpy(), values, atol=1e-9, err_msg=name)
        assert (mine[0], bool(mine[1])) == (ppy, problem), name


def test_balances_and_money_are_never_audited_as_returns(tmp_path, capsys):
    p = tmp_path / "b.csv"
    pd.DataFrame({"Date": DAYS, "Equity": BALANCE}).to_csv(p, index=False)
    with pytest.raises(SystemExit, match="--balances"):
        main(["validate", str(p), "--trials", "5"])
    assert main(["validate", str(p), "--trials", "5", "--balances"]) == 0
    assert "Read 89 daily returns from 'Equity'" in capsys.readouterr().out
    pd.DataFrame({"Date": DAYS, "PnL": X * 100_000}).to_csv(p, index=False)
    with pytest.raises(SystemExit, match="--capital"):
        main(["validate", str(p), "--trials", "5"])
    assert main(["validate", str(p), "--trials", "5", "--capital", "100000"]) == 0
    assert kind_of(X) == "returns" and kind_of(np.cumprod(1 + X)) == "levels"


def test_nothing_flattering_is_assumed_in_silence(tmp_path, capsys):
    main(["validate", _write(tmp_path, "months missing")])
    out, err = capsys.readouterr()
    assert "84 monthly returns from 'Return', 2015-01-31 to 2022-06-30" in out
    assert "6 months are missing, starting after 2017-06-30" in err and "assumes you only ever tried 1" in err
    # monthly numbers read as daily would show a Sharpe 4.6 times too high
    with pytest.raises(SystemExit, match="no dates.*--periods 252 for daily, 52 for weekly, 12 for monthly"):
        main(["validate", _write(tmp_path, "bare numbers"), "--trials", "3"])
    assert main(["validate", _write(tmp_path, "bare numbers"), "--trials", "3", "--periods", "12"]) == 0
    assert "monthly returns" in capsys.readouterr().out
    with pytest.raises(SystemExit):
        main(["validate", _write(tmp_path, "bare numbers"), "--trials", "0"])
    with pytest.raises(ValueError, match="n_trials"):
        validate(X, n_trials=0, periods_per_year=252)


@pytest.mark.parametrize("dates", [{"ts": UNIX}, {"Date": 45292 + np.arange(N)}, {"id": np.arange(N) * 3},
                                   {"Year": MONTHS.year, "Month": MONTHS.month}])
def test_screen_never_ranks_a_date_column(tmp_path, capsys, dates):
    p = tmp_path / "s.csv"
    pd.DataFrame({**dates, "A": X, "B": X[::-1]}).to_csv(p, index=False)
    main(["screen", str(p), "--bootstrap", "100", *(["--periods", "252"] if "id" in dates else [])])
    assert "Searched 2 candidates over 90 periods" in capsys.readouterr().out


def test_unreadable_files_get_a_plain_message(tmp_path):
    for text in ("", "a,b\n1,2,3\n4\n5,6,7,8\n"):
        p = tmp_path / "bad.csv"
        p.write_text(text)
        with pytest.raises(SystemExit, match="Could not read|No rows|No numeric"):
            read_table(str(p))
    with pytest.raises(SystemExit, match="File not found"):
        read_table(str(tmp_path / "nope.csv"))


def test_screen_converts_equity_curves_before_judging_them(tmp_path, capsys):
    rng = np.random.default_rng(8)
    noise = pd.DataFrame(rng.normal(0, 0.01, (300, 10)), columns=[f"cfg_{i}" for i in range(10)])
    days = pd.bdate_range("2023-01-02", periods=300)
    p = tmp_path / "eq.csv"

    def run(frame, *more):
        frame.assign(Date=days).to_csv(p, index=False)
        main(["screen", str(p), "--bootstrap", "200", *more])
        return capsys.readouterr()

    out, err = run(100_000 * (1 + noise).cumprod())
    assert "NO_STRATEGY_BEATS_LUCK" in out and "over 299 periods" in out and "10 of 10 columns hold balances" in err
    assert "BEST_IS_SIGNIFICANT" in run(100_000 * (1 + noise).cumprod(), "--as-is").out
    out, err = run(noise.assign(Close=100 * (1 + noise.cfg_0).cumprod(), Volume=1e6))
    assert "1 of 11 columns" in err and "Searched 11 candidates" in out
    assert "read your numbers as percents" in run(noise * 100).err
    with pytest.raises(SystemExit, match="money"):
        run(noise * 100_000)


def test_a_tradingview_list_counts_each_trade_once(tmp_path, capsys):
    pct = np.round(np.sin(np.arange(60) * 7.3) * 2, 2)
    rows = [f"{i + 1},{kind},{day:%Y-%m-%d} {hour}:00,{p * 10},{p}" for i, (p, day) in
            enumerate(zip(pct, pd.date_range("2023-01-02", periods=60, freq="4D")))
            for kind, hour in (("Exit long", 15), ("Entry long", 10))]
    p = tmp_path / "tv.csv"
    p.write_text("\ufeffTrade number,Type,Date and time,Net PnL USDT,Return %\n" + "\n".join(rows))
    table = read_table(str(p))
    assert table.trades == 60 and strategy_column(table.frame.columns, True).column == "Return %"
    assert table.frame["Return %"].sum() == pytest.approx(pct.sum())
    if shutil.which("node") and READER.exists():
        js = ("const I=require(process.argv[1]);"
              "console.log(JSON.stringify(I.parseInput(require('fs').readFileSync(0,'utf8')).values))")
        web = subprocess.run(["node", "-e", js, str(READER)], input=p.read_text(),
                             capture_output=True, text=True, check=True)
        np.testing.assert_allclose(table.frame["Return %"], json.loads(web.stdout), atol=1e-9)
    with pytest.raises(SystemExit, match="several columns of numbers"):
        main(["validate", str(p), "--trials", "5"])
    main(["validate", str(p), "--trials", "5", "--column", "Return %"])
    assert "list of trades" in capsys.readouterr().err


FIXTURES = READER.parent / "_parity" / "fixtures" / "returns"


@pytest.mark.parametrize("name, sharpe", [("paren", 0.94), ("total", 0.94), ("pre", 0.94), ("pre2", 0.94),
                                          ("monyy", 0.94), ("monyy_rev", 0.94), ("uk_first", 1.21),
                                          ("uk_first_dot", 1.21), ("uk_first_rev", 1.21), ("fund_trans", 0.45),
                                          ("fund_num", 0.45), ("ymname_cols_rev", 0.45)])
def test_monthly_files_are_read_whole_and_as_monthly(name, sharpe):
    # Losses as (0.40%), total rows, title lines, "Jan-17", day-first dates on the 1st, tables on their side.
    table = read_table(str(FIXTURES / f"{name}.csv"))
    r = table.frame[pick_column(table.frame)]
    assert check_dates(table.dates) == (12, []) and len(r) in (72, 84)
    assert r.index.is_monotonic_increasing
    assert validate(r, periods_per_year=12).full_sharpe == pytest.approx(sharpe, abs=0.005)


STEPS = np.round(np.sin(np.arange(300) * 7.3) * 0.01 + 0.0006, 6)
SINCE = np.cumprod(1 + STEPS) - 1
LONG = pd.bdate_range("2023-01-02", periods=300)
RUNNING = {
    "cumulative": {"Cumulative return": [f"{v * 100:.4f}%" for v in SINCE]},
    "since inception": {"Return since inception": SINCE},
    "unnamed total": {"Return": [f"{v * 100:.4f}%" for v in SINCE]},
    "percent numbers": {"Cumulative return %": SINCE * 100},
    "ask for the unit": {"Cumulative return": 1.004 + SINCE},
    "year to date": {"YTD": SINCE},
    "running profit": {"Cumulative P&L": SINCE * 1000},
    "total first": {"Total Return": SINCE, "Daily Change %": STEPS},
    "month to date first": {"MTD return": SINCE, "Daily return": STEPS},
}


@pytest.mark.skipif(shutil.which("node") is None or not READER.exists(), reason="needs node and the web/ reader")
def test_python_and_the_website_agree_on_what_each_column_is(tmp_path):
    js = ("const I=require(process.argv[1]);const f=JSON.parse(require('fs').readFileSync(0,'utf8'));"
          "console.log(JSON.stringify(f.map(t=>{const r=I.parseInput(t),q=I.prepare(r,r.ppy);"
          "return [q.kind,q.units,q.scaled,q.values,r.ppy]})))")
    paths = sorted(FIXTURES.glob("*.csv"))
    for name, cols in RUNNING.items():
        paths.append(tmp_path / f"{name}.csv")
        pd.DataFrame({"Date": LONG, **cols}).to_csv(paths[-1], index=False)
    out = subprocess.run(["node", "-e", js, str(READER)], input=json.dumps([p.read_text() for p in paths]),
                         capture_output=True, text=True, check=True)
    same = {"ok": "returns", "bigpct": "percent", "dollar": "money", "cumulative": "levels"}
    for path, (kind, units, scaled, values, ppy) in zip(paths, json.loads(out.stdout)):
        table = read_table(str(path))
        r = table.frame[strategy_column(table.frame.columns).column].dropna()
        found = check_dates(table.dates)[0] if table.dates is not None else None
        mine = prepare(r, str(r.name) in table.signed, found)
        assert (mine.kind, mine.units, mine.scaled, found) == (same.get(kind, kind), units, scaled, ppy), path.name
        np.testing.assert_allclose(mine.values, values, atol=1e-9, err_msg=path.name)


def test_a_return_since_the_start_is_converted_or_refused(tmp_path, capsys):
    def write(name):
        p = tmp_path / "c.csv"
        pd.DataFrame({"Date": LONG, **RUNNING[name]}).to_csv(p, index=False)
        return ["validate", str(p), "--trials", "1"]

    truth = f"full {validate(STEPS, periods_per_year=252).full_sharpe:.2f}"
    for name in ("cumulative", "since inception", "unnamed total", "percent numbers"):
        with pytest.raises(SystemExit, match="running total"):
            main(write(name))
        for flag in ("--cumulative", "--balances"):
            main([*write(name), flag])
            assert truth in capsys.readouterr().out, (name, flag)
    with pytest.raises(SystemExit, match="--cumulative growth .*\n.*--cumulative decimal"):
        main(write("ask for the unit"))
    main([*write("ask for the unit"), "--cumulative", "growth"])
    assert "VERDICT" in capsys.readouterr().out
    for name in ("year to date", "running profit"):
        with pytest.raises(SystemExit, match="not each period's own result"):
            main(write(name))
    with pytest.raises(SystemExit, match="several columns of numbers.*\n.*'Total Return'.*\n.*'Daily Change %'"):
        main(write("total first"))
    for name, more in (("total first", ["--column", "Daily Change %"]), ("month to date first", [])):
        main([*write(name), *more])
        assert f"full {validate(STEPS, periods_per_year=252).full_sharpe:.2f}" in capsys.readouterr().out
    assert any("running total" in n for n in validate(SINCE, periods_per_year=252).notes)  # the library too


def test_smoothed_fund_returns_are_not_taken_for_a_curve():
    rng = np.random.default_rng(2)
    for rho in (0.0, 0.4, 0.8):
        for _ in range(100):
            x = [rng.normal(0, 0.002)]
            for _ in range(83):
                x.append(rho * x[-1] + np.sqrt(1 - rho ** 2) * rng.normal(0, 0.002))
            assert kind_of(0.0085 + np.array(x)) == "returns"


def test_unreadable_dates_stop_the_audit_unless_the_frequency_is_given(tmp_path, capsys):
    p = tmp_path / "d.csv"
    dates = [f"{d:%Y-%m-%d}" for d in MONTHS]
    dates[7] = "31.31.2015"
    pd.DataFrame({"Date": dates, "Return": X}).to_csv(p, index=False)
    with pytest.raises(SystemExit, match="could not be read .*--periods"):
        main(["validate", str(p), "--trials", "1"])
    main(["validate", str(p), "--trials", "1", "--periods", "12"])
    assert "Read 90 monthly returns" in capsys.readouterr().out


def test_the_benchmark_is_matched_by_date_and_prices_are_converted(tmp_path, capsys):
    days = pd.bdate_range("2015-01-01", periods=1500)
    bench = pd.Series(np.random.default_rng(1).normal(0.0004, 0.01, 1500), index=days)
    strat = (bench + 0.0003).iloc[700:]                      # better than the benchmark every single day
    s, b = tmp_path / "s.csv", tmp_path / "b.csv"
    strat.rename("return").to_csv(s, index_label="date")
    want = f"Benchmark Sharpe {validate(bench.iloc[700:]).full_sharpe:.2f} | beats it out-of-sample: yes"
    for frame in (bench.rename("return"), (100 * (1 + bench).cumprod()).rename("close"),
                  bench.rename("return").iloc[::-1]):
        frame.to_csv(b, index_label="date")
        main(["validate", str(s), "--trials", "1", "--benchmark", str(b)])
        assert want in capsys.readouterr().out
    bench.iloc[:900].to_csv(b, index_label="date")
    with pytest.raises(SystemExit, match="no figure for 600 of the strategy's 800 periods"):
        main(["validate", str(s), "--trials", "1", "--benchmark", str(b)])
    bench.to_csv(b, index=False)
    with pytest.raises(SystemExit, match="Add a date column"):
        main(["validate", str(s), "--trials", "1", "--benchmark", str(b)])


def test_screen_reads_newest_first_and_refuses_what_it_cannot_order(tmp_path, capsys):
    rng = np.random.default_rng(21)
    frame = pd.DataFrame(rng.normal(0, 0.008, (300, 3)), columns=list("ABC"))
    frame["C"] -= 0.0016
    levels = (1000 * (1 + frame).cumprod()).assign(Date=LONG)
    p, best = tmp_path / "s.csv", []
    for rows in (levels, levels.iloc[::-1]):
        rows.to_csv(p, index=False)
        main(["screen", str(p), "--bootstrap", "100"])
        best.append(next(ln for ln in capsys.readouterr().out.splitlines() if ln.startswith("Best candidate")))
    assert best[0] == best[1] and "Best candidate: C" not in best[0]
    pd.concat([levels.iloc[100:], levels.iloc[:100]]).to_csv(p, index=False)
    with pytest.raises(SystemExit, match="not in order"):
        main(["screen", str(p), "--bootstrap", "100"])


def test_the_html_report_carries_the_notes(tmp_path):
    p, out = tmp_path / "s.csv", tmp_path / "r.html"
    pd.DataFrame({"Date": MONTHS, "Return": X}).iloc[::-1].to_csv(p, index=False)
    main(["validate", str(p), "--kfold", "3", "--html", str(out)])
    page = out.read_text(encoding="utf-8")
    assert "Read 90 monthly returns" in page and "newest date first" in page and "assumes you only ever tried 1" in page
    assert "For information. This does not change the verdict." in page


def test_growth_factors_are_refused_with_what_to_do(tmp_path):
    x = np.random.default_rng(3).normal(0, 0.01, 300)
    for v in (1 + x, 100 + 100 * x):
        assert kind_of(v) == "factor"
        path = tmp_path / "f.csv"
        pd.DataFrame({"r": v}).to_csv(path, index=False)
        with pytest.raises(SystemExit, match="growth factors"):
            main(["validate", str(path), "--trials", "1", "--periods", "252"])
    assert kind_of(x) == "returns"


# --- third audit: days left out, date styles, dates in parts, and a frequency nobody stated ---------------------------

NY = [d for d in pd.date_range("2020-01-02", "2023-06-30") if trading_day((d - pd.Timestamp(0)).days)]
QUARTERS = [d + pd.offsets.MonthEnd(0) for d in pd.date_range("2003-03-01", periods=70, freq="3MS")]
STYLES = {                                                          # heading, how each date is written, the frequency
    "31JAN2018": ("Date", NY, lambda d: f"{d:%d%b%Y}".upper(), 252), "yymmdd": ("Date", NY, "{:%y%m%d}".format, 252),
    "dd/mm/yyyy": ("Date", NY, "{:%d/%m/%Y}".format, 252), "2018-Jan-31": ("Date", NY, "{:%Y-%b-%d}".format, 252),
    "mmddyyyy": ("Date", NY, "{:%m%d%Y}".format, 252), "ddmmyyyy": ("Date", NY, "{:%d%m%Y}".format, 252),
    "5th of March": ("Date", MONTHS, lambda d: f"{d.day}th of {d:%B %Y}", 12),
    "201801": ("Date", MONTHS, "{:%Y%m}".format, 12), "month 201801": ("Month", MONTHS, "{:%Y%m}".format, 12),
    "18-Jan": ("Date", MONTHS, "{:%y-%b}".format, 12), "01/18": ("Date", MONTHS, "{:%m/%y}".format, 12),
    "2018 Jan": ("Date", MONTHS, "{:%Y %b}".format, 12), "2018M01": ("Date", MONTHS, "{:%YM%m}".format, 12),
    "y m d": ("Year,Month,Day", NY, "{:%Y,%m,%d}".format, 252),
    "day of the year": ("Year,Day", NY, lambda d: f"{d.year},{d.dayofyear}", 252),
    "y q": ("Year,Quarter", QUARTERS, lambda d: f"{d.year},{d.quarter}", 4),
    "1Q18": ("Quarter", QUARTERS, lambda d: f"{d.quarter}Q{d:%y}", 4),
    "y w": ("Year,Week", pd.date_range("2019-01-04", periods=200, freq="7D"),
            lambda d: "{},{}".format(*d.isocalendar()[:2]), 52),
    # these say too little, so the frequency is asked for
    "year only": ("Year", NY, "{:%Y}".format, None), "year and month": ("Year,Month", NY, "{:%Y,%m}".format, None),
    "month label": ("Date", NY, "{:%Y-%m}".format, None), "day-month": ("Date", NY, "{:%d-%b}".format, None),
    "counter": ("Month", range(1, 91), str, None),
}


def _styled(tmp_path, name, newest_first=False):
    head, days, write, ppy = STYLES[name]
    r = np.round(np.sin(np.arange(len(days)) * 7.3) * 0.02, 5)
    lines = [f"{write(d)},{x}" for d, x in zip(days, r)]
    p = tmp_path / f"{name.replace('/', '')}{newest_first}.csv"
    p.write_text(f"{head},Return\n" + "\n".join(lines[::-1] if newest_first else lines))
    return p, r, ppy


@pytest.mark.parametrize("newest_first", [False, True])
@pytest.mark.parametrize("name", STYLES)
def test_every_date_style_is_read_or_asked_about(tmp_path, capsys, name, newest_first):
    p, r, ppy = _styled(tmp_path, name, newest_first)
    table = read_table(str(p))
    assert table.trades == 0 and list(table.frame) == ["Return"]
    if ppy:
        assert check_dates(table.dates) == (ppy, [])
        np.testing.assert_allclose(table.frame["Return"], r)
        return
    assert table.order == "unread" and len(table.frame) == len(r)
    for command in ("validate", "screen"):
        with pytest.raises(SystemExit, match="--periods"):
            main([command, str(p)])
    main(["validate", str(p), "--periods", "12", "--trials", "1"])
    assert "monthly returns" in capsys.readouterr().out


@pytest.mark.skipif(shutil.which("node") is None or not READER.exists(), reason="needs node and the web/ reader")
def test_the_website_reads_every_date_style_the_same_way(tmp_path):
    js = ("const I=require(process.argv[1]);const f=JSON.parse(require('fs').readFileSync(0,'utf8'));"
          "console.log(JSON.stringify(f.map(t=>{const r=I.parseInput(t);"
          "return [r.values,r.ppy,!!r.unread,r.missing]})))")
    paths = [_styled(tmp_path, n, back)[0] for n in STYLES for back in (False, True)]
    worst = np.argsort(np.sin(np.arange(len(NY)) * 7.3)[1:-1])[:40] + 1
    paths.append(tmp_path / "left out.csv")
    pd.DataFrame({"Date": NY, "Return": X[0]}).drop(index=worst).to_csv(paths[-1], index=False)
    out = subprocess.run(["node", "-e", js, str(READER)], input=json.dumps([p.read_text() for p in paths]),
                         capture_output=True, text=True, check=True)
    for path, (values, ppy, unread, missing) in zip(paths, json.loads(out.stdout)):
        table = read_table(str(path))
        found, problems = check_dates(table.dates) if table.dates is not None else (table.freq, [])
        assert (found, table.order == "unread", bool(problems)) == (ppy, unread, missing > 0), path.name
        np.testing.assert_allclose(table.frame["Return"], values, atol=1e-9, err_msg=path.name)
    assert missing == 40 and problems[0].startswith("40 trading days are missing, starting after ")


def test_the_worst_days_cannot_be_left_out_in_silence(tmp_path, capsys):
    p, r = tmp_path / "d.csv", np.random.default_rng(7).normal(0.0001, 0.01, len(NY))
    frame = pd.DataFrame({"Date": NY, "Return": r})
    frame.drop(index=np.argsort(r[1:-1])[:40] + 1).to_csv(p, index=False)
    main(["validate", str(p), "--trials", "1"])
    assert "40 trading days are missing" in capsys.readouterr().err
    frame.loc[5, "Return"] = np.nan                                  # a row without a number is a missing day too
    frame.to_csv(p, index=False)
    main(["validate", str(p), "--trials", "1"])
    assert "1 trading day is missing" in capsys.readouterr().err


def test_month_labels_run_to_the_month_end_percents_are_offered_and_a_benchmark_is_no_candidate(tmp_path, capsys):
    p = tmp_path / "m.csv"
    pd.DataFrame({"Month": MONTHS.strftime("%b %Y"), "Return": X}).to_csv(p, index=False)
    main(["validate", str(p), "--trials", "1"])
    assert "2015-01-01 to 2022-06-30" in capsys.readouterr().out
    quarters = [f"Q{d.quarter} {d.year}" for d in QUARTERS]
    pd.DataFrame({"Quarter": quarters, "Return": X[:70] * 900}).to_csv(p, index=False)
    with pytest.raises(SystemExit, match="If they are percents"):
        main(["validate", str(p), "--trials", "1"])
    pd.DataFrame({"Month": MONTHS, "A": X, "B": X[::-1], "S&P 500": X + 0.01}).to_csv(p, index=False)
    main(["screen", str(p), "--bootstrap", "200"])
    out, err = capsys.readouterr()
    assert "Searched 2 candidates" in out and "left out 'S&P 500', because it is a benchmark" in err


@pytest.mark.skipif(shutil.which("node") is None or not READER.exists(), reason="needs node and the web/ reader")
def test_the_same_columns_are_benchmarks_on_the_website():
    grids = [["A", "B", "S&P 500"], ["cfg_1", "SPY", "Benchmark return"], ["Russell 2000 TR (%)", "x"], ["SPY", "GLD"],
             ["Benchmark"], ["Market neutral", "S&P 500 momentum", "index arb"], ["MSCI World Index", "T-Bills", "RSI"],
             ["risk_free", "qqq", "MACD"], ["Bloomberg US Aggregate Bond Index", "Market", "v2"]]
    js = ("const I=require(process.argv[1]),c=JSON.parse(require('fs').readFileSync(0,'utf8')),"
          "v=[...Array(80)].map((_,i)=>Math.sin(i*7.3)/100);console.log(JSON.stringify(c.map(l=>{"
          "const o=I.candidatesAsReturns(Object.fromEntries(l.map(n=>[n,v]))).cols;return l.filter(n=>!(n in o))})))")
    out = subprocess.run(["node", "-e", js, str(READER)], input=json.dumps(grids), capture_output=True, text=True,
                         check=True)
    assert json.loads(out.stdout) == [benchmarks(g) for g in grids]


def test_good_days_copied_onto_closed_days_are_named_and_a_foreign_calendar_is_asked_about(tmp_path, capsys):
    p, r = tmp_path / "d.csv", np.random.default_rng(7).normal(0.0001, 0.01, len(NY))
    frame = pd.DataFrame({"Date": NY, "Return": r})
    sat = pd.date_range(NY[0], NY[-1], freq="W-SAT")[::6]
    more = pd.DataFrame({"Date": sat, "Return": np.sort(r)[::-1][:len(sat)]})
    pd.concat([frame, more]).sort_values("Date").to_csv(p, index=False)
    main(["validate", str(p), "--trials", "1"])
    err = " ".join(capsys.readouterr().err.split())
    assert f"return on {len(sat)} days when its market looks closed, such as Saturday, January 4, 2020" in err
    zeros = frame.set_index("Date").reindex(pd.bdate_range(NY[0], NY[-1]), fill_value=0.0).rename_axis("Date")
    zeros.to_csv(p)                                                  # holidays shown as 0
    main(["validate", str(p), "--trials", "1"])
    assert "closed" not in capsys.readouterr().err
    zeros = zeros.assign(Return=np.random.default_rng(8).normal(0.0001, 0.01, len(zeros)))
    zeros.drop(pd.bdate_range("2021-06-07", "2021-06-11")).to_csv(p)
    main(["validate", str(p), "--trials", "1"])
    err = " ".join(capsys.readouterr().err.split())
    assert "no row for 5 weekdays, the first after 2021-06-04. Was your market closed on those days?" in err


def test_basis_points_and_the_first_period_of_a_total(tmp_path, capsys):
    p = tmp_path / "b.csv"
    pd.DataFrame({"Date": LONG, "Return (bps)": STEPS * 1e4}).to_csv(p, index=False)
    main(["validate", str(p), "--trials", "1"])
    out, err = capsys.readouterr()
    assert f"full {validate(STEPS, periods_per_year=252).full_sharpe:.2f}" in out and "as basis points" in err
    pd.DataFrame({"Date": LONG, "Cumulative return": SINCE}).to_csv(p, index=False)
    main(["validate", str(p), "--trials", "1", "--cumulative"])
    assert "Read 300 daily returns" in capsys.readouterr().out
    pd.DataFrame({"Date": LONG, "Cumulative return": 0.4 + SINCE}).to_csv(p, index=False)  # began earlier
    main(["validate", str(p), "--trials", "1", "--cumulative"])
    assert "Read 299 daily returns" in capsys.readouterr().out


@pytest.mark.skipif(shutil.which("node") is None, reason="node not installed")
def test_the_market_calendar_is_the_same_as_the_website():
    rng, cases = np.random.default_rng(11), []
    weeks = [range(5), range(5), range(5), (6, 0, 1, 2, 3), (6, 0, 1, 2, 3, 4), range(7), (5, 6, 0, 1, 2)]
    for i in range(140):
        a = int(rng.integers(5500, 20000))
        span, week = range(a, a + int(rng.integers(90, 2600))), weeks[i % len(weeks)]
        later = span[len(span) // 2] if i % 9 == 0 else span[-1] + 1                # some start trading every day
        days = [d for d in span if (_weekday(d) in week or d >= later)
                and (i % 4 == 0 or trading_day(d) or _weekday(d) > 4)]
        if i % 5 == 0:                                                             # bonds
            days = [d for d in days if not (_weekday(d) == 0 and pd.Timestamp(d, unit="D").month == 10
                                            and 8 <= pd.Timestamp(d, unit="D").day <= 14)]
        gone = set(rng.choice(days, int(rng.integers(0, 30)), replace=False).tolist())
        cases.append([d for d in days if d not in gone])
    for i, market in enumerate(_MARKETS * 4):
        a = int(rng.integers(6000, 17000))
        shut = {} if market == "none" else {d for y in range(1986, 2027) for d, r in _shuts(market, y).items()
                                            if r != "?" or market != "xmas"}
        cases.append([d for d in range(a, a + 1500 + 400 * (i % 6)) if _weekday(d) < 5 and d not in shut])
        assert day_check(cases[-1]) == DayCheck([], [], market not in ("none", "xmas")), market
    records = [(c, None) for c in cases]
    for i, (days, _) in enumerate(records[:]):                                     # with returns, idle days and copies
        r = np.where(rng.random(len(days)) < (1, 0.4, 0.05)[i % 3], rng.normal(0.0002, 0.01, len(days)), 0.0)
        shut = [d for d in range(days[0], days[-1]) if d not in set(days) and (i % 2 or _weekday(d) == 5)]
        copied = rng.choice(shut, len(shut) // (1 + i % 7), replace=False).tolist() if shut else []
        best = np.sort(r)[::-1][:len(copied)].tolist()
        both = sorted([*zip(days, r.tolist()), *zip(copied, best)])
        records.append(([d for d, _ in both], [x for _, x in both]))
    js = ("const I=require(process.argv[1]),c=JSON.parse(require('fs').readFileSync(0,'utf8')),n=l=>l.map(d=>d/864e5);"
          "console.log(JSON.stringify(c.map(([d,r])=>{const x=I.dayCheck(d.map(d=>d*864e5),r||undefined);"
          "return [n(x.missing),n(x.extra),x.sure]})))")
    out = subprocess.run(["node", "-e", js, str(READER)], input=json.dumps(records), capture_output=True,
                         text=True, check=True)
    theirs = json.loads(out.stdout)
    for (days, r), want in zip(records, theirs):
        got = day_check(days, r)
        assert [got.missing, got.extra, got.sure] == want
    assert sum(bool(m) for m, _, _ in theirs) > 120 and sum(bool(e) for _, e, _ in theirs) > 90


def test_the_next_section_of_a_broker_file_is_not_a_return(tmp_path):
    part, days = "Time Period Benchmark Comparison", [d for d in range(market_day(2024, 1, 2), 19880) if trading_day(d)]
    rows = [f"{part},Data,{pd.Timestamp(d, unit='D'):%m/%d/%y},SPXTR,0.3,U1234567,{0.5 - i % 3 / 2}"
            for i, d in enumerate(days)]
    path = tmp_path / "ib.csv"
    path.write_text("\n".join([f"{part},Header,Date,BM1,BM1Return,U1234567,U1234567Return", *rows,
                               "Allocation by Asset Class,Header,Date,Cash,Equities,NAV",
                               "Allocation by Asset Class,Data,06/05/24,1000,139000,140000"]) + "\n")
    table = read_table(str(path))
    values = table.frame["U1234567Return"].dropna()
    assert len(values) == len(days) and table.order == "asc" and check_dates(values.index) == (252, [])


def _said(days, keep=lambda i, d: True):
    dates = _index([d for i, d in enumerate(days) if keep(i, d)])
    return " ".join(check_dates(dates, pd.Series([0.01 * np.sin(i * 12.9) for i in range(len(dates))]))[1])


def test_days_left_out_before_1986_stray_returns_and_wild_years_are_named():
    def span(a, b):
        return [d for d in range(market_day(*a), market_day(*b) + 1) if trading_day(d)]

    old, new = span((1976, 1, 2), (1985, 12, 31)), span((2020, 1, 2), (2023, 12, 29))
    assert _said(old) == ""
    assert "most of them before 1986" in _said(old, lambda i, d: i % 13 != 5)
    # One stray return on Thanksgiving doesn't turn a New York record into another country's.
    stray = sorted([*[d for i, d in enumerate(new) if i % 90 != 20], market_day(2021, 11, 25)])
    assert "trading days are missing" in _said(stray)
    assert "Was your market closed" not in _said(stray)
    london = [d for d in range(new[0], new[-1] + 1) if _weekday(d) < 5 and d not in _shuts("london", 1970 + d // 365)]
    assert "holidays of any market we know" in _said(london, lambda i, d: i % 11 != 5)
    assert "before 1900" in _said([market_day(1024, 1, 2), *new])
    assert "in the future" in _said([*new, market_day(9999, 12, 31)])


def test_a_file_with_a_wild_year_is_read_with_any_pandas(tmp_path):
    days = [d for d in range(market_day(2023, 1, 2), market_day(2023, 6, 30)) if trading_day(d)]
    for year, said in ((1024, "before 1900"), (1650, "before 1900"), (2500, "in the future"), (9999, "in the future")):
        rows = [f"{np.datetime64(d, 'D')},{0.01 * np.sin(i * 12.9):.4f}" for i, d in enumerate(days)]
        rows[0 if year < 1900 else -1] = f"{year}-01-06,0.0012"
        file = tmp_path / f"{year}.csv"
        file.write_text("\n".join(["Date,Return", *rows]))
        table = read_table(file)
        assert said in " ".join(check_dates(table.dates)[1])


# --- fourth audit -----------------------------------------------------------------------------------------------------

HEADINGS = ["Gross|Net|60/40 Blend", "Composite Gross|Composite Net|Bloomberg US Agg", "Net|Gross", "A|B", "Return",
            "Gross|Net|Accounts|Assets", "Net of fees|Gross of fees|Russell 2000", "Before fees|After fees",
            "Return|SPY", "MTD return|Daily return",
            "Equity|Return", "Momentum v3|SPX", "Strategy|SPY", "Return|Excess return", "S&P 500 covered call|Cash",
            "Price|Open|High|Low|Vol.|Change %", "Open|High|Low|Close|Adj Close|Volume", "MTD|YTD", "Fund|Benchmark",
            "Net Asset Value|Net Flows", "Net P&L|Return %", "Total Return|Net Return %|Accounts", "Assets",
            "Alpha|Beta", "Cumulative return|Daily return", "Account value|Deposits", "Return|Monthly gain",
            "Net|Net (USD)", "Net|ACWI ex", "Time Weighted Return|Portfolio Value", "TWR|Benchmark",
            "Low Volatility|Market", "Dividend Growth Net|S&P 500", "Tax-Managed Equity Net|Account Value",
            "NAV per Share|Units", "Total Return incl. Dividends|Price Return", "Net Return|Account Value|S&P 500 TR",
            "Return|Balance", "Class A Net|Class I Net", "Net Return|Performance Fee", "Return|Win Rate",
            "Return|Core Equity", "Lakeside Core Equity|Policy Portfolio Return", "Fund|Category Return",
            "Fund|CPI + 3% Return", "NAV|Hurdle Return", "Portfolio|Target Return", "Value Equity|Reference Return",
            "Core Equity Gross|Core Equity Net|S&P 500", "Low Volatility Return|Balance", "TWR|P&L",
            "Net|Daily Balance", "Total Return|NAV", "Fund|Portfolio Return", "Excess Net Return|Net Return",
            "Return|Net Exposure"]
PLAIN = {"Gross|Net|60/40 Blend": False, "Net|Gross": True, "Return": True, "Assets": True, "Return|SPY": True,
         "Equity|Return": True, "Net Return|Account Value|S&P 500 TR": True, "Return|Balance": True,
         "Before fees|After fees": True, "Gross|Net|Accounts|Assets": True, "Account value|Deposits": False,
         "Time Weighted Return|Portfolio Value": True, "Dividend Growth Net|S&P 500": False,
         "Return|Core Equity": False,
         "Return|Win Rate": False, "Cumulative return|Daily return": True, "Net P&L|Return %": True,
         "Lakeside Core Equity|Policy Portfolio Return": False, "Fund|Portfolio Return": False}


@pytest.mark.skipif(shutil.which("node") is None or not READER.exists(), reason="needs node and the web/ reader")
def test_python_and_the_website_see_the_same_strategy_column(tmp_path):
    js = ("const I=require(process.argv[1]);const f=JSON.parse(require('fs').readFileSync(0,'utf8'));"
          "console.log(JSON.stringify(f.map(t=>{const r=I.parseInput(t);return [r.column,r.ask,r.clear]})))")
    rows = ["\n".join(",".join([f"{d:%Y-%m-%d}"] + [f"{0.01 * np.sin(i * 7 + k):.4f}" for k in range(h.count("|") + 1)])
                      for i, d in enumerate(MONTHS)) for h in HEADINGS]
    texts = [f"Date,{h.replace('|', ',')}\n{r}" for h, r in zip(HEADINGS, rows)]
    out = subprocess.run(["node", "-e", js, str(READER)], input=json.dumps(texts), capture_output=True, text=True,
                         check=True)
    for h, text, web in zip(HEADINGS, texts, json.loads(out.stdout)):
        p = tmp_path / "h.csv"
        p.write_text(text)
        frame = read_table(str(p)).frame
        mine = strategy_column(frame.columns)
        assert [mine.column, mine.ask, mine.clear] == web, h
        assert mine.plain == PLAIN.get(h, mine.plain), h
        if mine.plain:
            assert pick_column(frame) == mine.column
        else:
            with pytest.raises(SystemExit, match="Say which one to read with --column"):
                pick_column(frame)


def test_losses_larger_than_the_capital_stop_the_audit(tmp_path, capsys):
    p = tmp_path / "pl.csv"
    pd.DataFrame({"Date": DAYS, "P&L": X * 9000 - 40}).to_csv(p, index=False)
    with pytest.raises(SystemExit, match=r"larger than --capital 1,000: nothing would be left on 2023-0\d-\d\d"):
        main(["validate", str(p), "--trials", "1", "--capital", "1000"])
    main(["validate", str(p), "--trials", "1", "--capital", "100000"])
    out, err = capsys.readouterr()
    assert "Read 90 daily returns" in out
    assert "from profit amounts, on a starting value of 100,000. If money was added or taken out after that, the" in err
    pd.DataFrame({"P&L": X * 9000 - 40}).to_csv(p, index=False)
    with pytest.raises(SystemExit, match=r"nothing would be left in row \d+"):
        main(["validate", str(p), "--trials", "1", "--capital", "1000", "--periods", "252"])


def test_a_trading_statement_is_refused_with_what_works_instead(tmp_path):
    p = tmp_path / "Statement.htm"
    for text in ("<html><table><tr><td>Closed Transactions:</td></tr></table></html>",
                 "Trade History Report\t\nTime\tX\n1\t2",
                 "<!DOCTYPE HTML PUBLIC>\n<html><body>1,2</body></html>"):
        p.write_text(text)
        with pytest.raises(SystemExit, match="not a CSV. For a MetaTrader statement"):
            main(["validate", str(p), "--trials", "1"])


def test_the_benchmark_file_can_name_its_column(tmp_path, capsys):
    s, b = tmp_path / "s.csv", tmp_path / "b.csv"
    pd.DataFrame({"Date": MONTHS, "Return": X}).to_csv(s, index=False)
    pd.DataFrame({"Date": MONTHS, "World": X - 0.001, "Europe": X + 0.001}).to_csv(b, index=False)
    with pytest.raises(SystemExit, match="'Europe'.*\n.*--benchmark-column"):
        main(["validate", str(s), "--trials", "1", "--benchmark", str(b)])
    main(["validate", str(s), "--trials", "1", "--benchmark", str(b), "--benchmark-column", "World"])
    assert "beats it out-of-sample: yes" in capsys.readouterr().out


# --- seventh audit ----------------------------------------------------------------------------------------------------

_MON = "Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct,Nov,Dec"


def _year_row(y, k):
    return ",".join([str(y), *(f"{k + i / 10:.1f}%" for i in range(12))])


def _tables():
    r, head = _year_row, "Year," + _MON
    side = ["Gross" + "," * 13 + "Net" + "," * 12, f"{head},{head}", r(2020, 1) + "," + r(2020, 2),
            r(2021, 3) + "," + r(2021, 4)]
    down = [f"{m},1.{i}%,2.{i}%" for i, m in enumerate(_MON.split(","))]
    kinds = [f"{y},{n},{r(y, k)[5:]}" for y, n, k in
             [(2020, "Gross", 1), (2020, "Net", 2), (2021, "Gross", 3), (2021, "Net", 4)]]
    return {
        "stacked": ["Gross of fees", head, r(2020, 1), r(2021, 2), "Net of fees", head, r(2020, 3), r(2021, 4)],
        "one heading": ["Fund X", head, r(2020, 1), r(2021, 2), "Net of fees", r(2020, 3), r(2021, 4)],
        "newest first": [head, r(2021, 1), r(2020, 2), r(2021, 3), r(2020, 4)],
        "a label": ["Year,Series," + _MON, *kinds],
        "row by row": [head, r(2020, 1), r(2020, 2), r(2021, 3), r(2021, 4)],
        "two pages": ["Net of fees,", head, r(2018, 1), r(2019, 1), "Net of fees (continued),", head, r(2020, 2)],
        "other years": ["Gross,", head, r(2018, 1), r(2019, 1), "Net,", head, r(2020, 2), r(2021, 2)],
        "side by side": side,
        "named in the corner": ["Gross," + _MON, r(2020, 1), "Net," + _MON, r(2020, 2)],
        "turned": ["Gross of fees,,", "Month,2020,2021", *down, "Net of fees,,", "Month,2020,2021", *down[::-1]],
        "turned once": ["Month,2020,2021", *down],
        "with a benchmark": ["Fund,", head, r(2020, 1), "S&P 500," + r(2020, 2)[5:], r(2021, 3)],
        "with totals": [head + ",YTD", r(2020, 1) + ",9%", r(2021, 1) + ",8%", "Total,1,2"],
    }


@pytest.mark.skipif(shutil.which("node") is None or not READER.exists(), reason="needs node and the web/ reader")
def test_several_year_by_month_tables_are_told_apart_as_on_the_website(tmp_path):
    js = ("const I=require(process.argv[1]);const f=JSON.parse(require('fs').readFileSync(0,'utf8'));console.log("
          "JSON.stringify(f.map(t=>{const r=I.parseInput(t);return r.choices.map(c=>[c.name,"
          "I.parseInput(t,c.col).values,I.parseInput(t,c.col).from])})))")
    files = {k: "\n".join(v) for k, v in _tables().items()}
    out = subprocess.run(["node", "-e", js, str(READER)], input=json.dumps(list(files.values())), capture_output=True,
                         text=True, check=True)
    several = set()
    for (kind, text), choices in zip(files.items(), json.loads(out.stdout)):
        path = tmp_path / "t.csv"
        path.write_text(text)
        if len(choices) > 1:
            several.add(kind)
            with pytest.raises(SystemExit) as said:
                read_table(str(path))
            assert f"has {len(choices)} tables of monthly returns" in str(said.value) and "--column" in str(said.value)
            assert all(repr(name.replace("Table", "table")) in str(said.value) for name, *_ in choices), kind
        for name, values, start in choices:
            table = read_table(str(path), name if len(choices) > 1 else None)
            np.testing.assert_allclose(table.frame.iloc[:, 0].to_numpy(), values, atol=1e-9, err_msg=kind)
            assert f"{table.dates[0]:%Y-%m}" == start[:7], kind
    assert set(files) - several == {"two pages", "turned once", "with totals"}


def test_the_table_is_chosen_by_name_on_the_command_line(tmp_path, capsys):
    path = tmp_path / "t.csv"
    head, years = "Year," + _MON, range(2014, 2022)
    path.write_text("\n".join(["Gross of fees", head, *(_year_row(y, 1) for y in years), "Net of fees", head,
                               *(_year_row(y, 0.2) for y in years)]))
    with pytest.raises(SystemExit, match="'Gross of fees', 2014 to 2021, first entry 1.0%"):
        main(["validate", str(path), "--trials", "1"])
    # These numbers climb through each year and start again, so they are said to be each month's own.
    assert main(["validate", str(path), "--trials", "1", "--column", "net of fees", "--period-returns"]) == 0
    assert "Read 96 monthly returns from 'Net of fees', 2014-01-01 to 2021-12-31" in capsys.readouterr().out


def test_a_workbook_is_named_as_one(tmp_path):
    path = tmp_path / "table.xlsx"
    path.write_bytes(b"PK\x03\x04" + bytes(200))
    with pytest.raises(SystemExit, match="is a workbook, and this reads CSV files"):
        read_table(str(path))


@pytest.mark.skipif(shutil.which("node") is None or not READER.exists(), reason="needs node and the web/ reader")
def test_a_period_that_has_not_ended_is_left_out_as_on_the_website(tmp_path):
    days = [date(2026, 1, 20) + timedelta(days=i) for i in range(0, 400, 3)]
    cases = [(d, ppy, t) for d in days[::7] for ppy in (252, 52, 12, 4) for t in days[::2]]
    js = ("const I=require(process.argv[1]);const f=JSON.parse(require('fs').readFileSync(0,'utf8'));"
          "console.log(JSON.stringify(f.map(([d,p,t])=>I.stillOpen(Date.parse(d),p,Date.parse(t)))))")
    out = subprocess.run(["node", "-e", js, str(READER)], capture_output=True, text=True, check=True,
                         input=json.dumps([[str(d), ppy, str(t)] for d, ppy, t in cases]))
    assert [_still_open(*c) for c in cases] == json.loads(out.stdout)
    this = pd.Timestamp.now().to_period("M") + 1
    months = pd.period_range(end=this, periods=70, freq="M")
    path = tmp_path / "m.csv"
    path.write_text("Month,Return\n" + "\n".join(f"{m},0.0{i % 9 + 1}" for i, m in enumerate(months[:-1])))
    table = read_table(str(path))
    closed = not _still_open(months[-2].end_time.date(), 12)
    assert len(table.frame) == 69 - (not closed)
    assert closed or "because it hasn't ended yet" in " ".join(table.notes)
    path.write_text("Month,Return\n" + "\n".join(f"{m + 3},0.0{i % 9 + 1}" for i, m in enumerate(months)))
    assert "in the future" in " ".join(check_dates(read_table(str(path)).dates)[1])


# --- eighth audit: nothing that looks like data is left out in silence ------------------------------------------------


def _month_table(rows, first="Year,,"):
    return "\n".join([first + _MON, *rows])


def _left_files():
    fund, index = [_year_row(y, 1)[4:] for y in range(2019, 2027)], [_year_row(y, 2)[4:] for y in range(2019, 2027)]
    years = [str(y) for y in range(2019, 2027)]
    once = [line for y, a, b in zip(years, index, fund) for line in (f"{y},S&P 500{a}", f",Fund{b}")]
    plain = [y + "," + a for y, a in zip(years, fund)]
    column = [f"{m:%Y-%m-%d},{i % 7 - 2}.5%" for i, m in enumerate(MONTHS)]
    last = plain[:-1] + [plain[-1].replace("1.5%", "-14.8% (e)")]
    return {
        "year once": _month_table(once),
        "estimate": _month_table(last),
        "star": _month_table([x.replace("(e)", "*") for x in last]),
        "text at the end": _month_table(plain[:-1] + [plain[-1].replace("2.1%", "see note 4")]),
        "text at the start": _month_table([plain[0].replace("1.0%", "n/r 2"), *plain[1:]]),
        "average": _month_table([*plain, "Average," + "," + ",".join(["1%"] * 12)]),
        "month below": _month_table([*plain[:-1], "", "Nov 2026,-14.8%"]),
        "second record": _month_table([*plain, "", "Date,Return", *column]),
        "column, estimate": "\n".join(["Date,Return", *column[:-1], column[-1] + " (est.)"]),
        "column, text": "\n".join(["Date,Return", *column[:-1], column[-1].split(",")[0] + ",about -14"]),
        "column, notes": "\n".join(["Date,Return", *column, "Sharpe ratio,1.2", "* Net of a 1.5% fee", "Unaudited."]),
        "column, pending": "\n".join(["Date,Return", *column[:-1], column[-1].split(",")[0] + ",Pending"]),
    }


@pytest.mark.skipif(shutil.which("node") is None or not READER.exists(), reason="needs node and the web/ reader")
def test_what_was_not_read_is_named_as_on_the_website(tmp_path):
    js = ("const I=require(process.argv[1]);const f=JSON.parse(require('fs').readFileSync(0,'utf8'));console.log("
          "JSON.stringify(f.map(t=>I.parseInput(t).choices.map(c=>{const r=I.parseInput(t,c.col);return [c.name,"
          "r.values,r.unused.map(u=>[u.line||0,u.text,u.why,!!u.stop]),r.marked.length]}))))")
    files = _left_files()
    out = subprocess.run(["node", "-e", js, str(READER)], input=json.dumps(list(files.values())), capture_output=True,
                         text=True, check=True)
    path = tmp_path / "t.csv"
    for (kind, text), choices in zip(files.items(), json.loads(out.stdout)):
        path.write_text(text)
        for name, values, unused, marked in choices:
            table = read_table(str(path), name if len(choices) > 1 else None)
            it = str(table.frame.columns[0])
            np.testing.assert_allclose(table.frame[it].dropna().to_numpy(), values, atol=1e-9, err_msg=kind)
            assert [[u.line, u.text, u.why, u.stop] for u in table.left_out([it])] == unused, kind
            assert len(table.marked.get(it, [])) == marked, kind


def test_a_benchmark_or_a_loss_is_never_left_out_in_silence(tmp_path, capsys):
    path, files = tmp_path / "t.csv", _left_files()

    def run(kind, *more):
        path.write_text(files[kind])
        code = main(["validate", str(path), "--trials", "1", "--period-returns", *more])
        return code, capsys.readouterr()

    with pytest.raises(SystemExit, match="'S&P 500', 2019 to 2026.*\n.*'Fund', 2019 to 2026"):
        run("year once")
    for kind in ("estimate", "star", "column, estimate"):
        assert "marks 1 return as an estimate or with a note" in run(kind)[1].err, kind
    for kind, named in (("text at the end", "cell N9 'see note 4'"), ("text at the start", "cell C2 'n/r 2'"),
                        ("month below", "row 10 'Nov 2026, -14.8%'"), ("second record", "beside the table"),
                        ("column, text", "'about -14'")):
        with pytest.raises(SystemExit) as said:
            run(kind)
        assert named in str(said.value) and "--allow-unread" in str(said.value), kind
        assert "left out, because of --allow-unread" in run(kind, "--allow-unread")[1].err, kind
    assert "row 10 'Average, 1%, 1%, 1%' (figures about the record)" in run("average")[1].err
    assert "Sharpe ratio" in run("column, notes")[1].err
    assert "not used" not in run("column, pending")[1].err


def test_percents_without_a_sign_are_a_question(tmp_path, capsys):
    path = tmp_path / "p.csv"
    for scale, days in ((0.8, MONTHS), (0.15, MONTHS), (0.05, DAYS)):
        pd.DataFrame({"Date": days, "Net": (X * 60 + 1).round(3) * scale}).to_csv(path, index=False)
        with pytest.raises(SystemExit, match=r"Are the numbers in column 'Net' percents\?.*\n.*--percent if .*--as-is"):
            main(["validate", str(path), "--trials", "1"])
        assert main(["validate", str(path), "--trials", "1", "--percent"]) == 0
        assert "as percents, because of --percent" in capsys.readouterr().err
        assert main(["validate", str(path), "--trials", "1", "--as-is"]) == 0
    pd.DataFrame({"Date": MONTHS, "Net": X + 0.01}).to_csv(path, index=False)
    assert main(["validate", str(path), "--trials", "1"]) == 0


@pytest.mark.skipif(shutil.which("node") is None or not READER.exists(), reason="needs node and the web/ reader")
def test_the_month_a_date_stands_for_is_the_same_on_the_website():
    ends = [d.date() for d in pd.date_range("2020-01-01", periods=60, freq="MS") + pd.offsets.MonthEnd(0)]
    firsts = [d.date() for d in pd.date_range("2020-01-01", periods=60, freq="MS")]

    def moved(days, step):
        return [d + timedelta(days=step * (({5: 2, 6: 1} if step > 0 else {5: 1, 6: 2}).get(d.weekday(), 0)))
                for d in days]

    lists = [ends, firsts, moved(ends, 1), moved(ends, -1), moved(firsts, 1), moved(firsts, -1),
             [d + timedelta(days=14) for d in firsts], [*ends[:30], date(2022, 7, 1), *ends[31:]]]
    js = ("const I=require(process.argv[1]);const f=JSON.parse(require('fs').readFileSync(0,'utf8'));"
          "console.log(JSON.stringify(f.map(l=>I.closing(l.map(d=>Date.parse(d)),12)"
          ".map(d=>new Date(d).toISOString().slice(0,10)))))")
    out = subprocess.run(["node", "-e", js, str(READER)], capture_output=True, text=True, check=True,
                         input=json.dumps([[str(d) for d in x] for x in lists]))
    assert [[str(d) for d in _closing(x, 12)] for x in lists] == json.loads(out.stdout)
    assert _closing(lists[2], 12) == ends


def test_months_we_cannot_place_say_how_to_write_the_table(tmp_path):
    path = tmp_path / "t.csv"
    years = [f"FY{y}," + ",".join(["1.5%"] * 12) for y in range(2019, 2025)]
    turned = [f"{m},1%,2%" for m in _MON.split(",")]
    wide = "Fund," + ",".join(f"{2024 + m // 12}-{m % 12 + 1:02d}" for m in range(24))
    wide += "\nA" + ",1%" * 24 + "\nB" + ",1%" * 24
    for text, said in (("\n".join(["Year," + _MON, *years]), "and each month as Jan"),
                       ("\n".join(["Month,FY2023,FY2024", *turned]), "Write each year as 2019"),
                       (wide, "Put the dates in one column")):
        path.write_text(text)
        with pytest.raises(SystemExit, match=said):
            read_table(str(path))


def test_the_name_suggested_for_a_table_is_one_that_says_net(tmp_path):
    path = tmp_path / "t.csv"
    for names, said in ((("Gross", "Net", "S&P 500"), "such as --column 'Net'."),
                        (("Fund", "S&P 500"), "name of the table.")):
        rows = [f"{y},{n}{_year_row(y, 1)[4:]}" for y in (2020, 2021) for n in names]
        path.write_text(_month_table(rows))
        with pytest.raises(SystemExit) as stop:
            read_table(str(path))
        assert str(stop.value).endswith(said)


def test_trailing_returns_below_a_year_table_are_no_table_of_their_own(tmp_path):
    path = tmp_path / "t.csv"
    table = [f"{y},{','.join(['1.00%', '-0.50%'] * 6)}" for y in range(2019, 2025)]
    for head, name in ((",1 Month,3 Month,YTD", "Fund"), ("Annualized,1 Year,3 Year,Inception", "Lakeside (Net)"),
                       ("Trailing (%),3M,YTD,1Y", "Net")):
        path.write_text(_month_table([*table, "", head, f"{name},1.2%,3.1%,8.2%", "S&P 500,0.3%,2.2%,12.3%"], "Year,"))
        got = read_table(str(path))
        assert len(got.frame) == 72 and not any(u.stop for u in got.unused), head
        assert any(name in u.text for u in got.unused), head
    other = "Period,Alpha,Beta,Gamma,Delta,Eps,Zeta,Eta,Theta,Iota,Kappa,Lambda,Mu"
    path.write_text(_month_table([*table[:4], "", other, *table[4:]], "Year,"))
    assert [u.why for u in read_table(str(path)).unused if u.stop] == ["a year below other headings"] * 2


def _name_files():
    n = 60
    days = [f"{d:%m/%d/%Y}" for d in pd.date_range("2019-01-31", periods=n, freq=pd.offsets.MonthEnd())]

    def rows(name, k):
        return [f"{name}{',' if name else ''}{d},{((i * k) % 7) - 2.9:.2f}%" for i, d in enumerate(days)]
    smith, total = rows("Smith IRA", 3), rows("Total Portfolio", 5)
    head = "Portfolio,Date,Net"
    pair = [r for two in zip(smith, total) for r in two]
    return {
        "one name": [head, *total], "total last": [head, *smith, *total], "mixed": [head, *pair],
        "newest first": [head, *smith[::-1], *total[::-1]],
        "numbers": ["Account Number,Date,Net", *rows("10001", 3), *rows("10002", 5)],
        "two columns": ["Fund,Class,Date,Net", *(r for f in ("Alpha", "Beta") for c in "AI"
                                                 for r in rows(f"{f},{c}", ord(f[0]) + ord(c)))],
        "typed once": ["Account,Date,Net", *(r if not i else r[r.index(","):] for a in (smith, total)
                                             for i, r in enumerate(a))],
        "own lines": ["Smith IRA,", "Date,Net", *rows("", 3), ",", "Jones Trust,", "Date,Net", *rows("", 5)],
        "renamed": [head, *rows("Growth Plus", 3)[:50], *rows("Max Growth", 3)[50:]],
        "status": ["Status,Date,Net", *rows("Final", 3)[:55], *rows("Estimate", 3)[55:]],
        "a statistic": [head, *smith, f"Best Month,{days[8]},4%", "Total,,99%"],
        "blank names": [head, *(r for i, r in enumerate(rows("", 3)) for r in [f",{r}", f"Total,{days[i]},12%"]
                                if not r.startswith("Total") or i % 12 == 11)],
    }


def test_rows_for_several_names_are_told_apart_as_on_the_website(tmp_path):
    js = ("const I=require(process.argv[1]);const f=JSON.parse(require('fs').readFileSync(0,'utf8'));console.log("
          "JSON.stringify(f.map(t=>{const one=(n,w)=>{const r=I.parseInput(t,undefined,w);return [n,r.values,"
          "r.unused.map(u=>[u.line||0,u.text,u.why])]},r=I.parseInput(t);return [r.names&&r.names.renamed,!r.names?"
          "[one(null)]:r.names.list.map((x,i)=>one(x.name,i)).concat(r.names.renamed?[one('all','all')]:[])]})))")
    files = {k: "\n".join(v) for k, v in _name_files().items()}
    out = subprocess.run(["node", "-e", js, str(READER)], input=json.dumps(list(files.values())), capture_output=True,
                         text=True, check=True)
    path, several = tmp_path / "t.csv", []
    for (kind, text), (renamed, names) in zip(files.items(), json.loads(out.stdout)):
        path.write_text(text)
        if renamed is not None:
            several.append(kind)
            with pytest.raises(SystemExit, match="change over time" if renamed else f"rows for {len(names)} names"):
                read_table(str(path))
        for name, values, unused in names:
            table = read_table(str(path), name=name)
            it = str(table.frame.columns[0])
            np.testing.assert_allclose(table.frame[it].dropna().to_numpy(), values, atol=1e-9, err_msg=kind)
            assert [[u.line, u.text, u.why] for u in table.left_out([it])] == unused, kind
    assert several == [k for k in files if k not in ("one name", "status", "a statistic")]
    path.write_text(files["mixed"])
    with pytest.raises(SystemExit, match="screener compares columns"):
        main(["screen", str(path)])
    path.write_text(files["mixed"].replace("Smith IRA,", "").replace("Total Portfolio,", "").replace("Portfolio,", ""))
    with pytest.raises(SystemExit, match="more than one return for the same date, such as 2019-01-31"):
        read_table(str(path))


MONTH = ("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")
SIXTY = [round((i * 37 % 41) / 10 - 1.6, 2) for i in range(60)]                 # 2019 to 2023, in percent
ENDS = pd.date_range("2019-01-31", periods=60, freq="M" if int(pd.__version__.split(".")[0]) < 2 else "ME")


def _table(tmp_path, *lines, **how):
    path = tmp_path / "f.csv"
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    return read_table(str(path), **how)


def _same(table, column=None):
    got = table.frame.iloc[:, 0] if column is None else table.frame[column]
    assert got.tolist() == pytest.approx([x / 100 for x in SIXTY]) and list(table.dates.to_period("M")) == list(
        ENDS.to_period("M"))
    return table


def _years(lead="", tail=""):
    return [f"{lead}{2019 + y}," + ",".join(f"{x}%" for x in SIXTY[12 * y:12 * y + 12]) + tail for y in range(5)]


def test_years_may_stand_in_any_column_and_returns_to_date_below_are_no_table(tmp_path):
    head, block = "Year," + ",".join(MONTH), ["", "Trailing Returns,1 Month,3 Month,1 Year", "Fund,1.0%,2.0%,9.0%"]
    for lines in ([head, *_years(), *block], ["," + head, *_years(",")], ["Calendar Year,1,2,3,4,5,6,7,8,9,10,11,12",
                                                                          *_years()]):
        assert not [u for u in _same(_table(tmp_path, *lines)).unused if u.stop]
    worth = 1000 * np.cumprod([1 + x / 100 for x in SIXTY])
    grown = [f",{d:%Y-%m-%d},{v:.2f}" for d, v in zip(ENDS, worth)]      # its dates stand left of the years
    table = _same(_table(tmp_path, ",," + head, *_years(",,"), "", ",Date,Growth of $1000", *grown))
    assert [u.why for u in table.unused] == ["the same record as a value for each month"]


def test_a_total_of_a_year_between_the_months_is_left_out_and_named_when_its_months_are_gone(tmp_path):
    rows = [f"{d:%m/%d/%Y},{x}%" for d, x in zip(ENDS, SIXTY)]
    for label in ("2019 Total", "FY2019", "2019"):
        table = _same(_table(tmp_path, "Date,Net Return", *rows[:12], f"{label},9.1%", *rows[12:]))
        assert [u.why for u in table.unused] == ["a total of months that are in the file"]
    table = _same(_table(tmp_path, "Date,Net Return", "2018 Total,9.1%", *rows))
    assert [(u.why, u.stop) for u in table.unused] == [("a total of months that aren't in the file", True)]


def test_cells_with_and_without_a_percent_sign_in_one_column_are_one_unit(tmp_path):
    for plain in (str, lambda x: f"{x / 100:.4f}"):
        rows = [f"{d:%Y-%m-%d},{f'{x}%' if i % 7 else plain(x)}" for i, (d, x) in enumerate(zip(ENDS, SIXTY))]
        _same(_table(tmp_path, "Date,Net Return", *rows))


def test_estimates_in_a_column_of_their_own_are_named_and_a_for_actual_is_not(tmp_path):
    rows = [f"{d:%Y-%m-%d},{x}%" for d, x in zip(ENDS, SIXTY)]
    table = _same(_table(tmp_path, "Date,Net Return,Status", *(f"{r},{'Estimate' if i > 57 else 'Final'}"
                                                               for i, r in enumerate(rows))), "Net Return")
    assert table.marked["Net Return"] == ["2023-11-30", "2023-12-31"]
    assert not _same(_table(tmp_path, "Date,Net Return", *(r + "A" for r in rows))).marked


def test_a_month_to_date_is_not_the_whole_month(tmp_path):
    rows = [f"{d:%Y-%m-%d},{x}%" for d, x in zip(ENDS, SIXTY)]
    assert check_dates(_table(tmp_path, "Date,Net Return", *rows).dates)[1] == []
    said = check_dates(_table(tmp_path, "Date,Net Return", *rows[:-1], "2023-12-20,1.0%").dates)[1]
    assert len(said) == 1 and "2023-12-20, is before the end of its month" in said[0]


def test_files_without_one_record_in_their_rows_say_what_to_do(tmp_path):
    with pytest.raises(SystemExit, match="a column for each month"):
        _table(tmp_path, "Name," + ",".join(f"{d:%Y-%m}" for d in ENDS), "Core," + ",".join(map(str, SIXTY)))
    with pytest.raises(SystemExit, match="Interactive Brokers.*PortfolioAnalyst"):
        _table(tmp_path, "Statement,Header,Field Name,Field Value", "Statement,Data,Title,Activity Statement",
               "Trades,Header,Symbol,Date/Time,Realized P/L",
               *(f"Trades,Data,SPY,\"{d:%Y-%m-%d}, 10:30:00\",{x}" for d, x in zip(ENDS, SIXTY)))


def test_a_return_before_its_date_with_a_tab_between_is_not_one_number(tmp_path):
    part = [f"{x}%\t{d:%Y%m%d}" for d, x in zip(ENDS, SIXTY)]
    lines = ["Smith IRA\t", "Performance\tMonth", *part, "Total Portfolio\t", *part]
    with pytest.raises(SystemExit, match="2 names"):
        _table(tmp_path, *lines)
    _same(_table(tmp_path, *lines, name="Smith IRA"))


def test_row_numbers_after_an_empty_first_column_are_no_returns(tmp_path):
    rows = [f",{i},{x}%,{d:%Y-%m-%d}" for i, (d, x) in enumerate(zip(ENDS, SIXTY), 1)]
    assert list(_same(_table(tmp_path, ",,Composite Net Return,Date", *rows)).frame) == ["Composite Net Return"]


def test_a_footnote_after_an_empty_first_column_does_not_hide_several_accounts(tmp_path):
    rows = [f",{n},{d:%Y-%m-%d},{x}%" for d, x in zip(ENDS, SIXTY) for n in (10001234, 10001311)]
    _same(_table(tmp_path, ",Account #,Date,Net Return", *rows, ",Past performance is no guide to the future.,,",
                 name="10001311"))


def _grown(shift=0.0, start=10000):
    v, out = start, []
    for x in SIXTY:
        v *= 1 + (x + shift) / 100
        out.append(round(v))
    return out


def test_whole_numbers_under_fund_or_portfolio_are_a_value_to_choose(tmp_path):
    for a, b in (("ABC Growth Fund", "S&P 500 TR"), ("Portfolio", "Benchmark"), ("Composite", "Index"),
                 ("Account", "Deposits"), ("Class A", "Russell 2000")):
        rows = [f"{d:%m/%d/%Y},{x},{y}" for d, x, y in zip(ENDS, _grown(), _grown(0.2))]
        assert list(_table(tmp_path, f"Date,{a},{b}", *rows).frame) == [a, b]
    rows = [f"{10000 + i * i},{d:%m/%d/%Y},{y}" for i, (d, y) in enumerate(zip(ENDS, _grown()))]
    assert len(_table(tmp_path, "Portfolio,Date,Benchmark", *rows).frame.columns) == 2


def test_account_numbers_and_row_numbers_are_left_out_by_name(tmp_path):
    for head, n, why in (("Account", lambda i: 12345678, "account numbers or codes, not returns"),
                         ("Trade ID", lambda i: 900 + i * 37 % 61, "account numbers or codes, not returns"),
                         ("Row", lambda i: i + 1, "row numbers")):
        table = _same(_table(tmp_path, f"{head},Date,Net", *(f"{n(i)},{d:%Y-%m-%d},{x}%" for i, (d, x) in
                                                           enumerate(zip(ENDS, SIXTY)))))
        assert list(table.frame) == ["Net"] and [(u.why, u.stop) for u in table.unused] == [(why, False)]
    rows = [f"{n},{d:%Y-%m-%d},{x}%" for n in (10001, 10002) for d, x in zip(ENDS, SIXTY)]
    _same(_table(tmp_path, "Portfolio,Date,Net", *rows, name="10002"))


def test_whole_rising_dates_are_dates_under_any_heading(tmp_path):
    for head, form in (("Date ID", "%Y%m%d"), ("Period ID", "%Y%m"), ("Account Month", "%Y%m"),
                       ("Portfolio Date", "%Y%m%d"), ("Fund", "%Y%m%d")):
        _same(_table(tmp_path, f"{head},Net Return", *(f"{d:{form}},{x}%" for d, x in zip(ENDS, SIXTY))))


def test_the_last_month_under_a_word_we_cannot_place_is_named_and_stops(tmp_path):
    rows = ["Month,Net Return", *(f"{d:%m/%d/%Y},{x}%" for d, x in zip(ENDS[:-1], SIXTY))]
    for word in ("November", "Nov", "Nov Est", "November (est)", "Estimate", "Flash", "Preliminary", "Unaudited",
                 "Period to date", "Most recent", "Newest", "Final month"):
        table = _table(tmp_path, *rows, f"{word},0.86%")
        assert len(table.frame) == 59 and [u.stop for u in table.unused] == [True], word
    for word in ("Average", "Information ratio", "Best month", "Win rate", "3 Month", "Ann. Vol", "Tail Score"):
        assert [u.stop for u in _table(tmp_path, *rows, f"{word},1.2%").unused] == [False], word


def test_in_and_out_beside_one_return_a_month_are_no_trades(tmp_path):
    for head, a, b in (("Market", "In", "Out"), ("Market", "In-sample", "Out-of-sample"), ("Signal", "Open", "Close")):
        rows = [f"{d:%Y-%m-%d},{x}%,{3000 + i * (i % 3 - 1)},{a if i % 3 else b}" for i, (d, x) in
                enumerate(zip(ENDS, SIXTY))]
        assert _table(tmp_path, f"Date,Net Return,Index Price,{head}", *rows).trades == 0


def test_any_column_that_tells_the_rows_of_a_date_apart_is_asked_about(tmp_path):
    for head, a, b in (("Ticker", "ABCFX", "SPX"), ("CUSIP", "12345A108", "98765B208"), ("PERMNO", 14593, 84788),
                       ("Currency", "USD", "EUR"), ("Manager", "Acme Capital", "Beta Capital"), ("Series", "A", "F"),
                       ("Period", "1 Month", "3 Month"), ("Benchmark Name", "Acme LCG", "Russell 1000")):
        rows = [f"{n},{d:%Y-%m-%d},{x + k}%" for k, n in enumerate((b, a)) for d, x in zip(ENDS, SIXTY)]
        with pytest.raises(SystemExit, match="rows for 2 names"):
            _table(tmp_path, f"{head},Date,Net Return", *rows)
        _same(_table(tmp_path, f"{head},Date,Net Return", *rows, name=str(b)))


def test_a_fact_that_changes_over_time_is_no_name(tmp_path):
    for head, a, b in (("Benchmark", "S&P 500", "Russell 3000"), ("Return Type", "Model fee", "Actual fee"),
                       ("Sample", "In-sample", "Out-of-sample")):
        table = _same(_table(tmp_path, f"Date,Net Return,{head}", *(
            f"{d:%Y-%m-%d},{x}%,{a if i < 30 else b}" for i, (d, x) in enumerate(zip(ENDS, SIXTY)))))
        assert table.notes == [f"the column {head.lower()!r} changes over time, from {a!r} to {b!r}."]


def test_a_journal_with_a_setup_adds_up_by_day_or_reads_one_setup_and_stays_a_list_of_trades(tmp_path):
    days = pd.bdate_range("2024-01-01", periods=90)
    rows = [f"{d:%Y-%m-%d},{n},{100 * (-1) ** i + i + k}" for i, d in enumerate(days)
            for k, n in enumerate(("Breakout", "Fade")) if k == 0 or i % 3]
    with pytest.raises(SystemExit, match="added up by day, add --name all"):
        _table(tmp_path, "Date,Setup,P&L", *rows)
    both = _table(tmp_path, "Date,Setup,P&L", *rows, name="all")
    assert both.trades == 150 and both.frame["P&L"].tolist()[:3] == [100, -197, 205]
    assert _table(tmp_path, "Date,Setup,P&L", *rows, name="Breakout").trades == 90


TWO = " That is 24 returns, from January 2019 to December 2020."


def _year_table(row=lambda y: [str(y)], head=f"Year,{_MON}", years=range(2019, 2024)):
    """Sixty returns as a table of years. `row`: the lines that begin a year, the last one in front of its months."""
    out = [head]
    for k, y in enumerate(years):
        *lines, name = row(y)
        out += [*lines, f"{name}," + ",".join(f"{x}%" for x in SIXTY[12 * k:12 * k + 12])]
    return out


def test_what_a_year_table_writes_about_some_of_its_years_is_a_note(tmp_path):
    def notes(*rows):
        return _same(_table(tmp_path, *rows)).notes

    made = {2019: ["Hypothetical (Backtested)"], 2021: ["Actual"]}

    assert notes(*_year_table(lambda y: made.get(y, []) + [str(y)])) == [
        f"'Hypothetical (Backtested)' stands above 2019 to 2020 in the table.{TWO}",
        "'Actual' stands above 2021 to 2023 in the table. That is 36 returns, from January 2021 to December 2023."]
    assert notes(*_year_table(lambda y: [f"{y} (backtest)" if y < 2021 else str(y)])) == [
        f"'(backtest)' stands beside 2019 to 2020 in the table.{TWO}"]
    assert notes(*_year_table(lambda y: [f"{y}*" if y < 2021 else str(y)]), "* Before 2021 hypothetical") == [
        f"the file puts a mark beside 2019 to 2020 in the table.{TWO}",
        "the file says: '* Before 2021 hypothetical'."]
    assert notes(*_year_table(), "Past performance is no guide.") == []
    assert notes("Date,Net Return", *(f"{d:%Y-%m-%d},{x}%" for d, x in zip(ENDS, SIXTY)),
                 "Returns before 2021 are backtested") == [
                     "the file says: 'Returns before 2021 are backtested'. Check whether it is about these returns."]


def test_a_year_that_begins_in_july_is_placed_by_the_file_or_by_the_person(tmp_path):
    july = "Jul,Aug,Sep,Oct,Nov,Dec,Jan,Feb,Mar,Apr,May,Jun"
    plain = _year_table(head=f"Fiscal Year,{july}", years=range(2015, 2020))
    with pytest.raises(SystemExit, match="Does the row 2019 begin in 2018 or in 2019.*--first-month 2018-07"):
        _table(tmp_path, *plain)
    for first, start in (("2018-07", "2014-07-31"), ("2019-07", "2015-07-31")):
        table = _table(tmp_path, *plain, first_month=first)
        assert str(table.dates[0])[:10] == start and len(table.frame) == 60
        assert table.notes == [f"you said that the row 2019 begins with July {first[:4]}."]
    table = _table(tmp_path, *_year_table(lambda y: [f"{y}/{y - 1999}"], f"Financial Year,{july}", range(2015, 2020)))
    assert str(table.dates[0])[:10] == "2015-07-31" and table.notes == []


def test_months_and_years_that_are_dates_in_excel_and_quarters_across_the_top(tmp_path):
    dates = ",".join(f"2019-{m:02d}-01" for m in range(1, 13))
    for head in (_MON, dates):
        for end in ("", "-01-01", "-12-31"):
            _same(_table(tmp_path, *_year_table(lambda y, end=end: [f"{y}{end}"], f"Year,{head}")))
    with pytest.raises(SystemExit, match="a column for each quarter.*such as 2019 Q1"):
        _table(tmp_path, "Year,Q1,Q2,Q3,Q4,Year", *(f"{y},1%,2%,3%,-1%,5%" for y in range(2015, 2024)))


def test_a_backtest_beside_the_year_of_a_named_row_is_a_note_not_a_name(tmp_path):
    lines = [f"Year,Name,{_MON}"]
    for k, y in enumerate(range(2019, 2024)):
        for name, less in (("Gross", 0), ("Net", 1)):
            lines.append(f"{y}{' (simulated)' if y < 2021 else ''},{name}," + ",".join(
                f"{round(x - less, 2)}%" for x in SIXTY[12 * k:12 * k + 12]))
    table = _table(tmp_path, *lines, column="Gross")
    _same(table)
    assert table.notes == [f"'(simulated)' stands beside 2019 to 2020 in the table.{TWO}"]


def test_headings_in_two_rows_are_one_name_for_each_column(tmp_path):
    def names(*heads):
        return list(_table(tmp_path, *heads, *(f"{d:%Y-%m-%d},{x + 1}%,{x}%,{x + 2}%,{x + 3}%" for d, x in
                                               zip(ENDS, SIXTY))).frame)

    assert names(",Class A,,Class I,", "Date,Gross,Net,Gross,Net") == [
        "Class A Gross", "Class A Net", "Class I Gross", "Class I Net"]
    assert names(",Composite,,Benchmark,", "Date,Gross,Net,Return,S&P 500") == [
        "Composite Gross", "Composite Net", "Benchmark Return", "S&P 500"]
    assert names("Price,Close,High,Low,Open", "Ticker,ACME,ACME,ACME,ACME") == [
        "Close ACME", "High ACME", "Low ACME", "Open ACME"]
    for top in ("Acme Fund,,,,", "Acme Fund,Monthly returns,,,", "Client: Smith,Currency: USD,,,"):
        assert names(top, "Date,Gross,Net,Model,Other") == ["Gross", "Net", "Model", "Other"]


def _about(tmp_path, *rows, column=None, name=None):
    """What the file says about the returns of a column, and its loose lines."""
    table = _table(tmp_path, *rows, name=name)
    return table.beside[column or str(table.frame.columns[0])] + [n for n in table.notes if "names" not in n]


def test_words_such_as_backtest_are_tied_to_the_returns_they_stand_beside(tmp_path):
    def rows(head="", f=lambda i: ""):
        return [f"Date,Net Return,{head}", *(f"{d:%Y-%m-%d},{x}%,{f(i)}" for i, (d, x) in enumerate(zip(ENDS, SIXTY)))]

    span = "beside 30 returns, from January 2019 to June 2021."
    for head, a, b in (("Status", "Backtest", "Live"), ("Data Source", "Simulated", "Actual"), ("Live", "No", "Yes"),
                       ("Notes", "Backtested", ""), ("Hypothetical", "Yes", "No"), ("Backtest", "1", "0"),
                       ("Type", "Model", "Live"), ("Actual/Hypothetical", "H", "A"), ("Comments", "Hypothetical", "")):
        said = _about(tmp_path, *rows(head, lambda i, a=a, b=b: a if i < 30 else b))
        assert said == [f"the column {head!r} says {a!r} {span}"], head
    assert _about(tmp_path, *rows("Record", lambda i: {0: "Backtest", 30: "Live"}.get(i, ""))) == [
        f"the column 'Record' says 'Backtest' {span}"]
    above = "stands above 60 returns, from January 2019 to December 2023."
    assert _about(tmp_path, "Simulated Strategy Returns,,", *rows()) == [f"'Simulated Strategy Returns' {above}"]
    middle = rows()
    middle.insert(31, "Live trading begins,,")
    assert _about(tmp_path, *middle) == ["'Live trading begins' stands above 30 returns, from July 2021 to December "
                                         "2023, and not above the other 30."]


def test_words_about_another_part_of_the_file_say_nothing_about_the_returns(tmp_path):
    def rows(head="", f=lambda x: ""):
        return [f"Date,Net Return,{head}", *(f"{d:%Y-%m-%d},{x}%,{f(x)}" for d, x in zip(ENDS, SIXTY))]

    for head in ("Backtest Net Return", "Hypothetical 60/40 Benchmark"):
        assert _about(tmp_path, *rows(head, lambda x: f"{x + 1:.2f}%")) == []
    for line in ("The chart shows the growth of a hypothetical $10,000 investment made in January 2019.",
                 "Returns shown are actual; no hypothetical or backtested performance is included.",
                 "Hypothetical or simulated performance is not shown.", "Growth of $10,000 (hypothetical)",
                 "Commercial paper and Treasury bills are held as cash."):
        assert _about(tmp_path, *rows(), line) == [] == _about(tmp_path, line, *rows()), line
        assert _same(_table(tmp_path, *_year_table(), line)).notes == [], line
    loose = "Returns before 2021 are hypothetical, back-tested results"
    for got in (_about(tmp_path, *rows(), loose), _same(_table(tmp_path, *_year_table(), loose)).notes):
        assert got == [f"the file says: {loose!r}. Check whether it is about these returns."]
    two = ["Live Performance", *_year_table(), "", "Hypothetical Backtest", *_year_table(years=range(2014, 2019))]
    assert _same(_table(tmp_path, *two, column="Live Performance")).notes == []
    assert _table(tmp_path, *two, column="Hypothetical Backtest").notes == [
        "'Hypothetical Backtest' stands above 60 returns, from January 2014 to December 2018."]


def test_funds_in_one_daily_file_are_chosen_from_and_their_prices_never_added_up(tmp_path):
    days = pd.bdate_range("2024-01-01", periods=120)
    values = [[round(20 + 30 * k + math.sin(i + k) + i / 50, 4) for i in range(120)] for k in (0, 1)]
    tickers = ("ACGR", "ACVL")
    for head, names in (("Date,Fund Name,Ticker,NAV", ("Growth,ACGR", "Value,ACVL")), ("Date,Ticker,NAV", tickers),
                        ("Date,Symbol,Market Value", tickers), ("Date,Ticker,Daily Return", tickers)):
        for late in (0, 40):
            rows = [f"{d:%Y-%m-%d},{names[k]},{values[k][i]}" for i, d in enumerate(days) for k in (0, 1)
                    if k == 0 or i >= late]
            with pytest.raises(SystemExit) as asked:
                _table(tmp_path, head, *rows)
            assert "rows for 2 names" in str(asked.value) and "--name all" not in str(asked.value)
            one = _table(tmp_path, head, *rows, name=names[1].split(",")[0])
            assert not one.trades and one.frame.iloc[:, 0].tolist() == values[1][late:]


def test_numbers_of_accounts_that_change_over_time_are_asked_about(tmp_path):
    for head in ("Portfolio Code", "Account Number", "Fund ID"):
        rows = [f"Date,{head},Net Return", *(f"{d:%Y-%m-%d},{1001 if i < 30 else 1002},{x}%"
                                             for i, (d, x) in enumerate(zip(ENDS, SIXTY)))]
        with pytest.raises(SystemExit, match="change over time"):
            _table(tmp_path, *rows)
        _same(_table(tmp_path, *rows, name="all"))


def test_setups_that_share_a_day_can_be_added_up(tmp_path):
    days = pd.bdate_range("2024-01-01", periods=150)
    rows = [f"{d:%Y-%m-%d},{s},{math.sin(i * 1.7 + k):.2f}%" for i, d in enumerate(days)
            for k, s in enumerate(("Breakout", "Fade", "Trend")) if (i * 7 + k * 5) % 11 > 3]
    with pytest.raises(SystemExit, match="added up by day, add --name all"):
        _table(tmp_path, "Date,Setup,Return", *rows)
    assert _table(tmp_path, "Date,Setup,Return", *rows, name="all").trades == len(rows)


def test_figures_below_the_record_stop_nothing(tmp_path):
    rows = ["Date,Net Return", *(f"{d:%Y-%m-%d},{x}%" for d, x in zip(ENDS[:-1], SIXTY))]
    for word in ("Year to Date", "Current Drawdown", "Best Month (Mar 2020)", "Worst Month - Mar 2020", "AUM (current)",
                 "Since Inception (Jan 2019)", "Return as of 11/30/2023", "Growth of $10000", "YTD 2023"):
        assert [u.stop for u in _table(tmp_path, *rows, f"{word},0.86%").unused] == [False], word
    for word in ("Dec 2023 (flash)", "Best estimate", "Last Month", "Return as of 12/31/2023", "Dec Est (Nov 2023)"):
        assert [u.stop for u in _table(tmp_path, *rows, f"{word},0.86%").unused] == [True], word


def test_a_number_of_accounts_is_a_count_and_a_sentence_is_not_cut(tmp_path):
    for head, n, why in (("Number of Accounts", 12, "a count, not returns"), ("Accounts", 12, "a count, not returns"),
                         ("Account Number", 12345678, "account numbers or codes, not returns")):
        rows = [f"Date,Net Return,{head}", *(f"{d:%Y-%m-%d},{x}%,{n}" for d, x in zip(ENDS, SIXTY))]
        assert [u.why for u in _same(_table(tmp_path, *rows)).unused] == [why], head
    line = "Results before 2021 are hypothetical, based on $10,000, and not audited"
    table = _table(tmp_path, "Date,Net Return", *(f"{d:%Y-%m-%d},{x}%" for d, x in zip(ENDS, SIXTY)), line)
    assert line in " ".join(table.notes) and [u.stop for u in table.unused] == [False]


def test_fy2020_is_a_year_before_months_that_begin_with_july(tmp_path):
    months = ",".join([*_MON.split(",")[6:], *_MON.split(",")[:6]])
    for form in ("FY{}", "FY {}", "Fiscal {}"):
        rows = _year_table(row=lambda y, form=form: [form.format(y)], head=f"Fiscal Year,{months}")
        with pytest.raises(SystemExit, match="--first-month"):
            _table(tmp_path, *rows)
        assert _table(tmp_path, *rows, first_month="2023-07").dates[0] == pd.Timestamp("2019-07-31")


def test_one_currency_in_every_heading_tells_nothing_apart():
    guess = strategy_column(["USD Gross", "USD Net"])
    assert guess.plain and guess.column == "USD Net"
    assert not strategy_column(["USD Net", "EUR Net"]).plain


def test_a_yearly_total_headed_yr_settles_what_the_months_mean(tmp_path):
    quiet = [round(x / 8, 2) for x in SIXTY]
    for head in ("YTD", "Yr"):
        rows = [f"Year,{_MON},{head}", *(",".join(map(str, [2019 + k, *quiet[12 * k:12 * k + 12], round(
            100 * math.prod(1 + x / 100 for x in quiet[12 * k:12 * k + 12]) - 100, 2)])) for k in range(5))]
        assert _table(tmp_path, *rows).fits, head


def test_a_text_beside_a_year_says_nothing_about_a_year_where_nothing_stands(tmp_path):
    def notes(head, texts, after):
        rows = [f"Year,{_MON},{head}" if after else f"Year,{head},{_MON}"]
        for k, text in enumerate(texts):
            months = ",".join(f"{x}%" for x in SIXTY[12 * k:12 * k + 12])
            rows.append(f"{2019 + k},{months},{text}" if after else f"{2019 + k},{text},{months}")
        return _same(_table(tmp_path, *rows)).notes

    one = " That is 12 returns, from January {0} to December {0}."
    for after in (False, True):
        assert notes("Notes", ["Audited by KPMG"] * 2 + ["Audited by EY", "", ""], after) == [
            f"'Audited by KPMG' stands beside 2019 to 2020 in the table.{TWO}",
            f"'Audited by EY' stands beside 2021 in the table.{one.format(2021)}"]
        assert notes("Status", ["Hypothetical"] * 2 + [""] * 3, after) == [
            f"'Hypothetical' stands beside 2019 to 2020 in the table.{TWO}"]
        assert notes("Status", ["", "", "Backtested", "", ""], after) == [
            f"'Backtested' stands beside 2021 in the table.{one.format(2021)}"]
        assert notes("Status", ["Audited", "", "", "", ""], after) == [
            f"'Audited' stands beside 2019, the first row of the table.{one.format(2019)}"]
        for head, yes, no in (("Backtest", "Yes", "No"), ("Hypothetical", "1", "0"), ("Live", "No", "Yes")):
            assert notes(head, [yes] * 2 + [no] * 3, after) == [
                f"the column {head!r} says {yes!r} beside 2019 to 2020 in the table.{TWO}"]
            assert notes(head, [no] * 5, after) == []
        assert notes("Notes", ["Fund launched", "", "", "New benchmark", ""], after) == [
            "'Fund launched' stands beside 2019 in the table.", "'New benchmark' stands beside 2022 in the table."]


def test_a_column_of_yes_and_no_about_something_else_is_named_as_not_used(tmp_path):
    rows = [f"Year,{_MON},Leverage", *(f"{2019 + k}," + ",".join(f"{x}%" for x in SIXTY[12 * k:12 * k + 12])
                                       + (",Yes" if k % 2 else ",No") for k in range(5))]
    table = _same(_table(tmp_path, *rows))
    assert [(u.text, u.why, u.stop) for u in table.unused] == [("Leverage", "text beside the months", False)]


@pytest.mark.parametrize("head, a, b", [
    ("Account Number", "8123-4567", "9911-2345"), ("Account", "U1234567", "U7654321"), ("Composite Code", "C01", "C02"),
    ("Account", "****1234", "****5678"), ("Composite", "A", "B"), ("Fund Code", "7", "8")])
def test_every_change_of_an_account_is_asked_about(tmp_path, head, a, b):
    rows = [f"{2019 + k // 12}-{k % 12 + 1:02d}-28,{a if k < 30 else b},{x}%" for k, x in enumerate(SIXTY)]
    head = f"Date,{head},Net Return"
    with pytest.raises(SystemExit, match="change over time"):
        _table(tmp_path, head, *rows)
    assert any("You said that they are one record" in n for n in _table(tmp_path, head, *rows, name="all").notes)


@pytest.mark.parametrize("line, want", [
    ("Net of a simulated 1% management fee,", "'Net of a simulated 1% management fee' stands above 60 returns"),
    ("Returns are not, in any way, hypothetical.,", ""),
    ("Returns before 2020 are hypothetical.,", "the file says: 'Returns before 2020 are hypothetical.' Check")])
def test_what_a_line_says_about_a_fee_or_denies(tmp_path, line, want):
    rows = [f"{2019 + k // 12}-{k % 12 + 1:02d}-28,{x}%" for k, x in enumerate(SIXTY)]
    table = _table(tmp_path, line, "Date,Net Return", *rows)
    notes = table.notes + [n for k in table.beside.values() for n in k]
    assert (not notes) if not want else any(want in n for n in notes)


def test_months_in_another_language_are_named(tmp_path):
    rows = [f"{2019 + k}," + ",".join(f"{x}%" for x in SIXTY[12 * k:12 * k + 12]) for k in range(5)]
    with pytest.raises(SystemExit, match="must be in English"):
        _table(tmp_path, "Jahr,Jan,Feb,M\u00e4r,Apr,Mai,Jun,Jul,Aug,Sep,Okt,Nov,Dez", *rows)


def test_month_to_date_below_a_record_that_holds_the_month_is_a_figure(tmp_path):
    rows = [f"{2019 + k // 12}-{k % 12 + 1:02d}-28,{x}%" for k, x in enumerate(SIXTY)]
    got = _table(tmp_path, "Date,Net Return", *rows, "MTD December 2023,1.2%")
    assert [(u.why, u.stop) for u in got.unused] == [("figures about the record", False)]
