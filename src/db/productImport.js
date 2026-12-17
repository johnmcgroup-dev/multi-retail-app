import { query, runBatch } from './database';
import { newId } from './id';
import { getCurrentTenantId, getCurrentBranchId, getCurrentUser, canAccessPage } from './session';
import { listCategories } from './categories';
import { findCodeOwner } from './codes';
import { PARENT_VARIETY_NAMES, HALF_TO_PARENT, PIECE_NAME, calcHalf, roundPrice, roundQty, listVarietiesForProduct } from './varieties';
import { parseCsv, toCsv, safeText, unprotect } from './csv';
import { getCompanySettings } from './companySettings';
import { parseMoney, toPlain } from './money';

// Export and import of products as a spreadsheet file (CSV).
//
// EXPORT writes one row per product: its codes, category, cost and price, low-stock
// level, stock at the branch being worked in, and the size and price of each unit.
//
// IMPORT is checked completely BEFORE anything is written (a "plan"), and then written
// in ONE all-or-nothing step: if any row has a problem, nothing at all is imported and
// each problem is listed by row number. Rows are matched to existing products by Product
// ID, then Barcode, then SKU. By default existing products are left alone; "update" is a
// deliberate choice, and then only the cells that are FILLED IN change anything - an empty
// cell never blanks out what is already there.

export const IMPORT_LIMITS = { MAX_ROWS: 5000, MAX_CHARS: 3_000_000 };
const UNITS = PARENT_VARIETY_NAMES.filter((n) => n !== PIECE_NAME); // Roll, Bundle, Dozen, Packet, Carton

export const PRODUCT_CSV_HEADERS = [
  'Product ID', 'Name', 'Barcode', 'SKU', 'Category', 'Cost per Piece', 'Price per Piece', 'Low-stock level', 'Stock',
  ...UNITS.flatMap((u) => [`${u} (pieces)`, `${u} (price)`]),
];

// What each column may be called in a file (letters and numbers only, any case).
const ALIASES = {
  id: ['productid', 'id'],
  name: ['name', 'productname', 'product', 'item', 'itemname'],
  barcode: ['barcode', 'qr', 'qrcode', 'barcodeqr'],
  sku: ['sku'],
  category: ['category'],
  cost: ['costperpiece', 'cost', 'costprice'],
  price: ['priceperpiece', 'price', 'baseprice', 'sellingprice', 'pricepiece'],
  reorder: ['lowstocklevel', 'reorderlevel', 'warnat', 'lowstock'],
  stock: ['stock', 'stockatthisbranch', 'quantity', 'openingstock', 'qty'],
};
for (const u of UNITS) {
  const k = u.toLowerCase();
  ALIASES[`${u}:qty`] = [`${k}pieces`, `${k}qty`, `${k}quantity`, `${k}size`];
  ALIASES[`${u}:price`] = [`${k}price`];
}
const normalize = (h) => String(h ?? '').toLowerCase().replace(/[^a-z0-9]/g, '');
const fieldFor = (header) => Object.keys(ALIASES).find((f) => ALIASES[f].includes(normalize(header))) || null;

function requireProductsAccess() {
  const me = getCurrentUser();
  if (!me || !canAccessPage(me.role, 'products')) throw new Error('Only a Manager, Admin or Owner can import or export products.');
  return me;
}

// ---------------- export ----------------

export function exportProductsCsv() {
  requireProductsAccess();
  const branchId = getCurrentBranchId();
  const currency = getCompanySettings().currency_code;
  const products = query(
    `SELECT p.*, c.name AS category_name FROM products p LEFT JOIN categories c ON c.id = p.category_id
     WHERE p.tenant_id = ? AND p.deleted_at IS NULL ORDER BY p.name COLLATE NOCASE ASC, p.rowid ASC`,
    [getCurrentTenantId()]
  );
  const stock = branchId
    ? Object.fromEntries(query(`SELECT product_id, quantity FROM branch_stock WHERE branch_id = ?`, [branchId]).map((r) => [r.product_id, r.quantity]))
    : null;

  const rows = products.map((p) => {
    const v = Object.fromEntries(listVarietiesForProduct(p.id).map((x) => [x.name, x]));
    return [
      p.id, safeText(p.name), safeText(p.barcode), safeText(p.sku), safeText(p.category_name),
      p.cost_price == null ? '' : toPlain(p.cost_price, currency), toPlain(v[PIECE_NAME]?.price ?? p.base_price, currency), p.reorder_level ?? '',
      stock ? (stock[p.id] ?? 0) : '', // all branches combined has no single stock figure to put here
      ...UNITS.flatMap((u) => (v[u] && v[u].qty > 0 ? [v[u].qty, toPlain(v[u].price, currency)] : ['', ''])),
    ];
  });
  return '\uFEFF' + toCsv([PRODUCT_CSV_HEADERS, ...rows]);
}

export function productTemplateCsv() {
  requireProductsAccess();
  const example = ['', 'Example Rice 50kg', '6001234567890', 'RICE-50', 'Groceries', 60, 100, 10, 25, '', '', '', '', 12, 1100, '', '', 10, 900];
  return '\uFEFF' + toCsv([PRODUCT_CSV_HEADERS, example]);
}

// ---------------- import: check everything first ----------------

function parseNumber(raw) {
  let s = String(raw ?? '').trim();
  if (s === '') return { blank: true };
  if (/^\d{1,3}(,\d{3})+(\.\d+)?$/.test(s)) s = s.replace(/,/g, '');
  const n = Number(s);
  if (!Number.isFinite(n) || !/^-?[\d.]+$/.test(s)) return { error: 'is not a number' };
  return { value: n };
}

export function planProductImport(text, { updateExisting = false, setStock = false } = {}) {
  requireProductsAccess();
  const plan = {
    rows: [], errors: [], warnings: [], canApply: false,
    summary: { create: 0, update: 0, skip: 0, newCategories: [], ignoredStock: 0 },
    options: { updateExisting, setStock },
  };
  const fail = (message, row = null) => plan.errors.push({ row, message: row ? `Row ${row}: ${message}` : message });

  const content = String(text ?? '');
  if (content.length > IMPORT_LIMITS.MAX_CHARS) { fail('The file is too large. Split it into smaller files.'); return plan; }
  const table = parseCsv(content);
  if (table.length < 2) { fail('The file has no product rows. It needs a header row and at least one product.'); return plan; }

  const columns = table[0].map(fieldFor);
  table[0].forEach((h, i) => { if (!columns[i] && String(h).trim()) plan.warnings.push(`The column "${String(h).trim()}" is not recognised and was ignored.`); });
  if (!columns.some((c) => ['name', 'id', 'barcode', 'sku'].includes(c))) {
    fail('The file needs at least one of these columns to know which product each row is: Name, Barcode, SKU or Product ID.');
    return plan;
  }

  const dataRows = table.slice(1).map((cells, i) => ({ cells, rowNumber: i + 2 })).filter((r) => r.cells.some((c) => String(c).trim() !== ''));
  if (dataRows.length === 0) { fail('The file has no product rows.'); return plan; }
  if (dataRows.length > IMPORT_LIMITS.MAX_ROWS) { fail(`The file has ${dataRows.length} products; the most that can be imported at once is ${IMPORT_LIMITS.MAX_ROWS}. Split it into smaller files.`); return plan; }

  const tenantId = getCurrentTenantId();
  const branchId = getCurrentBranchId();
  const currency = getCompanySettings().currency_code;
  const categories = new Map(listCategories().map((c) => [c.name.toLowerCase(), c]));
  const newCategories = new Map();
  const seenIds = new Map();
  const seenCodes = new Map();

  for (const { cells, rowNumber } of dataRows) {
    const get = (field) => String(cells[columns.indexOf(field)] ?? '').trim();
    const text = (field) => unprotect(get(field));
    const before = plan.errors.length;
    const bad = (message) => fail(message, rowNumber);

    const id = get('id');
    const name = text('name');
    const barcode = text('barcode');
    const sku = text('sku');
    const categoryName = text('category');

    const number = (field, label) => {
      const r = parseNumber(get(field));
      if (r.error) { bad(`${label} "${get(field)}" ${r.error}.`); return undefined; }
      if (r.blank) return undefined;
      if (r.value < 0) { bad(`${label} cannot be negative.`); return undefined; }
      return r.value;
    };
    // Amounts of money are read EXACTLY (no decimal arithmetic) into whole minor units, and a figure with more
    // decimal places than the currency has is refused rather than quietly rounded.
    const money = (field, label) => {
      if (number(field, label) === undefined) return undefined;
      try { return parseMoney(get(field), currency); } catch (err) { bad(`${label}: ${err.message}`); return undefined; }
    };
    const cost = money('cost', 'Cost per Piece');
    const price = money('price', 'Price per Piece');
    const reorder = number('reorder', 'Low-stock level');
    const stock = number('stock', 'Stock');

    if (name.length > 200) bad('The name is longer than 200 characters.');
    if (barcode.length > 100 || sku.length > 100) bad('A barcode or SKU is longer than 100 characters.');
    if (categoryName.length > 100) bad('The category name is longer than 100 characters.');

    // the size and price of each unit: both together, or neither
    const units = {};
    for (const u of UNITS) {
      const q = number(`${u}:qty`, `${u} (pieces)`);
      const p = money(`${u}:price`, `${u} (price)`);
      if (q === undefined && p === undefined) continue;
      if (q === undefined || p === undefined) { bad(`${u} needs both its size in pieces and its price, or leave both empty.`); continue; }
      if ((q > 0) !== (p > 0)) { bad(`${u}: size and price must both be above 0 (or both 0 to clear it).`); continue; }
      units[u] = { qty: roundQty(q), price: p };
    }

    // which product is this row?
    let match = null;
    if (id) {
      if (seenIds.has(id)) bad(`Product ID "${id}" is also on row ${seenIds.get(id)}.`);
      seenIds.set(id, rowNumber);
      match = query(`SELECT * FROM products WHERE id = ? AND tenant_id = ? AND deleted_at IS NULL`, [id, tenantId])[0];
      if (!match) bad(`Product ID "${id}" was not found in this business (leave the ID empty to add it as a new product).`);
    } else {
      const byBarcode = barcode ? findCodeOwner(barcode) : null;
      const bySku = sku ? findCodeOwner(sku) : null;
      if (byBarcode && bySku && byBarcode.id !== bySku.id) {
        bad(`The barcode belongs to "${byBarcode.name}" but the SKU belongs to "${bySku.name}".`);
      } else if (byBarcode || bySku) {
        match = query(`SELECT * FROM products WHERE id = ?`, [(byBarcode || bySku).id])[0];
      }
    }

    // codes: no other product may already use them, and the file may not repeat them
    for (const [label, code] of [['Barcode', barcode], ['SKU', sku]]) {
      if (!code) continue;
      const owner = findCodeOwner(code, { exceptProductId: match?.id || null });
      if (owner && match && owner.id !== match.id) bad(`${label} "${code}" is already used by "${owner.name}".`);
      const key = code.toLowerCase();
      if (seenCodes.has(key) && seenCodes.get(key) !== rowNumber) bad(`${label} "${code}" is also used on row ${seenCodes.get(key)}.`);
      else seenCodes.set(key, rowNumber);
    }

    if (!match && !name) bad('A new product needs a name.');

    if (categoryName && !categories.has(categoryName.toLowerCase()) && !newCategories.has(categoryName.toLowerCase())) {
      newCategories.set(categoryName.toLowerCase(), categoryName);
    }

    if (plan.errors.length > before) continue;

    let action = 'create';
    if (match) action = updateExisting ? 'update' : 'skip';
    const applyStock = stock !== undefined && !!branchId && (action === 'create' || (action === 'update' && setStock));
    if (stock !== undefined && !applyStock && action !== 'skip') plan.summary.ignoredStock += 1;

    plan.summary[action] += 1;
    plan.rows.push({
      row: rowNumber, action, matchId: match?.id || null, name, barcode, sku, categoryName, cost, price, reorder, units,
      stock: applyStock ? stock : undefined,
    });
  }

  if (plan.summary.ignoredStock > 0) {
    plan.warnings.push(
      branchId
        ? `${plan.summary.ignoredStock} row(s) have a Stock figure that was ignored: stock of products that already exist is only changed when "Also set stock for existing products" is ticked.`
        : `${plan.summary.ignoredStock} row(s) have a Stock figure that was ignored, because you are viewing all branches. Pick one branch to import stock.`
    );
  }
  plan.summary.newCategories = [...newCategories.values()];
  plan.canApply = plan.errors.length === 0 && plan.summary.create + plan.summary.update > 0;
  plan._newCategories = newCategories;
  return plan;
}

// ---------------- import: write it, all or nothing ----------------

const STOCK_UPSERT = `INSERT INTO branch_stock (product_id, branch_id, tenant_id, quantity) VALUES (?, ?, ?, ?)
                      ON CONFLICT(product_id, branch_id) DO UPDATE SET quantity = excluded.quantity`;

export async function applyProductImport(text, options = {}) {
  const plan = planProductImport(text, options); // checked again right now, never trusted from earlier
  if (plan.errors.length > 0) {
    const err = new Error(plan.errors[0].message);
    err.plan = plan;
    throw err;
  }
  if (!plan.canApply) throw new Error('There is nothing to import: every product in the file already exists.');

  const tenantId = getCurrentTenantId();
  const branchId = getCurrentBranchId();
  const statements = [];

  const categoryIds = new Map(listCategories().map((c) => [c.name.toLowerCase(), c.id]));
  for (const [key, original] of plan._newCategories) {
    const id = newId('cat');
    categoryIds.set(key, id);
    statements.push({ sql: `INSERT INTO categories (id, tenant_id, name) VALUES (?, ?, ?)`, params: [id, tenantId, original] });
  }
  const categoryOf = (name) => (name ? categoryIds.get(name.toLowerCase()) : undefined);

  for (const r of plan.rows) {
    if (r.action === 'skip') continue;

    if (r.action === 'create') {
      const productId = newId('prod');
      const piecePrice = r.price ?? 0;
      statements.push({
        sql: `INSERT INTO products (id, tenant_id, name, barcode, sku, category_id, quantity, base_price, cost_price, reorder_level)
              VALUES (?, ?, ?, ?, ?, ?, 0, ?, ?, ?)`,
        params: [productId, tenantId, r.name, r.barcode || null, r.sku || null, categoryOf(r.categoryName) || null, piecePrice, r.cost ?? null, r.reorder ?? null],
      });
      const parentIds = {};
      const parentValues = {};
      for (const name of PARENT_VARIETY_NAMES) {
        const isPiece = name === PIECE_NAME;
        const qty = isPiece ? 1 : (r.units[name]?.qty ?? 0);
        const price = isPiece ? piecePrice : (r.units[name]?.price ?? 0);
        parentIds[name] = newId('var');
        parentValues[name] = { qty, price };
        statements.push({
          sql: `INSERT INTO product_varieties (id, product_id, name, qty, price, is_half_variant, parent_variety_id, is_manual_override)
                VALUES (?, ?, ?, ?, ?, 0, NULL, 0)`,
          params: [parentIds[name], productId, name, qty, price],
        });
      }
      for (const [halfName, parentName] of Object.entries(HALF_TO_PARENT)) {
        const half = calcHalf(parentValues[parentName].qty, parentValues[parentName].price);
        statements.push({
          sql: `INSERT INTO product_varieties (id, product_id, name, qty, price, is_half_variant, parent_variety_id, is_manual_override)
                VALUES (?, ?, ?, ?, ?, 1, ?, 0)`,
          params: [newId('var'), productId, halfName, half.qty, half.price, parentIds[parentName]],
        });
      }
      // a product belongs to the branch it is created at, even with nothing in stock yet
      if (branchId) statements.push({ sql: STOCK_UPSERT, params: [productId, branchId, tenantId, r.stock ?? 0] });
      continue;
    }

    // update: only the cells that were filled in
    const sets = [];
    const params = [];
    const set = (column, value) => { sets.push(`${column} = ?`); params.push(value); };
    if (r.name) set('name', r.name);
    if (r.barcode) set('barcode', r.barcode);
    if (r.sku) set('sku', r.sku);
    if (r.categoryName) set('category_id', categoryOf(r.categoryName));
    if (r.price !== undefined) set('base_price', r.price);
    if (r.cost !== undefined) set('cost_price', r.cost);
    if (r.reorder !== undefined) set('reorder_level', r.reorder);
    if (sets.length > 0) {
      statements.push({ sql: `UPDATE products SET ${sets.join(', ')}, updated_at = datetime('now') WHERE id = ? AND tenant_id = ?`, params: [...params, r.matchId, tenantId] });
    }
    if (r.price !== undefined) {
      statements.push({ sql: `UPDATE product_varieties SET price = ? WHERE product_id = ? AND name = ?`, params: [r.price, r.matchId, PIECE_NAME] });
    }
    for (const [u, { qty, price }] of Object.entries(r.units)) {
      statements.push({ sql: `UPDATE product_varieties SET qty = ?, price = ? WHERE product_id = ? AND name = ?`, params: [qty, price, r.matchId, u] });
      const half = calcHalf(qty, price); // a half the user set by hand is left as they set it
      statements.push({ sql: `UPDATE product_varieties SET qty = ?, price = ? WHERE product_id = ? AND name = ? AND is_manual_override = 0`, params: [half.qty, half.price, r.matchId, `Half-${u}`] });
    }
    if (r.stock !== undefined) statements.push({ sql: STOCK_UPSERT, params: [r.matchId, branchId, tenantId, r.stock] });
  }

  await runBatch(statements);
  return { created: plan.summary.create, updated: plan.summary.update, skipped: plan.summary.skip, newCategories: plan.summary.newCategories };
}
