// paths.js — moved verbatim from agent.js (Batch 47, code reform D3a). Only `export` was added.
// The server folder (agent_install.sh lives next to it). Kept at this level so import.meta.url still points here.
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
