// GENERATED from tests/product-import.test.js by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.
import { describe, it, expect, beforeAll } from 'vitest';
import { initDatabase, query, run } from '../db/database';
import { createSuperAdmin, createInviteCode } from '../db/users';
import { signUpVerified, joinVerified, loginAs, TEST_PASSWORD } from './helpers';
import { addProduct, listProducts, getProduct } from '../db/products';
import { addCategory, listCategories } from '../db/categories';
import { listVarietiesForProduct, updateParentVariety, overrideHalfVariety } from '../db/varieties';
import { setViewingBranchId, getCurrentBranchId } from '../db/session';
import { parseCsv, toCsv, safeText, unprotect } from '../db/csv';
import {
  exportProductsCsv, productTemplateCsv, planProductImport, applyProductImport, PRODUCT_CSV_HEADERS, IMPORT_LIMITS,
} from '../db/productImport';

describe('reading and writing CSV', () => {
  it('handles quotes, commas, line breaks inside quotes and both line endings', () => {
    expect(parseCsv('a,b\r\n"x, y","he said ""hi"""\r\n')).toEqual([['a', 'b'], ['x, y', 'he said "hi"']]);
    expect(parseCsv('a,b\n"line1\nline2",c')).toEqual([['a', 'b'], ['line1\nline2', 'c']]);
    expect(parseCsv('a,b\n\n1,2')).toEqual([['a', 'b'], [''], ['1', '2']]); // a blank line keeps its place
    expect(parseCsv('a,b\n1,')).toEqual([['a', 'b'], ['1', '']]);
  });

  it('copes with a BOM and with semicolon or tab separators', () => {
    expect(parseCsv('\uFEFFa;b\n1;2')).toEqual([['a', 'b'], ['1', '2']]);
    expect(parseCsv('a\tb\n1\t2')).toEqual([['a', 'b'], ['1', '2']]);
  });

  it('writes what it reads back, including awkward text', () => {
    const rows = [['Name', 'Note'], ['Salt, "fine"', 'two\nlines'], [' padded ', '']];
    expect(parseCsv(toCsv(rows))).toEqual(rows);
  });

  it('protects against spreadsheet formulas, and undoes it on the way back in', () => {
    for (const s of ['=1+1', '+5', '-5', '@SUM(A1)']) {
      expect(safeText(s)).toBe(`'${s}`);
      expect(unprotect(safeText(s))).toBe(s);
    }
    expect(safeText('Rice')).toBe('Rice');
    expect(unprotect("'quoted")).toBe("'quoted"); // an ordinary apostrophe is left alone
  });
});

let A, main, groceries, rice, beans, tricky, carton, halfCarton;
const count = async (table) => (await query(`SELECT COUNT(*) AS c FROM ${table}`))[0].c;
const csvOf = (rows) => toCsv(rows);
const byName = async (name) => (await listProducts()).find((p) => p.name === name);
const unit = async (productId, name) => (await listVarietiesForProduct(productId)).find((v) => v.name === name);

beforeAll(async () => {
  await initDatabase();
  await createSuperAdmin({ name: 'Dev', email: 'dev@x.com', password: TEST_PASSWORD });
  A = await signUpVerified({ tenantName: 'Acme', name: 'Alice', email: 'alice@a.com' });
  main = await getCurrentBranchId();
  groceries = await addCategory('Groceries');
  rice = await addProduct({ name: 'Rice', barcode: 'PCS-1', sku: 'RICE-50', categoryId: groceries, quantity: 20, base_price: 100, cost_price: 60, reorder_level: 10 });
  carton = await unit(rice, 'Carton');
  await updateParentVariety(carton.id, { qty: 10, price: 900 });
  halfCarton = await unit(rice, 'Half-Carton');
  await overrideHalfVariety(halfCarton.id, { qty: 4, price: 400 });
  beans = await addProduct({ name: 'Beans', sku: 'BEANS-1', quantity: 5, base_price: 50 });
  tricky = await addProduct({ name: '=1+1 Special, "quoted"', barcode: '-123', quantity: 1, base_price: 10 });
});

describe('exporting products', () => {
  it('writes one row per product with codes, category, prices, level, stock and units', async () => {
    const csv = await exportProductsCsv();
    expect(csv.charCodeAt(0)).toBe(0xfeff); // so Excel reads accents and currency signs correctly
    const [header, ...rows] = parseCsv(csv);
    expect(header).toEqual(PRODUCT_CSV_HEADERS);
    expect(rows).toHaveLength(3);
    const riceRow = rows.find((r) => r[1] === 'Rice');
    expect(riceRow).toEqual([rice, 'Rice', 'PCS-1', 'RICE-50', 'Groceries', '60', '100', '10', '20', '', '', '', '', '', '', '', '', '10', '900']);
  });

  it('protects text that a spreadsheet could mistake for a formula', async () => {
    const csv = await exportProductsCsv();
    expect(csv).toContain(`"'=1+1 Special, ""quoted"""`);
    const row = parseCsv(csv).find((r) => r[0] === tricky);
    expect(row[2]).toBe("'-123");
  });

  it('leaves the stock column empty when viewing all branches', async () => {
    try {
      setViewingBranchId(null);
      const [, ...rows] = parseCsv(await exportProductsCsv());
      expect(rows.every((r) => r[8] === '')).toBe(true);
    } finally { setViewingBranchId(main); }
  });

  it('offers a blank template with a worked example', async () => {
    const [header, example] = parseCsv(await productTemplateCsv());
    expect(header).toEqual(PRODUCT_CSV_HEADERS);
    expect(example[1]).toBe('Example Rice 50kg');
  });
});

describe('copying a catalogue into another business', () => {
  it('creates identical products, categories, units and stock - and never copies a hand-set half price', async () => {
    const [header, ...rows] = parseCsv(await exportProductsCsv());
    const withoutIds = csvOf([header, ...rows.map((r) => ['', ...r.slice(1)])]);

    await signUpVerified({ tenantName: 'Beta', name: 'Bob', email: 'bob@b.com' });
    // the Product IDs are Acme's, so they are refused here, with the way out
    const refused = await planProductImport(csvOf([header, ...rows]));
    expect(refused.errors[0].message).toMatch(/not found in this business \(leave the ID empty/);

    const plan = await planProductImport(withoutIds);
    expect(plan.errors).toEqual([]);
    expect(plan.summary).toMatchObject({ create: 3, update: 0, skip: 0, newCategories: ['Groceries'] });
    const result = await applyProductImport(withoutIds);
    expect(result).toMatchObject({ created: 3 });

    const bRice = await byName('Rice');
    expect(bRice).toMatchObject({ barcode: 'PCS-1', sku: 'RICE-50', category_name: 'Groceries', cost_price: 60, reorder_level: 10, quantity: 20 });
    expect(await unit(bRice.id, 'Piece')).toMatchObject({ qty: 1, price: 100 });
    expect(await unit(bRice.id, 'Carton')).toMatchObject({ qty: 10, price: 900 });
    expect(await unit(bRice.id, 'Half-Carton')).toMatchObject({ qty: 5, price: 450, is_manual_override: 0 }); // worked out, not Acme's hand-set 4 / 400
    expect(await unit(bRice.id, 'Roll')).toMatchObject({ qty: 0, price: 0 });
    const odd = await byName('=1+1 Special, "quoted"');
    expect(odd).toMatchObject({ barcode: '-123', quantity: 1 });
    expect((await listCategories()).map((c) => c.name)).toEqual(['Groceries']);
    await loginAs('alice@a.com');
  });

  it('keeps the two businesses apart', async () => {
    await loginAs('bob@b.com');
    expect((await listProducts()).map((p) => p.name).sort()).toEqual(['=1+1 Special, "quoted"', 'Beans', 'Rice']);
    const bobRice = (await byName('Rice')).id;
    expect(bobRice).not.toBe(rice);
    await loginAs('alice@a.com');
    expect((await getProduct(rice)).cost_price).toBe(60);
    expect(await listProducts()).toHaveLength(3);
  });
});

describe('what happens to products that already exist', () => {
  it('by default they are left alone, and a file of only existing products has nothing to import', async () => {
    const csv = await exportProductsCsv();
    const plan = await planProductImport(csv);
    expect(plan.summary).toMatchObject({ create: 0, update: 0, skip: 3 });
    expect(plan.canApply).toBe(false);
    await expect(applyProductImport(csv)).rejects.toThrow(/nothing to import/);
  });

  it('new products are added while existing ones are skipped', async () => {
    const csv = csvOf([['Name', 'Barcode', 'Price per Piece'], ['Rice', 'PCS-1', '999'], ['Fresh Item', 'FRESH-1', '25']]);
    const r = await applyProductImport(csv);
    expect(r).toMatchObject({ created: 1, skipped: 1 });
    expect((await getProduct(rice)).base_price).toBe(100); // the existing product was not touched
    expect(await byName('Fresh Item')).toMatchObject({ barcode: 'FRESH-1', base_price: 25 });
  });

  it('with "update", only the cells that are filled in change anything', async () => {
    const csv = csvOf([['Product ID', 'Name', 'Price per Piece', 'Carton (pieces)', 'Carton (price)'], [rice, '', '120', '12', '1000']]);
    const r = await applyProductImport(csv, { updateExisting: true });
    expect(r).toMatchObject({ updated: 1, created: 0 });
    const p = await getProduct(rice);
    expect(p).toMatchObject({ name: 'Rice', base_price: 120, cost_price: 60, reorder_level: 10, barcode: 'PCS-1' }); // blank cells changed nothing
    expect((await unit(rice, 'Piece')).price).toBe(120);
    expect(await unit(rice, 'Carton')).toMatchObject({ qty: 12, price: 1000 });
    expect(await unit(rice, 'Half-Carton')).toMatchObject({ qty: 4, price: 400 });            // set by hand: stays as it was
    expect(await unit(rice, 'Roll')).toMatchObject({ qty: 0, price: 0 });
  });

  it('finds the product by barcode, or by SKU, when there is no ID', async () => {
    await applyProductImport(csvOf([['Barcode', 'Cost per Piece'], ['pcs-1', '65']]), { updateExisting: true });  // any capitalisation
    expect((await getProduct(rice)).cost_price).toBe(65);
    await applyProductImport(csvOf([['SKU', 'Low-stock level'], ['BEANS-1', '8']]), { updateExisting: true });
    expect((await getProduct(beans)).reorder_level).toBe(8);
  });

  it('stock of existing products only changes when asked, and only at the branch being worked in', async () => {
    const csv = csvOf([['Product ID', 'Stock'], [rice, '33']]);
    const plan = await planProductImport(csv, { updateExisting: true });
    expect(plan.summary.ignoredStock).toBe(1);
    expect(plan.warnings.join(' ')).toMatch(/Stock figure that was ignored/);
    await applyProductImport(csv, { updateExisting: true });
    expect((await getProduct(rice)).quantity).toBe(20);
    await applyProductImport(csv, { updateExisting: true, setStock: true });
    expect((await getProduct(rice)).quantity).toBe(33);
  });

  it('viewing all branches: new products start with no stock and the figure is reported as ignored', async () => {
    try {
      setViewingBranchId(null);
      const csv = csvOf([['Name', 'Stock'], ['No Branch Item', '50']]);
      const plan = await planProductImport(csv);
      expect(plan.warnings.join(' ')).toMatch(/viewing all branches/);
      await applyProductImport(csv);
      const id = (await query(`SELECT id FROM products WHERE name = 'No Branch Item'`))[0].id;
      expect((await query(`SELECT COUNT(*) AS c FROM branch_stock WHERE product_id = ?`, [id]))[0].c).toBe(0);
    } finally { setViewingBranchId(main); }
  });
});

describe('problems are found before anything is written', () => {
  it('lists every problem with its row, and imports nothing', async () => {
    const header = ['Product ID', 'Name', 'Barcode', 'SKU', 'Price per Piece', 'Cost per Piece', 'Roll (pieces)', 'Roll (price)', 'Carton (pieces)', 'Carton (price)'];
    const csv = csvOf([
      header,
      ['', '', '', '', '', '', '', '', '', ''],                       // row 2: blank line (skipped, not an error)
      ['', '', 'N-0', '', '', '', '', '', '', ''],                    // row 3: no name
      ['', 'X1', '', '', 'abc', '', '', '', '', ''],                  // row 4: price not a number
      ['', 'X2', '', '', '', '-5', '', '', '', ''],                   // row 5: negative cost
      ['', 'X3', '', '', '', '', '12', '', '', ''],                   // row 6: a unit with only a size
      ['', 'X4', '', '', '', '', '', '', '5', '0'],                   // row 7: size without price
      ['no-such-id', 'X5', '', '', '', '', '', '', '', ''],           // row 8: unknown ID
      ['', 'X6', 'PCS-1', 'BEANS-1', '', '', '', '', '', ''],         // row 9: barcode and SKU of two different products
      ['', 'X7', 'NEW-1', '', '', '', '', '', '', ''],                // row 10
      ['', 'X8', 'new-1', '', '', '', '', '', '', ''],                // row 11: same barcode as row 10
      ['', 'X'.repeat(201), '', '', '', '', '', '', '', ''],          // row 12: name too long
    ]);
    const before = { products: await count('products'), varieties: await count('product_varieties'), categories: await count('categories') };
    const plan = await planProductImport(csv, { updateExisting: true });
    const messages = plan.errors.map((e) => e.message);
    expect(plan.canApply).toBe(false);
    expect(messages).toContain('Row 3: A new product needs a name.');
    expect(messages).toContain('Row 4: Price per Piece "abc" is not a number.');
    expect(messages).toContain('Row 5: Cost per Piece cannot be negative.');
    expect(messages).toContain('Row 6: Roll needs both its size in pieces and its price, or leave both empty.');
    expect(messages).toContain('Row 7: Carton: size and price must both be above 0 (or both 0 to clear it).');
    expect(messages.find((m) => m.startsWith('Row 8:'))).toMatch(/not found in this business/);
    expect(messages).toContain('Row 9: The barcode belongs to "Rice" but the SKU belongs to "Beans".');
    expect(messages).toContain('Row 11: Barcode "new-1" is also used on row 10.');
    expect(messages).toContain('Row 12: The name is longer than 200 characters.');
    expect(messages.find((m) => m.startsWith('Row 2:'))).toBeUndefined();

    await expect(applyProductImport(csv, { updateExisting: true })).rejects.toThrow(/Row 3/);
    expect({ products: await count('products'), varieties: await count('product_varieties'), categories: await count('categories') }).toEqual(before);
  });

  it('refuses a code another product already uses, and the same ID twice', async () => {
    const plan = await planProductImport(csvOf([
      ['Product ID', 'Name', 'Barcode'],
      [rice, 'Rice', 'BEANS-1'],     // changing Rice's barcode to a code Beans uses
      [rice, 'Rice again', ''],      // the same product twice
    ]), { updateExisting: true });
    const messages = plan.errors.map((e) => e.message);
    expect(messages).toContain('Row 2: Barcode "BEANS-1" is already used by "Beans".');
    expect(messages).toContain(`Row 3: Product ID "${rice}" is also on row 2.`);
  });

  it('refuses a file with no column that identifies products, no rows, too many rows, or too much text', async () => {
    expect((await planProductImport('Colour\nred')).errors[0].message).toMatch(/needs at least one of these columns/);
    expect((await planProductImport('Barcode\n123')).errors[0].message).toMatch(/A new product needs a name/); // a barcode alone can only update, not create
    expect((await planProductImport('')).errors[0].message).toMatch(/no product rows/);
    expect((await planProductImport('Name')).errors[0].message).toMatch(/no product rows/);
    expect((await planProductImport('Name\n,\n,')).errors[0].message).toMatch(/no product rows/);
    const huge = 'Name\n' + Array.from({ length: IMPORT_LIMITS.MAX_ROWS + 1 }, (_, i) => `P${i}`).join('\n');
    expect((await planProductImport(huge)).errors[0].message).toMatch(/most that can be imported at once/);
    expect((await planProductImport('Name\n' + 'x'.repeat(IMPORT_LIMITS.MAX_CHARS))).errors[0].message).toMatch(/too large/);
  });

  it('warns about columns it does not recognise, but still imports', async () => {
    const plan = await planProductImport(csvOf([['Name', 'Colour'], ['Painted Chair', 'red']]));
    expect(plan.warnings).toContain('The column "Colour" is not recognised and was ignored.');
    expect(plan.canApply).toBe(true);
  });

  it('accepts column names written other ways, and thousands separators', async () => {
    const csv = csvOf([['PRODUCT NAME', 'Selling Price', 'cost', 'reorder level', 'Opening Stock'], ['Cooking Pot', '1,250.50', '800', '3', '9']]);
    await applyProductImport(csv);
    expect(await byName('Cooking Pot')).toMatchObject({ base_price: 1250.5, cost_price: 800, reorder_level: 3, quantity: 9 });
  });
});

describe('the import is all-or-nothing', () => {
  it('if anything fails while writing, not even the earlier rows or categories are kept', async () => {
    const before = { products: await count('products'), varieties: await count('product_varieties'), categories: await count('categories') };
    await run(`CREATE TRIGGER fail_import BEFORE INSERT ON product_varieties
               WHEN NEW.name = 'Half-Carton' AND (SELECT name FROM products WHERE id = NEW.product_id) = 'Explosive'
               BEGIN SELECT RAISE(ABORT, 'boom'); END;`);
    const csv = csvOf([['Name', 'Category'], ['First', 'Brand New Category'], ['Explosive', 'Brand New Category'], ['Third', '']]);
    await expect(applyProductImport(csv)).rejects.toThrow(/boom/);
    expect({ products: await count('products'), varieties: await count('product_varieties'), categories: await count('categories') }).toEqual(before);
    await run(`DROP TRIGGER fail_import`);
    await expect(applyProductImport(csv)).resolves.toMatchObject({ created: 3 });
    expect((await listCategories()).map((c) => c.name)).toContain('Brand New Category');
  });

  it('a few hundred products import quickly', async () => {
    const rows = [['Name', 'Barcode', 'Price per Piece', 'Stock'], ...Array.from({ length: 400 }, (_, i) => [`Bulk ${i}`, `BULK-${i}`, '10', '5'])];
    const started = Date.now();
    await applyProductImport(csvOf(rows));
    expect(Date.now() - started).toBeLessThan(30000);
    expect((await query(`SELECT COUNT(*) AS c FROM products WHERE name LIKE 'Bulk %'`))[0].c).toBe(400);
  });
});

describe('who may import and export', () => {
  it('a cashier cannot do either', async () => {
    const code = await createInviteCode({ tenantId: A.tenantId, role: 'cashier', branchId: main });
    await joinVerified({ code, name: 'Chidi Okafor', email: 'chidi@a.com' });
    await expect(exportProductsCsv()).rejects.toThrow(/Only a Manager, Admin or Owner/);
    await expect(productTemplateCsv()).rejects.toThrow(/Only a Manager, Admin or Owner/);
    await expect(planProductImport('Name\nX')).rejects.toThrow(/Only a Manager, Admin or Owner/);
    await expect(applyProductImport('Name\nX')).rejects.toThrow(/Only a Manager, Admin or Owner/);
    await loginAs('alice@a.com');
  });
});
