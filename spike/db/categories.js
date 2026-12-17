// GENERATED from src/db/categories.js by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.
import { query, run } from './database';
import { newId } from './id';
import { getCurrentTenantId } from './session';
import { removeImage } from './images';

const PLACEHOLDER_CATEGORIES = ['General', 'Beverages', 'Groceries', 'Household'];

export async function listCategories() {
  return await query(`SELECT * FROM categories WHERE tenant_id = ? ORDER BY name`, [await getCurrentTenantId()]);
}

export async function addCategory(name) {
  const id = newId('cat');
  await run(`INSERT INTO categories (id, tenant_id, name) VALUES (?, ?, ?)`, [
    id,
    await getCurrentTenantId(),
    name,
  ]);
  return id;
}

export async function updateCategory(id, name) {
  await run(`UPDATE categories SET name = ? WHERE id = ? AND tenant_id = ?`, [name, id, await getCurrentTenantId()]);
}

// Deleting a category must not break the products that used it - they fall
// back to "No category" rather than the delete failing or leaving a dangling reference.
export async function deleteCategory(id) {
  const pic = (await query(`SELECT image_id FROM categories WHERE id = ? AND tenant_id = ?`, [id, await getCurrentTenantId()]))[0]?.image_id;
  await run(`UPDATE products SET category_id = NULL WHERE category_id = ?`, [id]);
  await run(`DELETE FROM categories WHERE id = ? AND tenant_id = ?`, [id, await getCurrentTenantId()]);
  if (pic) await removeImage(pic); // and its picture
}

// Seeds a few placeholder categories the first time, so the Product page isn't
// empty. You can rename or delete these from the Category page once that's built.
export async function ensureSeedCategories() {
  const existing = await listCategories();
  if (existing.length > 0) return;
  for (const name of PLACEHOLDER_CATEGORIES) {
    await addCategory(name);
  }
}
