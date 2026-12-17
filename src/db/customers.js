import { query, run, runBatch } from './database';
import { newId } from './id';
import { getCurrentTenantId, getCurrentBranchId, getDefaultBranchId, getCurrentUser, isElevated } from './session';
import { getCompanySettings } from './companySettings';
import { assertMinor, nonNegMinor } from './money';

const WALKIN_NAME = 'Walk-in Customer';

// Guarantees a single "Walk-in Customer" exists for the tenant and returns its id.
// This is the default used whenever no specific customer is chosen at checkout.
export async function ensureWalkInCustomer() {
  const rows = query(
    `SELECT id FROM customers WHERE tenant_id = ? AND is_walkin = 1 LIMIT 1`,
    [getCurrentTenantId()]
  );
  if (rows.length > 0) return rows[0].id;

  const id = newId('cust');
  await run(
    `INSERT INTO customers (id, tenant_id, name, is_walkin, balance) VALUES (?, ?, ?, 1, 0)`,
    [id, getCurrentTenantId(), WALKIN_NAME]
  );
  return id;
}

export function getWalkInCustomerIdSync() {
  // Sync lookup for places that already know ensureWalkInCustomer has run once
  // this session (e.g. re-reading after initial setup). Falls back to null if
  // not yet created - callers should use ensureWalkInCustomer() on first load.
  const rows = query(`SELECT id FROM customers WHERE tenant_id = ? AND is_walkin = 1 LIMIT 1`, [
    getCurrentTenantId(),
  ]);
  return rows[0]?.id || null;
}

// Walk-in always sorts first, everyone else alphabetically after.
export function listCustomers() {
  return query(
    `SELECT * FROM customers WHERE tenant_id = ? ORDER BY is_walkin DESC, name ASC`,
    [getCurrentTenantId()]
  );
}

export function getCustomer(id) {
  const rows = query(`SELECT * FROM customers WHERE id = ?`, [id]);
  return rows[0] || null;
}

export async function addCustomer({ name, phone, address }) {
  const id = newId('cust');
  await run(
    `INSERT INTO customers (id, tenant_id, name, phone, address, is_walkin, balance, credit_limit) VALUES (?, ?, ?, ?, ?, 0, 0, ?)`,
    // a new customer starts with the business's default credit limit, if one is set
    [id, getCurrentTenantId(), name, phone || null, address || null, getCompanySettings().default_credit_limit ?? null]
  );
  return id;
}

// Walk-in Customer's name is intentionally not editable here (the UI hides
// the option for it) since POS logic elsewhere identifies it by is_walkin,
// not by name - but phone/address could still be edited if ever needed.
export async function updateCustomer(id, { name, phone, address }) {
  await run(`UPDATE customers SET name = ?, phone = ?, address = ? WHERE id = ? AND tenant_id = ?`, [
    name,
    phone || null,
    address || null,
    id,
    getCurrentTenantId(),
  ]);
}

export function listCustomerLedger(customerId) {
  return query(
    `SELECT l.*, u.name AS created_by_name FROM customer_ledger l LEFT JOIN users u ON u.id = l.created_by
     WHERE l.customer_id = ? AND l.tenant_id = ? ORDER BY l.created_at ASC, l.rowid ASC`,
    [customerId, getCurrentTenantId()]
  );
}

// Builds (but does NOT run) the two writes behind one money movement on a
// customer's account: the balance change and its ledger line. Returning
// statements instead of running them is what lets a whole sale - stock,
// invoice, balance, points, cart - be committed as ONE all-or-nothing batch.
// `balanceBefore` is the balance going into THIS entry (callers chain several
// entries by feeding each result's `balanceAfter` into the next).
export function ledgerStatements({ customerId, balanceBefore, type, amount, note, saleId = null, paymentMethod = null, branchId = null }) {
  const tenantId = getCurrentTenantId();
  // payments reduce what they owe; an adjustment carries its own sign (a return is negative)
  assertMinor(amount, 'Amount');
  const delta = type === 'payment' ? -amount : amount;
  const balanceAfter = balanceBefore + delta; // whole minor units: exact
  return {
    balanceAfter,
    statements: [
      { sql: `UPDATE customers SET balance = balance + ? WHERE id = ? AND tenant_id = ?`, params: [delta, customerId, tenantId] },
      {
        sql: `INSERT INTO customer_ledger (id, tenant_id, branch_id, customer_id, sale_id, type, amount, balance_after, payment_method, note, created_by)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        // Customers are shared by the whole tenant, but each money movement is
        // attributed to the branch it happened at (the default branch when an
        // owner records it while viewing all branches).
        params: [newId('ledg'), tenantId, branchId || getCurrentBranchId() || getDefaultBranchId(tenantId),
          customerId, saleId, type, amount, balanceAfter, paymentMethod, note || null, getCurrentUser()?.id ?? null],
      },
    ],
  };
}

// Same idea for loyalty points: the balance change plus its history line.
export function loyaltyStatements({ customerId, pointsBefore, type, points, note, saleId = null }) {
  const tenantId = getCurrentTenantId();
  const delta = type === 'redeem' ? -points : points;
  const pointsAfter = pointsBefore + delta;
  return {
    pointsAfter,
    statements: [
      { sql: `UPDATE customers SET loyalty_points = loyalty_points + ? WHERE id = ? AND tenant_id = ?`, params: [delta, customerId, tenantId] },
      {
        sql: `INSERT INTO loyalty_ledger (id, tenant_id, customer_id, sale_id, type, points, balance_after, note)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
        params: [newId('loy'), tenantId, customerId, saleId, type, points, pointsAfter, note || null],
      },
    ],
  };
}

// A customer paying down some or all of what they owe, independent of any
// specific new sale (e.g. they come in later and pay off an old balance,
// with nothing in their cart). Reachable from a customer's ledger page.
export async function recordPayment(customerId, amount, note = '', paymentMethod = 'cash') {
  const amt = Number(amount);
  if (!(amt > 0)) throw new Error('Payment amount must be greater than zero.');
  assertMinor(amt, 'Payment amount');
  const customer = getCustomer(customerId);
  if (!customer || customer.tenant_id !== getCurrentTenantId()) throw new Error('Customer not found.');

  const { statements } = ledgerStatements({
    customerId, balanceBefore: customer.balance, type: 'payment', amount: amt,
    note: note || 'Payment received', paymentMethod,
  });
  await runBatch(statements);
}

// --- Loyalty points history ---

export function listLoyaltyLedger(customerId) {
  return query(
    `SELECT * FROM loyalty_ledger WHERE customer_id = ? ORDER BY created_at ASC, rowid ASC`,
    [customerId]
  );
}

// Sets how much a customer may owe at most. Blank/null = no limit. Only an
// Owner or Admin can change it - a cashier or manager must not be able to
// raise the limit of the customer they are serving.
export async function setCustomerCreditLimit(customerId, limit) {
  const user = getCurrentUser();
  if (!user || !isElevated(user.role)) throw new Error('Only an Owner or Admin can change a credit limit.');
  const customer = getCustomer(customerId);
  if (!customer || customer.tenant_id !== getCurrentTenantId()) throw new Error('Customer not found.');
  if (customer.is_walkin) throw new Error('The Walk-in Customer cannot buy on credit.');

  let value = null;
  if (limit !== '' && limit !== null && limit !== undefined) {
    value = nonNegMinor(limit, 'Credit limit');
  }
  await run(`UPDATE customers SET credit_limit = ? WHERE id = ? AND tenant_id = ?`, [value, customerId, getCurrentTenantId()]);
}
