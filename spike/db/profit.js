// GENERATED from src/db/profit.js by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.
import { query } from './database';
import { getCurrentTenantId, branchFilter } from './session';

// All of these respect the current tenant AND branch (or all branches
// combined). from/to are 'YYYY-MM-DD' strings (inclusive) or null.

async function saleScope(from, to) {
  const clauses = ['s.tenant_id = ?'];
  const params = [await getCurrentTenantId()];
  if (from) { clauses.push('date(s.created_at) >= ?'); params.push(from); }
  if (to) { clauses.push('date(s.created_at) <= ?'); params.push(to); }
  const bf = await branchFilter('s.branch_id');
  return { where: clauses.join(' AND ') + bf.sql, params: [...params, ...bf.params] };
}

// Cost of goods sold: what the items that were sold had cost us, frozen on
// each sale line at the time of sale. Lines with no cost on record are counted
// separately (their revenue has no matching cost, so profit on them is unknown).
export async function getCostOfGoodsSold({ from = null, to = null } = {}) {
  const { where, params } = await saleScope(from, to);
  const r = (await query(
    `SELECT COALESCE(SUM(CASE WHEN si.cost_known = 1 THEN si.line_cost ELSE 0 END), 0) AS cogs,
            COALESCE(SUM(CASE WHEN si.cost_known = 0 THEN si.line_total ELSE 0 END), 0) AS unknown_revenue,
            COALESCE(SUM(CASE WHEN si.cost_known = 0 THEN 1 ELSE 0 END), 0) AS unknown_lines
     FROM sale_items si JOIN sales s ON s.id = si.sale_id WHERE ${where}`,
    params
  ))[0];
  // Goods put back on the shelf are no longer a cost of what was sold.
  const bf = await branchFilter('r.branch_id');
  const rc = ['r.tenant_id = ?'];
  const rp = [await getCurrentTenantId()];
  if (from) { rc.push('date(r.created_at) >= ?'); rp.push(from); }
  if (to) { rc.push('date(r.created_at) <= ?'); rp.push(to); }
  const back = (await query(
    `SELECT COALESCE(SUM(CASE WHEN ri.restocked = 1 AND ri.cost_known = 1 THEN ri.base_units * ri.cost_per_base_unit ELSE 0 END), 0) AS cost,
            COALESCE(SUM(CASE WHEN ri.cost_known = 0 THEN ri.line_total ELSE 0 END), 0) AS unknown_revenue
     FROM sale_return_items ri JOIN sale_returns r ON r.id = ri.return_id WHERE ${rc.join(' AND ')}${bf.sql}`,
    [...rp, ...bf.params]
  ))[0];
  return { cogs: r.cogs - back.cost, unknownRevenue: Math.max(0, r.unknown_revenue - back.unknown_revenue), unknownLines: r.unknown_lines };
}

// Per product: revenue, cost and gross profit. Profit and margin are worked out
// only from lines whose cost is known; lines without a cost are counted so the
// report can warn about them.
export async function getProfitByProduct({ from = null, to = null, limit = 25 } = {}) {
  const { where, params } = await saleScope(from, to);
  const sold = await query(
    `SELECT si.product_id, MAX(si.product_name) AS product_name,
            SUM(si.line_total) AS revenue,
            SUM(CASE WHEN si.cost_known = 1 THEN si.line_total ELSE 0 END) AS revenue_with_cost,
            SUM(CASE WHEN si.cost_known = 1 THEN si.line_cost ELSE 0 END) AS cost,
            SUM(CASE WHEN si.cost_known = 0 THEN 1 ELSE 0 END) AS unknown_lines
     FROM sale_items si JOIN sales s ON s.id = si.sale_id
     WHERE ${where}
     GROUP BY si.product_id
     ORDER BY SUM(CASE WHEN si.cost_known = 1 THEN si.line_total - si.line_cost ELSE 0 END) DESC`,
    [...params]
  );

  // Returns in the same period reduce each product's revenue (and cost, if restocked).
  const rbf = await branchFilter('r.branch_id');
  const rc = ['r.tenant_id = ?'];
  const rp = [await getCurrentTenantId()];
  if (from) { rc.push('date(r.created_at) >= ?'); rp.push(from); }
  if (to) { rc.push('date(r.created_at) <= ?'); rp.push(to); }
  const returned = Object.fromEntries((await query(
    `SELECT ri.product_id, MAX(ri.product_name) AS product_name,
            SUM(ri.line_total) AS revenue,
            SUM(CASE WHEN ri.cost_known = 1 THEN ri.line_total ELSE 0 END) AS revenue_with_cost,
            SUM(CASE WHEN ri.restocked = 1 AND ri.cost_known = 1 THEN ri.base_units * ri.cost_per_base_unit ELSE 0 END) AS cost
     FROM sale_return_items ri JOIN sale_returns r ON r.id = ri.return_id
     WHERE ${rc.join(' AND ')}${rbf.sql} GROUP BY ri.product_id`,
    [...rp, ...rbf.params]
  )).map((x) => [x.product_id, x]));

  const merged = new Map(sold.map((r) => [r.product_id, { ...r }]));
  for (const [productId, x] of Object.entries(returned)) {
    const row = merged.get(productId) || { product_id: productId, product_name: x.product_name, revenue: 0, revenue_with_cost: 0, cost: 0, unknown_lines: 0 };
    row.revenue -= x.revenue;
    row.revenue_with_cost -= x.revenue_with_cost;
    row.cost -= x.cost;
    merged.set(productId, row);
  }
  return [...merged.values()].map((r) => {
    const profit = r.revenue_with_cost - r.cost;
    return { ...r, profit, margin: r.revenue_with_cost > 0 ? profit / r.revenue_with_cost : null };
  }).sort((a, b) => b.profit - a.profit).slice(0, limit);
}

// What the stock currently on the shelves is worth at cost (not date-based).
// Units with no cost at all are counted separately instead of valued at zero.
export async function getStockValue() {
  const bf = await branchFilter('bs.branch_id');
  const r = (await query(
    `SELECT COALESCE(SUM(bs.quantity * COALESCE(bs.avg_cost, p.cost_price)), 0) AS value,
            COALESCE(SUM(CASE WHEN COALESCE(bs.avg_cost, p.cost_price) IS NULL THEN bs.quantity ELSE 0 END), 0) AS unknown_units
     FROM branch_stock bs JOIN products p ON p.id = bs.product_id
     WHERE bs.tenant_id = ? AND p.deleted_at IS NULL AND bs.quantity > 0${bf.sql}`,
    [await getCurrentTenantId(), ...bf.params]
  ))[0];
  return { value: r.value, unknownUnits: r.unknown_units };
}
