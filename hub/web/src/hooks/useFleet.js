// hooks/useFleet.js — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';

export function useFleet(tick) {
  const [f, setF] = useState({ loading: true, error: null, data: null });
  const load = useCallback(() => {
    api('/api/overview').then((d) => setF({ loading: false, error: null, data: d })).catch((e) => setF((p) => ({ loading: false, error: e.message, data: p.data })));
  }, []);
  useEffect(() => { load(); }, [tick, load]);
  useEffect(() => { const t = setInterval(load, 20000); return () => clearInterval(t); }, [load]);   // health dots never go stale, even with auto-refresh off
  return f;
}
