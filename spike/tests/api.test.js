// End to end over real HTTP: login, products, a sale, and what happens when many people use the server at once.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { initDatabase, query } from '../db/database.js';
import { createServer } from '../server/app.js';
import { inContext } from '../server/context.js';
import { createSuperAdmin } from '../db/users.js';
import { addProduct } from '../db/products.js';
import { signUpVerified, TEST_PASSWORD } from './helpers.js';

const ISOLATED = process.env.SPIKE_RLS === '1';
let server, base, A, B;
const call = async (method, path, { token, body } = {}) => {
  const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, body: await res.json() };
};
const login = async (email) => (await call('POST', '/api/login', { body: { email, password: TEST_PASSWORD } })).body.token;

beforeAll(async () => {
  await initDatabase();
  server = createServer();
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  await inContext(async () => {
    await createSuperAdmin({ name: 'Dev', email: 'dev@x.com', password: TEST_PASSWORD });
    A = await signUpVerified({ tenantName: 'Acme', name: 'Alice', email: 'alice@a.com' });
    await addProduct({ name: 'Acme Rice', quantity: 100, base_price: 100, cost_price: 60 });
    await addProduct({ name: 'Acme Beans', quantity: 100, base_price: 50 });
    B = await signUpVerified({ tenantName: 'Beta', name: 'Bob', email: 'bob@b.com' });
    await addProduct({ name: 'Beta Salt', quantity: 100, base_price: 10 });
  });
});
afterAll(() => new Promise((r) => server.close(r)));

describe('the web server', () => {
  it('logs in, refuses strangers and wrong passwords', async () => {
    expect((await call('GET', '/api/products')).status).toBe(401);
    expect((await call('GET', '/api/products', { token: 'f'.repeat(64) })).status).toBe(401);
    const wrong = await call('POST', '/api/login', { body: { email: 'alice@a.com', password: 'Wrong-pass-1' } });
    expect(wrong.status).toBe(400);
    expect(wrong.body.error).toMatch(/Incorrect email or password/);
    expect(await login('alice@a.com')).toMatch(/^[0-9a-f]{64}$/);
  });

  it('creates and lists products', async () => {
    const t = await login('alice@a.com');
    const made = await call('POST', '/api/products', { token: t, body: { name: 'Acme Oil', quantity: 10, base_price: 200 } });
    expect(made.status).toBe(201);
    const list = (await call('GET', '/api/products', { token: t })).body;
    expect(list.map((p) => p.name).sort()).toEqual(['Acme Beans', 'Acme Oil', 'Acme Rice']);
  });

  it('rings up a sale end to end: stock goes down, the sale is recorded, bad requests are explained', async () => {
    const t = await login('alice@a.com');
    const rice = (await call('GET', '/api/products', { token: t })).body.find((p) => p.name === 'Acme Rice');
    const sale = await call('POST', '/api/sales', { token: t, body: { items: [{ productId: rice.id, unit: 'Piece', quantity: 3 }] } });
    expect(sale.status).toBe(201);
    expect((await call('GET', '/api/products', { token: t })).body.find((p) => p.id === rice.id).quantity).toBe(97);
    const sales = (await call('GET', '/api/sales', { token: t })).body;
    expect(sales).toHaveLength(1);
    expect(sales[0]).toMatchObject({ total: 300 });
    const tooMany = await call('POST', '/api/sales', { token: t, body: { items: [{ productId: rice.id, unit: 'Piece', quantity: 5000 }] } });
    expect(tooMany.status).toBe(400);
    expect(tooMany.body.error).toMatch(/Not enough stock/);
    expect((await call('GET', '/api/products', { token: t })).body.find((p) => p.id === rice.id).quantity).toBe(97); // nothing changed
  });

  it('each business sees only its own products and sales', async () => {
    const [ta, tb] = [await login('alice@a.com'), await login('bob@b.com')];
    expect((await call('GET', '/api/products', { token: tb })).body.map((p) => p.name)).toEqual(['Beta Salt']);
    expect((await call('GET', '/api/sales', { token: tb })).body).toEqual([]);
    expect((await call('GET', '/api/sales', { token: ta })).body).toHaveLength(1);
  });
});

describe('many people at once', () => {
  it('120 interleaved requests from two businesses never see each other\'s data', async () => {
    const [ta, tb] = [await login('alice@a.com'), await login('bob@b.com')];
    const jobs = Array.from({ length: 120 }, (_, i) => {
      const mine = i % 2 === 0 ? 'A' : 'B';
      return new Promise((resolve) => setTimeout(resolve, Math.random() * 30))
        .then(() => call('GET', '/api/products', { token: mine === 'A' ? ta : tb }))
        .then((r) => ({ mine, names: r.body.map((p) => p.name) }));
    });
    const results = await Promise.all(jobs);
    const wrong = results.filter((r) => r.names.some((n) => !n.startsWith(r.mine === 'A' ? 'Acme' : 'Beta')));
    expect(wrong).toEqual([]);
    expect(results.filter((r) => r.mine === 'B').every((r) => r.names.join() === 'Beta Salt')).toBe(true);
  });

  it('concurrent sales on the same product do not oversell', async () => {
    const t = await login('alice@a.com');
    const beans = (await call('GET', '/api/products', { token: t })).body.find((p) => p.name === 'Acme Beans');
    const attempts = await Promise.all(Array.from({ length: 8 }, () => call('POST', '/api/sales', { token: t, body: { items: [{ productId: beans.id, quantity: 20 }] } })));
    const stock = (await call('GET', '/api/products', { token: t })).body.find((p) => p.name === 'Acme Beans').quantity;
    const sold = attempts.filter((a) => a.status === 201).length;
    expect(stock).toBe(100 - sold * 20);
    expect(stock).toBeGreaterThanOrEqual(0);
  });
});

describe('a deliberately bad endpoint that forgets the business filter', () => {
  it(ISOLATED ? 'leaks nothing: the database itself keeps each business apart' : 'LEAKS another business\'s data without database isolation (this is why it matters)', async () => {
    const tb = await login('bob@b.com');
    const names = (await call('GET', '/api/debug/unfiltered-products', { token: tb })).body;
    if (ISOLATED) expect(names).toEqual(['Beta Salt']);
    else expect(names.length).toBeGreaterThan(1);
  });
});
