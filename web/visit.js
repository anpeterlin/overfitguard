/* Counts this page view: the page, the site it came from (or ?from=name in a link we sent), and whether it starts a visit. Nothing about you. */
(function () {
  'use strict';
  try {
    if (navigator.webdriver || !navigator.sendBeacon || localStorage.getItem('og-owner')) return;
    var first = !sessionStorage.getItem('og-visit'); sessionStorage.setItem('og-visit', '1');
    var from = /[?&]from=([a-z0-9.-]{3,40})(&|$)/i.exec(location.search), host = ''; try { host = document.referrer ? new URL(document.referrer).hostname : ''; } catch (e) {}
    navigator.sendBeacon('/api/visit', new Blob([JSON.stringify({ page: location.pathname, source: first ? (from ? from[1] : host) : '', first: first })], { type: 'application/json' }));
  } catch (e) {}
})();
