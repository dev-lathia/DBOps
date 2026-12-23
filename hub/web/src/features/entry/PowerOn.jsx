// features/entry/PowerOn.jsx — Brand 2: plays once, right after signing in (never on a page reload; it replaces the Boot meter).
// On the background the login page already showed: the symbol builds large in the middle (the bars stream in, a beat, the play
// triangle runs out of them, a beat, the D closes), then shrinks and slides into its place as the line and the name wipe in, and
// the welcome line comes up. The app loads behind it the whole time; if it is not ready when the show ends, the light keeps
// blinking in the dot until it is. Any click or key skips it. Reduced motion: the logo and the line fade in, nothing moves.
import { useEffect, useRef, useState } from 'react';
import { EntryLockup } from './EntryLogo';
import { useReducedMotion } from './useReducedMotion';
import { isDemoEnabled } from '../../demo/mockFetch';

// t0 = when the show starts (s): the cinematic background is already on screen after the login page, so only a short breath
const T0 = { cine: 0.3, plain: 0 };
const END = { full: 5.7, reduced: 2.6 };          // seconds after t0 when it hands over (if the app is ready)

// ready = the app's first data has arrived; summary = e.g. "3 things need action" (null while unknown);
// onLeave = it starts to fade (the stage around it fades with it); onDone = it has faded out
export function PowerOn({ username, ready, summary, plain = false, onLeave, onDone }) {
  const reduced = useReducedMotion();
  const [out, setOut] = useState(false);
  const [timeUp, setTimeUp] = useState(false);
  const t0 = plain ? T0.plain : T0.cine;
  const doneRef = useRef(onDone); doneRef.current = onDone;
  const leaveRef = useRef(onLeave); leaveRef.current = onLeave;
  useEffect(() => { const t = setTimeout(() => setTimeUp(true), (t0 + (reduced ? END.reduced : END.full)) * 1000); return () => clearTimeout(t); }, [t0, reduced]);
  useEffect(() => { if (timeUp && (ready || isDemoEnabled())) setOut(true); }, [timeUp, ready]);
  useEffect(() => {
    if (out) { if (leaveRef.current) leaveRef.current(); const t = setTimeout(() => doneRef.current && doneRef.current(), 620); return () => clearTimeout(t); }
    const skip = (e) => { if (e.type === 'keydown' && ['Shift', 'Control', 'Alt', 'Meta', 'CapsLock'].includes(e.key)) return; setOut(true); };
    window.addEventListener('keydown', skip); window.addEventListener('pointerdown', skip);
    return () => { window.removeEventListener('keydown', skip); window.removeEventListener('pointerdown', skip); };
  }, [out]);
  const cls = ['dx-pwlayer', 'dx-go', plain && 'dx-isplain', reduced && 'dx-reduced', timeUp && !ready && 'dx-wait', out && 'dx-out'].filter(Boolean).join(' ');
  return (
    <div className={cls} style={{ '--t0': t0 + 's' }} role="status" aria-live="polite" aria-label="DBOps is starting">
      <div className="dx-ring" aria-hidden="true" />
      <div className="dx-pw"><EntryLockup variant="power" /></div>
      <div className="dx-sheen" aria-hidden="true" />
      <div className="dx-welcome">Welcome back, <b>{username}</b>{summary ? <> · {summary}</> : null}</div>
      {!isDemoEnabled() && <div className="dx-skip">Press any key to skip</div>}
    </div>
  );
}
