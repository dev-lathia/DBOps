// Unit tests for the Batch 71 per-environment thresholds (config/alertThresholds.js). Run: node --test test/alerts/thresholdsEnv.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { defaultThresholds, envAllowed, envThresholds, validateEnvPatch, withEnvironments } from '../../config/alertThresholds.js';

const G = defaultThresholds();
test('an environment override replaces only its own keys', () => {
  const p = envThresholds(G, { ts_warn_pct: 80, ts_crit_pct: 90, stale_factor: 10, nope: 1 });
  assert.equal(p.ts_warn_pct, 80); assert.equal(p.ts_crit_pct, 90);
  assert.equal(p.stale_factor, G.stale_factor, 'telemetry stays global'); assert.equal(p.cpu_warn_pct, G.cpu_warn_pct);
});
test('a broken pair falls back to the global pair; out of range is ignored', () => {
  const p = envThresholds(G, { ts_warn_pct: 97 });       // 97 >= global critical 95
  assert.equal(p.ts_warn_pct, G.ts_warn_pct); assert.equal(p.ts_crit_pct, G.ts_crit_pct);
  assert.equal(envThresholds(G, { cpu_warn_pct: 5 }).cpu_warn_pct, G.cpu_warn_pct);
});
test('withEnvironments: forEnv and minOf, JSON unchanged', () => {
  const t = withEnvironments(G, { prod: { ts_warn_pct: 75 }, DEV: { ts_warn_pct: 90 } });
  assert.equal(t.forEnv('PROD').ts_warn_pct, 75); assert.equal(t.forEnv('dev').ts_warn_pct, 90); assert.equal(t.forEnv('TEST').ts_warn_pct, G.ts_warn_pct);
  assert.equal(t.minOf('ts_warn_pct'), 75);
  assert.deepEqual(JSON.parse(JSON.stringify(t)), G);
});
test('validateEnvPatch: ranges, global-only keys, pairs, reset', () => {
  assert.equal(validateEnvPatch({ ts_warn_pct: 80 }, G, {}).ok, true);
  assert.equal(validateEnvPatch({ resolve_after_min: 5 }, G, {}).ok, false);
  assert.equal(validateEnvPatch({ ts_warn_pct: 96 }, G, {}).ok, false);
  const r = validateEnvPatch({ ts_warn_pct: null }, G, { ts_warn_pct: 80 }); assert.equal(r.ok, true); assert.deepEqual(r.reset, ['ts_warn_pct']);
  assert.equal(envAllowed('ts_warn_pct'), true); assert.equal(envAllowed('stale_factor'), false);
});
