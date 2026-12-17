// GENERATED from src/db/lowStock.js by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.
import { query } from './database';
import { getCurrentTenantId, branchFilter } from './session';

// Products running low. A product opts in by having a "low-stock level" (in base
// Piece units); a branch is flagged when its stock is at or below that level.
//
// - Per branch: viewing one branch shows that branch; viewing all branches lists
//   each branch that is low, so one branch running dry is not hidden by another
//   branch having plenty.
// - Only branches that actually carry the product are considered (a branch that
//   never had any of it has no stock record, and is not flagged).
// - Level 0 means "warn me when it is gone". No level means no warning.
// - 'out' = nothing left; 'low' = some left, but at or under the level.
export async function listLowStock() {
  const bf = await branchFilter('bs.branch_id');
  return await query(
    `SELECT p.id AS product_id, p.name, p.barcode, p.sku, p.image_id, p.reorder_level,
            bs.branch_id, b.name AS branch_name, bs.quantity,
            CASE WHEN bs.quantity <= 0 THEN 'out' ELSE 'low' END AS status
     FROM branch_stock bs
     JOIN products p ON p.id = bs.product_id
     JOIN branches b ON b.id = bs.branch_id
     WHERE p.tenant_id = ? AND p.deleted_at IS NULL AND b.is_active = 1
       AND p.reorder_level IS NOT NULL AND bs.quantity <= p.reorder_level${bf.sql}
     ORDER BY (bs.quantity <= 0) DESC,
              (bs.quantity * 1.0 / CASE WHEN p.reorder_level > 0 THEN p.reorder_level ELSE 1 END) ASC,
              p.name ASC, b.name ASC`,
    [await getCurrentTenantId(), ...bf.params]
  );
}

export async function countLowStock() {
  return (await listLowStock()).length;
}
