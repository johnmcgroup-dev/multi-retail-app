// GENERATED from tests/auth.test.js by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.
import { describe, it, expect, beforeAll } from 'vitest';
import { pbkdf2Async } from '@noble/hashes/pbkdf2';
import { sha256 } from '@noble/hashes/sha256';
import { initDatabase, query, run } from '../db/database';
import {
  hashPassword, verifyPassword, validatePassword, generateTemporaryPassword, generateRecoveryCode,
  normalizeRecoveryCode, __forceFallbackForTests,
} from '../db/passwords';
import {
  createSuperAdmin, signUpAsNewTenantOwner, loginByEmail, setInitialPassword, completePasswordChange, changePassword,
  resetUserPassword, resetSuperAdminWithRecoveryCode, regenerateRecoveryCode, hasRecoveryCode,
  createInviteCode, revokeInviteCode, listInviteCodes, listUsersForTenant, listAllTenants, updateUserRole, setUserStatus,
} from '../db/users';
import { getCurrentUser, logout, SESSION_STORAGE_KEY } from '../db/session';
import { TEST_PASSWORD, signUpVerified, joinVerified, loginAs } from './helpers';

const b64 = (u8) => btoa(String.fromCharCode(...u8));
const token = () => localStorage.getItem(SESSION_STORAGE_KEY);
const TEMP = /^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){2}$/;
const RECOVERY = /^[A-HJ-NP-Z2-9]{4}(-[A-HJ-NP-Z2-9]{4}){3}$/;
const attemptsReset = async () => await run(`DELETE FROM login_attempts`);

describe('password hashing', () => {
  it('stores a salted hash, never the password; the same password hashes differently each time', async () => {
    const a = await hashPassword('Correct-Horse-9');
    const b = await hashPassword('Correct-Horse-9');
    expect(a).toMatch(/^pbkdf2-sha256\$\d+\$/);
    expect(a).not.toContain('Correct-Horse-9');
    expect(a).not.toBe(b);
    expect(await verifyPassword('Correct-Horse-9', a)).toBe(true);
    expect(await verifyPassword('correct-horse-9', a)).toBe(false);
    expect(await verifyPassword('', a)).toBe(false);
  });

  it('a malformed stored value never verifies', async () => {
    for (const bad of ['', null, undefined, 'plain', 'pbkdf2-sha256$x$y$z', 'md5$1$a$b', 'pbkdf2-sha256$1000$$']) {
      expect(await verifyPassword('anything', bad)).toBe(false);
    }
  });

  it('the pure-JavaScript fallback (used on plain-http pages) gives the same answers as the built-in crypto', async () => {
    const salt = new Uint8Array(16).fill(7);
    const dk = await pbkdf2Async(sha256, new TextEncoder().encode('Correct-Horse-9'), salt, { c: 1000, dkLen: 32 });
    const stored = `pbkdf2-sha256$1000$${b64(salt)}$${b64(dk)}`; // made by the fallback library
    expect(await verifyPassword('Correct-Horse-9', stored)).toBe(true); // checked by the built-in crypto
    __forceFallbackForTests(true);
    expect(await verifyPassword('Correct-Horse-9', stored)).toBe(true);
    expect(await verifyPassword('wrong', stored)).toBe(false);
    const viaFallback = await hashPassword('Another-Pass-5');
    __forceFallbackForTests(false);
    expect(await verifyPassword('Another-Pass-5', viaFallback)).toBe(true);
  });

  it('refuses short, huge, common, repetitive and personal passwords', () => {
    expect(validatePassword('short')).toMatch(/at least 8/);
    expect(validatePassword('x'.repeat(129))).toMatch(/at most 128/);
    expect(validatePassword('Password123')).toMatch(/too easy/);
    expect(validatePassword('aaaaaaaaaa')).toMatch(/too easy/);
    expect(validatePassword('alice@a.com', { email: 'alice@a.com' })).toMatch(/email/);
    expect(validatePassword('alicesmith99', { email: 'alicesmith@x.com' })).toMatch(/email/);
    expect(validatePassword('Chidi Okafor', { name: 'Chidi Okafor' })).toMatch(/name/);
    expect(validatePassword(undefined)).toMatch(/Enter a password/);
    expect(validatePassword('Tr0ub4dor&3', { email: 'a@b.com', name: 'Al' })).toBeNull();
  });

  it('generates readable codes with no look-alike characters, and they do not repeat', () => {
    const temps = new Set(Array.from({ length: 200 }, generateTemporaryPassword));
    expect(temps.size).toBe(200);
    for (const t of temps) expect(t).toMatch(TEMP);
    expect(generateRecoveryCode()).toMatch(RECOVERY);
    expect(normalizeRecoveryCode('k7rm-2qxp 9htw-4ndc')).toBe('K7RM2QXP9HTW4NDC');
  });
});

let dev, A, chidi, adam, devPassword;

beforeAll(async () => {
  await initDatabase();
  dev = await createSuperAdmin({ name: 'Dev', email: 'dev@x.com', password: TEST_PASSWORD });
  devPassword = TEST_PASSWORD;
  await logout();
});

describe('sign-up and login', () => {
  it('the Super Admin gets a one-time recovery code, and only its hash is kept', async () => {
    expect(dev.recoveryCode).toMatch(RECOVERY);
    const row = (await query(`SELECT password_hash, recovery_hash FROM users WHERE role = 'super_admin'`))[0];
    expect(row.recovery_hash).toMatch(/^pbkdf2-sha256\$/);
    expect(row.recovery_hash).not.toContain(normalizeRecoveryCode(dev.recoveryCode));
    expect(row.password_hash).not.toContain(TEST_PASSWORD);
  });

  it('sign-up refuses weak passwords and creates nothing', async () => {
    for (const [password, why] of [['short', /at least 8/], [undefined, /Enter a password/], ['password123', /too easy/], ['alice@a.com', /email/]]) {
      await expect(signUpAsNewTenantOwner({ tenantName: 'X', name: 'X', email: 'alice@a.com', password })).rejects.toThrow(why);
    }
    expect((await query(`SELECT COUNT(*) AS c FROM tenants`))[0].c).toBe(0);
    expect((await query(`SELECT COUNT(*) AS c FROM users WHERE role = 'owner'`))[0].c).toBe(0);
  });

  it('a good password is stored as a hash, not as text', async () => {
    A = await signUpVerified({ tenantName: 'Acme', name: 'Alice', email: 'alice@a.com' });
    const stored = (await query(`SELECT password_hash FROM users WHERE email = 'alice@a.com'`))[0].password_hash;
    expect(stored).toMatch(/^pbkdf2-sha256\$\d+\$/);
    expect(stored).not.toContain(TEST_PASSWORD);
  });

  it('logs in with the right password, in any capitalisation, without exposing the hash', async () => {
    await logout();
    const user = await loginByEmail('ALICE@A.COM', TEST_PASSWORD);
    expect(user).toMatchObject({ email: 'alice@a.com', role: 'owner' });
    expect(user).not.toHaveProperty('password_hash');
    expect(await getCurrentUser()).toMatchObject({ email: 'alice@a.com' });
    expect(Object.keys(await getCurrentUser())).not.toContain('password_hash');
  });

  it('a wrong password and an unknown email give the identical answer', async () => {
    await logout();
    const wrong = await loginByEmail('alice@a.com', 'Wrong-pass-1').catch((e) => e.message);
    const unknown = await loginByEmail('nobody@nowhere.com', 'Wrong-pass-1').catch((e) => e.message);
    expect(wrong).toBe('Incorrect email or password.');
    expect(unknown).toBe(wrong);
    expect(await getCurrentUser()).toBeNull();
  });

  it('an unverified account is only told so AFTER the correct password', async () => {
    await signUpAsNewTenantOwner({ tenantName: 'Beta', name: 'Bob', email: 'bob@b.com', password: TEST_PASSWORD });
    await attemptsReset();
    await expect(loginByEmail('bob@b.com', 'Wrong-pass-1')).rejects.toThrow(/Incorrect email or password/);
    await expect(loginByEmail('bob@b.com', TEST_PASSWORD)).rejects.toMatchObject({ code: 'EMAIL_NOT_VERIFIED' });
    expect(await getCurrentUser()).toBeNull();
  });
});

describe('guessing is limited', () => {
  it('five wrong guesses lock the address; even the right password is refused until the lock ends', async () => {
    await attemptsReset();
    await logout();
    for (let i = 0; i < 4; i++) await expect(loginByEmail('alice@a.com', 'Wrong-pass-1')).rejects.toThrow(/Incorrect email or password/);
    await expect(loginByEmail('alice@a.com', 'Wrong-pass-1')).rejects.toMatchObject({ code: 'LOCKED' });
    await expect(loginByEmail('alice@a.com', TEST_PASSWORD)).rejects.toMatchObject({ code: 'LOCKED', message: expect.stringMatching(/15 minutes?/) });
    expect(await getCurrentUser()).toBeNull();

    await run(`UPDATE login_attempts SET locked_until = ? WHERE email = 'alice@a.com'`, [new Date(Date.now() - 1000).toISOString()]);
    await expect(loginByEmail('alice@a.com', TEST_PASSWORD)).resolves.toMatchObject({ email: 'alice@a.com' });
  });

  it('a successful login clears the count', async () => {
    await attemptsReset();
    await logout();
    for (let i = 0; i < 4; i++) await expect(loginByEmail('alice@a.com', 'Wrong-pass-1')).rejects.toThrow(/Incorrect/);
    await loginByEmail('alice@a.com', TEST_PASSWORD);
    await logout();
    for (let i = 0; i < 4; i++) await expect(loginByEmail('alice@a.com', 'Wrong-pass-1')).rejects.toThrow(/Incorrect/); // not locked: the count restarted
    await expect(loginByEmail('alice@a.com', TEST_PASSWORD)).resolves.toBeTruthy();
  });

  it('addresses with no account are limited too, so locking reveals nothing about who has one', async () => {
    await attemptsReset();
    await logout();
    for (let i = 0; i < 4; i++) await expect(loginByEmail('ghost@nowhere.com', 'Wrong-pass-1')).rejects.toThrow(/Incorrect/);
    await expect(loginByEmail('ghost@nowhere.com', 'Wrong-pass-1')).rejects.toMatchObject({ code: 'LOCKED' });
  });
});

describe('sessions', () => {
  it('logging in gives a long random token that matches a live session; each login is different', async () => {
    await attemptsReset();
    await loginAs('alice@a.com');
    const t1 = token();
    expect(t1).toMatch(/^[0-9a-f]{64}$/);
    expect((await query(`SELECT user_id FROM sessions WHERE token = ?`, [t1]))[0].user_id).toBe(A.userId);
    await loginAs('alice@a.com');
    expect(token()).not.toBe(t1);
  });

  it('typing a user id into the browser does NOT log anyone in (the old, forgeable way)', async () => {
    await logout();
    localStorage.setItem('stockapp_current_user_id', A.userId);
    expect(await getCurrentUser()).toBeNull();
    localStorage.setItem(SESSION_STORAGE_KEY, 'f'.repeat(64)); // a guessed token
    expect(await getCurrentUser()).toBeNull();
    localStorage.removeItem(SESSION_STORAGE_KEY);
    localStorage.removeItem('stockapp_current_user_id');
  });

  it('a session ends after its time limit, or after sitting idle too long', async () => {
    await loginAs('alice@a.com');
    expect(await getCurrentUser()).not.toBeNull();
    await run(`UPDATE sessions SET expires_at = ? WHERE token = ?`, [new Date(Date.now() - 1000).toISOString(), token()]);
    expect(await getCurrentUser()).toBeNull();

    await loginAs('alice@a.com');
    await run(`UPDATE sessions SET last_active_at = ? WHERE token = ?`, [new Date(Date.now() - 3 * 3600000).toISOString(), token()]);
    expect(await getCurrentUser()).toBeNull();
  });

  it('logging out ends the session for good - the old token no longer works', async () => {
    await loginAs('alice@a.com');
    const t = token();
    await logout();
    expect(await getCurrentUser()).toBeNull();
    localStorage.setItem(SESSION_STORAGE_KEY, t);
    expect(await getCurrentUser()).toBeNull();
    expect((await query(`SELECT COUNT(*) AS c FROM sessions WHERE token = ?`, [t]))[0].c).toBe(0);
    localStorage.removeItem(SESSION_STORAGE_KEY);
  });
});

describe('managing the team', () => {
  it('staff join with a password of their own', async () => {
    await loginAs('alice@a.com');
    const cashierCode = await createInviteCode({ tenantId: A.tenantId, role: 'cashier' });
    chidi = await joinVerified({ code: cashierCode, name: 'Chidi Okafor', email: 'chidi@a.com' });
    await loginAs('alice@a.com');
    const adminCode = await createInviteCode({ tenantId: A.tenantId, role: 'admin' });
    adam = await joinVerified({ code: adminCode, name: 'Adam', email: 'adam@a.com' });
    await expect(joinVerified({ code: await (async () => { await loginAs('alice@a.com'); return await createInviteCode({ tenantId: A.tenantId, role: 'cashier' }); })(), name: 'Weak', email: 'weak@a.com', password: 'short' })).rejects.toThrow(/at least 8/);
    expect((await query(`SELECT password_hash FROM users WHERE email = 'chidi@a.com'`))[0].password_hash).toMatch(/^pbkdf2-sha256\$/);
  });

  it('suspending someone ends their session at once and blocks their login', async () => {
    await loginAs('chidi@a.com');
    const chidiToken = token();
    await loginAs('alice@a.com');
    await setUserStatus(chidi.userId, 'suspended');
    localStorage.setItem(SESSION_STORAGE_KEY, chidiToken);
    expect(await getCurrentUser()).toBeNull();
    await expect(loginByEmail('chidi@a.com', TEST_PASSWORD)).rejects.toThrow(/suspended/);
    await loginAs('alice@a.com');
    await setUserStatus(chidi.userId, 'active');
    await expect(loginByEmail('chidi@a.com', TEST_PASSWORD)).resolves.toBeTruthy();
  });

  it('a cashier cannot create, revoke or list invites, list the team, change roles or suspend anyone', async () => {
    await loginAs('chidi@a.com');
    await expect(createInviteCode({ tenantId: A.tenantId, role: 'cashier' })).rejects.toThrow(/Only an Owner or Admin/);
    await expect(revokeInviteCode('whatever')).rejects.toThrow(/Only an Owner or Admin/);
    await expect(listInviteCodes(A.tenantId)).rejects.toThrow(/Only an Owner or Admin/);
    await expect(listUsersForTenant(A.tenantId)).rejects.toThrow(/Only an Owner or Admin/);
    await expect(setUserStatus(adam.userId, 'suspended')).rejects.toThrow(/Only an Owner or Admin/);
    await expect(updateUserRole(adam.userId, 'cashier')).rejects.toThrow(/Only an Owner or Admin/);
    await expect(resetUserPassword(adam.userId)).rejects.toThrow(/Only an Owner or Admin/);
  });

  it('an Admin cannot invite or promote to Admin, nor manage an Owner or another Admin', async () => {
    await loginAs('adam@a.com');
    await expect(createInviteCode({ tenantId: A.tenantId, role: 'admin' })).rejects.toThrow(/at or above your own/);
    expect(await createInviteCode({ tenantId: A.tenantId, role: 'manager' })).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    await expect(updateUserRole(chidi.userId, 'admin')).rejects.toThrow(/at or above your own/);
    await expect(setUserStatus(A.userId, 'suspended')).rejects.toThrow(/level or above/);
    await expect(resetUserPassword(A.userId)).rejects.toThrow(/level or above/);
    await updateUserRole(chidi.userId, 'manager'); // below an Admin: allowed
    await updateUserRole(chidi.userId, 'cashier');
  });

  it('nobody can suspend themselves or the Super Admin; another business cannot manage this one', async () => {
    await loginAs('alice@a.com');
    await expect(setUserStatus(A.userId, 'suspended')).rejects.toThrow(/own account/);
    await expect(setUserStatus(dev.userId, 'suspended')).rejects.toThrow(/Super Admin/);
    await expect(resetUserPassword(dev.userId)).rejects.toThrow(/Super Admin/);

    await signUpVerified({ tenantName: 'Delta', name: 'Dana', email: 'dana@d.com' });
    await expect(createInviteCode({ tenantId: A.tenantId, role: 'cashier' })).rejects.toThrow(/not yours/);
    await expect(listUsersForTenant(A.tenantId)).rejects.toThrow(/not yours/);
    await expect(setUserStatus(chidi.userId, 'suspended')).rejects.toThrow(/not found in this business/);
    await expect(resetUserPassword(chidi.userId)).rejects.toThrow(/not found in this business/);
  });

  it('account lists never contain password data, and a business only sees itself', async () => {
    await loginAs('alice@a.com');
    for (const row of await listUsersForTenant(A.tenantId)) {
      expect(Object.keys(row)).not.toContain('password_hash');
      expect(Object.keys(row)).not.toContain('recovery_hash');
    }
    expect((await listAllTenants()).map((t) => t.name)).toEqual(['Acme']);
    await loginAs('chidi@a.com');
    expect((await listAllTenants()).map((t) => t.name)).toEqual(['Acme']);
    await loginAs('dev@x.com');
    expect((await listAllTenants()).length).toBeGreaterThanOrEqual(3);
    expect(Object.keys(await getCurrentUser())).not.toContain('recovery_hash');
  });
});

describe('changing and resetting passwords', () => {
  it('changing your own needs the old one, follows the rules, and logs you out of other devices', async () => {
    await loginByEmail('dana@d.com', TEST_PASSWORD);
    const otherDevice = token();
    await loginByEmail('dana@d.com', TEST_PASSWORD);
    const thisDevice = token();

    await expect(changePassword({ currentPassword: 'Wrong-pass-1', newPassword: 'Dana-New-Pass-5' })).rejects.toThrow(/current password is incorrect/);
    await expect(changePassword({ currentPassword: TEST_PASSWORD, newPassword: 'short' })).rejects.toThrow(/at least 8/);
    await expect(changePassword({ currentPassword: TEST_PASSWORD, newPassword: TEST_PASSWORD })).rejects.toThrow(/different/);
    await changePassword({ currentPassword: TEST_PASSWORD, newPassword: 'Dana-New-Pass-5' });

    expect(await getCurrentUser()).not.toBeNull(); // this device stays logged in
    localStorage.setItem(SESSION_STORAGE_KEY, otherDevice);
    expect(await getCurrentUser()).toBeNull();      // the other one does not
    localStorage.setItem(SESSION_STORAGE_KEY, thisDevice);
    expect((await getCurrentUser()).email).toBe('dana@d.com');
    await logout();
    await expect(loginByEmail('dana@d.com', TEST_PASSWORD)).rejects.toThrow(/Incorrect/);
    await expect(loginByEmail('dana@d.com', 'Dana-New-Pass-5')).resolves.toBeTruthy();
    await logout();
    await expect(changePassword({ currentPassword: 'x', newPassword: 'Dana-Newer-Pass-6' })).rejects.toThrow(/log in first/);
  });

  it('an Owner resets a team member: a temporary password, logged out everywhere, must choose their own', async () => {
    await loginAs('chidi@a.com');
    const chidiToken = token();
    await loginAs('alice@a.com');
    const temp = await resetUserPassword(chidi.userId);
    expect(temp).toMatch(TEMP);

    localStorage.setItem(SESSION_STORAGE_KEY, chidiToken);
    expect(await getCurrentUser()).toBeNull(); // his open session died
    await logout();
    await expect(loginByEmail('chidi@a.com', TEST_PASSWORD)).rejects.toThrow(/Incorrect/); // old password gone
    await expect(loginByEmail('chidi@a.com', temp)).rejects.toMatchObject({ code: 'PASSWORD_CHANGE_REQUIRED' });
    expect(await getCurrentUser()).toBeNull(); // the temporary password alone does not log in

    await expect(completePasswordChange({ email: 'chidi@a.com', currentPassword: temp, newPassword: 'short' })).rejects.toThrow(/at least 8/);
    await expect(completePasswordChange({ email: 'chidi@a.com', currentPassword: temp, newPassword: temp })).rejects.toThrow(/different/);
    await completePasswordChange({ email: 'chidi@a.com', currentPassword: temp, newPassword: 'Mango-Sunrise-Pass-3' });
    expect((await getCurrentUser()).email).toBe('chidi@a.com');
    await logout();
    await expect(loginByEmail('chidi@a.com', temp)).rejects.toThrow(/Incorrect/);
    await expect(loginByEmail('chidi@a.com', 'Mango-Sunrise-Pass-3')).resolves.toMatchObject({ must_change_password: 0 });
  });

  it('the temporary-password route cannot be used on an ordinary account, and nobody resets their own', async () => {
    await expect(completePasswordChange({ email: 'alice@a.com', currentPassword: TEST_PASSWORD, newPassword: 'Whatever-Pass-1' })).rejects.toThrow(/does not need/);
    await loginAs('alice@a.com');
    await expect(resetUserPassword(A.userId)).rejects.toThrow(/Change Password/);
    await loginByEmail('chidi@a.com', 'Mango-Sunrise-Pass-3');
    await expect(resetUserPassword(adam.userId)).rejects.toThrow(/Only an Owner or Admin/);
  });

  it('the Super Admin can reset an Owner, who then chooses a new password', async () => {
    await loginAs('dev@x.com');
    const temp = await resetUserPassword(A.userId);
    await logout();
    await expect(loginByEmail('alice@a.com', TEST_PASSWORD)).rejects.toThrow(/Incorrect/);
    await expect(loginByEmail('alice@a.com', temp)).rejects.toMatchObject({ code: 'PASSWORD_CHANGE_REQUIRED' });
    await completePasswordChange({ email: 'alice@a.com', currentPassword: temp, newPassword: TEST_PASSWORD });
    expect((await getCurrentUser()).email).toBe('alice@a.com');
  });
});

describe('accounts that existed before passwords', () => {
  it('must create a password, can only do so while they have none, and cannot take over an account that has one', async () => {
    await run(`UPDATE users SET password_hash = NULL WHERE email = 'adam@a.com'`);
    await logout();
    await expect(loginByEmail('adam@a.com', TEST_PASSWORD)).rejects.toMatchObject({ code: 'PASSWORD_NOT_SET' });
    expect(await getCurrentUser()).toBeNull();
    await expect(setInitialPassword({ email: 'adam@a.com', newPassword: 'short' })).rejects.toThrow(/at least 8/);

    await setInitialPassword({ email: 'adam@a.com', newPassword: 'Adam-Fresh-Pass-4' });
    expect((await getCurrentUser()).email).toBe('adam@a.com');
    await logout();
    await expect(setInitialPassword({ email: 'adam@a.com', newPassword: 'Hijack-Pass-99' })).rejects.toThrow(/cannot be set/);
    await expect(setInitialPassword({ email: 'alice@a.com', newPassword: 'Hijack-Pass-99' })).rejects.toThrow(/cannot be set/);
    await expect(setInitialPassword({ email: 'nobody@nowhere.com', newPassword: 'Hijack-Pass-99' })).rejects.toThrow(/cannot be set/);
    expect(await getCurrentUser()).toBeNull();
    await expect(loginByEmail('adam@a.com', 'Adam-Fresh-Pass-4')).resolves.toBeTruthy();
  });
});

describe('the Super Admin recovery code', () => {
  it('a wrong code, a wrong email and a non-Super-Admin email all fail the same way; a weak new password is refused without using up the code', async () => {
    await logout();
    await attemptsReset();
    const wrong = await resetSuperAdminWithRecoveryCode({ email: 'dev@x.com', recoveryCode: 'AAAA-BBBB-CCCC-DDDD', newPassword: 'New-Dev-Pass-77' }).catch((e) => e.message);
    const notAdmin = await resetSuperAdminWithRecoveryCode({ email: 'alice@a.com', recoveryCode: dev.recoveryCode, newPassword: 'New-Dev-Pass-77' }).catch((e) => e.message);
    expect(wrong).toBe('Incorrect email or recovery code.');
    expect(notAdmin).toBe(wrong);
    await expect(resetSuperAdminWithRecoveryCode({ email: 'dev@x.com', recoveryCode: dev.recoveryCode, newPassword: 'short' })).rejects.toThrow(/at least 8/);
    await attemptsReset();
  });

  it('the right code (typed any way) resets the password, ends every session, and is replaced by a new code', async () => {
    await loginAs('dev@x.com');
    expect(await hasRecoveryCode()).toBe(true);
    const typed = dev.recoveryCode.toLowerCase().replace(/-/g, ' ');
    const { recoveryCode: newCode } = await resetSuperAdminWithRecoveryCode({ email: 'DEV@x.com', recoveryCode: typed, newPassword: 'New-Dev-Pass-77' });
    expect(newCode).toMatch(RECOVERY);
    expect(newCode).not.toBe(dev.recoveryCode);
    expect(await getCurrentUser()).toBeNull(); // the open session was ended
    await expect(loginByEmail('dev@x.com', TEST_PASSWORD)).rejects.toThrow(/Incorrect/);
    await expect(loginByEmail('dev@x.com', 'New-Dev-Pass-77')).resolves.toMatchObject({ role: 'super_admin' });
    await expect(resetSuperAdminWithRecoveryCode({ email: 'dev@x.com', recoveryCode: dev.recoveryCode, newPassword: 'Another-Pass-88' })).rejects.toThrow(/Incorrect/); // the used code is dead
    dev.recoveryCode = newCode;
    devPassword = 'New-Dev-Pass-77';
  });

  it('a new code can be made only by the Super Admin, with their password', async () => {
    await loginByEmail('dev@x.com', devPassword);
    await expect(regenerateRecoveryCode({ currentPassword: 'Wrong-pass-1' })).rejects.toThrow(/incorrect/);
    const fresh = await regenerateRecoveryCode({ currentPassword: devPassword });
    expect(fresh).toMatch(RECOVERY);
    expect(fresh).not.toBe(dev.recoveryCode);
    await expect(resetSuperAdminWithRecoveryCode({ email: 'dev@x.com', recoveryCode: dev.recoveryCode, newPassword: 'Another-Pass-88' })).rejects.toThrow(/Incorrect/); // the previous code is dead
    dev.recoveryCode = fresh;
    await loginByEmail('chidi@a.com', 'Mango-Sunrise-Pass-3');
    await expect(regenerateRecoveryCode({ currentPassword: 'Mango-Sunrise-Pass-3' })).rejects.toThrow(/Only the Super Admin/);
    expect(await hasRecoveryCode()).toBe(false);
  });

  it('repeated wrong recovery codes lock it, even against the right code', async () => {
    await logout();
    await attemptsReset();
    for (let i = 0; i < 4; i++) await expect(resetSuperAdminWithRecoveryCode({ email: 'dev@x.com', recoveryCode: 'AAAA-BBBB-CCCC-DDDD', newPassword: 'Another-Pass-88' })).rejects.toThrow(/Incorrect/);
    await expect(resetSuperAdminWithRecoveryCode({ email: 'dev@x.com', recoveryCode: 'AAAA-BBBB-CCCC-DDDD', newPassword: 'Another-Pass-88' })).rejects.toMatchObject({ code: 'LOCKED' });
    await expect(resetSuperAdminWithRecoveryCode({ email: 'dev@x.com', recoveryCode: dev.recoveryCode, newPassword: 'Another-Pass-88' })).rejects.toMatchObject({ code: 'LOCKED' });
  });
});
