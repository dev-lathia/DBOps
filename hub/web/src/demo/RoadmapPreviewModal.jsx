import { useState } from 'react';
import { Activity, Clock, Code2, FolderTree, GitMerge, Layers, Play, Terminal, X } from 'lucide-react';

export function useDemoTheme() {
  let pref = 'dark';
  try { pref = localStorage.getItem('dbops_theme_override') || 'dark'; } catch {}
  const light = pref === 'light' || (pref === 'system' && typeof window !== 'undefined' && !window.matchMedia('(prefers-color-scheme: dark)').matches);
  return light
    ? {
        light: true,
        bg: '#FFFFFF',
        surface: '#F6F7F5',
        raised: '#ECEEE9',
        border: '#D7DBD2',
        text: '#14181E',
        sub: '#4E5761',
        muted: '#737D87',
        accent: '#3F7D00',
        accentBg: 'rgba(63, 125, 0, 0.10)',
        accentBorder: 'rgba(63, 125, 0, 0.30)',
        codeBg: '#161B22',
        codeText: '#B8F24A',
      }
    : {
        light: false,
        bg: '#11161C',
        surface: '#161C24',
        raised: 'rgba(255,255,255,0.05)',
        border: 'rgba(255,255,255,0.10)',
        text: '#ECEFF2',
        sub: '#A3ABB4',
        muted: '#6B747E',
        accent: '#B8F24A',
        accentBg: 'rgba(184, 242, 74, 0.12)',
        accentBorder: 'rgba(184, 242, 74, 0.35)',
        codeBg: '#0B0E13',
        codeText: '#B8F24A',
      };
}

const TABS = [
  { id: 'perf', label: 'Performance', icon: Activity },
  { id: 'fleet', label: 'Fleet Rollup', icon: Layers },
  { id: 'tools', label: 'SQL & Files', icon: Terminal },
  { id: 'scripts', label: 'Scripts & Schedules', icon: Clock },
  { id: 'etl', label: 'Pentaho & GoldenGate', icon: GitMerge },
];

export function RoadmapPreviewModal({ open, onClose }) {
  const [tab, setTab] = useState('perf');
  const t = useDemoTheme();
  if (!open) return null;

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 120, background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(5px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, fontFamily: "'Geist', 'Inter', system-ui, sans-serif" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: '100%', maxWidth: 740, borderRadius: 16, background: t.bg, border: `1px solid ${t.border}`, boxShadow: '0 24px 64px rgba(0,0,0,0.35)', color: t.text, overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 18px', borderBottom: `1px solid ${t.border}` }}>
          <div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <span style={{ fontSize: 15, fontWeight: 600 }}>Upcoming Capabilities — Roadmap Preview</span>
              <span style={{ fontSize: 10, padding: '2px 8px', borderRadius: 999, background: t.accentBg, color: t.accent, fontWeight: 600 }}>DBOps 3.8 – 5.0</span>
            </div>
            <div style={{ fontSize: 12, color: t.sub, marginTop: 2 }}>Design previews from the DBOps Feature Plan (Performance, Fleet, Big Tools, Scripts, ETL/Replication)</div>
          </div>
          <button type="button" onClick={onClose} style={{ background: 'transparent', border: 0, color: t.sub, cursor: 'pointer', padding: 4 }}><X size={16} /></button>
        </div>

        <div style={{ display: 'flex', gap: 6, padding: '10px 18px', borderBottom: `1px solid ${t.border}`, flexWrap: 'wrap', background: t.surface }}>
          {TABS.map((x) => {
            const Icon = x.icon;
            const on = tab === x.id;
            return (
              <button key={x.id} type="button" onClick={() => setTab(x.id)} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 11px', borderRadius: 8, fontSize: 12, fontWeight: on ? 600 : 500, cursor: 'pointer', background: on ? t.accentBg : 'transparent', border: `1px solid ${on ? t.accentBorder : 'transparent'}`, color: on ? t.accent : t.sub }}>
                <Icon size={13} /> {x.label}
              </button>
            );
          })}
        </div>

        <div style={{ padding: 18, maxHeight: 390, overflowY: 'auto', fontSize: 13 }}>
          {tab === 'perf' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontWeight: 600 }}>Phase 4 — ASH / AWR Wait-Event & Top SQL Diagnostics</div>
              <p style={{ margin: 0, color: t.sub }}>Correlates CPU, User I/O, Concurrency, and Commit wait classes over 15-min and 24-hour windows, plus period-over-period SQL plan comparison.</p>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 10 }}>
                {[['Top Wait Class', 'User I/O (44%)'], ['Top SQL ID', '7x9k2m1p8q3z'], ['Buffer Hit Ratio', '99.4%']].map(([k, v]) => (
                  <div key={k} style={{ padding: 10, borderRadius: 10, background: t.surface, border: `1px solid ${t.border}` }}>
                    <div style={{ fontSize: 11, color: t.muted }}>{k}</div>
                    <div style={{ fontSize: 14, fontWeight: 600, marginTop: 4, fontFamily: 'monospace' }}>{v}</div>
                  </div>
                ))}
              </div>
            </div>
          )}
          {tab === 'fleet' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontWeight: 600 }}>Phase 6 — Fleet Rollup & Patch / RU Matrix</div>
              <p style={{ margin: 0, color: t.sub }}>Side-by-side comparison across 50+ Oracle databases and 100+ MySQL instances: Release Update (RU) levels, backup SLA compliance, and capacity runway.</p>
              <div style={{ padding: 12, borderRadius: 10, background: t.surface, border: `1px solid ${t.border}`, fontFamily: 'monospace', fontSize: 12 }}>
                <div>PROD · Oracle 19.22 RU · Backup SLA: 100% · Capacity: 92d</div>
                <div style={{ marginTop: 4 }}>TEST · Oracle 26.1 AI  · Backup SLA: 100% · Capacity: 12d (Warn)</div>
                <div style={{ marginTop: 4 }}>PROD · MySQL 8.4.3    · Replica Lag: 12s · Capacity: 140d</div>
              </div>
            </div>
          )}
          {tab === 'tools' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontWeight: 600 }}>Phase 8 — Big Tools: Gated SQL Console & Scoped File Explorer</div>
              <p style={{ margin: 0, color: t.sub }}>SELECT-by-default SQL console with per-environment PROD acknowledgements, allow/blocklists, and a scoped file browser with atomic backup-on-edit and full audit trails.</p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div style={{ padding: 10, borderRadius: 10, background: t.surface, border: `1px solid ${t.border}` }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12 }}><Code2 size={13} /> SQL Console</div>
                  <pre style={{ margin: '8px 0 0', padding: 8, borderRadius: 8, background: t.codeBg, color: t.codeText, fontSize: 11 }}>SELECT name, open_mode FROM v$pdbs;</pre>
                </div>
                <div style={{ padding: 10, borderRadius: 10, background: t.surface, border: `1px solid ${t.border}` }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 600, fontSize: 12 }}><FolderTree size={13} /> File Explorer (Scoped)</div>
                  <div style={{ marginTop: 8, fontFamily: 'monospace', fontSize: 11, color: t.sub }}>/u01/app/oracle/diag/rdbms/.../trace/alert_PRODDB1.log</div>
                </div>
              </div>
            </div>
          )}
          {tab === 'scripts' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontWeight: 600 }}>Phase 7 — Parameterized Scripts & Scheduled Queries</div>
              <p style={{ margin: 0, color: t.sub }}>Allowlisted script execution across server groups with version history, TEST/DEV job scheduling, and automated CSV/HTML email delivery.</p>
              <div style={{ padding: 10, borderRadius: 10, background: t.surface, border: `1px solid ${t.border}`, display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <div>
                  <div style={{ fontWeight: 600, fontSize: 12 }}>nightly_tablespace_audit.py</div>
                  <div style={{ fontSize: 11, color: t.muted }}>Cron: 0 6 * * * · Scope: PROD, TEST · Audited</div>
                </div>
                <span style={{ display: 'inline-flex', alignItems: 'center', gap: 4, fontSize: 11, padding: '4px 10px', borderRadius: 999, background: t.accentBg, color: t.accent, fontWeight: 600 }}><Play size={11} /> Allowlisted</span>
              </div>
            </div>
          )}
          {tab === 'etl' && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
              <div style={{ fontWeight: 600 }}>Future — Pentaho ETL & Oracle GoldenGate Replication</div>
              <p style={{ margin: 0, color: t.sub }}>Unified pipeline visibility for Pentaho batch jobs and GoldenGate Extract / Pump / Replicat lag, checkpoint status, and abend alerts.</p>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
                <div style={{ padding: 10, borderRadius: 10, background: t.surface, border: `1px solid ${t.border}` }}>
                  <div style={{ fontSize: 11, color: t.muted }}>GoldenGate Extract EXT_ORD</div>
                  <div style={{ fontSize: 13, fontWeight: 600, marginTop: 4 }}>RUNNING · Lag 0.4s</div>
                </div>
                <div style={{ padding: 10, borderRadius: 10, background: t.surface, border: `1px solid ${t.border}` }}>
                  <div style={{ fontSize: 11, color: t.muted }}>Pentaho Job: DW_NIGHTLY_LOAD</div>
                  <div style={{ fontSize: 13, fontWeight: 600, marginTop: 4 }}>COMPLETED · 18m 42s</div>
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
