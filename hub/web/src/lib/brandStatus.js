// lib/brandStatus.js — Brand 1: the pure rules behind the logo's status tone (no React, no DOM). Used by hooks/useBrandStatus.js.
// Unit tests: web/test/brand.test.mjs.
export const brandTone = (crit, warn) => (Number(crit) > 0 ? 'crit' : Number(warn) > 0 ? 'warn' : 'brand');
export const openCount = (crit, warn) => Math.max(0, Number(crit) || 0) + Math.max(0, Number(warn) || 0);
// "(2) Overview · DBOps"; nothing added when nothing is open; capped at 99+
export const titleWithCount = (title, n) => (n > 0 ? '(' + (n > 99 ? '99+' : n) + ') ' : '') + title;
