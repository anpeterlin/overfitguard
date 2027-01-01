// verifiedReportHtml(data) — builds a standalone, print-ready "Verified Report" document from an
// issued attestation. Fully self-contained (inline CSS + inline QR SVG, no external refs), so the
// saved HTML prints to a clean one-pager. It carries the signed bytes, the public key and the timestamp token too,
// so it can be checked without our website. It contains
// ONLY public attestation data (no email). UMD: browser global (OGVReport) + node require (tests).
// NB: the browser global is OGVReport, not OGReport — the app already uses window.OGReport for
// client-error logging; these must not collide.
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./qr.js'), require('./overfitguard.js'));
  } else {
    root.OGVReport = factory(root.OGQR, root.OverfitGuard);
  }
})(typeof self !== 'undefined' ? self : this, function (OGQR, OG) {
  'use strict';

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function num(x, dp) { return (x == null || !isFinite(Number(x))) ? '—' : Number(x).toFixed(dp == null ? 2 : dp); }
  function int(x) { return (x == null || !isFinite(Number(x))) ? '—' : Math.trunc(Number(x)).toLocaleString('en-US'); }
  function dsrPct(x) { return (x == null || !isFinite(Number(x))) ? '—' : Math.min(99.9, Number(x) * 100).toFixed(1) + '%'; }
  var FREQ = { 252: 'daily', 52: 'weekly', 12: 'monthly' };
  var token = function (t) { return String(t || '').replace(/^https?:\/\//, '').split('/')[0]; };
  function utc(iso) { try { return new Date(iso).toUTCString(); } catch (e) { return esc(iso); } }

  /**
   * @param {{attestation:object, signature:string, verify_url:string}} data
   * @param {{generatedAt?:string}} [opts]
   * @returns {string} a complete <!doctype html> document
   */
  function verifiedReportHtml(data, opts) {
    data = data || {}; opts = opts || {};
    var a = data.attestation || {};
    var m = a.metrics || {};
    var verifyUrl = data.verify_url || '';
    var qr = OGQR && verifyUrl ? OGQR.svg(verifyUrl, { px: 150, alt: 'Verify ' + (a.id || '') }) : '';
    var pass = a.verdict === 'LIKELY_REAL';
    var gen = opts.generatedAt || new Date().toISOString();

    // Issuer-asserted identity/dates: shown with an explicit "issuer-asserted" tag so the report never
    // implies OverfitGuard verified them. The scope statement (bound into the signature) says the same.
    var as = a.asserted || {};
    var tag = ' <span style="color:#946511">· issuer-asserted</span>';
    var assertedRows = '';
    if (as.subject) assertedRows += row('Strategy / fund', esc(as.subject) + tag);
    if (as.period_start || as.period_end) assertedRows += row('Track record', period(as, m) + tag);
    if (Array.isArray(as.days)) as.days.forEach(function (t) { assertedRows += row('Days without trading', esc(t) + tag); });
    // From version 5: what the issuer sent in, in our words. The column heading and the answers are theirs.
    var sent = as.submitted && Array.isArray(as.submitted.text) ? '<div class="sent"><h2>What was submitted</h2>' + as.submitted.text.map(function (t) { return '<p>' + esc(t) + '</p>'; }).join('')
      + '<p class="q">Returns can be changed or left out before a file is submitted, and we can\u2019t always see it. Ask the issuer for the returns file, and compare its dates and returns with statements from the administrator or broker.</p></div>' : '';
    var last = m.n_last || OG.holdoutCount(Number(m.n_periods) || 0), know = Array.isArray(a.notes) && a.notes.length ? '<div class="sent"><h2>What to know about the result</h2>' + a.notes.map(function (t) { return '<p>' + esc(t) + '</p>'; }).join('') + '</div>' : '';
    var early = (a.v || 1) < 6 && last && m.n_periods < 86 ? '<div class="disc">For records of fewer than 86 returns this version scored the last 30.</div>' : '';
    var disc = a.scope
      ? esc(a.scope)
      : 'At the issue time above, OverfitGuard re-ran the audit on the returns the issuer submitted, and the strategy passed its sealed out-of-sample test. That makes overfitting less likely; it does not rule it out. It is <strong>not</strong> a prediction of future returns, an endorsement, or financial advice. The holdout commitment is a SHA-256 fingerprint of the sealed out-of-sample data; the holder can reveal that data so a counterparty can recompute the hash and confirm it matches.';

    return '<!doctype html><html lang="en"><head><meta charset="utf-8">'
      + '<meta name="viewport" content="width=device-width, initial-scale=1">'
      + '<title>OverfitGuard Verified Report — ' + esc(a.id || '') + '</title>'
      + '<style>'
      + '*{box-sizing:border-box;-webkit-print-color-adjust:exact;print-color-adjust:exact}'  // keep the seal and verdict in color with default print settings
      + 'html,body{margin:0;background:#f4f6f8;color:#14181d;font:14px/1.55 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;-webkit-font-smoothing:antialiased}'
      + '.sheet{max-width:760px;margin:24px auto;background:#fff;border:1px solid #e6e9ed;border-radius:14px;padding:34px 38px;box-shadow:0 10px 30px -18px rgba(16,22,29,.4)}'
      + '.top{display:flex;align-items:center;justify-content:space-between;border-bottom:2px solid #14181d;padding-bottom:14px}'
      + '.brand{display:flex;align-items:center;gap:10px;font-weight:800;font-size:17px;letter-spacing:-.01em}'
      + '.brand .dot{width:13px;height:13px;border-radius:3px;background:#e2a13c}'
      + '.kick{font:700 11px/1 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.16em;color:#8a94a0;text-transform:uppercase}'
      + '.hero{display:flex;align-items:center;gap:16px;margin:22px 0 6px}'
      + '.seal{flex:0 0 auto;width:58px;height:58px;border-radius:50%;display:grid;place-items:center;color:#fff;font-size:30px;font-weight:800;background:' + (pass ? '#157f3c' : '#946511') + '}'
      + '.hero h1{font-size:23px;margin:0;letter-spacing:-.01em}'
      + '.hero .sub{color:#5b6773;font-size:13px;margin-top:2px}'
      + '.pill{display:inline-block;font:700 12px/1 ui-monospace,Menlo,Consolas,monospace;color:#fff;background:' + (pass ? '#157f3c' : '#946511') + ';padding:4px 11px;border-radius:999px;letter-spacing:.02em}'
      + '.metrics{display:flex;flex-wrap:wrap;gap:9px;margin:18px 0}'
      + '.cell{flex:1 1 130px;border:1px solid #e6e9ed;border-radius:10px;padding:11px 13px}'
      + '.cell .k{font:600 10px/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.06em;text-transform:uppercase;color:#8a94a0}'
      + '.cell .v{font-size:18px;font-weight:800;margin-top:4px;font-variant-numeric:tabular-nums}'
      + '.cell small{display:block;font-size:10.5px;font-weight:400;line-height:1.4;color:#5b6773;margin-top:3px}'
      + '.split{display:flex;gap:22px;margin:18px 0;flex-wrap:wrap}'
      + '.kv{flex:1 1 320px;min-width:0}'
      + '.kv .row{display:flex;gap:10px;padding:7px 0;border-bottom:1px solid #eef1f4}'
      + '.kv .row:last-child{border-bottom:none}'
      + '.kv .rk{flex:0 0 118px;color:#5b6773;font:12px/1.5 ui-monospace,Menlo,Consolas,monospace}'
      + '.kv .rv{flex:1 1 auto;min-width:0;overflow-wrap:anywhere;font:12px/1.5 ui-monospace,Menlo,Consolas,monospace}'
      + '.verify{flex:0 0 auto;text-align:center;border:1px solid #e6e9ed;border-radius:12px;padding:12px}'
      + '.verify .lbl{font:700 11px/1.2 ui-monospace,Menlo,Consolas,monospace;letter-spacing:.08em;text-transform:uppercase;color:#5b6773;margin-bottom:8px}'
      + '.verify .u{font:11px/1.4 ui-monospace,Menlo,Consolas,monospace;color:#1f6feb;word-break:break-all;margin-top:8px;max-width:160px}'
      + '.sent{margin-top:14px;border:1px solid #e6e9ed;border-radius:10px;padding:11px 14px;overflow-wrap:anywhere}.sent h2{font-size:14px;margin:0 0 5px}.sent p{margin:3px 0;font-size:12.5px}.sent .q{color:#5b6773;margin-top:7px}'
      + '.sig{margin-top:6px}.sig .rk{overflow-wrap:anywhere;color:#5b6773;font:11px/1.5 ui-monospace,Menlo,Consolas,monospace}'
      + '.sig pre{white-space:pre-wrap;word-break:break-all;background:#f6f8fa;border:1px solid #e6e9ed;border-radius:8px;padding:9px 11px;font:10.5px/1.5 ui-monospace,Menlo,Consolas,monospace;margin:5px 0 0}'
      + '.disc{margin-top:18px;color:#5b6773;font-size:11.5px;line-height:1.5;border-left:3px solid #946511;padding:8px 0 8px 12px}'
      + '.foot{margin-top:18px;padding-top:12px;border-top:1px solid #e6e9ed;display:flex;justify-content:space-between;color:#8a94a0;font:11px/1.4 ui-monospace,Menlo,Consolas,monospace;flex-wrap:wrap;gap:8px}'
      + '@media print{html,body{background:#fff}.sheet{margin:0;border:none;border-radius:0;box-shadow:none;max-width:none;padding:0}@page{margin:18mm}}'
      + '</style></head><body><div class="sheet">'
      + '<div class="top"><div class="brand"><span class="dot"></span>OverfitGuard</div><div class="kick">Verified Report</div></div>'
      + '<div class="hero"><div class="seal">' + (pass ? '✓' : '!') + '</div><div>'
      + '<h1>' + (pass ? 'Passed a sealed out-of-sample audit' : 'Attestation') + '</h1>'
      + '<div class="sub">This report was issued and cryptographically signed by OverfitGuard. Scan the code or visit the link to verify it is genuine and unaltered.</div>'
      + '</div></div>'
      + '<div class="metrics">'
      + cell('Verdict', '<span class="pill">' + esc(a.verdict || '—') + '</span>')
      + cell('Deflated Sharpe', dsrPct(m.dsr) + '<small>Not the chance that the edge is real. A strategy with no edge would reach 95% about 1 time in 20.</small>')
      + cell('Out-of-sample Sharpe, annualized', num(m.oos_sharpe))
      + cell('In-sample Sharpe, annualized', num(m.in_sharpe))
      + cell('Returns', int(m.n_periods) + (FREQ[m.periods_per_year] ? ' ' + FREQ[m.periods_per_year] : ''))
      + (last ? cell('Scored separately', 'last ' + int(last) + ' of ' + int(m.n_periods)) : '')
      + cell('Strategies tried', int(m.n_trials))
      + '</div>'
      + '<div class="split">'
      + '<div class="kv">'
      + assertedRows
      + row('Attestation', esc(a.id))
      + row('Issued', utc(a.issued_at))
      + row(a.v >= 4 ? 'Fingerprint of the returns' : 'Fingerprint of the final 35%', esc(a.commitment))
      + row('Signing key', esc(a.key_id))
      + row('Outside timestamp', data.timestamp ? esc(token(data.timestamp_tsa)) + (data.timestamp_time ? ', ' + esc(utc(data.timestamp_time)) : '') : 'None. The issue time rests on OverfitGuard\u2019s record alone.')
      + row('Paid for by', 'The issuer paid OverfitGuard for the service that produced this report.')
      + '<div class="sig"><div class="rk">Ed25519 signature</div><pre>' + esc(data.signature || '') + '</pre></div>'
      + '</div>'
      + '<div class="verify"><div class="lbl">Verify</div>' + qr + '<div class="u">' + esc(verifyUrl) + '</div></div>'
      + '</div>'
      + sent + know
      + '<div class="disc">' + disc + '</div>' + early
      + offline(data)
      + '<div class="foot"><span>overfitguard.com</span><span>Generated ' + esc(utc(gen)) + '</span></div>'
      + '</div></body></html>';
  }

  /** A Python script that checks the signature, with this report's own values in it. `paste`: the signed text stands in the script too; otherwise it reads signed-text.json. The text holds curly
   *  quotes and backslashes, so it must be a raw string, turned into UTF-8. JSON never holds three quotes in a row. */
  function script(d, paste) {
    return 'import base64\nfrom cryptography.hazmat.primitives.serialization import load_pem_public_key\n\n'
      + (paste ? 'signed_text = r"""' + d.canonical + '""".strip().encode("utf-8")\n' : 'signed_text = open("signed-text.json", "rb").read().strip()\n')
      + 'signature = "' + d.signature + '"\npublic_key = b"""' + String(d.public_key).trim() + '\n"""\n\n'
      + 'signature = base64.urlsafe_b64decode(signature + "=" * (-len(signature) % 4))\nload_pem_public_key(public_key).verify(signature, signed_text)      # stops with InvalidSignature if anything was changed\nprint("VALID: nothing was changed since this was signed")\n';
  }
  // Everything needed to check the report when our website is gone.
  function offline(d) {
    if (!d.canonical || !d.public_key) return '';
    var pre = function (t, v) { return '<div class="rk">' + t + '</div><pre>' + esc(v) + '</pre>'; };
    return '<div class="sig off"><h2 style="font-size:15px;margin:26px 0 6px">To check this report without our website</h2><div class="rk">1. The signature above must be valid for the signed text, using the public key (Ed25519). To test that, copy the signed text into a file named signed-text.json, save the script below beside it as check.py, and run: pip install cryptography, then: python3 check.py. 2. The key must match the copy at github.com/anpeterlin/overfitguard, in .well-known/attest-keys.json.'
      + (d.timestamp ? ' 3. Copy the timestamp token into a file named token.txt and run: openssl base64 -d -A -in token.txt -out token.tsr, then: openssl ts -verify -digest ' + esc(d.timestamp_digest) + ' -in token.tsr -CAfile roots.pem. Here roots.pem is the timestamping company\u2019s root certificate. On Linux, /etc/ssl/certs/ca-certificates.crt usually holds it.' : '') + '</div>'
      + pre('Signed text', d.canonical) + pre('Public key', d.public_key) + (d.signature ? pre('Script (Python), check.py', script(d)) : '') + (d.timestamp ? pre('Timestamp token (base64)', d.timestamp) : '') + '</div>';
  }

  // "March 2018" for a monthly record, whether the file dated the month the 1st or the 31st. Dates that fall elsewhere are given in full.
  function period(as, m) {
    var ok = function (s) { var d = new Date(s), k = d.getUTCDate(); return /^\d{4}-\d{2}-\d{2}$/.test(s || '') && (k === 1 || k > new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate() - 4); }, months = m.periods_per_year === 12 && !(as.submitted || {}).moved_dates && ok(as.period_start) && ok(as.period_end);
    var say = function (s) { return months ? new Date(s).toLocaleDateString('en-US', { timeZone: 'UTC', year: 'numeric', month: 'long' }) : esc(s || '—'); }; return say(as.period_start) + ' &rarr; ' + say(as.period_end);
  }
  function cell(k, v) { return '<div class="cell"><div class="k">' + k + '</div><div class="v">' + v + '</div></div>'; }
  function row(k, v) { return '<div class="row"><div class="rk">' + k + '</div><div class="rv">' + v + '</div></div>'; }

  return { verifiedReportHtml: verifiedReportHtml, script: script };
});
