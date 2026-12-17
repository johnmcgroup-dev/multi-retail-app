import { useState } from 'react';
import { resetSuperAdminWithRecoveryCode } from '../../db/users';
import PasswordField from './PasswordField';
import RecoveryCodeDisplay from './RecoveryCodeDisplay';

// The Super Admin's way back in after forgetting the password.
export default function RecoveryScreen({ onBack, onDone }) {
  const [email, setEmail] = useState('');
  const [recoveryCode, setRecoveryCode] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [newCode, setNewCode] = useState(null);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (password !== confirm) { setError('The two passwords do not match.'); return; }
    setSaving(true);
    try {
      const result = await resetSuperAdminWithRecoveryCode({ email, recoveryCode, newPassword: password });
      setNewCode(result.recoveryCode);
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  if (newCode) {
    return (
      <div className="auth-screen">
        <div className="auth-card">
          <RecoveryCodeDisplay
            code={newCode}
            title="Password reset - here is your NEW recovery code"
            intro="Your password has been changed. The code you just used no longer works; keep this new one safe instead. It will not be shown again."
            continueLabel="Go to log in"
            onContinue={onDone}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="auth-screen">
      <div className="auth-card">
        <h1>Super Admin recovery</h1>
        <p className="subtitle">Use the recovery code you saved when the Super Admin account was created.</p>
        <form onSubmit={handleSubmit} className="auth-form">
          <label className="modal-label">Super Admin email</label>
          <input type="email" className="modal-input" value={email} onChange={(e) => setEmail(e.target.value)} required />
          <label className="modal-label">Recovery code</label>
          <input className="modal-input" placeholder="XXXX-XXXX-XXXX-XXXX" value={recoveryCode} onChange={(e) => setRecoveryCode(e.target.value)} required />
          <PasswordField label="New password" value={password} onChange={setPassword} who={{ email }} showRules autoComplete="new-password" />
          <PasswordField label="Confirm new password" value={confirm} onChange={setConfirm} autoComplete="new-password" />
          {error && <p className="modal-error">{error}</p>}
          <button type="submit" className="small-btn" disabled={saving}>{saving ? 'Checking…' : 'Reset password'}</button>
        </form>
        <p className="modal-hint"><button type="button" className="link-btn" onClick={onBack}>Back to log in</button></p>
      </div>
    </div>
  );
}
