import { useEffect, useState } from 'react';
import { createBackup, inspectBackup, restoreBackup } from '../../db/backup';
import {
  getLastBackupAt, setLastBackupAt, downloadBytes, storagePersisted, requestPersistentStorage, isBackupOverdue,
} from './backupStatus';

const size = (n) => (n > 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);
const when = (iso) => (iso ? new Date(iso).toLocaleString() : 'never');

export default function BackupPage() {
  const [lastBackup, setLast] = useState(getLastBackupAt());
  const [message, setMessage] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState(null);       // { name, bytes, info }
  const [confirmText, setConfirmText] = useState('');
  const [persisted, setPersisted] = useState(null);

  useEffect(() => { storagePersisted().then(setPersisted); }, []);

  async function handleBackup() {
    setError(''); setMessage(''); setBusy(true);
    try {
      const backup = await createBackup();
      downloadBytes(backup.bytes, backup.filename);
      setLastBackupAt(backup.createdAt);
      setLast(backup.createdAt);
      setMessage(`Saved ${backup.filename} (${size(backup.bytes.length)}, ${backup.pictureCount} picture${backup.pictureCount === 1 ? '' : 's'}). Move it somewhere safe, ideally off this computer.`);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handlePick(e) {
    const file = e.target.files?.[0];
    e.target.value = '';
    setError(''); setMessage(''); setPicked(null); setConfirmText('');
    if (!file) return;
    setBusy(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer());
      const info = await inspectBackup(bytes);
      setPicked({ name: file.name, bytes, info });
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRestore() {
    setError(''); setMessage(''); setBusy(true);
    try {
      // First, a copy of what is here right now, so nothing can be lost by restoring.
      const safety = await createBackup();
      downloadBytes(safety.bytes, safety.filename.replace('.stockbackup', '-BEFORE-RESTORE.stockbackup'));
      await restoreBackup(picked.bytes);
      setPicked(null);
      setMessage('Restored. The app will reload in a moment - log in with an account that exists in the backup.');
      setTimeout(() => window.location.reload(), 2500);
    } catch (err) {
      setError(err.message);
      setBusy(false);
    }
  }

  async function handleProtect() {
    setPersisted(await requestPersistentStorage());
  }

  const info = picked?.info;

  return (
    <div>
      <header>
        <h1>Backup &amp; Restore</h1>
        <p className="subtitle">
          All your data - every business, account, product, sale and picture - is stored in this browser on this computer.
          If the browser's data is cleared or the computer is lost, it is gone. A backup file is the only copy that can bring it back.
        </p>
      </header>

      <div className="product-form">
        <h3>Back up everything</h3>
        <p className={isBackupOverdue(lastBackup) ? 'balance-owing' : 'balance-clear'}>
          Last backup made here: <strong>{when(lastBackup)}</strong>
          {isBackupOverdue(lastBackup) && ' - a new one is due.'}
        </p>
        <button className="small-btn" disabled={busy} onClick={handleBackup}>{busy ? 'Working…' : 'Download a backup'}</button>
        <p className="modal-hint">
          The file contains every business's data and all password fingerprints, and it is <strong>not encrypted</strong>.
          Keep it somewhere private, and do not email it or share it.
        </p>
      </div>

      <div className="product-form" style={{ marginTop: '1rem' }}>
        <h3>Keep the browser from cleaning up your data</h3>
        <p className="modal-hint">
          When a computer runs low on space, a browser can delete a site's stored data. Asking it to treat this data as important makes that far less likely.
          This does not replace backups.
        </p>
        <p>
          Status: <strong>{persisted === null ? 'checking…' : persisted ? 'protected' : 'not protected'}</strong>{' '}
          {persisted === false && <button className="small-btn secondary" onClick={handleProtect}>Ask the browser to protect it</button>}
        </p>
      </div>

      <div className="product-form" style={{ marginTop: '1rem' }}>
        <h3>Restore from a backup</h3>
        <p className="modal-hint">
          Restoring <strong>replaces everything</strong> here with the contents of the backup file, and everyone is logged out.
          Anything done since that backup was made is lost. A backup from an older version of the app is upgraded automatically.
          Your current data is saved to a file first, as a safety copy.
        </p>
        <input type="file" accept=".stockbackup" onChange={handlePick} disabled={busy} />

        {info && !info.ok && (
          <div className="credit-block">
            <p className="modal-error"><strong>This file cannot be restored:</strong></p>
            {info.problems.map((p) => <p key={p} className="modal-error">{p}</p>)}
          </div>
        )}

        {info?.ok && (
          <div style={{ marginTop: '0.8rem' }}>
            <table className="variety-table">
              <tbody>
                <tr><td>File</td><td>{picked.name} ({size(info.summary.sizeBytes)})</td></tr>
                <tr><td>Made</td><td>{when(info.summary.createdAt)} by {info.summary.createdBy || 'unknown'}</td></tr>
                <tr><td>Businesses</td><td>{info.summary.businesses}</td></tr>
                <tr><td>Accounts</td><td>{info.summary.users}</td></tr>
                <tr><td>Products</td><td>{info.summary.products}</td></tr>
                <tr><td>Sales</td><td>{info.summary.sales}</td></tr>
                <tr><td>Pictures</td><td>{info.summary.pictures}</td></tr>
              </tbody>
            </table>
            <label className="modal-label">Type RESTORE to confirm you want to replace everything with this backup</label>
            <input className="modal-input" value={confirmText} onChange={(e) => setConfirmText(e.target.value)} placeholder="RESTORE" />
            <button
              className="small-btn" style={{ marginTop: '0.6rem' }}
              disabled={busy || confirmText.trim() !== 'RESTORE'} onClick={handleRestore}
            >
              {busy ? 'Restoring…' : 'Restore this backup'}
            </button>
          </div>
        )}
      </div>

      {error && <p className="modal-error">{error}</p>}
      {message && <p className="saved-msg">{message}</p>}
    </div>
  );
}
