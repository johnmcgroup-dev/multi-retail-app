// GENERATED from src/db/products.js by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.
import { query, run, runBatch } from './database';
import { newId } from './id';
import { createDefaultVarieties, hasConfiguredVarieties } from './varieties';
import { getCurrentTenantId, getCurrentBranchId, requireBranchId, getCurrentUser, branchFilter } from './session';
import { PRODUCT_COLUMNS, productStockSelect, setBranchStock, stockChangeStatement } from './stock';
import { findCodeOwner } from './codes';
import { removeImage } from './images';

// `quantity` on every product returned here is the stock at the branch being
// viewed, or the combined total across all branches when viewing "all".

export async function listProducts() {
  const stock = productStockSelect(await getCurrentBranchId());
  const rows = await query(
    `SELECT ${PRODUCT_COLUMNS}, c.name AS category_name, ${stock.sql}
     FROM products p
     LEFT JOIN categories c ON c.id = p.category_id
     WHERE p.tenant_id = ? AND p.deleted_at IS NULL
     ORDER BY p.created_at DESC, p.rowid DESC`,
    [...stock.params, await getCurrentTenantId()]
  );
  // Flag products that still need their varieties (other than Piece) set up.
  return await Promise.all(rows.map(async (r) => ({ ...r, varieties_configured: await hasConfiguredVarieties(r.id) })));
}

export async function getProduct(id) {
  const stock = productStockSelect(await getCurrentBranchId());
  const rows = await query(
    `SELECT ${PRODUCT_COLUMNS}, c.name AS category_name, ${stock.sql}
     FROM products p LEFT JOIN categories c ON c.id = p.category_id
     WHERE p.id = ? AND p.tenant_id = ?`,
    [...stock.params, id, await getCurrentTenantId()]
  );
  return rows[0] || null;
}

// Creates a product AND its full set of varieties. The product itself is
// shared by the whole tenant; any opening stock goes to the branch currently
// selected (when viewing all branches, the product starts with no stock).
function toCost(value) {
  if (value === '' || value === null || value === undefined) return null;
  const n = Number(value);
  if (!(n >= 0)) throw new Error('Cost price cannot be negative.');
  return n;
}

// The stock level at which to warn, in base (Piece) units. Empty = no warning.
// 0 is allowed: "tell me when it runs out".
function toReorderLevel(value) {
  if (value === '' || value === null || value === undefined) return null;
  const n = Number(value);
  if (!(n >= 0)) throw new Error('The low-stock level must be a number, 0 or more.');
  return n;
}

// A barcode (or SKU) must identify ONE product - otherwise scanning it cannot
// know which one you meant. Checked among this business's live products.
async function assertCodeUnique(field, value, exceptId = null) {
  const v = (value || '').trim();
  if (!v) return;
  const owner = await findCodeOwner(v, { exceptProductId: exceptId });
  if (owner) throw new Error(`${field === 'barcode' ? 'Barcode' : 'SKU'} "${v}" is already used by "${owner.name}".`);
}
const sameCode = (a, b) => (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();

export async function addProduct({ name, barcode, sku, categoryId, quantity, base_price, cost_price, reorder_level }) {
  await assertCodeUnique('barcode', barcode);
  await assertCodeUnique('sku', sku);
  const reorderLevel = toReorderLevel(reorder_level);
  const id = newId('prod');
  const branchId = await getCurrentBranchId();
  await run(
    `INSERT INTO products (id, tenant_id, name, barcode, sku, category_id, quantity, base_price, cost_price, reorder_level)
     VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
    [id, await getCurrentTenantId(), name, barcode || null, sku || null, categoryId || null, Number(base_price) || 0, toCost(cost_price), reorderLevel]
  );
  await createDefaultVarieties(id, Number(base_price) || 0);
  const openingStock = Number(quantity) || 0;
  // The product belongs to the branch it was created at, even with nothing in stock yet,
  // so that branch can warn when it is out.
  if (branchId) await setBranchStock(id, branchId, openingStock);
  return id;
}

// Stock is only edited when a specific branch is selected; the other fields
// are shared catalog data.
export async function updateProduct(id, { name, barcode, sku, categoryId, quantity, base_price, cost_price, reorder_level }) {
  // Left alone unless the caller passes it, so other callers never wipe it by accident.
  const levelGiven = reorder_level !== undefined;
  const reorderLevel = levelGiven ? toReorderLevel(reorder_level) : null;
  // Only codes that are being CHANGED are checked, so editing a product whose
  // code was already duplicated by older data does not suddenly fail.
  const current = (await query(`SELECT barcode, sku FROM products WHERE id = ? AND tenant_id = ?`, [id, await getCurrentTenantId()]))[0];
  if (current) {
    if (!sameCode(barcode, current.barcode)) await assertCodeUnique('barcode', barcode, id);
    if (!sameCode(sku, current.sku)) await assertCodeUnique('sku', sku, id);
  }
  await run(
    `UPDATE products
       SET name = ?, barcode = ?, sku = ?, category_id = ?, base_price = ?, cost_price = ?,${levelGiven ? ' reorder_level = ?,' : ''} updated_at = datetime('now')
     WHERE id = ? AND tenant_id = ?`,
    [name, barcode || null, sku || null, categoryId || null, Number(base_price) || 0, toCost(cost_price), ...(levelGiven ? [reorderLevel] : []), id, await getCurrentTenantId()]
  );
  const branchId = await getCurrentBranchId();
  if (branchId && quantity !== undefined && quantity !== '') {
    await setBranchStock(id, branchId, quantity);
  }
}

// Quick stock increase with an audit trail - used by the "Add Stock" button
// in POS. Always applies to the branch being worked in.
export async function addStock(productId, quantityToAdd, note = '') {
  const branchId = await requireBranchId();
  const tenantId = await getCurrentTenantId();
  const qty = Number(quantityToAdd);
  if (!qty || qty <= 0) throw new Error('Quantity to add must be greater than zero.');

  const exists = await query(`SELECT id FROM products WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`, [productId, tenantId]);
  if (exists.length === 0) throw new Error('Product not found in this business.');

  await runBatch([
    stockChangeStatement(productId, branchId, tenantId, qty),
    {
      sql: `UPDATE products SET updated_at = datetime('now') WHERE id = ?`,
      params: [productId],
    },
    {
      sql: `INSERT INTO stock_adjustments (id, tenant_id, product_id, branch_id, quantity_added, note, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      params: [newId('adj'), tenantId, productId, branchId, qty, note || null, (await getCurrentUser())?.id ?? null],
    },
  ]);
}

export async function listStockAdjustments(productId) {
  const bf = await branchFilter('a.branch_id');
  return await query(
    `SELECT a.*, b.name AS branch_name, u.name AS created_by_name
     FROM stock_adjustments a
     LEFT JOIN branches b ON b.id = a.branch_id
     LEFT JOIN users u ON u.id = a.created_by
     WHERE a.product_id = ? AND a.tenant_id = ?${bf.sql}
     ORDER BY a.created_at DESC, a.rowid DESC LIMIT 50`,
    [productId, await getCurrentTenantId(), ...bf.params]
  );
}

export async function deleteProduct(id) {
  const pic = (await query(`SELECT image_id FROM products WHERE id = ? AND tenant_id = ?`, [id, await getCurrentTenantId()]))[0]?.image_id;
  // A removed product gives its extra codes back, so they can be used again.
  await runBatch([
    { sql: `UPDATE products SET deleted_at = datetime('now'), image_id = NULL WHERE id = ? AND tenant_id = ?`, params: [id, await getCurrentTenantId()] },
    { sql: `DELETE FROM product_codes WHERE product_id = ? AND tenant_id = ?`, params: [id, await getCurrentTenantId()] },
  ]);
  if (pic) await removeImage(pic); // and its photo
}
