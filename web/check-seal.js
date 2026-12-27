/* /check-seal: has a sealed file changed, and are the files that came with it the ones it describes? Everything is worked out here;
 * the only thing we ask our server for is the public record of that seal number. */
(function () {
  'use strict';
  var $ = function (id) { return document.getElementById(id); };
  function line(ok, name, text) { var p = document.createElement('p'), b = document.createElement('b'); p.className = 'box ' + (ok === null ? '' : ok ? 'good' : 'bad'); b.textContent = (ok === null ? '' : ok ? '\u2713 ' : '\u2717 ') + name + '. '; p.appendChild(b); p.appendChild(document.createTextNode(text)); $('results').appendChild(p); }
  var day = function (t) { return new Date(t).toLocaleString('en-US', { year: 'numeric', month: 'long', day: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }) + ' UTC'; };

  $('files').addEventListener('change', function () {
    var list = Array.prototype.slice.call(this.files); if (!list.length) return; $('results').textContent = ''; $('msg').className = 'hint'; $('msg').textContent = 'Checking\u2026';
    Promise.all(list.map(function (f) { return f.arrayBuffer().then(function (b) { var html = /\.html?$/i.test(f.name) ? new TextDecoder('utf-8', { ignoreBOM: true }).decode(b) : ''; return Promise.all([OGSeal.sha256(b), OGSeal.sha256(html)]).then(function (h) { return { name: f.name, sha: h[0], html: html, seal: html && OGSeal.open(html), exact: h[0] === h[1] }; }); }); })).then(function (all) {
      var sealed = all.filter(function (f) { return f.seal; }), rest = all.filter(function (f) { return !f.seal; });
      return Promise.all(sealed.map(function (f) { return OGSeal.check(f.html).then(function (r) {
        if (r.ok && !f.exact) r = { ok: false, reason: 'changed' };      // bytes that aren't text were swapped or added
        if (r.ok) line(true, f.name, 'It has not changed since it was sealed on ' + day(r.seal.issued_at) + '. Outside timestamp: ' + OGSeal.clock(r.timestamp_tsa) + '. ' + r.seal.scope);
        else line(false, f.name, r.reason === 'unknown' ? 'We have no record of this seal.' : r.reason === 'foreign' ? 'The seal is ours, but this file holds code, pictures or addresses that our tools never put in a file. What it shows can change after the seal, so don\u2019t rely on it. Ask for the file as our tool saved it.' : 'This is not the file that was sealed. Something in it has changed.');
        f.ok = r.ok;
      }); })).then(function () {
        rest.forEach(function (f) {
          var by = sealed.filter(function (s) { return s.ok && s.html.indexOf(f.sha) >= 0; })[0];
          if (by) line(true, f.name, 'It is exactly the file described in ' + by.name + '.');
          else line(sealed.length ? false : null, f.name, sealed.length ? 'The sealed record doesn\u2019t describe this file, or the file has changed.' : 'This file has no seal of its own. Add the sealed record that was saved with it (its name ends in -sealed.html).');
        });
        $('msg').textContent = '';
      });
    }).catch(function (e) { $('msg').className = 'hint no'; $('msg').textContent = e && e.name === 'Error' ? e.message : 'We could not read one of those files. Close it in other programs and add it again.'; });
  });
})();
