// web/test/schedule.test.mjs — Batch 77: the report send schedule drawn on the Reports tab. Run from hub/web: node --test test/schedule.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const dst = join(mkdtempSync(join(tmpdir(), 'dbops-b77-')), 'schedule.mjs'); copyFileSync(fileURLToPath(new URL('../src/lib/schedule.js', import.meta.url)), dst);
const { shiftTime, upcomingSends, stripDays, validTime } = await import(pathToFileURL(dst).href);
const NOW = new Date(2026, 11, 2, 9, 0);   // Wed 2 Dec 2026 09:00
test('time steps wrap round midnight', () => {
  assert.equal(shiftTime('08:00', 15), '08:15'); assert.equal(shiftTime('23:50', 15), '00:05'); assert.equal(shiftTime('00:00', -15), '23:45');
  assert.equal(validTime('8:00'), false); assert.equal(validTime('08:00'), true);
});
test('next sends follow the same rule as the hub', () => {
  assert.equal(upcomingSends('daily', { at: '08:00' }, NOW, 1)[0].getDate(), 3);          // 08:00 today has passed
  assert.equal(upcomingSends('daily', { at: '10:00' }, NOW, 1)[0].getDate(), 2);
  const w = upcomingSends('weekly', { at: '08:00', weekday: 'MON' }, NOW, 2); assert.deepEqual(w.map((d) => d.getDate()), [7, 14]);
  const m = upcomingSends('monthly', { at: '08:00', monthday: 1 }, NOW, 2); assert.deepEqual(m.map((d) => [d.getMonth(), d.getDate()]), [[0, 1], [1, 1]]);
  assert.equal(stripDays('weekly', { weekday: 'MON' }, NOW, 14).filter((d) => d.sends).length, 2);
});
