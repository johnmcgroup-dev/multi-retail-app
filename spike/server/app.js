import http from 'node:http';
import { installRequestScopedStorage, requestStore } from './context.js';
installRequestScopedStorage();

import { query } from '../db/database.js';
import { loginByEmail } from '../db/users.js';
import { getCurrentUser, SESSION_STORAGE_KEY } from '../db/session.js';
import { listProducts, addProduct, getProduct } from '../db/products.js';
import { listVarietiesForProduct } from '../db/varieties.js';
import { addToCart, completeSale, clearCart } from '../db/cart.js';
import { listSales } from '../db/sales.js';
import { listLowStock } from '../db/lowStock.js';
import { getCurrentBranchId } from '../db/session.js';

// A small web server over the converted data layer. Every request runs in its own private context.
const send = (res, status, body) => { res.writeHead(status, { 'content-type': 'application/json' }); res.end(JSON.stringify(body)); };
const readJson = (req) => new Promise((resolve) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => { try { resolve(raw ? JSON.parse(raw) : {}); } catch { resolve({}); } });
});

async function route(req, res) {
  const url = new URL(req.url, 'http://local');
  const body = await readJson(req);
  const token = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  if (token) localStorage.setItem(SESSION_STORAGE_KEY, token); // identify this request; nothing else is trusted

  if (req.method === 'POST' && url.pathname === '/api/login') {
    await loginByEmail(body.email, body.password);
    return send(res, 200, { token: localStorage.getItem(SESSION_STORAGE_KEY) });
  }
  if (!(await getCurrentUser())) return send(res, 401, { error: 'Please log in.' });

  if (req.method === 'GET' && url.pathname === '/api/products') return send(res, 200, await listProducts());
  if (req.method === 'POST' && url.pathname === '/api/products') return send(res, 201, { id: await addProduct(body) });
  if (req.method === 'GET' && url.pathname === '/api/low-stock') return send(res, 200, { rows: await listLowStock(), allBranches: !(await getCurrentBranchId()) });
  if (req.method === 'GET' && url.pathname === '/api/sales') return send(res, 200, await listSales());
  if (req.method === 'POST' && url.pathname === '/api/sales') {
    await clearCart();
    for (const item of body.items || []) {
      const product = await getProduct(item.productId);
      const unit = (await listVarietiesForProduct(item.productId)).find((v) => v.name === (item.unit || 'Piece'));
      await addToCart(product, unit, item.quantity);
    }
    const saleId = await completeSale({ customerId: body.customerId, amountPaid: body.amountPaid, paymentMethod: body.paymentMethod });
    return send(res, 201, { saleId });
  }
  // A DELIBERATELY BAD endpoint, for the isolation demonstration only: it forgets the business filter.
  if (req.method === 'GET' && url.pathname === '/api/debug/unfiltered-products') {
    return send(res, 200, (await query('SELECT name FROM products ORDER BY name')).map((r) => r.name));
  }
  return send(res, 404, { error: 'Not found.' });
}

export function createServer() {
  return http.createServer((req, res) => {
    requestStore.run(new Map(), () => route(req, res).catch((err) => {
      send(res, err.code === 'LOCKED' ? 429 : err.status || 400, { error: err.message, code: err.code });
    }));
  });
}
