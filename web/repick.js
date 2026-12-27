/* Lets someone correct a file and add it again under the same name. A browser says nothing when the same file is chosen twice, so the
 * page would go on using the old one. Emptying the box before the picker opens makes every choice count; if nothing is chosen, the
 * file goes back in the box. Loaded by every page with a file box. */
document.addEventListener('click', function (e) {
  var i = e.target; if (!i || i.type !== 'file' || !i.files.length) return;
  var keep = new DataTransfer(); Array.prototype.forEach.call(i.files, function (f) { keep.items.add(f); }); i.value = ''; i.kept = keep.files;
}, true);
document.addEventListener('cancel', function (e) { var i = e.target; if (i && i.type === 'file' && i.kept && !i.files.length) i.files = i.kept; if (i) i.kept = null; }, true);
