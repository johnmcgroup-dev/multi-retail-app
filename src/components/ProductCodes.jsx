import { useState } from 'react';
import { listProductCodes, addProductCode, removeProductCode } from '../db/codes';
import { listVarietiesForProduct, PIECE_NAME } from '../db/varieties';
import CameraScanner from './scanner/CameraScanner';

// Extra barcodes / QR codes for one product. A code can stand for a particular
// unit (the barcode printed on a Carton adds a Carton when scanned). Scan the
// code straight into the box with a scanner, or fill it in with the phone camera.
export default function ProductCodes({ product }) {
  const [tick, setTick] = useState(0);
  const [code, setCode] = useState('');
  const [varietyId, setVarietyId] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [cameraOpen, setCameraOpen] = useState(false);

  const codes = listProductCodes(product.id);
  const units = listVarietiesForProduct(product.id).filter((v) => v.qty > 0 && v.name !== PIECE_NAME);

  async function attempt(fn, done) {
    setError(''); setMessage('');
    try { await fn(); setMessage(done); setTick(tick + 1); } catch (err) { setError(err.message); }
  }

  function handleAdd(e) {
    e.preventDefault(); // a scanner ends with Enter, which submits this form and adds the code
    attempt(async () => {
      await addProductCode({ productId: product.id, code, varietyId: varietyId || null });
      setCode('');
    }, `Code added.`);
  }

  return (
    <div className="variety-editor">
      <h3>Barcodes &amp; QR Codes</h3>
      <p className="modal-hint">
        Main barcode: <strong>{product.barcode || '—'}</strong> · SKU: <strong>{product.sku || '—'}</strong> (change these with Edit Product).
        Add more below: a second manufacturer's barcode, or the barcode on a carton so scanning it adds a carton.
        Every code must be different from every other product's code.
      </p>

      {codes.length > 0 && (
        <table className="variety-table">
          <thead><tr><th>Code</th><th>Scanning it adds</th><th></th></tr></thead>
          <tbody>
            {codes.map((c) => (
              <tr key={c.id}>
                <td>{c.code}</td>
                <td>{c.unit_name ? `1 ${c.unit_name} (= ${c.unit_qty} pcs)` : '1 Piece'}</td>
                <td><button className="link-btn danger" onClick={() => attempt(() => removeProductCode(c.id), 'Code removed.')}>Remove</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <form onSubmit={handleAdd} className="form-row" style={{ marginTop: '0.7rem' }}>
        <input placeholder="Scan or type a code" value={code} onChange={(e) => setCode(e.target.value)} required />
        <select value={varietyId} onChange={(e) => setVarietyId(e.target.value)}>
          <option value="">1 Piece (single item)</option>
          {units.map((v) => <option key={v.id} value={v.id}>1 {v.name} (= {v.qty} pcs)</option>)}
        </select>
        <button type="button" className="small-btn secondary" onClick={() => setCameraOpen(true)}>Scan with camera</button>
        <button type="submit">Add code</button>
      </form>
      {error && <p className="modal-error">{error}</p>}
      {message && <p className="saved-msg">{message}</p>}

      {cameraOpen && (
        <CameraScanner
          continuous={false}
          title="Scan the code to add"
          onCode={(scanned) => setCode(scanned)}
          onClose={() => setCameraOpen(false)}
        />
      )}
    </div>
  );
}
