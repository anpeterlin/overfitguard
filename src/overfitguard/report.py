"""Self-contained HTML reports for a ValidationResult or ScreenResult (inline CSS, no dependencies)."""
from __future__ import annotations

import html
from collections.abc import Iterable
from typing import Any

from overfitguard.core import ZERO_NOTE, often, show_pct
from overfitguard.screen import RARE_LOSS, RARE_LOSS_NOTE

_VERDICT_COLOR = {
    "LIKELY_REAL": "#1a7f37", "BEST_IS_SIGNIFICANT": "#1a7f37",
    "SURVIVES_DEFLATION_BUT_DECAYS_OOS": "#9a6700", "INCONCLUSIVE": "#9a6700",
    "FAILS_OUT_OF_SAMPLE": "#cf222e", "LIKELY_OVERFIT": "#cf222e",
    "NO_STRATEGY_BEATS_LUCK": "#cf222e", "INSUFFICIENT_DATA": "#57606a",
}
_VERDICT_PLAIN = {
    "LIKELY_REAL": "Survives the penalty for the trials you tried, and holds up on the held-out final stretch "
                   "of the record. The strongest result this test gives, as long as you didn't tune the strategy "
                   "on that stretch. Still, stress it before you risk money.",
    "SURVIVES_DEFLATION_BUT_DECAYS_OOS": "Statistically significant, but the edge shrinks out-of-sample. "
                                         "Real-ish, but weaker than the in-sample number suggests.",
    "INCONCLUSIVE": "Out-of-sample is positive, but the track record is too short or the Sharpe too "
                    "modest to prove it for the number of strategies you tried. Promising, not proven.",
    "FAILS_OUT_OF_SAMPLE": "The edge vanishes (or reverses) on data the search never touched. This is "
                           "the classic data-mined mirage — do not trade it.",
    "LIKELY_OVERFIT": "A search this wide would produce a backtest this good by luck. The in-sample "
                      "result is not evidence of a real edge.",
    "BEST_IS_SIGNIFICANT": "The best strategy in your search beats what that many random tries would "
                           "throw up by luck. It has earned a closer look.",
    "NO_STRATEGY_BEATS_LUCK": "The best strategy is indistinguishable from the luckiest of this many "
                              "random tries. That is not proof that none of them works: a small edge can "
                              "hide in a short record.",
    "INSUFFICIENT_DATA": "Not enough data to reach an honest verdict.",
}

_CSS = """
:root{color-scheme:light dark}
body{font:15px/1.55 -apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;
 margin:0;background:#f6f8fa;color:#1f2328}
.wrap{max-width:680px;margin:40px auto;padding:0 20px}
.card{background:#fff;border:1px solid #d0d7de;border-radius:12px;padding:28px 30px;
 box-shadow:0 1px 3px rgba(0,0,0,.06)}
h1{font-size:19px;margin:0 0 2px}.sub{color:#57606a;font-size:13px;margin:0 0 22px}
.verdict{display:inline-block;font-weight:700;font-size:15px;color:#fff;padding:7px 16px;border-radius:999px}
.plain{margin:18px 0 24px;font-size:15px}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
td,th{text-align:left;padding:9px 4px;border-bottom:1px solid #eaeef2;font-size:14px}
th{color:#57606a;font-weight:600}td.n{text-align:right;font-weight:600}
.foot{margin-top:22px;color:#6e7781;font-size:12px}
.disc{margin-top:22px;padding:12px 14px;border:1px solid #d0d7de;border-radius:8px;
 background:#f6f8fa;color:#57606a;font-size:12px;line-height:1.5}
.notes h2{font-size:14px;color:#57606a;font-weight:600;margin:22px 0 6px}
.notes ul{margin:0;padding-left:18px;font-size:13.5px}.notes li{margin:5px 0}
.kfold{margin-top:22px;border-top:1px solid #eaeef2;padding-top:16px}
.kfold h2{font-size:14px;color:#57606a;font-weight:600;margin:0 0 10px}
.folds{display:flex;flex-wrap:wrap;gap:6px}
.fold{font-variant-numeric:tabular-nums;font-size:13px;font-weight:600;padding:4px 9px;border-radius:6px;color:#fff}
.fold.pos{background:#1a7f37}.fold.neg{background:#cf222e}
.kf-sum{color:#57606a;font-size:13px;margin:10px 0 4px}
.kf-verdict{font-size:14px;font-weight:600;margin:0}.kf-verdict.ok{color:#1a7f37}.kf-verdict.bad{color:#cf222e}
.brand{display:flex;align-items:center;gap:9px;margin:0 0 2px}
.brand svg{width:22px;height:22px;display:block;flex:none}.brand h1{margin:0}
@media(prefers-color-scheme:dark){body{background:#0d1117;color:#e6edf3}
 .card{background:#161b22;border-color:#30363d}.sub,th,.foot,.kfold h2,.notes h2,.kf-sum{color:#8b949e}
 td,th,.kfold{border-color:#21262d}.disc{background:#0d1117;border-color:#30363d;color:#8b949e}
 .kf-verdict.ok{color:#3fb950}.kf-verdict.bad{color:#ff7b72}}
@media print{body{background:#fff;-webkit-print-color-adjust:exact;print-color-adjust:exact}
 .wrap{margin:0;max-width:none;padding:0}.card{border:none;box-shadow:none;border-radius:0;padding:6px 2px}
 .verdict,.fold{-webkit-print-color-adjust:exact;print-color-adjust:exact}}
"""

_LOGO = ("<svg viewBox='0 0 32 32' aria-hidden='true'><rect x='4' y='4' width='24' height='24' rx='6' "
         "fill='#e2a13c'/><path d='M8 21 L15 11 L19 17 L24 9' fill='none' stroke='#120d05' "
         "stroke-width='2.4' stroke-linecap='round' stroke-linejoin='round'/></svg>")

# Shown on every generated report. Deliberately not escaped (contains markup) — keep it HTML-safe.
_DISCLAIMER = ("<b>Not financial advice.</b> A statistical estimate computed from the return series "
               "provided &mdash; not a prediction, recommendation, or guarantee of future results. A "
               "LIKELY_REAL verdict is not a signal to trade. All investment decisions and risk are the "
               "reader's own.")


def _row(label: str, value: str, n: bool = True) -> str:
    cls = ' class="n"' if n else ""
    return f"<tr><td>{html.escape(label)}</td><td{cls}>{html.escape(value)}</td></tr>"


def _page(title: str, verdict: str, rows: str, foot: str, extra: str = "") -> str:
    color = _VERDICT_COLOR.get(verdict, "#57606a")
    plain = _VERDICT_PLAIN.get(verdict, "")
    return (
        f"<!doctype html><html lang='en'><head><meta charset='utf-8'>"
        f"<meta name='viewport' content='width=device-width,initial-scale=1'>"
        f"<title>{html.escape(title)}</title><style>{_CSS}</style></head><body><main class='wrap'>"
        f"<div class='card'><div class='brand'>{_LOGO}<h1>OverfitGuard</h1></div>"
        f"<p class='sub'>{html.escape(title)}</p>"
        f"<span class='verdict' style='background:{color}'>{html.escape(verdict)}</span>"
        f"<p class='plain'>{html.escape(plain)}</p>"
        f"<table>{rows}</table>{extra}<p class='disc'>{_DISCLAIMER}</p>"
        f"<p class='foot'>{html.escape(foot)}</p></div></main></body></html>"
    )


def _kfold_block(kf: Any) -> str:
    """HTML for a KFoldResult (per-fold Sharpe chips + consistency verdict). Empty string if absent."""
    if kf is None or not getattr(kf, "fold_sharpes", None):
        return ""
    chips = "".join(
        f'<span class="fold {"pos" if s > 0 else "neg"}">{s:.2f}</span>' for s in kf.fold_sharpes
    )
    consistent = kf.consistent
    verdict = ("CONSISTENT — the edge is positive in every sub-period." if consistent
               else "NOT consistent — the edge is absent or negative in at least one sub-period.")
    cls = "ok" if consistent else "bad"
    return (
        f"<div class='kfold'><h2>K-fold out-of-sample cross-validation ({kf.k} folds)</h2>"
        "<p class='kf-sum'>For information. This does not change the verdict.</p>"
        f"<div class='folds'>{chips}</div>"
        f"<p class='kf-sum'>mean {kf.mean_sharpe:.2f} · min {kf.min_sharpe:.2f} · "
        f"positive in {kf.frac_folds_positive * 100:.0f}% of folds</p>"
        f"<p class='kf-verdict {cls}'>{html.escape(verdict)}</p></div>"
    )


def _notes_block(notes: Iterable[str]) -> str:
    items = "".join(f"<li>{html.escape(n)}</li>" for n in notes)
    return f"<div class='notes'><h2>Read this with the result</h2><ul>{items}</ul></div>" if items else ""


def _pct(x: float) -> str:
    return f"{x * 100:.1f}%"


def html_report(result: Any, kfold: Any = None, notes: Iterable[str] = ()) -> str:
    """Render a ValidationResult or ScreenResult as a self-contained HTML page (a string you can save).

    Pass an optional ``kfold`` (a ``KFoldResult``) alongside a ValidationResult to append a K-fold
    out-of-sample cross-validation section. Ignored for a ScreenResult. ``notes`` are printed after the
    result's own, for example what was read from the file.
    """
    v = result.verdict
    if hasattr(result, "deflated_sharpe"):  # ValidationResult
        rows = "".join([
            _row("Deflated Sharpe — P(SR > deflated null)",
                 show_pct(result.deflated_sharpe) if v != "INSUFFICIENT_DATA" else "\u2014"),
            _row("Trials you tried", f"{result.n_trials:,}"),
            _row("Full-sample Sharpe", f"{result.full_sharpe:.2f}"),
            _row("In-sample Sharpe", f"{result.in_sample_sharpe:.2f}"),
            _row("Out-of-sample Sharpe", f"{result.out_of_sample_sharpe:.2f}"),
            _row("Out-of-sample retention", show_pct(result.oos_retention, 0, 0.5)),
        ] + ([_row("Benchmark Sharpe", f"{result.benchmark_sharpe:.2f}"),
              _row("Beats benchmark out-of-sample", "yes" if result.beats_benchmark_oos else "no")]
             if result.benchmark_sharpe is not None else []))
        last = f"the last {result.n_holdout:,} scored separately · " if result.n_holdout else ""
        foot = (f"{result.n_periods:,} periods{often(result.periods_per_year)} · {last}"
                "Deflated Sharpe (Bailey & López de Prado) + sealed out-of-sample holdout · overfitguard.com")
        zero = [ZERO_NOTE] if result.n_holdout else []
        return _page("Single-strategy reality check", v, rows, foot,
                     extra=_kfold_block(kfold) + _notes_block([*result.notes, *zero, *notes]))

    # ScreenResult
    ok = v == "BEST_IS_SIGNIFICANT"
    p = min(result.reality_check_p_value, 0.049) if ok else result.reality_check_p_value  # never "0.050" for a pass
    if ok and result.best_loss_share < RARE_LOSS:
        notes = [RARE_LOSS_NOTE, *notes]
    rows = "".join([
        _row("Best candidate", result.best_name, n=False),
        _row("Reality-Check p-value", f"{p:.3f}"),
        _row("Best annual return", _pct(result.best_mean_annual)),
        _row("Best Sharpe", f"{result.best_sharpe_annual:.2f}"),
        _row("Candidates searched", f"{result.n_candidates:,}"),
    ])
    if result.note:
        notes = [result.note, *notes]
    foot = (f"{result.n_periods:,} periods{often(result.periods_per_year)} · "
            f"{result.n_bootstrap:,} bootstraps · block {result.block} · "
            "White's Reality Check (Sullivan, Timmermann & White) · overfitguard.com")
    return _page("Search screen", v, rows, foot, extra=_notes_block(notes))
