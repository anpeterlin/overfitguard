/* The sealed backtest support file: building it, checking it, and the few requests it needs.
 *
 * A sealed file is: the finished report + MARK + a seal block built only from the signed record. The fingerprint covers
 * everything before MARK. A check rebuilds the seal block and compares it, so nothing can be slipped in after the seal.
 * What leaves the browser: the sign-in, the fingerprint, and a one-way key for the strategy name. Never the file.
 * Tests: web/_parity/check_proof.mjs, api/_lib/supportfile.test.mjs
 */
(function (root, factory) { if (typeof module === 'object' && module.exports) module.exports = factory(globalThis); else root.OGSeal = factory(root); })(typeof self !== 'undefined' ? self : this, function (root) {
  'use strict';
  var MARK = '\n<!-- overfitguard-seal -->\n';
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  function sha256(data) {
    return root.crypto.subtle.digest('SHA-256', typeof data === 'string' ? new TextEncoder().encode(data) : data)
      .then(function (h) { return Array.prototype.map.call(new Uint8Array(h), function (b) { return (b < 16 ? '0' : '') + b.toString(16); }).join(''); });
  }
  // The same name typed with other capitals or spacing is the same strategy.
  function strategyKey(name) { return sha256('overfitguard-strategy:' + String(name).normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()); }

  function block(r) {
    var s = r.seal, data = { seal: s, signature: r.signature, timestamp: r.timestamp || null, timestamp_tsa: r.timestamp_tsa || null };
    return MARK + '<div class="pf" style="margin-top:28px;border:1px solid #c2ccd5;border-radius:10px;padding:14px 16px;break-inside:avoid"><p style="margin:0"><b>Sealed ' + esc(s.issued_at.slice(0, 10)) + '</b></p><p class="m">' + esc(s.scope)
      + '</p><p class="m">Seal ' + esc(s.id) + '<br>Fingerprint <code>' + esc(s.sha256) + '</code></p><p class="m">To check it, open overfitguard.com/proof and choose \u201cCheck a sealed file\u201d. The file stays on your computer.</p></div>\n'
      + '<script type="application/json" id="seal">' + JSON.stringify(data).replace(/</g, '\\u003c') + '</script></body></html>\n';
  }
  /** Reads a sealed file. -> {body, claimed, intact} ; intact = the part after MARK is exactly what its own record produces */
  function open(text) {
    var i = String(text).indexOf(MARK), g = i < 0 ? null : /<script type="application\/json" id="seal">([^<]*)<\/script>/.exec(text.slice(i)), d = null;
    try { d = JSON.parse(g[1].replace(/\\u003c/g, '<')); } catch (e) { d = null; }
    if (!d || !d.seal || typeof d.seal.id !== 'string' || typeof d.seal.sha256 !== 'string' || typeof d.seal.issued_at !== 'string') return null;
    return { body: text.slice(0, i), claimed: d, intact: block(d) === text.slice(i) };
  }
  /** -> {ok, reason?: 'none'|'changed'|'unknown', seal?} ; rejects when the service can't answer, which is not a "no" */
  function check(text, fetchSeal) {
    var o = open(text); if (!o) return Promise.resolve({ ok: false, reason: 'none' });
    return Promise.all([sha256(o.body), (fetchSeal || publicSeal)(o.claimed.seal.id)]).then(function (r) {
      if (!r[1]) return { ok: false, reason: 'unknown' };
      var s = r[1].seal, same = r[1].valid && r[0] === s.sha256 && o.intact && s.id === o.claimed.seal.id && s.sha256 === o.claimed.seal.sha256 && s.issued_at === o.claimed.seal.issued_at && s.scope === o.claimed.seal.scope;
      return same ? { ok: true, seal: s, timestamp_tsa: r[1].timestamp_tsa } : { ok: false, reason: 'changed', seal: s };
    });
  }

  // ---- requests ----
  function base() { return (root.OG_CONFIG && root.OG_CONFIG.API_BASE) || ''; }
  function json(r) { return r.json().catch(function () { return {}; }).then(function (b) { b._status = r.status; return b; }); }
  function publicSeal(id) {
    return fetch(base() + '/api/seal?id=' + encodeURIComponent(id)).then(json).then(function (b) { if (b._status === 404) return null; if (b._status !== 200) throw new Error('We couldn\u2019t reach our records just now. Please try again in a minute.'); return b; });
  }
  function offer() { return fetch(base() + '/api/seal?offer=1').then(json).then(function (b) { return b._status === 200 && b.on_sale === true; }, function () { return false; }); }
  function signed(path, body) {                                                 // like OGAuth's own calls: refresh first, retry once
    var A = root.OGAuth, s = A.getSession(); if (!s || !s.access_token) return Promise.resolve({ _status: 401 });
    var go = function (x) { if (!x || !x.access_token) return { _status: 401 }; return fetch(base() + path, { method: body ? 'POST' : 'GET', headers: Object.assign({ Authorization: 'Bearer ' + x.access_token }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined }).then(json); };
    return Promise.resolve(A._pure.isSessionExpired(s) ? A.refresh() : s).then(go).then(function (b) { return b._status === 401 ? Promise.resolve(A.refresh()).then(go) : b; });
  }
  function mine() { return signed('/api/seal'); }
  function buy(page) { return signed('/api/checkout', { plan: 'support_file', page: page }); }
  // Fee checks cover the whole firm, not one strategy. The server knows this key and never ties a purchase to it.
  function firmKey() { return sha256('overfitguard-firm:fee-check'); }
  /** Seal a finished report; no strategy = a firm-wide fee check. -> {html, seal, until} or {_status, error} */
  function seal(report, strategy, tool) {
    return Promise.all([sha256(report), strategy == null ? firmKey() : strategyKey(strategy)]).then(function (k) {
      return signed('/api/seal', { sha256: k[0], strategy: k[1], tool: tool || null }).then(function (r) { return r._status === 200 ? { _status: 200, html: report + block(r), seal: r.seal, until: r.until } : r; });
    });
  }
  function count() { return fetch(base() + '/api/proof-check', { method: 'POST' }).catch(function () {}); }
  return { MARK: MARK, sha256: sha256, strategyKey: strategyKey, block: block, open: open, check: check, offer: offer, mine: mine, buy: buy, seal: seal, count: count, call: signed };
});
