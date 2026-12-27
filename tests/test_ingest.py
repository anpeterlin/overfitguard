"""Files people really have. Each case here once produced a confident verdict about the wrong numbers."""
import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from overfitguard import validate
from overfitguard.cli import main
from overfitguard.ingest import check_dates, kind_of, pick_column, prepare, read_table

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
    main(["validate", _write(tmp_path, "bare numbers"), "--trials", "3"])
    assert "assuming daily returns" in capsys.readouterr().err
    with pytest.raises(SystemExit):
        main(["validate", _write(tmp_path, "bare numbers"), "--trials", "0"])
    with pytest.raises(ValueError, match="n_trials"):
        validate(X, n_trials=0)


@pytest.mark.parametrize("dates", [{"ts": UNIX}, {"Date": 45292 + np.arange(N)}, {"id": np.arange(N) * 3},
                                   {"Year": MONTHS.year, "Month": MONTHS.month}])
def test_screen_never_ranks_a_date_column(tmp_path, capsys, dates):
    p = tmp_path / "s.csv"
    pd.DataFrame({**dates, "A": X, "B": X[::-1]}).to_csv(p, index=False)
    main(["screen", str(p), "--bootstrap", "100"])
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
    assert table.trades == 60 and pick_column(table.frame) == "Return %"
    assert table.frame["Return %"].sum() == pytest.approx(pct.sum())
    if shutil.which("node") and READER.exists():
        js = ("const I=require(process.argv[1]);"
              "console.log(JSON.stringify(I.parseInput(require('fs').readFileSync(0,'utf8')).values))")
        web = subprocess.run(["node", "-e", js, str(READER)], input=p.read_text(),
                             capture_output=True, text=True, check=True)
        np.testing.assert_allclose(table.frame["Return %"], json.loads(web.stdout), atol=1e-9)
    main(["validate", str(p), "--trials", "5"])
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
        r = table.frame[pick_column(table.frame)].dropna()
        found = check_dates(table.dates)[0] if table.dates is not None else None
        mine = prepare(r, str(r.name) in table.signed, found)
        assert (mine.kind, mine.units, mine.scaled, found) == (same.get(kind, kind), units, scaled, ppy), path.name
        np.testing.assert_allclose(mine.values, values, atol=1e-9, err_msg=path.name)


def test_a_return_since_the_start_is_converted_or_refused(tmp_path, capsys):
    def write(name):
        p = tmp_path / "c.csv"
        pd.DataFrame({"Date": LONG, **RUNNING[name]}).to_csv(p, index=False)
        return ["validate", str(p), "--trials", "1"]

    truth = f"full {validate(STEPS[1:]).full_sharpe:.2f}"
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
    for name in ("total first", "month to date first"):
        main(write(name))
        assert f"full {validate(STEPS).full_sharpe:.2f}" in capsys.readouterr().out
    assert any("running total" in n for n in validate(SINCE).notes)               # the library says so too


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
