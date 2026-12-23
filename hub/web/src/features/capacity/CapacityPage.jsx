// features/capacity/CapacityPage.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { RefreshMark } from '../../design/components/motion';
import { Bar1, EmptyState } from '../../design/components/core';
import { useEffect, useState } from 'react';
import { api } from '../../lib/api';
import { SectionCard } from '../../design/components/card';

// ===========================================================================
// PHASE 5 UI — Capacity planning (live) + full audit log (live)
// Both pull from the live hub (Phase 5 backend). Demo-data-free by design.
// ===========================================================================
// Color-code "time to full" + growth for a predicted_full_date.
export function capacityTone(c, predictedFullDate, growthPctPerDay) {
  if (!predictedFullDate || !growthPctPerDay || growthPctPerDay <= 0) {
    return { color: c.textTertiary, label: '—' };
  }
  const days = Math.ceil((new Date(predictedFullDate) - new Date()) / 86400000);
  if (days <= 0) return { color: c.crit, label: 'full now' };
  if (days <= 14) return { color: c.crit, label: days + 'd' };
  if (days <= 60) return { color: c.warn, label: days + 'd' };
  return { color: c.ok, label: days + 'd' };
}
// Capacity table body — shared by the fleet CapacityPage and the per-DB CapacityTab.
// `rows` is the /api/capacity/tablespaces response shape.
export function CapacityTable({ c, rows, showDb = false, onNavigateDb }) {
  return (
    <table className="w-full text-sm">
      <thead><tr style={{ color: c.textTertiary }} className="text-xs">
        {showDb && <th className="text-left px-5 py-2">Database</th>}
        <th className="text-left px-5 py-2">Tablespace</th>
        <th className="text-left px-5 py-2" style={{ width: 180 }}>Used %</th>
        <th className="text-right px-5 py-2">Free (GB)</th>
        <th className="text-right px-5 py-2">Growth %/day</th>
        <th className="text-right px-5 py-2">Full in</th>
        <th className="text-right px-5 py-2">Predicted full</th>
      </tr></thead>
      <tbody>
        {rows.map((t) => {
          const usedGb = t.free_gb != null ? t.free_gb.toFixed(1) : null;
          const growth = t.growth_pct_per_day;
          const tone = capacityTone(c, t.predicted_full_date, growth);
          const insufficient = t.history_days != null && t.history_days < 7;
          const rowKey = (showDb ? t.database_id + '|' : '') + t.tablespace_name;
          return (
            <tr key={rowKey} className="row-hover transition-colors duration-150"
               style={{ borderTop: `1px solid ${c.hairline}`, cursor: (showDb && onNavigateDb) ? 'pointer' : 'default' }}
               onClick={showDb && onNavigateDb ? () => onNavigateDb(t.database_id) : undefined}>
              {showDb && (<td className="px-5 py-2.5 mono" style={{ color: c.textSecondary }}>{t.database_id}</td>)}
              <td className="px-5 py-2.5 mono">{t.tablespace_name}</td>
              <td className="px-5 py-2.5">
                {t.used_pct != null ? (
                  <div className="flex items-center gap-2"><span className="mono text-xs w-9">{t.used_pct}%</span><Bar1 pct={t.used_pct} c={c} /></div>
                ) : <span style={{ color: c.textTertiary }}>—</span>}
              </td>
              <td className="px-5 py-2.5 text-right mono" style={{ color: c.textSecondary }}>{usedGb ?? '—'}</td>
              <td className="px-5 py-2.5 text-right mono" style={{ color: c.textSecondary }}>{growth != null ? (growth > 0 ? '+' : '') + growth.toFixed(3) : '—'}</td>
              <td className="px-5 py-2.5 text-right">
                {insufficient ? (
                  <span className="text-xs mono" title={"Only " + t.history_days + " of 7 days of history — prediction unavailable"} style={{ color: c.textTertiary }}>{t.history_days}/7d hist.</span>
                ) : (
                  <span className="text-xs mono" style={{ color: tone.color, fontWeight: 500 }}>{tone.label}</span>
                )}
              </td>
              <td className="px-5 py-2.5 text-right mono" style={{ color: tone.color }}>{t.predicted_full_date || '—'}</td>
            </tr>
          );
        })}
      </tbody>
    </table>
  );
}
// ---- CapacityPage: fleet-wide tablespace capacity (top-level rail page) ----
export function CapacityPage({ c, servers, onNavigate }) {
  const [rows, setRows] = useState(null);
  const [err, setErr] = useState(null);

  function load() {
    setErr(null);
    api('/api/capacity/tablespaces').then((d) => setRows(d.tablespaces || [])).catch((e) => { setRows([]); setErr(e.message); });
  }
  useEffect(() => { load(); }, []);

  const filling = (rows || []).filter((t) => t.growth_pct_per_day != null && t.growth_pct_per_day > 0).length;
  const pendingHist = (rows || []).filter((t) => t.history_days != null && t.history_days < 7).length;
  const dbCount = new Set((rows || []).map((t) => t.database_id)).size;

  function navDb(dbId) {
    for (const s of servers) for (const d of (s.databases || [])) {
      if (d.id === dbId) { onNavigate('db-' + d.id, 'tablespaces'); return; }
    }
  }

  return (
    <div className="flex flex-col gap-5">
      <SectionCard c={c}>
        <div className="p-5 flex items-center justify-between">
          <div className="flex gap-8">
            {[
              { label: 'Databases', value: dbCount },
              { label: 'Tablespaces', value: (rows || []).length },
              { label: 'Filling (growth > 0)', value: filling },
              { label: 'Awaiting 7d history', value: pendingHist },
            ].map((s) => (
              <div key={s.label}>
                <p className="text-xs mono" style={{ color: c.textTertiary }}>{s.label}</p>
                <p className="text-lg font-medium mono mt-0.5">{s.value}</p>
              </div>
            ))}
          </div>
          <button onClick={load} className="focusable flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md transition-colors duration-150" style={{ backgroundColor: c.raised, color: c.textSecondary }} title="Refresh">
            <RefreshMark size={13} /> Refresh
          </button>
        </div>
        <p className="px-5 pb-3 text-xs" style={{ color: c.textTertiary }}>
          Growth + predicted-full come from the 14-day REGR_SLOPE over MET_TABLESPACE_RAW.
          A tablespace shows "N/7d hist." until it has a week of telemetry, after which a
          growth rate + predicted-full-date appear.
        </p>
      </SectionCard>

      <SectionCard c={c} title="Fleet tablespace capacity">
        {rows === null ? (
          <div className="p-20 text-center text-sm" style={{ color: c.textTertiary }}>Loading capacity…</div>
        ) : rows.length === 0 ? (
          <EmptyState c={c} title="No tablespace capacity data" subtitle="Telemetry will populate this once the agents report tablespace metrics (and the nightly rollup MV refreshes)." />
        ) : err ? (
          <div className="p-20 text-center text-sm" style={{ color: c.crit }}>{err}</div>
        ) : (
          <CapacityTable c={c} rows={rows} showDb onNavigateDb={navDb} />
        )}
      </SectionCard>
    </div>
  );
}
