/* /account: one page for everything a customer owns. All of it comes from /api/account, which only ever answers about the
 * signed-in person. Nothing here is a gate: the server decides what each purchase allows. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); }, D = null, TOOL = { billing: 'Client bills', fees: 'Fee check', year: 'Yearly fee test', sheet: 'Fact sheet', track: 'Track record check', proof: 'Backtest check' };
  var STATE = { active: 'Active', ended: 'Ended', refunded: 'Refunded', disputed: 'Disputed', processing: 'Bank payment on its way', failed: 'Bank payment failed. You weren\u2019t charged', closed: 'Closed when the account was deleted', subscription: 'Subscription', paid: 'Paid' };
  var OB = window.OGBrand, NAME = OB ? OB.product : 'Adviser toolkit', SITE = OB ? OB.site : 'overfitguard.com';
  function el(tag, text, attrs) { var e = document.createElement(tag); if (text != null) e.textContent = text; Object.keys(attrs || {}).forEach(function (k) { if (k in e && k !== 'list') e[k] = attrs[k]; else e.setAttribute(k, attrs[k]); }); return e; }
  function add(p) { for (var i = 1; i < arguments.length; i++) if (arguments[i]) p.appendChild(typeof arguments[i] === 'string' ? document.createTextNode(arguments[i]) : arguments[i]); return p; }
  var day = function (d) { return d ? new Date(d + 'T12:00:00Z').toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric', timeZone: 'UTC' }) : ''; };
  function show(id) { ['loading', 'out', 'confirmLink', 'inn', 'fail'].forEach(function (x) { $(x).hidden = x !== id; }); }
  function msg(id, text, bad) { $(id).textContent = text || ''; $(id).className = 'hint' + (text ? bad ? ' no' : ' ok' : ''); }
  function busy(b, f) { if (b.disabled) return Promise.resolve(); var t = b.textContent, had = document.activeElement === b, wait = 'One moment\u2026', done = function () { b.disabled = false; if (b.textContent === wait) b.textContent = t; if (had && (document.activeElement === document.body || document.activeElement === b)) b.focus(); }; b.disabled = true; b.textContent = wait; return Promise.resolve().then(f).then(done, function (e) { done(); throw e; }); }
  function ask(body) { return OGSeal.call('/api/account', body).then(function (r) { if (r._status === 401) { signedOut(); throw new Error('Please sign in again.'); } if (r._status !== 200) throw new Error(r.error || 'Something went wrong. Please try again in a minute.'); return r; }); }
  function signedOut() { show('out'); if (/[?&]buy=1/.test(location.search)) { $('outTitle').textContent = 'Buy the ' + NAME + ': $495 for 12 months'; $('outText').textContent = 'First, enter your work email and we send you a code. Next you see the order and pay by card or US bank transfer. It does not renew.'; } $('signin').hidden = false; $('codeForm').hidden = true; }

  /** moved = the person pressed something that takes the old content away, so the focus goes to the new. */
  function load(moved) {
    if (!OGAuth.getSession()) return signedOut();
    return ask().then(function (r) { D = r; OGAuth.keepDevice(r.device); draw(); show('inn'); if (moved === true) $('whoAmI').focus(); if (/[?&]buy=1|#buy/.test(location.search + location.hash)) $('buy').scrollIntoView(); }, function (e) { if (!$('out').hidden) return; show('fail'); $('failMsg').textContent = e.message; if (moved === true) $('failMsg').focus(); });
  }

  function draw() {
    var no = OGAuth.blocked(), N = $('note'); if (no && N.textContent.indexOf(no) < 0) { N.textContent = (N.textContent + ' ' + no).trim(); N.hidden = false; } $('mail').textContent = D.email; $('since').textContent = D.since ? 'Account since ' + day(D.since) + '.' : ''; $('firm').value = D.firm; $('remind').checked = D.remind; $('adminLink').hidden = !D.admin;
    // the toolkit
    var T = $('kit'); T.textContent = ''; var own = D.toolkit;
    if (own.length) own.forEach(function (t) {
      var card = el('div', null, { className: 'cov' }); add(card, add(el('p'), el('b', 'Active until ' + day(t.until)), el('span', ' ' + (t.days < 1 ? 'Ends today' : t.days === 1 ? '1 day left' : t.days + ' days left'), { className: 'hint' })));
      var both = !t.covers || t.covers.length === 2; add(card, el('p', OB ? 'Fee checks, the yearly fee test and fee billing for your firm.' + (both ? ' It also covers one strategy on www.overfitguard.com.' : '') : 'One strategy in the backtest check, the track record check and the fact sheet builder' + (t.strategy_set ? ' (chosen)' : ' (not chosen yet: the first file you save there sets it)') + (both ? ', and the fee tools for your firm' + (t.covers ? ' on www.obeloro.com' : '') : '') + '.', { className: 'hint' }));
      if (t.from) add(card, el('p', 'Shared with you by ' + t.from + '.', { className: 'hint' })); if (t.free) add(card, el('p', 'Free access.', { className: 'hint' })); T.appendChild(card);
    }); else add(T, el('p', OB ? 'You don\u2019t have the Obeloro toolkit. The checks are free. You need it to save the finished files: refund letters, corrections lists, bills, custodian files and sealed records.' : 'You don\u2019t have the Adviser toolkit. The checks are free. You need it to save finished fact sheets, sealed records of your backtest and track record checks, and files from the fee tools.'));
    var renew = D.renewable; $('buyBox').hidden = D.pending || D.covered && !renew; $('pending').hidden = !D.pending; $('buyBtn').textContent = renew ? 'Add 12 months for $495' : 'Buy for $495';
    $('buyNote').textContent = renew ? 'The new 12 months start on ' + day(renew) + ', when the current ones end' + (OB ? '.' : ', with the same strategy.') : 'One payment for 12 months, from the day you pay by card or the day a bank payment arrives. It does not renew. Pay by card or bank transfer, with an invoice in your firm\u2019s name.';
    if (D.on_sale === false) { $('buyBtn').disabled = true; $('buyBtn').textContent = 'Not on sale yet'; $('buyNote').textContent = 'You can\u2019t buy the Obeloro toolkit yet. The checks are free.'; }
    // people
    $('peopleBox').hidden = !D.can_add && !D.people.length; var P = $('people'); P.textContent = '';
    D.people.forEach(function (p) { var li = el('li', p.email + ' '), b = el('button', 'Remove', { type: 'button', className: 'linkish' }); b.onclick = function () { busy(b, function () { return ask({ action: 'remove', person: p.email }).then(load).then(function () { if ($('inn').hidden) return; msg('personMsg', 'Removed ' + p.email + '.'); $('people').focus(); }); }).catch(function (e) { msg('personMsg', e.message, true); }); }; add(li, b); P.appendChild(li); }); $('addForm').hidden = !D.can_add || D.people.length >= D.people_max;
    // payments
    var R = $('pays'); R.textContent = ''; $('noPays').hidden = D.payments.length > 0; $('payTable').hidden = !D.payments.length;
    D.payments.forEach(function (p) { var tr = el('tr'), links = el('td'); if (p.receipt) add(links, el('a', 'View', { href: p.receipt, target: '_blank', rel: 'noopener' })); if (p.pdf) add(links, p.receipt ? ' \u00b7 ' : '', el('a', 'PDF', { href: p.pdf, target: '_blank', rel: 'noopener' }));
      add(tr, el('td', day(p.date)), add(el('td'), p.what, el('br'), el('span', STATE[p.state] + (p.until ? (p.state === 'ended' ? ' on ' : ' until ') + day(p.until) : '') + (p.refunded && p.state !== 'refunded' ? ', ' + p.refunded + ' refunded' : ''), { className: 'hint' })), el('td', p.amount), links); R.appendChild(tr); });
    // subscription
    $('subBox').hidden = !D.pro && !D.billing; if (D.pro) $('subText').textContent = 'You have ' + (D.pro.plan === 'team' ? 'Team' : 'Pro') + ' for the backtest audit' + (D.pro.until ? ' until ' + day(D.pro.until) : '') + '.'; else $('subText').textContent = 'You don\u2019t have a subscription now.'; $('portal').hidden = !D.billing;
    // files
    var F = $('files'); F.textContent = ''; $('noFiles').hidden = D.files.length > 0; $('fileTable').hidden = !D.files.length;
    D.files.slice(0, 50).forEach(function (f) { add(F, add(el('tr'), el('td', day(f.date)), el('td', TOOL[f.tool] || 'Sealed file'), el('td', f.by || 'You'), add(el('td'), el('code', f.id)))); }); $('moreFiles').hidden = D.files.length <= 50;
  }

  $('signin').addEventListener('submit', function (e) { e.preventDefault(); var v = $('email').value.trim(); msg('inMsg'); busy($('sendBtn'), function () { return OGAuth.sendLink(v, 'account').then(function (r) { $('signin').hidden = true; $('codeForm').hidden = false; $('codeHint').textContent = r.note ? r.note : r.code ? 'Sent to ' + v + '. It can take a minute. Check your junk folder too.' : 'Open the link we sent to ' + v + '.'; $('code').focus(); }); }).catch(function (e) { msg('inMsg', e.message === 'rate limit' ? 'Too many emails. Wait a few minutes and try again.' : e.message, true); }); });
  $('codeForm').addEventListener('submit', function (e) { e.preventDefault(); msg('codeErr'); busy($('codeBtn'), function () { return OGAuth.verifyCode($('email').value.trim(), $('code').value).then(function () { return load(true); }); }).catch(function (e) { msg('codeErr', e.refused ? 'That code didn\u2019t work. Check it, or ask for a new one.' : 'We couldn\u2019t sign you in just now. Please try again in a minute.', true); }); });
  $('again').onclick = function () { signedOut(); msg('codeErr'); $('code').value = ''; $('email').focus(); };
  $('retry').onclick = function () { show('loading'); load(true); };
  $('leave').onclick = function () { OGAuth.signOut().then(function () { D = null; signedOut(); $('email').focus(); }); };
  $('saveFirm').onclick = function () { var b = this; msg('firmMsg'); busy(b, function () { return ask({ action: 'save', firm: $('firm').value }).then(function () { msg('firmMsg', 'Saved.'); }); }).catch(function (e) { msg('firmMsg', e.message, true); }); };
  $('remind').onchange = function () { var c = this; msg('remindMsg'); ask({ action: 'save', remind: c.checked }).then(function () { msg('remindMsg', c.checked ? 'On. We email you once a quarter, in its first week.' : 'Off.'); }, function (e) { c.checked = !c.checked; msg('remindMsg', e.message, true); }); };
  $('addForm').addEventListener('submit', function (e) { e.preventDefault(); msg('personMsg'); busy($('addBtn'), function () { return ask({ action: 'add', person: $('person').value }).then(function (r) { msg('personMsg', r.emailed ? 'Added. We emailed them how to sign in.' : 'Added. Tell them to sign in at ' + SITE + '/account with this address.'); $('person').value = ''; return load(); }).then(function () { if (!$('addForm').hidden) $('person').focus(); else $('people').focus(); }); }).catch(function (e) { msg('personMsg', e.message, true); }); });
  $('buyBtn').onclick = function () { var b = this; msg('buyMsg'); busy(b, function () { return OGSeal.buy('account').then(function (r) { if (r.covered) { load(); throw new Error(r.error); } if (r._status !== 200) throw new Error(r._status === 401 ? 'Please sign in again.' : r.error || 'Checkout didn\u2019t start. Please try again.'); location.href = r.url; }); }).catch(function (e) { msg('buyMsg', e.message, true); }); };
  $('portal').onclick = function () { var b = this; msg('subMsg'); busy(b, function () { return OGAuth.openBillingPortal().then(function (u) { location.href = u; }); }).catch(function (e) { msg('subMsg', e.message === 'no billing account found' ? 'We found no subscription for this address.' : 'We couldn\u2019t open billing just now. Please try again in a minute.', true); }); };
  $('delForm').addEventListener('submit', function (e) { e.preventDefault(); msg('delMsg'); busy($('delBtn'), function () { return ask({ action: 'delete', confirm: $('delMail').value }).then(function () { OGAuth.forgetDevice(D && D.device); OGAuth.clearSession(); $('gone').hidden = false; signedOut(); $('gone').focus(); }); }).catch(function (e) { msg('delMsg', e.message, true); }); });

  var q = /[?&]paid=([01])/.exec(location.search); if (q) { $('note').textContent = q[1] === '1' ? 'Thank you for your order. A card payment shows below within a minute. A bank payment takes up to 4 business days, and we email you when it arrives.' : 'No payment was taken.'; $('note').hidden = false; }
  // The link in our email. Opening it spends nothing: the button does, so a mail scanner can't use it up.
  var link = OGAuth.takeLink(); OGAuth.handleRedirect();
  if (link) { show('confirmLink'); $('useLink').onclick = function () { var b = this; msg('linkMsg'); busy(b, function () { return OGAuth.verifyLink(link).then(function () { return load(true); }); }).catch(function (e) { if (e.refused) { OGAuth.dropLink(); msg('inMsg', 'That link was already used or has expired. Ask for a new one.', true); signedOut(); } else msg('linkMsg', 'We couldn\u2019t sign you in just now. Please try again in a minute.', true); }); }; } else load();
})();
