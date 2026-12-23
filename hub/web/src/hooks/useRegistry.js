// hooks/useRegistry.js — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { useEffect, useState } from 'react';
import { api } from '../lib/api';

export function useRegistry() {
  const [servers, setServers] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [demo, setDemo] = useState(false);
  async function load() {
    setLoading(true); setErr(null);
    try {
      const d = await api('/api/registry/servers');
      if (d.servers && d.servers.length > 0) { setServers(d.servers); setDemo(false); }
      else { setServers([]); setDemo(false); setErr('Registry is empty — add a server.'); }
    } catch (e) { setDemo(false); setErr(e.message); }   // Brand 3: a failed reload (e.g. the hub is lost) keeps what is on screen; the open page stays open
    setLoading(false);
  }
  useEffect(() => { load(); }, []);
  return { servers, loading, err, reload: load, demo };
}
