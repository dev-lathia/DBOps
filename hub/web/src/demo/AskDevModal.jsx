import { useEffect, useRef, useState } from 'react';
import { Bot, CheckCircle2, Database, Play, Send, Sparkles, Square, Terminal, X } from 'lucide-react';

const TARGETS = ['@Fleet', '@PRODDB1', '@TESTDB26', '@ATP_ANALYTICS', '@MYSQL_ORDERS'];

const PRESETS = [
  {
    id: 'alerts',
    label: 'Root-cause open alerts',
    prompt: '@Fleet Summarize all open alerts, check growth runway, and suggest first steps.',
    steps: [
      'Calling tool: alerts.list(status="OPEN")',
      'Calling tool: capacity.tablespaces(days=14)',
      'Calling tool: runbooks.match(kinds=["db_down","tablespace_pct","fra_pct"])',
      'Synthesizing root-cause & remediation plan…',
    ],
    answer: [
      '1. **RNDDB26 (CRITICAL · R&D):** Instance stopped cleanly 18 min ago. No ORA-00600/07445 in alert log — safe to start via **Instance → Open** if lab testing is active.',
      '2. **TESTDB26 / APP_PDB (`USERS` at 86% · WARNING):** Growing at **+2.3 GB/day** (~12 days to full). Runbook recommends resizing datafile or enabling autoextend cap.',
      '3. **TESTDB26 FRA (79% · WARNING):** Archive destination healthy; schedule an RMAN `DELETE NOPROMPT ARCHIVELOG` or increase `db_recovery_file_dest_size`.',
    ],
    sql: "SELECT tablespace_name, ROUND(used_space*8192/1024/1024/1024, 1) AS used_gb,\n       ROUND(used_percent, 1) AS used_pct\nFROM dba_tablespace_usage_metrics\nWHERE used_percent >= 80\nORDER BY used_percent DESC;",
  },
  {
    id: 'sql',
    label: 'Text-to-SQL: Top segments',
    prompt: '@PRODDB1 Show top 5 largest tables and their tablespaces (read-only).',
    steps: [
      'Resolving @PRODDB1 (Oracle 19c CDB · READ_ONLY lane)',
      'Generating catalog-safe SELECT query…',
      'Validating read-only AST & row cap (FETCH FIRST 5 ROWS ONLY)…',
    ],
    answer: [
      'Generated a **read-only** query scoped to `PRODDB1` (`APP_CORE` schema). Simulated execution returned **4 rows** in `42 ms`:',
      '• `APP_CORE.ORDER_ITEMS` — **198.4 GB** (`APP_DATA`)\n• `APP_CORE.ORDERS` — **142.0 GB** (`APP_DATA`)\n• `APP_CORE.INVOICES` — **89.2 GB** (`APP_DATA`)\n• `APP_CORE.AUDIT_EVENTS` — **44.1 GB** (`USERS`)',
    ],
    sql: "SELECT owner, segment_name, tablespace_name,\n       ROUND(bytes/1024/1024/1024, 1) AS size_gb\nFROM dba_segments\nWHERE owner NOT IN ('SYS','SYSTEM')\nORDER BY bytes DESC\nFETCH FIRST 5 ROWS ONLY;",
  },
  {
    id: 'mysql',
    label: 'MySQL 5.0: Replication & InnoDB',
    prompt: '@MYSQL_ORDERS Check InnoDB buffer pool hit ratio and replica lag.',
    steps: [
      'Inspecting engine=MYSQL (MySQL 8.4 · Roadmap DBOps 5.0 Preview)',
      'Calling tool: mysql.innodb_metrics(target="MYSQL_ORDERS")',
      'Calling tool: mysql.replica_status(target="MYSQL_ORDERS_REPLICA")',
    ],
    answer: [
      '**DBOps 5.0 (MySQL Mode Preview):**',
      '• **Primary (`MYSQL_ORDERS`):** InnoDB Buffer Pool `24 GB` (`99.4%` hit ratio), `128` active threads, `0` deadlocks in last hour.',
      '• **Replica (`MYSQL_ORDERS_REPLICA`):** `Seconds_Behind_Source = 12s` due to batch `LOAD DATA` on `orders_archive`; SQL & IO threads both `Running: Yes`.',
    ],
    sql: "SELECT VARIABLE_NAME, VARIABLE_VALUE\nFROM performance_schema.global_status\nWHERE VARIABLE_NAME IN (\n  'Innodb_buffer_pool_reads',\n  'Innodb_buffer_pool_read_requests',\n  'Threads_running'\n);",
  },
];

export function AskDevModal({ open, onClose }) {
  const [target, setTarget] = useState('@Fleet');
  const [input, setInput] = useState(PRESETS[0].prompt);
  const [running, setRunning] = useState(false);
  const [stepIdx, setStepIdx] = useState(0);
  const [activePreset, setActivePreset] = useState(PRESETS[0]);
  const [done, setDone] = useState(true);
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
    }, 550);
  };

  const stop = () => {
    if (timerRef.current) clearInterval(timerRef.current);
    timerRef.current = null;
    setRunning(false);
    setDone(true);
  };

  return (
    <div
      style={{
        position: 'fixed', inset: 0, zIndex: 120, background: 'rgba(6, 9, 12, 0.72)', backdropFilter: 'blur(6px)',
        display: 'flex', alignItems: 'center', justifyContent: 'center', padding: 16,
        fontFamily: "'Geist', 'Inter', system-ui, sans-serif",
      }}
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        style={{
          width: '100%', maxWidth: 680, borderRadius: 16, overflow: 'hidden',
          background: '#11161C', border: '1px solid rgba(184, 242, 74, 0.3)',
          boxShadow: '0 24px 64px rgba(0,0,0,0.65)', color: '#ECEFF2',
        }}
      >
        {/* Header */}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '14px 18px', borderBottom: '1px solid rgba(255,255,255,0.08)' }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ width: 32, height: 32, borderRadius: 9, background: 'rgba(184, 242, 74, 0.14)', color: '#B8F24A', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              <Bot size={18} />
            </span>
            <div>
              <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                <span style={{ fontSize: 14, fontWeight: 600 }}>Ask Dev — AI Operations Assistant</span>
                <span style={{ fontSize: 10, padding: '2px 7px', borderRadius: 999, background: 'rgba(184, 242, 74, 0.14)', color: '#B8F24A', fontWeight: 600 }}>DBOps 4.0 Preview</span>
              </div>
              <div style={{ fontSize: 11, color: '#8992A3' }}>Read-only tool loop · Text-to-SQL · Runbook & documentation aware</div>
            </div>
          </div>
          <button type="button" onClick={onClose} style={{ background: 'transparent', border: 0, color: '#8992A3', cursor: 'pointer', padding: 4 }}>
            <X size={16} />
          </button>
        </div>

        {/* Scope & Presets */}
        <div style={{ padding: '12px 18px', borderBottom: '1px solid rgba(255,255,255,0.06)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 11, color: '#8992A3', marginRight: 4 }}>Scope:</span>
            {TARGETS.map((t) => (
              <button
                key={t}
                type="button"
                onClick={() => { setTarget(t); setInput((cur) => `${t} ${cur.replace(/^@\S+\s*/, '')}`); }}
                style={{
                  fontSize: 11, padding: '3px 8px', borderRadius: 6, cursor: 'pointer', fontFamily: 'monospace',
                  background: target === t ? 'rgba(184, 242, 74, 0.16)' : 'rgba(255,255,255,0.04)',
                  border: target === t ? '1px solid rgba(184, 242, 74, 0.45)' : '1px solid rgba(255,255,255,0.08)',
                  color: target === t ? '#B8F24A' : '#A3ABB4',
                }}
              >
                {t}
              </button>
            ))}
          </div>
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {PRESETS.map((pr) => (
              <button
                key={pr.id}
                type="button"
                onClick={() => runQuery(pr)}
                style={{
                  display: 'inline-flex', alignItems: 'center', gap: 5, fontSize: 11, padding: '4px 9px', borderRadius: 999,
                  background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.1)', color: '#ECEFF2', cursor: 'pointer',
                }}
              >
                <Sparkles size={11} style={{ color: '#B8F24A' }} /> {pr.label}
              </button>
            ))}
          </div>
        </div>

        {/* Agent Loop & Answer */}
        <div style={{ padding: '14px 18px', maxHeight: 360, overflowY: 'auto', display: 'flex', flexDirection: 'column', gap: 12 }}>
          <div style={{ background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.07)', borderRadius: 10, padding: 10 }}>
            <div style={{ fontSize: 11, color: '#8992A3', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
              <Terminal size={12} /> Agent Tool Execution
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {activePreset.steps.slice(0, done ? activePreset.steps.length : stepIdx).map((st, idx) => (
                <div key={idx} style={{ fontSize: 11.5, fontFamily: 'monospace', color: '#A3ABB4', display: 'flex', alignItems: 'center', gap: 6 }}>
                  <CheckCircle2 size={12} style={{ color: '#2DD4BF', flexShrink: 0 }} />
                  <span>{st}</span>
                </div>
              ))}
            </div>
          </div>

          {done && (
            <>
              <div style={{ fontSize: 13, lineHeight: 1.55, color: '#ECEFF2', display: 'flex', flexDirection: 'column', gap: 6 }}>
                {activePreset.answer.map((line, i) => (
                  <div key={i} style={{ whiteSpace: 'pre-line' }}>{line.replace(/\*\*/g, '')}</div>
                ))}
              </div>
              <div style={{ background: '#0B0E13', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 10, padding: 10 }}>
                <div style={{ fontSize: 10.5, color: '#8992A3', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Database size={11} /> Generated Read-Only SQL (Text-to-SQL Preview)
                </div>
                <pre style={{ margin: 0, fontSize: 11.5, fontFamily: 'monospace', color: '#B8F24A', overflowX: 'auto' }}>{activePreset.sql}</pre>
              </div>
            </>
          )}
        </div>

        {/* Input bar */}
        <form
          onSubmit={(e) => { e.preventDefault(); runQuery(); }}
          style={{ display: 'flex', gap: 8, padding: '12px 18px', borderTop: '1px solid rgba(255,255,255,0.08)', background: '#0D1117' }}
        >
          <input
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Ask Dev about alerts, @PRODDB1, or Text-to-SQL…"
            style={{
              flex: 1, background: 'rgba(255,255,255,0.05)', border: '1px solid rgba(255,255,255,0.12)',
              borderRadius: 9, padding: '8px 12px', fontSize: 12.5, color: '#ECEFF2', outline: 'none',
            }}
          />
          {running ? (
            <button type="button" onClick={stop} style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '0 14px', borderRadius: 9, background: '#FF5C6C', color: '#fff', border: 0, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
              <Square size={12} /> Stop
            </button>
          ) : (
            <button type="submit" style={{ display: 'inline-flex', alignItems: 'center', gap: 5, padding: '0 14px', borderRadius: 9, background: '#B8F24A', color: '#0B0D10', border: 0, fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
              <Send size={12} /> Ask
            </button>
          )}
        </form>
      </div>
    </div>
  );
}
