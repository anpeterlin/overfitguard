#!/usr/bin/env node
// Regenerates the two manager-facing sample documents linked from /for-managers:
//
//   examples/sample_verified_report.html   the signed one-page Verified Report, rendered by the same
//                                          code the app uses (web/report.js) from a REAL signed demo
//                                          attestation (snapshot in examples/data/sample_attestation.json,
//                                          fetched from /api/verify?id=<id>), so it verifies live.
//   examples/sample_allocator_packet.html  the done-with-you "allocator packet" a Manager Verification
//                                          engagement delivers. The attestation numbers are the real
//                                          signed ones; the fund name and search grid are illustrative
//                                          and labelled as such on the page.
//
// Usage: node examples/build_samples.cjs
'use strict';
const fs = require('fs');
const path = require('path');
const { verifiedReportHtml } = require('../web/report.js');
const OGQR = require('../web/qr.js');

const ROOT = path.join(__dirname, '..');
const data = JSON.parse(fs.readFileSync(path.join(__dirname, 'data', 'sample_attestation.json'), 'utf8'));
const a = data.attestation;
const m = a.metrics;
const VERIFY_URL = 'https://www.overfitguard.com/verify/' + a.id;
const GENERATED = '2026-12-17T00:00:00.000Z';
const HOLDOUT_FRAC = 0.35; // fixed server-side (api/_lib/recompute.mjs)

const esc = (s) => String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const pct = (x) => Math.min(99.9, x * 100).toFixed(1) + '%';
const issued = new Date(a.issued_at).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' });

// ---------- 1. sample Verified Report (the real renderer, real signed data) ----------
let vr = verifiedReportHtml({ ...data, verify_url: VERIFY_URL }, { generatedAt: GENERATED });
const banner = '<div style="max-width:760px;margin:18px auto 0;padding:10px 14px;border:1px solid #e2a13c;border-radius:10px;background:#fff8ec;color:#5c4100;font:13px/1.5 -apple-system,BlinkMacSystemFont,\'Segoe UI\',Roboto,Helvetica,Arial,sans-serif">'
  + '<strong>Sample.</strong> This is a real signed report on made-up returns, shown exactly as a manager receives it. '
  + 'Scan the code or open <a href="/verify/' + esc(a.id) + '">the verify link</a> to watch the signature check live. '
  + 'See also the <a href="/examples/sample_allocator_packet.html">sample allocator packet</a> and the <a href="/for-managers">manager page</a>.</div>';
vr = vr.replace('<body>', '<body>' + banner)
  .replace('<meta name="viewport"', '<meta name="robots" content="noindex"><meta name="viewport"');
fs.writeFileSync(path.join(__dirname, 'sample_verified_report.html'), vr);

// ---------- 2. sample allocator packet ----------
const holdout = Math.round(m.n_periods * HOLDOUT_FRAC);
const qr = OGQR.svg(VERIFY_URL, { px: 128, alt: 'Verify ' + a.id });
const grid = [
  ['Signal lookback (trading days)', '20, 40, 60, 120, 250', 5],
  ['Entry threshold (z-score)', '0.5, 1.0, 1.5', 3],
  ['Volatility target (annualized)', '8%, 10%, 12%, 15%', 4],
  ['Universe', 'G10 rates, equity-index, FX, energy, metals futures', 5],
];
const total = grid.reduce((p, r) => p * r[2], 1);
if (total !== m.n_trials) throw new Error('illustrative grid must multiply to the signed n_trials');

const packet = `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Sample allocator packet — OverfitGuard Manager Verification</title>
<style>
*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}
html,body{margin:0;background:#f4f6f8;color:#14181d;font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}
.sample{max-width:820px;margin:18px auto 0;padding:10px 14px;border:1px solid #e2a13c;border-radius:10px;background:#fff8ec;color:#5c4100;font-size:13px}
.sheet{max-width:820px;margin:14px auto 28px;background:#fff;border:1px solid #e6e9ed;border-radius:14px;padding:34px 40px;box-shadow:0 10px 30px -18px rgba(16,22,29,.4)}
.top{display:flex;align-items:center;justify-content:space-between;border-bottom:2px solid #14181d;padding-bottom:12px;gap:12px;flex-wrap:wrap}
.brand{display:flex;align-items:center;gap:10px;font-weight:800;font-size:17px}
.brand .dot{width:13px;height:13px;border-radius:3px;background:#e2a13c}
.kick{font:700 11px/1 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.14em;color:#8a94a0;text-transform:uppercase}
h1{font-size:22px;margin:20px 0 2px;letter-spacing:-.01em}
h2{font-size:15px;margin:26px 0 8px;padding-bottom:5px;border-bottom:1px solid #e6e9ed;letter-spacing:.01em}
.sub{color:#5b6773;font-size:13px;margin:0}
.ident{display:grid;grid-template-columns:200px 1fr;gap:4px 14px;margin:16px 0 0;font-size:13px}
.ident .k{color:#5b6773}
.tag{color:#946511;font-size:12px}
.verdict{display:flex;gap:18px;align-items:center;margin:18px 0 0;padding:14px 16px;border:1px solid #cfe8d7;background:#f3fbf5;border-radius:12px;flex-wrap:wrap}
.pill{display:inline-block;font:700 12px/1 ui-monospace,Menlo,Consolas,monospace;color:#fff;background:#157f3c;padding:5px 11px;border-radius:999px}
.verdict p{margin:0;flex:1 1 380px}
table{width:100%;border-collapse:collapse;font-size:13px}
th,td{text-align:left;vertical-align:top;padding:7px 8px;border-bottom:1px solid #eef1f4}
th{font:600 11px/1.3 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.05em;text-transform:uppercase;color:#8a94a0}
td.n{font-weight:800;font-variant-numeric:tabular-nums;white-space:nowrap}
.cols{display:flex;gap:20px;flex-wrap:wrap}
.cols>div{flex:1 1 330px}
ul{margin:6px 0 0;padding-left:20px}
li{margin:3px 0}
.yes li::marker{content:"✓  ";color:#157f3c}
.no li::marker{content:"✗  ";color:#946511}
.verify{display:flex;gap:18px;align-items:flex-start;flex-wrap:wrap}
.verify ol{flex:1 1 420px;margin:0;padding-left:20px}
.qr{flex:0 0 auto;text-align:center;border:1px solid #e6e9ed;border-radius:12px;padding:10px}
.mono{font:12px/1.5 ui-monospace,Menlo,Consolas,monospace;word-break:break-all}
.ddq{overflow-wrap:anywhere;border-left:3px solid #1f6feb;background:#f6f9ff;padding:10px 14px;border-radius:0 10px 10px 0;margin-top:8px}
.ddq .q{font-weight:700;margin-bottom:6px}
.review{border:1px dashed #c9d1d9;border-radius:10px;padding:10px 14px;margin-top:10px;font-size:13px}
.disc{margin-top:22px;color:#5b6773;font-size:11.5px;line-height:1.5;border-left:3px solid #946511;padding:8px 0 8px 12px}
.foot{margin-top:16px;padding-top:10px;border-top:1px solid #e6e9ed;display:flex;justify-content:space-between;color:#8a94a0;font:11px/1.4 ui-monospace,Menlo,Consolas,monospace;flex-wrap:wrap;gap:8px}
.pb{break-before:page}
@media print{html,body{background:#fff;font-size:11.5px;line-height:1.45}h1{font-size:18px;margin-top:12px}h2{font-size:13px;margin:14px 0 6px}th,td{padding:4px 6px}.verdict{margin-top:10px;padding:10px 12px}.ident{margin-top:10px}.sample{display:none}.sheet{margin:0;border:none;border-radius:0;box-shadow:none;max-width:none;padding:0}@page{margin:16mm}}
@media (max-width:560px){.sheet{padding:22px 18px}.ident{grid-template-columns:1fr}}
</style></head><body>
<div class="sample"><strong>Sample.</strong> This is the allocator packet a Manager Verification engagement delivers. The attestation, its numbers and its signature are <strong>real</strong> (made-up returns, really audited and signed, which you can <a href="/verify/${esc(a.id)}">verify live</a>). The fund name and the search grid are <strong>illustrative</strong>. Back to <a href="/for-managers">OverfitGuard for managers</a>.</div>
<div class="sheet">
  <div class="top"><div class="brand"><span class="dot"></span>OverfitGuard</div><div class="kick">Allocator packet · overfitting diligence</div></div>

  <h1>Overfitting audit by OverfitGuard: summary for due diligence</h1>
  <p class="sub">For the track-record / research-process section of a DDQ or data room.</p>

  <div class="ident">
    <div class="k">Fund / strategy</div><div>Example Systematic Fund, LP: cross-asset futures trend <span class="tag">· manager-asserted · illustrative</span></div>
    <div class="k">Attestation ID</div><div class="mono">${esc(a.id)}</div>
    <div class="k">Issued</div><div>${esc(issued)}. The report’s page shows any outside timestamp.</div>
    <div class="k">Paid for by</div><div>The manager paid OverfitGuard for this review and report</div>
    <div class="k">Verify</div><div class="mono"><a href="/verify/${esc(a.id)}">${esc(VERIFY_URL)}</a></div>
  </div>

  <div class="verdict"><span class="pill">${esc(a.verdict)}</span>
    <p><strong>The strategy passed the audit.</strong> After penalizing its Sharpe ratio for the number of configurations searched, luck alone would rarely give a result this good, and the edge held on the final ${HOLDOUT_FRAC * 100}% of the record, which was scored separately.</p>
  </div>

  <h2>The numbers, and what each one means</h2>
  <table>
    <tr><th>Measure</th><th>Value</th><th>What it tells you</th></tr>
    <tr><td>Configurations searched</td><td class="n">${m.n_trials}</td><td>The size of the search the result is penalized for. Documented by the search-grid disclosure below.</td></tr>
    <tr><td>In-sample Sharpe</td><td class="n">${m.in_sharpe.toFixed(2)}</td><td>Performance on the portion of the record the research could see.</td></tr>
    <tr><td>Out-of-sample Sharpe (sealed)</td><td class="n">${m.oos_sharpe.toFixed(2)}</td><td>Performance on the final ${holdout.toLocaleString('en-US')} periods, judged on their own. The manager states whether research used this period.</td></tr>
    <tr><td>Deflated Sharpe</td><td class="n">${pct(m.dsr)}</td><td>How far the result stands above the best that ${m.n_trials} configurations with no edge would be expected to give. No-edge searches reach 95% about 1 time in 20. It is not the chance that the edge is real (Bailey &amp; López de Prado, 2014).</td></tr>
    <tr><td>Return periods analysed</td><td class="n">${m.n_periods.toLocaleString('en-US')}</td><td>${(m.n_periods - holdout).toLocaleString('en-US')} in-sample + ${holdout.toLocaleString('en-US')} sealed out-of-sample.</td></tr>
  </table>

  <h2>Search-grid disclosure (reviewed)</h2>
  <table>
    <tr><th>Parameter</th><th>Values tested</th><th>Count</th></tr>
    ${grid.map((r) => `<tr><td>${esc(r[0])}</td><td>${esc(r[1])}</td><td class="n">${r[2]}</td></tr>`).join('\n    ')}
    <tr><td><strong>Total configurations</strong></td><td>${grid.map((r) => r[2]).join(' × ')}</td><td class="n">${total}</td></tr>
  </table>
  <div class="review"><strong>Pre-issue review.</strong> Before the report was issued, OverfitGuard reviewed the manager's disclosed research grid and confirmed that the trial count used in the audit (${total}) equals the full grid, with no discretionary filtering outside it. The review relies on the manager's written representations about the research process; OverfitGuard did not observe that process.</div>

  <div class="pb"></div>
  <h2>What this establishes, and what it does not</h2>
  <div class="cols">
    <div><ul class="yes">
      <li>The overfitting audit ran, and its result was recomputed by OverfitGuard rather than asserted by the manager.</li>
      <li>The final ${HOLDOUT_FRAC * 100}% of the record was scored separately, and the data was fingerprinted, so it cannot be swapped now.</li>
      <li>The report has not been altered since it was signed. If its page shows an outside timestamp, it existed by that time.</li>
      <li>The signing key is OverfitGuard's genuine key.</li>
    </ul></div>
    <div><ul class="no">
      <li>That the manager hadn't already seen or tuned on the final ${HOLDOUT_FRAC * 100}%, or picked the dates that looked best. Ask, and check that the dates cover the whole track record.</li>
      <li>That the returns came from real trading. Reconcile them to administrator or broker statements.</li>
      <li>That the strategy is live, has capacity, or will keep working.</li>
      <li>Anything about the manager's operations, risk controls or suitability.</li>
    </ul></div>
  </div>

  <h2>Verify it yourself in about 60 seconds</h2>
  <div class="verify">
    <ol>
      <li>Scan the code or open the link. The page re-checks the Ed25519 signature live; "invalid" means do not rely on the report.</li>
      <li>Confirm the key fingerprint shown there matches the copy published in OverfitGuard's public repository:<br><span class="mono">${esc(data.fingerprint_alg)}: ${esc(data.fingerprint)}</span></li>
      <li>Optionally, ask the manager for the returns file saved with the report and choose it on the report’s page. Its fingerprint must be:<br><span class="mono">${esc(a.commitment)}</span></li>
      <li>Confirm the attestation appears in the public transparency log at overfitguard.com/transparency.</li>
    </ol>
    <div class="qr">${qr}<div class="mono" style="max-width:140px;font-size:10px;margin-top:6px">${esc(VERIFY_URL)}</div></div>
  </div>

  <h2>Suggested DDQ response (for the manager to adapt)</h2>
  <div class="ddq">
    <div class="q">Q: Describe how you guard against overfitting or data-mining in strategy research.</div>
    <div>Every configuration we evaluated during research is recorded in a fixed search grid (${total} configurations for this strategy). We paid OverfitGuard, an outside software company, to audit the strategy's return series for overfitting. The audit penalizes the Sharpe ratio for the full number of configurations searched (Deflated Sharpe Ratio: ${pct(m.dsr)}) and evaluates performance on the final ${HOLDOUT_FRAC * 100}% of the record, which was scored separately (out-of-sample Sharpe: ${m.oos_sharpe.toFixed(2)}). The signed attestation can be checked at ${esc(VERIFY_URL)}. [State whether any part of the final ${HOLDOUT_FRAC * 100}% was used in research, whether the audit was run on other dates or versions first, and whether these dates cover the whole track record.] We are happy to provide the returns file saved with the report so you can check it against the attestation.</div>
  </div>

  <div class="disc">OverfitGuard is a research and due-diligence tool, not an investment adviser. This packet and the attestation it summarizes are a statistical attestation about data supplied by the manager. They are not investment advice, a recommendation, a performance guarantee, or an endorsement of the manager or fund, and they are not GIPS compliance or verification. Fund identity, dates and research-process facts are manager-asserted. Diligence remains the allocator's responsibility.</div>
  <div class="foot"><span>Overfitguard, LLC · 1710 Keller Parkway #2501, Keller, TX 76248 · (682) 447-1212 · overfitguard.com</span><span>Sample · generated ${GENERATED.slice(0, 10)}</span></div>
</div>
</body></html>
`;
fs.writeFileSync(path.join(__dirname, 'sample_allocator_packet.html'), packet);
console.log('wrote sample_verified_report.html and sample_allocator_packet.html');
