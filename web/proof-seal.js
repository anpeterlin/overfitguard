/* The sealed backtest support file: building it, checking it, and the few requests it needs.
 *
 * A sealed file is: the finished report + MARK + a seal block built only from the signed record. The fingerprint covers
 * everything before MARK. A check rebuilds the seal block from our own record and compares it, so nothing can be slipped in after the seal.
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

  /** Who else vouches for the date, in words. */
  function clock(tsa) { var h = String(tsa || '').toLowerCase(); return !h ? 'none (no timestamping service answered, so the date rests on our record alone)' : /digicert/.test(h) ? 'DigiCert' : /sectigo/.test(h) ? 'Sectigo' : /^[a-z0-9.:-]+$/.test(h = h.replace(/^https?:\/\//, '').split('/')[0]) ? h : 'a service we can\u2019t name'; }
  // The block is rebuilt when a file is checked, so a published wording never changes: add a new one, and old files still check.
  var WORDS = [
    function (s, d) { return { date: esc(s.issued_at.slice(0, 10)) + ' (UTC)', clock: '<p class="m">Outside timestamp: ' + esc(clock(d.timestamp ? d.timestamp_tsa : '')) + '</p>', how: 'To check it, open overfitguard.com/check-seal. The file stays on your computer. That page also explains how to check it without our website.' }; },
    function (s) { return { date: esc(s.issued_at.slice(0, 10)), clock: '', how: 'To check it, open overfitguard.com/proof and choose \u201cCheck a sealed file\u201d. The file stays on your computer.' }; },
    function (s, d) { var w = WORDS[0](s, d); w.how = w.how.replace('overfitguard.com', 'obeloro.com'); return w; }];        // saved on Obeloro
  function block(r, n) {
    var s = r.seal, data = { seal: s, signature: r.signature, timestamp: r.timestamp || null, timestamp_tsa: r.timestamp_tsa || null }, w = WORDS[n || 0](s, data);
    return MARK + '<div class="pf" style="margin-top:28px;border:1px solid #c2ccd5;border-radius:10px;padding:14px 16px;break-inside:avoid"><p style="margin:0"><b>Sealed ' + w.date + '</b></p><p class="m">' + esc(s.scope)
      + '</p><p class="m">Seal ' + esc(s.id) + '<br>Fingerprint <code>' + esc(s.sha256) + '</code></p>' + w.clock + '<p class="m">' + w.how + '</p></div>\n'
      + '<script type="application/json" id="seal">' + JSON.stringify(data).replace(/</g, '\\u003c') + '</script></body></html>\n';
  }
  // Our tools write these tags and nothing else. Whatever a person typed has its < turned into &lt;. A script, a picture or an outside
  // address in a sealed file was put there by someone else, and what it shows can change after the seal.
  var TAG = /^<(?:!doctype html|\/?(?:html|head|meta|title|style|body|section|div|span|h[1-6]|p|ul|ol|li|table|caption|thead|tbody|tfoot|tr|th|td|b|i|em|strong|small|u|mark|code|pre|br|hr|dl|dt|dd)(?:\s+(?:class|id|style|scope|lang|charset|name|content|colspan|rowspan|title|data-[a-z-]+)="[^"<>]*")*\s*\/?)>/i;
  function foreign(body) {
    var s = String(body).replace(/<script type="application\/json"(?: id="[a-z0-9-]+")?>[^<]*<\/script>/g, ''), i = -1;
    while ((i = s.indexOf('<', i + 1)) >= 0) if (!TAG.test(s.slice(i, i + 4000))) return true;
    return (s.match(/<style[^>]*>[^<]*|\sstyle="[^"]*"/gi) || []).some(function (c) { return /(?:url|src)\s*\(|@import|image-set|[\\&]/i.test(c); });
  }
  /** Reads a sealed file. -> {body, claimed, intact} ; intact = the part after MARK is exactly what its own record produces */
  function open(text) {
    var i = String(text).indexOf(MARK), g = i < 0 ? null : /<script type="application\/json" id="seal">([^<]*)<\/script>/.exec(text.slice(i)), d = null;
    try { d = JSON.parse(g[1].replace(/\\u003c/g, '<')); } catch (e) { d = null; }
    if (!d || !d.seal || typeof d.seal.id !== 'string' || typeof d.seal.sha256 !== 'string' || typeof d.seal.issued_at !== 'string') return null;
    return { body: text.slice(0, i), claimed: d, intact: matches(text.slice(i), d) };
  }
  /** Is this exactly the block that record r produces, in any wording we have published? */
  function matches(tail, r) { return WORDS.some(function (_, n) { return block(r, n) === tail; }); }
  /** Our public record, with the seal's lines in the order this file has them. A line we don't have, or one left out, is not a match. */
  function ours(r, claimed) {
    var s = {}, k = Object.keys(claimed.seal); if (k.length !== Object.keys(r.seal).length) return null;
    for (var i = 0; i < k.length; i++) { if (!Object.prototype.hasOwnProperty.call(r.seal, k[i])) return null; s[k[i]] = r.seal[k[i]]; }
    return { seal: s, signature: r.signature, timestamp: r.timestamp, timestamp_tsa: r.timestamp_tsa };
  }
  /** -> {ok, reason?: 'none'|'changed'|'unknown'|'foreign', seal?} ; 'foreign' = sealed like this, but it holds things our tools never write ; rejects when the service can't answer, which is not a "no" */
  function check(text, fetchSeal) {
    var o = open(text); if (!o) return Promise.resolve({ ok: false, reason: 'none' });
    return Promise.all([sha256(o.body), (fetchSeal || publicSeal)(o.claimed.seal.id)]).then(function (r) {
      if (!r[1]) return { ok: false, reason: 'unknown' };
      var s = r[1].seal, rec = ours(r[1], o.claimed), same = r[1].valid === true && r[0] === s.sha256 && s.id === o.claimed.seal.id && !!rec && matches(text.slice(o.body.length), rec);
      if (!same) return { ok: false, reason: 'changed', seal: s };
      return foreign(o.body) ? { ok: false, reason: 'foreign', seal: s } : { ok: true, seal: s, timestamp_tsa: r[1].timestamp && r[1].timestamp_granted !== false ? r[1].timestamp_tsa : null };
    });
  }

  // ---- requests ----
  function base() { return (root.OG_CONFIG && root.OG_CONFIG.API_BASE) || ''; }
  function json(r) { return r.json().catch(function () { return {}; }).then(function (b) { b._status = r.status; return b; }); }
  /** A request that never arrived, in our words: the browser's own are "Failed to fetch". */
  function reach(u, o) { return fetch(u, o).catch(function () { throw new Error('We couldn\u2019t reach our server. Check your connection and try again.'); }); }
  function publicSeal(id) {
    return reach(base() + '/api/seal?id=' + encodeURIComponent(id)).then(json).then(function (b) { if (b._status === 404) return null; if (b._status !== 200) throw new Error('We couldn\u2019t reach our records just now. Please try again in a minute.'); return b; });
  }
  /** Is the finished file on sale? Rejects when we couldn't ask, which is not a "no". */
  function offer() { return fetch(base() + '/api/seal?offer=1').then(json).then(function (b) { if (b._status !== 200 || typeof b.on_sale !== 'boolean') throw new Error('offer'); return b.on_sale; }); }
  function signed(path, body) {                                                 // like OGAuth's own calls: refresh first, retry once
    var A = root.OGAuth, s = A.getSession(); if (!s || !s.access_token) return Promise.resolve({ _status: 401 });
    var go = function (x) { if (!x || !x.access_token) return { _status: 401 }; return reach(base() + path, { method: body ? 'POST' : 'GET', headers: Object.assign({ Authorization: 'Bearer ' + x.access_token }, body ? { 'Content-Type': 'application/json' } : {}), body: body ? JSON.stringify(body) : undefined }).then(json); };
    return Promise.resolve(A._pure.isSessionExpired(s) ? A.refresh() : s).then(go).then(function (b) { return b._status === 401 ? Promise.resolve(A.refresh()).then(go) : b; });
  }
  function mine() { return signed('/api/seal'); }
  function buy(page) { return signed('/api/checkout', { plan: root.OGBrand ? root.OGBrand.plan : 'support_file', page: page }); }
  // Fee checks cover the whole firm, not one strategy. The server knows this key and never ties a purchase to it.
  function firmKey() { return sha256('overfitguard-firm:fee-check'); }
  /** Seal a finished report; no strategy = a firm-wide fee check. -> {html, seal, until} or {_status, error} */
  function seal(report, strategy, tool) {
    return Promise.all([sha256(report), strategy == null ? firmKey() : strategyKey(strategy)]).then(function (k) {
      return signed('/api/seal', { sha256: k[0], strategy: k[1], tool: tool || null }).then(function (r) { return r._status === 200 ? { _status: 200, html: report + block(r, r.seal.v === 2 ? 2 : 0), seal: r.seal, until: r.until } : r; });
    });
  }
  /** Adds the names and fingerprints of the files saved with a report, so each of them can be checked against the seal. */
  function withFiles(html, files) {
    return Promise.all(files.map(function (f) { return sha256(f.data); })).then(function (h) {
      return files.length ? html + '<div class="pf" style="margin-top:28px;break-inside:avoid"><h3>Files saved with this record</h3><p class="m">Each fingerprint (SHA-256) changes if one character of the file changes. To check them, open ' + (root.OGBrand ? root.OGBrand.site : 'overfitguard.com') + '/check-seal.</p>'
        + files.map(function (f, i) { return '<p class="m">' + esc(f.name) + '<br><code style="overflow-wrap:anywhere">' + h[i] + '</code></p>'; }).join('') + '</div>' : html;
    });
  }
  function count() { return fetch(base() + '/api/proof-check', { method: 'POST' }).catch(function () {}); }
  return { MARK: MARK, sha256: sha256, strategyKey: strategyKey, block: block, open: open, foreign: foreign, clock: clock, check: check, offer: offer, mine: mine, buy: buy, seal: seal, withFiles: withFiles, count: count, call: signed };
});
