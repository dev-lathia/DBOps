// lib/cron.js — moved verbatim from OpsDashboard.jsx (Batch 43, code reform D1a). Only `export` was added.
// Crontab parsing and the human-readable schedule.

// ---------------- cron helpers (ported from the old live page, with fixes) ----------------
export const CRON_DOW = ['Sun','Mon','Tue','Wed','Thu','Fri','Sat'];
export const CRON_MON = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
export const CRON_MACROS = { '@reboot': 'At system reboot', '@yearly': 'Once a year (Jan 1, 00:00)', '@annually': 'Once a year (Jan 1, 00:00)', '@monthly': 'Monthly (1st, 00:00)', '@weekly': 'Weekly (Sun 00:00)', '@daily': 'Daily at 00:00', '@midnight': 'Daily at 00:00', '@hourly': 'Hourly (at minute 0)' };
export const cronTime = (h, m) => `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
export const CRON_NAME_DOW = ['SUN','MON','TUE','WED','THU','FRI','SAT'];
export const CRON_NAME_MON = ['JAN','FEB','MAR','APR','MAY','JUN','JUL','AUG','SEP','OCT','NOV','DEC'];
export function cronNum(tok, names, offset) {
  const u = String(tok).toUpperCase();
  const i = names ? names.indexOf(u.slice(0, 3)) : -1;
  return i >= 0 ? i + offset : parseInt(tok, 10);
}
// Expand one field into the list of values it matches. min..max inclusive; dow 7 == 0.
export function cronExpand(field, min, max, names, offset, isDow) {
  const out = new Set();
  for (const part of String(field).split(',')) {
    let step = 1, body = part;
    const sl = part.indexOf('/');
    if (sl > -1) { body = part.slice(0, sl); step = parseInt(part.slice(sl + 1), 10) || 1; }
    let lo, hi;
    if (body === '*' || body === '') { lo = min; hi = max; }
    else if (body.includes('-')) { const [a, b] = body.split('-'); lo = cronNum(a, names, offset); hi = cronNum(b, names, offset); }
    else { lo = cronNum(body, names, offset); hi = sl > -1 ? max : lo; }
    if (Number.isNaN(lo) || Number.isNaN(hi)) throw new Error('bad field');
    for (let n = lo; n <= hi; n += step) out.add(isDow ? n % 7 : n);
  }
  return [...out].sort((a, b) => a - b);
}
export function cronRanges(nums) {
  if (!nums.length) return '';
  const ch = []; let s = nums[0], p = nums[0];
  for (let i = 1; i < nums.length; i++) { if (nums[i] === p + 1) p = nums[i]; else { ch.push([s, p]); s = p = nums[i]; } }
  ch.push([s, p]);
  return ch.map(([a, b]) => (a === b ? String(a) : `${a}-${b}`)).join(', ');
}
export const cronStep = (f) => { const m = String(f).match(/^\*\/(\d+)$/); return m ? +m[1] : null; };
// [min, hour, dom, mon, dow] (strings) or a single '@macro' -> plain English
export function cronHuman(fields) {
  if (fields.length === 1) return CRON_MACROS[fields[0].toLowerCase()] || fields[0];
  const [min, hour, dom, mon, dow] = fields;
  const mins = cronExpand(min, 0, 59), hours = cronExpand(hour, 0, 23);
  const doms = cronExpand(dom, 1, 31), mons = cronExpand(mon, 1, 12, CRON_NAME_MON, 1), dows = cronExpand(dow, 0, 7, CRON_NAME_DOW, 0, true);
  const allM = mins.length === 60, allH = hours.length === 24;
  const times = hours.flatMap((h) => mins.map((m) => cronTime(h, m)));
  const hstep = cronStep(hour), mstep = cronStep(min);
  let time;
  if (allM && allH) time = 'Every minute';
  else if (allM) time = hstep ? `Every minute, every ${hstep} hours` : `Every minute during hour ${cronRanges(hours)}`;
  else if (allH) {
    if (mstep) time = mstep >= 60 ? `Every ${Math.round(mstep / 60)} hours` : `Every ${mstep} minute${mstep > 1 ? 's' : ''}`;
    else time = `At minute ${cronRanges(mins)} of every hour`;
  } else if (hstep && mins.length === 1) time = `At minute ${mins[0]} every ${hstep} hours`;
  else time = times.length === 1 ? `At ${times[0]}` : `At ${times.slice(0, 6).join(', ')}${times.length > 6 ? ` (+${times.length - 6} more)` : ''}`;
  const q = [];
  if (dows.length !== 7) q.push('on ' + dows.map((n) => CRON_DOW[n]).join(', '));
  if (dom !== '*') q.push(`on day ${cronRanges(doms)} of the month`);
  if (mon !== '*') q.push('in ' + mons.map((n) => CRON_MON[n - 1]).join(', '));
  return (time + (q.length ? ' ' + q.join(' ') : '')).trim();
}
// One crontab line -> {kind:'job'|'other', enabled, fields, cmd, target} (target = canonical text sent to the agent)
export const CRON_TOK = /^(\*|[0-9A-Za-z]+(-[0-9A-Za-z]+)?)(\/\d+)?(,(\*|[0-9A-Za-z]+(-[0-9A-Za-z]+)?)(\/\d+)?)*$/;
export function cronParse(entry) {
  const raw = String(entry.line || '').trim();
  const enabled = entry.enabled !== false;
  const parts = raw.split(/\s+/);
  if (parts[0] && parts[0].startsWith('@') && CRON_MACROS[parts[0].toLowerCase()] && parts.length >= 2)
    return { kind: 'job', enabled, fields: [parts[0]], cmd: parts.slice(1).join(' '), target: raw };
  if (parts.length >= 6 && parts.slice(0, 5).every((f) => CRON_TOK.test(f) && /[0-9*A-Za-z]/.test(f))) {
    // a field list must contain a digit/star/day-name; the command should look like a path
    const cmd = parts.slice(5).join(' ');
    if (enabled || cmd.includes('/')) return { kind: 'job', enabled, fields: parts.slice(0, 5), cmd, target: parts.slice(0, 5).join(' ') + ' ' + cmd };
  }
  return { kind: 'other', enabled, raw };
}
