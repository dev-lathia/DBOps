import { useState } from 'react';
import { Bot, Layers, RotateCcw, X } from 'lucide-react';
import { DEMO_SCENARIOS, getDemoScenario, setDemoScenario } from './mockFetch';
import { AskDevModal } from './AskDevModal';

export function DemoBar() {
  const [open, setOpen] = useState(false);
  const [askOpen, setAskOpen] = useState(false);
  const current = getDemoScenario();
  const active = DEMO_SCENARIOS.find((s) => s.id === current) || DEMO_SCENARIOS[0];

  return (
    <div style={{ position: 'fixed', right: 74, bottom: 16, zIndex: 95, fontFamily: "'Geist', 'Inter', system-ui, sans-serif" }}>
      {open && (
        <div
          style={{
            width: 310,
            marginBottom: 10,
            padding: 14,
            borderRadius: 14,
            background: 'rgba(15, 19, 24, 0.96)',
            border: '1px solid rgba(184, 242, 74, 0.28)',
            boxShadow: '0 18px 48px rgba(0,0,0,0.55)',
            backdropFilter: 'blur(12px)',
            color: '#ECEFF2',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
            <div>
              <div style={{ fontSize: 12, fontWeight: 600, color: '#B8F24A', letterSpacing: '0.02em' }}>DEMO SCENARIOS</div>
              <div style={{ fontSize: 11, color: '#8992A3' }}>Switch fleet state to preview different cases</div>
            </div>
            <button
              type="button"
              onClick={() => setOpen(false)}
              aria-label="Close scenario switcher"
              style={{ background: 'transparent', border: 0, color: '#8992A3', cursor: 'pointer', padding: 4 }}
            >
              <X size={14} />
            </button>
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {DEMO_SCENARIOS.map((s) => {
              const on = s.id === current;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => { setDemoScenario(s.id); window.location.reload(); }}
                  style={{
                    textAlign: 'left',
                    padding: '8px 10px',
                    borderRadius: 9,
                    cursor: 'pointer',
                    background: on ? 'rgba(184, 242, 74, 0.12)' : 'rgba(255,255,255,0.03)',
                    border: on ? '1px solid rgba(184, 242, 74, 0.5)' : '1px solid rgba(255,255,255,0.07)',
                    color: '#ECEFF2',
                  }}
                >
                  <div style={{ fontSize: 12, fontWeight: 600, color: on ? '#B8F24A' : '#ECEFF2' }}>{s.label}</div>
                  <div style={{ fontSize: 11, color: '#8992A3', marginTop: 2 }}>{s.desc}</div>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => { setDemoScenario('mixed'); window.location.reload(); }}
            style={{
              marginTop: 10,
              width: '100%',
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              gap: 6,
              padding: '6px 10px',
              borderRadius: 8,
              background: 'rgba(255,255,255,0.05)',
              border: '1px solid rgba(255,255,255,0.1)',
              color: '#A3ABB4',
              fontSize: 11,
              cursor: 'pointer',
            }}
          >
            <RotateCcw size={12} /> Reset Demo State
          </button>
        </div>
      )}
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <button
          type="button"
          onClick={() => { setOpen(false); setAskOpen(true); }}
          style={{
            display: 'inline-flex', alignItems: 'center', gap: 7, padding: '7px 12px', borderRadius: 999,
            background: 'rgba(15, 19, 24, 0.9)', border: '1px solid rgba(45, 212, 191, 0.4)',
            boxShadow: '0 8px 24px rgba(0,0,0,0.45)', backdropFilter: 'blur(8px)',
            color: '#ECEFF2', fontSize: 12, fontWeight: 500, cursor: 'pointer',
          }}
        >
          <Bot size={14} style={{ color: '#2DD4BF' }} />
          <span>Ask Dev <strong style={{ color: '#2DD4BF' }}>AI</strong></span>
        </button>
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          style={{
            display: 'inline-flex',
            alignItems: 'center',
            gap: 8,
            padding: '7px 12px',
            borderRadius: 999,
            background: 'rgba(15, 19, 24, 0.9)',
            border: '1px solid rgba(184, 242, 74, 0.35)',
            boxShadow: '0 8px 24px rgba(0,0,0,0.45)',
            backdropFilter: 'blur(8px)',
            color: '#ECEFF2',
            fontSize: 12,
            fontWeight: 500,
            cursor: 'pointer',
          }}
        >
          <Layers size={14} style={{ color: '#B8F24A' }} />
          <span>Demo: <strong style={{ color: '#B8F24A' }}>{active.label}</strong></span>
        </button>
      </div>
      <AskDevModal open={askOpen} onClose={() => setAskOpen(false)} />
    </div>
  );
}
