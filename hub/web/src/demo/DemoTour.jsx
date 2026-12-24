import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { ArrowLeft, ArrowRight, BookOpen, Bot, Compass, Database, GitMerge, Layers, Server, ShieldAlert, Sparkles, X } from 'lucide-react';
import { getDemoEngine } from './mockFetch';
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
    hint: 'Use Next / Back or arrow keys anytime. Switch to "This Page Guide" above whenever you want an in-depth breakdown of the screen you are on.',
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
    body: 'Switch between Healthy, Mixed Fleet, Critical Incident, and Maintenance scenarios to see how DBOps reacts—and click "Demo Guide" right next to it whenever you want to replay this walkthrough or read the current page guide.',
    hint: 'You are all set! Explore freely.',
  },
];

function getContextGuide() {
  const path = (typeof window !== 'undefined' ? window.location.pathname : '/').toLowerCase();
  const engine = getDemoEngine();

  if (path.includes('/fleet')) {
    return {
      title: 'Fleet Rollup & Patch Compliance',
      summary: 'Compare database versions, Release Updates (RU), configuration drift, and fleet-wide health across PROD, TEST, DEV, and R&D.',
      items: [
        ['Patch & RU Matrix', 'Spot unpatched instances or version mismatches across environments at a glance.'],
        ['Configuration Drift', 'Compare init parameters and storage settings against baseline standards.'],
        ['Fleet Health Rollup', 'Aggregate uptime, open alerts, and backup compliance by environment.'],
      ],
    };
  }
  if (path.includes('/etl')) {
    return {
      title: 'Real-Time ETL & GoldenGate Pipelines',
      summary: 'Live animated data-movement monitor for Oracle GoldenGate Extract/Pump/Replicat and Pentaho Kettle workflows.',
      items: [
        ['Live Stream Topology', 'Animated flow lines show active source-to-target replication and throughput (rows/sec, MB/s).'],
        ['Lag & Trail Status', 'Track apply lag, checkpoint health, and trail-file backlog in real time.'],
        ['Pipeline Diagnostics', 'Click any pipeline node to inspect recent batch runs, errors, and latency trends.'],
      ],
    };
  }
  if (path.includes('/alerts')) {
    return {
      title: 'Alerts Inbox & Runbook Intelligence',
      summary: 'Centralized incident queue with ownership, snoozing, maintenance windows, and resolution memory.',
      items: [
        ['"I\'m on it" & Ownership', 'Assign alerts to team members, add investigation notes, or snooze transient noise.'],
        ['Runbooks & Fix Memory', 'View step-by-step remediation guides and "what fixed it last time" history.'],
        ['Maintenance Windows', 'Alerts inside planned downtime windows are automatically muted without paging.'],
      ],
    };
  }
  if (path.includes('/capacity')) {
    return {
      title: 'Capacity & Growth Forecasting',
      summary: 'Track storage consumption trends and "full in N days" projections across tablespaces, FRA, and host filesystems.',
      items: [
        ['Linear & Peak Forecasts', 'Highlights tablespaces or volumes approaching warning/critical thresholds.'],
        ['Environment Filtering', 'Isolate PROD capacity risks from DEV/TEST sandboxes.'],
      ],
    };
  }
  if (path.includes('/servers') || path.includes('/server/')) {
    return {
      title: 'Server Host, File Explorer & Cron',
      summary: 'Manage OS-level health, browse/edit server files, and inspect scheduled scripts on monitored Linux hosts.',
      items: [
        ['Host Performance', 'CPU, memory, load average, disk I/O, and filesystem mount utilization.'],
        ['Server File Explorer', 'Safely inspect logs, configs, and scripts with a built-in editor and download controls.'],
        ['Scripts & Schedules', 'View and run allowlisted cron jobs and maintenance scripts with live output.'],
      ],
    };
  }
  if (path.includes('/db/') || path.includes('/pdb/')) {
    if (engine === 'mysql') {
      return {
        title: 'MySQL Instance Guide (Non-PDB Architecture)',
        summary: 'Native MySQL 8.x observability—replacing Oracle-only concepts with InnoDB, Replication, Threads, and Binlogs.',
        items: [
          ['Health & InnoDB', 'Buffer pool hit ratio, dirty pages, row locks, and QPS/TPS throughput.'],
          ['Replication', 'Source/Replica topology, GTID state, I/O & SQL thread status, and seconds behind source.'],
          ['Threads & Processlist', 'Live active queries, lock waits, and connection pool breakdown.'],
          ['Binlogs & Backups', 'Binary log retention, purge status, and logical/physical backup history.'],
          ['Performance & SQL Console', 'Slow query insights and an interactive read-first Web SQL Console.'],
        ],
      };
    }
    return {
      title: 'Oracle Database / PDB Guide',
      summary: 'Deep single-source-of-truth monitoring and safe cataloged operations for Oracle 19c, 26ai, and OCI ATP.',
      items: [
        ['Health, Tablespaces & FRA', 'KPI gauges, capacity bars, UNDO, fragmentation, and reclaimable space.'],
        ['Sessions & Performance', 'Active/blocking sessions with OS User/Login, wait events, and SQL diagnostics.'],
        ['Data Guard, Archivelog & Redo', 'Primary/Standby sync, switchover readiness checks, and redo/archive actions.'],
        ['Backups & ATP Bucket', 'RMAN + logical backup logs, or OCI Object-Storage bucket dump verification.'],
        ['Objects, Maps & SQL Console', 'React Flow dependency maps (constraints/triggers/sequences) and gated Web SQL Console.'],
        ['Instance Control & Alert Log', 'Grouped ORA events, ignore-list editor, downtime history, and guided Start/Stop.'],
      ],
    };
  }
  if (path.includes('/audit')) {
    return {
      title: 'Audit Trail & Action Log',
      summary: 'Immutable before/after audit log of every user sign-in, READ query, WRITE action, and admin configuration change.',
      items: [
        ['Dual-Lane Action Audit', 'Every cataloged READ and WRITE operation records actor, target, timestamp, and outcome.'],
        ['Environment & User Filters', 'Filter by user, action type, or environment for compliance reviews.'],
      ],
    };
  }
  if (path.includes('/broadcasts')) {
    return {
      title: 'Team Broadcasts & @Mentions',
      summary: 'Collaborate with your DBA team directly in context—sharing live views, @mentions, and threaded replies.',
      items: [
        ['Page-Linked Messages', 'Broadcasts attach the exact database or server view you are inspecting.'],
        ['Important Banners & Read Receipts', 'Critical team notices pin to the top until acknowledged.'],
      ],
    };
  }
  if (path.includes('/maintenance')) {
    return {
      title: 'Planned Downtime & Maintenance Windows',
      summary: 'Schedule one-time or recurring maintenance windows per database or server.',
      items: [
        ['Quiet Paging During Maintenance', 'Alerts triggered inside an active window are marked "in maintenance" without waking on-call.'],
        ['Command-Line Integration', 'Agents can also register maintenance windows automatically during patching.'],
      ],
    };
  }
  if (path.includes('/reports') || path.includes('/about') || path.includes('/profile')) {
    return {
      title: path.includes('/about') ? 'About DBOps & Version History' : path.includes('/profile') ? 'Profile & Preferences' : 'Health Reports & Digests',
      summary: path.includes('/about')
        ? 'Inspect current Hub, Web, Schema, and Agent versions alongside plain-language release notes.'
        : path.includes('/profile')
          ? 'Manage theme (Light/Dark/System), reduced-motion accessibility, and personal preferences.'
          : 'Daily and weekly fleet health summaries delivered via Email and Google Chat.',
      items: [
        ['Version & Agent Parity', 'Verify agent versions across servers and review release milestones.'],
        ['Accessibility & Theme', 'Switch Light/Dark mode or enable Reduce Motion anytime.'],
      ],
    };
  }
  if (path.includes('/admin/')) {
    return {
      title: 'Admin & Governance Center',
      summary: 'Configure RBAC users, database onboarding, collectors, 180-day credential rotation, thresholds, retention, and notifications.',
      items: [
        ['Thresholds & Retention', 'Set stricter alert rules for PROD vs. DEV/TEST and control raw/rollup retention days.'],
        ['External Notifications', 'Configure Email & Google Chat webhooks, daily/weekly digests, and run reachability tests.'],
        ['Runbooks & Credentials', 'Customize alert runbooks and manage least-privilege database accounts.'],
      ],
    };
  }

  return {
    title: 'Overview Dashboard Guide',
    summary: 'Your command center across all environments, servers, and database engines.',
    items: [
      ['KPI Summary & Alerts', 'Real-time fleet counts, critical/warning alerts, and planned maintenance this week.'],
      ['Engine Switcher (Left)', 'Toggle seamlessly between Oracle + ATP and MySQL (v5.0) multi-instance fleets.'],
      ['Quick Navigation', 'Click any server, CDB, PDB, or ATP card—or press Ctrl+K / Cmd+K to jump anywhere.'],
    ],
  };
}

function computeCardPos(rect, measuredH, isPageMode) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const cardW = isPageMode ? Math.min(640, vw - 32) : Math.min(390, vw - 32);
  const cardH = Math.min(measuredH || (isPageMode ? 380 : 340), vh - 32);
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
  const [mode, setMode] = useState('tour'); // 'tour' | 'page'
  const [stepIdx, setStepIdx] = useState(0);
  const [rect, setRect] = useState(null);
  const [cardH, setCardH] = useState(340);
  const cardRef = (node) => {
    if (node) {
      const h = node.offsetHeight;
      if (h && Math.abs(h - cardH) > 4) setCardH(h);
    }
  };

  const step = TOUR_STEPS[stepIdx] || TOUR_STEPS[0];
  const pageGuide = getContextGuide();

  const measure = useCallback(() => {
    if (!open || mode === 'page') {
      setRect(null);
      return;
    }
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
  }, [open, mode, step.selector]);

  useEffect(() => {
    if (!open) return;
    setStepIdx(0);
    setMode(isTourCompleted() ? 'page' : 'tour');
  }, [open]);

  useLayoutEffect(() => {
    if (!open) return;
    if (mode === 'tour' && step.selector) {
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
  }, [open, mode, stepIdx, step.selector, measure]);

  const finish = useCallback(() => {
    markTourCompleted();
    onClose();
  }, [onClose]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e) => {
      if (e.key === 'Escape') {
        finish();
      } else if (mode === 'tour' && (e.key === 'ArrowRight' || e.key === 'Enter')) {
        e.preventDefault();
        if (stepIdx < TOUR_STEPS.length - 1) setStepIdx((i) => i + 1);
        else finish();
      } else if (mode === 'tour' && e.key === 'ArrowLeft') {
        e.preventDefault();
        setStepIdx((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, mode, stepIdx, finish]);

  if (!open) return null;

  const Icon = mode === 'page' ? BookOpen : (step.icon || Sparkles);
  const pos = computeCardPos(mode === 'page' ? null : rect, cardH, mode === 'page');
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
      {(!rect || mode === 'page') && (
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

      {rect && mode === 'tour' && (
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
        {/* Mode switcher + close */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8, marginBottom: 12 }}>
          <div style={{ display: 'inline-flex', padding: 3, borderRadius: 9, background: t.surface, border: `1px solid ${t.border}` }}>
            {[
              ['tour', 'Overview Tour'],
              ['page', 'This Page Guide'],
            ].map(([id, label]) => {
              const active = mode === id;
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => setMode(id)}
                  style={{
                    padding: '4px 10px',
                    borderRadius: 7,
                    border: 0,
                    cursor: 'pointer',
                    fontSize: 11,
                    fontWeight: 600,
                    background: active ? t.accentBg : 'transparent',
                    color: active ? t.accent : t.muted,
                  }}
                >
                  {label}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={finish}
            aria-label="Close guide"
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

        {mode === 'tour' ? (
          <>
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
              <span style={{ fontSize: 11, color: t.muted, fontWeight: 500 }}>
                {stepIdx + 1} / {TOUR_STEPS.length}
              </span>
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
          </>
        ) : (
          <>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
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
                <BookOpen size={12} />
                Current View Reference
              </span>
            </div>
            <h3 style={{ fontSize: 15, fontWeight: 700, margin: '0 0 6px', color: t.text }}>
              {pageGuide.title}
            </h3>
            <p style={{ fontSize: 12.5, lineHeight: 1.5, margin: '0 0 12px', color: t.sub }}>
              {pageGuide.summary}
            </p>
            <div
              style={{
                display: 'grid',
                gridTemplateColumns: pageGuide.items.length > 3 && pos.width >= 520 ? 'repeat(2, minmax(0, 1fr))' : '1fr',
                gap: 8,
                marginBottom: 14,
              }}
            >
              {pageGuide.items.map(([heading, desc]) => (
                <div
                  key={heading}
                  style={{
                    padding: '9px 11px',
                    borderRadius: 9,
                    background: t.surface,
                    border: `1px solid ${t.border}`,
                  }}
                >
                  <div style={{ fontSize: 12, fontWeight: 600, color: t.accent, marginBottom: 2 }}>{heading}</div>
                  <div style={{ fontSize: 11.5, lineHeight: 1.4, color: t.sub }}>{desc}</div>
                </div>
              ))}
            </div>
            <div style={{ display: 'flex', justifyContent: 'flex-end' }}>
              <button
                type="button"
                onClick={finish}
                style={{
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
                Got it
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
