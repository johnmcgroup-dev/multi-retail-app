import { describe, it, expect, beforeAll } from 'vitest';
import { initDatabase, query } from '../src/db/database';
import { createSuperAdmin, createInviteCode } from '../src/db/users';
import { TEST_PASSWORD, joinVerified, loginAs, signUpVerified } from './helpers';
import { addProduct, deleteProduct, listProducts, getProduct } from '../src/db/products';
import { addCategory, listCategories, deleteCategory } from '../src/db/categories';
import { searchProducts, findProductsByCode } from '../src/db/search';
import { IMAGE_RULES, fitWithin, saveImage, getImage, deleteImage, setProductImage, setCategoryImage } from '../src/db/images';

let A, rice, grocery;
const pic = (bytes = [1, 2, 3, 4], mime = 'image/jpeg') => ({ data: new Uint8Array(bytes).buffer, mime, width: 10, height: 10 });
const storedCount = () => new Promise((resolve, reject) => {
  const req = indexedDB.open('stockapp-images', 1);
  req.onsuccess = () => {
    const c = req.result.transaction('blobs', 'readonly').objectStore('blobs').count();
    c.onsuccess = () => resolve(c.result);
  };
  req.onerror = () => reject(req.error);
});

beforeAll(async () => {
  await initDatabase();
  await createSuperAdmin({ name: 'Dev', email: 'dev@x.com', password: TEST_PASSWORD });
  A = await signUpVerified({ tenantName: 'Acme', name: 'Alice', email: 'alice@a.com' });
  rice = await addProduct({ name: 'Rice', barcode: 'PCS-1', quantity: 5, base_price: 100 });
  grocery = await addCategory('Groceries');
});

describe('shrinking a photo', () => {
  it('fits the longest side to the limit, keeps the shape, never enlarges', () => {
    expect(fitWithin(4000, 3000)).toEqual({ width: 800, height: 600 });
    expect(fitWithin(3000, 4000)).toEqual({ width: 600, height: 800 });
    expect(fitWithin(500, 400)).toEqual({ width: 500, height: 400 });
    expect(fitWithin(800, 800)).toEqual({ width: 800, height: 800 });
    expect(fitWithin(1600, 1)).toEqual({ width: 800, height: 1 });
    expect(fitWithin(0, 100)).toEqual({ width: 0, height: 0 });
  });
});

describe('storing a picture', () => {
  it('only accepts real picture types, non-empty, within the size limit', async () => {
    await expect(saveImage(pic([1], 'image/svg+xml'))).rejects.toThrow(/JPG, PNG or WebP/);
    await expect(saveImage(pic([1], 'application/pdf'))).rejects.toThrow(/JPG, PNG or WebP/);
    await expect(saveImage({ data: new ArrayBuffer(0), mime: 'image/jpeg' })).rejects.toThrow(/empty/);
    await expect(saveImage({ data: new ArrayBuffer(IMAGE_RULES.MAX_BYTES + 1), mime: 'image/png' })).rejects.toThrow(/too large/);
  });

  it('keeps the exact bytes and type', async () => {
    const id = await saveImage(pic([9, 8, 7, 6, 5], 'image/png'));
    const got = await getImage(id);
    expect(got.mime).toBe('image/png');
    expect([...new Uint8Array(got.data)]).toEqual([9, 8, 7, 6, 5]);
    await deleteImage(id);
    expect(await getImage(id)).toBeNull();
  });
});

describe('product pictures', () => {
  let first, second;

  it('a picture can be given to a product and shows up wherever products are listed or found', async () => {
    first = await saveImage(pic([1, 1, 1]));
    await setProductImage(rice, first);
    expect(getProduct(rice).image_id).toBe(first);
    expect(listProducts().find((p) => p.id === rice).image_id).toBe(first);
    expect(searchProducts('rice')[0].image_id).toBe(first);
    expect(findProductsByCode('pcs-1')[0].image_id).toBe(first);
  });

  it('replacing the picture deletes the old one completely - nothing piles up', async () => {
    const before = await storedCount();
    second = await saveImage(pic([2, 2, 2]));
    await setProductImage(rice, second);
    expect(getProduct(rice).image_id).toBe(second);
    expect(await getImage(first)).toBeNull();
    expect(query(`SELECT id FROM images WHERE id = ?`, [first])).toHaveLength(0);
    expect(await storedCount()).toBe(before); // one in, one out
  });

  it('removing the picture clears it and deletes it', async () => {
    const before = await storedCount();
    await setProductImage(rice, null);
    expect(getProduct(rice).image_id).toBeNull();
    expect(await getImage(second)).toBeNull();
    expect(await storedCount()).toBe(before - 1);
  });

  it('deleting a product deletes its picture', async () => {
    const temp = await addProduct({ name: 'Temp', base_price: 1 });
    const id = await saveImage(pic([3, 3]));
    await setProductImage(temp, id);
    const before = await storedCount();
    await deleteProduct(temp);
    expect(await getImage(id)).toBeNull();
    expect(await storedCount()).toBe(before - 1);
  });

  it('a failed assignment can be cleaned up so no stray picture is left', async () => {
    const before = await storedCount();
    const id = await saveImage(pic([4, 4]));
    await expect(setProductImage('no-such-product', id)).rejects.toThrow(/Product not found/);
    await deleteImage(id);
    expect(await storedCount()).toBe(before);
  });
});

describe('category pictures', () => {
  it('can be set, replaced and are deleted with the category', async () => {
    const a = await saveImage(pic([5]));
    await setCategoryImage(grocery, a);
    expect(listCategories().find((c) => c.id === grocery).image_id).toBe(a);

    const b = await saveImage(pic([6]));
    await setCategoryImage(grocery, b);
    expect(await getImage(a)).toBeNull();

    const before = await storedCount();
    await deleteCategory(grocery);
    expect(await getImage(b)).toBeNull();
    expect(await storedCount()).toBe(before - 1);
    await expect(setCategoryImage(grocery, null)).rejects.toThrow(/Category not found/);
  });
});

describe('who may change pictures, and keeping businesses apart', () => {
  let shared;

  it('a cashier can see pictures but not add or change them', async () => {
    shared = await saveImage(pic([7, 7]));
    await setProductImage(rice, shared);
    const code = await createInviteCode({ tenantId: A.tenantId, role: 'cashier', createdByUserId: A.userId });
    await joinVerified({ code, name: 'Chidi', email: 'chidi@a.com' });
    expect(getProduct(rice).image_id).toBe(shared);
    expect((await getImage(shared)).mime).toBe('image/jpeg'); // can look
    await expect(saveImage(pic())).rejects.toThrow(/permission/);
    await expect(setProductImage(rice, null)).rejects.toThrow(/permission/);
    await expect(deleteImage(shared)).rejects.toThrow(/permission/);
    expect(await getImage(shared)).not.toBeNull();
  });

  it('another business cannot see, use or delete these pictures', async () => {
    await signUpVerified({ tenantName: 'Beta', name: 'Bob', email: 'bob@b.com' });
    expect(await getImage(shared)).toBeNull();
    const mine = await addProduct({ name: 'Beta rice', base_price: 1 });
    await expect(setProductImage(mine, shared)).rejects.toThrow(/Picture not found/);
    await expect(setProductImage(rice, null)).rejects.toThrow(/Product not found/);
    await deleteImage(shared); // not theirs: removes nothing
    await loginAs('alice@a.com');
    expect(await getImage(shared)).not.toBeNull();
  });
});
