import { useEffect, useState } from 'react';
import { Compass, Layers, X } from 'lucide-react';
import { DEMO_SCENARIOS, getDemoEngine, getDemoScenario, setDemoScenario } from './mockFetch';
import { AskDevModal } from './AskDevModal';
import { DemoTour, isTourCompleted } from './DemoTour';
import { useDemoTheme } from './RoadmapPreviewModal';

export function DemoBar() {
  const t = useDemoTheme();
  const [open, setOpen] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const [tourOpen, setTourOpen] = useState(() => !isTourCompleted());

  useEffect(() => {
    const onAsk = () => setAskOpen(true);
    window.addEventListener('dbops:ask-dev', onAsk);
    return () => window.removeEventListener('dbops:ask-dev', onAsk);
  }, []);

  const engine = getDemoEngine();
  const current = getDemoScenario();
  const active = DEMO_SCENARIOS.find((s) => s.id === current) || DEMO_SCENARIOS[0];

  return (
    <>
      <div style={{ position: 'fixed', right: 92, bottom: 24, zIndex: 39, display: 'flex', alignItems: 'center', gap: 8, fontFamily: "'Geist', 'Inter', system-ui, sans-serif" }}>
        <button
          type="button"
          onClick={() => { setOpen(false); setTourOpen(true); }}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 6, padding: '8px 12px', borderRadius: 999,
            background: t.bg, border: `1px solid ${t.accentBorder}`, boxShadow: '0 6px 20px rgba(0,0,0,0.18)',
            color: t.accent, fontSize: 12, fontWeight: 600, cursor: 'pointer',
          }}
        >
          <Compass size={13} />
          <span>Demo Guide</span>
        </button>
        {engine === 'oracle' && (
          <div data-tour="demo-scenario" style={{ position: 'relative' }}>
            {open && (
              <div style={{ position: 'absolute', right: 0, bottom: '100%', width: 290, marginBottom: 10, padding: 12, borderRadius: 14, background: t.bg, border: `1px solid ${t.border}`, boxShadow: '0 18px 48px rgba(0,0,0,0.28)', color: t.text }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                  <span style={{ fontSize: 11.5, fontWeight: 600, color: t.sub }}>Oracle Fleet Scenario</span>
                  <button type="button" onClick={() => setOpen(false)} style={{ background: 'transparent', border: 0, color: t.muted, cursor: 'pointer', padding: 2 }}><X size={14} /></button>
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
                  {DEMO_SCENARIOS.map((s) => {
                    const on = s.id === current;
                    return (
                      <button key={s.id} type="button" onClick={() => { setDemoScenario(s.id); window.location.reload(); }} style={{ textAlign: 'left', padding: '7px 10px', borderRadius: 8, cursor: 'pointer', background: on ? t.accentBg : t.surface, border: `1px solid ${on ? t.accentBorder : t.border}`, color: t.text }}>
                        <div style={{ fontSize: 12, fontWeight: 600, color: on ? t.accent : t.text }}>{s.label}</div>
                        <div style={{ fontSize: 10.5, color: t.muted }}>{s.desc}</div>
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
            <button
              type="button"
              onClick={() => setOpen((v) => !v)}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 7, padding: '8px 13px', borderRadius: 999,
                background: t.bg, border: `1px solid ${t.border}`, boxShadow: '0 6px 20px rgba(0,0,0,0.18)',
                color: t.text, fontSize: 12, fontWeight: 500, cursor: 'pointer',
              }}
            >
              <Layers size={13} style={{ color: t.accent }} />
              <span>Scenario: <strong style={{ color: t.accent }}>{active.label}</strong></span>
            </button>
          </div>
        )}
      </div>
      <AskDevModal open={askOpen} onClose={() => setAskOpen(false)} />
      <DemoTour open={tourOpen} onClose={() => setTourOpen(false)} />
    </>
  );
}
