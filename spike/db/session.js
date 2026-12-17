// GENERATED from src/db/session.js by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.
// session.js
//
// WHO is logged in, and which tenant / branch they are working in. This file is
// the ONLY place that touches localStorage, and the ONLY place every other data
// file should ask "who am I, and which tenant / branch am I scoped to?".
//
// Being logged in means holding a long random session token that matches a live,
// unexpired row in the sessions table. (Before, the browser stored just a user
// id, which anyone could type in by hand to become anyone.) When the cloud server
// arrives, this file is what gets replaced with server-issued sessions.

import { query, run, runUnsaved } from './database';
import { newId } from './id';

export const SESSION_STORAGE_KEY = 'stockapp_session_token';
const LEGACY_USER_KEY = 'stockapp_current_user_id'; // the old marker: never trusted, and removed on sight
const VIEWING_TENANT_KEY = 'stockapp_viewing_tenant_id'; // super_admin only
const VIEWING_BRANCH_KEY = 'stockapp_viewing_branch_id'; // owner/admin/super_admin only
const ALL_BRANCHES = 'ALL';

// A session ends 12 hours after login at the latest, or sooner after 2 hours with no activity.
export const SESSION_RULES = { ABSOLUTE_HOURS: 12, IDLE_MINUTES: 120, TOUCH_EVERY_SECONDS: 60 };

function randomToken() {
  const bytes = crypto.getRandomValues(new Uint8Array(32)); // 256 bits: unguessable
  return [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
}

// Called by the login functions once someone has PROVED who they are.
export async function startSession(userId) {
  const now = new Date();
  const token = randomToken();
  await run(`DELETE FROM sessions WHERE expires_at < ?`, [now.toISOString()]); // tidy up old ones
  await run(
    `INSERT INTO sessions (id, token, user_id, created_at, last_active_at, expires_at) VALUES (?, ?, ?, ?, ?, ?)`,
    [newId('sess'), token, userId, now.toISOString(), now.toISOString(),
      new Date(now.getTime() + SESSION_RULES.ABSOLUTE_HOURS * 3600000).toISOString()]
  );
  localStorage.removeItem(LEGACY_USER_KEY);
  localStorage.setItem(SESSION_STORAGE_KEY, token);
  return token;
}

export async function endAllSessions(userId) {
  await run(`DELETE FROM sessions WHERE user_id = ?`, [userId]);
}

// Everything except the one in use right now (after a password change).
export async function endOtherSessions(userId) {
  await run(`DELETE FROM sessions WHERE user_id = ? AND token != ?`, [userId, localStorage.getItem(SESSION_STORAGE_KEY) || '']);
}

let lastTouch = 0;
// Records that the person is still here, so the idle timer restarts. Cheap: it
// writes to the live database at most once a minute and does not trigger a full save.
export async function touchSession() {
  const token = localStorage.getItem(SESSION_STORAGE_KEY);
  if (!token) return;
  const now = Date.now();
  if (now - lastTouch < SESSION_RULES.TOUCH_EVERY_SECONDS * 1000) return;
  lastTouch = now;
  try { await runUnsaved(`UPDATE sessions SET last_active_at = ? WHERE token = ?`, [new Date(now).toISOString(), token]); } catch { /* database not ready */ }
}

export async function logout() {
  const token = localStorage.getItem(SESSION_STORAGE_KEY);
  if (token) {
    try { await runUnsaved(`DELETE FROM sessions WHERE token = ?`, [token]); } catch { /* database not ready */ }
  }
  localStorage.removeItem(SESSION_STORAGE_KEY);
  localStorage.removeItem(LEGACY_USER_KEY);
  localStorage.removeItem(VIEWING_TENANT_KEY);
  localStorage.removeItem(VIEWING_BRANCH_KEY);
}

// The logged-in user, or null. Valid only if the token matches a session that has
// not expired, has not sat idle too long, and whose account is still active and
// verified. Never includes the password hash.
export async function getCurrentUser() {
  const token = localStorage.getItem(SESSION_STORAGE_KEY);
  if (!token) return null;
  let row;
  try {
    row = (await query(
      `SELECT u.id, u.tenant_id, u.branch_id, u.name, u.email, u.role, u.status, u.email_verified,
              u.must_change_password, u.created_at, s.expires_at, s.last_active_at
       FROM sessions s JOIN users u ON u.id = s.user_id WHERE s.token = ?`,
      [token]
    ))[0];
  } catch { return null; } // database not ready yet
  if (!row) return null;

  const now = Date.now();
  if (new Date(row.expires_at).getTime() <= now) return null;
  if (now - new Date(row.last_active_at).getTime() > SESSION_RULES.IDLE_MINUTES * 60000) return null;
  if (row.status === 'suspended' || !row.email_verified) return null;

  await touchSession();
  // eslint-disable-next-line no-unused-vars
  const { expires_at, last_active_at, ...user } = row;
  return user;
}

export async function getCurrentUserId() {
  return (await getCurrentUser())?.id ?? null;
}

export async function isLoggedIn() {
  return !!await getCurrentUser();
}

export async function getViewingTenantId() {
  const user = await getCurrentUser();
  if (!user) return null;
  if (user.role !== 'super_admin') return user.tenant_id;
  return localStorage.getItem(VIEWING_TENANT_KEY) || null;
}

// Changing tenant always resets the branch choice - a branch id from one
// tenant must never carry over into another.
export function setViewingTenantId(tenantId) {
  localStorage.setItem(VIEWING_TENANT_KEY, tenantId);
  localStorage.removeItem(VIEWING_BRANCH_KEY);
}

export function clearViewingTenant() {
  localStorage.removeItem(VIEWING_TENANT_KEY);
  localStorage.removeItem(VIEWING_BRANCH_KEY);
}

// Throws loudly rather than silently querying with a null tenant.
export async function getCurrentTenantId() {
  const tenantId = await getViewingTenantId();
  if (!tenantId) {
    throw new Error('No tenant selected. This should not happen once logged in with a tenant chosen.');
  }
  return tenantId;
}

// --- Branch scope ---

// The tenant's default branch: its oldest active one.
export async function getDefaultBranchId(tenantId) {
  const rows = await query(
    `SELECT id FROM branches WHERE tenant_id = ? AND is_active = 1 ORDER BY created_at ASC, rowid ASC LIMIT 1`,
    [tenantId]
  );
  return rows[0]?.id || null;
}

async function branchInTenant(branchId, tenantId, activeOnly) {
  const rows = await query(
    `SELECT id FROM branches WHERE id = ? AND tenant_id = ? ${activeOnly ? 'AND is_active = 1' : ''}`,
    [branchId, tenantId]
  );
  return rows.length > 0;
}

// Which branch the app is acting on right now.
//  - manager / cashier: locked to their assigned branch (or the tenant's
//    default if none was assigned). They cannot choose another.
//  - owner / admin / super_admin: whichever branch they picked in the
//    switcher, or null meaning "all branches combined" (read-only views).
export async function getCurrentBranchId() {
  const user = await getCurrentUser();
  if (!user) return null;
  const tenantId = await getViewingTenantId();
  if (!tenantId) return null;

  if (!isElevated(user.role)) {
    if (user.branch_id && await branchInTenant(user.branch_id, tenantId, false)) return user.branch_id;
    return await getDefaultBranchId(tenantId);
  }

  const stored = localStorage.getItem(VIEWING_BRANCH_KEY);
  if (stored === ALL_BRANCHES) return null;
  if (stored && await branchInTenant(stored, tenantId, true)) return stored;
  return await getDefaultBranchId(tenantId);
}

// null means "all branches". Only meaningful for elevated roles - everyone
// else is locked regardless of what is stored here.
export function setViewingBranchId(branchId) {
  localStorage.setItem(VIEWING_BRANCH_KEY, branchId || ALL_BRANCHES);
}

// For anything that WRITES branch data (a sale, a restock, a payment): there
// must be one specific branch, never "all".
export async function requireBranchId() {
  const id = await getCurrentBranchId();
  if (!id) throw new Error('Select a specific branch first - you are currently viewing all branches combined.');
  return id;
}

// SQL helper: restrict a query to the current branch when one is selected,
// or leave it unrestricted when viewing all branches.
export async function branchFilter(column) {
  const b = await getCurrentBranchId();
  return b ? { sql: ` AND ${column} = ?`, params: [b] } : { sql: '', params: [] };
}

// --- Role permission matrix ---
// super_admin: every page, every tenant, every branch.
// owner / admin: every page, within their own tenant (all branches).
// manager: POS, Products, Customers, Expenses, Transfers - own branch only.
// cashier: POS and Sales History - own branch only.
const PAGE_ACCESS = {
  products: ['super_admin', 'owner', 'admin', 'manager'],
  pos: ['super_admin', 'owner', 'admin', 'manager', 'cashier'],
  history: ['super_admin', 'owner', 'admin', 'manager', 'cashier'],
  customers: ['super_admin', 'owner', 'admin', 'manager'],
  expenses: ['super_admin', 'owner', 'admin', 'manager'],
  transfers: ['super_admin', 'owner', 'admin', 'manager'],
  suppliers: ['super_admin', 'owner', 'admin', 'manager'],
  purchases: ['super_admin', 'owner', 'admin', 'manager'],
  branches: ['super_admin', 'owner', 'admin'],
  reports: ['super_admin', 'owner', 'admin'],
  users: ['super_admin', 'owner', 'admin'],
  settings: ['super_admin', 'owner', 'admin'],
  backup: ['super_admin'],
  returns: ['super_admin', 'owner', 'admin', 'manager'],
  lowstock: ['super_admin', 'owner', 'admin', 'manager'],
  import: ['super_admin', 'owner', 'admin', 'manager'],
};

export function canAccessPage(role, pageKey) {
  const allowed = PAGE_ACCESS[pageKey];
  return allowed ? allowed.includes(role) : false;
}

export function isElevated(role) {
  return role === 'super_admin' || role === 'owner' || role === 'admin';
}
