import { __setIterationsForTests } from '../db/passwords.js';

// The app keeps its login token in the browser's storage; tests stand in for that here.
const store = new Map();
globalThis.localStorage = {
  getItem: (k) => (store.has(k) ? store.get(k) : null),
  setItem: (k, v) => { store.set(k, String(v)); },
  removeItem: (k) => { store.delete(k); },
  clear: () => store.clear(),
};
__setIterationsForTests(1000); // password hashing is deliberately slow in real use

// RLS mode only: the database is told the tenant of whoever is logged in, derived from their
// session on the server side (never from anything the browser can write).
import { setContextProvider, __rawDatabase } from '../db/database.js';
if (process.env.SPIKE_RLS === '1') {
  setContextProvider(async () => {
    const token = globalThis.localStorage.getItem('stockapp_session_token');
    if (!token) return '';
    const res = await __rawDatabase().query(
      'select u.tenant_id, u.role from sessions s join users u on u.id = s.user_id where s.token = $1', [token]);
    const u = res.rows[0];
    if (!u) return '';
    return u.role === 'super_admin' ? (globalThis.localStorage.getItem('stockapp_viewing_tenant_id') || '') : (u.tenant_id || '');
  });
}
