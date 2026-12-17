// GENERATED from src/db/sales.js by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.
import { query } from './database';
import { getCurrentTenantId, branchFilter } from './session';

// Everything here is scoped to the current tenant AND the current branch
// (or all branches combined, for owner/admin viewing "all").

export async function listSales() {
  const bf = await branchFilter('s.branch_id');
  return await query(
    `SELECT s.*, b.name AS branch_name, u.name AS served_by_name,
            (SELECT COALESCE(SUM(r.refund_total), 0) FROM sale_returns r WHERE r.sale_id = s.id) AS returned_value,
            (SELECT COALESCE(SUM(ri.quantity), 0) FROM sale_return_items ri JOIN sale_returns r ON r.id = ri.return_id WHERE r.sale_id = s.id) AS returned_qty,
            (SELECT COALESCE(SUM(si.quantity), 0) FROM sale_items si WHERE si.sale_id = s.id) AS sold_qty
     FROM sales s LEFT JOIN branches b ON b.id = s.branch_id LEFT JOIN users u ON u.id = s.created_by
     WHERE s.tenant_id = ?${bf.sql}
     ORDER BY s.created_at DESC, s.rowid DESC`,
    [await getCurrentTenantId(), ...bf.params]
  );
}

export async function getSale(saleId) {
  const bf = await branchFilter('s.branch_id');
  const rows = await query(
    `SELECT s.*, b.name AS branch_name, u.name AS served_by_name,
            (SELECT COALESCE(SUM(r.refund_total), 0) FROM sale_returns r WHERE r.sale_id = s.id) AS returned_value,
            (SELECT COALESCE(SUM(ri.quantity), 0) FROM sale_return_items ri JOIN sale_returns r ON r.id = ri.return_id WHERE r.sale_id = s.id) AS returned_qty,
            (SELECT COALESCE(SUM(si.quantity), 0) FROM sale_items si WHERE si.sale_id = s.id) AS sold_qty
     FROM sales s LEFT JOIN branches b ON b.id = s.branch_id LEFT JOIN users u ON u.id = s.created_by
     WHERE s.id = ? AND s.tenant_id = ?${bf.sql}`,
    [saleId, await getCurrentTenantId(), ...bf.params]
  );
  return rows[0] || null;
}

// Items in the order they were added, which is what the invoice's S/N
// numbering (1, 2, 3...) is based on. Only returned for a sale the current
// user is allowed to see.
export async function getSaleItems(saleId) {
  if (!await getSale(saleId)) return [];
  return await query(`SELECT * FROM sale_items WHERE sale_id = ? ORDER BY rowid ASC`, [saleId]);
}

// --- Aggregates, used by the Reports page ---
// from/to are 'YYYY-MM-DD' strings (inclusive) or null for no bound.

// Revenue: the value of what was SOLD in the range, whether or not it was
// fully paid yet (standard P&L treatment).
export async function getSalesRevenue({ from = null, to = null } = {}) {
  const clauses = [`tenant_id = ?`];
  const params = [await getCurrentTenantId()];
  if (from) { clauses.push(`date(created_at) >= ?`); params.push(from); }
  if (to) { clauses.push(`date(created_at) <= ?`); params.push(to); }
  const bf = await branchFilter('branch_id');

  const rows = await query(`SELECT COALESCE(SUM(total), 0) AS total FROM sales WHERE ${clauses.join(' AND ')}${bf.sql}`, [...params, ...bf.params]);
  // Goods brought back reduce revenue in the period the return was made.
  const rc = ['tenant_id = ?'];
  const rp = [await getCurrentTenantId()];
  if (from) { rc.push('date(created_at) >= ?'); rp.push(from); }
  if (to) { rc.push('date(created_at) <= ?'); rp.push(to); }
  const refunds = await query(`SELECT COALESCE(SUM(refund_total), 0) AS total FROM sale_returns WHERE ${rc.join(' AND ')}${bf.sql}`, [...rp, ...bf.params]);
  return (rows[0]?.total || 0) - (refunds[0]?.total || 0);
}

// Cash collected: money that actually came in during the range - from new
// sales (amount_paid + previous_balance_paid) plus standalone payments on old
// balances. A cash-flow figure, distinct from revenue.
export async function getCashCollected({ from = null, to = null } = {}) {
  const bf = await branchFilter('branch_id');

  const salesClauses = [`tenant_id = ?`];
  const salesParams = [await getCurrentTenantId()];
  if (from) { salesClauses.push(`date(created_at) >= ?`); salesParams.push(from); }
  if (to) { salesClauses.push(`date(created_at) <= ?`); salesParams.push(to); }
  const salesRows = await query(
    `SELECT COALESCE(SUM(amount_paid), 0) + COALESCE(SUM(previous_balance_paid), 0) AS total
     FROM sales WHERE ${salesClauses.join(' AND ')}${bf.sql}`,
    [...salesParams, ...bf.params]
  );

  const paymentClauses = [`tenant_id = ?`, `type = 'payment'`, `sale_id IS NULL`];
  const paymentParams = [await getCurrentTenantId()];
  if (from) { paymentClauses.push(`date(created_at) >= ?`); paymentParams.push(from); }
  if (to) { paymentClauses.push(`date(created_at) <= ?`); paymentParams.push(to); }
  const paymentRows = await query(
    `SELECT COALESCE(SUM(amount), 0) AS total FROM customer_ledger WHERE ${paymentClauses.join(' AND ')}${bf.sql}`,
    [...paymentParams, ...bf.params]
  );

  // Money paid back to customers for returns is cash that went OUT.
  const rc = ['tenant_id = ?'];
  const rp = [await getCurrentTenantId()];
  if (from) { rc.push('date(created_at) >= ?'); rp.push(from); }
  if (to) { rc.push('date(created_at) <= ?'); rp.push(to); }
  const paidBack = await query(`SELECT COALESCE(SUM(money_back), 0) AS total FROM sale_returns WHERE ${rc.join(' AND ')}${bf.sql}`, [...rp, ...bf.params]);

  return (salesRows[0]?.total || 0) + (paymentRows[0]?.total || 0) - (paidBack[0]?.total || 0);
}
