// GENERATED from src/db/users.js by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.
import { query, run, runBatch } from './database';
import { newId } from './id';
import { startSession, endAllSessions, endOtherSessions, setViewingTenantId, getCurrentUser, isElevated } from './session';
import { ensureDefaultBranch } from './branches';
import { withTenant } from './database';
import { sendVerificationEmail } from './emailService';
import {
  hashPassword, verifyPassword, validatePassword, generateTemporaryPassword, generateRecoveryCode, normalizeRecoveryCode,
} from './passwords';

// --- Email addresses ---

const EMAIL_PATTERN = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)*\.[^\s@.]{2,}$/;

export function normalizeEmail(email) {
  return String(email || '').trim().toLowerCase();
}

// A basic format check: something@domain.tld. It stops typos and obvious junk
// ("jargon", "a@b", "x y@z.com"). It cannot tell whether the address is REAL
// or belongs to the person - that is what the verification code is for.
export function isValidEmail(email) {
  const e = String(email || '').trim();
  return e.length <= 254 && EMAIL_PATTERN.test(e);
}

function assertValidEmail(email) {
  if (!isValidEmail(email)) throw new Error('Enter a valid email address, like name@example.com.');
}

// --- Email verification ---
// A new account cannot log in until its email address has been confirmed with
// a one-time code. Codes last 15 minutes and allow 5 wrong attempts; asking
// for a new code cancels the old one.
const CODE_TTL_MINUTES = 15;
const MAX_ATTEMPTS = 5;

function generateVerificationCode() {
  return String(crypto.getRandomValues(new Uint32Array(1))[0] % 1000000).padStart(6, '0');
}

async function issueVerificationCode(user) {
  const code = generateVerificationCode();
  await runBatch([
    { sql: `UPDATE email_verifications SET used_at = datetime('now') WHERE user_id = ? AND used_at IS NULL`, params: [user.id] },
    {
      sql: `INSERT INTO email_verifications (id, user_id, code, expires_at) VALUES (?, ?, ?, ?)`,
      params: [newId('ver'), user.id, code, new Date(Date.now() + CODE_TTL_MINUTES * 60000).toISOString()],
    },
  ]);
  const sent = await sendVerificationEmail({ email: user.email, code });
  return sent.devCode || null; // only ever set while no real email can be sent
}

// Removes what must never leave this file (the password and recovery hashes).
function publicUser(row) {
  if (!row) return null;
  // eslint-disable-next-line no-unused-vars
  const { password_hash, recovery_hash, ...safe } = row;
  return safe;
}

async function logIn(user) {
  await startSession(user.id);
  // super_admin picks which tenant to look at next; everyone else is locked to theirs
  if (user.role !== 'super_admin') setViewingTenantId(user.tenant_id);
}

async function hashNewPassword(password, who) {
  const problem = validatePassword(password, who);
  if (problem) throw new Error(problem);
  return await hashPassword(password);
}

// Confirms the code, marks the account verified and logs the person in.
// Deliberately refuses an already-verified account: otherwise this function
// would be a way to log in as anyone without any credential at all.
export async function verifyEmail({ email, code }) {
  const user = (await query(`SELECT * FROM users WHERE email = ?`, [normalizeEmail(email)]))[0];
  if (!user) throw new Error('No account found with that email.');
  if (user.status === 'suspended') throw new Error('This account has been suspended.');
  if (user.email_verified) throw new Error('This email is already verified. Please log in.');

  const v = (await query(
    `SELECT * FROM email_verifications WHERE user_id = ? AND used_at IS NULL ORDER BY created_at DESC, rowid DESC LIMIT 1`,
    [user.id]
  ))[0];
  if (!v) throw new Error('No verification code is pending. Please request a new one.');
  if (new Date(v.expires_at).getTime() < Date.now()) throw new Error('This code has expired. Please request a new one.');
  if (v.attempts >= MAX_ATTEMPTS) throw new Error('Too many incorrect attempts. Please request a new code.');

  if (String(code || '').trim() !== v.code) {
    await run(`UPDATE email_verifications SET attempts = attempts + 1 WHERE id = ?`, [v.id]);
    const left = MAX_ATTEMPTS - (v.attempts + 1);
    throw new Error(left > 0 ? `Incorrect code. ${left} attempt(s) left.` : 'Too many incorrect attempts. Please request a new code.');
  }

  await runBatch([
    { sql: `UPDATE users SET email_verified = 1 WHERE id = ?`, params: [user.id] },
    { sql: `UPDATE email_verifications SET used_at = datetime('now') WHERE id = ?`, params: [v.id] },
  ]);
  await logIn(user);
  return publicUser({ ...user, email_verified: 1 });
}

// Sends a fresh code. Says nothing about whether the account exists or is
// already verified (returns null either way), so it can't be used to probe
// which emails are registered.
export async function resendVerificationCode(email) {
  const user = (await query(`SELECT * FROM users WHERE email = ?`, [normalizeEmail(email)]))[0];
  if (!user || user.email_verified || user.status === 'suspended') return null;
  return await issueVerificationCode(user);
}

// --- Super Admin bootstrap ---
// The very first time this app runs anywhere with no users at all, it asks
// for ONE Super Admin (the developer/operator) to be created. Regular sign-up
// never creates a super_admin - that would let anyone claim cross-tenant
// access, which defeats the whole point of the role.
export async function superAdminExists() {
  const rows = await query(`SELECT id FROM users WHERE role = 'super_admin' LIMIT 1`);
  return rows.length > 0;
}

export async function createSuperAdmin({ name, email, password }) {
  if (await superAdminExists()) throw new Error('A Super Admin account already exists.');
  assertValidEmail(email);
  const passwordHash = await hashNewPassword(password, { email, name });
  const recoveryCode = generateRecoveryCode();
  const recoveryHash = await hashPassword(normalizeRecoveryCode(recoveryCode));
  const id = newId('user');
  // The very first account is created by whoever is setting the system up, with
  // nobody before them to verify against, so it starts verified.
  await run(
    `INSERT INTO users (id, tenant_id, name, email, role, status, email_verified, password_hash, password_changed_at, recovery_hash)
     VALUES (?, NULL, ?, ?, 'super_admin', 'active', 1, ?, datetime('now'), ?)`,
    [id, name, normalizeEmail(email), passwordHash, recoveryHash]
  );
  await logIn({ id, role: 'super_admin' });
  // The recovery code is returned ONCE and only its hash is kept. It is the only
  // way back in if this password is forgotten, since there is no email to reset by.
  return { userId: id, recoveryCode };
}

function generateInviteCode() {
  // Short, human-typeable code - not a security secret by itself (it's
  // single-use and tied to one tenant), just easy to read over the phone
  // or paste into a message.
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I to avoid confusion
  let code = '';
  for (let i = 0; i < 8; i++) code += chars[Math.floor(Math.random() * chars.length)];
  return code.slice(0, 4) + '-' + code.slice(4);
}

const LEGACY_TENANT_ID = 'tenant_demo'; // used by every module before this one, with no login system

// Before this module, the app ran as a single hardcoded tenant with no
// login - so anyone who has already been using it has real products, sales,
// customers and expenses sitting under that one tenant id, with no user
// ever attached to it. The FIRST sign-up after this update should adopt
// that existing data rather than silently orphaning it under an id nothing
// points to anymore. Every sign-up after that creates a genuinely new,
// empty tenant as normal, since the legacy one will already have an owner.
async function findUnclaimedLegacyTenant() {
  const rows = await query(`SELECT * FROM tenants WHERE id = ?`, [LEGACY_TENANT_ID]);
  if (rows.length === 0) return null;
  const hasOwner = await query(`SELECT id FROM users WHERE tenant_id = ? LIMIT 1`, [LEGACY_TENANT_ID]);
  return hasOwner.length === 0 ? rows[0] : null;
}

export async function hasUnclaimedLegacyData() {
  return !!await findUnclaimedLegacyTenant();
}

// --- Sign up: creates a brand NEW tenant with this person as its Owner
// (or adopts pre-existing legacy data the very first time, see above).
// This is what happens when someone signs up WITHOUT an invite code.
export async function signUpAsNewTenantOwner({ tenantName, name, email, password }) {
  assertValidEmail(email);
  const passwordHash = await hashNewPassword(password, { email, name });
  const existing = await query(`SELECT id FROM users WHERE email = ?`, [normalizeEmail(email)]);
  if (existing.length > 0) throw new Error('An account with this email already exists. Try logging in instead.');

  const legacyTenant = await findUnclaimedLegacyTenant();
  let tenantId;
  if (legacyTenant) {
    tenantId = legacyTenant.id;
    await run(`UPDATE tenants SET name = ? WHERE id = ?`, [tenantName, tenantId]);
  } else {
    tenantId = newId('tenant');
    await run(`INSERT INTO tenants (id, name) VALUES (?, ?)`, [tenantId, tenantName]);
  }
  await withTenant(tenantId, () => ensureDefaultBranch(tenantId)); // every tenant always has at least one branch

  const userId = newId('user');
  await run(
    `INSERT INTO users (id, tenant_id, name, email, role, status, email_verified, password_hash, password_changed_at)
     VALUES (?, ?, ?, ?, 'owner', 'active', 0, ?, datetime('now'))`,
    [userId, tenantId, name, normalizeEmail(email), passwordHash]
  );

  // Not logged in yet: the email must be verified first.
  const devCode = await issueVerificationCode({ id: userId, email: normalizeEmail(email) });
  return { tenantId, userId, adoptedExistingData: !!legacyTenant, verificationRequired: true, devCode };
}

// --- Invite codes: generated by an Owner/Admin, used by a new staff sign-up ---

// --- Who may manage accounts ---
const RANK = { super_admin: 4, owner: 3, admin: 2, manager: 1, cashier: 1 };

async function requireElevated() {
  const me = await getCurrentUser();
  if (!me || !isElevated(me.role)) throw new Error('Only an Owner or Admin can do that.');
  return me;
}

function assertOwnBusiness(me, tenantId) {
  if (me.role !== 'super_admin' && me.tenant_id !== tenantId) throw new Error('That business is not yours to manage.');
}

// The account must be in the person's own business (a Super Admin: any), must not
// be the Super Admin, and must rank BELOW the person managing it.
async function manageableUser(me, userId) {
  const target = (await query(`SELECT * FROM users WHERE id = ?`, [userId]))[0];
  if (!target) throw new Error('User not found.');
  if (target.role === 'super_admin') throw new Error('The Super Admin account cannot be changed here.');
  if (me.role !== 'super_admin' && target.tenant_id !== me.tenant_id) throw new Error('User not found in this business.');
  if (RANK[me.role] <= RANK[target.role]) throw new Error('You cannot manage an account at your level or above.');
  return target;
}

export async function listInviteCodes(tenantId) {
  const me = await requireElevated();
  assertOwnBusiness(me, tenantId);
  return await query(
    `SELECT i.*, b.name AS branch_name FROM invite_codes i LEFT JOIN branches b ON b.id = i.branch_id
     WHERE i.tenant_id = ? ORDER BY i.created_at DESC, i.rowid DESC`,
    [tenantId]
  );
}

export async function createInviteCode({ tenantId, role, branchId = null }) {
  const me = await requireElevated();
  assertOwnBusiness(me, tenantId);
  if (!['admin', 'manager', 'cashier'].includes(role)) throw new Error('Invalid role for an invite.');
  if (RANK[role] >= RANK[me.role]) throw new Error('You cannot invite someone to a role at or above your own.');

  // Only staff roles are tied to one branch; an Admin sees every branch.
  let finalBranchId = null;
  if (role !== 'admin' && branchId) {
    const ok = await query(`SELECT id FROM branches WHERE id = ? AND tenant_id = ? AND is_active = 1`, [branchId, tenantId]);
    if (ok.length === 0) throw new Error('That branch is not available for this business.');
    finalBranchId = branchId;
  }
  const id = newId('inv');
  const code = generateInviteCode();
  await run(
    `INSERT INTO invite_codes (id, tenant_id, code, role, branch_id, created_by) VALUES (?, ?, ?, ?, ?, ?)`,
    [id, tenantId, code, role, finalBranchId, me.id]
  );
  return code;
}

export async function revokeInviteCode(id) {
  const me = await requireElevated();
  const invite = (await query(`SELECT tenant_id FROM invite_codes WHERE id = ?`, [id]))[0];
  if (!invite) throw new Error('Invite code not found.');
  assertOwnBusiness(me, invite.tenant_id);
  await run(`UPDATE invite_codes SET revoked = 1 WHERE id = ?`, [id]);
}

// --- Join with an invite code: assigns the new user to the SAME tenant the
// code belongs to, with the role the code specifies. The tenant id is never
// typed or chosen by the joining person - it comes entirely from the code,
// per the requirement that tenant assignment is automatic, not self-selected.
export async function joinWithInviteCode({ code, name, email, password }) {
  const normalizedCode = code.trim().toUpperCase();
  const rows = await query(`SELECT * FROM invite_codes WHERE code = ?`, [normalizedCode]);
  const invite = rows[0];

  if (!invite) throw new Error('Invite code not found.');
  if (invite.revoked) throw new Error('This invite code has been revoked.');
  if (invite.used_by) throw new Error('This invite code has already been used.');

  assertValidEmail(email);
  const passwordHash = await hashNewPassword(password, { email, name });
  const existing = await query(`SELECT id FROM users WHERE email = ?`, [normalizeEmail(email)]);
  if (existing.length > 0) throw new Error('An account with this email already exists. Try logging in instead.');

  const userId = newId('user');
  await run(
    `INSERT INTO users (id, tenant_id, branch_id, name, email, role, status, email_verified, password_hash, password_changed_at)
     VALUES (?, ?, ?, ?, ?, ?, 'active', 0, ?, datetime('now'))`,
    [userId, invite.tenant_id, invite.branch_id, name, normalizeEmail(email), invite.role, passwordHash]
  );
  await run(`UPDATE invite_codes SET used_by = ?, used_at = datetime('now') WHERE id = ?`, [userId, invite.id]);

  // Not logged in yet: the email must be verified first.
  const devCode = await issueVerificationCode({ id: userId, email: normalizeEmail(email) });
  return { userId, verificationRequired: true, devCode };
}

// --- Logging in ---
// Wrong guesses are counted per email address (whether or not it exists, so the
// count reveals nothing about which addresses have accounts). Five in a row lock
// that address for 15 minutes; while locked even the right password is refused.
const MAX_FAILED_LOGINS = 5;
const LOCKOUT_MINUTES = 15;
const BAD_CREDENTIALS = 'Incorrect email or password.';

async function assertNotLocked(email) {
  const row = (await query(`SELECT locked_until FROM login_attempts WHERE email = ?`, [email]))[0];
  const ms = row?.locked_until ? new Date(row.locked_until).getTime() - Date.now() : 0;
  if (ms > 0) {
    const mins = Math.ceil(ms / 60000);
    const err = new Error(`Too many failed attempts. Try again in ${mins} minute${mins === 1 ? '' : 's'}.`);
    err.code = 'LOCKED';
    throw err;
  }
}

async function failAndMaybeLock(email, message = BAD_CREDENTIALS) {
  const row = (await query(`SELECT failures, locked_until FROM login_attempts WHERE email = ?`, [email]))[0];
  const lockExpired = row?.locked_until && new Date(row.locked_until).getTime() <= Date.now();
  const failures = (!row || lockExpired ? 0 : row.failures) + 1; // an expired lock starts the count over
  const lockedUntil = failures >= MAX_FAILED_LOGINS ? new Date(Date.now() + LOCKOUT_MINUTES * 60000).toISOString() : null;
  await run(
    `INSERT INTO login_attempts (email, failures, locked_until, updated_at) VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT(email) DO UPDATE SET failures = excluded.failures, locked_until = excluded.locked_until, updated_at = excluded.updated_at`,
    [email, failures, lockedUntil]
  );
  if (failures >= MAX_FAILED_LOGINS) {
    const err = new Error(`Too many failed attempts. Try again in ${LOCKOUT_MINUTES} minutes.`);
    err.code = 'LOCKED';
    throw err;
  }
  throw new Error(message);
}

async function clearFailedAttempts(email) {
  await run(`DELETE FROM login_attempts WHERE email = ?`, [email]);
}

// An address with no account still costs the same time to check, so a fast "no"
// does not give away which addresses exist.
let dummyHashPromise = null;
const dummyHash = async () => (dummyHashPromise ??= await hashPassword('not-a-real-password'));

// Checks an email + password together. Wrong email and wrong password look identical.
async function verifyCredentials(email, password, badMessage = BAD_CREDENTIALS) {
  const clean = normalizeEmail(email);
  await assertNotLocked(clean);
  const user = (await query(`SELECT * FROM users WHERE email = ?`, [clean]))[0];
  const ok = await verifyPassword(String(password || ''), user?.password_hash || (await dummyHash()));
  if (!user || !user.password_hash || !ok) await failAndMaybeLock(clean, badMessage);
  return { user, clean };
}

function codedError(message, code) {
  const err = new Error(message);
  err.code = code;
  return err;
}

export async function loginByEmail(email, password) {
  const clean = normalizeEmail(email);
  await assertNotLocked(clean);

  // An account from before passwords existed has none yet: it must create one.
  const existing = (await query(`SELECT password_hash FROM users WHERE email = ?`, [clean]))[0];
  if (existing && !existing.password_hash) throw codedError('This account has no password yet. Create one to continue.', 'PASSWORD_NOT_SET');

  const { user } = await verifyCredentials(email, password);
  await clearFailedAttempts(clean);
  if (user.status === 'suspended') throw new Error('This account has been suspended.');
  if (!user.email_verified) throw codedError('Please verify your email address before logging in.', 'EMAIL_NOT_VERIFIED');
  if (user.must_change_password) throw codedError('Your password was reset. Choose a new one to continue.', 'PASSWORD_CHANGE_REQUIRED');

  await logIn(user);
  return publicUser(user);
}

// For an account that exists but was made before passwords: the person creates
// theirs. This only works while the account has NO password, so it can never be
// used to take over an account that has one. (The first person to reach this
// screen for such an account sets its password - fine for a single-computer
// install, and it goes away once every account has a password.)
export async function setInitialPassword({ email, newPassword }) {
  const clean = normalizeEmail(email);
  await assertNotLocked(clean);
  const user = (await query(`SELECT * FROM users WHERE email = ?`, [clean]))[0];
  if (!user || user.password_hash) throw new Error('A password cannot be set for this account.');
  if (user.status === 'suspended') throw new Error('This account has been suspended.');
  const hash = await hashNewPassword(newPassword, user);
  await run(
    `UPDATE users SET password_hash = ?, password_changed_at = datetime('now'), must_change_password = 0 WHERE id = ? AND password_hash IS NULL`,
    [hash, user.id]
  );
  await logIn(user);
  return publicUser({ ...user, password_hash: hash });
}

// After an Owner/Admin reset: the person proves they have the temporary password
// and chooses their own, which logs them in.
export async function completePasswordChange({ email, currentPassword, newPassword }) {
  const { user, clean } = await verifyCredentials(email, currentPassword);
  if (user.status === 'suspended') throw new Error('This account has been suspended.');
  if (!user.must_change_password) throw new Error('This account does not need a new password. Please log in normally.');
  const problem = validatePassword(newPassword, user);
  if (problem) throw new Error(problem);
  if (await verifyPassword(newPassword, user.password_hash)) throw new Error('Choose a password different from the temporary one.');
  const hash = await hashPassword(newPassword);
  await run(`UPDATE users SET password_hash = ?, must_change_password = 0, password_changed_at = datetime('now') WHERE id = ?`, [hash, user.id]);
  await clearFailedAttempts(clean);
  await endAllSessions(user.id);
  await logIn(user);
  return publicUser({ ...user, must_change_password: 0 });
}

// Changing your own password. Every OTHER place you were logged in is logged out.
export async function changePassword({ currentPassword, newPassword }) {
  const me = await getCurrentUser();
  if (!me) throw new Error('Please log in first.');
  const { user, clean } = await verifyCredentials(me.email, currentPassword, 'Your current password is incorrect.');
  await clearFailedAttempts(clean);
  const problem = validatePassword(newPassword, user);
  if (problem) throw new Error(problem);
  if (await verifyPassword(newPassword, user.password_hash)) throw new Error('Choose a password different from your current one.');
  const hash = await hashPassword(newPassword);
  await run(`UPDATE users SET password_hash = ?, must_change_password = 0, password_changed_at = datetime('now') WHERE id = ?`, [hash, user.id]);
  await endOtherSessions(user.id);
}

// An Owner/Admin resets a team member's password. The temporary password is
// returned ONCE to hand over; it only works to choose a new one, and the person
// is logged out everywhere straight away.
export async function resetUserPassword(userId) {
  const me = await requireElevated();
  if (userId === me.id) throw new Error('Use Change Password for your own account.');
  const target = await manageableUser(me, userId);
  const temp = generateTemporaryPassword();
  const hash = await hashPassword(temp);
  await runBatch([
    { sql: `UPDATE users SET password_hash = ?, must_change_password = 1, password_changed_at = datetime('now') WHERE id = ?`, params: [hash, target.id] },
    { sql: `DELETE FROM sessions WHERE user_id = ?`, params: [target.id] },
    { sql: `DELETE FROM login_attempts WHERE email = ?`, params: [target.email] },
  ]);
  return temp;
}

// --- Super Admin recovery ---
// The Super Admin has no one above them to reset a password, and there is no email
// to reset by, so they get a recovery code at setup to keep somewhere safe.
export async function resetSuperAdminWithRecoveryCode({ email, recoveryCode, newPassword }) {
  const clean = normalizeEmail(email);
  await assertNotLocked(clean);
  const user = (await query(`SELECT * FROM users WHERE email = ? AND role = 'super_admin'`, [clean]))[0];
  const ok = await verifyPassword(normalizeRecoveryCode(recoveryCode), user?.recovery_hash || (await dummyHash()));
  if (!user || !user.recovery_hash || !ok) await failAndMaybeLock(clean, 'Incorrect email or recovery code.');

  const hash = await hashNewPassword(newPassword, user);
  const newCode = generateRecoveryCode();
  const newCodeHash = await hashPassword(normalizeRecoveryCode(newCode));
  await runBatch([
    { sql: `UPDATE users SET password_hash = ?, recovery_hash = ?, must_change_password = 0, password_changed_at = datetime('now') WHERE id = ?`, params: [hash, newCodeHash, user.id] },
    { sql: `DELETE FROM sessions WHERE user_id = ?`, params: [user.id] },
    { sql: `DELETE FROM login_attempts WHERE email = ?`, params: [clean] },
  ]);
  return { recoveryCode: newCode }; // the used code is now dead; this is the replacement
}

export async function hasRecoveryCode() {
  const me = await getCurrentUser();
  if (!me || me.role !== 'super_admin') return false;
  return !!(await query(`SELECT recovery_hash FROM users WHERE id = ?`, [me.id]))[0]?.recovery_hash;
}

export async function regenerateRecoveryCode({ currentPassword }) {
  const me = await getCurrentUser();
  if (!me || me.role !== 'super_admin') throw new Error('Only the Super Admin has a recovery code.');
  const { clean } = await verifyCredentials(me.email, currentPassword, 'Your password is incorrect.');
  await clearFailedAttempts(clean);
  const code = generateRecoveryCode();
  await run(`UPDATE users SET recovery_hash = ? WHERE id = ?`, [await hashPassword(normalizeRecoveryCode(code)), me.id]);
  return code;
}

// --- Managing the team ---

export async function listUsersForTenant(tenantId) {
  const me = await requireElevated();
  assertOwnBusiness(me, tenantId);
  return await query(
    `SELECT u.id, u.tenant_id, u.branch_id, u.name, u.email, u.role, u.status, u.email_verified, u.must_change_password,
            u.created_at, b.name AS branch_name
     FROM users u LEFT JOIN branches b ON b.id = u.branch_id
     WHERE u.tenant_id = ? ORDER BY (u.role = 'owner') DESC, u.name ASC`,
    [tenantId]
  );
}

// A Super Admin sees every business; everyone else sees only their own.
export async function listAllTenants() {
  const me = await getCurrentUser();
  if (!me) return [];
  if (me.role === 'super_admin') return await query(`SELECT * FROM tenants ORDER BY name ASC`);
  return await query(`SELECT * FROM tenants WHERE id = ?`, [me.tenant_id]);
}

export async function updateUserRole(userId, role) {
  const me = await requireElevated();
  if (!['admin', 'manager', 'cashier'].includes(role)) throw new Error('Cannot set this role here.');
  const target = await manageableUser(me, userId);
  if (RANK[role] >= RANK[me.role]) throw new Error('You cannot give someone a role at or above your own.');
  await run(`UPDATE users SET role = ? WHERE id = ?`, [role, target.id]);
}

export async function setUserStatus(userId, status) {
  const me = await requireElevated();
  if (!['active', 'suspended'].includes(status)) throw new Error('Invalid status.');
  if (userId === me.id) throw new Error('You cannot suspend your own account.');
  const target = await manageableUser(me, userId);
  await run(`UPDATE users SET status = ? WHERE id = ?`, [status, target.id]);
  if (status === 'suspended') await endAllSessions(target.id); // locked out immediately
}

// Moves a staff member (manager/cashier) to another branch of the same business.
export async function updateUserBranch(userId, branchId) {
  const me = await requireElevated();
  const target = await manageableUser(me, userId);
  if (!['manager', 'cashier'].includes(target.role)) throw new Error('Only managers and cashiers are tied to a branch.');
  const ok = await query(`SELECT id FROM branches WHERE id = ? AND tenant_id = ? AND is_active = 1`, [branchId, target.tenant_id]);
  if (ok.length === 0) throw new Error('That branch is not available for this business.');
  await run(`UPDATE users SET branch_id = ? WHERE id = ?`, [branchId, target.id]);
}
