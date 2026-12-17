// GENERATED from tests/multibranch.test.js by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.
import { describe, it, expect, beforeAll } from 'vitest';
import { initDatabase, query, runBatch } from '../db/database';
import { createSuperAdmin, createInviteCode } from '../db/users';
import { TEST_PASSWORD, joinVerified, loginAs, signUpVerified } from './helpers';
import { listBranches, addBranch, setBranchActive } from '../db/branches';
import { addProduct, listProducts, getProduct, addStock } from '../db/products';
import { searchProducts } from '../db/search';
import { transferStock, listTransfers, listProductStockByBranch } from '../db/stock';
import { addToCart, completeSale, listCart } from '../db/cart';
import { listSales, getSale, getSaleItems, getSalesRevenue } from '../db/sales';
import { addExpense, listExpenses, getTotalExpenses } from '../db/expenses';
import { listVarietiesForProduct } from '../db/varieties';
import { getCurrentBranchId, setViewingBranchId } from '../db/session';

let A, B, mainA, lekki, productId;

const piece = async () => (await listVarietiesForProduct(productId)).find((v) => v.name === 'Piece');
const stockAt = async (branchId) => (await listProductStockByBranch(productId)).find((r) => r.branch_id === branchId).quantity;

beforeAll(async () => {
  await initDatabase();
  await createSuperAdmin({ name: 'Dev', email: 'dev@x.com', password: TEST_PASSWORD });
  A = await signUpVerified({ tenantName: 'Acme', name: 'Alice', email: 'alice@a.com' });
});

describe('branches', () => {
  it('a new tenant starts with one Main Branch, selected by default', async () => {
    const branches = await listBranches();
    expect(branches).toHaveLength(1);
    expect(branches[0].name).toBe('Main Branch');
    mainA = branches[0];
    expect(await getCurrentBranchId()).toBe(mainA.id);
  });

  it('owner can add a branch; duplicate names are refused', async () => {
    const id = await addBranch('Lekki Outlet');
    lekki = (await listBranches()).find((b) => b.id === id);
    expect(await listBranches()).toHaveLength(2);
    await expect(addBranch('lekki outlet')).rejects.toThrow(/already exists/);
  });
});

describe('per-branch stock', () => {
  it('opening stock goes to the selected branch only', async () => {
    productId = await addProduct({ name: 'Rice 50kg', quantity: 10, base_price: 100 });
    expect((await listProducts())[0].quantity).toBe(10);
    setViewingBranchId(lekki.id);
    expect((await listProducts())[0].quantity).toBe(0);
    expect((await searchProducts('rice'))[0].quantity).toBe(0);
  });

  it('Add Stock applies to the working branch and "all" sums them', async () => {
    await addStock(productId, 5, 'delivery');
    expect((await getProduct(productId)).quantity).toBe(5);
    setViewingBranchId(null);
    expect(await getCurrentBranchId()).toBeNull();
    expect((await getProduct(productId)).quantity).toBe(15);
    expect((await listProducts())[0].quantity).toBe(15);
  });

  it('writing branch data while viewing all branches is refused', async () => {
    await expect(addStock(productId, 1)).rejects.toThrow(/specific branch/);
    await expect(addToCart(await getProduct(productId), await piece(), 1)).rejects.toThrow(/specific branch/);
  });
});

describe('stock transfers', () => {
  it('moves stock between branches and logs it', async () => {
    setViewingBranchId(mainA.id);
    await transferStock({ productId, fromBranchId: mainA.id, toBranchId: lekki.id, quantity: 4, note: 'restock Lekki' });
    expect(await stockAt(mainA.id)).toBe(6);
    expect(await stockAt(lekki.id)).toBe(9);
    const log = await listTransfers();
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ product_name: 'Rice 50kg', from_branch_name: 'Main Branch', to_branch_name: 'Lekki Outlet', quantity: 4 });
  });

  it('refuses over-transfers, same-branch transfers and bad quantities - and changes nothing', async () => {
    await expect(transferStock({ productId, fromBranchId: mainA.id, toBranchId: lekki.id, quantity: 7 })).rejects.toThrow(/Not enough stock/);
    await expect(transferStock({ productId, fromBranchId: mainA.id, toBranchId: mainA.id, quantity: 1 })).rejects.toThrow(/two different branches/);
    await expect(transferStock({ productId, fromBranchId: mainA.id, toBranchId: lekki.id, quantity: 0 })).rejects.toThrow(/greater than zero/);
    expect(await stockAt(mainA.id)).toBe(6);
    expect(await stockAt(lekki.id)).toBe(9);
    expect(await listTransfers()).toHaveLength(1);
  });

  it('a failed batch is rolled back completely (atomic)', async () => {
    await expect(
      runBatch([
        { sql: `INSERT INTO tenants (id, name) VALUES ('ghost', 'Ghost')` },
        { sql: `INSERT INTO table_that_does_not_exist VALUES (1)` },
      ])
    ).rejects.toThrow();
    expect(await query(`SELECT id FROM tenants WHERE id = 'ghost'`)).toHaveLength(0);
  });
});

describe('branch staff', () => {
  let managerMain;

  it('a cashier invited to Lekki is locked to Lekki and cannot transfer or manage branches', async () => {
    const code = await createInviteCode({ tenantId: A.tenantId, role: 'cashier', branchId: lekki.id, createdByUserId: A.userId });
    await joinVerified({ code, name: 'Chidi', email: 'chidi@a.com' });
    expect(await getCurrentBranchId()).toBe(lekki.id);
    setViewingBranchId(mainA.id); // a cashier cannot pick another branch
    expect(await getCurrentBranchId()).toBe(lekki.id);
    expect((await listProducts())[0].quantity).toBe(9);
    await expect(transferStock({ productId, fromBranchId: lekki.id, toBranchId: mainA.id, quantity: 1 })).rejects.toThrow(/permission/);
    await expect(addBranch('Sneaky')).rejects.toThrow(/Only an Owner or Admin/);
  });

  it('a sale deducts only the selling branch and is recorded against it', async () => {
    await addToCart(await getProduct(productId), await piece(), 3);
    expect(await listCart()).toHaveLength(1);
    const saleId = await completeSale();
    expect((await getProduct(productId)).quantity).toBe(6); // Lekki: 9 - 3
    expect(await listCart()).toHaveLength(0);
    expect((await getSale(saleId)).branch_name).toBe('Lekki Outlet');
    expect(await getSaleItems(saleId)).toHaveLength(1);
    expect(await listSales()).toHaveLength(1);
  });

  it('the cashier only sees Lekki sales; the owner sees them per branch and combined', async () => {
    await loginAs('alice@a.com');
    setViewingBranchId(mainA.id);
    expect(await listSales()).toHaveLength(0);
    expect(await stockAt(mainA.id)).toBe(6); // untouched by Lekki's sale
    setViewingBranchId(lekki.id);
    expect(await listSales()).toHaveLength(1);
    setViewingBranchId(null);
    expect(await listSales()).toHaveLength(1);
    expect((await listSales())[0].branch_name).toBe('Lekki Outlet');
    expect(await getSalesRevenue()).toBe(300);
  });

  it('carts are per user: the owner never sees the cashier\'s open cart', async () => {
    await loginAs('chidi@a.com');
    await addToCart(await getProduct(productId), await piece(), 1);
    expect(await listCart()).toHaveLength(1);
    await loginAs('alice@a.com');
    setViewingBranchId(lekki.id);
    expect(await listCart()).toHaveLength(0);
  });

  it('a manager can only transfer OUT of their own branch', async () => {
    const code = await createInviteCode({ tenantId: A.tenantId, role: 'manager', branchId: mainA.id, createdByUserId: A.userId });
    await joinVerified({ code, name: 'Mary', email: 'mary@a.com' });
    managerMain = true;
    await expect(transferStock({ productId, fromBranchId: lekki.id, toBranchId: mainA.id, quantity: 1 })).rejects.toThrow(/own branch/);
    await transferStock({ productId, fromBranchId: mainA.id, toBranchId: lekki.id, quantity: 1 });
    expect(await stockAt(mainA.id)).toBe(5);
    expect(await stockAt(lekki.id)).toBe(7);
  });

  it('expenses belong to one branch; staff cannot file against another', async () => {
    await addExpense({ amount: 50, expenseDate: '2026-10-01', description: 'Main rent' });
    await loginAs('chidi@a.com');
    await addExpense({ amount: 20, expenseDate: '2026-10-01', description: 'Lekki fuel', branchId: mainA.id });
    expect((await listExpenses()).map((e) => e.description)).toEqual(['Lekki fuel']);
    expect(await getTotalExpenses()).toBe(20);
    expect(managerMain).toBe(true);
    await loginAs('alice@a.com');
    setViewingBranchId(null);
    expect(await getTotalExpenses()).toBe(70);
    await expect(addExpense({ amount: 5, expenseDate: '2026-10-01' })).rejects.toThrow(/Choose which branch/);
  });
});

describe('branch rules', () => {
  it('cannot deactivate a branch that still has active staff', async () => {
    await loginAs('alice@a.com');
    await expect(setBranchActive(lekki.id, false)).rejects.toThrow(/staff/);
  });
});

describe('tenant isolation still holds', () => {
  it('a second business cannot see or touch the first one\'s branches, stock or sales', async () => {
    B = await signUpVerified({ tenantName: 'Beta', name: 'Bob', email: 'bob@b.com' });
    expect(await listBranches()).toHaveLength(1);
    expect((await listBranches())[0].id).not.toBe(mainA.id);
    expect(await listProducts()).toHaveLength(0);
    expect(await getProduct(productId)).toBeNull();
    expect(await listSales()).toHaveLength(0);
    const bMain = (await listBranches())[0];
    await expect(transferStock({ productId, fromBranchId: mainA.id, toBranchId: bMain.id, quantity: 1 })).rejects.toThrow(/not found/i);
  });

  it('cannot deactivate the last active branch', async () => {
    await expect(setBranchActive((await listBranches())[0].id, false)).rejects.toThrow(/last active branch/);
  });
});
