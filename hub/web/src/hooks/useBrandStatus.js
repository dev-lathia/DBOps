// hooks/useBrandStatus.js — Brand 1: the logo tells you, from another tab, that something needs you.
//   * the tab icon: brand gradient -> amber while a warning is open -> red with a stop square while a critical is open;
//   * the tab title: "(2) Overview · DBOps" (open critical + warning alerts, the sidebar's Alerts count);
//   * an installed DBOps (PWA): the same count as the app badge (navigator.setAppBadge), since its icon cannot be recoloured live.
// It only reads counts the app already has (fleet.counts.alerts); nothing new is fetched.
import { useEffect } from 'react';
import { faviconSvg } from '../design/brandArt';
import { brandTone, openCount, titleWithCount } from '../lib/brandStatus';

export { brandTone, openCount, titleWithCount };

function setIcon(tone) {
  if (typeof document === 'undefined') return;
  let link = document.querySelector('link[rel="icon"][data-dbops]');
  if (!link) {
    // our own link, added last so it wins over the static <link rel="icon"> tags in index.html
    link = document.createElement('link'); link.rel = 'icon'; link.type = 'image/svg+xml'; link.setAttribute('data-dbops', '1');
    document.head.appendChild(link);
  }
  link.href = tone === 'brand' ? '/favicon.svg' : 'data:image/svg+xml,' + encodeURIComponent(faviconSvg(tone));
}
function setBadge(n) {
  try {
    if (typeof navigator === 'undefined') return;
    if (n > 0 && navigator.setAppBadge) navigator.setAppBadge(n).catch(() => {});
    else if (navigator.clearAppBadge) navigator.clearAppBadge().catch(() => {});
  } catch (_e) { /* not supported: nothing to do */ }
}

export function useBrandStatus(crit, warn) {
  const tone = brandTone(crit, warn); const count = openCount(crit, warn);
  useEffect(() => { setIcon(tone); }, [tone]);
  useEffect(() => { setBadge(count); }, [count]);
  useEffect(() => () => { setIcon('brand'); setBadge(0); }, []);   // signed out / left the app: back to the plain icon, no badge
  return { tone, count };
}
