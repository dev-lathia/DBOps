// features/shell/ShortcutSheet.jsx — Batch 70 (E14): the "?" sheet. Drawn from lib/shortcuts.js, so it always matches what works.
import { useEffect } from 'react';
import { X } from 'lucide-react';
import { SHORTCUTS } from '../../lib/shortcuts';
import { hexToRgba } from '../../design/tokens';

export function ShortcutSheet({ c, open, onClose }) {
  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape' || e.key === '?') { e.preventDefault(); onClose(); } };
    window.addEventListener('keydown', onKey); return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);
  if (!open) return null;
  const groups = [...new Set(SHORTCUTS.map((s) => s.group))];
  return (
    <div role="dialog" aria-modal="true" aria-label="Keyboard shortcuts" className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ backgroundColor: hexToRgba('#000000', 0.45) }} onClick={onClose}>
      <div className="w-full max-w-lg rounded-2xl fade-up" style={{ backgroundColor: c.surface, border: `1px solid ${c.hairline}` }} onClick={(e) => e.stopPropagation()}>
        <div className="flex items-center justify-between px-5 py-4" style={{ borderBottom: `1px solid ${c.hairline}` }}>
          <h2 className="text-sm font-semibold">Keyboard shortcuts</h2>
          <button onClick={onClose} aria-label="Close" className="focusable p-1 rounded" style={{ color: c.textTertiary }}><X size={16} /></button>
        </div>
        <div className="px-5 py-4 flex flex-col gap-4 max-h-[70vh] overflow-y-auto">
          {groups.map((g) => (
            <div key={g}>
              <p className="eyebrow mb-2" style={{ color: c.textTertiary }}>{g}</p>
              {SHORTCUTS.filter((s) => s.group === g).map((s) => (
                <div key={s.keys.join('+')} className="flex items-center justify-between py-1.5 text-sm" style={{ color: c.textSecondary }}>
                  <span>{s.label}</span>
                  <span className="flex items-center gap-1">{s.keys.map((k, i) => <kbd key={i} className="k">{k}</kbd>)}</span>
                </div>))}
            </div>))}
          <p className="text-[11px]" style={{ color: c.textTertiary }}>Shortcuts never fire while you type in a field. "G then O" means: press G, then O within a second.</p>
        </div>
      </div>
    </div>
  );
}
