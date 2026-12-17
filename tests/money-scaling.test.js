// The existing tests run in yen, where amounts and minor units are the same number. These run the same kinds of
// business in a currency with cents (USD) and one with three decimals (KWD), so any place that forgot the scale shows up.
import { describe, it, expect, beforeAll } from 'vitest';
import { initDatabase, query } from '../src/db/database';
import { createSuperAdmin } from '../src/db/users';
import { signUpVerified, TEST_PASSWORD } from './helpers';
import { saveCompanySettings } from '../src/db/companySettings';
import { addProduct, getProduct, listProducts } from '../src/db/products';
import { listVarietiesForProduct, updateParentVariety } from '../src/db/varieties';
import { addCustomer, getCustomer, recordPayment, setCustomerCreditLimit } from '../src/db/customers';
import { addSupplier, createPurchaseOrder, receivePurchaseOrder, getPurchaseOrder } from '../src/db/purchases';
import { addToCart, completeSale, clearCart } from '../src/db/cart';
import { processReturn, listReturnableLines } from '../src/db/returns';
import { getSalesRevenue } from '../src/db/sales';
import { getCostOfGoodsSold, getStockValue } from '../src/db/profit';
import { getCurrentBranchId } from '../src/db/session';
import { toMinor, decimalsOf, toPlain } from '../src/db/money';
import { exportProductsCsv, applyProductImport, planProductImport } from '../src/db/productImport';
import { parseCsv, toCsv } from '../src/db/csv';

beforeAll(async () => {
  await initDatabase();
  await createSuperAdmin({ name: 'Dev', email: 'dev@x.com', password: TEST_PASSWORD });
});

describe.each(['USD', 'KWD'])('a business trading in %s', (code) => {
  const m = (x) => toMinor(x, code);                    // 12.5 -> 1250 cents, or 12500 fils
  const f = 10 ** decimalsOf(code);
  const clean = (x) => Math.round(Number(x.toPrecision(12)));
  let rice, piece, jane, saleId, avg;
  const avgNow = () => query(`SELECT avg_cost AS a FROM branch_stock WHERE product_id = ? AND branch_id = ?`, [rice, getCurrentBranchId()])[0].a;
  const sellOne = async (customerId, paid) => { await clearCart(); await addToCart(getProduct(rice), piece, 1); return completeSale({ customerId, amountPaid: paid }); };

  beforeAll(async () => {
    await signUpVerified({ tenantName: `Biz ${code}`, name: `Owner ${code}`, email: `owner-${code.toLowerCase()}@x.com` });
    await saveCompanySettings({ company_name: code, address: '', phone: '', email: '', points_per_amount: 0.1, points_redeem_value: m(0.5), currency_code: code, default_credit_limit: '' });
    rice = await addProduct({ name: 'Rice', barcode: `R-${code}`, quantity: 0, base_price: m(12.5), cost_price: m(8.25) });
    piece = listVarietiesForProduct(rice).find((v) => v.name === 'Piece');
    const supplier = await addSupplier({ name: `Supplier ${code}` });
    for (const [qty, cost] of [[40, m(8)], [20, m(9)]]) {
      const po = await createPurchaseOrder({ supplierId: supplier, orderDate: '2026-11-01', items: [{ productId: rice, varietyId: piece.id, quantity: qty, unitCost: cost }] });
      await receivePurchaseOrder(po, { lines: getPurchaseOrder(po).items.map((i) => ({ itemId: i.id, quantity: i.quantity_ordered ?? i.quantity })), paidNow: 0 });
    }
    jane = await addCustomer({ name: 'Jane' });
  });

  it('keeps an average cost as an exact fraction of a minor unit', () => {
    avg = (40 * m(8) + 20 * m(9)) / 60;                 // 833.33... cents, or 8333.33... fils
    expect(avgNow()).toBeCloseTo(avg, 6);
    expect(Number.isInteger(avgNow())).toBe(false);
  });

  it('a credit sale: line total, balance, loyalty points and the cost of goods are all exact', async () => {
    saleId = await sellOne(jane, 0);                     // set up below; first a real 3-piece sale
    await clearCart();
    await addToCart(getProduct(rice), piece, 3);
    saleId = await completeSale({ customerId: jane, amountPaid: m(20) });
    const sale = query(`SELECT * FROM sales WHERE id = ?`, [saleId])[0];
    expect(sale).toMatchObject({ total: m(37.5), amount_paid: m(20) });
    const line = query(`SELECT * FROM sale_items WHERE sale_id = ?`, [saleId])[0];
    expect(line).toMatchObject({ unit_price: m(12.5), line_total: m(37.5) });
    expect(line.line_cost).toBe(clean(avg * 3));         // each line's cost is rounded once
    expect(getCustomer(jane)).toMatchObject({ balance: m(12.5) + m(17.5), loyalty_points: 2 }); // the unpaid first sale plus 17.50 owed; 20.00 paid earns 2 points
  });

  it('the credit limit is exact to the smallest unit - no tolerance either way', async () => {
    const owed = getCustomer(jane).balance;
    await setCustomerCreditLimit(jane, owed + m(12.5) - 1);   // one minor unit too little for one more unpaid sale
    await expect(sellOne(jane, 0)).rejects.toMatchObject({ code: 'CREDIT_LIMIT_EXCEEDED' });
    await setCustomerCreditLimit(jane, owed + m(12.5));       // exactly enough
    await sellOne(jane, 0);
    expect(getCustomer(jane).balance).toBe(owed + m(12.5));
    await setCustomerCreditLimit(jane, '');
  });

  it('a payment lowers the balance by exactly that amount', async () => {
    const before = getCustomer(jane).balance;
    await recordPayment(jane, m(5));
    expect(getCustomer(jane).balance).toBe(before - m(5));
  });

  it('a return is taken off what is owed first, exactly, and points are reversed in proportion', async () => {
    const before = getCustomer(jane).balance;
    const r = await processReturn({ saleId, lines: [{ saleItemId: listReturnableLines(saleId)[0].id, quantity: 1 }], reason: 'test' });
    expect(r).toMatchObject({ refundTotal: m(12.5), toBalance: m(12.5), moneyBack: 0, pointsReversed: 0 });
    expect(getCustomer(jane).balance).toBe(before - m(12.5));
  });

  it('a fractional quantity is rounded once, to the nearest minor unit', async () => {
    for (const qty of [0.5, 0.33]) {
      await clearCart();
      await addToCart(getProduct(rice), piece, qty);
      const id = await completeSale({});
      expect(query(`SELECT line_total AS t FROM sale_items WHERE sale_id = ?`, [id])[0].t).toBe(clean(m(12.5) * qty));
    }
  });

  it('half of an odd amount is rounded half up to a whole minor unit', async () => {
    const carton = listVarietiesForProduct(rice).find((v) => v.name === 'Carton');
    await updateParentVariety(carton.id, { qty: 3, price: m(9.99) });
    const half = listVarietiesForProduct(rice).find((v) => v.name === 'Half-Carton');
    expect(half.price).toBe(Math.round(m(9.99) / 2));    // USD: 999 / 2 = 499.5 -> 500;  KWD: 9990 / 2 = 4995
    expect(half.qty).toBe(1.5);
  });

  it('every total in the reports is a whole number of minor units', () => {
    expect(Number.isInteger(getSalesRevenue())).toBe(true);
    expect(Number.isInteger(getCostOfGoodsSold().cogs)).toBe(true);
    expect(Number.isInteger(getStockValue().value)).toBe(true);
  });

  it('a spreadsheet shows exact decimals, reads them back exactly, and refuses extra decimal places', async () => {
    const [header, ...rows] = parseCsv(exportProductsCsv());
    const riceRow = rows.find((r) => r[1] === 'Rice');
    expect(riceRow[header.indexOf('Price per Piece')]).toBe(toPlain(m(12.5), code)); // 12.50 or 12.500
    const edit = (price) => toCsv([['Product ID', 'Price per Piece'], [rice, price]]);
    await applyProductImport(edit('13.75'), { updateExisting: true });
    expect(getProduct(rice).base_price).toBe(m(13.75));
    const tooFine = planProductImport(edit(f === 100 ? '13.755' : '13.7555'), { updateExisting: true });
    expect(tooFine.errors[0].message).toMatch(/at most \d decimal place/);
  });

  it('the data layer refuses anything that is not a whole number of minor units', async () => {
    await expect(addProduct({ name: 'Bad', base_price: 12.5 })).rejects.toThrow(/whole number/);
    await expect(addProduct({ name: 'Bad', base_price: NaN })).rejects.toThrow();
    await expect(recordPayment(jane, 10.5)).rejects.toThrow(/whole number/);
    await expect(sellOne(jane, 10.5)).rejects.toThrow(/whole number/);
    await expect(saveCompanySettings({ company_name: '', address: '', phone: '', email: '', points_per_amount: 0.1, points_redeem_value: m(0.5), currency_code: code, default_credit_limit: NaN })).rejects.toThrow();
    expect(listProducts().some((p) => p.name === 'Bad')).toBe(false);
  });
});
