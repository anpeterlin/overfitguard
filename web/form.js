/* What the forms of the six adviser tools share: which entries are the person's own, so that nothing they typed is replaced without asking,
 * and a warning before a page that holds their files is left, and errors shown at the field they are about. Loaded before the page's own script. */
(function (root) {
  'use strict';
  /** Ties each hint to the field above it, so that a screen reader reads them together. */
  function describe(box) {
    Array.prototype.forEach.call(box.querySelectorAll('.fld'), function (d) { var x = d.querySelector('input,select,textarea'); if (!x || !x.id) return; var ids = Array.prototype.filter.call(d.children, function (p) { return p.classList.contains('hint'); }).map(function (p, i) { return p.id = p.id || x.id + 'Hint' + (i || ''); }); if (ids.length) x.setAttribute('aria-describedby', ids.join(' ')); }); }
  /** Our own words, or `other` when the message is the browser's ("Failed to fetch", "The requested file could not be read"). */
  function plain(e, other) { return e && e.message && (e instanceof OGProof.ProofError || e.name === 'Error') ? e.message : other; }
  /** A "Remove this file" button under a file box. -> show(true or false) */
  function remover(input, removed) {
    var msg = document.getElementById(input.id + 'Msg'), b = document.createElement('button'), l = document.querySelector('label[for="' + input.id + '"]'); b.type = 'button'; b.className = 'linkish'; b.hidden = true; b.textContent = 'Remove this file'; b.setAttribute('aria-label', 'Remove this file: ' + (l ? l.textContent : ''));
    b.onclick = function () { b.hidden = true; input.value = ''; input.mine = false; removed(); input.focus(); }; msg.insertAdjacentElement('afterend', b); return function (on) { b.hidden = !on; }; }
  root.OGForm = { remover: remover, describe: describe, plain: plain, UNREAD: 'We could not read that file. Close it in other programs and add it again.', saved: function () {}, watch: function (f) {
    describe(f);
    var W = { record: false, wiped: '' }, safe = false, $err = document.getElementById('err'), all = function () { return Array.prototype.slice.call(f.elements); };
    // Only a person causes this event. What a script fills in (the example, a last record) doesn't.
    f.addEventListener('input', function (e) { e.target.mine = true; safe = false; }, true);
    /** What the person entered. files: true = their files too. */
    W.mine = function (files) { return all().filter(function (x) { return x.mine && (files || x.type !== 'file'); }); };
    W.forget = function () { all().forEach(function (x) { x.mine = false; }); W.record = false; };
    /** Asks before the example takes the place of their work. */
    W.example = function () { if ((W.mine(true).length || W.record) && !root.confirm('The example replaces what you entered and the files you added. Show it?')) return false; W.forget(); W.tell(null); return true; };
    /** Puts back the starting values ({id: value}) in the fields the person hasn't changed. */
    W.blank = function (start) { Object.keys(start).forEach(function (k) { var x = document.getElementById(k); if (x && !x.mine) x.value = start[k]; }); };
    /** Says under a file box that the example's settings are gone. */
    W.tell = function (id) {
      var old = document.getElementById('wiped'); if (old) old.remove(); if (!id) return; var p = document.createElement('p'); p.id = 'wiped'; p.className = 'hint'; p.setAttribute('role', 'status'); document.getElementById(id + 'Msg').insertAdjacentElement('afterend', p);
      p.textContent = W.mine().length ? 'We cleared the example\u2019s settings and kept what you typed. Check the form before you go on.' : 'We cleared the example\u2019s settings. Enter your own.'; };
    var at = null, note = null;
    function clean() { if (!at) return; at.removeAttribute('aria-invalid'); var d = (at.getAttribute('aria-describedby') || '').split(' ').filter(function (k) { return k && k !== 'fieldErr'; }).join(' '); if (d) at.setAttribute('aria-describedby', d); else at.removeAttribute('aria-describedby'); note.remove(); at = note = null; }
    /** Shows an error by the button, and at the field it is about, which gets the focus. No text = no error. */
    W.fail = function (text, x) {
      clean(); $err.textContent = text || ''; $err.hidden = !text; if (!text || !x || !f.contains(x)) return; if (x.tagName === 'BUTTON') return x.focus(); at = x; note = document.createElement('p'); note.id = 'fieldErr'; note.className = 'hint no'; note.textContent = text; (x.closest('.tw') || x).insertAdjacentElement('afterend', note);
      x.setAttribute('aria-invalid', 'true'); x.setAttribute('aria-describedby', 'fieldErr ' + (x.getAttribute('aria-describedby') || '')); var d = x.closest('details'); if (d) d.open = true; x.focus({ preventScroll: true }); (x.closest('.fld') || x).scrollIntoView({ block: 'center' }); };
    /** The question left open in a file's panel, or the file box itself. */
    W.ask = function (id) { var p = document.getElementById(id + 'Map'), q = p && !p.hidden && p.querySelector('.ask select, select.ask'); return q || document.getElementById(id); };
    f.addEventListener('input', function (e) { if (e.target === at) clean(); });
    root.OGForm.saved = function () { safe = true; };
    root.addEventListener('beforeunload', function (e) { if (!safe && all().some(function (x) { return x.type === 'file' && x.mine; })) { e.preventDefault(); e.returnValue = ''; } });
    return W;
  } };
})(window);
