// design/components/ErrorBoundary.jsx — Batch 45 (code reform D1c).
// Contains a render error to the PAGE, TAB or MAP that threw. Before this, any page error replaced the whole app with
// App.jsx's "Render Error" screen (sidebar, header and navigation gone; only a full reload helped).
//   scope   'page' | 'tab' | 'map' — only changes the wording
//   label   what failed, e.g. "Tablespaces" (shown to the user)
//   resetKey when it changes (another page / tab / database), the boundary clears itself and tries again
//   onHome  optional: a "Go to Overview" button (pages)      onClose  optional: a "Close" button (maps / dialogs)
// While nothing is wrong it renders its children as they are: no extra DOM, no visual change.
// App.jsx's boundary stays as the last resort for errors outside any page (the shell itself).
import { Component } from 'react';
import { AlertTriangle, Copy, RefreshCw } from 'lucide-react';
import { hexToRgba } from '../tokens';
import { copyText } from '../../lib/exportTables';

const WORD = { page: 'page', tab: 'tab', map: 'map' };

export class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null, stack: '', at: null, copied: false, open: false };
    this.retry = this.retry.bind(this);
    this.copy = this.copy.bind(this);
  }
  static getDerivedStateFromError(error) { return { error }; }
  componentDidCatch(error, info) {
    const stack = (info && info.componentStack) || '';
    this.setState({ stack, at: new Date() });
    // one line in the browser console with where it happened (the full error object follows)
    console.error('[DBOps] ' + (this.props.scope || 'page') + ' "' + (this.props.label || '?') + '" failed to render:', error);
  }
  componentDidUpdate(prev) {
    if (this.state.error && prev.resetKey !== this.props.resetKey) this.retry();
  }
  retry() { this.setState({ error: null, stack: '', at: null, copied: false, open: false }); }
  async copy() {
    const e = this.state.error;
    const text = [
      'DBOps ' + (this.props.scope || 'page') + ' error: ' + (this.props.label || '?'),
      'When: ' + (this.state.at ? this.state.at.toISOString() : '?'),
      'Where: ' + window.location.href,
      'Error: ' + String((e && e.message) || e),
      '', 'Stack:', String((e && e.stack) || ''), '', 'Components:', this.state.stack,
    ].join('\n');
    const ok = await copyText(text);
    this.setState({ copied: ok ? 'Copied' : 'Copy blocked by the browser' });
  }
  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    const { c, scope = 'page', label, onHome, onClose } = this.props;
    const word = WORD[scope] || 'page';
    const msg = String((error && error.message) || error).split('\n')[0].slice(0, 300);
    const btn = (onClick, children, primary) => (
      <button onClick={onClick} className="focusable inline-flex items-center gap-1.5 text-xs px-3 py-1.5 rounded-md"
        style={{ backgroundColor: primary ? c.signal : c.raised, color: primary ? c.onSignal : c.textPrimary, border: `1px solid ${primary ? c.signal : c.hairline}` }}>{children}</button>);
    return (
      <div role="alert" className="rounded-xl p-5 fade-up" style={{ backgroundColor: hexToRgba(c.crit, 0.06), border: `1px solid ${hexToRgba(c.crit, 0.4)}` }}>
        <div className="flex items-start gap-3">
          <AlertTriangle size={18} style={{ color: c.crit, flexShrink: 0, marginTop: 2 }} />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold" style={{ color: c.textPrimary }}>This {word} could not be shown{label ? ': ' + label : ''}</p>
            <p className="text-xs mt-1" style={{ color: c.textSecondary }}>
              Something in it failed while drawing. The rest of DBOps keeps working{scope === 'tab' ? ' — the other tabs of this database too' : ''}. Nothing was changed on any database.
            </p>
            <p className="text-xs mono mt-2 px-2.5 py-1.5 rounded-md" style={{ backgroundColor: c.raised, color: c.crit, wordBreak: 'break-word' }}>{msg}</p>
            <div className="flex flex-wrap items-center gap-2 mt-3">
              {btn(this.retry, <><RefreshCw size={12} />Try again</>, true)}
              {onHome && btn(() => { this.retry(); onHome(); }, 'Go to Overview')}
              {onClose && btn(() => { this.retry(); onClose(); }, 'Close')}
              {btn(this.copy, <><Copy size={12} />Copy details</>)}
              {this.state.copied && <span className="text-[11px]" style={{ color: c.textTertiary }}>{this.state.copied}</span>}
              <button onClick={() => this.setState({ open: !this.state.open })} className="focusable text-[11px] ml-auto" style={{ color: c.textTertiary }}>{this.state.open ? 'Hide' : 'Show'} technical details</button>
            </div>
            {this.state.open && (
              <pre className="text-[11px] mono mt-3 p-3 rounded-md overflow-auto" style={{ backgroundColor: c.void, color: c.textSecondary, maxHeight: 260, border: `1px solid ${c.hairline}` }}>
                {String((error && error.stack) || error)}{this.state.stack}
              </pre>)}
          </div>
        </div>
      </div>
    );
  }
}
