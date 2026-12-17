import { describe, it, expect, beforeAll } from 'vitest';
import { initDatabase } from '../src/db/database';
import { createSuperAdmin } from '../src/db/users';
import { signUpVerified, TEST_PASSWORD } from './helpers';
import { saveCompanySettings, getCompanySettings } from '../src/db/companySettings';
import { addProduct, getProduct } from '../src/db/products';

const base = { company_name: '', address: '', phone: '', email: '', points_per_amount: 0.1, default_credit_limit: '' };
const set = (code, redeem) => saveCompanySettings({ ...base, currency_code: code, points_redeem_value: redeem });
beforeAll(async () => {
  await initDatabase();
  await createSuperAdmin({ name: 'Dev', email: 'dev@x.com', password: TEST_PASSWORD });
});

describe('changing a business\'s currency', () => {
  it('is refused once there is data and the number of decimal places would change - it would change what every amount means', async () => {
    await signUpVerified({ tenantName: 'Dollar Co', name: 'Dee', email: 'dee@x.com' });
    await set('USD', 100);
    const id = await addProduct({ name: 'Rice', base_price: 125050 });            // $1250.50
    await expect(set('JPY', 1)).rejects.toThrow(/different number of decimal places/);
    await expect(set('KWD', 500)).rejects.toThrow(/different number of decimal places/);
    expect(getCompanySettings().currency_code).toBe('USD');
    expect(getProduct(id).base_price).toBe(125050);                                // nothing changed
  });

  it('is allowed between currencies with the same decimal places (amounts are relabelled, not converted)', async () => {
    await set('NGN', 100);
    expect(getCompanySettings().currency_code).toBe('NGN');
    expect(getProduct((await import('../src/db/products')).listProducts()[0].id).base_price).toBe(125050);
  });

  it('is allowed freely while a business has no money recorded yet', async () => {
    await signUpVerified({ tenantName: 'New Co', name: 'Nia', email: 'nia@x.com' });
    await set('USD', 100);
    await set('JPY', 1);
    await set('KWD', 500);
    expect(getCompanySettings().currency_code).toBe('KWD');
  });

  it('counts the starting currency too: a business that never chose one cannot jump to a different decimal count once it has data', async () => {
    await signUpVerified({ tenantName: 'Default Co', name: 'Del', email: 'del@x.com' });   // starts in the default (yen in tests)
    await addProduct({ name: 'Item', base_price: 500 });
    await expect(set('USD', 100)).rejects.toThrow(/different number of decimal places/);
  });
});
