import { useAsync } from '../client/useAsync';
import { api } from '../client/api';

// The Low Stock screen, converted. Compare with src/components/lowstock/LowStockPage.jsx:
// the markup is identical; only how the data arrives has changed.
export default function LowStockPage() {
  const { data, loading, error, reload } = useAsync(() => api.lowStock());

  if (loading) return <p className="empty-state">Loading…</p>;
  if (error) return <p className="modal-error">Could not load low stock: {error.message} <button className="link-btn" onClick={reload}>Try again</button></p>;

  const { rows, allBranches } = data;
  return (
    <div>
      <header><h1>Low Stock</h1></header>
      {rows.length === 0 ? (
        <p className="empty-state">Nothing is running low.</p>
      ) : (
        <table className="product-table">
          <thead>
            <tr><th>Product</th>{allBranches && <th>Branch</th>}<th>In stock</th><th>Low-stock level</th><th>Status</th></tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.product_id}-${r.branch_id}`}>
                <td>{r.name}</td>
                {allBranches && <td>{r.branch_name}</td>}
                <td>{r.quantity}</td>
                <td>{r.reorder_level}</td>
                <td>{r.status === 'out' ? 'Out of stock' : 'Low'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
