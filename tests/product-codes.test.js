import { describe, it, expect, beforeAll } from 'vitest';
import { initDatabase, query, run } from '../src/db/database';
import { createSuperAdmin, createInviteCode } from '../src/db/users';
import { TEST_PASSWORD, joinVerified, loginAs, signUpVerified } from './helpers';
import { addProduct, updateProduct, deleteProduct } from '../src/db/products';
import { addProductCode, removeProductCode, listProductCodes } from '../src/db/codes';
import { findProductsByCode, resolveScanCode, unitForScan, searchProducts } from '../src/db/search';
import { listVarietiesForProduct, updateParentVariety } from '../src/db/varieties';
import { addToCart, listCart, clearCart } from '../src/db/cart';

let A, rice, hammer, carton, roll;
const unitsOf = (id) => listVarietiesForProduct(id);

beforeAll(async () => {
  await initDatabase();
  await createSuperAdmin({ name: 'Dev', email: 'dev@x.com', password: TEST_PASSWORD });
  A = await signUpVerified({ tenantName: 'Acme', name: 'Alice', email: 'alice@a.com' });
  rice = await addProduct({ name: 'Rice', barcode: 'PCS-1', sku: 'RICE-50', quantity: 25, base_price: 100 });
  hammer = await addProduct({ name: 'Hammer', barcode: 'HAM-1', quantity: 5, base_price: 50 });
  await updateParentVariety(unitsOf(rice).find((v) => v.name === 'Carton').id, { qty: 10, price: 900 });
  carton = unitsOf(rice).find((v) => v.name === 'Carton');
  roll = unitsOf(rice).find((v) => v.name === 'Roll'); // never set up
});

describe('several codes on one product, each meaning a unit', () => {
  it('a Carton barcode scans as a Carton, the main barcode as a Piece', async () => {
    await addProductCode({ productId: rice, code: '5000000000017', varietyId: carton.id });
    const c = findProductsByCode('5000000000017');
    expect(c).toHaveLength(1);
    expect(c[0]).toMatchObject({ id: rice, name: 'Rice', matched_variety_id: carton.id });
    expect(unitForScan(c[0]).name).toBe('Carton');

    const m = findProductsByCode('pcs-1');
    expect(m[0].matched_variety_id).toBeNull();
    expect(unitForScan(m[0]).name).toBe('Piece');
  });

  it('a code with no unit means the default unit', async () => {
    await addProductCode({ productId: rice, code: 'ALT-MFR-9' });
    const m = findProductsByCode('alt-mfr-9')[0];
    expect(m.id).toBe(rice);
    expect(unitForScan(m).name).toBe('Piece');
    expect(listProductCodes(rice).map((c) => [c.code, c.unit_name])).toEqual([['5000000000017', 'Carton'], ['ALT-MFR-9', null]]);
  });

  it('a scan resolves to found, ambiguous or not found', async () => {
    expect(resolveScanCode('5000000000017').status).toBe('found');
    expect(resolveScanCode('nothing-here').status).toBe('notfound');
    // older data where two products ended up with one code is reported, never guessed
    await run(`INSERT INTO product_codes (id, tenant_id, product_id, code) VALUES ('x1', ?, ?, 'DUP-1'), ('x2', ?, ?, 'DUP-1')`, [A.tenantId, rice, A.tenantId, hammer]);
    expect(resolveScanCode('DUP-1').status).toBe('ambiguous');
    await run(`DELETE FROM product_codes WHERE id IN ('x1', 'x2')`);
  });

  it('typed search also finds a product by part of an extra code', () => {
    expect(searchProducts('50000000').map((p) => p.name)).toEqual(['Rice']);
    expect(searchProducts('mfr-9').map((p) => p.name)).toEqual(['Rice']);
  });
});

describe('a code identifies exactly one thing', () => {
  it('is refused if any product already uses it as a barcode, SKU or extra code - any case', async () => {
    await expect(addProductCode({ productId: rice, code: 'ham-1' })).rejects.toThrow(/already used by "Hammer"/);
    await expect(addProductCode({ productId: hammer, code: 'rice-50' })).rejects.toThrow(/already used by "Rice"/);
    await expect(addProductCode({ productId: rice, code: 'pcs-1' })).rejects.toThrow(/already used by "Rice"/);
    await expect(addProductCode({ productId: hammer, code: '5000000000017' })).rejects.toThrow(/already used by "Rice"/);
    await expect(addProductCode({ productId: rice, code: ' alt-mfr-9 ' })).rejects.toThrow(/already used/);
  });

  it('new and edited products cannot take a code that is already an extra code', async () => {
    await expect(addProduct({ name: 'Clash', barcode: 'ALT-MFR-9', base_price: 1 })).rejects.toThrow(/already used by "Rice"/);
    await expect(addProduct({ name: 'Clash', sku: '5000000000017', base_price: 1 })).rejects.toThrow(/already used by "Rice"/);
    await expect(updateProduct(hammer, { name: 'Hammer', barcode: 'ALT-MFR-9', sku: '', quantity: 5, base_price: 50 })).rejects.toThrow(/already used by "Rice"/);
  });

  it('rejects bad input: empty, unknown product, a unit of another product, an unset unit', async () => {
    await expect(addProductCode({ productId: rice, code: '   ' })).rejects.toThrow(/Enter or scan/);
    await expect(addProductCode({ productId: 'nope', code: 'Z-1' })).rejects.toThrow(/Product not found/);
    await expect(addProductCode({ productId: hammer, code: 'Z-2', varietyId: carton.id })).rejects.toThrow(/Unit not found/);
    await expect(addProductCode({ productId: rice, code: 'Z-3', varietyId: roll.id })).rejects.toThrow(/not set up/);
    await expect(addProductCode({ productId: rice, code: 'x'.repeat(101) })).rejects.toThrow(/100 characters/);
  });

  it('removing a code frees it; removing a product frees all its codes', async () => {
    const id = listProductCodes(rice).find((c) => c.code === 'ALT-MFR-9').id;
    await removeProductCode(id);
    expect(findProductsByCode('ALT-MFR-9')).toEqual([]);
    const reused = await addProductCode({ productId: hammer, code: 'ALT-MFR-9' });
    expect(reused).toBeTruthy();

    await deleteProduct(hammer);
    expect(listProductCodes(hammer)).toEqual([]);
    expect(findProductsByCode('ALT-MFR-9')).toEqual([]);
    expect(findProductsByCode('HAM-1')).toEqual([]); // a deleted product's main barcode is free too
    await addProduct({ name: 'New hammer', barcode: 'HAM-1', base_price: 1 });
    expect(findProductsByCode('HAM-1')[0].name).toBe('New hammer');
  });
});

describe('scanning a Carton code in the cart respects stock', () => {
  it('each scan adds one Carton (10 pieces); the stock limit stops the third', async () => {
    await clearCart();
    const scan = async (code) => { const m = findProductsByCode(code)[0]; await addToCart(m, unitForScan(m), 1); };
    await scan('5000000000017');
    await scan('5000000000017');
    expect(listCart().map((l) => [l.variety_name, l.quantity])).toEqual([['Carton', 2]]);
    await expect(scan('5000000000017')).rejects.toThrow(/Not enough stock/); // 30 > 25
    await scan('PCS-1'); // the single-item barcode adds a Piece line (20 + 1 = 21 <= 25)
    expect(listCart().map((l) => [l.variety_name, l.quantity])).toEqual([['Carton', 2], ['Piece', 1]]);
    await clearCart();
  });
});

describe('permissions and isolation', () => {
  it('a cashier cannot add or remove codes', async () => {
    const code = await createInviteCode({ tenantId: A.tenantId, role: 'cashier', createdByUserId: A.userId });
    await joinVerified({ code, name: 'Chidi', email: 'chidi@a.com' });
    const id = listProductCodes(rice)[0].id;
    await expect(addProductCode({ productId: rice, code: 'C-1' })).rejects.toThrow(/permission/);
    await expect(removeProductCode(id)).rejects.toThrow(/permission/);
    await loginAs('alice@a.com');
    expect(listProductCodes(rice).some((c) => c.id === id)).toBe(true);
  });

  it('another business neither sees nor removes these codes, and may reuse them for its own products', async () => {
    const id = listProductCodes(rice)[0].id;
    await signUpVerified({ tenantName: 'Beta', name: 'Bob', email: 'bob@b.com' });
    expect(findProductsByCode('5000000000017')).toEqual([]);
    expect(listProductCodes(rice)).toEqual([]);
    await removeProductCode(id); // not theirs: removes nothing
    const mine = await addProduct({ name: 'Beta rice', barcode: '5000000000017', quantity: 1, base_price: 1 });
    expect(findProductsByCode('5000000000017')[0].id).toBe(mine);
    expect(query(`SELECT COUNT(*) AS c FROM product_codes WHERE id = ?`, [id])[0].c).toBe(1);
  });
});
