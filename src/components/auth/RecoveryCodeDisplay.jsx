import { useState } from 'react';

// Shows a recovery code ONCE and makes the person confirm they have kept it.
// Only a fingerprint of it is stored, so it cannot be shown again.
export default function RecoveryCodeDisplay({ code, title = 'Your recovery code', intro, onContinue, continueLabel = 'Continue' }) {
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState(false);

  async function copy() {
    try { await navigator.clipboard.writeText(code); setCopied(true); } catch { /* the code is on screen to copy by hand */ }
  }

  return (
    <div>
      <h2>{title}</h2>
      <p className="subtitle">
        {intro || 'This is the ONLY way back into the Super Admin account if you forget the password, because there is no email to reset it by. Write it down or store it somewhere safe. It will not be shown again.'}
      </p>
      <div className="recovery-code">{code}</div>
      <p>
        <button type="button" className="small-btn secondary" onClick={copy}>{copied ? 'Copied' : 'Copy'}</button>
        {' '}
        <button type="button" className="small-btn secondary" onClick={() => window.print()}>Print</button>
      </p>
      <label className="outstanding-toggle">
        <input type="checkbox" checked={saved} onChange={(e) => setSaved(e.target.checked)} />{' '}
        I have saved this code somewhere safe.
      </label>
      <button type="button" className="small-btn" style={{ marginTop: '0.8rem' }} disabled={!saved} onClick={onContinue}>{continueLabel}</button>
    </div>
  );
}
