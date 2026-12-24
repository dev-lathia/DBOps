import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, Bot, Compass, Database, GitMerge, Layers, Server, ShieldAlert, Sparkles, X } from 'lucide-react';
import { useDemoTheme } from './RoadmapPreviewModal';

const TOUR_KEY = 'dbops_demo_tour_done';

export const TOUR_STEPS = [
  {
    id: 'welcome',
    selector: null,
    badge: 'Interactive Demo Guide',
    icon: Sparkles,
    title: 'Welcome to DBOps (v3.7.0)',
    body: 'This guided tour walks you through every major capability in DBOps—from multi-engine Oracle & MySQL fleet monitoring to live ETL pipelines, server file tools, and AskDev AI.',
    hint: 'Use Next / Back or arrow keys anytime. You can replay this guide from the Demo Guide button at the bottom right.',
  },
  {
    id: 'fleet-strip',
    selector: '[data-tour="fleet-strip"]',
    badge: 'Real-Time Pulse',
    icon: ShieldAlert,
    title: 'Live Fleet Health Strip',
    body: 'Every segment represents a monitored database or instance, color-coded by health (healthy, warning, or critical). Click any segment to jump straight to that database.',
    hint: 'Databases needing attention stand out immediately on every screen.',
  },
  {
    id: 'engine-switch',
    selector: '[data-tour="engine-switch"]',
    badge: 'Multi-Engine (v5.0)',
    icon: Database,
    title: 'Switch Between Oracle + ATP & MySQL',
    body: 'Here you can switch engines cleanly. Oracle + ATP shows CDBs, PDBs, Data Guard, Archivelogs, and RMAN; MySQL switches to a non-PDB multi-instance layout with InnoDB Buffer Pool, Replication, Threads, and Binlog tabs.',
    hint: 'Keeping engines isolated prevents hundreds of MySQL instances from cluttering your Oracle fleet tree.',
  },
  {
    id: 'infra-tree',
    selector: '[data-tour="infra-tree"]',
    badge: 'Navigation & Context Menu',
    icon: Server,
    title: 'Environment-Scoped Infrastructure Tree',
    body: 'Explore PROD, TEST, DEV, and R&D servers, CDBs, PDBs, and Cloud ATP nodes. Click any server for Host Performance, Server File Explorer & Script Editor, and Cron Schedules—or click any database for Performance, Web SQL Console, Backups, and Topology Maps.',
    hint: 'Tip: Right-click any server, database, or alert row (or press Shift+F10) for quick actions.',
  },
  {
    id: 'nav-fleet',
    selector: '[data-tour="nav-fleet"]',
    badge: 'Fleet Operations',
    icon: Layers,
    title: 'Fleet Rollup & Patch Compliance',
    body: 'Here you can audit patch / RU levels across your entire fleet, spot configuration drift between environments, and review cross-fleet health rollups in one view.',
    hint: 'Click Fleet rollup in the sidebar anytime to inspect the full matrix.',
  },
  {
    id: 'nav-etl',
    selector: '[data-tour="nav-etl"]',
    badge: 'Live Data Pipelines',
    icon: GitMerge,
    title: 'Real-Time ETL & GoldenGate',
    body: 'Watch live data replication flows across Oracle GoldenGate and Pentaho ETL pipelines—with real-time throughput, lag telemetry, and trail-file status.',
    hint: 'Open ETL & GoldenGate to see animated live stream flows between source and target servers.',
  },
  {
    id: 'sidebar-dock',
    selector: '[data-tour="sidebar-dock"]',
    badge: 'Alerts, Capacity & Admin',
    icon: Compass,
    title: 'Capacity, Alerts Inbox & Admin',
    body: 'Use the bottom dock to open Capacity forecasts, the Alerts Inbox (with owners, snooze, runbooks, and maintenance windows), Audit logs, and Admin settings (thresholds, retention, and notification rules).',
    hint: 'Press ? anywhere in DBOps to view all keyboard shortcuts.',
  },
  {
    id: 'team-fab',
    selector: '[data-tour="team-fab"]',
    badge: 'Collaboration & AI',
    icon: Bot,
    title: 'Tell the Team & AskDev AI',
    body: 'Click the DBOps launcher to expand two tools: "Tell the team" broadcasts the current view with @mentions, while "Ask Dev AI" analyzes active alerts, wait events, and replication lag with guided remediation.',
    hint: 'Shortcut: Press T anytime for team broadcasts.',
  },
  {
    id: 'demo-scenario',
    selector: '[data-tour="demo-scenario"]',
    badge: 'Demo Controls',
    icon: Sparkles,
    title: 'Test Different Fleet Scenarios',
    body: 'Switch between Healthy, Mixed Fleet, Critical Incident, and Maintenance scenarios to see how DBOps reacts—and click "Demo Guide" right next to it whenever you want to replay this walkthrough.',
    hint: 'You are all set! Explore freely.',
  },
];

function computeCardPos(rect, measuredH) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const cardW = Math.min(370, vw - 32);
  const cardH = Math.max(measuredH || 330, 320);
  const gap = 16;

  if (!rect) {
    return {
      left: Math.max(16, (vw - cardW) / 2),
      top: Math.max(16, (vh - cardH) / 2),
      width: cardW,
    };
  }

  let left = rect.right + gap;
  let top = rect.top;

  // If element is on the right side or card overflows right, place to the left or below/above
  if (left + cardW > vw - 16) {
    if (rect.left - gap - cardW >= 16) {
      left = rect.left - gap - cardW;
    } else {
      left = Math.max(16, Math.min(vw - cardW - 16, rect.left));
      if (rect.bottom + gap + cardH <= vh - 16) {
        top = rect.bottom + gap;
      } else {
        top = Math.max(16, rect.top - gap - cardH);
      }
    }
  }

  top = Math.max(16, Math.min(vh - cardH - 16, top));
  return { left, top, width: cardW };
}

export function isTourCompleted() {
  try {
    return localStorage.getItem(TOUR_KEY) === '1';
  } catch {
    return false;
  }
}

export function markTourCompleted() {
  try {
    localStorage.setItem(TOUR_KEY, '1');
  } catch {
    // ignore storage errors
  }
}

export function DemoTour({ open, onClose }) {
  const t = useDemoTheme();
  const [stepIdx, setStepIdx] = useState(0);
  const [rect, setRect] = useState(null);
  const [cardH, setCardH] = useState(330);
  const cardRef = (node) => {
    if (node) {
      const h = node.offsetHeight;
      if (h && Math.abs(h - cardH) > 4) setCardH(h);
    }
  };

  const step = TOUR_STEPS[stepIdx] || TOUR_STEPS[0];

  const measure = useCallback(() => {
    if (!open) return;
    if (!step.selector) {
      setRect(null);
      return;
    }
    const el = document.querySelector(step.selector);
    if (!el) {
      setRect(null);
      return;
    }
    const r = el.getBoundingClientRect();
    if (r.width === 0 && r.height === 0) {
      setRect(null);
      return;
    }
    setRect({
      top: r.top,
      left: r.left,
      right: r.right,
      bottom: r.bottom,
      width: r.width,
      height: r.height,
    });
  }, [open, step.selector]);

  useEffect(() => {
    if (!open) return;
    setStepIdx(0);
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    if (step.selector) {
      const el = document.querySelector(step.selector);
      if (el && typeof el.scrollIntoView === 'function') {
        el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }
    const id = requestAnimationFrame(measure);
    const timer = setTimeout(measure, 180);
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => {
      cancelAnimationFrame(id);
      clearTimeout(timer);
      window.removeEventListener('resize', measure);
      window.removeEventListener('scroll', measure, true);
    };
  }, [open, stepIdx, step.selector, measure]);

  const finish = useCallback(() => {
    markTourCompleted();
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        finish();
      } else if (e.key === 'ArrowRight' || e.key === 'Enter') {
        e.preventDefault();
        if (stepIdx < TOUR_STEPS.length - 1) setStepIdx((i) => i + 1);
        else finish();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        setStepIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, stepIdx, finish]);

  if (!open) return null;

  const Icon = step.icon || Sparkles;
  const pos = computeCardPos(rect, cardH);
  const pad = 6;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="DBOps Interactive Demo Guide"
      style={{
        position: 'fixed',
        inset: 0,
        zIndex: 80,
        fontFamily: "'Geist', 'Inter', system-ui, sans-serif",
      }}
    >
      {/* Dim backdrop when centered (no target element) */}
      {!rect && (
        <div
          onClick={finish}
          style={{
            position: 'fixed',
            inset: 0,
            background: 'rgba(6, 9, 14, 0.68)',
            backdropFilter: 'blur(2px)',
          }}
        />
      )}

      {/* Spotlight ring + cutout shadow when target element is visible */}
      {rect && (
        <div
          style={{
            position: 'fixed',
            top: Math.max(4, rect.top - pad),
            left: Math.max(4, rect.left - pad),
            width: rect.width + pad * 2,
            height: rect.height + pad * 2,
            borderRadius: 12,
            border: `2px solid ${t.accent}`,
            boxShadow: '0 0 0 9999px rgba(6, 9, 14, 0.66), 0 0 24px rgba(190, 242, 100, 0.25)',
            transition: 'all 220ms cubic-bezier(.2,.8,.2,1)',
            pointerEvents: 'none',
          }}
        />
      )}

      {/* Narration Card */}
      <div
        ref={cardRef}
        style={{
          position: 'fixed',
          top: pos.top,
          left: pos.left,
          width: pos.width,
          maxHeight: 'calc(100vh - 32px)',
          overflowY: 'auto',
          background: t.bg,
          border: `1px solid ${t.accentBorder}`,
          borderRadius: 16,
          padding: 18,
          color: t.text,
          boxShadow: '0 24px 64px rgba(0, 0, 0, 0.45)',
          transition: 'top 220ms cubic-bezier(.2,.8,.2,1), left 220ms cubic-bezier(.2,.8,.2,1)',
          zIndex: 81,
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 10 }}>
          <span
            style={{
              display: 'inline-flex',
              alignItems: 'center',
              gap: 6,
              padding: '3px 9px',
              borderRadius: 999,
              fontSize: 11,
              fontWeight: 600,
              background: t.accentBg,
              border: `1px solid ${t.accentBorder}`,
              color: t.accent,
            }}
          >
            <Icon size={12} />
            {step.badge}
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <span style={{ fontSize: 11, color: t.muted, fontWeight: 500 }}>
              {stepIdx + 1} / {TOUR_STEPS.length}
            </span>
            <button
              type="button"
              onClick={finish}
              aria-label="Skip tour"
              style={{
                background: 'transparent',
                border: 0,
                color: t.muted,
                cursor: 'pointer',
                padding: 2,
                display: 'inline-flex',
              }}
            >
              <X size={15} />
            </button>
          </div>
        </div>

        <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 8px', color: t.text }}>
          {step.title}
        </h3>
        <p style={{ fontSize: 12.5, lineHeight: 1.55, margin: '0 0 10px', color: t.sub }}>
          {step.body}
        </p>
        {step.hint && (
          <div
            style={{
              fontSize: 11.5,
              lineHeight: 1.45,
              padding: '8px 10px',
              borderRadius: 9,
              background: t.surface,
              border: `1px solid ${t.border}`,
              color: t.muted,
              marginBottom: 14,
            }}
          >
            {step.hint}
          </div>
        )}

        {/* Step dots */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 5, marginBottom: 14 }}>
          {TOUR_STEPS.map((s, idx) => (
            <button
              key={s.id}
              type="button"
              onClick={() => setStepIdx(idx)}
              aria-label={`Go to step ${idx + 1}: ${s.title}`}
              style={{
                height: 6,
                width: idx === stepIdx ? 18 : 6,
                borderRadius: 999,
                border: 0,
                padding: 0,
                cursor: 'pointer',
                background: idx === stepIdx ? t.accent : t.border,
                transition: 'all 180ms ease',
              }}
            />
          ))}
        </div>

        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
          <button
            type="button"
            onClick={finish}
            style={{
              background: 'transparent',
              border: 0,
              color: t.muted,
              fontSize: 12,
              fontWeight: 500,
              cursor: 'pointer',
              padding: '6px 4px',
            }}
          >
            Skip guide
          </button>

          <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            {stepIdx > 0 && (
              <button
                type="button"
                onClick={() => setStepIdx((i) => Math.max(0, i - 1))}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: 5,
                  padding: '7px 12px',
                  borderRadius: 8,
                  background: t.surface,
                  border: `1px solid ${t.border}`,
                  color: t.text,
                  fontSize: 12,
                  fontWeight: 500,
                  cursor: 'pointer',
                }}
              >
                <ArrowLeft size={13} />
                Back
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                if (stepIdx < TOUR_STEPS.length - 1) setStepIdx((i) => i + 1);
                else finish();
              }}
              style={{
                display: 'inline-flex',
                alignItems: 'center',
                gap: 5,
                padding: '7px 14px',
                borderRadius: 8,
                background: t.accentBg,
                border: `1px solid ${t.accentBorder}`,
                color: t.accent,
                fontSize: 12,
                fontWeight: 600,
                cursor: 'pointer',
              }}
            >
              {stepIdx < TOUR_STEPS.length - 1 ? (
                <>
                  Next
                  <ArrowRight size={13} />
                </>
              ) : (
                'Finish Tour'
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
