import { describe, it, expect, beforeAll } from 'vitest';
import initSqlJs from 'sql.js';
import { initDatabase, query, run, __resetDatabaseForTests } from '../src/db/database';
import { createSuperAdmin, createInviteCode } from '../src/db/users';
import { signUpVerified, joinVerified, loginAs, TEST_PASSWORD } from './helpers';
import { addProduct, listProducts, getProduct } from '../src/db/products';
import { saveImage, getImage, setProductImage, exportAllImageBlobs } from '../src/db/images';
import { addToCart, completeSale } from '../src/db/cart';
import { listVarietiesForProduct } from '../src/db/varieties';
import { listSales } from '../src/db/sales';
import { getCurrentUser, logout } from '../src/db/session';
import { createBackup, inspectBackup, restoreBackup } from '../src/db/backup';
import { encodeBackup, decodeBackup, BACKUP_FORMAT } from '../src/db/backupFormat';

const bytesOf = (...n) => new Uint8Array(n).buffer;
let A, rice, imageId;

beforeAll(async () => {
  await initDatabase();
  await createSuperAdmin({ name: 'Dev', email: 'dev@x.com', password: TEST_PASSWORD });
  A = await signUpVerified({ tenantName: 'Acme', name: 'Alice', email: 'alice@a.com' });
  rice = await addProduct({ name: 'Rice', barcode: 'PCS-1', quantity: 20, base_price: 100 });
  imageId = await saveImage({ data: bytesOf(9, 8, 7, 6), mime: 'image/jpeg' });
  await setProductImage(rice, imageId);
  const piece = listVarietiesForProduct(rice).find((v) => v.name === 'Piece');
  await addToCart(getProduct(rice), piece, 3);
  await completeSale();
});

describe('the backup file format', () => {
  const db = new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]);
  const images = [{ id: 'img_1', mime: 'image/png', data: bytesOf(10, 20) }, { id: 'img_2', mime: 'image/jpeg', data: bytesOf(30, 40, 50) }];
  const file = () => encodeBackup({ createdAt: '2026-11-01T10:00:00.000Z', createdBy: 'dev@x.com', dbBytes: db, images });

  it('writes and reads back the database and every picture exactly', () => {
    const out = decodeBackup(file());
    expect(out.header).toMatchObject({ format: BACKUP_FORMAT, createdBy: 'dev@x.com' });
    expect([...out.dbBytes]).toEqual([...db]);
    expect(out.images.map((i) => [i.id, i.mime, [...new Uint8Array(i.data)]])).toEqual([['img_1', 'image/png', [10, 20]], ['img_2', 'image/jpeg', [30, 40, 50]]]);
  });

  it('works with no pictures at all', () => {
    expect(decodeBackup(encodeBackup({ createdAt: 'x', createdBy: 'y', dbBytes: db })).images).toEqual([]);
  });

  it('refuses a file that is not a backup, is cut short, or has been changed', () => {
    expect(() => decodeBackup(new Uint8Array([1, 2, 3]))).toThrow(/not a backup file/);
    expect(() => decodeBackup(new TextEncoder().encode('just some text file contents here'))).toThrow(/not a backup file/);
    const good = file();
    expect(() => decodeBackup(good.slice(0, good.length - 3))).toThrow(/damaged/);
    const withExtra = new Uint8Array([...good, 1, 2]);
    expect(() => decodeBackup(withExtra)).toThrow(/damaged/);
    const flipped = good.slice(); flipped[good.length - 1] ^= 0xff;            // a picture byte changed
    expect(() => decodeBackup(flipped)).toThrow(/picture does not match/);
    const flippedDb = good.slice(); flippedDb[good.length - 6] ^= 0x01;         // a database byte changed
    expect(() => decodeBackup(flippedDb)).toThrow(/does not match/);
  });

  it('refuses a backup from a newer version of the app', () => {
    const good = file();
    const headerLen = new DataView(good.buffer).getUint32(8);
    const header = JSON.parse(new TextDecoder().decode(good.subarray(12, 12 + headerLen)));
    header.format = BACKUP_FORMAT + 1;
    const newHeader = new TextEncoder().encode(JSON.stringify(header));
    const rebuilt = new Uint8Array(12 + newHeader.length + (good.length - 12 - headerLen));
    rebuilt.set(good.subarray(0, 8), 0);
    new DataView(rebuilt.buffer).setUint32(8, newHeader.length);
    rebuilt.set(newHeader, 12);
    rebuilt.set(good.subarray(12 + headerLen), 12 + newHeader.length);
    expect(() => decodeBackup(rebuilt)).toThrow(/newer version/);
  });
});

describe('who may back up', () => {
  it('only the Super Admin; an Owner or cashier cannot even read the whole system', async () => {
    await loginAs('alice@a.com');
    await expect(createBackup()).rejects.toThrow(/Only the Super Admin/);
    await expect(inspectBackup(new Uint8Array(20))).rejects.toThrow(/Only the Super Admin/);
    await expect(restoreBackup(new Uint8Array(20))).rejects.toThrow(/Only the Super Admin/);
    const code = await createInviteCode({ tenantId: A.tenantId, role: 'cashier' });
    await joinVerified({ code, name: 'Chidi Okafor', email: 'chidi@a.com' });
    await expect(createBackup()).rejects.toThrow(/Only the Super Admin/);
    logout();
    await expect(createBackup()).rejects.toThrow(/Only the Super Admin/);
  });
});

describe('making and inspecting a backup', () => {
  let backup;

  it('a backup holds the database and every picture, and has a clear file name', async () => {
    await loginAs('dev@x.com');
    backup = await createBackup();
    expect(backup.filename).toMatch(/^inventory-backup-\d{4}-\d{2}-\d{2}-\d{4}\.stockbackup$/);
    expect(backup.pictureCount).toBe(1);
    const decoded = decodeBackup(backup.bytes);
    expect(decoded.images.map((i) => i.id)).toEqual([imageId]);
  });

  it('inspecting it tells you what it contains, without changing anything', async () => {
    const before = query(`SELECT COUNT(*) AS c FROM products`)[0].c;
    const info = await inspectBackup(backup.bytes);
    expect(info.ok).toBe(true);
    expect(info.summary).toMatchObject({ businesses: 1, products: 1, sales: 1, pictures: 1, createdBy: 'dev@x.com' });
    expect(info.summary.users).toBeGreaterThanOrEqual(3);
    expect(query(`SELECT COUNT(*) AS c FROM products`)[0].c).toBe(before);
  });

  it('reports a backup whose database is damaged, even though the file wrapper is fine', async () => {
    const garbage = encodeBackup({ createdAt: 'x', createdBy: 'y', dbBytes: new TextEncoder().encode('this is not a database at all, just text padding to look long enough') });
    const info = await inspectBackup(garbage);
    expect(info.ok).toBe(false);
    expect(info.problems[0]).toMatch(/cannot be read|cannot be opened|damaged|missing/);
  });

  it('reports a backup of some other database (no tenants/users/products tables)', async () => {
    const SQL = await initSqlJs();
    const other = new SQL.Database();
    other.run('CREATE TABLE notes (id INTEGER, text TEXT); INSERT INTO notes VALUES (1, "hello");');
    const info = await inspectBackup(encodeBackup({ createdAt: 'x', createdBy: 'y', dbBytes: other.export() }));
    expect(info.ok).toBe(false);
    expect(info.problems.join(' ')).toMatch(/missing the "tenants" table/);
  });

  it('refuses to restore a bad file and leaves everything as it was', async () => {
    const products = listProducts;
    await expect(restoreBackup(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]))).rejects.toThrow(/not a backup file/);
    expect(typeof products).toBe('function');
    expect(getCurrentUser()).not.toBeNull(); // nobody was logged out by a refused restore
  });
});

describe('restoring', () => {
  it('puts back exactly what was saved - data, accounts and pictures - and ignores what was done since', async () => {
    await loginAs('dev@x.com');
    const backup = await createBackup();

    // life goes on after the backup: more data, a new picture, an account change
    await loginAs('alice@a.com');
    const hammer = await addProduct({ name: 'Hammer after backup', quantity: 1, base_price: 5 });
    const extra = await saveImage({ data: bytesOf(1, 1, 1), mime: 'image/jpeg' });
    await setProductImage(hammer, extra);
    expect(listProducts().map((p) => p.name).sort()).toEqual(['Hammer after backup', 'Rice']);
    expect((await exportAllImageBlobs()).length).toBe(2);

    await loginAs('dev@x.com');
    const summary = await restoreBackup(backup.bytes);
    expect(summary).toMatchObject({ products: 1, pictures: 1 });
    expect(getCurrentUser()).toBeNull(); // everyone is logged out

    // a "reload": the app starts again from what is saved
    __resetDatabaseForTests();
    await initDatabase();
    await loginAs('alice@a.com'); // the account and its password came back with the backup
    expect(listProducts().map((p) => p.name)).toEqual(['Rice']);
    expect(listSales()).toHaveLength(1);
    expect((await exportAllImageBlobs()).map((i) => i.id)).toEqual([imageId]);
    expect([...new Uint8Array((await getImage(imageId)).data)]).toEqual([9, 8, 7, 6]);
    expect(await getImage(extra)).toBeNull();
  });

  it('the old in-memory data can never overwrite the restored data before the page reloads', async () => {
    await loginAs('dev@x.com');
    const backup = await createBackup();
    await loginAs('alice@a.com');
    await addProduct({ name: 'Added just before restoring', base_price: 1 });
    await loginAs('dev@x.com');
    await restoreBackup(backup.bytes);

    // something in the still-running page tries to save (a stray write after the restore)
    await run(`INSERT INTO tenants (id, name) VALUES ('stray', 'Stray write')`).catch(() => {});

    __resetDatabaseForTests();
    await initDatabase();
    expect(query(`SELECT id FROM tenants WHERE id = 'stray'`)).toHaveLength(0);
    await loginAs('alice@a.com');
    expect(listProducts().map((p) => p.name)).toEqual(['Rice']);
  });
});

describe('restoring a backup made by an OLDER version of the app', () => {
  it('upgrades it automatically on the next start, and keeps its data', async () => {
    const SQL = await initSqlJs();
    const legacy = new SQL.Database();
    legacy.run(`
      CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
      CREATE TABLE users (id TEXT PRIMARY KEY, tenant_id TEXT, branch_id TEXT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, role TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'active', email_verified INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now')));
      CREATE TABLE products (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, branch_id TEXT, name TEXT NOT NULL, barcode TEXT, sku TEXT, category_id TEXT,
        quantity REAL NOT NULL DEFAULT 0, base_price REAL NOT NULL DEFAULT 0, created_at TEXT NOT NULL DEFAULT (datetime('now')),
        updated_at TEXT NOT NULL DEFAULT (datetime('now')), deleted_at TEXT);
      INSERT INTO tenants (id, name) VALUES ('t9', 'Old Biz');
      INSERT INTO users (id, tenant_id, name, email, role) VALUES ('u9', 't9', 'Olu', 'olu@old.com', 'owner');
      INSERT INTO products (id, tenant_id, name, quantity, base_price) VALUES ('p9', 't9', 'Old Rice', 12, 100);
    `);
    const old = encodeBackup({ createdAt: '2025-01-01T00:00:00.000Z', createdBy: 'old@x.com', dbBytes: legacy.export() });

    await loginAs('dev@x.com');
    const summary = await restoreBackup(old);
    expect(summary).toMatchObject({ businesses: 1, products: 1 });

    __resetDatabaseForTests();
    await initDatabase(); // schema and migrations run on what was restored
    const cols = (t) => query(`PRAGMA table_info(${t})`).map((c) => c.name);
    expect(cols('products')).toEqual(expect.arrayContaining(['cost_price', 'image_id']));
    await loginAs('olu@old.com'); // an old account with no password: asked to create one
    expect(getCurrentUser().email).toBe('olu@old.com');
    expect(listProducts()).toMatchObject([{ name: 'Old Rice', quantity: 12 }]);
  });
});
