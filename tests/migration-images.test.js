import { describe, it, expect, beforeAll } from 'vitest';
import initSqlJs from 'sql.js';
import { initDatabase, query } from '../src/db/database';
import { listProducts } from '../src/db/products';
import { listCategories } from '../src/db/categories';
import { saveImage, setProductImage, getImage } from '../src/db/images';
import { loginAs } from './helpers';

// A database as the previous version left it: products and categories with no
// picture column. Every product query now reads image_id, so a missing column
// would break the whole app - exactly what the upgrade must prevent.
beforeAll(async () => {
  const SQL = await initSqlJs();
  const db = new SQL.Database();
  db.run(`
    CREATE TABLE tenants (id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE users (id TEXT PRIMARY KEY, tenant_id TEXT, branch_id TEXT, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE, role TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active', email_verified INTEGER NOT NULL DEFAULT 1, created_at TEXT NOT NULL DEFAULT (datetime('now')));
    CREATE TABLE products (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, branch_id TEXT, name TEXT NOT NULL, barcode TEXT, sku TEXT, category_id TEXT,
      quantity REAL NOT NULL DEFAULT 0, base_price REAL NOT NULL DEFAULT 0, cost_price REAL, created_at TEXT NOT NULL DEFAULT (datetime('now')),
      updated_at TEXT NOT NULL DEFAULT (datetime('now')), deleted_at TEXT);
    CREATE TABLE categories (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, name TEXT NOT NULL);
    INSERT INTO tenants (id, name) VALUES ('t1', 'Biz');
    INSERT INTO users (id, tenant_id, name, email, role) VALUES ('u1', 't1', 'Olu', 'olu@biz.com', 'owner');
    INSERT INTO products (id, tenant_id, name, quantity, base_price) VALUES ('p1', 't1', 'Old Rice', 9, 100);
    INSERT INTO categories (id, tenant_id, name) VALUES ('c1', 't1', 'Old Category');
  `);
  const bytes = db.export();
  await new Promise((resolve, reject) => {
    const req = indexedDB.open('stockapp-db', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('sqlite-file');
    req.onsuccess = () => {
      const tx = req.result.transaction('sqlite-file', 'readwrite');
      tx.objectStore('sqlite-file').put(bytes, 'main');
      tx.oncomplete = resolve;
      tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });
  await initDatabase();
  await loginAs('olu@biz.com');
});

describe('upgrading a database from before pictures', () => {
  it('adds the picture columns and the pictures table', () => {
    const cols = (t) => query(`PRAGMA table_info(${t})`).map((c) => c.name);
    expect(cols('products')).toContain('image_id');
    expect(cols('categories')).toContain('image_id');
    expect(cols('images')).toEqual(expect.arrayContaining(['id', 'tenant_id', 'mime', 'bytes']));
  });

  it('existing products and categories still load, with no picture', () => {
    expect(listProducts()).toMatchObject([{ name: 'Old Rice', quantity: 9, image_id: null }]);
    expect(listCategories()).toMatchObject([{ name: 'Old Category', image_id: null }]);
  });

  it('a picture can then be added to an existing product', async () => {
    const id = await saveImage({ data: new Uint8Array([1, 2, 3]).buffer, mime: 'image/jpeg' });
    await setProductImage('p1', id);
    expect(listProducts()[0].image_id).toBe(id);
    expect((await getImage(id)).mime).toBe('image/jpeg');
  });
});
