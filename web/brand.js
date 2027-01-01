/* Which of our two sites is this page on? The address decides. Obeloro's pages load this before the scripts they share with
 * OverfitGuard; where it isn't loaded, those scripts speak for OverfitGuard. */
(function (root) {
  'use strict';
  if (!/(^|[.-])obeloro([.-]|$)/.test(root.location.hostname || '')) return;
  root.OGBrand = { name: 'Obeloro', site: 'obeloro.com', plan: 'obeloro', product: 'Obeloro toolkit',
    /** A finished file says which site made it. */
    file: function (html) { return html.replace(/Made with OverfitGuard, overfitguard\.com\/([a-z-]+)<\/p>/, 'Made with Obeloro, obeloro.com/$1</p>'); } };
})(window);
