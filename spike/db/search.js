// GENERATED from src/db/search.js by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.
import { query } from './database';
import { getCurrentTenantId, getCurrentBranchId } from './session';
import { PRODUCT_COLUMNS, productStockSelect } from './stock';
import { listVarietiesForProduct, PIECE_NAME } from './varieties';

// Stock shown in results is for the branch being worked in.
export async function searchProducts(term) {
  const stock = productStockSelect(await getCurrentBranchId());
  const tenantId = await getCurrentTenantId();
  const trimmed = term.trim();
  const t = `%${trimmed}%`;
  const base = `SELECT ${PRODUCT_COLUMNS}, c.name AS category_name, ${stock.sql}
     FROM products p LEFT JOIN categories c ON c.id = p.category_id
     WHERE p.tenant_id = ? AND p.deleted_at IS NULL`;

  if (!trimmed) {
    return await query(`${base} ORDER BY p.name LIMIT 20`, [...stock.params, tenantId]);
  }
  return await query(
    `${base}
       AND (
         p.name LIKE ? COLLATE NOCASE OR
         p.barcode LIKE ? COLLATE NOCASE OR
         p.sku LIKE ? COLLATE NOCASE OR
         c.name LIKE ? COLLATE NOCASE OR
         EXISTS (SELECT 1 FROM product_codes pc WHERE pc.product_id = p.id AND pc.code LIKE ? COLLATE NOCASE)
       )
     ORDER BY p.name LIMIT 20`,
    [...stock.params, tenantId, t, t, t, t, t]
  );
}

// Exact match on a code, ignoring case: a product's main barcode (which is also
// where a scanned QR code's text lands), its SKU, or one of its extra codes.
// Each result has `matched_variety_id`: the unit that code stands for, or null
// for the default unit. Returns EVERY match so a caller can refuse to guess when
// older data has the same code on two products.
export async function findProductsByCode(code) {
  const c = String(code || '').trim();
  if (!c) return [];
  const tenantId = await getCurrentTenantId();
  const stock = productStockSelect(await getCurrentBranchId());

  const main = await query(
    `SELECT ${PRODUCT_COLUMNS}, c.name AS category_name, ${stock.sql}, NULL AS matched_variety_id
     FROM products p LEFT JOIN categories c ON c.id = p.category_id
     WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND (LOWER(p.barcode) = LOWER(?) OR LOWER(p.sku) = LOWER(?))
     ORDER BY p.created_at ASC, p.rowid ASC`,
    [...stock.params, tenantId, c, c]
  );
  const extra = await query(
    `SELECT ${PRODUCT_COLUMNS}, c.name AS category_name, ${stock.sql}, pc.variety_id AS matched_variety_id
     FROM product_codes pc
     JOIN products p ON p.id = pc.product_id
     LEFT JOIN categories c ON c.id = p.category_id
     WHERE pc.tenant_id = ? AND p.deleted_at IS NULL AND LOWER(pc.code) = LOWER(?)
     ORDER BY pc.created_at ASC, pc.rowid ASC`,
    [...stock.params, tenantId, c]
  );
  return [...main, ...extra];
}

// What a scan of this code means: found one product, several share it, or none.
export async function resolveScanCode(code) {
  const matches = await findProductsByCode(code);
  if (matches.length === 1) return { status: 'found', match: matches[0] };
  if (matches.length > 1) return { status: 'ambiguous' };
  return { status: 'notfound' };
}

// The unit a scanned code stands for: the unit its code is registered to (e.g.
// the Carton barcode), otherwise the default unit, Piece.
export async function unitForScan(match) {
  const units = await listVarietiesForProduct(match.id);
  return (match.matched_variety_id && units.find((v) => v.id === match.matched_variety_id))
    || units.find((v) => v.name === PIECE_NAME)
    || units[0]
    || null;
}
