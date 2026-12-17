// database.js
//
// This file is the ONLY place that talks to the database directly.
// Everything else in the app (screens, buttons) calls functions from here.
//
// How it works, in plain terms:
// 1. sql.js loads a real SQLite engine into the browser (compiled to WASM).
// 2. The actual database file lives in the browser's IndexedDB storage,
//    so it survives page refreshes, closing the browser, and works fully offline.
// 3. Every time we change data, we save the updated database file back to IndexedDB.
// 4. Later, when we add cloud sync, this same database file format is what
//    gets compared against the server - no redesign needed.

import initSqlJs from 'sql.js';
import schemaSql from './schema.sql?raw';
import { runMigrations } from './migrations';

const DB_NAME = 'stockapp-db';
const STORE_NAME = 'sqlite-file';
const FILE_KEY = 'main';

let SQL = null;
let db = null;

// --- IndexedDB helpers (just for storing the raw SQLite file bytes) ---

function openIndexedDb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      req.result.createObjectStore(STORE_NAME);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

async function loadSavedFile() {
  const idb = await openIndexedDb();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).get(FILE_KEY);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}

async function persistFile(bytes) {
  const idb = await openIndexedDb();
  return new Promise((resolve, reject) => {
    const tx = idb.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(bytes, FILE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// --- Public API ---

export async function initDatabase() {
  if (db) return db;

  SQL = await initSqlJs({
    // loads the WASM file from node_modules via Vite's static asset handling
    locateFile: (file) => `/sql-wasm.wasm`,
  });

  const saved = await loadSavedFile();
  db = saved ? new SQL.Database(new Uint8Array(saved)) : new SQL.Database();

  // Run schema every time - all statements use IF NOT EXISTS, so this is safe
  // and lets us add new tables in later modules without wiping existing data.
  db.run(schemaSql);

  // Schema creates missing TABLES; this adds missing COLUMNS to tables that
  // already existed from an earlier version of the app on this device.
  await runMigrations();

  await saveToDisk();
  return db;
}

// After a restore the saved database has been replaced; until the page reloads, the
// OLD in-memory copy must never be written back over it.
let frozen = false;

export async function saveToDisk() {
  if (!db || frozen) return;
  const bytes = db.export();
  await persistFile(bytes);
}

// Run a query that returns rows (SELECT)
export function query(sql, params = []) {
  const stmt = db.prepare(sql);
  stmt.bind(params);
  const rows = [];
  while (stmt.step()) {
    rows.push(stmt.getAsObject());
  }
  stmt.free();
  return rows;
}

// Run a statement that changes data (INSERT/UPDATE/DELETE)
export async function run(sql, params = []) {
  db.run(sql, params);
  await saveToDisk();
}

// Runs a statement WITHOUT saving to disk afterwards. Only for bulk work
// (like startup migrations) where the caller saves once at the end.
export function runUnsaved(sql, params = []) {
  db.run(sql, params);
}

// Runs several statements as ONE all-or-nothing unit, then saves once. If any
// statement fails, everything already applied in the batch is rolled back, so
// e.g. a stock transfer can never take units out of one branch without
// putting them into the other.
export async function runBatch(statements) {
  db.run('BEGIN');
  try {
    for (const s of statements) db.run(s.sql, s.params || []);
    db.run('COMMIT');
  } catch (err) {
    try { db.run('ROLLBACK'); } catch { /* nothing to roll back */ }
    throw err;
  }
  await saveToDisk();
}

// The whole database as one file's worth of bytes (used by backup).
export function exportDatabase() {
  return db.export();
}

// Opens a COPY of some database bytes for inspection, leaving the live one alone.
export function openScratchDatabase(bytes) {
  return new SQL.Database(bytes);
}

// Replaces the saved database with these bytes (used by restore). From this moment
// the live in-memory copy is stale and is never saved again; the page must reload.
export async function overwriteSavedDatabase(bytes) {
  frozen = true;
  await persistFile(bytes);
}

export function __resetDatabaseForTests() {
  db = null;
  frozen = false;
}

export function isReady() {
  return !!db;
}
