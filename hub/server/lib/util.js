// lib/util.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// Small pure helpers: hashing, number checks, clipping, sleep, HTTP errors.
import crypto from 'node:crypto';

// ---- crypto helpers ----
// 32+ bytes of CSPRNG material, returned as a hex string (raw secret, shown once).
export function randomSecret(bytes = 32) { return crypto.randomBytes(bytes).toString('hex'); }
// Fast, deterministic, unsalted hash for machine secrets. NEVER scrypt (see header).
export function sha256hex(value) { return crypto.createHash('sha256').update(String(value)).digest('hex'); }
// Constant-time compare of two hex hashes (defense against timing on the hash itself).
export function safeHexEqual(a, b) {
  const ab = Buffer.from(String(a), 'hex');
  const bb = Buffer.from(String(b), 'hex');
  if (ab.length !== bb.length || ab.length === 0) return false;
  return crypto.timingSafeEqual(ab, bb);
}
export function isPct(v) { return typeof v === 'number' && isFinite(v) && v >= 0 && v <= 100; }
export function isNum(v) { return typeof v === 'number' && isFinite(v); }
export function badPayload(field) { return Object.assign(new Error('invalid field: ' + field), { status: 400 }); }
// ===========================================================================
// 3b. ingestDbTelemetry(payload)
//    Phase 2: DB-level telemetry (instance status + tablespaces). Separate
//    endpoint from OS telemetry. Same auth pattern (SHA-256 credential against
//    AGT_CREDENTIALS), plus a DB-level identity-binding rule: EVERY database_id
//    in the payload must be a REG_DATABASES row belonging to the authenticated
//    server_id, or the WHOLE payload is rejected (400). Single transaction,
//    all-or-nothing. Every upsert is a MERGE (no select-then-update/insert).
// ===========================================================================
export function isDbPct(v) { return v == null || (typeof v === 'number' && isFinite(v) && v >= 0 && v <= 100); }
export function round1(v) { return v == null ? null : Math.round(v * 10) / 10; }
export const clip = (v, n) => (v == null ? null : String(v).slice(0, n));
export function hoursAgo(h) { return h < 1 ? `${Math.max(1, Math.round(h * 60))} min` : h < 48 ? `${Math.round(h)} h` : `${Math.round(h / 24)} days`; }
                               // last result instantly instead of re-running the live query. Manual Refresh sends fresh=1 (bypasses this cache),
                               // so a manual refresh is always current. (3s cap guarded an old bug where refresh used the cache.)
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const httpErr = (m, status) => Object.assign(new Error(m), { status });
export const strOrNull = (v, n) => (typeof v === 'string' && v.trim() ? v.trim().slice(0, n) : null);
