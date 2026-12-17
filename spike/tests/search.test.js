// GENERATED from tests/search.test.js by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.
import { describe, it, expect, beforeAll } from 'vitest';
import { initDatabase } from '../db/database';
import { createSuperAdmin } from '../db/users';
import { TEST_PASSWORD, signUpVerified } from './helpers';
import { addProduct } from '../db/products';
import { addCategory } from '../db/categories';
import { searchProducts } from '../db/search';

beforeAll(async () => {
  await initDatabase();
  await createSuperAdmin({ name: 'Dev', email: 'dev@x.com', password: TEST_PASSWORD });
  await signUpVerified({ tenantName: 'Acme', name: 'Alice', email: 'alice@a.com' });
  const groceries = await addCategory('Groceries');
  const tools = await addCategory('Hardware Tools');
  await addProduct({ name: 'Rice 50kg', barcode: '6001234567890', sku: 'RICE-50', categoryId: groceries, quantity: 4, base_price: 100 });
  await addProduct({ name: 'Hammer', barcode: 'QR:HAM-001', sku: 'HM-1', categoryId: tools, quantity: 0, base_price: 50 });
});

describe('finding a product on the purchase order screen', () => {
  const names = async (term) => (await searchProducts(term)).map((p) => p.name);

  it('by name, partial and any case', async () => {
    expect(await names('rice')).toEqual(['Rice 50kg']);
    expect(await names('HAMM')).toEqual(['Hammer']);
  });
  it('by barcode, including a scanned QR code\'s text', async () => {
    expect(await names('6001234567890')).toEqual(['Rice 50kg']);
    expect(await names('QR:HAM-001')).toEqual(['Hammer']);
  });
  it('by SKU', async () => {
    expect(await names('rice-50')).toEqual(['Rice 50kg']);
  });
  it('by category', async () => {
    expect(await names('groc')).toEqual(['Rice 50kg']);
    expect(await names('tools')).toEqual(['Hammer']);
  });
  it('finds products with no stock too (you buy what you ran out of)', async () => {
    expect((await searchProducts('hammer'))[0].quantity).toBe(0);
  });
  it('shows nothing for a miss, and lists products when the box is empty', async () => {
    expect(await names('zzzz')).toEqual([]);
    expect((await names('')).sort()).toEqual(['Hammer', 'Rice 50kg']);
  });
});
