/* The $495 sealed-file box and the "check a sealed file" box, shared by /proof and /track-record-check.
 * mount(o): o.box, o.check, o.note, o.free = elements; o.state() = null before a result, else {sample, strategy, base, csv};
 * o.report(previous) = the finished file; o.readPrevious(text) = the comparison data inside an earlier file. */
(function (root) {
  'use strict';
  var BOX = '      <h2>Keep a sealed file</h2><p><b>$495 for this strategy, for 12 months.</b> One payment, with no automatic renewal. It covers both the backtest and the track record check. The checks stay free.</p><ul><li>This report as a file you keep, with a dated seal. Anyone can check that it hasn’t changed since.</li><li>%FACTS%</li><li>New files for this strategy whenever your data or ad changes, showing what changed.</li></ul><p class="hint">Only the file’s fingerprint is sent to us, never the file. The seal shows when the file existed. It doesn’t show that the results are right. For business use. See the <a href="/web/terms.html#support-files">terms</a> and <a href="/web/refund.html#support-files">refund policy</a>.</p><div class="row"><button class="btn btn-primary" type="button" id="getFile">Save a sealed file</button><button class="btn" type="button" id="peek">See an example file</button></div><div id="steps" hidden><form id="signin" class="step" novalidate><div class="fld"><label for="email">Your work email</label><input id="email" type="email" autocomplete="email"><p class="hint">We’ll email you a code. No password.</p></div><button class="btn btn-primary" type="submit">Email me a code</button></form><form id="codeForm" class="step" hidden novalidate><div class="fld"><label for="code">Code from the email</label><input id="code" inputmode="numeric" autocomplete="one-time-code"><p class="hint" id="codeMsg"></p></div><button class="btn btn-primary" type="submit">Sign in</button></form><div id="buyStep" class="step" hidden><p id="buyMsg"></p><div class="row"><button class="btn btn-primary" type="button" id="pay">Pay $495</button><button class="btn" type="button" id="paidBtn">I’ve paid</button></div><p class="hint">Payment opens in a new tab, so your results stay here.</p></div><div id="sealStep" class="step" hidden><p id="sealMsg"></p><div class="fld"><label for="prev">Your last file for this strategy</label><input type="file" id="prev" accept=".html,.htm"><p class="hint" id="prevMsg">Optional. The new file will list what changed.</p></div><div class="row"><button class="btn btn-primary" type="button" id="sealBtn">Seal and save</button></div></div><div id="doneStep" class="step" hidden><p id="doneMsg"></p><div class="row"><button class="btn btn-primary" type="button" id="again">Save the file again</button><button class="btn" type="button" id="csv2">%CSV%</button></div></div><p id="who" class="hint" hidden><span id="whoMail"></span> <button type="button" class="linkish" id="out2">Use another email</button></p><p id="paidErr" class="hint no" role="alert" hidden></p></div>';
  var CHECK = '    <h2>Check a sealed file</h2><p>See if a file saved from this page has changed since it was sealed. The file stays on your computer.</p><div class="fld"><label for="chk">Sealed file</label><input type="file" id="chk" accept=".html,.htm"></div><p id="chkMsg" class="hint" role="status"></p>';
  function save(name, text, type) { var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([text], { type: type })); a.download = name; document.body.appendChild(a); a.click(); a.remove(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000); }
  function track(n) { try { if (root.va) root.va('event', { name: n }); } catch (_) {} }
  // One count per browser, with nothing in it.
  function countOnce() { try { if (localStorage.getItem('og-proof-counted')) return; localStorage.setItem('og-proof-counted', '1'); } catch (e) {} OGSeal.count(); }

  root.OGPaid = { save: save, track: track, mount: function (o) {
    var $ = function (id) { return document.getElementById(id); };
    o.box.innerHTML = '<div id="paid" class="box" hidden>' + BOX.replace('%FACTS%', o.facts).replace('%CSV%', o.csvLabel || 'Save the daily figures') + '</div>'; o.check.innerHTML = CHECK; o.check.hidden = true;
    var onSale=false, prev=null, sealed=null, STEPS=['signin','codeForm','buyStep','sealStep','doneStep'];
    function step(id){ $('steps').hidden=false; STEPS.forEach(function(s){ $(s).hidden=s!==id; }); $('paidErr').hidden=true; var m=OGAuth.currentEmail(); $('who').hidden=!m||id==='signin'||id==='codeForm'; $('whoMail').textContent=m?'Signed in as '+m+'.':''; }
    function oops(t){ $('paidErr').textContent=t||'Something went wrong. Please try again in a minute.'; $('paidErr').hidden=false; }
    function busy(b, f){ if(b.disabled) return; b.disabled=true; $('paidErr').hidden=true; return Promise.resolve().then(f).catch(function(e){ oops(e&&e.message); }).then(function(){ b.disabled=false; }); }
      function show(){ sealed=null; var s=o.state(); $('steps').hidden=true; o.free.hidden=onSale; $('paid').hidden=!onSale; $('getFile').hidden=!!s.sample; if(!s.sample) countOnce(); }
    function route(){                                                    // where is this person: signed out, not paid, or ready?
      var name0=o.state().strategy; if(!name0){ o.focusName(); throw new Error('Enter a strategy name and check again. The file and your purchase are tied to it.'); }
      return OGSeal.mine().then(function(r){
        if(r._status===401) return step('signin'); if(r._status!==200) throw new Error(r.error);
        return OGSeal.strategyKey(name0).then(function(k){
          var name='\u201c'+name0+'\u201d', own=r.purchases.filter(function(p){ return p.strategy===k; }).pop(), free=r.purchases.filter(function(p){ return !p.strategy; })[0];
          if(own){ step('sealStep'); $('sealMsg').textContent='Your purchase covers '+name+' until '+own.until+'.'; }
          else if(free){ step('sealStep'); $('sealMsg').textContent='Saving this file ties your purchase to '+name+', until '+free.until+'. You can\u2019t switch it to another strategy later.'; }
          else { step('buyStep'); $('buyMsg').textContent=r.purchases.length?'Your purchase covers a different strategy. '+name+' needs its own.':'This will cover '+name+' for 12 months.'; }
        });
      });
    }
    $('getFile').onclick=function(){ var b=this; busy(b, function(){ $('steps').hidden=false; return route(); }); };
    $('signin').addEventListener('submit', function(e){ e.preventDefault(); var v=$('email').value.trim(); busy(this.querySelector('button'), function(){ return OGAuth.sendLink(v).then(function(r){ step('codeForm'); $('codeMsg').textContent=r.code?'Sent to '+v+'. It can take a minute.':'Open the link we sent to '+v+', then come back to this tab.'; $('code').focus(); }, function(e){ throw new Error(e.message==='rate limit'?'Too many emails. Wait a few minutes and try again.':e.message); }); }); });
    $('codeForm').addEventListener('submit', function(e){ e.preventDefault(); busy(this.querySelector('button'), function(){ return OGAuth.verifyCode($('email').value.trim(), $('code').value).then(route, function(e){ throw new Error(e.refused?'That code didn\u2019t work. Check it, or ask for a new one.':'We couldn\u2019t sign you in just now. Please try again in a minute.'); }); }); });
    window.addEventListener('focus', function(){ if(o.state() && !$('codeForm').hidden && !$('steps').hidden && OGAuth.getSession()) busy($('codeForm').querySelector('button'), route); });   // signed in through the link, in another tab
    $('pay').onclick=function(){ var w=window.open('about:blank','_blank'); busy(this, function(){ return OGSeal.buy(o.page||'').then(function(r){ if(r._status!==200){ if(w) w.close(); throw new Error(r.error==='unauthenticated'?'Please sign in again.':r.error); } if(w) w.location=r.url; else location.href=r.url; }, function(e){ if(w) w.close(); throw e; }); }); };
    $('paidBtn').onclick=function(){ busy(this, function(){ return route().then(function(){ if(!$('buyStep').hidden) throw new Error('We can\u2019t see the payment yet. It can take a minute. Pay with the email you signed in with.'); }); }); };
    $('out2').onclick=function(){ OGAuth.signOut().then(function(){ step('signin'); }); };
    $('prev').onchange=function(){ var f=this.files[0], m=$('prevMsg'); prev=null; m.className='hint'; if(!f){ m.textContent='Optional. The new file will list what changed.'; return; } f.text().then(function(t){ prev=o.readPrevious(t); m.textContent='Read the file prepared '+prev.prepared+'.'; m.className='hint ok'; }).catch(function(e){ m.textContent=e.message; m.className='hint no'; }); };
    $('sealBtn').onclick=function(){ busy(this, function(){ var s=o.state(), name=s.base, daily=s.csv; return OGSeal.seal(o.report(prev), s.strategy).then(function(r){
      if(r._status===402) return route(); if(r._status!==200) throw new Error(r.error);
      sealed={html:r.html, name:name+'-sealed.html', daily:daily, csv:name+'-figures.csv'}; save(sealed.name, sealed.html, 'text/html'); step('doneStep'); $('doneMsg').textContent='Sealed '+r.seal.issued_at.slice(0,10)+' and saved. Keep it with the files you used. We don\u2019t have a copy.'; track('proof_sealed'); }); }); };
    $('again').onclick=function(){ save(sealed.name, sealed.html, 'text/html'); };
    $('csv2').onclick=function(){ save(sealed.csv, sealed.daily, 'text/csv'); };
    $('peek').onclick=function(){ save('example-support-file.html', o.example()+'<p class="m">Example only. A paid file ends with its dated seal here.</p></body></html>', 'text/html'); };
    $('chk').onchange=function(){ var f=this.files[0], m=$('chkMsg'); if(!f) return; m.className='hint'; m.textContent='Checking\u2026';
      f.text().then(function(t){ return OGSeal.check(t); }).then(function(r){ m.className='hint '+(r.ok?'ok':'no');
        m.textContent=r.ok?'This file has not changed since it was sealed on '+r.seal.issued_at.slice(0,10)+'. '+r.seal.scope:r.reason==='none'?'This file has no seal.':r.reason==='unknown'?'We have no record of this seal.':'This file is not the one that was sealed. Something in it has changed.'; }).catch(function(e){ m.className='hint no'; m.textContent=e.message; }); };
    OGSeal.offer().then(function(v){ onSale=v; o.check.hidden=!v; if(o.state()) show();
      var q=/[?&]paid=([01])/.exec(location.search); if(q&&v){ o.note.textContent=q[1]==='1'?'Payment received, thank you. If your results are open in another tab, go back to it and choose \u201cI\u2019ve paid\u201d. Otherwise, run the check here and choose \u201cSave a sealed file\u201d.':'No payment was taken. Your results are still open in the other tab.'; o.note.hidden=false; } });
    return { show: show };
  } };
})(window);
