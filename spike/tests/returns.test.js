// GENERATED from tests/returns.test.js by spike/tools/convert-async.mjs - edit the tool or tools/manual-fixes.mjs, not this file.
import { describe, it, expect, beforeAll } from 'vitest';
import { initDatabase, query, run } from '../db/database';
import { createSuperAdmin, createInviteCode } from '../db/users';
import { signUpVerified, joinVerified, loginAs, TEST_PASSWORD } from './helpers';
import { addProduct, getProduct } from '../db/products';
import { listVarietiesForProduct, updateParentVariety } from '../db/varieties';
import { addToCart, completeSale, clearCart } from '../db/cart';
import { addCustomer, getCustomer, listCustomerLedger, listLoyaltyLedger } from '../db/customers';
import { saveCompanySettings } from '../db/companySettings';
import { getSale, getSalesRevenue, getCashCollected } from '../db/sales';
import { getCostOfGoodsSold, getProfitByProduct } from '../db/profit';
import { getBranchBreakdown } from '../db/branchReports';
import { addBranch } from '../db/branches';
import { getCurrentBranchId } from '../db/session';
import { processReturn, previewReturn, listReturnableLines, listReturnsForSale } from '../db/returns';

let A, rice, jane, kemi, carton, mainBranch;
const piece = async () => (await listVarietiesForProduct(rice)).find((v) => v.name === 'Piece');
const stock = async () => (await getProduct(rice)).quantity;
async function sell(n, opts = {}) {
  await clearCart();
  await addToCart(await getProduct(rice), await piece(), n);
  return await completeSale(opts);
}
const lineOf = async (saleId) => (await listReturnableLines(saleId))[0];
async function ret(saleId, quantity, opts = {}) {
  const { restock, ...rest } = opts;
  return await processReturn({
    saleId,
    lines: [{ saleItemId: (await lineOf(saleId)).id, quantity, ...(restock === undefined ? {} : { restock }) }],
    reason: 'Changed mind',
    ...rest,
  });
}
const returnCount = async () => (await query(`SELECT COUNT(*) AS c FROM sale_returns`))[0].c;

beforeAll(async () => {
  await initDatabase();
  await createSuperAdmin({ name: 'Dev', email: 'dev@x.com', password: TEST_PASSWORD });
  A = await signUpVerified({ tenantName: 'Acme', name: 'Alice', email: 'alice@a.com' });
  await saveCompanySettings({ company_name: 'Acme', address: '', phone: '', email: '', points_per_amount: 0.1, points_redeem_value: 1, currency_code: 'USD', default_credit_limit: '' });
  rice = await addProduct({ name: 'Rice', barcode: 'PCS-1', quantity: 50, base_price: 100, cost_price: 60 });
  mainBranch = await getCurrentBranchId();
  jane = await addCustomer({ name: 'Jane' });
  kemi = await addCustomer({ name: 'Kemi' });
});

let sale1;

describe('returning part of a cash sale', () => {
  it('puts the goods back on the shelf, pays the money back, and records it all', async () => {
    sale1 = await sell(5);
    expect(await stock()).toBe(45);
    const before = await stock();
    const preview = await previewReturn({ saleId: sale1, lines: [{ saleItemId: (await lineOf(sale1)).id, quantity: 2 }] });
    expect(preview).toMatchObject({ refundTotal: 200, moneyBack: 200, toBalance: 0 });
    expect(await stock()).toBe(before); // a preview changes nothing

    const r = await ret(sale1, 2, { refundMethod: 'cash' });
    expect(r).toMatchObject({ returnNumber: 'RET-0001', refundTotal: 200, moneyBack: 200, toBalance: 0 });
    expect(await stock()).toBe(47);
    expect(await getSale(sale1)).toMatchObject({ sold_qty: 5, returned_qty: 2, returned_value: 200 });
    const [rec] = await listReturnsForSale(sale1);
    expect(rec).toMatchObject({ return_number: 'RET-0001', reason: 'Changed mind', refund_method: 'cash', created_by_name: 'Alice' });
    expect(rec.lines[0]).toMatchObject({ quantity: 2, restocked: 1, base_units: 2 });
    expect((await query(`SELECT note FROM stock_adjustments WHERE note LIKE 'Returned:%'`)).map((x) => x.note)).toEqual(['Returned: RET-0001']);
  });

  it('reports follow: revenue and cost of goods come down, cash goes out', async () => {
    expect(await getSalesRevenue()).toBe(300);                 // 500 sold - 200 refunded
    expect((await getCostOfGoodsSold()).cogs).toBe(180);         // 5 x 60, less the 2 put back (120)
    expect(await getCashCollected()).toBe(300);                // 500 in, 200 paid back
    expect((await getProfitByProduct())[0]).toMatchObject({ product_name: 'Rice', revenue: 300, cost: 180, profit: 120 });
    expect((await getBranchBreakdown()).find((b) => b.branch_id === mainBranch)).toMatchObject({ revenue: 300, cogs: 180, gross: 120 });
  });

  it('goods that are damaged are refunded but NOT restocked, so the loss shows in profit', async () => {
    await ret(sale1, 1, { restock: false });
    expect(await stock()).toBe(47);                            // nothing went back
    expect(await getSalesRevenue()).toBe(200);
    expect((await getCostOfGoodsSold()).cogs).toBe(180);         // cost stays: that piece is lost
    expect((await getProfitByProduct())[0]).toMatchObject({ revenue: 200, cost: 180, profit: 20 });
    expect(await getCashCollected()).toBe(200);
  });

  it('refuses nonsense: too many, none, no reason, a bad method, a foreign line', async () => {
    await expect(ret(sale1, 3)).rejects.toThrow(/only 2 left to return/);
    await expect(processReturn({ saleId: sale1, lines: [], reason: 'x' })).rejects.toThrow(/at least one item/);
    await expect(processReturn({ saleId: sale1, lines: [{ saleItemId: (await lineOf(sale1)).id, quantity: 0 }], reason: 'x' })).rejects.toThrow(/at least one item/);
    await expect(processReturn({ saleId: sale1, lines: [{ saleItemId: (await lineOf(sale1)).id, quantity: -1 }], reason: 'x' })).rejects.toThrow(/negative/);
    await expect(ret(sale1, 1, { reason: '   ' })).rejects.toThrow(/reason/);
    await expect(ret(sale1, 1, { reason: 'x'.repeat(201) })).rejects.toThrow(/200 characters/);
    await expect(ret(sale1, 1, { refundMethod: 'bitcoin' })).rejects.toThrow(/cash, bank transfer or card/);
    await expect(processReturn({ saleId: sale1, lines: [{ saleItemId: 'not-a-line', quantity: 1 }], reason: 'x' })).rejects.toThrow(/does not belong/);
    await expect(processReturn({ saleId: 'no-such-sale', lines: [{ saleItemId: 'x', quantity: 1 }], reason: 'x' })).rejects.toThrow(/Sale not found/);
    expect(await returnCount()).toBe(2);
  });

  it('returning everything cancels the sale; nothing more can be returned', async () => {
    await ret(sale1, 2);
    expect(await getSale(sale1)).toMatchObject({ sold_qty: 5, returned_qty: 5, returned_value: 500 });
    expect(await stock()).toBe(49);                            // 50 - 5 + 2 + 2 (one was damaged)
    expect(await getSalesRevenue()).toBe(0);
    expect((await getCostOfGoodsSold()).cogs).toBe(60);          // only the damaged piece's cost remains
    await expect(ret(sale1, 1)).rejects.toThrow(/only 0 left/);
  });
});

describe('returns and what the customer owes', () => {
  let sale;

  it('a refund comes off what is owed first, and loyalty points earned on the goods are taken back in proportion', async () => {
    sale = await sell(5, { customerId: jane, amountPaid: 300 }); // 500 sale, 300 paid, 200 owed, 30 points earned
    expect(await getCustomer(jane)).toMatchObject({ balance: 200, loyalty_points: 30 });

    const r1 = await ret(sale, 1);                                // 100 refund
    expect(r1).toMatchObject({ refundTotal: 100, toBalance: 100, moneyBack: 0, pointsReversed: 6 });
    expect(await getCustomer(jane)).toMatchObject({ balance: 100, loyalty_points: 24 });
    const entry = (await listCustomerLedger(jane)).at(-1);
    expect(entry).toMatchObject({ type: 'adjustment', amount: -100 });
    expect(entry.note).toMatch(/RET-\d+/);

    const r2 = await ret(sale, 3);                                // 300 refund: 100 clears the debt, 200 paid back
    expect(r2).toMatchObject({ refundTotal: 300, toBalance: 100, moneyBack: 200, pointsReversed: 18 });
    expect(await getCustomer(jane)).toMatchObject({ balance: 0, loyalty_points: 6 });

    const r3 = await ret(sale, 1);                                // last 100: nothing owed, all paid back
    expect(r3).toMatchObject({ refundTotal: 100, toBalance: 0, moneyBack: 100, pointsReversed: 6 });
    expect(await getCustomer(jane)).toMatchObject({ balance: 0, loyalty_points: 0 });
    // she paid 300 and owed 200: 200 of the refunds cancelled the debt, the other 300 went back to her
    const rows = await listReturnsForSale(sale);
    expect(rows.reduce((s, x) => s + x.to_balance, 0)).toBe(200);
    expect(rows.reduce((s, x) => s + x.money_back, 0)).toBe(300);
    expect((await listLoyaltyLedger(jane)).filter((x) => x.type === 'adjustment').map((x) => x.points)).toEqual([-6, -18, -6]);
  });

  it('the person can choose to pay back in money even though the customer owes', async () => {
    const s = await sell(3, { customerId: jane, amountPaid: 0 }); // owes 300
    const r = await ret(s, 1, { applyToBalance: false });
    expect(r).toMatchObject({ toBalance: 0, moneyBack: 100 });
    expect((await getCustomer(jane)).balance).toBe(300);
  });

  it('a walk-in customer is always paid back in money (they carry no balance or points)', async () => {
    const s = await sell(2);
    const r = await ret(s, 1);
    expect(r).toMatchObject({ toBalance: 0, moneyBack: 100, pointsReversed: 0 });
  });

  it('a sale paid with loyalty points gets the points back, not money', async () => {
    await sell(10, { customerId: kemi, amountPaid: 1000 });       // earns 100 points
    expect((await getCustomer(kemi)).loyalty_points).toBe(100);
    const paidWithPoints = await sell(1, { customerId: kemi, amountPaid: 100, paymentMethod: 'loyalty' });
    expect((await getCustomer(kemi)).loyalty_points).toBe(0);
    const r = await ret(paidWithPoints, 1);
    expect(r).toMatchObject({ moneyBack: 0, pointsRestored: 100, pointsReversed: 0 });
    expect((await getCustomer(kemi)).loyalty_points).toBe(100);
    expect((await listReturnsForSale(paidWithPoints))[0]).toMatchObject({ refund_method: null, points_restored: 100 });
  });
});

describe('returning goods sold by the carton', () => {
  it('a carton goes back as the right number of pieces, even for sales recorded before the app tracked it', async () => {
    carton = (await listVarietiesForProduct(rice)).find((v) => v.name === 'Carton');
    await updateParentVariety(carton.id, { qty: 10, price: 900 });
    carton = (await listVarietiesForProduct(rice)).find((v) => v.name === 'Carton');
    const sellCarton = async () => { await clearCart(); await addToCart(await getProduct(rice), carton, 1); return await completeSale(); };

    const before = await stock();
    const s = await sellCarton();
    expect(await stock()).toBe(before - 10);
    expect((await lineOf(s)).base_units).toBe(10);
    await ret(s, 1);
    expect(await stock()).toBe(before);
    expect((await listReturnsForSale(s))[0].lines[0]).toMatchObject({ variety_name: 'Carton', base_units: 10 });

    const old = await sellCarton();                                // an "old" sale: no recorded size
    await run(`UPDATE sale_items SET base_units = NULL WHERE sale_id = ?`, [old]);
    const mid = await stock();
    await ret(old, 1);
    expect(await stock()).toBe(mid + 10);                                // worked out from the carton's size instead
  });
});

describe('who may process returns, and where', () => {
  let janeSale;
  let janeLineId;

  it('a cashier cannot', async () => {
    janeSale = await sell(2, { customerId: jane, amountPaid: 200 });
    janeLineId = (await lineOf(janeSale)).id;
    const code = await createInviteCode({ tenantId: A.tenantId, role: 'cashier', branchId: mainBranch });
    await joinVerified({ code, name: 'Chidi Okafor', email: 'chidi@a.com' });
    await expect(ret(janeSale, 1)).rejects.toThrow(/Only a Manager, Admin or Owner/);
    await loginAs('alice@a.com');
  });

  it('a manager can for their own branch, and cannot see or return another branch\'s sales', async () => {
    const lekki = await addBranch('Lekki');
    const codeMain = await createInviteCode({ tenantId: A.tenantId, role: 'manager', branchId: mainBranch });
    await joinVerified({ code: codeMain, name: 'Mina Adeyemi', email: 'mina@a.com' });
    const r = await ret(janeSale, 1);
    expect(r.returnNumber).toMatch(/^RET-/);
    expect((await listReturnsForSale(janeSale))[0].created_by_name).toBe('Mina Adeyemi');

    await loginAs('alice@a.com');
    const codeLekki = await createInviteCode({ tenantId: A.tenantId, role: 'manager', branchId: lekki });
    await joinVerified({ code: codeLekki, name: 'Manu Obi', email: 'manu@a.com' });
    await expect(processReturn({ saleId: janeSale, lines: [{ saleItemId: janeLineId, quantity: 1 }], reason: 'x' })).rejects.toThrow(/Sale not found/);
    expect(await listReturnableLines(janeSale)).toEqual([]);
    await loginAs('alice@a.com');
  });

  it('another business can neither see nor return these sales', async () => {
    await signUpVerified({ tenantName: 'Beta', name: 'Bob', email: 'bob@b.com' });
    await expect(processReturn({ saleId: sale1, lines: [{ saleItemId: 'x', quantity: 1 }], reason: 'x' })).rejects.toThrow(/Sale not found/);
    expect(await listReturnsForSale(sale1)).toEqual([]);
    await loginAs('alice@a.com');
  });
});

describe('a return is all-or-nothing', () => {
  it('if any step fails, nothing at all is changed', async () => {
    const s = await sell(2, { customerId: jane, amountPaid: 0 }); // owes another 200
    const snapshot = async () => ({
      returns: await returnCount(),
      items: (await query(`SELECT COUNT(*) AS c FROM sale_return_items`))[0].c,
      stock: await stock(),
      jane: await getCustomer(jane),
      ledger: (await listCustomerLedger(jane)).length,
    });
    const before = await snapshot();

    await run(`CREATE TRIGGER fail_adjustment BEFORE INSERT ON customer_ledger WHEN NEW.type = 'adjustment' BEGIN SELECT RAISE(ABORT, 'boom'); END;`);
    await expect(ret(s, 1)).rejects.toThrow(/boom/);
    expect(await snapshot()).toEqual(before);

    await run(`DROP TRIGGER fail_adjustment`);
    await expect(ret(s, 1)).resolves.toMatchObject({ toBalance: 100 });
    expect((await snapshot()).returns).toBe(before.returns + 1);
  });
});
