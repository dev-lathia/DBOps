// features/alerts/alertMenu.js — Batch 83: an alert's right-click menu (Alerts page, Overview). The items run the SAME calls as the
// alert panel's buttons (POST /api/alerts/:id/<ack|unack|assign|snooze|unsnooze>); Runbook / What fixed it? open the alert's panel
// on that part (handed to the Alerts page). After a change the Alerts page reloads at once (ALERTS_CHANGED).
import { api } from '../../lib/api';
import { alertItems } from '../../lib/menuModel';
import { handoff } from '../../hooks/useHandoff';

export const ALERTS_CHANGED = 'dbops-alerts-changed';
const DONE = { ack: "Marked: you're on it", unack: 'No longer on it', assign: 'Assigned to you', snooze: 'Snoozed', unsnooze: 'Un-snoozed' };

// a = the alert row; x = { act, can, toast } from the menu; onOpen(a) = what a click on the row does
export function alertMenu(a, x, onOpen) {
  const { act, can, toast } = x;
  const alertAct = {
    open: (r, tab) => {
      if (r.id != null && tab) { handoff('dbops.alert', { id: r.id, tab }); act.go('alerts'); return; }
      if (onOpen) onOpen(r); else if (r.id != null) { handoff('dbops.alert', { id: r.id, tab: null }); act.go('alerts'); }
    },
    post: async (r, action, body) => {
      try {
        await api('/api/alerts/' + r.id + '/' + action, { method: 'POST', body: JSON.stringify(body || {}) });
        if (toast) toast.ok(DONE[action] || 'Saved');
        try { window.dispatchEvent(new Event(ALERTS_CHANGED)); } catch (_e) { /* old browser */ }
      } catch (e) { if (toast) toast.err(e.message); }
    },
  };
  return alertItems(a, act, alertAct, can || {});
}
