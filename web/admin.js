/* /admin: the owner's page. The server refuses everyone else, so there is nothing secret in this file. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  function el(t, s, a) { var e = document.createElement(t); if (s != null) e.textContent = s; Object.assign(e, a || {}); return e; }
  function table(id, heads, rows, none) {
    var box = $(id); box.textContent = ''; if (!rows.length) { box.appendChild(el('p', none || 'None yet.')); return; }
    var w = el('div', null, { className: 'tw' }), t = el('table', null, { className: 'lst' }), h = el('tr'), b = el('tbody'); heads.forEach(function (x) { h.appendChild(el('th', x, { scope: 'col' })); }); t.appendChild(el('thead')).appendChild(h);
    var draw = function (n) { rows.slice(b.children.length, n).forEach(function (r) { var tr = el('tr'); r.forEach(function (c) { var td = el('td'); if (c && c.nodeType) td.appendChild(c); else td.textContent = c == null ? '' : String(c); tr.appendChild(td); }); b.appendChild(tr); }); };
    draw(25); t.appendChild(b); w.appendChild(t); box.appendChild(w); if (rows.length > 25) { var more = el('button', 'Show all ' + rows.length, { type: 'button', className: 'linkish' }); more.onclick = function () { draw(rows.length); more.remove(); }; box.appendChild(more); }
  }
  var link = function (u, t) { return el('a', t, { href: u, target: '_blank', rel: 'noopener' }); }, STATE = { active: 'Active until ', ended: 'Ended ', refunded: 'Refunded', disputed: 'DISPUTED', processing: 'Bank payment on its way', failed: 'Bank payment failed', subscription: 'Subscription', paid: 'Paid' };
  /** Signing in happens here, also for someone who is signed in with another address. */
  function askWho(why) { $('page').hidden = true; $('status').textContent = why; $('status').hidden = !why; $('in').hidden = false; $('mailForm').hidden = false; $('oCodeForm').hidden = true; $('oCode').value = ''; $('oMailMsg').textContent = $('oCodeMsg').textContent = ''; }
  function wait(b, f, m) { if (b.disabled) return; b.disabled = true; $(m).textContent = ''; Promise.resolve().then(f).catch(function (e) { $(m).textContent = m === 'oCodeMsg' ? e.refused ? 'That code didn\u2019t work. Check it, or ask for a new one.' : 'We couldn\u2019t sign you in just now. Please try again in a minute.' : e.message; $(m).className = 'hint no'; }).then(function () { b.disabled = false; }); }
  $('mailForm').addEventListener('submit', function (e) { e.preventDefault(); var v = $('oMail').value.trim(); wait($('oSend'), function () { return OGAuth.sendLink(v, 'account').then(function (r) { $('mailForm').hidden = true; $('oCodeForm').hidden = false; $('oHint').textContent = r.note ? r.note : 'Sent to ' + v + '. It can take a minute. Check the junk folder too.'; $('oCode').focus(); }); }, 'oMailMsg'); });
  $('oCodeForm').addEventListener('submit', function (e) { e.preventDefault(); wait($('oGo'), function () { return OGAuth.verifyCode($('oMail').value.trim(), $('oCode').value).then(function () { return load(); }); }, 'oCodeMsg'); });
  $('oAgain').onclick = function () { askWho(''); $('oMail').focus(); };
  function load() {
    if (!OGAuth.getSession()) return askWho('');
    return OGSeal.call('/api/admin').then(function (d) {
      if (d._status !== 200) { $('page').hidden = true; if (d._status === 401) return askWho('Please sign in again.'); if (d._status === 403) return askWho('You are signed in as ' + OGAuth.currentEmail() + '. This page opens only for the owner\u2019s address, so sign in with that one below.'); $('in').hidden = true; $('status').hidden = false; $('status').textContent = d.error || 'Couldn\u2019t load this page.'; return; }
      $('status').hidden = $('in').hidden = true; $('page').hidden = false; try { localStorage.setItem('og-owner', '1'); } catch (e) {}   // your own visits aren't counted in this browser
      $('made').textContent = 'As of ' + new Date(d.made).toLocaleString('en-US') + '. Times in the lists are UTC.';
      var A = $('alerts'); A.textContent = ''; if (!d.alerts.length) A.appendChild(el('p', 'Nothing needs you.', { className: 'alert fine' })); d.alerts.forEach(function (a) { A.appendChild(el('p', a.text, { className: 'alert ' + a.level })); });
      var n = d.numbers, N = $('nums'); N.textContent = ''; [[n.visits_7, 'visits, last 7 days'], [n.visits_30, 'visits, last 30 days'], [n.sales_30, 'sales, last 30 days (no renewals)'], [n.sales_year, 'sales, last 12 months (no renewals)'], [n.active_toolkits, 'live toolkits'], [n.accounts, 'accounts (' + n.new_accounts_30 + ' new in 30 days)'], [n.checks_7, 'checks finished, last 7 days'], [n.checks_30, 'checks finished, last 30 days'], [n.files, 'files sealed']].forEach(function (x) { var c = el('div'); c.appendChild(el('b', x[0])); c.appendChild(el('span', x[1])); N.appendChild(c); });
      table('customers', ['Date', 'Order', 'Who', 'Bought', 'Amount', 'Status', ''], d.customers.map(function (c) { return [c.date, c.order, [c.firm, c.name, c.email].filter(Boolean).join(', '), c.what, c.amount + (c.refunded ? ' (' + c.refunded + ' refunded)' : ''), STATE[c.state] + (c.state === 'active' || c.state === 'ended' ? c.until : ''), c.payment ? link('https://dashboard.stripe.com/payments/' + c.payment, 'Payment') : c.subscription ? link('https://dashboard.stripe.com/subscriptions/' + c.subscription, 'Subscription') : '']; }), 'No sales yet.');
      table('unfinished', ['Date', 'Email', 'For', 'Amount'], d.unfinished.map(function (u) { return [u.date, u.email, u.what, u.amount]; }), 'None.');
      table('sources', ['Came from', 'Visits'], d.sources.map(function (s) { return [s.source, s.visits]; }), 'No visits counted yet.'); table('pages', ['Page', 'Views'], d.pages.map(function (p) { return [p.page, p.views]; }), 'No visits counted yet.');
      table('accounts', ['Since', 'Email', 'Firm', 'Last sign-in', 'Files sealed', 'People added'], d.accounts.map(function (a) { return [a.since, a.email, a.firm, a.last, a.files, a.people]; }));
      table('leads', ['When', 'Who', 'Message'], d.leads.map(function (l) { return [l.at, [l.name, l.firm, l.email].filter(Boolean).join(', '), l.notes]; }));
      table('grants', ['Email', 'From', 'Until', 'Why', ''], d.grants.map(function (g) { var b = ''; if (g.live) { b = el('button', 'End now', { type: 'button', className: 'linkish' }); b.onclick = function () { b.disabled = true; OGSeal.call('/api/admin', { action: 'revoke', id: g.id }).then(load); }; } return [g.email, g.from, g.until, g.note, b]; }), 'Nobody has free access.');
      table('emails', ['When', 'To', 'What', 'Sent?'], d.emails.map(function (e) { return [e.at, e.to, e.kind, e.ok ? 'Yes' : 'NO: ' + (e.error || '')]; }));
      table('errors', ['When', 'Page', 'Error'], d.errors.map(function (e) { return [e.at, e.page || e.where, e.message]; }), 'None.');
      var s = d.system; table('system', ['Check', 'Result'], [['Daily job last ran', s.last_daily_run || 'Never'], ['Toolkit on sale', s.on_sale ? 'Yes' : 'NO'], ['Payments can be read', s.stripe ? 'Yes' : 'NO'], ['Server settings', s.missing.length ? 'MISSING: ' + s.missing.join(', ') : 'All set']]);
    }, function (e) { $('status').hidden = false; $('status').textContent = e.message || 'Couldn\u2019t load this page.'; });
  }
  $('grantForm').addEventListener('submit', function (e) { e.preventDefault(); var b = $('gBtn'), m = $('gMsg'); b.disabled = true; m.textContent = ''; OGSeal.call('/api/admin', { action: 'grant', email: $('gMail').value, months: +$('gMonths').value, note: $('gNote').value }).then(function (r) { b.disabled = false; m.className = 'hint' + (r._status === 200 ? ' ok' : ' no'); m.textContent = r._status === 200 ? 'Done. They have access as soon as they sign in with that address.' : r.error; if (r._status === 200) { $('gMail').value = $('gNote').value = ''; return load(); } }, function () { b.disabled = false; m.className = 'hint no'; m.textContent = 'That didn\u2019t work. Please try again.'; }); });
  load();
})();
