import { useEffect, useRef, useState } from 'react';
import { Bot, CheckCircle2, ChevronDown, ChevronRight, Send, Sparkles, Square, X } from 'lucide-react';
import { useDemoTheme } from './RoadmapPreviewModal';

const TARGETS = ['@Fleet', '@PRODDB1', '@TESTDB26', '@ATP_ANALYTICS', '@MYSQL_ORDERS'];

const PRESETS = [
  {
    id: 'alerts',
    label: 'Why is the fleet alerting?',
    prompt: '@Fleet Summarize open alerts and suggest next steps.',
    steps: [
      'Read open alerts (alerts.list)',
      'Check tablespace runway (capacity.tablespaces)',
      'Match runbook fixes (runbooks.match)',
    ],
    answer: [
      'RNDDB26 (Critical): Instance stopped cleanly 18m ago with no ORA-00600 errors. Start it from Instance → Open if needed.',
      'TESTDB26 / APP_PDB (Warning): USERS tablespace is at 86% (+2.3 GB/day, ~12 days to full). Resize datafile or extend cap.',
      'TESTDB26 FRA (Warning): At 79%; prune old archivelogs or raise db_recovery_file_dest_size.',
    ],
    sql: "SELECT tablespace_name, ROUND(used_percent, 1) AS used_pct\nFROM dba_tablespace_usage_metrics\nWHERE used_percent >= 80 ORDER BY used_percent DESC;",
  },
  {
    id: 'sql',
    label: 'Top 5 largest tables',
    prompt: '@PRODDB1 Show top 5 largest tables and their tablespaces.',
    steps: [
      'Resolve @PRODDB1 (Oracle 19c · READ_ONLY)',
      'Generate read-only SELECT (FETCH FIRST 5 ROWS)',
    ],
    answer: [
      'Top segments in PRODDB1 (APP_CORE):',
      '• ORDER_ITEMS — 198.4 GB (APP_DATA)\n• ORDERS — 142.0 GB (APP_DATA)\n• INVOICES — 89.2 GB (APP_DATA)\n• AUDIT_EVENTS — 44.1 GB (USERS)',
    ],
    sql: "SELECT owner, segment_name, tablespace_name, ROUND(bytes/1024/1024/1024, 1) AS size_gb\nFROM dba_segments WHERE owner NOT IN ('SYS','SYSTEM')\nORDER BY bytes DESC FETCH FIRST 5 ROWS ONLY;",
  },
  {
    id: 'mysql',
    label: 'MySQL replication & InnoDB',
    prompt: '@MYSQL_ORDERS Check InnoDB buffer pool hit ratio and replica lag.',
    steps: [
      'Switch context to engine=MYSQL (MySQL 8.4)',
      'Read performance_schema & replica status',
    ],
    answer: [
      'MYSQL_ORDERS (Primary): 24 GB InnoDB Buffer Pool at 99.4% hit ratio, 38 active threads, 0 deadlocks.',
      'MYSQL_ORDERS_REPLICA: 12s behind source during batch LOAD DATA; IO & SQL threads are both Running.',
    ],
    sql: "SELECT VARIABLE_NAME, VARIABLE_VALUE FROM performance_schema.global_status\nWHERE VARIABLE_NAME IN ('Innodb_buffer_pool_reads', 'Threads_running');",
  },
];

export function AskDevModal({ open, onClose }) {
  const t = useDemoTheme();
  const [target, setTarget] = useState('@Fleet');
  const [input, setInput] = useState('');
  const [running, setRunning] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [activePreset, setActivePreset] = useState(null);
  const [done, setDone] = useState(false);
  const [showTech, setShowTech] = useState(false);
  const timerRef = useRef(null);

  useEffect(() => () => { if (timerRef.current) clearInterval(timerRef.current); }, []);
  if (!open) return null;

  const runQuery = (preset) => {
    if (timerRef.current) clearInterval(timerRef.current);
    const p = preset || PRESETS.find((x) => input.toLowerCase().includes(x.id === 'mysql' ? 'mysql' : x.id === 'sql' ? 'top' : 'alert')) || PRESETS[0];
    setActivePreset(p);
    if (preset) setInput(preset.prompt);
    setRunning(true);
    setDone(false);
    setStepIdx(1);
    let i = 1;
    timerRef.current = setInterval(() => {
      i += 1;
      if (i > p.steps.length) {
        clearInterval(timerRef.current);
        timerRef.current = null;
        setRunning(false);
        setDone(true);
      } else {
        setStepIdx(i);
      }
    }, 450);
  };

  const stop = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    setRunning(false);
    setDone(true);
  };

  return (
    <div onClick={onClose} style={{ position: 'fixed', inset: 0, zIndex: 120, background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(5px)', display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16, fontFamily: "'Geist', 'Inter', system-ui, sans-serif" }}>
      <div onClick={(e) => e.stopPropagation()} style={{ width: '100%', maxWidth: 600, borderRadius: 16, overflow: 'hidden', background: t.bg, border: `1px solid ${t.border}`, boxShadow: '0 24px 64px rgba(0,0,0,0.35)', color: t.text }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 18px', borderBottom: `1px solid ${t.border}` }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ width: 30, height: 30, borderRadius: 8, background: t.accentBg, color: t.accent, display: 'flex', alignItems: 'center', justifyContent: 'center' }}><Bot size={16} /></span>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 14, fontWeight: 600 }}>Ask Dev</span>
                <span style={{ fontSize: 10, padding: '2px 7px', borderRadius: 999, background: t.accentBg, color: t.accent, fontWeight: 600 }}>AI Preview · DBOps 4.0</span>
              </div>
              <div style={{ fontSize: 11, color: t.muted }}>Select a target and question to see how Dev diagnoses issues</div>
            </div>
          </div>
          <button type="button" onClick={onClose} style={{ background: 'transparent', border: 0, color: t.sub, cursor: 'pointer', padding: 4 }}><X size={16} /></button>
        </div>

        <div style={{ padding: '10px 18px', background: t.surface, borderBottom: `1px solid ${t.border}`, display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {TARGETS.map((tg) => (
              <button key={tg} type="button" onClick={() => { setTarget(tg); setInput((cur) => `${tg} ${cur.replace(/^@\S+\s*/, '')}`); }} style={{ fontSize: 11, padding: '3px 8px', borderRadius: 6, cursor: 'pointer', fontFamily: 'monospace', background: target === tg ? t.accentBg : t.raised, border: `1px solid ${target === tg ? t.accentBorder : t.border}`, color: target === tg ? t.accent : t.sub }}>{tg}</button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {PRESETS.map((pr) => (
              <button key={pr.id} type="button" onClick={() => runQuery(pr)} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11.5, padding: '4px 10px', borderRadius: 999, background: t.bg, border: `1px solid ${t.border}`, color: t.text, cursor: 'pointer' }}>
                <Sparkles size={11} style={{ color: t.accent }} /> {pr.label}
              </button>
            ))}
          </div>
        </div>

        <div style={{ padding: '16px 18px', maxHeight: 330, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
          {!running && !done && (
            <div style={{ padding: '18px 14px', borderRadius: 12, background: t.surface, border: `1px dashed ${t.border}`, textAlign: 'center', fontSize: 12.5, color: t.sub }}>
              Pick a scope above and click any starter question—or type your own—to watch Dev analyze the fleet.
            </div>
          )}
          {running && activePreset && (
            <div style={{ fontSize: 12, color: t.sub, display: 'flex', flexDirection: 'column', gap: 4 }}>
              {activePreset.steps.slice(0, stepIdx).map((st, idx) => (
                <div key={idx} style={{ display: 'flex', alignItems: 'center', gap: 6 }}><CheckCircle2 size={13} style={{ color: t.accent }} /> {st}</div>
              ))}
            </div>
          )}

          {done && activePreset && (
            <>
              <div style={{ padding: 12, borderRadius: 12, background: t.surface, border: `1px solid ${t.border}`, display: 'flex', flexDirection: 'column', gap: 8 }}>
                {activePreset.answer.map((line, i) => (
                  <div key={i} style={{ fontSize: 13, lineHeight: 1.5, whiteSpace: 'pre-line' }}>{line}</div>
                ))}
              </div>
              <div>
                <button type="button" onClick={() => setShowTech((v) => !v)} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: 'transparent', border: 0, color: t.sub, fontSize: 11.5, cursor: 'pointer', padding: 0 }}>
                  {showTech ? <ChevronDown size={13} /> : <ChevronRight size={13} />} {showTech ? 'Hide' : 'Show'} tool trace & generated SQL
                </button>
                {showTech && (
                  <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div style={{ fontSize: 11, color: t.sub, display: 'flex', flexDirection: 'column', gap: 3 }}>
                      {activePreset.steps.map((st, i) => <div key={i}>• {st}</div>)}
                    </div>
                    <pre style={{ margin: 0, padding: 10, borderRadius: 9, background: t.codeBg, color: t.codeText, fontSize: 11.5, fontFamily: 'monospace', overflowX: 'auto' }}>{activePreset.sql}</pre>
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        <form onSubmit={(e) => { e.preventDefault(); runQuery(); }} style={{ display: 'flex', gap: 8, padding: '12px 18px', borderTop: `1px solid ${t.border}`, background: t.surface }}>
          <input value={input} onChange={(e) => setInput(e.target.value)} placeholder="Ask Dev about @PRODDB1, alerts, or SQL…" style={{ flex: 1, background: t.bg, border: `1px solid ${t.border}`, borderRadius: 9, padding: '8px 12px', fontSize: 12.5, color: t.text, outline: 'none' }} />
          {running ? (
            <button type="button" onClick={stop} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '0 14px', borderRadius: 9, background: '#E11D48', color: '#fff', border: 0, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}><Square size={12} /> Stop</button>
          ) : (
            <button type="submit" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '0 14px', borderRadius: 9, background: t.accent, color: t.light ? '#fff' : '#0B0D10', border: 0, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}><Send size={12} /> Ask</button>
          )}
        </form>
      </div>
    </div>
  );
}
