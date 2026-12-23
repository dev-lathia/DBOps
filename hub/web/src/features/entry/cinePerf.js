// features/entry/cinePerf.js — Brand 2: the speed guard of the cinematic background. Pure (no React, no DOM), unit-tested.
// The background is heavy on its first paint (large blurs, screen blending, a fog texture), and on a slow office PC its endless
// motion could make the login page feel sticky. So each browser measures it once and remembers what it can afford:
//   full   the approved piece, moving (fog drifting, glow breathing, light pulses)
//   calm   the same picture, standing still (only the fade-in): for slow machines and for reduced motion
//   plain  no cinematic background at all (graphite + soft glow): the user's choice, or a machine that is far too slow
// Thresholds come from the speed test (references/brand/cine-speed-test.html); tune them here if the office PC says otherwise.
export const PERF_KEY = 'dbops_cine_perf';          // { level: 'calm' | 'plain', at: ms, why } — what this browser was measured at
export const BG_KEY = 'dbops_entry_bg';             // 'cine' | 'plain' — the user's own choice (login page, bottom right)
export const PERF_TTL = 30 * 24 * 3600 * 1000;      // measure again after 30 days (a new PC, a new browser)
export const LIMITS = {
  sampleMs: 2400,          // how long the moving background is watched (after its fade-in has started)
  skipFrames: 8,           // the first frames include the first paint: they are judged on their own
  calmMedianMs: 28,        // median frame slower than this (< ~36 fps) -> calm
  calmP90Ms: 50,           // or 1 frame in 10 slower than this (visible stutter) -> calm
  plainMedianMs: 70,       // even standing still it would be sluggish -> plain
  firstPaintCalmMs: 900,   // the first paint alone took this long -> calm next time
  firstPaintPlainMs: 2500, // ... this long -> plain next time
};

const pct = (sorted, p) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] : 0);

// frame intervals (ms between animation frames) -> { median, p90, slowShare, n }
export function frameStats(intervals) {
  const xs = (intervals || []).filter((x) => Number.isFinite(x) && x > 0).sort((a, b) => a - b);
  return { n: xs.length, median: pct(xs, 0.5), p90: pct(xs, 0.9), slowShare: xs.length ? xs.filter((x) => x > 34).length / xs.length : 0 };
}

// what the measurement says this browser can afford: 'full' | 'calm' | 'plain'
// (only for a page that stayed in front the whole time: a hidden tab gets almost no frames and its measurement is thrown away)
export function judge({ intervals, firstPaintMs }) {
  const L = LIMITS; const all = (intervals || []).filter((x) => Number.isFinite(x) && x > 0);
  const s = frameStats(all.slice(L.skipFrames));
  const span = all.reduce((a, x) => a + x, 0);
  if (span >= 1000 && all.length < span / 100) return { level: 'plain', stats: s, why: 'frames' };    // under 10 frames a second
  if (firstPaintMs >= L.firstPaintPlainMs || (s.n >= 10 && s.median >= L.plainMedianMs)) return { level: 'plain', stats: s, why: firstPaintMs >= L.firstPaintPlainMs ? 'first paint' : 'frames' };
  if (firstPaintMs >= L.firstPaintCalmMs) return { level: 'calm', stats: s, why: 'first paint' };
  if (s.n >= 10 && (s.median >= L.calmMedianMs || s.p90 >= L.calmP90Ms)) return { level: 'calm', stats: s, why: 'frames' };
  return { level: 'full', stats: s, why: '' };
}

// before anything is drawn: which background to use. saved = the parsed PERF_KEY value (or null), choice = BG_KEY.
export function decide({ choice, saved, reduced, cores, now = Date.now() }) {
  if (choice === 'plain') return 'plain';
  const fresh = saved && (saved.level === 'calm' || saved.level === 'plain') && now - (saved.at || 0) < PERF_TTL;
  if (fresh && saved.level === 'plain') return 'plain';
  if (reduced) return 'calm';
  if (fresh) return 'calm';
  if (cores && cores <= 2) return 'calm';
  return 'full';
}

// the levels only ever step down during a visit (never back up into motion on their own)
export const lower = (a, b) => (['full', 'calm', 'plain'].indexOf(a) >= ['full', 'calm', 'plain'].indexOf(b) ? a : b);
