// GENERATED from src/db/branchReports.js by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.
import { query } from './database';
import { getCurrentTenantId } from './session';

// Revenue, cost of goods, expenses and profit side by side for EVERY branch of
// the tenant. Used by the Reports page when viewing all branches. Deliberately
// ignores the current-branch filter - its whole purpose is the comparison.
export async function getBranchBreakdown({ from = null, to = null } = {}) {
  const tenantId = await getCurrentTenantId();

  const salesClauses = ['s.tenant_id = ?'];
  const salesParams = [tenantId];
  if (from) { salesClauses.push('date(s.created_at) >= ?'); salesParams.push(from); }
  if (to) { salesClauses.push('date(s.created_at) <= ?'); salesParams.push(to); }
  const revenue = Object.fromEntries(
    (await query(`SELECT s.branch_id, SUM(s.total) AS total FROM sales s WHERE ${salesClauses.join(' AND ')} GROUP BY s.branch_id`, salesParams))
      .map((r) => [r.branch_id, r.total])
  );
  const cogs = Object.fromEntries(
    (await query(
      `SELECT s.branch_id, SUM(CASE WHEN si.cost_known = 1 THEN si.line_cost ELSE 0 END) AS total
       FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE ${salesClauses.join(' AND ')} GROUP BY s.branch_id`,
      salesParams
    )).map((r) => [r.branch_id, r.total])
  );

  // Returns reduce each branch's revenue, and the cost of goods put back on the shelf.
  const retClauses = ['r.tenant_id = ?'];
  const retParams = [tenantId];
  if (from) { retClauses.push('date(r.created_at) >= ?'); retParams.push(from); }
  if (to) { retClauses.push('date(r.created_at) <= ?'); retParams.push(to); }
  const refunded = Object.fromEntries(
    (await query(`SELECT r.branch_id, SUM(r.refund_total) AS total FROM sale_returns r WHERE ${retClauses.join(' AND ')} GROUP BY r.branch_id`, retParams))
      .map((x) => [x.branch_id, x.total])
  );
  const costBack = Object.fromEntries(
    (await query(
      `SELECT r.branch_id, SUM(CASE WHEN ri.restocked = 1 AND ri.cost_known = 1 THEN ri.base_units * ri.cost_per_base_unit ELSE 0 END) AS total
       FROM sale_return_items ri JOIN sale_returns r ON r.id = ri.return_id WHERE ${retClauses.join(' AND ')} GROUP BY r.branch_id`,
      retParams
    )).map((x) => [x.branch_id, x.total])
  );

  const expClauses = ['tenant_id = ?'];
  const expParams = [tenantId];
  if (from) { expClauses.push('expense_date >= ?'); expParams.push(from); }
  if (to) { expClauses.push('expense_date <= ?'); expParams.push(to); }
  const expenses = Object.fromEntries(
    (await query(`SELECT branch_id, SUM(amount) AS total FROM expenses WHERE ${expClauses.join(' AND ')} GROUP BY branch_id`, expParams))
      .map((r) => [r.branch_id, r.total])
  );

  return (await query(`SELECT id, name, is_active FROM branches WHERE tenant_id = ? ORDER BY created_at ASC, rowid ASC`, [tenantId]))
    .map((b) => {
      const rev = (revenue[b.id] || 0) - (refunded[b.id] || 0);
      const cost = (cogs[b.id] || 0) - (costBack[b.id] || 0);
      const exp = expenses[b.id] || 0;
      return {
        branch_id: b.id,
        branch_name: b.name + (b.is_active ? '' : ' (inactive)'),
        revenue: rev,
        cogs: cost,
        gross: rev - cost,
        expenses: exp,
        net: rev - cost - exp,
      };
    });
}
