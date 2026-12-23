// hooks/usePip.js — moved verbatim from OpsDashboard.jsx (Batch 44, code reform D1b). Only `export` was added.
import { createContext, useContext } from 'react';

// Picture-in-Picture DR watch control: provided by the app shell so any Data Guard tab can start/stop
// the floating live-DR widget without prop-drilling through the detail tree.
export const PipCtx = createContext({ activeFor: null, start: () => {}, stop: () => {} });
export function usePip() { return useContext(PipCtx); }
