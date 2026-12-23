// Per-request context (client IP, user agent) made available to code that has no `req` — e.g. the ACT_RUN_LOG insert
// deep inside agent.js. AsyncLocalStorage follows the async call chain, so concurrent requests never see each other's data.
import { AsyncLocalStorage } from 'node:async_hooks';
export const als = new AsyncLocalStorage();
export const currentCtx = () => als.getStore() || {};
