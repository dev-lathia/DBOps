// features/admin/AdminSettingsPage.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
// Batch 54: + the alert thresholds card (canEdit = manage.settings).
import { SectionCard } from '../../design/components/card';
import { AlertThresholdsCard } from './AlertThresholdsCard';
import { RetentionCard } from './RetentionCard';   // Batch 71
import { Select } from '../../design/components/forms';

export function AdminSettingsPage({ c, theme, setTheme, refreshInterval, setRefreshInterval, canEdit }) {
  return (<div className="flex flex-col gap-5"><SectionCard c={c} title="System settings"><div className="p-5 flex flex-col gap-4">
    <div className="flex items-center justify-between"><div><p className="text-sm">Default theme</p><p className="text-xs" style={{ color: c.textTertiary }}>Applies to this session — org-wide defaults land once backed by the database</p></div><Select value={theme} onChange={(e) => setTheme(e.target.value)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }}><option value="dark">Dark</option><option value="light">Light</option><option value="system">System</option></Select></div>
    <div className="flex items-center justify-between"><div><p className="text-sm">Auto-refresh</p><p className="text-xs" style={{ color: c.textTertiary }}>How often to refresh live data</p></div><Select value={refreshInterval} onChange={(e) => setRefreshInterval(e.target.value)} className="focusable text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, border: `1px solid ${c.hairline}`, color: c.textPrimary }}><option value="off">Off</option><option value="5">5s</option><option value="10">10s</option><option value="30">30s</option><option value="60">1m</option><option value="300">5m</option></Select></div>
  </div></SectionCard>
  <AlertThresholdsCard c={c} canEdit={!!canEdit} />
  <RetentionCard c={c} canEdit={!!canEdit} /></div>);
}
