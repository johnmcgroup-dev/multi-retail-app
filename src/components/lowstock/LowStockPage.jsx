import { listLowStock } from '../../db/lowStock';
import { getCurrentBranchId } from '../../db/session';
import ImageThumb from '../images/ImageThumb';

// What needs re-ordering. A product opts in by having a "low-stock level" on its
// page; a branch is listed when its stock is at or under that level.
export default function LowStockPage() {
  const rows = listLowStock();
  const showBranch = !getCurrentBranchId(); // viewing all branches

  return (
    <div>
      <header>
        <h1>Low Stock</h1>
        <p className="subtitle">
          Products at or below their low-stock level. Set the level on each product's page (in Pieces, the smallest unit);
          products with no level are never listed. Order more with a Purchase Order, or move stock between branches with a Stock Transfer.
        </p>
      </header>

      {rows.length === 0 ? (
        <p className="empty-state">Nothing is running low. Products only appear here once they have a low-stock level.</p>
      ) : (
        <table className="product-table">
          <thead>
            <tr>
              <th>Product</th>
              {showBranch && <th>Branch</th>}
              <th>Barcode / SKU</th>
              <th>In stock</th>
              <th>Low-stock level</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={`${r.product_id}-${r.branch_id}`}>
                <td className="name-cell"><ImageThumb imageId={r.image_id} size={36} label={r.name} /> {r.name}</td>
                {showBranch && <td>{r.branch_name}</td>}
                <td>{r.barcode || r.sku || '—'}</td>
                <td>{r.quantity}</td>
                <td>{r.reorder_level}</td>
                <td><span className={r.status === 'out' ? 'balance-owing' : 'setup-badge'}>{r.status === 'out' ? 'Out of stock' : 'Low'}</span></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
