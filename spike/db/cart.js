// GENERATED from src/db/cart.js by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.
// cart.js
//
// Key rules this encodes:
//  - The cart is stored in the database (not just memory/localStorage), so it
//    survives a refresh, navigating away, or closing the browser.
//  - The cart is ONLY emptied by: a completed sale, or the Clear button.
//  - Adding/editing cart quantity must never let stock go negative. Each
//    variety has its own "qty" (how many base Piece-units it represents),
//    e.g. 1 Carton might equal 12 Pieces - so selling 2 Cartons requires
//    24 Pieces of stock to be available.

import { query, run, runBatch } from './database';
import { newId } from './id';
import { getCurrentTenantId, getCurrentBranchId, requireBranchId, getCurrentUser, isElevated } from './session';
import { getProduct } from './products';
import { stockChangeStatement, effectiveUnitCost } from './stock';
import {
  ensureWalkInCustomer,
  getCustomer,
  ledgerStatements,
  loyaltyStatements,
} from './customers';
import { getCompanySettings } from './companySettings';
import { formatMoney } from './currency';

// A cart belongs to ONE user working in ONE branch. Two cashiers at the same
// branch each have their own cart, and an owner viewing "all branches" has
// no cart at all (selling needs a specific branch).
export async function listCart() {
  const branchId = await getCurrentBranchId();
  const user = await getCurrentUser();
  if (!branchId || !user) return [];
  return await query(
    `SELECT * FROM cart_items WHERE tenant_id = ? AND branch_id = ? AND user_id = ? ORDER BY created_at ASC, rowid ASC`,
    [await getCurrentTenantId(), branchId, user.id]
  );
}

export function cartTotal(items) {
  return items.reduce((sum, item) => sum + item.unit_price * item.quantity, 0);
}

// How many base (Piece) units are currently reserved across the whole cart
// for a given product - needed so we don't let two different cart lines of
// the SAME product (e.g. 1 Carton + 3 Pieces of the same item) together
// oversell the stock.
async function baseUnitsReservedForProduct(productId, excludingCartItemId = null) {
  const items = (await listCart()).filter(
    (i) => i.product_id === productId && i.id !== excludingCartItemId
  );
  return items.reduce((sum, i) => sum + i.base_units_per_item * i.quantity, 0);
}

export async function availableStockFor(product, productId = product.id, excludingCartItemId = null) {
  const reserved = await baseUnitsReservedForProduct(productId, excludingCartItemId);
  return product.quantity - reserved;
}

// Adds a variety to the cart, or increases quantity if that exact product+variety
// is already in the cart. Throws a plain Error with a user-facing message if
// there isn't enough stock - the UI is expected to catch and display it.
export async function addToCart(product, variety, qtyToAdd = 1) {
  if (!variety.qty || variety.qty <= 0) {
    throw new Error(
      `"${variety.name}" has not been set up yet (Qty is 0). Open this product and set its Qty/Price in Product Varieties before selling it.`
    );
  }

  const branchId = await requireBranchId();
  const requiredBaseUnits = variety.qty * qtyToAdd;
  const available = await availableStockFor(product);

  if (requiredBaseUnits > available) {
    throw new Error(
      `Not enough stock. Only ${available} unit(s) of "${product.name}" available.`
    );
  }

  const existing = (await listCart()).find(
    (i) => i.product_id === product.id && i.variety_id === variety.id
  );

  if (existing) {
    await run(`UPDATE cart_items SET quantity = quantity + ? WHERE id = ?`, [
      qtyToAdd,
      existing.id,
    ]);
    return existing.id;
  }

  const id = newId('cart');
  await run(
    `INSERT INTO cart_items
       (id, tenant_id, branch_id, user_id, product_id, variety_id, product_name, variety_name, unit_price, base_units_per_item, quantity)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [id, await getCurrentTenantId(), branchId, (await getCurrentUser()).id, product.id, variety.id, product.name, variety.name, variety.price, variety.qty, qtyToAdd]
  );
  return id;
}

export async function updateCartItemQuantity(cartItemId, newQuantity) {
  const item = (await listCart()).find((i) => i.id === cartItemId);
  if (!item) return;

  if (newQuantity <= 0) {
    await removeCartItem(cartItemId);
    return;
  }

  const product = await getProduct(item.product_id);
  if (!product) throw new Error('Product not found.');
  const available = await availableStockFor(product, item.product_id, cartItemId);
  const requiredBaseUnits = item.base_units_per_item * newQuantity;

  if (requiredBaseUnits > available) {
    throw new Error(`Not enough stock. Only ${available} unit(s) of "${item.product_name}" available.`);
  }

  await run(`UPDATE cart_items SET quantity = ? WHERE id = ?`, [newQuantity, cartItemId]);
}

// Changes a cart line's variety and/or unit price before the sale is
// completed. Re-validates stock exactly like a quantity change does: the
// new variety's base-unit cost is checked against what's available, counting
// this line's OWN current reservation as free (since it's being replaced,
// not added on top of).
export async function updateCartItemDetails(cartItemId, { varietyId, unitPrice, quantity }) {
  const item = (await listCart()).find((i) => i.id === cartItemId);
  if (!item) return;

  const [variety] = await query(`SELECT * FROM product_varieties WHERE id = ?`, [varietyId]);
  if (!variety) throw new Error('Variety not found.');
  if (!variety.qty || variety.qty <= 0) {
    throw new Error(`"${variety.name}" has not been set up yet (Qty is 0). Set it up in Product Varieties first.`);
  }

  const newQty = Number(quantity);
  if (newQty <= 0) throw new Error('Quantity must be greater than zero.');

  const product = await getProduct(item.product_id);
  if (!product) throw new Error('Product not found.');
  const available = await availableStockFor(product, item.product_id, cartItemId);
  const requiredBaseUnits = variety.qty * newQty;

  if (requiredBaseUnits > available) {
    throw new Error(`Not enough stock. Only ${available} unit(s) of "${product.name}" available.`);
  }

  await run(
    `UPDATE cart_items
       SET variety_id = ?, variety_name = ?, unit_price = ?, base_units_per_item = ?, quantity = ?
     WHERE id = ?`,
    [variety.id, variety.name, Number(unitPrice), variety.qty, newQty, cartItemId]
  );
}

export async function removeCartItem(cartItemId) {
  const item = (await listCart()).find((i) => i.id === cartItemId);
  if (!item) return; // not this user's cart line - ignore
  await run(`DELETE FROM cart_items WHERE id = ?`, [cartItemId]);
}

// Empties the CURRENT user's cart at the CURRENT branch - never anyone else's.
async function deleteOwnCart() {
  const branchId = await getCurrentBranchId();
  const user = await getCurrentUser();
  if (!branchId || !user) return;
  await run(`DELETE FROM cart_items WHERE tenant_id = ? AND branch_id = ? AND user_id = ?`, [
    await getCurrentTenantId(), branchId, user.id,
  ]);
}

// Clear button action - empties the whole cart. UI is responsible for asking
// the user to confirm before calling this.
export async function clearCart() {
  await deleteOwnCart();
}

// Completes the sale:
//  1. Creates a sales record + frozen sale_items snapshot of the cart.
//  2. Deducts the correct base-unit stock from each product.
//  3. Empties the cart.
// If anything looks wrong (e.g. stock changed since items were added), this
// re-checks stock right before committing, so we never oversell.
function round2(n) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

// customerId: if not given, defaults to Walk-in Customer.
// amountPaid: how much is being paid right now, in currency.
// includeOutstanding: if true and the customer has a previous balance, the
//   amount paid can cover that balance too (oldest debt first), on top of
//   this sale's own total - so "total due" becomes sale total + old balance.
// paymentMethod: 'cash' | 'bank_transfer' | 'card' | 'loyalty'.
//
// Walk-in customers are always full payment on the sale itself and never
// carry a balance or loyalty points - there's no identity to track either
// across visits.
export async function completeSale({
  customerId = null,
  amountPaid = null,
  includeOutstanding = false,
  paymentMethod = 'cash',
  overrideCreditLimit = false,
} = {}) {
  const branchId = await requireBranchId();
  // This is the ONLY await before the commit (it may create the Walk-in
  // customer). From the next line until the single batch write at the bottom
  // everything is synchronous, so nothing can change the cart, the stock or a
  // balance between checking them and writing the sale.
  const resolvedCustomerId = customerId || (await ensureWalkInCustomer());
  const items = await listCart();
  if (items.length === 0) {
    throw new Error('Cart is empty.');
  }

  // Re-validate stock per product right before committing, combining all
  // cart lines of the same product.
  const requiredByProduct = {};
  for (const item of items) {
    requiredByProduct[item.product_id] =
      (requiredByProduct[item.product_id] || 0) + item.base_units_per_item * item.quantity;
  }
  for (const [productId, required] of Object.entries(requiredByProduct)) {
    const product = await getProduct(productId); // stock at THIS branch
    if (!product || product.quantity < required) {
      throw new Error(
        `Stock changed and is no longer sufficient for "${product ? product.name : productId}". Please adjust the cart.`
      );
    }
  }

  const saleTotal = cartTotal(items);
  const company = await getCompanySettings();

  const customer = await getCustomer(resolvedCustomerId);
  if (!customer || customer.tenant_id !== await getCurrentTenantId()) throw new Error('Customer not found.');
  const isWalkin = !!customer?.is_walkin;
  const applyToOldBalance = !isWalkin && includeOutstanding;
  const oldBalanceBefore = applyToOldBalance ? customer.balance : 0;

  const totalDue = round2(saleTotal + oldBalanceBefore);

  // Walk-in sales are always full payment on the sale - no credit tracking
  // for an anonymous customer, since there'd be no one to collect it from.
  const paid = isWalkin ? saleTotal : amountPaid === null ? totalDue : round2(Number(amountPaid));

  if (paid < 0) throw new Error('Amount paid cannot be negative.');
  if (paid > totalDue) {
    throw new Error(
      applyToOldBalance
        ? `Amount paid cannot exceed the total due (${formatMoney(totalDue, company.currency_code)}, including the previous balance of ${formatMoney(oldBalanceBefore, company.currency_code)}).`
        : `Amount paid cannot exceed the total (${formatMoney(totalDue, company.currency_code)}).`
    );
  }

  // Allocate the payment: previous balance first, then this sale.
  const paidTowardOldBalance = applyToOldBalance ? Math.min(paid, oldBalanceBefore) : 0;
  const paidTowardSale = round2(paid - paidTowardOldBalance);
  const saleOutstanding = round2(saleTotal - paidTowardSale);

  if (isWalkin && saleOutstanding > 0) {
    throw new Error('Walk-in Customer sales must be paid in full. Select a named customer to sell on credit.');
  }

  // Credit limit: refuse a sale whose UNPAID part would take the customer's
  // balance above their limit. A sale that adds no debt is always fine (even for
  // someone already over their limit - they must be able to pay), and so is one
  // that pays enough of the old balance to land at or under the limit. Only an
  // Owner/Admin can approve going over, and the sale records who did.
  let creditOverrideBy = null;
  const projectedBalance = round2(customer.balance - paidTowardOldBalance + saleOutstanding);
  if (!isWalkin && customer.credit_limit != null && saleOutstanding > 0 && projectedBalance > customer.credit_limit + 0.005) {
    const approver = await getCurrentUser();
    if (overrideCreditLimit && approver && isElevated(approver.role)) {
      creditOverrideBy = approver.id;
    } else {
      const err = new Error(
        overrideCreditLimit
          ? 'Only an Owner or Admin can approve a sale over the credit limit.'
          : `Credit limit exceeded: ${customer.name} may owe up to ${formatMoney(customer.credit_limit, company.currency_code)}, ` +
            `and this sale would take them to ${formatMoney(projectedBalance, company.currency_code)}.`
      );
      err.code = 'CREDIT_LIMIT_EXCEEDED';
      throw err;
    }
  }

  // If paying with loyalty points, confirm the customer has enough BEFORE
  // writing anything, so a failed redemption never leaves a sale half-done.
  let pointsToRedeem = 0;
  if (paymentMethod === 'loyalty' && paid > 0) {
    const redeemValue = company.points_redeem_value || 1;
    pointsToRedeem = Math.ceil(paid / redeemValue);
    if (pointsToRedeem > (customer?.loyalty_points || 0)) {
      throw new Error(
        `Not enough loyalty points. "${customer?.name}" has ${customer?.loyalty_points || 0}, but ${pointsToRedeem} are needed to cover ${formatMoney(paid, company.currency_code)}.`
      );
    }
  }

  // Points are earned on the portion of THIS sale actually paid, and only
  // when payment wasn't itself made with loyalty points - otherwise a
  // customer could pay with points and immediately earn points back on the
  // same money, inflating their balance for free.
  const pointsEarned =
    !isWalkin && paymentMethod !== 'loyalty'
      ? Math.floor(paidTowardSale * (company.points_per_amount || 0))
      : 0;

  // ---- Everything below is built up front and committed as ONE batch. ----
  // If any single write fails, the whole sale is rolled back: no half-recorded
  // invoice, no stock taken without a sale, no balance changed without a ledger
  // line, and the cart is left exactly as it was so the cashier can retry.
  const saleId = newId('sale');
  const tenantId = await getCurrentTenantId();
  const user = await getCurrentUser();
  const statements = [];

  statements.push({
    sql: `INSERT INTO sales
            (id, tenant_id, branch_id, total, amount_paid, previous_balance_paid, payment_method, loyalty_points_earned,
             customer_id, customer_name, customer_phone, credit_override_by, created_by)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    params: [
      saleId, tenantId, branchId, saleTotal, paidTowardSale, paidTowardOldBalance, paymentMethod, pointsEarned,
      resolvedCustomerId, customer.name || null, customer.phone || null, creditOverrideBy, user.id,
    ],
  });

  for (const item of items) {
    // Freeze what these goods cost us RIGHT NOW (per base unit, at this branch),
    // so later purchases or price changes never rewrite this sale's profit.
    // No cost on record = flagged unknown rather than silently counted as free.
    const unitCost = await effectiveUnitCost(item.product_id, branchId);
    const baseUnits = item.base_units_per_item * item.quantity;
    statements.push({
      sql: `INSERT INTO sale_items
              (id, sale_id, product_id, variety_id, product_name, variety_name, unit_price, quantity, line_total,
               cost_per_base_unit, line_cost, cost_known, base_units)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [newId('si'), saleId, item.product_id, item.variety_id, item.product_name, item.variety_name,
        item.unit_price, item.quantity, item.unit_price * item.quantity,
        unitCost, unitCost == null ? 0 : unitCost * baseUnits, unitCost == null ? 0 : 1, baseUnits],
    });
  }

  for (const [productId, required] of Object.entries(requiredByProduct)) {
    statements.push(stockChangeStatement(productId, branchId, tenantId, -required));
  }

  // The customer's account, as running figures: previous balance is paid
  // down first, then any unpaid part of THIS sale is added as new debt.
  let balance = customer.balance;
  let points = customer.loyalty_points || 0;

  if (paidTowardOldBalance > 0) {
    const r = await ledgerStatements({
      customerId: resolvedCustomerId, balanceBefore: balance, type: 'payment', amount: paidTowardOldBalance,
      note: 'Applied toward previous balance during a sale', saleId, paymentMethod, branchId,
    });
    statements.push(...r.statements);
    balance = r.balanceAfter;
  }
  if (saleOutstanding > 0) {
    const r = await ledgerStatements({
      customerId: resolvedCustomerId, balanceBefore: balance, type: 'sale_credit', amount: saleOutstanding,
      note: 'Unpaid balance from sale', saleId, branchId,
    });
    statements.push(...r.statements);
    balance = r.balanceAfter;
  }
  if (paymentMethod === 'loyalty' && pointsToRedeem > 0) {
    const r = await loyaltyStatements({
      customerId: resolvedCustomerId, pointsBefore: points, type: 'redeem', points: pointsToRedeem,
      note: 'Redeemed for sale payment', saleId,
    });
    statements.push(...r.statements);
    points = r.pointsAfter;
  }
  if (pointsEarned > 0) {
    const r = await loyaltyStatements({
      customerId: resolvedCustomerId, pointsBefore: points, type: 'earn', points: pointsEarned,
      note: 'Earned from purchase', saleId,
    });
    statements.push(...r.statements);
  }

  // Last step: empty THIS user's cart at THIS branch.
  statements.push({
    sql: `DELETE FROM cart_items WHERE tenant_id = ? AND branch_id = ? AND user_id = ?`,
    params: [tenantId, branchId, user.id],
  });

  await runBatch(statements);
  return saleId;
}
