import { describe, it, expect, beforeAll } from 'vitest';
import { readFileSync } from 'node:fs';
import { initDatabase, query, run } from '../src/db/database';
import { runMigrations, MONEY_AMOUNTS, MONEY_UNIT_COSTS, MONEY_CHILDREN } from '../src/db/migrations';
import { createSuperAdmin } from '../src/db/users';
import { signUpVerified, TEST_PASSWORD } from './helpers';
import { saveCompanySettings } from '../src/db/companySettings';
import { addProduct, getProduct } from '../src/db/products';
import { listVarietiesForProduct, updateParentVariety } from '../src/db/varieties';
import { addCustomer, recordPayment, setCustomerCreditLimit } from '../src/db/customers';
import { addSupplier, createPurchaseOrder, receivePurchaseOrder, getPurchaseOrder, recordSupplierPayment } from '../src/db/purchases';
import { addExpense } from '../src/db/expenses';
import { addToCart, completeSale, clearCart } from '../src/db/cart';
import { processReturn, listReturnableLines } from '../src/db/returns';

// Which columns hold money? Worked out from the schema itself, independently of the migration's own lists, so a
// money column added later without being added to the conversion makes this test fail.
const MONEY = /(price|cost|total|amount|balance|paid|limit|refund|value|subtotal|owed|payment|credit)/i;
const NOT_MONEY = /(quantity|qty|points|rate|per_amount|base_units|failures|known)/i;
const NOT_MONEY_EXACT = new Set(['loyalty_ledger.balance_after']); // a balance of POINTS
const EXTRA = ['sale_returns.money_back', 'company_settings.points_redeem_value'];
function moneyColumnsFromSchema() {
  const sql = readFileSync('src/db/schema.sql', 'utf8').replace(/--[^\n]*/g, '');
  const found = new Set(EXTRA);
  let table = null;
  for (const line of sql.split('\n')) {
    const t = line.match(/CREATE TABLE IF NOT EXISTS\s+(\w+)/);
    if (t) table = t[1];
    const c = line.match(/^\s*(\w+)\s+(INTEGER|REAL)\b/);
    if (c && table && MONEY.test(c[1]) && !NOT_MONEY.test(c[1]) && !NOT_MONEY_EXACT.has(`${table}.${c[1]}`)) found.add(`${table}.${c[1]}`);
  }
  return [...found].sort();
}
const UNIT_COSTS = new Set(['branch_stock.avg_cost', 'sale_items.cost_per_base_unit', 'sale_return_items.cost_per_base_unit']);
const migrationColumns = () => [...new Set([
  ...MONEY_AMOUNTS.flatMap(([t, c]) => c.map((x) => `${t}.${x}`)),
  ...MONEY_UNIT_COSTS.flatMap(([t, c]) => c.map((x) => `${t}.${x}`)),
  ...MONEY_CHILDREN.flatMap(([t, a, u]) => [...a, ...u].map((x) => `${t}.${x}`)),
])].sort();

describe('no money column can be forgotten', () => {
  it('the conversion covers exactly the money columns the schema declares', () => {
    expect(migrationColumns()).toEqual(moneyColumnsFromSchema());
  });
});

const snapshot = () => Object.fromEntries(migrationColumns().map((tc) => {
  const [t, c] = tc.split('.');
  return [tc, query(`SELECT ${c} AS v FROM ${t} ORDER BY rowid`).map((r) => r.v)];
}));

let before;
beforeAll(async () => {
  await initDatabase();
  await createSuperAdmin({ name: 'Dev', email: 'dev@x.com', password: TEST_PASSWORD });
  await signUpVerified({ tenantName: 'Acme', name: 'Alice', email: 'alice@a.com' });

  // a business that trades in dollars, with data in every place money lives
  await saveCompanySettings({ company_name: 'Acme', address: '', phone: '', email: '', points_per_amount: 0.1, points_redeem_value: 100, currency_code: 'USD', default_credit_limit: 500000 });
  const rice = await addProduct({ name: 'Rice', barcode: 'R1', quantity: 0, base_price: 10000, cost_price: 6000 });
  let vs = listVarietiesForProduct(rice);
  const piece = vs.find((v) => v.name === 'Piece');
  await updateParentVariety(vs.find((v) => v.name === 'Carton').id, { qty: 10, price: 90000 });
  const carton = listVarietiesForProduct(rice).find((v) => v.name === 'Carton');
  const supplier = await addSupplier({ name: 'Dangote' });
  const poId = await createPurchaseOrder({
    supplierId: supplier, orderDate: '2026-11-01',
    items: [{ productId: rice, varietyId: carton.id, quantity: 3, unitCost: 80000 }, { productId: rice, varietyId: piece.id, quantity: 20, unitCost: 8001 }],
  });
  const po = getPurchaseOrder(poId);
  await receivePurchaseOrder(poId, { lines: po.items.map((i) => ({ itemId: i.id, quantity: i.quantity_ordered ?? i.quantity })), paidNow: 50000 });
  await recordSupplierPayment(supplier, 20000);
  const jane = await addCustomer({ name: 'Jane' });
  await setCustomerCreditLimit(jane, 300000);
  await clearCart();
  await addToCart(getProduct(rice), piece, 5);
  const saleId = await completeSale({ customerId: jane, amountPaid: 30000 });
  await recordPayment(jane, 5000);
  await processReturn({ saleId, lines: [{ saleItemId: listReturnableLines(saleId)[0].id, quantity: 1 }], reason: 'test' });
  await addExpense({ amount: 123456, expenseDate: '2026-11-02', description: 'Rent' });
  await clearCart();
  await addToCart(getProduct(rice), piece, 2); // an unfinished cart
  before = snapshot();
});

describe('a new database is never converted', () => {
  it('records that the conversion is done from the very first start', () => {
    expect(query(`SELECT value FROM app_meta WHERE key = 'money_minor_units'`)).toHaveLength(1);
  });
});

describe('converting a business that stores money the old way', () => {
  it('the test data really covers every table that holds money', () => {
    const tables = [...new Set(migrationColumns().map((tc) => tc.split('.')[0]))];
    for (const t of tables) expect(query(`SELECT COUNT(*) AS c FROM ${t}`)[0].c, t).toBeGreaterThan(0);
    expect(before['branch_stock.avg_cost'][0] % 1).not.toBe(0); // a genuinely fractional unit cost (8000.4)
  });

  it('turns every amount back into exactly the same whole minor units, and unit costs into the same fractions', async () => {
    // Rewind to how the old version stored money (12.5 instead of 1250), then run the real conversion.
    for (const tc of moneyColumnsFromSchema()) {
      const [t, c] = tc.split('.');
      await run(`UPDATE ${t} SET ${c} = ${c} * 1.0 / 100`);
    }
    await run(`DELETE FROM app_meta`);
    expect(snapshot()['sales.total'][0]).toBeLessThan(1000); // it really is rewound: $500.00 stored as 500.0

    await runMigrations();

    const after = snapshot();
    for (const tc of migrationColumns()) {
      if (UNIT_COSTS.has(tc)) after[tc].forEach((v, i) => (v === null ? expect(before[tc][i]).toBeNull() : expect(v, tc).toBeCloseTo(before[tc][i], 6)));
      else expect(after[tc], tc).toEqual(before[tc]);
    }
    expect(query(`SELECT value FROM app_meta WHERE key = 'money_minor_units'`)).toHaveLength(1);
  });

  it('never runs twice: starting again changes nothing', async () => {
    const once = snapshot();
    await runMigrations();
    await runMigrations();
    expect(snapshot()).toEqual(once);
  });
});
