// features/reports/ReportPage.jsx — Batch 77 (feature plan 1.5, DD1): /reports — the daily / weekly / monthly report, live.
// Every report email's button lands here (/reports?kind=weekly). Anyone signed in may open it; the hub builds it for the
// environments that person may see, and the chips narrow it further. The report is the same HTML as the email (one engine,
// lib/reportBuild.js on the hub), shown in a sandboxed frame; "Print" prints just the report (the monthly one fits a page).
import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api';
import { fmtSince } from '../../lib/format';
import { SectionCard } from '../../design/components/card';
import { ChoiceChips, Segmented } from '../../design/components/forms';
import { envHue } from '../../design/tokens';
import { CalendarDays, CalendarRange, Printer, RefreshCw, Sunrise } from 'lucide-react';

const KINDS = [['daily', 'Daily', { icon: Sunrise }], ['weekly', 'Weekly', { icon: CalendarDays }], ['monthly', 'Monthly', { icon: CalendarRange }]];
const kindFromUrl = () => { try { const k = new URLSearchParams(window.location.search).get('kind'); return KINDS.some(([x]) => x === k) ? k : 'daily'; } catch (_) { return 'daily'; } };

export function ReportPage({ c }) {
  const [kind, setKind] = useState(kindFromUrl); const [envs, setEnvs] = useState([]);
  const [r, setR] = useState(null); const [err, setErr] = useState(''); const [busy, setBusy] = useState(false); const [h, setH] = useState(900);
  const frame = useRef(null);
  const load = useCallback(() => {
    setBusy(true);
    api('/api/reports/' + kind + (envs.length ? '?envs=' + encodeURIComponent(envs.join(',')) : '')).then((x) => { setR(x); setErr(''); }).catch((e) => setErr(e.message)).finally(() => setBusy(false));
  }, [kind, envs]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => { try { const u = new URL(window.location.href); u.searchParams.set('kind', kind); window.history.replaceState(window.history.state, '', u.pathname + u.search); } catch (_) { /* ignore */ } }, [kind]);
  // the frame grows to the report's height, so the page scrolls as one
  const fit = () => { try { const doc = frame.current && frame.current.contentDocument; if (doc && doc.body) setH(Math.max(400, doc.documentElement.scrollHeight + 8)); } catch (_) { /* ignore */ } };
  const print = () => { try { frame.current.contentWindow.focus(); frame.current.contentWindow.print(); } catch (_) { window.print(); } };
  return (
    <div className="flex flex-col gap-4">
      <div className="flex items-center gap-3 flex-wrap">
        <Segmented c={c} ariaLabel="Report" value={kind} onChange={setKind} options={KINDS} />
        {r && r.environments && r.environments.length > 1 && <ChoiceChips c={c} ariaLabel="Environments" anyLabel="All I can see" value={envs} onChange={setEnvs} options={r.environments.map((e) => [e, e, { dot: envHue(c, e) }])} />}
        <span className="flex-1" />
        {r && <span className="text-[11px]" style={{ color: c.textTertiary }}>built {fmtSince(r.generated)}</span>}
        <button type="button" onClick={load} disabled={busy} className="focusable text-xs px-3 py-1.5 rounded-md inline-flex items-center gap-1.5" style={{ backgroundColor: c.raised, color: c.textSecondary }}><RefreshCw size={12} className={busy ? 'spin' : ''} />Refresh</button>
        <button type="button" onClick={print} disabled={!r} className="focusable text-xs px-3 py-1.5 rounded-md inline-flex items-center gap-1.5" style={{ backgroundColor: c.raised, color: c.textSecondary }}><Printer size={12} />Print</button>
      </div>
      {err ? <SectionCard c={c} title="Report"><p className="p-5 text-xs" style={{ color: c.crit }}>{err}</p></SectionCard>
        : !r ? <SectionCard c={c} title="Report"><p className="p-5 text-xs" style={{ color: c.textTertiary }}>Building the report from the data as it is now…</p></SectionCard> : (<>
          {r.gaps && r.gaps.length ? <p className="text-[11px]" style={{ color: c.warn }}>Left out because it could not be read: {r.gaps.join(', ')}.</p> : null}
          <div className="rounded-2xl overflow-hidden" style={{ backgroundColor: '#E9ECE6', border: `1px solid ${c.hairline}`, opacity: busy ? 0.6 : 1, transition: 'opacity var(--dur-2) var(--ease-out)' }}>
            <iframe ref={frame} title={r.subject} sandbox="allow-same-origin allow-modals allow-popups allow-popups-to-escape-sandbox" srcDoc={r.html.replace('<head>', '<head><base target="_blank">')} onLoad={fit}
              style={{ width: '100%', height: h, border: 0, display: 'block' }} />
          </div>
        </>)}
    </div>);
}
