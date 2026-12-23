import { useState, useEffect, Component } from 'react';
import OpsDashboard from './OpsDashboard.jsx';
import LoginPage from './LoginPage.jsx';
import './index.css';

// ErrorBoundary: catches render errors and shows the message instead of a blank page
class ErrorBoundary extends Component {
  constructor(props) { super(props); this.state = { error: null }; }
  static getDerivedStateFromError(error) { return { error }; }
  render() {
    if (this.state.error) {
      return (
        <div style={{ minHeight: '100vh', background: '#0B0E13', color: '#F1515F',
                     display: 'flex', flexDirection: 'column', alignItems: 'center',
                     justifyContent: 'center', fontFamily: 'monospace', padding: 20 }}>
          <h2 style={{ color: '#F1515F' }}>Render Error</h2>
          <pre style={{ color: '#8992A3', fontSize: 12, maxWidth: '90%', overflow: 'auto',
                        textAlign: 'left', marginTop: 12 }}>{String(this.state.error && this.state.error.stack || this.state.error)}</pre>
          <button onClick={() => window.location.reload()}
            style={{ marginTop: 20, padding: '8px 20px', background: '#5B8CFF', color: '#fff',
                    border: 'none', borderRadius: 6, cursor: 'pointer' }}>Reload</button>
        </div>
      );
    }
    return this.props.children;
  }
}

async function fetchMe() {
  try {
    const r = await fetch('/api/auth/me');
    if (!r.ok) return null;
    return await r.json();
  } catch { return null; }
}

export default function App() {
  const [user, setUser] = useState(undefined);

  useEffect(() => { fetchMe().then(setUser); }, []);

  if (user === undefined) {
    return (
      <div style={{ minHeight: '100vh', background: '#0B0E13', color: '#8992A3', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
        Loading…
      </div>
    );
  }
  const handleLogin = async (creds) => {
    // After login, fetch /api/auth/me to get the full user object (incl. perms)
    try {
      const r = await fetch('/api/auth/me');
      if (r.ok) { const me = await r.json(); setUser(me); return; }
    } catch {}
    setUser(creds); // fallback
  };
  if (!user) return <ErrorBoundary><LoginPage onLogin={handleLogin} /></ErrorBoundary>;
  const handleLogout = async () => {
    // Actually end the session on the server (deletes it + clears the cookie). Without this the
    // cookie stays valid, so a page refresh re-runs /api/auth/me and silently re-opens the dashboard.
    setUser(null);
    try { await fetch('/api/auth/logout', { method: 'POST', credentials: 'include' }); } catch {}
  };
  return <ErrorBoundary key={user.username}><OpsDashboard user={user} onLogout={handleLogout} /></ErrorBoundary>;
}
