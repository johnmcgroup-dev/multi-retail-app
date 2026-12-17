import { query, run } from './database';
import { newId } from './id';
import { getCurrentTenantId, getCurrentUser, canAccessPage } from './session';

// Pictures for products and categories.
//
// The picture BYTES are kept in their own browser store (not in the main
// database): the database file is re-saved in full after every change, and
// photos would make every sale and every stock movement slow. Only a small row
// per picture (who owns it, type, size) lives in the database, which is also
// what keeps pictures private to their business. Photos are shrunk before they
// get here (see components/images/imageUtils.js), so they are small.

export const IMAGE_RULES = {
  MAX_EDGE: 800,                 // longest side after shrinking, in pixels
  MAX_BYTES: 1_500_000,          // refused above this, even after shrinking
  ALLOWED_MIME: ['image/jpeg', 'image/png', 'image/webp'],
};

// The size a picture should be shrunk to: fits within `max` on its longest
// side, keeps its shape, and is never enlarged.
export function fitWithin(width, height, max = IMAGE_RULES.MAX_EDGE) {
  if (!(width > 0) || !(height > 0)) return { width: 0, height: 0 };
  const scale = Math.min(1, max / Math.max(width, height));
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

// ---- the separate byte store ----
const DB_NAME = 'stockapp-images';
const STORE = 'blobs';

function openStore() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function withStore(mode, work) {
  const db = await openStore();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, mode);
    const result = work(tx.objectStore(STORE));
    tx.oncomplete = () => { db.close(); resolve(result.result); };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}
const putBlob = (id, record) => withStore('readwrite', (s) => s.put(record, id));
const getBlob = (id) => withStore('readonly', (s) => s.get(id));
const deleteBlob = (id) => withStore('readwrite', (s) => s.delete(id));

// ---- permissions ----
function assertCanEditImages() {
  const user = getCurrentUser();
  if (!user || !canAccessPage(user.role, 'products')) throw new Error('You do not have permission to change pictures.');
  return user;
}

// Stores a (already shrunk) picture and returns its id. Nothing points at it
// until it is assigned to a product or category.
export async function saveImage({ data, mime, width = null, height = null }) {
  const user = assertCanEditImages();
  if (!IMAGE_RULES.ALLOWED_MIME.includes(mime)) throw new Error('Use a JPG, PNG or WebP picture.');
  const bytes = data?.byteLength || 0;
  if (!bytes) throw new Error('The picture is empty.');
  if (bytes > IMAGE_RULES.MAX_BYTES) throw new Error('That picture is too large, even after shrinking. Try a smaller one.');

  const id = newId('img');
  await putBlob(id, { mime, data });
  try {
    await run(
      `INSERT INTO images (id, tenant_id, mime, width, height, bytes, created_by) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [id, getCurrentTenantId(), mime, width, height, bytes, user.id]
    );
  } catch (err) {
    await deleteBlob(id); // never leave bytes behind that nothing records
    throw err;
  }
  return id;
}

// The picture's type and bytes, only if it belongs to the current business.
export async function getImage(imageId) {
  if (!imageId) return null;
  const row = query(`SELECT mime FROM images WHERE id = ? AND tenant_id = ?`, [imageId, getCurrentTenantId()])[0];
  if (!row) return null;
  const stored = await getBlob(imageId);
  return stored ? { mime: stored.mime || row.mime, data: stored.data } : null;
}

// Removes a picture completely (its record AND its bytes). Scoped to the
// current business, so it can never remove anyone else's.
export async function removeImage(imageId) {
  if (!imageId) return;
  const row = query(`SELECT id FROM images WHERE id = ? AND tenant_id = ?`, [imageId, getCurrentTenantId()])[0];
  if (!row) return;
  await run(`DELETE FROM images WHERE id = ? AND tenant_id = ?`, [imageId, getCurrentTenantId()]);
  await deleteBlob(imageId);
}

export async function deleteImage(imageId) {
  assertCanEditImages();
  await removeImage(imageId);
}

// Points a product/category at a picture (or at none, with null). The picture
// it had before is deleted, so replaced and removed pictures never pile up.
async function setEntityImage(table, id, imageId) {
  assertCanEditImages();
  const tenantId = getCurrentTenantId();
  const row = query(`SELECT image_id FROM ${table} WHERE id = ? AND tenant_id = ?`, [id, tenantId])[0];
  if (!row) throw new Error(table === 'products' ? 'Product not found in this business.' : 'Category not found in this business.');
  if (imageId && query(`SELECT id FROM images WHERE id = ? AND tenant_id = ?`, [imageId, tenantId]).length === 0) {
    throw new Error('Picture not found.');
  }
  await run(`UPDATE ${table} SET image_id = ? WHERE id = ? AND tenant_id = ?`, [imageId || null, id, tenantId]);
  if (row.image_id && row.image_id !== imageId) await removeImage(row.image_id);
}

export const setProductImage = (productId, imageId) => setEntityImage('products', productId, imageId);
export const setCategoryImage = (categoryId, imageId) => setEntityImage('categories', categoryId, imageId);

// ---- for backup and restore ----

// Every stored picture: [{ id, mime, data }].
export async function exportAllImageBlobs() {
  const db = await openStore();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readonly');
    const store = tx.objectStore(STORE);
    const keys = store.getAllKeys();
    const values = store.getAll();
    tx.oncomplete = () => {
      db.close();
      resolve(keys.result.map((id, i) => ({ id, mime: values.result[i].mime, data: values.result[i].data })));
    };
    tx.onerror = () => { db.close(); reject(tx.error); };
  });
}

// Replaces every stored picture with these, in ONE transaction: it either all
// happens or nothing does, so a failure can never leave the store half-emptied.
export async function replaceAllImageBlobs(items) {
  const db = await openStore();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, 'readwrite');
    const store = tx.objectStore(STORE);
    store.clear();
    for (const item of items) store.put({ mime: item.mime, data: item.data }, item.id);
    tx.oncomplete = () => { db.close(); resolve(); };
    tx.onerror = () => { db.close(); reject(tx.error); };
    tx.onabort = () => { db.close(); reject(tx.error); };
  });
}
