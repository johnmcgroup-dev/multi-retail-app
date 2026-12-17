// The question this answers: if a programmer WRITES A BAD QUERY and forgets the "which business" filter,
// can one business see or change another's data? With database-enforced isolation (row-level security) it must not.
// Runs only in isolation mode:  SPIKE_RLS=1 npx vitest run
import { describe, it, expect, beforeAll } from 'vitest';
import { initDatabase, query, run } from '../db/database.js';
import { createSuperAdmin } from '../db/users.js';
import { addProduct } from '../db/products.js';
import { signUpVerified, loginAs, TEST_PASSWORD } from './helpers.js';
import { logout } from '../db/session.js';

const ISOLATED = process.env.SPIKE_RLS === '1';
let A, B, aliceProducts, bobProducts;
const names = async (sql, params) => (await query(sql, params)).map((r) => r.name).sort();

describe.skipIf(!ISOLATED)('queries that forget the business filter', () => {
  beforeAll(async () => {
    await initDatabase();
    await createSuperAdmin({ name: 'Dev', email: 'dev@x.com', password: TEST_PASSWORD });
    A = await signUpVerified({ tenantName: 'Acme', name: 'Alice', email: 'alice@a.com' });
    aliceProducts = [await addProduct({ name: 'Acme Rice', quantity: 5, base_price: 100 }), await addProduct({ name: 'Acme Beans', quantity: 5, base_price: 50 })];
    B = await signUpVerified({ tenantName: 'Beta', name: 'Bob', email: 'bob@b.com' });
    bobProducts = [await addProduct({ name: 'Beta Salt', quantity: 5, base_price: 10 })];
  });

  it('SELECT everything: only the logged-in business\'s rows come back, in tables with and without a tenant column', async () => {
    await loginAs('bob@b.com');
    expect(await names('SELECT name FROM products')).toEqual(['Beta Salt']);                   // has tenant_id
    expect((await query('SELECT DISTINCT product_id FROM product_varieties')).map((r) => r.product_id)).toEqual(bobProducts); // no tenant_id: protected through its parent
    expect((await query('SELECT COUNT(*) AS c FROM branch_stock'))[0].c).toBe(1);
    await loginAs('alice@a.com');
    expect(await names('SELECT name FROM products')).toEqual(['Acme Beans', 'Acme Rice']);
  });

  it('UPDATE and DELETE with no filter only ever touch the logged-in business', async () => {
    await loginAs('bob@b.com');
    await run(`UPDATE products SET name = 'HACKED'`);
    await run(`DELETE FROM product_varieties`);
    expect(await names('SELECT name FROM products')).toEqual(['HACKED']);
    await loginAs('alice@a.com');
    expect(await names('SELECT name FROM products')).toEqual(['Acme Beans', 'Acme Rice']);          // untouched
    expect((await query('SELECT COUNT(*) AS c FROM product_varieties'))[0].c).toBeGreaterThan(0);   // untouched
  });

  it('writing a row that belongs to another business is refused by the database', async () => {
    await loginAs('bob@b.com');
    await expect(run(`INSERT INTO products (id, tenant_id, name, base_price) VALUES ('sneak', ?, 'Planted in Acme', 1)`, [A.tenantId])).rejects.toThrow(/row-level security/);
    await expect(run(`INSERT INTO product_varieties (id, product_id, name, qty, price) VALUES ('sneak2', ?, 'Piece', 1, 1)`, [aliceProducts[0]])).rejects.toThrow(/row-level security/);
    await expect(run(`UPDATE products SET tenant_id = ?`, [A.tenantId])).rejects.toThrow(/row-level security/); // cannot hand Beta's rows to Acme either
  });

  it('with nobody logged in, every business table is empty', async () => {
    await logout(); // logging out now touches the database, so it must be waited for
    for (const table of ['products', 'product_varieties', 'customers', 'sales', 'sale_items', 'branch_stock', 'branches', 'categories']) {
      expect((await query(`SELECT COUNT(*) AS c FROM ${table}`))[0].c, table).toBe(0);
    }
  });

  it('a business cannot choose which business it is by writing to browser storage', async () => {
    await loginAs('bob@b.com');
    globalThis.localStorage.setItem('stockapp_viewing_tenant_id', A.tenantId); // what a hostile browser could do
    expect(await names('SELECT name FROM products')).toEqual(['HACKED']);                           // still only Beta's
  });

  it('the Super Admin sees the business they have chosen to look at, and only that one', async () => {
    await loginAs('dev@x.com');
    globalThis.localStorage.setItem('stockapp_viewing_tenant_id', A.tenantId);
    expect(await names('SELECT name FROM products')).toEqual(['Acme Beans', 'Acme Rice']);
    globalThis.localStorage.setItem('stockapp_viewing_tenant_id', B.tenantId);
    expect(await names('SELECT name FROM products')).toEqual(['HACKED']);
  });
});
