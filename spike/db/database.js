import { PGlite } from '@electric-sql/pglite';
import { AsyncLocalStorage } from 'node:async_hooks';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { translateSql } from './translateSql.js';

// RLS mode (SPIKE_RLS=1): connect as a restricted role, and tell the database which tenant every
// request belongs to. The tenant comes from a provider the application registers.
const RLS = process.env.SPIKE_RLS === '1';
const RLS_SCHEMA = RLS ? readFileSync(fileURLToPath(new URL('./schema.rls.sql', import.meta.url)), 'utf8') : '';
let contextProvider = null;
export function setContextProvider(fn) { contextProvider = fn; }
const tenantStore = new AsyncLocalStorage();
export function withTenant(tenantId, fn) { return tenantStore.run(tenantId, fn); } // for this request only

// One connection is shared by every request here, so "set the tenant" and "run the statement" must not be
// interleaved with another request's pair. (With a real connection pool each request holds its own connection.)
let queue = Promise.resolve();
function exclusive(fn) { const next = queue.then(fn, fn); queue = next.catch(() => {}); return next; }

async function applyTenant() {
  if (!RLS) return;
  const tenant = tenantStore.getStore() ?? ((await contextProvider?.()) || '');
  await db.query("select set_config('app.tenant_id', $1, false)", [tenant]);
}

// The same few functions the app's data layer already uses, but asynchronous and backed
// by PostgreSQL (here the embedded engine, so every test file gets its own private database).
// On a real server this file becomes a connection pool; nothing else changes.
const SCHEMA = readFileSync(fileURLToPath(new URL('./schema.pg.sql', import.meta.url)), 'utf8');
let db = null;

export async function initDatabase() {
  db = new PGlite({ parsers: { 20: (v) => parseInt(v, 10), 1700: (v) => parseFloat(v) } });
  await db.exec(SCHEMA);
  if (RLS) { await db.exec(RLS_SCHEMA); await db.exec('SET ROLE app_user'); }
}
export function query(sql, params = []) {
  return exclusive(async () => {
    await applyTenant();
    return (await db.query(translateSql(sql), params)).rows;
  });
}
// Tests force a failure part-way through a save with a SQLite trigger:
//   CREATE TRIGGER x BEFORE INSERT ON t WHEN <cond> BEGIN SELECT RAISE(ABORT, 'msg'); END;
// PostgreSQL spells that differently (a function plus a trigger, and no subqueries in WHEN),
// so it is rewritten here. Used by tests only.
const triggerTables = new Map();
async function handleTriggerSql(sql) {
  const c = sql.match(/^\s*CREATE TRIGGER\s+(\w+)\s+BEFORE\s+(INSERT|UPDATE|DELETE)\s+ON\s+(\w+)\s*(?:WHEN\s+([\s\S]+?))?\s*BEGIN\s+SELECT\s+RAISE\(ABORT,\s*'([^']*)'\)\s*;\s*END;?\s*$/i);
  if (c) {
    const [, name, event, table, cond, message] = c;
    triggerTables.set(name, table);
    const when = cond ? `IF (${translateSql(cond)}) THEN RAISE EXCEPTION '${message}'; END IF;` : `RAISE EXCEPTION '${message}';`;
    if (RLS) await db.exec('RESET ROLE');
    await db.exec(`CREATE FUNCTION ${name}_fn() RETURNS trigger AS $$ BEGIN ${when} RETURN NEW; END $$ LANGUAGE plpgsql;
                   CREATE TRIGGER ${name} BEFORE ${event} ON ${table} FOR EACH ROW EXECUTE FUNCTION ${name}_fn();`);
    if (RLS) await db.exec('SET ROLE app_user');
    return true;
  }
  const d = sql.match(/^\s*DROP TRIGGER\s+(?:IF EXISTS\s+)?(\w+)\s*;?\s*$/i);
  if (d && triggerTables.has(d[1])) {
    if (RLS) await db.exec('RESET ROLE');
    await db.exec(`DROP TRIGGER ${d[1]} ON ${triggerTables.get(d[1])}; DROP FUNCTION ${d[1]}_fn();`);
    if (RLS) await db.exec('SET ROLE app_user');
    triggerTables.delete(d[1]);
    return true;
  }
  return false;
}

export async function run(sql, params = []) {
  if (await handleTriggerSql(sql)) return;
  await exclusive(async () => {
    await applyTenant();
    await db.query(translateSql(sql), params);
  });
}
export function runBatch(statements) {
  return exclusive(async () => {
    await applyTenant();
    await db.transaction(async (tx) => {
      for (const st of statements) await tx.query(translateSql(st.sql), st.params || []);
    });
  });
}
export const runUnsaved = run;
export async function saveToDisk() {}
export function isReady() { return db !== null; }
export function __resetDatabaseForTests() { db = null; }
export function __rawDatabase() { return db; }
