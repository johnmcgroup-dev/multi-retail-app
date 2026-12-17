// GENERATED from tests/helpers.js by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.
import { signUpAsNewTenantOwner, joinWithInviteCode, verifyEmail, loginByEmail, setInitialPassword } from '../db/users';

// Every test account uses this password unless a test says otherwise.
export const TEST_PASSWORD = 'Test-Pass-1234';

// Most tests just need a working, logged-in account. These do the full real
// sign-up AND the email verification step, like a person would.
export async function signUpVerified(args) {
  const result = await signUpAsNewTenantOwner({ password: TEST_PASSWORD, ...args });
  await verifyEmail({ email: args.email, code: result.devCode });
  return result;
}

export async function joinVerified(args) {
  const result = await joinWithInviteCode({ password: TEST_PASSWORD, ...args });
  await verifyEmail({ email: args.email, code: result.devCode });
  return result;
}

// Log in as an existing test account. Accounts that predate passwords (the upgrade
// tests) are asked to create one first, exactly as a real person would be.
export async function loginAs(email) {
  try {
    return await loginByEmail(email, TEST_PASSWORD);
  } catch (err) {
    if (err.code === 'PASSWORD_NOT_SET') return await setInitialPassword({ email, newPassword: TEST_PASSWORD });
    throw err;
  }
}
