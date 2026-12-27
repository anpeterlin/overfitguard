/* What the forms of the six adviser tools share: which entries are the person's own, so that nothing they typed is replaced without asking,
 * and a warning before a page that holds their files is left. Loaded before the page's own script. */
(function (root) {
  'use strict';
  root.OGForm = { saved: function () {}, watch: function (f) {
    var W = { record: false, wiped: '' }, safe = false, all = function () { return Array.prototype.slice.call(f.elements); };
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
    root.OGForm.saved = function () { safe = true; };
    root.addEventListener('beforeunload', function (e) { if (!safe && all().some(function (x) { return x.type === 'file' && x.mine; })) { e.preventDefault(); e.returnValue = ''; } });
    return W;
  } };
})(window);
