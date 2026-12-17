import { describe, it, expect, beforeAll } from 'vitest';
import { initDatabase, query, run } from '../src/db/database';
import { runMigrations } from '../src/db/migrations';
import { createSuperAdmin } from '../src/db/users';
import { signUpVerified, TEST_PASSWORD } from './helpers';
import { saveCompanySettings, __setDefaultCurrencyForTests } from '../src/db/companySettings';
import { addProduct } from '../src/db/products';
import { addExpense } from '../src/db/expenses';

// Each business is converted by ITS OWN currency: cents (x100), dinars (x1000), yen (x1), or the default for a
// business that never chose one.
const tenants = {}; // name -> { id, factor, price, expense }
const SETTINGS = { company_name: '', address: '', phone: '', email: '', points_per_amount: 0.1, points_redeem_value: 1, default_credit_limit: '' };
const PLAN = [
  { name: 'Alpha', email: 'a@a.com', currency: 'USD', factor: 100, price: 125050, expense: 99900 },   // $1250.50
  { name: 'Beta', email: 'b@b.com', currency: 'KWD', factor: 1000, price: 1250, expense: 2500 },     // 1.250 dinars
  { name: 'Gamma', email: 'g@g.com', currency: 'JPY', factor: 1, price: 1500, expense: 700 },        // yen: no smaller unit
  { name: 'Delta', email: 'd@d.com', currency: null, factor: 100, price: 99900, expense: 1234 },      // never chose: the default (dollars)
];
const rewindAll = async () => {
  for (const t of Object.values(tenants)) {
    await run(`UPDATE products SET base_price = base_price * 1.0 / ? WHERE tenant_id = ?`, [t.factor, t.id]);
    await run(`UPDATE product_varieties SET price = price * 1.0 / ? WHERE product_id IN (SELECT id FROM products WHERE tenant_id = ?)`, [t.factor, t.id]);
    await run(`UPDATE expenses SET amount = amount * 1.0 / ? WHERE tenant_id = ?`, [t.factor, t.id]);
  }
  await run(`DELETE FROM app_meta`);
};
const prices = () => Object.fromEntries(Object.entries(tenants).map(([n, t]) => [n, query(`SELECT base_price AS v FROM products WHERE tenant_id = ?`, [t.id])[0].v]));
const piecePrices = () => Object.fromEntries(Object.entries(tenants).map(([n, t]) => [n, query(`SELECT v.price AS v FROM product_varieties v JOIN products p ON p.id = v.product_id WHERE p.tenant_id = ? AND v.name = 'Piece'`, [t.id])[0].v]));
const expenses = () => Object.fromEntries(Object.entries(tenants).map(([n, t]) => [n, query(`SELECT amount AS v FROM expenses WHERE tenant_id = ?`, [t.id])[0].v]));
const expected = (key) => Object.fromEntries(PLAN.map((p) => [p.name, p[key]]));

beforeAll(async () => {
  await initDatabase();
  await createSuperAdmin({ name: 'Dev', email: 'dev@x.com', password: TEST_PASSWORD });
  for (const p of PLAN) {
    const t = await signUpVerified({ tenantName: p.name, name: `${p.name} Owner`, email: p.email });
    if (p.currency) await saveCompanySettings({ ...SETTINGS, currency_code: p.currency });
    await addProduct({ name: `${p.name} item`, quantity: 5, base_price: p.price });
    await addExpense({ amount: p.expense, expenseDate: '2026-11-01' });
    tenants[p.name] = { id: t.tenantId, factor: p.factor };
  }
});

describe('each business is converted by its own currency', () => {
  it('cents, dinars, yen, and the default currency for a business that never chose one', async () => {
    await rewindAll();
    __setDefaultCurrencyForTests('USD'); // what a business without settings is shown in
    try { await runMigrations(); } finally { __setDefaultCurrencyForTests('JPY'); }
    expect(prices()).toEqual(expected('price'));
    expect(piecePrices()).toEqual(expected('price')); // a product's units follow their business
    expect(expenses()).toEqual(expected('expense'));
  });
});

describe('the conversion is all or nothing', () => {
  it('if anything fails, nothing at all is converted and nothing is marked done; then the retry works', async () => {
    await rewindAll();
    const rewound = { prices: prices(), pieces: piecePrices(), expenses: expenses() };
    await run(`CREATE TRIGGER fail_money BEFORE UPDATE ON expenses BEGIN SELECT RAISE(ABORT, 'simulated failure'); END;`);
    __setDefaultCurrencyForTests('USD');
    try {
      await expect(runMigrations()).rejects.toThrow(/simulated failure/);
      expect({ prices: prices(), pieces: piecePrices(), expenses: expenses() }).toEqual(rewound); // untouched, even the tables updated before the failure
      expect(query(`SELECT value FROM app_meta WHERE key = 'money_minor_units'`)).toHaveLength(0);

      await run(`DROP TRIGGER fail_money`);
      await runMigrations();
    } finally { __setDefaultCurrencyForTests('JPY'); }
    expect(prices()).toEqual(expected('price'));
    expect(expenses()).toEqual(expected('expense'));
    expect(query(`SELECT value FROM app_meta WHERE key = 'money_minor_units'`)).toHaveLength(1);
  });
});
