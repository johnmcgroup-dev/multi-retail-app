import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { interpretMoneyText } from '../src/db/money';
import { formatMoney } from '../src/db/currency';

describe('what a money box does with what was typed', () => {
  it('nothing typed means none, a readable amount means whole minor units, anything else is refused with a message', () => {
    expect(interpretMoneyText('', 'USD')).toEqual({ value: null, problem: '' });
    expect(interpretMoneyText('   ', 'USD')).toEqual({ value: null, problem: '' });
    expect(interpretMoneyText('1,250.50', 'USD')).toEqual({ value: 125050, problem: '' });
    expect(interpretMoneyText('12', 'JPY')).toEqual({ value: 12, problem: '' });
    const bad = interpretMoneyText('10.005', 'USD');
    expect(Number.isNaN(bad.value)).toBe(true);
    expect(bad.problem).toMatch(/at most 2 decimal places/);
    expect(Number.isNaN(interpretMoneyText('abc', 'USD').value)).toBe(true);
    expect(Number.isNaN(interpretMoneyText('-5', 'USD').value)).toBe(true);
  });
});

describe('showing money', () => {
  it('shows a fractional unit cost to the nearest minor unit instead of a broken figure', () => {
    expect(formatMoney(833.3333, 'USD')).toBe('$8.33');
    expect(formatMoney(8333.5, 'KWD')).toBe('KWD8.334');
    expect(formatMoney(-0.5, 'USD')).toBe('-$0.01');
    expect(formatMoney(125050, 'NGN')).toBe('₦1250.50');
  });
});

// A person must never type money into a plain number box: it would be read as the wrong magnitude.
const files = (dir) => readdirSync(dir).flatMap((f) => { const p = join(dir, f); return statSync(p).isDirectory() ? files(p) : [p]; });
describe('the screens only read money through the money box', () => {
  const screens = files('src/components').filter((f) => f.endsWith('.jsx') && !f.endsWith('MoneyInput.jsx'));
  // number boxes that remain are quantities and rates, listed here on purpose; any NEW one has to be looked at by a person
  const ALLOWED_DECIMAL_NUMBER_BOXES = {
    'src/components/CompanySettingsPage.jsx': 1,        // loyalty points per unit of money (a rate)
    'src/components/VarietyEditor.jsx': 1,              // how many pieces in a unit
    'src/components/pos/AddStockModal.jsx': 1, 'src/components/branches/TransfersPage.jsx': 1,
    'src/components/purchases/PurchaseOrderDetail.jsx': 1, 'src/components/purchases/PurchaseOrderForm.jsx': 1, // quantities
  };
  it('has no number box with a money-sized step outside the allowed list', () => {
    const found = {};
    for (const f of screens) {
      const n = (readFileSync(f, 'utf8').match(/type="number"[^>]*step="0\.01"|step="0\.01"[^>]*type="number"/g) || []).length;
      if (n) found[f.replace(/\\/g, '/')] = n;
    }
    expect(found).toEqual(ALLOWED_DECIMAL_NUMBER_BOXES);
  });

  it('the screens that take an amount all use the money box', () => {
    for (const f of ['ProductForm', 'ProductEditForm', 'CompanySettingsPage', 'VarietyEditor', 'customers/CustomerLedger', 'expenses/ExpensesPage', 'pos/CartLineEditModal', 'pos/CartPanel', 'purchases/PurchaseOrderDetail', 'purchases/PurchaseOrderForm', 'purchases/SupplierLedger']) {
      expect(readFileSync(`src/components/${f}.jsx`, 'utf8'), f).toContain('<MoneyInput');
    }
  });
});
