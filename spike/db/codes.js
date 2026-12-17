// GENERATED from src/db/codes.js by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.
import { query, run } from './database';
import { newId } from './id';
import { getCurrentTenantId, getCurrentUser, canAccessPage } from './session';

const clean = (c) => String(c || '').trim();

// Who already uses this code? Looks everywhere a code can live: a product's
// main barcode, its SKU, and its extra codes - on live products only, case
// ignored. `exceptProductId` lets a product keep its OWN main barcode/SKU while
// being edited; extra codes are always checked (a product cannot list one twice).
export async function findCodeOwner(code, { exceptProductId = null, exceptCodeId = null } = {}) {
  const c = clean(code);
  if (!c) return null;
  const tenantId = await getCurrentTenantId();
  const main = (await query(
    `SELECT id, name FROM products
     WHERE tenant_id = ? AND deleted_at IS NULL AND (LOWER(barcode) = LOWER(?) OR LOWER(sku) = LOWER(?)) AND id != ? LIMIT 1`,
    [tenantId, c, c, exceptProductId || '']
  ))[0];
  if (main) return main;
  return (await query(
    `SELECT p.id, p.name FROM product_codes pc JOIN products p ON p.id = pc.product_id
     WHERE pc.tenant_id = ? AND p.deleted_at IS NULL AND LOWER(pc.code) = LOWER(?) AND pc.id != ? LIMIT 1`,
    [tenantId, c, exceptCodeId || '']
  ))[0] || null;
}

async function assertCanManageCodes() {
  const user = await getCurrentUser();
  if (!user || !canAccessPage(user.role, 'products')) throw new Error('You do not have permission to manage product codes.');
  return user;
}

export async function listProductCodes(productId) {
  return await query(
    `SELECT pc.*, v.name AS unit_name, v.qty AS unit_qty
     FROM product_codes pc LEFT JOIN product_varieties v ON v.id = pc.variety_id
     WHERE pc.product_id = ? AND pc.tenant_id = ? ORDER BY pc.created_at ASC, pc.rowid ASC`,
    [productId, await getCurrentTenantId()]
  );
}

// Adds an extra barcode / QR code to a product. `varietyId` = the unit a scan of
// this code stands for (null = the default unit, Piece).
export async function addProductCode({ productId, code, varietyId = null }) {
  const user = await assertCanManageCodes();
  const tenantId = await getCurrentTenantId();
  const c = clean(code);
  if (!c) throw new Error('Enter or scan a code first.');
  if (c.length > 100) throw new Error('A code can be at most 100 characters.');

  const product = (await query(`SELECT id, name FROM products WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`, [productId, tenantId]))[0];
  if (!product) throw new Error('Product not found in this business.');

  if (varietyId) {
    const unit = (await query(`SELECT * FROM product_varieties WHERE id = ? AND product_id = ?`, [varietyId, productId]))[0];
    if (!unit) throw new Error('Unit not found for this product.');
    if (!(unit.qty > 0)) throw new Error(`"${unit.name}" is not set up yet (Qty is 0).`);
  }

  const owner = await findCodeOwner(c);
  if (owner) throw new Error(`Code "${c}" is already used by "${owner.name}".`);

  const id = newId('code');
  await run(
    `INSERT INTO product_codes (id, tenant_id, product_id, variety_id, code, created_by) VALUES (?, ?, ?, ?, ?, ?)`,
    [id, tenantId, productId, varietyId || null, c, user.id]
  );
  return id;
}

export async function removeProductCode(codeId) {
  await assertCanManageCodes();
  await run(`DELETE FROM product_codes WHERE id = ? AND tenant_id = ?`, [codeId, await getCurrentTenantId()]);
}
