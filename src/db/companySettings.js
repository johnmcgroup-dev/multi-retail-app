import { query, run } from './database';
import { getCurrentTenantId } from './session';
import { assertMinor, decimalsOf, minorOrNull, oneMajorUnit } from './money';

import { DEFAULT_CURRENCY } from './defaults';
export { DEFAULT_CURRENCY, __setDefaultCurrencyForTests } from './defaults';

// Has this business recorded anything that carries an amount of money?
function hasMoneyRecords(tenantId) {
  const any = (sql) => query(sql, [tenantId]).length > 0;
  return any(`SELECT 1 FROM products WHERE tenant_id = ? LIMIT 1`) || any(`SELECT 1 FROM sales WHERE tenant_id = ? LIMIT 1`)
    || any(`SELECT 1 FROM expenses WHERE tenant_id = ? LIMIT 1`) || any(`SELECT 1 FROM purchase_orders WHERE tenant_id = ? LIMIT 1`)
    || any(`SELECT 1 FROM suppliers WHERE tenant_id = ? LIMIT 1`) || any(`SELECT 1 FROM customers WHERE tenant_id = ? AND is_walkin = 0 LIMIT 1`);
}

export function getCompanySettings() {
  const rows = query(`SELECT * FROM company_settings WHERE tenant_id = ?`, [getCurrentTenantId()]);
  return (
    rows[0] || {
      company_name: '',
      address: '',
      phone: '',
      email: '',
      points_per_amount: 0.1,                              // points earned per MAJOR unit paid
      points_redeem_value: oneMajorUnit(DEFAULT_CURRENCY), // minor units each point is worth when spent (one whole unit)
      currency_code: DEFAULT_CURRENCY,
      default_credit_limit: null,                          // minor units; blank = no limit
    }
  );
}

export async function saveCompanySettings({
  company_name,
  address,
  phone,
  email,
  points_per_amount,
  points_redeem_value,
  currency_code,
  default_credit_limit,
}) {
  const tenantId = getCurrentTenantId();
  const currency = currency_code || DEFAULT_CURRENCY;
  const limit = minorOrNull(default_credit_limit, 'Credit limit'); // minor units; blank = no limit
  const rawRedeem = points_redeem_value === '' || points_redeem_value === null || points_redeem_value === undefined ? 0 : Number(points_redeem_value);
  const redeem = rawRedeem === 0 ? oneMajorUnit(currency) : assertMinor(rawRedeem, 'Points redemption value'); // unreadable is refused, never defaulted

  // Changing between currencies with a DIFFERENT number of decimal places would change what every stored amount means
  // (1250 cents is $12.50, but 1250 yen is 1250 yen), and this is a change of label, not an exchange-rate conversion.
  const row = query(`SELECT currency_code FROM company_settings WHERE tenant_id = ?`, [tenantId])[0];
  const previous = row?.currency_code || DEFAULT_CURRENCY;
  if (currency !== previous && decimalsOf(currency) !== decimalsOf(previous) && hasMoneyRecords(tenantId)) {
    throw new Error(`The currency cannot be changed from ${previous} to ${currency}: they use a different number of decimal places, so every amount already recorded would change its meaning. Changing between currencies with the same number of decimal places is allowed (amounts are relabelled, not converted).`);
  }
  const existing = query(`SELECT tenant_id FROM company_settings WHERE tenant_id = ?`, [tenantId]);
  if (existing.length > 0) {
    await run(
      `UPDATE company_settings
         SET company_name = ?, address = ?, phone = ?, email = ?,
             points_per_amount = ?, points_redeem_value = ?, currency_code = ?, default_credit_limit = ?
       WHERE tenant_id = ?`,
      [company_name, address, phone, email, Number(points_per_amount) || 0, redeem, currency, limit, tenantId]
    );
  } else {
    await run(
      `INSERT INTO company_settings
         (tenant_id, company_name, address, phone, email, points_per_amount, points_redeem_value, currency_code, default_credit_limit)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [tenantId, company_name, address, phone, email, Number(points_per_amount) || 0, redeem, currency, limit]
    );
  }
}
