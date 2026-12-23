// lib/schedule.js — Batch 77: when a report goes out, for the Reports tab (Admin › External notifications). Pure, unit-tested in
// test/schedule.test.mjs. The hub decides for real (server/lib/reportBuild.js isDue / nextRun); this only draws the same rule.
export const DOW = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];
const pad = (n) => String(n).padStart(2, '0');
// "08:00" ± minutes, wrapping round midnight
export function shiftTime(at, minutes) {
  const [h, m] = String(at || '08:00').split(':').map(Number);
  const t = (((h * 60 + m + minutes) % 1440) + 1440) % 1440;
  return pad(Math.floor(t / 60)) + ':' + pad(t % 60);
}
export const validTime = (at) => /^([01]\d|2[0-3]):[0-5]\d$/.test(String(at || ''));
// Does a report with settings s go out on this calendar day?
export function sendsOn(kind, s, day) {
  if (kind === 'daily') return true;
  if (kind === 'weekly') return DOW[day.getDay()] === String(s.weekday || 'MON').toUpperCase();
  return day.getDate() === Math.min(28, Math.max(1, Number(s.monthday) || 1));
}
// The next n send times after `now` (Date objects).
export function upcomingSends(kind, s, now, n = 3) {
  const [h, m] = String(validTime(s.at) ? s.at : '08:00').split(':').map(Number); const out = [];
  for (let i = 0; i < 120 && out.length < n; i++) {
    const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i, h, m);
    if (d > now && sendsOn(kind, s, d)) out.push(d);
  }
  return out;
}
// The days of the strip: `count` days from today, each { date, sends, today }.
export function stripDays(kind, s, now, count = 14) {
  return Array.from({ length: count }, (_, i) => { const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i); return { date: d, sends: sendsOn(kind, s, d), today: i === 0 }; });
}
