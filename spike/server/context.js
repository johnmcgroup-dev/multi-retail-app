import { AsyncLocalStorage } from 'node:async_hooks';

// The data layer was written for ONE browser and keeps "who is logged in" in browser storage. A server handles
// many people at once, so each request gets its own private storage; the data layer cannot tell the difference,
// and one person's login can never leak into another's request.
export const requestStore = new AsyncLocalStorage();
export const inContext = (fn) => requestStore.run(new Map(), fn);

export function installRequestScopedStorage() {
  const s = () => requestStore.getStore();
  globalThis.localStorage = {
    getItem: (k) => s()?.get(k) ?? null,
    setItem: (k, v) => { s()?.set(k, String(v)); },
    removeItem: (k) => { s()?.delete(k); },
    clear: () => s()?.clear(),
  };
}
