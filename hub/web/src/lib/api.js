// lib/api.js — moved verbatim from OpsDashboard.jsx (Batch 43, code reform D1a). Only `export` was added.
// The one fetch wrapper, plus queueing an action and summarising its result.

export async function api(path, opts) {
  const r = await fetch(path, { credentials: 'include', headers: { 'Content-Type': 'application/json' }, ...opts });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error || d.msg || `HTTP ${r.status}`);
  return d;
}
// ---- action runner: trigger a named action, then poll the job until it finishes ----
// Every action is a named, catalogued job (RBAC + env-scope + audit enforced by the hub;
// the agent re-validates). Returns the final job {status, finished, output}.
export async function runAction(body, timeoutMs = 90000) {
  const r = await api('/api/actions/trigger', { method: 'POST', body: JSON.stringify(body) });
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    await new Promise((res) => setTimeout(res, 1000));
    const j = await api('/api/actions/job?id=' + r.job_id);
    if (j.finished) return j;
  }
  return { status: 'PENDING', finished: false, output: null };
}
export function actionSummary(j) {
  if (!j) return '';
  if (j.status === 'COMPLETED') return 'Done.';
  if (!j.finished) return 'Still running on the agent — check the audit log for the result.';
  const first = String(j.output || '').trim().split('\n').filter(Boolean).pop() || '';
  return j.status + (first ? ': ' + first : '');
}
