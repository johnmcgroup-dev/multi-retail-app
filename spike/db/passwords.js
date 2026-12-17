// GENERATED from src/db/passwords.js by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.
import { pbkdf2Async } from '@noble/hashes/pbkdf2';
import { sha256 } from '@noble/hashes/sha256';

// Password hashing: PBKDF2-HMAC-SHA256 with a random salt and a high work factor,
// the standard way to store a password so that even someone who reads the
// database cannot simply look passwords up. The browser's built-in crypto does the
// work when it is available (it is not on a plain-http page, which is why a
// pure-JavaScript copy of the SAME algorithm is the fallback - both give identical
// results, so a hash made either way verifies either way).

export const PASSWORD_POLICY = { MIN_LENGTH: 8, MAX_LENGTH: 128, ITERATIONS: 600000 };

let iterations = PASSWORD_POLICY.ITERATIONS;
let useBuiltIn = true;
export function __setIterationsForTests(n) { iterations = n; }
export function __forceFallbackForTests(flag) { useBuiltIn = !flag; }

const encoder = new TextEncoder();
const toB64 = (bytes) => btoa(String.fromCharCode(...bytes));
const fromB64 = (text) => Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

async function derive(password, salt, rounds) {
  const bytes = encoder.encode(String(password).normalize('NFKC'));
  if (useBuiltIn && globalThis.crypto?.subtle) {
    try {
      const key = await crypto.subtle.importKey('raw', bytes, 'PBKDF2', false, ['deriveBits']);
      return new Uint8Array(await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: rounds }, key, 256));
    } catch { /* fall through to the pure-JavaScript version */ }
  }
  return pbkdf2Async(sha256, bytes, salt, { c: rounds, dkLen: 32 });
}

export async function hashPassword(password) {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const hash = await derive(password, salt, iterations);
  return `pbkdf2-sha256$${iterations}$${toB64(salt)}$${toB64(hash)}`;
}

// true only for a matching password. Any malformed stored value is simply "no".
export async function verifyPassword(password, stored) {
  if (typeof stored !== 'string') return false;
  const [scheme, rounds, saltB64, hashB64] = stored.split('$');
  const n = Number(rounds);
  if (scheme !== 'pbkdf2-sha256' || !(n > 0) || !saltB64 || !hashB64) return false;
  try {
    const expected = fromB64(hashB64);
    const actual = await derive(password, fromB64(saltB64), n);
    if (actual.length !== expected.length) return false;
    let diff = 0;
    for (let i = 0; i < actual.length; i++) diff |= actual[i] ^ expected[i]; // compare without stopping early
    return diff === 0;
  } catch {
    return false;
  }
}

// The most common passwords. A password on this list is refused however long it is.
const COMMON = new Set([
  'password', 'password1', 'password12', 'password123', 'passw0rd', 'p@ssw0rd', 'p@ssword', 'qwertyui', 'qwerty123', 'qwertyuiop',
  '12345678', '123456789', '1234567890', '123123123', '111111111', '00000000', '87654321', 'abcd1234', 'abc12345', 'abcdefgh',
  'iloveyou', 'letmein1', 'welcome1', 'welcome123', 'admin123', 'administrator', 'changeme', 'changeme1', 'monkey123', 'dragon123',
  'football', 'baseball', 'sunshine', 'princess', 'trustno1', 'whatever', 'master123', 'login123', 'test1234', 'testtest',
]);

// null when the password is acceptable, otherwise a plain-language reason.
export function validatePassword(password, { email = '', name = '' } = {}) {
  if (typeof password !== 'string' || password === '') return 'Enter a password.';
  if (password.length < PASSWORD_POLICY.MIN_LENGTH) return `Use at least ${PASSWORD_POLICY.MIN_LENGTH} characters.`;
  if (password.length > PASSWORD_POLICY.MAX_LENGTH) return `Use at most ${PASSWORD_POLICY.MAX_LENGTH} characters.`;
  const lower = password.toLowerCase();
  if (COMMON.has(lower) || /^(.)\1+$/.test(password)) return 'That password is too easy to guess. Choose something less common.';
  const e = String(email).trim().toLowerCase();
  if (e && (lower === e || (e.split('@')[0].length >= 5 && lower.includes(e.split('@')[0])))) return 'Do not use your email address in your password.';
  const n = String(name).trim().toLowerCase();
  if (n.length >= 5 && lower === n) return 'Do not use your name as your password.';
  return null;
}

// Random codes from an alphabet with no look-alike characters (no 0/O or 1/I).
// 32 symbols divides 256 evenly, so every symbol is equally likely.
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
function randomGroups(groups, size) {
  const bytes = crypto.getRandomValues(new Uint8Array(groups * size));
  const chars = [...bytes].map((b) => ALPHABET[b % ALPHABET.length]);
  return Array.from({ length: groups }, (_, g) => chars.slice(g * size, g * size + size).join('')).join('-');
}
export const generateTemporaryPassword = () => randomGroups(3, 4);  // e.g. K7RM-2QXP-9HTW
export const generateRecoveryCode = () => randomGroups(4, 4);        // e.g. K7RM-2QXP-9HTW-4NDC
export const normalizeRecoveryCode = (code) => String(code || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
