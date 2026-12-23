// services/intelligence.js — Batch 79: the inputs of the forecast (lib/forecast.js) and of the DBOps-itself checks (lib/dbopsChecks.js),
// read for services/alerts.js evaluateLive. Each part that cannot be read (a view not there yet, a query that fails) is reported as
// not evaluated, so the alert lifecycle HOLDS its alerts instead of resolving them on missing information.
// The forecast reads days of history, so it is cached for 15 minutes; the DBOps checks are cheap and read every round.
import * as intelRepo from '../db/repositories/intel.js';
import * as ntoRepo from '../db/repositories/nto.js';
import { listCollectors } from './collectorsConfig.js';
import { diskSeriesOf, fraSeriesOf } from '../lib/forecast.js';

const FORECAST_TTL_MS = 15 * 60000;
const quiet = (e) => /ORA-00942|ORA-00904|ORA-01031|ORA-04063/.test(String(e && e.message));
const warnOnce = new Set();
const warn = (what, e) => { if (quiet(e)) return; const k = what + String(e.message).slice(0, 60); if (warnOnce.has(k)) return; warnOnce.add(k); console.warn(`[alerts] ${what} skipped: ` + String(e.message).split(/\r?\n/)[0]); };

let fc = { at: 0, data: null };
export function _resetForecastCache() { fc = { at: 0, data: null }; }
// -> { ts, fra, disk, ok }  (ok = every part could be read; the forecast family counts as evaluated only then)
export async function forecastInputs(conn, now = Date.now()) {
  if (fc.data && now - fc.at < FORECAST_TTL_MS) return fc.data;
  const d = { ts: [], fra: {}, disk: {}, ok: true };
  try { d.ts = await intelRepo.capacityAll(conn); } catch (e) { warn('tablespace forecast', e); d.ok = false; }
  try { d.fra = fraSeriesOf(await intelRepo.fraDailyPeaks(conn)); } catch (e) { warn('FRA forecast', e); d.ok = false; }
  try { d.disk = diskSeriesOf(await intelRepo.diskDailyPeaks(conn)); } catch (e) { warn('filesystem forecast', e); d.ok = false; }
  fc = { at: now, data: d };
  return d;
}
// -> { collectors, space, last, dests, job, log, ok }  (ok = false when a part is missing: before migration 055 / 052)
export async function dbopsInputs(conn) {
  const d = { collectors: [], space: [], last: [], dests: new Map(), job: null, log: null, ok: true };
  try { d.collectors = await listCollectors(); } catch (e) { warn('collector check', e); d.ok = false; }
  try { d.space = await intelRepo.dbopsSpace(conn); } catch (e) { warn('DBOps space check', e); d.ok = false; }
  try { d.last = await ntoRepo.lastResults(conn); d.dests = new Map((await ntoRepo.destinations(conn)).map((x) => [x.id, x])); } catch (e) { warn('notification check', e); d.ok = false; }
  try { d.job = await intelRepo.maintJob(conn); } catch (e) { warn('clean-up job check', e); }   // the log below still tells
  try { d.log = await intelRepo.maintLog(conn); } catch (e) { warn('clean-up log check', e); if (!d.job) d.ok = false; }
  return d;
}
