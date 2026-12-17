import { useState } from 'react';
import MoneyInput from './MoneyInput';
import { updateProduct } from '../db/products';
import { getCurrentBranchId } from '../db/session';

export default function ProductEditForm({ product, categories, onSaved, onCancel }) {
  const [name, setName] = useState(product.name);
  const [barcode, setBarcode] = useState(product.barcode || '');
  const [sku, setSku] = useState(product.sku || '');
  const [categoryId, setCategoryId] = useState(product.category_id || '');
  const [quantity, setQuantity] = useState(product.quantity);
  const [basePrice, setBasePrice] = useState(product.base_price);
  const [costPrice, setCostPrice] = useState(product.cost_price ?? '');
  const [reorderLevel, setReorderLevel] = useState(product.reorder_level ?? '');
  const [saving, setSaving] = useState(false);
  const branchSelected = !!getCurrentBranchId();

  async function handleSave(e) {
    e.preventDefault();
    setSaving(true);
    await updateProduct(product.id, { name, barcode, sku, categoryId, quantity, base_price: basePrice, cost_price: costPrice, reorder_level: reorderLevel });
    setSaving(false);
    onSaved();
  }

  return (
    <form onSubmit={handleSave} className="product-form">
      <h3>Edit Product</h3>
      <div className="form-row">
        <input placeholder="Product name" value={name} onChange={(e) => setName(e.target.value)} required />
        <input placeholder="Barcode" value={barcode} onChange={(e) => setBarcode(e.target.value)} />
        <input placeholder="SKU" value={sku} onChange={(e) => setSku(e.target.value)} />
        <select value={categoryId} onChange={(e) => setCategoryId(e.target.value)}>
          <option value="">No category</option>
          {categories.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
        </select>
        <input
          placeholder="Stock at this branch" type="number" value={quantity} disabled={!branchSelected}
          onChange={(e) => setQuantity(e.target.value)}
        />
        <MoneyInput placeholder="Base Price" value={basePrice} onChange={(v) => setBasePrice(v)} />
        <MoneyInput placeholder="Cost price / Piece" value={costPrice} onChange={(v) => setCostPrice(v)} />
        <input placeholder="Warn me at (Pieces)" type="number" step="any" min="0" value={reorderLevel} onChange={(e) => setReorderLevel(e.target.value)} />
      </div>
      <p className="modal-hint">
        "Warn me at" is the stock level, in Pieces, at or under which each branch is listed on the Low Stock page. Leave it empty for no warning; 0 means warn only when it runs out.
      </p>
      <p className="modal-hint">
        Cost price is what one Piece costs you. It is used for profit figures until purchase orders give a real average cost.
      </p>
      <p className="modal-hint">
        {branchSelected
          ? 'Stock Qty here sets the stock of the branch you are working in (other branches are unchanged). Use Add Stock or Stock Transfers for tracked changes.'
          : 'You are viewing all branches, so stock cannot be edited here. Select a branch to change its stock.'}
      </p>
      <div className="modal-actions">
        <button type="button" className="small-btn secondary" onClick={onCancel}>Cancel</button>
        <button type="submit" className="small-btn" disabled={saving}>{saving ? 'Saving…' : 'Save Changes'}</button>
      </div>
    </form>
  );
}
