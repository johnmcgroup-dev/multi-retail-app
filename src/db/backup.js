import { exportDatabase, openScratchDatabase, overwriteSavedDatabase } from './database';
import { exportAllImageBlobs, replaceAllImageBlobs } from './images';
import { getCurrentUser, logout } from './session';
import { encodeBackup, decodeBackup } from './backupFormat';

// Backup and restore of the WHOLE system (every business, account, product, sale
// and picture). A backup holds every business's data and every password hash, so
// only the Super Admin - the operator of this installation - may make or restore one.

function requireSuperAdmin() {
  const me = getCurrentUser();
  if (!me || me.role !== 'super_admin') throw new Error('Only the Super Admin can back up or restore the whole system.');
  return me;
}

const pad = (n) => String(n).padStart(2, '0');

export async function createBackup() {
  const me = requireSuperAdmin();
  const dbBytes = exportDatabase();
  const images = await exportAllImageBlobs();
  const now = new Date();
  const createdAt = now.toISOString();
  const bytes = encodeBackup({ createdAt, createdBy: me.email, dbBytes, images });
  const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}-${pad(now.getHours())}${pad(now.getMinutes())}`;
  return { bytes, filename: `inventory-backup-${stamp}.stockbackup`, createdAt, pictureCount: images.length };
}

const scalar = (db, sql) => db.exec(sql)[0]?.values?.[0]?.[0] ?? 0;

// Opens the backup WITHOUT restoring it: checks the file, the database inside it, and
// reports what it contains so the person can see what they are about to restore.
export async function inspectBackup(input) {
  requireSuperAdmin();
  let decoded;
  try { decoded = decodeBackup(input); } catch (err) { return { ok: false, problems: [err.message] }; }

  let scratch;
  try { scratch = openScratchDatabase(decoded.dbBytes); } catch { return { ok: false, problems: ['The database inside this backup cannot be opened.'] }; }
  try {
    const problems = [];
    if (scalar(scratch, 'PRAGMA integrity_check') !== 'ok') problems.push('The database inside this backup is damaged.');
    const tables = new Set((scratch.exec(`SELECT name FROM sqlite_master WHERE type = 'table'`)[0]?.values || []).flat());
    for (const t of ['tenants', 'users', 'products']) if (!tables.has(t)) problems.push(`This backup is missing the "${t}" table, so it is not a backup of this app.`);
    if (problems.length) return { ok: false, problems };
    return {
      ok: true,
      problems: [],
      summary: {
        createdAt: decoded.header.createdAt,
        createdBy: decoded.header.createdBy,
        businesses: scalar(scratch, 'SELECT COUNT(*) FROM tenants'),
        users: scalar(scratch, 'SELECT COUNT(*) FROM users'),
        products: scalar(scratch, 'SELECT COUNT(*) FROM products WHERE deleted_at IS NULL'),
        sales: tables.has('sales') ? scalar(scratch, 'SELECT COUNT(*) FROM sales') : 0,
        pictures: decoded.images.length,
        sizeBytes: input.byteLength ?? input.length,
      },
    };
  } catch {
    // the library only notices a bad database when it first reads from it
    return { ok: false, problems: ['The database inside this backup cannot be read, so it is not safe to restore.'] };
  } finally {
    scratch.close();
  }
}

// REPLACES everything with the contents of the backup. The page must reload afterwards.
// The database goes first (it is the part that matters); the pictures are replaced in
// one all-or-nothing step. A backup from an OLDER version is upgraded automatically the
// next time the app starts. Everyone is logged out - they log in with the accounts that
// exist in the backup.
export async function restoreBackup(input) {
  requireSuperAdmin();
  const check = await inspectBackup(input);
  if (!check.ok) throw new Error(check.problems[0]);
  const { dbBytes, images } = decodeBackup(input);
  await overwriteSavedDatabase(dbBytes);
  await replaceAllImageBlobs(images);
  logout();
  return check.summary;
}
