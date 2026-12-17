// GENERATED from tests/lowstock.test.js by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.
import { describe, it, expect, beforeAll } from 'vitest';
import { initDatabase, query, run } from '../db/database';
import { createSuperAdmin, createInviteCode } from '../db/users';
import { signUpVerified, joinVerified, loginAs, TEST_PASSWORD } from './helpers';
import { addProduct, updateProduct, deleteProduct, getProduct, listProducts, addStock } from '../db/products';
import { setBranchStock } from '../db/stock';
import { addBranch } from '../db/branches';
import { listVarietiesForProduct } from '../db/varieties';
import { addToCart, completeSale, clearCart } from '../db/cart';
import { setViewingBranchId, getCurrentBranchId } from '../db/session';
import { listLowStock, countLowStock } from '../db/lowStock';

let A, main, lekki, rice, beans, oil, salt, hammer;
const names = (rows) => rows.map((r) => `${r.name}@${r.branch_name}:${r.status}`);

beforeAll(async () => {
  await initDatabase();
  await createSuperAdmin({ name: 'Dev', email: 'dev@x.com', password: TEST_PASSWORD });
  A = await signUpVerified({ tenantName: 'Acme', name: 'Alice', email: 'alice@a.com' });
  main = await getCurrentBranchId();
  const l = await addBranch('Lekki');
  lekki = typeof l === 'string' ? l : l.id;
  rice = await addProduct({ name: 'Rice', quantity: 25, base_price: 100, reorder_level: 10 });
  beans = await addProduct({ name: 'Beans', quantity: 3, base_price: 100, reorder_level: 5 });
  oil = await addProduct({ name: 'Oil', quantity: 0, base_price: 100, reorder_level: 0 });
  salt = await addProduct({ name: 'Salt', quantity: 0, base_price: 10 });           // no level: never warns
  hammer = await addProduct({ name: 'Hammer', quantity: 5, base_price: 50, reorder_level: 5 }); // exactly at the level
  await setBranchStock(rice, lekki, 4);                                              // Rice is low at Lekki only
});

describe('which products are flagged', () => {
  it('at the branch being worked in: out of stock first, then the closest to running out', async () => {
    expect(await getCurrentBranchId()).toBe(main);
    // Oil is gone (level 0), Beans 3 of 5, Hammer exactly at its level (5 of 5). Rice (25 of 10) and Salt (no level) are fine.
    expect(names(await listLowStock())).toEqual(['Oil@Main Branch:out', 'Beans@Main Branch:low', 'Hammer@Main Branch:low']);
    expect(await countLowStock()).toBe(3);
  });

  it('a different branch has its own picture', async () => {
    try {
      setViewingBranchId(lekki);
      expect(names(await listLowStock())).toEqual(['Rice@Lekki:low']); // Beans has no stock record at Lekki, so it is not flagged there
    } finally { setViewingBranchId(main); }
  });

  it('viewing all branches lists every branch that is low, so one branch is not hidden by another', async () => {
    try {
      setViewingBranchId(null);
      expect(names(await listLowStock())).toEqual([
        'Oil@Main Branch:out', 'Rice@Lekki:low', 'Beans@Main Branch:low', 'Hammer@Main Branch:low',
      ]);
    } finally { setViewingBranchId(main); }
  });

  it('the list carries what the screen needs', async () => {
    const beansRow = (await listLowStock()).find((r) => r.name === 'Beans');
    expect(beansRow).toMatchObject({ product_id: beans, quantity: 3, reorder_level: 5, branch_id: main });
  });
});

describe('the list follows the stock', () => {
  it('a sale can push a product into low stock, and adding stock takes it out', async () => {
    expect(names(await listLowStock())).not.toContain('Rice@Main Branch:low');
    await clearCart();
    await addToCart(await getProduct(rice), (await listVarietiesForProduct(rice)).find((v) => v.name === 'Piece'), 16); // 25 - 16 = 9, under 10
    await completeSale();
    expect(names(await listLowStock())).toContain('Rice@Main Branch:low');

    await addStock(rice, 20, 'delivery');                                                                // 29
    expect(names(await listLowStock())).not.toContain('Rice@Main Branch:low');
  });

  it('changing the level changes the warning; clearing it switches the warning off', async () => {
    const before = await getProduct(beans);
    await updateProduct(beans, { name: before.name, barcode: '', sku: '', categoryId: '', quantity: 3, base_price: 100, reorder_level: 2 });
    expect(names(await listLowStock())).not.toContain('Beans@Main Branch:low');   // 3 is above 2
    await updateProduct(beans, { name: before.name, barcode: '', sku: '', categoryId: '', quantity: 3, base_price: 100, reorder_level: 3 });
    expect(names(await listLowStock())).toContain('Beans@Main Branch:low');       // now at its level
    await updateProduct(beans, { name: before.name, barcode: '', sku: '', categoryId: '', quantity: 3, base_price: 100, reorder_level: '' });
    expect((await getProduct(beans)).reorder_level).toBeNull();
    expect(names(await listLowStock())).not.toContain('Beans@Main Branch:low');
    await updateProduct(beans, { name: before.name, barcode: '', sku: '', categoryId: '', quantity: 3, base_price: 100, reorder_level: 5 });
  });

  it('editing a product without mentioning the level leaves the level alone', async () => {
    await updateProduct(hammer, { name: 'Hammer (steel)', barcode: '', sku: '', categoryId: '', quantity: 5, base_price: 50 });
    expect((await getProduct(hammer)).reorder_level).toBe(5);
  });

  it('refuses a negative or non-numeric level, on add and on edit', async () => {
    await expect(addProduct({ name: 'Bad', base_price: 1, reorder_level: -1 })).rejects.toThrow(/0 or more/);
    await expect(addProduct({ name: 'Bad', base_price: 1, reorder_level: 'lots' })).rejects.toThrow(/0 or more/);
    await expect(updateProduct(hammer, { name: 'Hammer', barcode: '', sku: '', categoryId: '', quantity: 5, base_price: 50, reorder_level: -2 })).rejects.toThrow(/0 or more/);
    expect((await getProduct(hammer)).reorder_level).toBe(5);
    expect((await query(`SELECT COUNT(*) AS c FROM products WHERE name = 'Bad'`))[0].c).toBe(0);
  });

  it('removed products and deactivated branches are not flagged', async () => {
    const gone = await addProduct({ name: 'Discontinued', quantity: 0, base_price: 1, reorder_level: 5 });
    expect(names(await listLowStock())).toContain('Discontinued@Main Branch:out');
    await deleteProduct(gone);
    expect(names(await listLowStock())).not.toContain('Discontinued@Main Branch:out');

    const sneaky = await addBranch('Closed Branch');
    const sneakyId = typeof sneaky === 'string' ? sneaky : sneaky.id;
    await setBranchStock(rice, sneakyId, 1);
    try {
      setViewingBranchId(null);
      expect(names(await listLowStock())).toContain('Rice@Closed Branch:low');
      await run(`UPDATE branches SET is_active = 0 WHERE id = ?`, [sneakyId]); // as the Branches page does
      expect(names(await listLowStock())).not.toContain('Rice@Closed Branch:low');
    } finally { setViewingBranchId(main); }
  });

  it('the product list carries the level, so it can show a badge', async () => {
    expect((await listProducts()).find((p) => p.id === beans).reorder_level).toBe(5);
  });
});

describe('whose stock you can see', () => {
  it('another business sees only its own low stock', async () => {
    await signUpVerified({ tenantName: 'Beta', name: 'Bob', email: 'bob@b.com' });
    expect(await listLowStock()).toEqual([]);
    await addProduct({ name: 'Beta item', quantity: 1, base_price: 1, reorder_level: 5 });
    expect(names(await listLowStock())).toEqual(['Beta item@Main Branch:low']);
    await loginAs('alice@a.com');
    expect(names(await listLowStock())).not.toContain('Beta item@Main Branch:low');
  });

  it('a cashier at a branch sees only that branch', async () => {
    const code = await createInviteCode({ tenantId: A.tenantId, role: 'cashier', branchId: lekki });
    await joinVerified({ code, name: 'Chidi Okafor', email: 'chidi@a.com' });
    expect(names(await listLowStock())).toEqual(['Rice@Lekki:low']);
  });
});
