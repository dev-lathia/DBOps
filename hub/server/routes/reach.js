// routes/reach.js — Batch 82: the public page of the reachability test (services/reachTest.js).
//   GET|HEAD /reach/<token>   "You reached DBOps" + Confirm     POST /reach/<token>   confirmed
// Public on purpose (the question is whether the link opens at all); the one-off token is the only key, nothing about DBOps is shown,
// the page is never cached or indexed and runs no script.
import { NOT_HANDLED } from './notHandled.js';
import { visit } from '../services/reachTest.js';
import { page } from '../lib/reachTest.js';

const HEADERS = { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer',
  'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY', 'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'" };
export async function reachRoutes({ req, res, pathname, sess0 }) {
  const m = /^\/reach\/([^/]{1,64})$/.exec(pathname);
  if (!m) return NOT_HANDLED;
  if (!['GET', 'HEAD', 'POST'].includes(req.method)) { res.writeHead(405, { Allow: 'GET, HEAD, POST' }); res.end(); return true; }
  const state = visit(m[1], req, req.method === 'POST' ? 'confirm' : 'open', !!sess0);
  res.writeHead(state === 'gone' ? 404 : 200, HEADERS);
  res.end(req.method === 'HEAD' ? undefined : page(state));
  return true;
}
