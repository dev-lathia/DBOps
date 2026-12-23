// design/components/Popover.jsx — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { useEffect, useRef, useState } from 'react';
import { hexToRgba } from '../tokens';
import { ChevronDown } from 'lucide-react';

// 28A — small building blocks for the Privileges tab (and reusable): a click-to-open popover and a collapsible section with a one-line summary.
export function Popover({ c, label, ariaLabel, align = 'left', width = 360, badge, children }) {
  const [open, setOpen] = useState(false); const ref = useRef(null);
  useEffect(() => {
    if (!open) return;
    const down = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const key = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', down); window.addEventListener('keydown', key);
    return () => { document.removeEventListener('mousedown', down); window.removeEventListener('keydown', key); };
  }, [open]);
  return (
    <div ref={ref} className="relative inline-block">
      <button onClick={() => setOpen(!open)} aria-haspopup="true" aria-expanded={open} aria-label={ariaLabel} className="focusable flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded-md" style={{ backgroundColor: open ? c.raised : c.surface, color: c.textPrimary, border: `1px solid ${c.hairline}` }}>
        {label}{badge ? <span className="mono text-[10px] px-1.5 rounded-full" style={{ backgroundColor: hexToRgba(c.signal, 0.2), color: c.textPrimary }}>{badge}</span> : null}<ChevronDown size={12} style={{ color: c.textTertiary }} /></button>
      {open && (<div role="dialog" className="absolute z-30 mt-1 rounded-lg shadow-lg" style={{ [align === 'right' ? 'right' : 'left']: 0, width, backgroundColor: c.surface, border: `1px solid ${c.hairline}` }}>{typeof children === 'function' ? children(() => setOpen(false)) : children}</div>)}
    </div>
  );
}
