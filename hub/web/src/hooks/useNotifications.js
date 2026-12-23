// hooks/useNotifications.js — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';

export function useNotifications(toast) {
  const [st, setSt] = useState({ items: [], unread: 0, lastSeen: 0, ready: true });
  const lastId = useRef(null);
  const load = useCallback(async () => {
    try {
      const d = await api('/api/notifications?limit=60');
      setSt(d);
      const top = d.items.length ? d.items[0].id : 0;
      if (lastId.current != null) {            // after the first load, a NEW event also pops a toast (max 3 at once)
        d.items.filter((x) => x.id > lastId.current && x.id > d.lastSeen).slice(0, 3).reverse()
          .forEach((x) => toast[x.severity === 'crit' ? 'err' : x.severity === 'ok' ? 'ok' : 'info'](x.title));
      }
      lastId.current = Math.max(lastId.current || 0, top);
    } catch (_e) { /* keep what we had */ }
  }, [toast]);
  useEffect(() => { load(); const t = setInterval(load, 15000); return () => clearInterval(t); }, [load]);
  const markRead = useCallback(async () => { try { await api('/api/notifications/read', { method: 'POST', body: '{}' }); await load(); } catch (_e) { /* ignore */ } }, [load]);
  return { ...st, reload: load, markRead };
}
