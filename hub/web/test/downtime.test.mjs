// web/test/downtime.test.mjs — Batch 75: the "unplanned only (SLA)" figure on the Downtime tab. Run from hub/web: node --test test/downtime.test.mjs
// Copies src/lib/downtime.js to a temp .mjs so Node loads it without the Vite resolver.
import test from 'node:test';
import assert from 'node:assert/strict';
import { copyFileSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const src = process.env.DOWNTIME_JS || fileURLToPath(new URL('../src/lib/downtime.js', import.meta.url));
const dst = join(mkdtempSync(join(tmpdir(), 'dbops-b75-')), 'downtime.mjs'); copyFileSync(src, dst);
const { unplannedMinutes } = await import(pathToFileURL(dst).href);
const now = Date.parse('2026-12-02T12:00:00');
const hist = [
  { shutdown_time: '2026-12-01 02:00:00', startup_time: '2026-12-01 03:00:00', downtime_min: 60 },   // inside a confirmed window
  { shutdown_time: '2026-11-20 10:00:00', startup_time: '2026-11-20 10:30:00', downtime_min: 30 },   // unplanned
  { shutdown_time: '2026-11-25 02:00:00', startup_time: '2026-11-25 02:20:00', downtime_min: 20 },   // only a tentative window: unplanned
  { shutdown_time: '2025-01-01 00:00:00', startup_time: '2025-01-01 01:00:00', downtime_min: 60 },   // older than 12 months
];
const w = [{ status: 'CONFIRMED', occurrences: [{ start: '2026-12-01T01:30:00', end: '2026-12-01T04:00:00' }] },
           { status: 'TENTATIVE', occurrences: [{ start: '2026-11-25T01:00:00', end: '2026-11-25T04:00:00' }] }];
test('downtime inside a confirmed window counts as planned; tentative does not', () => assert.deepEqual(unplannedMinutes(hist, w, 30, now), { total: 110, planned: 60, unplanned: 50 }));
test('no windows: everything is unplanned; old events left out', () => assert.deepEqual(unplannedMinutes(hist, [], 365, now), { total: 110, planned: 0, unplanned: 110 }));
test('nothing logged', () => assert.deepEqual(unplannedMinutes([], w, 30, now), { total: 0, planned: 0, unplanned: 0 }));
