// hooks/useTeam.js — Batch 80: team broadcasts for the shell (bell, banner, floating button). Reads GET /api/broadcasts every 30 s;
// a NEW message pops a toast once. seen / reply update at once (the answer is the fresh broadcast). Before migration 056: ready false.
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../lib/api';

export function useTeam(toast) {
  const [st, setSt] = useState({ ready: true, received: [], sent: [], unseen: 0, important: [], me: null, loaded: false });
  const known = useRef(null);
  const load = useCallback(async () => {
    try {
      const d = await api('/api/broadcasts');
      setSt({ ...d, loaded: true });
      const ids = new Set((d.received || []).map((x) => x.id));
      if (known.current) (d.received || []).filter((x) => !known.current.has(x.id) && !x.seen_at).slice(0, 2)
        .forEach((x) => toast && toast.info(`${x.level === 'IMPORTANT' ? 'Important message' : 'Message'} from ${x.sender}`));
      known.current = ids;
    } catch (_e) { /* keep what we had */ }
  }, [toast]);
  useEffect(() => { load(); const t = setInterval(load, 30000); return () => clearInterval(t); }, [load]);
  const seen = useCallback(async (id) => { await api(`/api/broadcasts/${id}/seen`, { method: 'POST', body: '{}' }); await load(); }, [load]);
  const reply = useCallback(async (id, text) => { const r = await api(`/api/broadcasts/${id}/reply`, { method: 'POST', body: JSON.stringify({ text }) }); await load(); return r; }, [load]);
  return { ...st, reload: load, seen, reply };
}
