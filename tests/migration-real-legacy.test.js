// A REAL database made by the previous release's own code (a business trading in dollars, with decimal amounts and
// prefixed IDs), kept as a fixture. Starting the new version on it must convert every amount exactly, leave everything
// else untouched, and carry on working on top of it.
import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { initDatabase, query } from '../src/db/database';
import { MONEY_AMOUNTS, MONEY_UNIT_COSTS, MONEY_CHILDREN } from '../src/db/migrations';
import { loginAs } from './helpers';
import { listProducts, getProduct } from '../src/db/products';
import { listVarietiesForProduct } from '../src/db/varieties';
import { getCustomer } from '../src/db/customers';
import { getCompanySettings } from '../src/db/companySettings';
import { addToCart, completeSale, clearCart } from '../src/db/cart';
import { getSalesRevenue } from '../src/db/sales';
import { getCostOfGoodsSold } from '../src/db/profit';

const old = JSON.parse(readFileSync('tests/fixtures/legacy-v25-usd.expected.json', 'utf8'));
const amounts = {}; const unitCosts = {};
for (const [t, cols] of MONEY_AMOUNTS) amounts[t] = new Set(cols);
for (const [t, cols] of MONEY_UNIT_COSTS) unitCosts[t] = new Set(cols);
for (const [t, a, u] of MONEY_CHILDREN) { amounts[t] = new Set(a); unitCosts[t] = new Set(u); }

beforeAll(async () => {
  const bytes = new Uint8Array(readFileSync('tests/fixtures/legacy-v25-usd.db'));
  await new Promise((resolve, reject) => {          // put it where the app keeps its saved database, as if it were already in the browser
    const req = indexedDB.open('stockapp-db', 1);
    req.onupgradeneeded = () => req.result.createObjectStore('sqlite-file');
    req.onsuccess = () => {
      const tx = req.result.transaction('sqlite-file', 'readwrite');
      tx.objectStore('sqlite-file').put(bytes, 'main');
      tx.oncomplete = resolve; tx.onerror = () => reject(tx.error);
    };
    req.onerror = () => reject(req.error);
  });
  await initDatabase();                              // starting the new version converts it
});

describe('starting the new version on a real database from the previous release', () => {
  it('has data in every table that holds money', () => {
    for (const t of Object.keys(old)) expect(old[t].length, t).toBeGreaterThan(0);
  });

  it('converts every amount to whole cents exactly, every unit cost by x100 without rounding, and changes nothing else', () => {
    for (const [table, rows] of Object.entries(old)) {
      const now = query(`SELECT * FROM ${table} ORDER BY rowid`);
      expect(now.length, table).toBe(rows.length);
      rows.forEach((before, i) => {
        for (const [col, was] of Object.entries(before)) {
          const is = now[i][col];
          const where = `${table}[${i}].${col}`;
          if (was === null) expect(is, where).toBeNull();
          else if (amounts[table]?.has(col)) expect(is, where).toBe(Math.round(Number((was * 100).toPrecision(12))));
          else if (unitCosts[table]?.has(col)) expect(is, where).toBeCloseTo(was * 100, 6);
          else expect(is, where).toEqual(was);       // IDs, names, quantities, dates, points: untouched
        }
      });
    }
  });

  it('shows what a person would expect to see', async () => {
    await loginAs('olu@legacy.com');                 // the old account and password still work
    const rice = listProducts().find((p) => p.name === 'Rice');
    expect(rice).toMatchObject({ base_price: 1250, cost_price: 825 });          // $12.50 and $8.25
    expect(listProducts().find((p) => p.name === 'Beans')).toMatchObject({ base_price: 4999, cost_price: 3010 });
    expect(listVarietiesForProduct(rice.id).find((v) => v.name === 'Carton').price).toBe(12000); // $120.00
    expect(getCompanySettings()).toMatchObject({ points_redeem_value: 50, default_credit_limit: 50000, points_per_amount: 0.1 });
  });

  it('old IDs are kept as they were, new records get the new kind, and the two work side by side', async () => {
    const rice = listProducts().find((p) => p.name === 'Rice');
    await clearCart();
    await addToCart(getProduct(rice.id), listVarietiesForProduct(rice.id).find((v) => v.name === 'Piece'), 1);
    const saleId = await completeSale({});
    expect(saleId).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);

    // a record from an even older release, with a prefixed ID, in the same business
    const tenant = query(`SELECT tenant_id FROM products WHERE id = ?`, [rice.id])[0].tenant_id;
    const { run } = await import('../src/db/database');
    await run(`INSERT INTO products (id, tenant_id, name, base_price) VALUES ('prod_0a1b2c3d-1111-4222-8333-444455556666', ?, 'Old-style ID item', 100)`, [tenant]);
    expect(getProduct('prod_0a1b2c3d-1111-4222-8333-444455556666')).toMatchObject({ name: 'Old-style ID item', base_price: 100 });
    expect(listProducts().map((p) => p.name)).toEqual(expect.arrayContaining(['Rice', 'Beans', 'Old-style ID item']));
  });

  it('carries on working on top of the converted data, to the cent', async () => {
    const rice = listProducts().find((p) => p.name === 'Rice');
    const jane = query(`SELECT id FROM customers WHERE name = 'Jane'`)[0].id;
    const before = getCustomer(jane).balance;
    await clearCart();
    await addToCart(getProduct(rice.id), listVarietiesForProduct(rice.id).find((v) => v.name === 'Piece'), 2);
    await completeSale({ customerId: jane, amountPaid: 1000 });                  // $25.00 sale, $10.00 paid
    expect(getCustomer(jane).balance).toBe(before + 1500);
    expect(Number.isInteger(getSalesRevenue())).toBe(true);
    expect(Number.isInteger(getCostOfGoodsSold().cogs)).toBe(true);
  });
});
