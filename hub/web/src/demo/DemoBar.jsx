import { useState } from 'react';
import { Bot, Compass, Database, Layers, Megaphone, Plus, X } from 'lucide-react';
import { DEMO_SCENARIOS, getDemoEngine, getDemoScenario, setDemoEngine, setDemoScenario } from './mockFetch';
import { AskDevModal } from './AskDevModal';
import { RoadmapPreviewModal, useDemoTheme } from './RoadmapPreviewModal';

export function DemoBar() {
  const t = useDemoTheme();
  const [open, setOpen] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [roadOpen, setRoadOpen] = useState(false);

  const engine = getDemoEngine();
  const current = getDemoScenario();
  const active = DEMO_SCENARIOS.find((s) => s.id === current) || DEMO_SCENARIOS[0];

  const switchEngine = (eng) => {
    setDemoEngine(eng);
    window.location.href = (typeof import.meta !== 'undefined' && import.meta.env && import.meta.env.BASE_URL) || '/';
  };

  return (
    <div style={{ position: 'fixed', right: 20, bottom: 20, zIndex: 95, fontFamily: "'Geist', 'Inter', system-ui, sans-serif" }}>
      {open && (
        <div style={{ width: 320, marginBottom: 10, padding: 14, borderRadius: 16, background: t.bg, border: `1px solid ${t.border}`, boxShadow: '0 18px 48px rgba(0,0,0,0.28)', color: t.text }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <span style={{ fontSize: 12, fontWeight: 600, color: t.sub }}>Quick Actions & Demo Controls</span>
            <button type="button" onClick={() => setOpen(false)} style={{ background: 'transparent', border: 0, color: t.muted, cursor: 'pointer', padding: 2 }}><X size={14} /></button>
          </div>

          {/* Primary Actions: Tell the team + Ask Dev AI */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 12 }}>
            <button type="button" onClick={() => { setOpen(false); window.dispatchEvent(new CustomEvent('dbops:tell')); }} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '9px 10px', borderRadius: 10, background: t.surface, border: `1px solid ${t.border}`, color: t.text, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
              <Megaphone size={14} style={{ color: t.accent }} /> Tell the team
            </button>
            <button type="button" onClick={() => { setOpen(false); setAskOpen(true); }} style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '9px 10px', borderRadius: 10, background: t.accentBg, border: `1px solid ${t.accentBorder}`, color: t.accent, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
              <Bot size={14} /> Ask Dev AI
            </button>
          </div>

          {/* Engine Switch: Oracle vs MySQL (DBOps 5.0) */}
          <div style={{ marginBottom: 12 }}>
            <div style={{ fontSize: 11, color: t.muted, marginBottom: 5, display: 'flex', alignItems: 'center', gap: 5 }}>
              <Database size={11} /> Engine Mode (keeps large Oracle & MySQL fleets separate)
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 4, padding: 3, borderRadius: 9, background: t.surface, border: `1px solid ${t.border}` }}>
              {[['oracle', 'Oracle + ATP'], ['mysql', 'MySQL (v5.0)']].map(([id, lbl]) => {
                const on = engine === id;
                return (
                  <button key={id} type="button" onClick={() => switchEngine(id)} style={{ padding: '6px 8px', borderRadius: 7, border: 0, fontSize: 11.5, fontWeight: on ? 600 : 500, cursor: 'pointer', background: on ? t.accentBg : 'transparent', color: on ? t.accent : t.sub }}>
                    {lbl}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Scenarios (when Oracle is active) */}
          {engine === 'oracle' && (
            <div style={{ marginBottom: 10 }}>
              <div style={{ fontSize: 11, color: t.muted, marginBottom: 5, display: 'flex', alignItems: 'center', gap: 5 }}>
                <Layers size={11} /> Oracle Fleet Scenario
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {DEMO_SCENARIOS.map((s) => {
                  const on = s.id === current;
                  return (
                    <button key={s.id} type="button" onClick={() => { setDemoScenario(s.id); window.location.reload(); }} style={{ textAlign: 'left', padding: '6px 9px', borderRadius: 8, cursor: 'pointer', background: on ? t.accentBg : t.surface, border: `1px solid ${on ? t.accentBorder : t.border}`, color: t.text }}>
                      <div style={{ fontSize: 11.5, fontWeight: 600, color: on ? t.accent : t.text }}>{s.label}</div>
                      <div style={{ fontSize: 10.5, color: t.muted }}>{s.desc}</div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          <button type="button" onClick={() => { setOpen(false); setRoadOpen(true); }} style={{ width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 6, padding: '8px 10px', borderRadius: 9, background: t.surface, border: `1px solid ${t.border}`, color: t.text, fontSize: 11.5, fontWeight: 500, cursor: 'pointer' }}>
            <Compass size={13} style={{ color: t.accent }} /> Preview Future Phases (Perf, Fleet, SQL, ETL)
          </button>
        </div>
      )}

      {/* Single Unified Floating Action Button */}
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        style={{
          display: 'inline-flex', alignItems: 'center', gap: 8, padding: '9px 14px', borderRadius: 999,
          background: t.bg, border: `1px solid ${t.accentBorder}`, boxShadow: '0 8px 24px rgba(0,0,0,0.22)',
          color: t.text, fontSize: 12.5, fontWeight: 600, cursor: 'pointer',
        }}
      >
        {open ? <X size={15} style={{ color: t.accent }} /> : <Plus size={15} style={{ color: t.accent }} />}
        <span>{engine === 'mysql' ? 'MySQL Preview' : active.label}</span>
        <span style={{ fontSize: 10.5, padding: '2px 7px', borderRadius: 999, background: t.accentBg, color: t.accent }}>Team · AI</span>
      </button>

      <AskDevModal open={askOpen} onClose={() => setAskOpen(false)} />
      <RoadmapPreviewModal open={roadOpen} onClose={() => setRoadOpen(false)} />
    </div>
  );
}
