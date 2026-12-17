import { useState } from 'react';
import { listReturnableLines, previewReturn, processReturn } from '../../db/returns';
import { getSale } from '../../db/sales';
import { getCompanySettings } from '../../db/companySettings';
import { formatMoney } from '../../db/currency';

// Take goods back from a sale: choose how many of each line, whether it goes back
// on the shelf, and see exactly what will happen BEFORE confirming. "Cancel whole
// sale" is simply returning everything that is left.
export default function ReturnDialog({ saleId, onClose, onDone }) {
  const sale = getSale(saleId);
  const money = (n) => formatMoney(n, getCompanySettings().currency_code);
  const lines = listReturnableLines(saleId);

  const [qty, setQty] = useState({});
  const [restock, setRestock] = useState({});
  const [reason, setReason] = useState('');
  const [method, setMethod] = useState('cash');
  const [applyToBalance, setApplyToBalance] = useState(true);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);

  if (!sale) return null;

  const chosen = lines.map((l) => ({ saleItemId: l.id, quantity: Number(qty[l.id]) || 0, restock: restock[l.id] !== false }));
  const anyChosen = chosen.some((c) => c.quantity > 0);
  let preview = null;
  let previewProblem = '';
  if (anyChosen) {
    try { preview = previewReturn({ saleId, lines: chosen, applyToBalance }); } catch (err) { previewProblem = err.message; }
  }
  const nothingLeft = lines.every((l) => l.remaining_quantity <= 0);

  function returnEverything() {
    setQty(Object.fromEntries(lines.map((l) => [l.id, l.remaining_quantity])));
    setRestock({});
    if (!reason) setReason('Sale cancelled');
  }

  async function handleConfirm() {
    setError('');
    setBusy(true);
    try {
      setResult(await processReturn({ saleId, lines: chosen, reason, refundMethod: method, applyToBalance }));
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  if (result) {
    return (
      <div className="modal-backdrop">
        <div className="modal return-dialog">
          <h3>Return {result.returnNumber} recorded</h3>
          <p>Value of goods returned: <strong>{money(result.refundTotal)}</strong></p>
          {result.toBalance > 0 && <p>Taken off what the customer owed: <strong>{money(result.toBalance)}</strong></p>}
          {result.moneyBack > 0 && <p>Pay back to the customer: <strong>{money(result.moneyBack)}</strong> ({method.replace('_', ' ')})</p>}
          {result.pointsRestored > 0 && <p>Loyalty points given back: <strong>{result.pointsRestored}</strong></p>}
          {result.pointsReversed > 0 && <p>Loyalty points taken back: <strong>{result.pointsReversed}</strong></p>}
          <div className="modal-actions"><button className="small-btn" onClick={onDone}>Done</button></div>
        </div>
      </div>
    );
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal return-dialog" onClick={(e) => e.stopPropagation()}>
        <h3>Return items - invoice {sale.id.slice(-8).toUpperCase()}</h3>
        <p className="modal-hint">
          Customer: {sale.customer_name || 'Walk-in'}. Money the customer paid towards an EARLIER balance in this sale is a real payment and is not refunded here.
        </p>

        {nothingLeft ? (
          <p className="empty-state">Everything in this sale has already been returned.</p>
        ) : (
          <>
            <table className="variety-table">
              <thead><tr><th>Item</th><th>Price</th><th>Sold</th><th>Already returned</th><th>Return now</th><th>Back in stock</th></tr></thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.id}>
                    <td>{l.product_name} ({l.variety_name})</td>
                    <td>{money(l.unit_price)}</td>
                    <td>{l.quantity}</td>
                    <td>{l.returned_quantity}</td>
                    <td>
                      <input
                        type="number" min="0" max={l.remaining_quantity} step="any" style={{ width: '5rem' }}
                        disabled={l.remaining_quantity <= 0}
                        value={qty[l.id] ?? ''} onChange={(e) => setQty({ ...qty, [l.id]: e.target.value })}
                      />
                    </td>
                    <td>
                      <input
                        type="checkbox" checked={restock[l.id] !== false} disabled={l.remaining_quantity <= 0}
                        onChange={(e) => setRestock({ ...restock, [l.id]: e.target.checked })}
                        title="Untick if the goods are damaged and cannot be sold again"
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            <p><button type="button" className="link-btn name-link" onClick={returnEverything}>Cancel the whole sale (return everything left)</button></p>

            <label className="modal-label">Reason</label>
            <input className="modal-input" maxLength={200} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Wrong size, damaged, customer changed mind" />

            {preview?.customer && preview.customer.balance > 0 && (
              <label className="outstanding-toggle">
                <input type="checkbox" checked={applyToBalance} onChange={(e) => setApplyToBalance(e.target.checked)} />{' '}
                Take it off what {preview.customer.name} owes first ({money(preview.customer.balance)})
              </label>
            )}

            {previewProblem && <p className="modal-error">{previewProblem}</p>}
            {preview && (
              <div className="credit-block">
                <p>Value of goods returned: <strong>{money(preview.refundTotal)}</strong></p>
                {preview.toBalance > 0 && <p>Taken off what they owe: <strong>{money(preview.toBalance)}</strong></p>}
                {preview.moneyBack > 0 && (
                  <p>
                    Pay back: <strong>{money(preview.moneyBack)}</strong> by{' '}
                    <select value={method} onChange={(e) => setMethod(e.target.value)}>
                      <option value="cash">Cash</option>
                      <option value="bank_transfer">Bank transfer</option>
                      <option value="card">Card</option>
                    </select>
                  </p>
                )}
                {preview.pointsRestored > 0 && <p>Loyalty points given back: <strong>{preview.pointsRestored}</strong></p>}
                {preview.pointsReversed > 0 && <p>Loyalty points taken back: <strong>{preview.pointsReversed}</strong></p>}
              </div>
            )}
          </>
        )}

        {error && <p className="modal-error">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="small-btn secondary" onClick={onClose}>Close</button>
          {!nothingLeft && (
            <button type="button" className="small-btn" disabled={busy || !preview || !reason.trim()} onClick={handleConfirm}>
              {busy ? 'Saving…' : 'Confirm return'}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
