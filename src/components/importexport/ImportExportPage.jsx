import { useMemo, useState } from 'react';
import { exportProductsCsv, productTemplateCsv, planProductImport, applyProductImport } from '../../db/productImport';
import { downloadBytes } from '../backup/backupStatus';
import { getCurrentBranchId } from '../../db/session';

const MAX_SHOWN = 50;

export default function ImportExportPage({ onChanged }) {
  const [text, setText] = useState(null);
  const [fileName, setFileName] = useState('');
  const [updateExisting, setUpdateExisting] = useState(false);
  const [setStock, setSetStock] = useState(false);
  const [version, setVersion] = useState(0);
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  const branchSelected = !!getCurrentBranchId();
  // Checked as soon as a file is chosen or an option changes - nothing is written yet.
  const plan = useMemo(
    () => (text === null ? null : planProductImport(text, { updateExisting, setStock })),
    [text, updateExisting, setStock, version]
  );

  const today = new Date().toISOString().slice(0, 10);

  function handleExport() {
    setError(''); setMessage('');
    try {
      downloadBytes(exportProductsCsv(), `products-${today}.csv`, 'text/csv;charset=utf-8');
    } catch (err) { setError(err.message); }
  }

  function handleTemplate() {
    setError(''); setMessage('');
    try {
      downloadBytes(productTemplateCsv(), 'products-template.csv', 'text/csv;charset=utf-8');
    } catch (err) { setError(err.message); }
  }

  async function handlePick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    setError(''); setMessage('');
    if (!file) return;
    try {
      setText(await file.text());
      setFileName(file.name);
    } catch (err) { setError(err.message); }
  }

  async function handleImport() {
    setError(''); setMessage(''); setBusy(true);
    try {
      const r = await applyProductImport(text, { updateExisting, setStock });
      const parts = [`${r.created} added`];
      if (r.updated) parts.push(`${r.updated} updated`);
      if (r.skipped) parts.push(`${r.skipped} left alone`);
      setMessage(`Imported: ${parts.join(', ')}.${r.newCategories.length ? ` New categories: ${r.newCategories.join(', ')}.` : ''}`);
      setText(null); setFileName('');
      setVersion((v) => v + 1);
      onChanged?.();
    } catch (err) {
      setError(err.message);
      setVersion((v) => v + 1); // show the problems the file really has now
    } finally {
      setBusy(false);
    }
  }

  return (
    <div>
      <header>
        <h1>Import / Export Products</h1>
        <p className="subtitle">
          Move your product list in and out as a spreadsheet file (CSV), which Excel and Google Sheets open and save.
        </p>
      </header>

      <div className="product-form">
        <h3>Export</h3>
        <p className="modal-hint">
          Every product with its barcode, SKU, category, cost, prices, low-stock level and the size and price of each unit.
          {branchSelected
            ? ' The Stock column is the stock at the branch you are working in.'
            : ' You are viewing all branches, so the Stock column is left empty; pick one branch to include its stock.'}
          {' '}The file includes cost prices, so keep it private.
        </p>
        <button className="small-btn" onClick={handleExport}>Download all products (CSV)</button>{' '}
        <button className="small-btn secondary" onClick={handleTemplate}>Download a blank template</button>
      </div>

      <div className="product-form" style={{ marginTop: '1rem' }}>
        <h3>Import</h3>
        <p className="modal-hint">
          Start from an export or the blank template. Products are matched by <strong>Product ID</strong>, then <strong>Barcode</strong>, then <strong>SKU</strong>;
          anything that matches no existing product is added as new. Leave the Product ID empty for new products.
          In Excel, format the Barcode and SKU columns as <strong>Text</strong> first, or Excel removes leading zeros, and save as <strong>CSV</strong>.
        </p>
        <input type="file" accept=".csv,text/csv,text/plain" onChange={handlePick} disabled={busy} />
        {fileName && <p className="modal-hint">File: {fileName}</p>}

        {plan && (
          <div style={{ marginTop: '0.8rem' }}>
            <label className="outstanding-toggle">
              <input type="checkbox" checked={updateExisting} onChange={(e) => setUpdateExisting(e.target.checked)} />{' '}
              Also update products that already exist (only the cells you filled in are changed; empty cells change nothing)
            </label>
            <label className="outstanding-toggle">
              <input type="checkbox" checked={setStock} disabled={!updateExisting || !branchSelected} onChange={(e) => setSetStock(e.target.checked)} />{' '}
              Also set stock for existing products (replaces their current stock at this branch)
            </label>

            {plan.errors.length > 0 ? (
              <div className="credit-block">
                <p className="modal-error">
                  <strong>This file cannot be imported yet.</strong> Nothing has been changed. Fix these problems in the file, then choose it again:
                </p>
                {plan.errors.slice(0, MAX_SHOWN).map((e, i) => <p key={i} className="modal-error">{e.message}</p>)}
                {plan.errors.length > MAX_SHOWN && <p className="modal-hint">…and {plan.errors.length - MAX_SHOWN} more.</p>}
              </div>
            ) : (
              <div className="credit-block">
                <p><strong>{plan.summary.create}</strong> new product{plan.summary.create === 1 ? '' : 's'} will be added.</p>
                {updateExisting && <p><strong>{plan.summary.update}</strong> existing product{plan.summary.update === 1 ? '' : 's'} will be updated.</p>}
                {plan.summary.skip > 0 && <p><strong>{plan.summary.skip}</strong> existing product{plan.summary.skip === 1 ? ' is' : 's are'} left alone.</p>}
                {plan.summary.newCategories.length > 0 && <p>New categories: {plan.summary.newCategories.join(', ')}.</p>}
              </div>
            )}

            {plan.warnings.map((w, i) => <p key={i} className="modal-hint">{w}</p>)}

            <button className="small-btn" style={{ marginTop: '0.6rem' }} disabled={busy || !plan.canApply} onClick={handleImport}>
              {busy ? 'Importing…' : `Import ${plan.summary.create + plan.summary.update} product${plan.summary.create + plan.summary.update === 1 ? '' : 's'}`}
            </button>
            {plan.errors.length === 0 && !plan.canApply && <p className="modal-hint">There is nothing to import: every product in the file already exists.</p>}
          </div>
        )}
      </div>

      {error && <p className="modal-error">{error}</p>}
      {message && <p className="saved-msg">{message}</p>}
    </div>
  );
}
