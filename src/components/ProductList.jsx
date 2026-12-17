import { getCompanySettings } from '../db/companySettings';
import ImageThumb from './images/ImageThumb';
import { getCurrentBranchId } from '../db/session';
import { formatMoney } from '../db/currency';

export default function ProductList({ products, onDelete, onOpen }) {
  const currencyCode = getCompanySettings().currency_code;
  if (products.length === 0) {
    return <p className="empty-state">No products yet. Add one above.</p>;
  }

  return (
    <table className="product-table">
      <thead>
        <tr>
          <th>Name</th>
          <th>Category</th>
          <th>Barcode</th>
          <th>SKU</th>
          <th>Qty</th>
          <th>Price</th>
          <th></th>
        </tr>
      </thead>
      <tbody>
        {products.map((p) => (
          <tr key={p.id}>
            <td className="name-cell">
              <ImageThumb imageId={p.image_id} size={36} label={p.name} />
              <button className="link-btn name-link" onClick={() => onOpen(p.id)}>{p.name}</button>
              {!p.varieties_configured && (
                <span className="setup-badge" title="No sellable varieties set up yet">needs setup</span>
              )}
            </td>
            <td>{p.category_name || '—'}</td>
            <td>{p.barcode || '—'}</td>
            <td>{p.sku || '—'}</td>
            <td>
              {p.quantity}
              {getCurrentBranchId() && p.reorder_level != null && p.quantity <= p.reorder_level && (
                <span className="setup-badge" title={`Low-stock level: ${p.reorder_level}`}>{p.quantity <= 0 ? 'out' : 'low'}</span>
              )}
            </td>
            <td>{formatMoney(p.base_price, currencyCode)}</td>
            <td><button className="link-btn danger" onClick={() => onDelete(p.id)}>Remove</button></td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
