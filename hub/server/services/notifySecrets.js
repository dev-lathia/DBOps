// services/notifySecrets.js — Batch 76: where the webhook addresses live. A Google Chat webhook URL carries its own key, so it is a
// secret: it is NOT stored in the database (NTF_DESTINATIONS keeps only a masked form for display) and never logged or sent back
// to the browser. The hub keeps it in one file:
//   <DBOPS_NOTIFY_HOME or hub/_notify>/destinations.json   (dir 0700, file 0600; AES-256-GCM sealed when DBOPS_SECRET_KEY is set,
//                                                           the same key and format as the ATP credentials)
// { "<destination id>": { "url": "...", "header_value": "..." } }
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HERE } from '../paths.js';

const HOME = process.env.DBOPS_NOTIFY_HOME || path.resolve(HERE, '..', '_notify');   // hub project tree; git-ignored like _atp
const FILE = path.join(HOME, 'destinations.json');
const key = () => { const s = process.env.DBOPS_SECRET_KEY; return s ? crypto.scryptSync(s, 'dbops-notify-v1', 32) : null; };
function seal(obj) {
  const k = key(); if (!k) return JSON.stringify({ v: 1, enc: false, data: obj });
  const iv = crypto.randomBytes(12); const c = crypto.createCipheriv('aes-256-gcm', k, iv);
  const ct = Buffer.concat([c.update(JSON.stringify(obj), 'utf8'), c.final()]);
  return JSON.stringify({ v: 1, enc: true, iv: iv.toString('base64'), tag: c.getAuthTag().toString('base64'), data: ct.toString('base64') });
}
function open(text) {
  const j = JSON.parse(text); if (!j.enc) return j.data || {};
  const k = key(); if (!k) throw new Error('the notification secrets are encrypted but DBOPS_SECRET_KEY is not set on the hub');
  const d = crypto.createDecipheriv('aes-256-gcm', k, Buffer.from(j.iv, 'base64')); d.setAuthTag(Buffer.from(j.tag, 'base64'));
  return JSON.parse(Buffer.concat([d.update(Buffer.from(j.data, 'base64')), d.final()]).toString('utf8'));
}
function readAll() { if (!fs.existsSync(FILE)) return {}; return open(fs.readFileSync(FILE, 'utf8')); }
function writeAll(obj) {
  fs.mkdirSync(HOME, { recursive: true, mode: 0o700 }); try { fs.chmodSync(HOME, 0o700); } catch (_) { /* ignore */ }
  const tmp = FILE + '.tmp'; fs.writeFileSync(tmp, seal(obj), { mode: 0o600 }); fs.chmodSync(tmp, 0o600); fs.renameSync(tmp, FILE);
}
export function getSecret(id) { const all = readAll(); return all[String(id)] || null; }
export function setSecret(id, patch) { const all = readAll(); all[String(id)] = { ...(all[String(id)] || {}), ...patch }; writeAll(all); }
export function deleteSecret(id) { const all = readAll(); if (all[String(id)]) { delete all[String(id)]; writeAll(all); } }
export const SECRETS_FILE = FILE;
