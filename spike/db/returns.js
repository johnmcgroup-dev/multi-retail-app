// GENERATED from src/db/returns.js by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.
import { query, runBatch } from './database';
import { newId } from './id';
import { getCurrentTenantId, getCurrentUser, canAccessPage } from './session';
import { getSale } from './sales';
import { getCustomer, ledgerStatements, loyaltyStatements } from './customers';
import { getCompanySettings } from './companySettings';
import { stockReceiveStatement } from './stock';
import { listVarietiesForProduct } from './varieties';

// Returns, refunds and cancelling a sale.
//
// A return is its own permanent record against the sale; the sale is never
// changed. Everything one return does - stock back on the shelf, the customer's
// account, loyalty points, the record itself - is saved as ONE all-or-nothing step.
//
// How the refund is paid out, in order:
//  1. If the customer is named and still owes money, the refund first comes off
//     what they owe (paying cash to someone who owes you would make no sense).
//  2. Whatever is left is paid back as money (cash / bank transfer / card) -
//     or, for a sale that was paid with loyalty points, given back as points.
// A sale is "cancelled" when everything in it has been returned. Money a customer
// paid towards their EARLIER balance in the same sale is a genuine payment and stays.

const round2 = (n) => Math.round((n + Number.EPSILON) * 100) / 100;
const METHODS = ['cash', 'bank_transfer', 'card'];

async function assertCanReturn() {
  const me = await getCurrentUser();
  if (!me || !canAccessPage(me.role, 'returns')) throw new Error('Only a Manager, Admin or Owner can process a return.');
  return me;
}

// The lines of a sale with how much of each has already been brought back.
export async function listReturnableLines(saleId) {
  const sale = await getSale(saleId);
  if (!sale) return [];
  return (await query(
    `SELECT si.*,
            COALESCE((SELECT SUM(ri.quantity) FROM sale_return_items ri WHERE ri.sale_item_id = si.id), 0) AS returned_quantity
     FROM sale_items si WHERE si.sale_id = ? ORDER BY si.rowid ASC`,
    [saleId]
  )).map((l) => ({ ...l, remaining_quantity: round2(l.quantity - l.returned_quantity) }));
}

export async function listReturnsForSale(saleId) {
  if (!await getSale(saleId)) return [];
  const returns = await query(
    `SELECT r.*, u.name AS created_by_name FROM sale_returns r LEFT JOIN users u ON u.id = r.created_by
     WHERE r.sale_id = ? AND r.tenant_id = ? ORDER BY r.created_at ASC, r.rowid ASC`,
    [saleId, await getCurrentTenantId()]
  );
  return await Promise.all(returns.map(async (r) => ({
    ...r,
    lines: await query(`SELECT * FROM sale_return_items WHERE return_id = ? ORDER BY rowid ASC`, [r.id]),
  })));
}

// Base units a returned quantity of a line amounts to. Lines sold before the app
// recorded this fall back to the unit's size today (the best that can be known).
async function baseUnitsFor(line, quantity) {
  if (line.base_units != null && line.quantity > 0) return (line.base_units * quantity) / line.quantity;
  const unit = (await listVarietiesForProduct(line.product_id)).find((v) => v.id === line.variety_id);
  if (!unit) throw new Error(`"${line.product_name}" (${line.variety_name}) no longer exists, so it cannot be put back in stock automatically. Return it without restocking and adjust the stock by hand.`);
  return unit.qty * quantity;
}

// Works out what a return would do, without doing it - used by the screen to show
// the person the result before they confirm, and by processReturn itself.
export async function previewReturn({ saleId, lines, applyToBalance = true }) {
  const sale = await getSale(saleId);
  if (!sale) throw new Error('Sale not found.');
  const customer = sale.customer_id ? await getCustomer(sale.customer_id) : null;
  const named = !!customer && !customer.is_walkin;
  const saleLines = await listReturnableLines(saleId);

  const picked = [];
  for (const wanted of lines || []) {
    const qty = Number(wanted.quantity) || 0;
    if (qty < 0) throw new Error('Quantity to return cannot be negative.');
    if (qty === 0) continue;
    const line = saleLines.find((l) => l.id === wanted.saleItemId);
    if (!line) throw new Error('A line does not belong to this sale.');
    if (qty > line.remaining_quantity + 1e-9) {
      throw new Error(`Cannot return ${qty} of "${line.product_name}": only ${line.remaining_quantity} left to return.`);
    }
    const restock = wanted.restock !== false;
    picked.push({
      line, quantity: qty, restock,
      lineTotal: round2(line.unit_price * qty),
      baseUnits: restock ? await baseUnitsFor(line, qty) : (line.base_units != null && line.quantity > 0 ? (line.base_units * qty) / line.quantity : 0),
    });
  }
  if (picked.length === 0) throw new Error('Choose at least one item to return.');

  const refundTotal = round2(picked.reduce((sum, p) => sum + p.lineTotal, 0));

  // 1. off what the customer still owes
  const owed = named ? Math.max(0, customer.balance) : 0;
  const toBalance = named && applyToBalance ? round2(Math.min(refundTotal, owed)) : 0;
  let remainder = round2(refundTotal - toBalance);

  // 2. the rest: as points if the sale was paid with points, otherwise as money
  const company = await getCompanySettings();
  let pointsRestored = 0;
  if (sale.payment_method === 'loyalty' && named && remainder > 0) {
    const redeemed = (await query(
      `SELECT COALESCE(SUM(points), 0) AS p FROM loyalty_ledger WHERE sale_id = ? AND type = 'redeem'`, [saleId]
    ))[0].p;
    const redeemValue = company.points_redeem_value || 1;
    pointsRestored = Math.min(redeemed, Math.floor(remainder / redeemValue));
    remainder = round2(remainder - pointsRestored * redeemValue);
  }
  const moneyBack = remainder;

  // Points earned on the sale are taken back in proportion to what has now been returned in total.
  let pointsReversed = 0;
  if (named && sale.loyalty_points_earned > 0 && sale.total > 0) {
    const previouslyReturned = sale.returned_value || 0;
    const previouslyReversed = (await query(`SELECT COALESCE(SUM(points_reversed), 0) AS p FROM sale_returns WHERE sale_id = ?`, [saleId]))[0].p;
    const target = Math.floor((sale.loyalty_points_earned * Math.min(previouslyReturned + refundTotal, sale.total)) / sale.total);
    pointsReversed = Math.min(Math.max(0, target - previouslyReversed), customer.loyalty_points);
  }

  return { sale, customer: named ? customer : null, picked, refundTotal, toBalance, moneyBack, pointsRestored, pointsReversed };
}

export async function processReturn({ saleId, lines, reason, refundMethod = 'cash', applyToBalance = true }) {
  const me = await assertCanReturn();
  const why = String(reason || '').trim();
  if (!why) throw new Error('Give a reason for the return.');
  if (why.length > 200) throw new Error('The reason can be at most 200 characters.');
  if (!METHODS.includes(refundMethod)) throw new Error('Choose how the money is paid back: cash, bank transfer or card.');

  const plan = await previewReturn({ saleId, lines, applyToBalance });
  const { sale, customer, picked } = plan;
  const tenantId = await getCurrentTenantId();
  const returnId = newId('ret');
  const count = (await query(`SELECT COUNT(*) AS c FROM sale_returns WHERE tenant_id = ?`, [tenantId]))[0].c;
  const returnNumber = `RET-${String(count + 1).padStart(4, '0')}`;

  const statements = [{
    sql: `INSERT INTO sale_returns
            (id, tenant_id, branch_id, sale_id, return_number, reason, refund_total, to_balance, money_back, refund_method,
             points_restored, points_reversed, created_by)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    params: [returnId, tenantId, sale.branch_id, saleId, returnNumber, why, plan.refundTotal, plan.toBalance, plan.moneyBack,
      plan.moneyBack > 0 ? refundMethod : null, plan.pointsRestored, plan.pointsReversed, me.id],
  }];

  for (const p of picked) {
    const known = p.line.cost_known === 1 && p.line.cost_per_base_unit != null;
    statements.push({
      sql: `INSERT INTO sale_return_items
              (id, return_id, sale_item_id, product_id, variety_id, product_name, variety_name, quantity, unit_price, line_total,
               restocked, base_units, cost_per_base_unit, cost_known)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [newId('rti'), returnId, p.line.id, p.line.product_id, p.line.variety_id, p.line.product_name, p.line.variety_name,
        p.quantity, p.line.unit_price, p.lineTotal, p.restock ? 1 : 0, p.baseUnits, known ? p.line.cost_per_base_unit : null, known ? 1 : 0],
    });
    if (p.restock) {
      // back on the shelf of the branch that sold it, at the cost it had when it was sold
      statements.push(stockReceiveStatement(p.line.product_id, sale.branch_id, tenantId, p.baseUnits, known ? p.line.cost_per_base_unit : null));
      statements.push({
        sql: `INSERT INTO stock_adjustments (id, tenant_id, product_id, branch_id, quantity_added, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        params: [newId('adj'), tenantId, p.line.product_id, sale.branch_id, p.baseUnits, `Returned: ${returnNumber}`, me.id],
      });
    }
  }

  if (customer) {
    let balance = customer.balance;
    let points = customer.loyalty_points || 0;
    if (plan.toBalance > 0) {
      const r = await ledgerStatements({
        customerId: customer.id, balanceBefore: balance, type: 'adjustment', amount: -plan.toBalance,
        note: `${returnNumber}: returned goods taken off what is owed`, saleId, branchId: sale.branch_id,
      });
      statements.push(...r.statements);
      balance = r.balanceAfter;
    }
    if (plan.pointsRestored > 0) {
      const r = await loyaltyStatements({
        customerId: customer.id, pointsBefore: points, type: 'adjustment', points: plan.pointsRestored,
        note: `${returnNumber}: points given back`, saleId,
      });
      statements.push(...r.statements);
      points = r.pointsAfter;
    }
    if (plan.pointsReversed > 0) {
      statements.push(...(await loyaltyStatements({
        customerId: customer.id, pointsBefore: points, type: 'adjustment', points: -plan.pointsReversed,
        note: `${returnNumber}: points earned on returned goods taken back`, saleId,
      })).statements);
    }
  }

  await runBatch(statements);
  return { returnId, returnNumber, refundTotal: plan.refundTotal, toBalance: plan.toBalance, moneyBack: plan.moneyBack, pointsRestored: plan.pointsRestored, pointsReversed: plan.pointsReversed };
}
