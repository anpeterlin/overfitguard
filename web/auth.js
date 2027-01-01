"use strict";
// OverfitGuard browser auth + entitlement client.
//
// Turns the old bypassable client-side "Pro" flag into a real, server-verified entitlement:
//   1. The visitor signs in with Supabase via a one-click email magic-link — no password, no code.
//   2. The browser holds a Supabase access token (a short-lived JWT, signed with ES256 or RS256).
//   3. We call GET /api/entitlement with that token as `Authorization: Bearer <jwt>`; the server
//      verifies the signature and returns the entitlement. Pro is granted ONLY if the server says so
//      — a devtools/localStorage edit can no longer fake it.
//
// No SDK, no build step, no runtime dependencies: this talks to Supabase's GoTrue REST API with
// `fetch`, matching the rest of this self-contained static app. Loaded as a classic <script>, it
// attaches `window.OGAuth`; required in Node (for tests) it exports the pure helpers.
(function (root) {
  // ----- pure helpers (no browser globals; unit-tested in web/_parity/check_auth.mjs) -----

  function b64urlDecode(s) {
    var t = String(s).replace(/-/g, "+").replace(/_/g, "/");
    while (t.length % 4) t += "=";
    if (typeof atob === "function") {
      // atob yields a binary string; decode UTF-8 correctly.
      return decodeURIComponent(Array.prototype.map.call(atob(t), function (c) {
        return "%" + ("00" + c.charCodeAt(0).toString(16)).slice(-2);
      }).join(""));
    }
    return Buffer.from(t, "base64").toString("utf8");
  }

  // Decode a JWT payload without verifying (verification is the server's job). Returns {} on failure.
  function decodeJwtPayload(token) {
    if (!token || typeof token !== "string") return {};
    var parts = token.split(".");
    if (parts.length !== 3) return {};
    try { return JSON.parse(b64urlDecode(parts[1])) || {}; } catch (e) { return {}; }
  }

  // Parse the URL fragment Supabase appends after a magic-link click, e.g.
  //   #access_token=A&refresh_token=R&expires_in=3600&token_type=bearer&type=magiclink
  // Returns { access_token, refresh_token, expires_in, ... } or an { error, error_description }
  // object, or null if the fragment carries no auth payload.
  function parseAuthHash(hash) {
    var h = String(hash || "").replace(/^#/, "");
    if (!h) return null;
    var out = {};
    h.split("&").forEach(function (kv) {
      if (!kv) return;
      var i = kv.indexOf("=");
      // The fragment is application/x-www-form-urlencoded (RFC 6749), so "+" denotes a space.
      // JWT access/refresh tokens are base64url and never contain "+", so this can't corrupt them.
      var k = (i < 0 ? kv : kv.slice(0, i)).replace(/\+/g, " ");
      var v = (i < 0 ? "" : kv.slice(i + 1)).replace(/\+/g, " ");
      try { out[decodeURIComponent(k)] = decodeURIComponent(v); } catch (e) { out[k] = v; }
    });
    if (out.access_token || out.error || out.error_description) return out;
    return null;
  }

  // Normalize a token response (from a magic-link hash or a /verify or /token call) into a session.
  // Establishes an absolute `expires_at` (epoch seconds) and the caller's email, from either the
  // response fields or the access-token JWT itself.
  function sessionFromTokens(tok, nowSec) {
    if (!tok || !tok.access_token) return null;
    var now = typeof nowSec === "number" ? nowSec : Math.floor(Date.now() / 1000);
    var payload = decodeJwtPayload(tok.access_token);
    var expiresAt = null;
    if (tok.expires_at != null && isFinite(Number(tok.expires_at))) expiresAt = Number(tok.expires_at);
    else if (tok.expires_in != null && isFinite(Number(tok.expires_in))) expiresAt = now + Number(tok.expires_in);
    else if (payload.exp != null && isFinite(Number(payload.exp))) expiresAt = Number(payload.exp);
    var email = (tok.user && tok.user.email) || payload.email || null;
    return {
      access_token: tok.access_token,
      refresh_token: tok.refresh_token || null,
      expires_at: expiresAt,
      email: email,
    };
  }

  // A session is expired (or unusable) if there is no token, or we are within `skewSec` of expiry.
  function isSessionExpired(session, nowSec, skewSec) {
    if (!session || !session.access_token) return true;
    if (session.expires_at == null) return false; // unknown expiry: treat as live, server is the judge
    var now = typeof nowSec === "number" ? nowSec : Math.floor(Date.now() / 1000);
    var skew = typeof skewSec === "number" ? skewSec : 30;
    return now >= session.expires_at - skew;
  }

  // Collapse a raw /api/entitlement response into the app's gate shape.
  function unknownGate() { var g = gate(FREE); g.unavailable = true; return g; }
  function gate(entitlement) {
    var e = entitlement || {};
    return {
      pro: !!e.pro,
      plan: e.plan || "free",
      status: e.status || null,
      email: e.email || null,
    };
  }

  var FREE = { pro: false, plan: "free", status: null, email: null };

  // ----- browser runtime (uses fetch / localStorage / location; only invoked in a browser) -----

  var SESSION_KEY = "og-session", held = null;      // held = the session, when the browser won't store it. It lasts as long as the page.

  function cfg() { return (typeof window !== "undefined" && window.OG_CONFIG) || {}; }
  function nowSec() { return Math.floor(Date.now() / 1000); }

  // A request that never arrived, in our words: the browser's own are "Failed to fetch".
  function reach(u, o) { return fetch(u, o).catch(function () { throw new Error("We couldn\u2019t reach our server. Check your connection and try again."); }); }

  function authHeaders() {
    return { apikey: cfg().SUPABASE_ANON_KEY || "", "Content-Type": "application/json", Accept: "application/json" };
  }

  var OGAuth = {
    _pure: { parseAuthHash: parseAuthHash, sessionFromTokens: sessionFromTokens, isSessionExpired: isSessionExpired, gate: gate, decodeJwtPayload: decodeJwtPayload },

    configured: function () { var c = cfg(); return !!(c.SUPABASE_URL && c.SUPABASE_ANON_KEY); },

    getSession: function () {
      try { return JSON.parse(localStorage.getItem(SESSION_KEY) || "null") || held; } catch (e) { return held; }
    },
    saveSession: function (s) {
      held = null; try { s ? localStorage.setItem(SESSION_KEY, JSON.stringify(s)) : localStorage.removeItem(SESSION_KEY); } catch (e) { held = s || null; }
      return s;
    },
    /** What to tell someone whose browser won't let us keep them signed in. "" when it does. */
    blocked: function () { return held ? "Your browser is blocking storage, so you will have to sign in again on every page. To stay signed in, allow storage for " + (root && root.OGBrand ? root.OGBrand.site : "overfitguard.com") + "." : ""; },
    // The next person to sign in on this computer must not see this one's audits, address or half-made order.
    clearSession: function () { this.saveSession(null); try { ["og-history", "og-pay-email", "og-intent-checkout"].forEach(function (k) { localStorage.removeItem(k); }); } catch (e) {} },
    // A code from our server that says "this browser has signed in to that address before". It holds no address and opens nothing. With it,
    // strangers who keep asking for sign-in emails to the address can't use up this browser's turns. It stays after signing out: that is when it helps.
    devices: function () { try { var l = JSON.parse(localStorage.getItem("og-devices") || "[]"); return Array.isArray(l) ? l : []; } catch (e) { return []; } },
    keepDevice: function (code) { if (typeof code !== "string" || !/^[0-9a-f]{64}$/.test(code)) return; try { localStorage.setItem("og-devices", JSON.stringify([code].concat(this.devices().filter(function (c) { return c !== code; })).slice(0, 5))); } catch (e) {} },
    forgetDevice: function (code) { try { localStorage.setItem("og-devices", JSON.stringify(this.devices().filter(function (c) { return c !== code; }))); } catch (e) {} },
    currentEmail: function () { var s = this.getSession(); return s && s.email; },

    // If we arrived via a magic-link redirect, capture the tokens from the URL fragment, persist the
    // session, and scrub the fragment from the address bar. Returns true if a session was captured.
    handleRedirect: function () {
      if (typeof location === "undefined") return false;
      var parsed = parseAuthHash(location.hash);
      if (!parsed) return false;
      var captured = false;
      this.linkError = parsed.access_token ? null : (parsed.error_code || parsed.error || parsed.error_description || null);
      // Only when this browser asked for that email in the last day. Otherwise a link from a stranger could sign you in to their account.
      var asked = 0; try { asked = Number(localStorage.getItem('og-asked')) || 0; localStorage.removeItem('og-asked'); } catch (e) {}
      if (parsed.access_token && Date.now() - asked > 864e5) this.linkError = "other_browser";
      else if (parsed.access_token) {
        var s = sessionFromTokens(parsed, nowSec());
        if (s) { this.saveSession(s); captured = true; this._hello(s.access_token); }
      }
      // Strip the auth payload from the URL either way (also clears an error fragment).
      try { history.replaceState(null, "", location.pathname + location.search); } catch (e) { location.hash = ""; }
      return captured;
    },

    // Our emails link to /web/#signin=<token>. Opening the link does nothing by itself: mail scanners open links,
    // and that must not use it up. The token leaves the address bar at once, before analytics loads.
    takeLink: function () {
      var KEY = "og-link", t = null;
      try { t = sessionStorage.getItem(KEY); } catch (e) {}
      var m = /^#signin=([A-Za-z0-9_-]{20,200})$/.exec((typeof location !== "undefined" && location.hash) || "");
      if (m) {
        t = m[1];
        try { sessionStorage.setItem(KEY, t); } catch (e) {}   // survives a refresh, not the tab
        try { history.replaceState(null, "", location.pathname + location.search); } catch (e) { location.hash = ""; }
      }
      return t;
    },
    dropLink: function () { try { sessionStorage.removeItem("og-link"); } catch (e) {} },

    // Email a sign-in link and code. Resolves to { code: true } when the email includes a code; with `note`, no new email went out
    // because one is already in the inbox, and the note says what to do. If our own
    // sender is unavailable, falls back to the auth provider's plain email so nobody is locked out.
    sendLink: function (email, page) {      // page 'account' = the link in the email opens /account, not the backtest app
      var self = this, devices = this.devices(), ask = { email: email };
      if (page) ask.page = page; if (devices.length) ask.devices = devices;
      return fetch((cfg().API_BASE || "") + "/api/signin", {
        method: "POST",
        headers: { "Content-Type": "application/json", Accept: "application/json" },
        body: JSON.stringify(ask),
      }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (b) { return { status: r.status, b: b || {} }; }); }, function () { return { status: 0, b: {} }; }).then(function (a) {
        var status = a.status, n = a.b.minutes;
        if (status === 200 && a.b.recent) return { code: true, note: "We already emailed a code to " + email + " a short while ago. Use the newest one, and check your junk folder too. If you have used it, ask again in " + n + (n === 1 ? " minute." : " minutes.") };
        if (status === 200) return { code: true };
        if (status === 429 && a.b.error === "busy") throw new Error("We can\u2019t send a sign-in email to this address right now. Please try again later today, or write to support@overfitguard.com.");
        if (status === 429 && a.b.error === "visitor") throw new Error("Many sign-in emails were asked for from your network. Please try again in an hour, or write to support@overfitguard.com.");
        if (status === 429) throw new Error("rate limit");
        if (status === 400) throw new Error("Enter a valid email address.");
        return self._sendProviderLink(email).then(function () { return { code: false }; });
      });
    },
    // Send a magic link (and, if the email template exposes {{ .Token }}, a 6-digit code) to `email`.
    _sendProviderLink: function (email) {
      var c = cfg();
      var redirect = (typeof location !== "undefined") ? (location.origin + location.pathname) : "";
      try { localStorage.setItem("og-asked", String(Date.now())); } catch (e) {}
      var url = c.SUPABASE_URL + "/auth/v1/otp" + (redirect ? "?redirect_to=" + encodeURIComponent(redirect) : "");
      return reach(url, {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ email: email, create_user: true }),
      }).then(function (r) {
        if (!r.ok) return r.json().catch(function () { return {}; }).then(function (d) {
          throw new Error(d.msg || d.error_description || d.error || ("Sign-in email failed (" + r.status + ")"));
        });
        return true;
      });
    },

    // Verify a 6-digit email OTP code and persist the resulting session.
    verifyCode: function (email, code) { return this._verify({ type: "email", email: email, token: String(code).replace(/\s+/g, "") }); },
    verifyLink: function (tokenHash) { return this._verify({ type: "email", token_hash: tokenHash }); },
    // Rejects with err.refused = true when the link or code itself is no good (as opposed to an outage).
    _verify: function (body) {
      var self = this;
      return fetch(cfg().SUPABASE_URL + "/auth/v1/verify", { method: "POST", headers: authHeaders(), body: JSON.stringify(body) }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (d) {
          if (r.ok && d.access_token) { self.dropLink(); self.saveSession(sessionFromTokens(d, nowSec())); self._hello(d.access_token); return true; }
          var e = new Error("signin"); e.refused = r.status >= 400 && r.status < 500 && r.status !== 429; throw e;
        });
      });
    },

    // Tell our server someone signed in. The first time, it sets up the account and sends one welcome email. Never holds anything up.
    _hello: function (token) {
      var self = this;
      try { fetch((cfg().API_BASE || "") + "/api/account", { method: "POST", keepalive: true, headers: { Authorization: "Bearer " + token, "Content-Type": "application/json" }, body: '{"action":"hello"}' }).then(function (r) { return r.json(); }).then(function (b) { self.keepDevice(b && b.device); }).catch(function () {}); } catch (e) {}
    },

    // Exchange the refresh token for a fresh access token. Clears the session on failure.
    refresh: function () {
      var self = this;
      var s = this.getSession();
      if (!s || !s.refresh_token) { this.clearSession(); return Promise.resolve(null); }
      var c = cfg();
      return reach(c.SUPABASE_URL + "/auth/v1/token?grant_type=refresh_token", {
        method: "POST",
        headers: authHeaders(),
        body: JSON.stringify({ refresh_token: s.refresh_token }),
      }).then(function (r) {
        // Only a refusal ends the session. A server error or a dropped connection must not sign anyone out.
        if (r.status >= 500 || r.status === 429) throw new Error("The sign-in service didn\u2019t respond. Please try again in a minute.");
        if (!r.ok) { self.clearSession(); return null; }
        return r.json().then(function (d) {
          if (!d.access_token) { self.clearSession(); return null; }
          return self.saveSession(sessionFromTokens(d, nowSec()));
        });
      });
    },

    signOut: function () {
      var self = this;
      var s = this.getSession();
      var c = cfg();
      var done = function () { self.clearSession(); };
      if (!s || !s.access_token || !c.SUPABASE_URL) { done(); return Promise.resolve(); }
      return fetch(c.SUPABASE_URL + "/auth/v1/logout", {
        method: "POST",
        headers: { apikey: c.SUPABASE_ANON_KEY || "", Authorization: "Bearer " + s.access_token },
      }).then(done, done);
    },

    // The gate. Returns { pro, plan, status, email }. Refreshes an expired token first, and retries
    // once on a 401 (token rejected). Never throws. If the server can't answer, `unavailable` is set, so the
    // app can say so instead of telling a paying customer they are on the free plan.
    getEntitlement: function () {
      var self = this;
      var s = this.getSession();
      if (!s || !s.access_token) return Promise.resolve(gate(FREE));
      var pre = isSessionExpired(s, nowSec()) ? this.refresh() : Promise.resolve(s);
      return pre.then(function (live) {
        var sess = live || self.getSession();
        if (!sess || !sess.access_token) return gate(FREE);
        return self._callEntitlement(sess.access_token).then(function (res) {
          if (res.status === 401) {
            return self.refresh().then(function (r2) {
              if (!r2 || !r2.access_token) return gate(FREE);
              return self._callEntitlement(r2.access_token).then(function (res2) {
                return res2.ok ? gate(res2.body) : (res2.status === 401 ? gate(FREE) : unknownGate());
              });
            });
          }
          return res.ok ? gate(res.body) : unknownGate();
        });
      }).catch(function () { return unknownGate(); });
    },

    // ---- Saved history (Pro, cloud-synced). List rejects when it can't be read, so that an outage doesn't look like an
    // empty history; save and clear resolve to whether it was done.
    _historyFetch: function (method, body) {
      var self = this;
      var s = this.getSession();
      if (!s || !s.access_token) return Promise.resolve(null);
      var base = cfg().API_BASE || "";
      var pre = isSessionExpired(s, nowSec()) ? this.refresh() : Promise.resolve(s);
      return pre.then(function (live) {
        var sess = live || self.getSession();
        if (!sess || !sess.access_token) return null;
        var opts = { method: method, headers: { Authorization: "Bearer " + sess.access_token, Accept: "application/json" } };
        if (body) { opts.headers["Content-Type"] = "application/json"; opts.body = JSON.stringify(body); }
        return fetch(base + "/api/history", opts).then(function (r) { return r.ok ? r.json().catch(function () { return {}; }) : null; });
      }).catch(function () { return null; });
    },
    historyList: function () { return this._historyFetch("GET").then(function (b) { if (!b || !Array.isArray(b.history)) throw new Error("unavailable"); return b.history; }); },
    historySave: function (row) { return this._historyFetch("POST", row).then(function (b) { return !!(b && b.saved); }); },
    historyClear: function () { return this._historyFetch("DELETE").then(function (b) { return !!(b && b.cleared); }); },

    // ---- Verified Report attestations (Pro). Issue returns the full signed record (plus _status/_ok
    // so the caller can show the right message on 403/422/503); list returns the caller's rows.
    _attestFetch: function (method, body) {
      var self = this;
      var s = this.getSession();
      if (!s || !s.access_token) return Promise.resolve(null);
      var base = cfg().API_BASE || "";
      var pre = isSessionExpired(s, nowSec()) ? this.refresh() : Promise.resolve(s);
      return pre.then(function (live) {
        var sess = live || self.getSession();
        if (!sess || !sess.access_token) return null;
        var opts = { method: method, headers: { Authorization: "Bearer " + sess.access_token, Accept: "application/json" } };
        if (body) { opts.headers["Content-Type"] = "application/json"; opts.body = JSON.stringify(body); }
        return fetch(base + "/api/attest", opts).then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (b) {
            b = b || {}; b._status = r.status; b._ok = r.ok; return b;
          });
        });
      }).catch(function () { return null; });
    },
    attestIssue: function (payload) { return this._attestFetch("POST", payload); },
    attestList: function () { return this._attestFetch("GET").then(function (b) { if (!b || !b._ok) throw new Error("unavailable"); return b.attestations || []; }); },

    // Start a Stripe Checkout Session for the signed-in user and resolve to the redirect URL.
    // Refreshes an expired token first. Rejects with Error('not-signed-in') if there is no session,
    // so the caller can prompt sign-in; rejects with a message on any backend error.
    startCheckout: function (plan, email) {
      var self = this;
      var s = this.getSession();
      var base = cfg().API_BASE || "";
      // Pay-first: no session, but the buyer gave an email → POST it unauthenticated. Stripe prefills it
      // read-only and collects payment; entitlement is granted to that email, which they sign in with
      // afterward. No account needed before paying.
      if ((!s || !s.access_token)) {
        if (!email) return Promise.reject(new Error('not-signed-in'));
        return reach(base + "/api/checkout", {
          method: "POST",
          headers: { "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ plan: plan || "pro_annual", email: email }),
        }).then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (body) {
            if (!r.ok || !body.url) throw new Error((body && body.error) || "Could not start checkout.");
            return body.url;
          });
        });
      }
      var pre = isSessionExpired(s, nowSec()) ? this.refresh() : Promise.resolve(s);
      return pre.then(function (live) {
        var sess = live || self.getSession();
        if (!sess || !sess.access_token) throw new Error("not-signed-in");
        return reach(base + "/api/checkout", {
          method: "POST",
          headers: { Authorization: "Bearer " + sess.access_token, "Content-Type": "application/json", Accept: "application/json" },
          body: JSON.stringify({ plan: plan || "pro_annual" }),
        }).then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (body) {
            if (r.status === 401) throw new Error("not-signed-in");
            if (!r.ok || !body.url) throw new Error((body && body.error) || "Could not start checkout.");
            return body.url;
          });
        });
      });
    },

    // Open the Stripe Billing Portal for the signed-in user and resolve to the redirect URL.
    // Refreshes an expired token first. Rejects with Error('not-signed-in') if there is no session;
    // rejects with the backend message (e.g. 'no billing account found') on any other error.
    openBillingPortal: function () {
      var self = this;
      var s = this.getSession();
      if (!s || !s.access_token) return Promise.reject(new Error('not-signed-in'));
      var base = cfg().API_BASE || "";
      var pre = isSessionExpired(s, nowSec()) ? this.refresh() : Promise.resolve(s);
      return pre.then(function (live) {
        var sess = live || self.getSession();
        if (!sess || !sess.access_token) throw new Error("not-signed-in");
        return reach(base + "/api/portal", {
          method: "POST",
          headers: { Authorization: "Bearer " + sess.access_token, "Content-Type": "application/json", Accept: "application/json" },
        }).then(function (r) {
          return r.json().catch(function () { return {}; }).then(function (body) {
            if (r.status === 401) throw new Error("not-signed-in");
            if (!r.ok || !body.url) throw new Error((body && body.error) || "Could not open billing.");
            return body.url;
          });
        });
      });
    },

    _callEntitlement: function (token) {
      var base = cfg().API_BASE || "";
      return fetch(base + "/api/entitlement", {
        headers: { Authorization: "Bearer " + token, Accept: "application/json" },
      }).then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (body) {
          return { ok: r.ok, status: r.status, body: body };
        });
      });
    },
  };

  var api = {
    OGAuth: OGAuth,
    parseAuthHash: parseAuthHash,
    sessionFromTokens: sessionFromTokens,
    isSessionExpired: isSessionExpired,
    decodeJwtPayload: decodeJwtPayload,
    gate: gate,
  };
  if (typeof module !== "undefined" && module.exports) module.exports = api;
  if (root) root.OGAuth = OGAuth;
})(typeof window !== "undefined" ? window : null);
