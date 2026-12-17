import { useEffect, useState } from 'react';
import { listSales } from '../../db/sales';
import { getCompanySettings } from '../../db/companySettings';
import { getCurrentBranchId, getCurrentUser, canAccessPage } from '../../db/session';
import { formatMoney } from '../../db/currency';
import Invoice from './Invoice';
import ReturnDialog from './ReturnDialog';

export default function SalesHistoryPage() {
  const [sales, setSales] = useState([]);
  const [openSaleId, setOpenSaleId] = useState(null);
  const [returnSaleId, setReturnSaleId] = useState(null);
  const canReturn = canAccessPage(getCurrentUser()?.role, 'returns');
  const currencyCode = getCompanySettings().currency_code;
  const showBranch = !getCurrentBranchId(); // viewing all branches

  useEffect(() => {
    setSales(listSales());
  }, []);

  if (openSaleId) {
    return <Invoice saleId={openSaleId} onBack={() => setOpenSaleId(null)} />;
  }

  return (
    <div>
      <header>
        <h1>Sales History</h1>
        <p className="subtitle">Click a sale to view and print its invoice.</p>
      </header>

      {sales.length === 0 ? (
        <p className="empty-state">No completed sales yet.</p>
      ) : (
        <table className="product-table">
          <thead>
            <tr>
              <th>Invoice #</th>
              <th>Date</th>
              {showBranch && <th>Branch</th>}
              <th>Customer</th>
              <th>Served by</th>
              <th>Total</th>
              <th>Status</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {sales.map((s) => (
              <tr key={s.id}>
                <td>{s.id.slice(-8).toUpperCase()}</td>
                <td>{new Date(s.created_at).toLocaleString()}</td>
                {showBranch && <td>{s.branch_name || '—'}</td>}
                <td>{s.customer_name || 'Walk-in'}</td>
                <td>{s.served_by_name || '—'}</td>
                <td>{formatMoney(s.total, currencyCode)}</td>
                <td>
                  {s.sold_qty > 0 && s.returned_qty >= s.sold_qty
                    ? <span className="setup-badge">Cancelled - all returned</span>
                    : s.returned_qty > 0
                      ? <span className="setup-badge">Part returned ({formatMoney(s.returned_value, currencyCode)})</span>
                      : '—'}
                </td>
                <td className="cart-row-actions">
                  <button className="link-btn name-link" onClick={() => setOpenSaleId(s.id)}>
                    View Invoice
                  </button>
                  {canReturn && !(s.sold_qty > 0 && s.returned_qty >= s.sold_qty) && (
                    <button className="link-btn" onClick={() => setReturnSaleId(s.id)}>Return items</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      {returnSaleId && (
        <ReturnDialog
          saleId={returnSaleId}
          onClose={() => setReturnSaleId(null)}
          onDone={() => { setReturnSaleId(null); setSales(listSales()); }}
        />
      )}
    </div>
  );
}
