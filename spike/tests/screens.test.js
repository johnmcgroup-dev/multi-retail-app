// The converted Low Stock screen, drawn in each state it can be in (no browser needed).
import { describe, it, expect, vi } from 'vitest';
import { renderToString } from 'react-dom/server';
import { createElement } from 'react';

let state;
vi.mock('../client/useAsync.js', () => ({ useAsync: () => state }));
vi.mock('../client/api.js', () => ({ api: { lowStock: () => Promise.resolve({ rows: [], allBranches: false }) } }));
const { default: LowStockPage } = await import('../screens/LowStockPage.jsx');
const draw = () => renderToString(createElement(LowStockPage)).replaceAll('<!-- -->', ''); // React marks the join between adjacent text

describe('the converted Low Stock screen', () => {
  it('shows Loading while the answer is on its way', () => {
    state = { data: null, loading: true, error: null, reload() {} };
    expect(draw()).toContain('Loading…');
  });
  it('explains a failure and offers to try again', () => {
    state = { data: null, loading: false, error: new Error('Please log in.'), reload() {} };
    const html = draw();
    expect(html).toContain('Could not load low stock: Please log in.');
    expect(html).toContain('Try again');
  });
  it('shows the empty message', () => {
    state = { data: { rows: [], allBranches: false }, loading: false, error: null, reload() {} };
    expect(draw()).toContain('Nothing is running low.');
  });
  it('lists products, and adds the Branch column only when viewing all branches', () => {
    const rows = [{ product_id: 'p1', branch_id: 'b1', branch_name: 'Lekki', name: 'Rice', quantity: 0, reorder_level: 5, status: 'out' }];
    state = { data: { rows, allBranches: false }, loading: false, error: null, reload() {} };
    expect(draw()).not.toContain('Lekki');
    state = { data: { rows, allBranches: true }, loading: false, error: null, reload() {} };
    const html = draw();
    expect(html).toContain('Lekki');
    expect(html).toContain('Out of stock');
  });
});
