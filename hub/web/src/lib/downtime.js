// lib/downtime.js — Batch 75: pure helpers for the Downtime tab (no React; tested on its own).
// Batch 75: the SLA figure — downtime inside confirmed planned windows (or marked "this was planned") left out.
// Computed from the logged events shown here (the newest ones the read returns) and the planned windows.
export function unplannedMinutes(hist, windows, days, now = Date.now()) {
  const from = now - days * 86400000; let total = 0, planned = 0;
  const occ = []; for (const w of windows || []) if (w.status !== 'TENTATIVE') for (const o of w.occurrences || []) occ.push([new Date(o.start).getTime(), new Date(o.end).getTime()]);
  for (const h of hist || []) {
    const s = h.shutdown_time ? new Date(String(h.shutdown_time).replace(' ', 'T')).getTime() : NaN, e = h.startup_time ? new Date(String(h.startup_time).replace(' ', 'T')).getTime() : NaN;
    const m = Number(h.downtime_min); if (!(m > 0) || isNaN(s) || s < from) continue;
    total += m;
    const end = isNaN(e) ? s + m * 60000 : e; let inside = 0;
    for (const [a, b] of occ) inside += Math.max(0, Math.min(b, end) - Math.max(a, s));
    if (inside * 2 >= Math.max(60000, end - s)) planned += m;
  }
  return { total, planned, unplanned: total - planned };
}
