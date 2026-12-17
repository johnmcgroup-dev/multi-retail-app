import { useState } from 'react';
import { changePassword, hasRecoveryCode, regenerateRecoveryCode } from '../../db/users';
import PasswordField from './PasswordField';
import RecoveryCodeDisplay from './RecoveryCodeDisplay';

// "Account": change your own password, and (Super Admin) renew the recovery code.
export default function AccountModal({ user, onClose }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);

  const isSuper = user.role === 'super_admin';
  const [recoveryPassword, setRecoveryPassword] = useState('');
  const [recoveryError, setRecoveryError] = useState('');
  const [newCode, setNewCode] = useState(null);

  async function handleChange(e) {
    e.preventDefault();
    setError(''); setMessage('');
    if (next !== confirm) { setError('The two new passwords do not match.'); return; }
    setBusy(true);
    try {
      await changePassword({ currentPassword: current, newPassword: next });
      setMessage('Password changed. You have been logged out of any other devices.');
      setCurrent(''); setNext(''); setConfirm('');
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }

  async function handleRegenerate(e) {
    e.preventDefault();
    setRecoveryError('');
    try {
      setNewCode(await regenerateRecoveryCode({ currentPassword: recoveryPassword }));
      setRecoveryPassword('');
    } catch (err) {
      setRecoveryError(err.message);
    }
  }

  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal account-modal" onClick={(e) => e.stopPropagation()}>
        {newCode ? (
          <RecoveryCodeDisplay code={newCode} title="Your new recovery code" intro="The old code no longer works. Keep this one safe - it will not be shown again." continueLabel="Done" onContinue={() => { setNewCode(null); onClose(); }} />
        ) : (
          <>
            <h3>Account</h3>
            <p className="modal-hint">{user.name} · {user.email}</p>

            <form onSubmit={handleChange}>
              <h4>Change password</h4>
              <PasswordField label="Current password" value={current} onChange={setCurrent} />
              <PasswordField label="New password" value={next} onChange={setNext} who={{ email: user.email, name: user.name }} showRules autoComplete="new-password" />
              <PasswordField label="Confirm new password" value={confirm} onChange={setConfirm} autoComplete="new-password" />
              {error && <p className="modal-error">{error}</p>}
              {message && <p className="saved-msg">{message}</p>}
              <button type="submit" className="small-btn" disabled={busy}>{busy ? 'Saving…' : 'Change password'}</button>
            </form>

            {isSuper && (
              <form onSubmit={handleRegenerate} style={{ marginTop: '1.2rem' }}>
                <h4>Recovery code</h4>
                <p className="modal-hint">
                  {hasRecoveryCode()
                    ? 'You have a recovery code. Making a new one cancels the old one.'
                    : 'You do not have a recovery code yet. Without one, a forgotten password cannot be recovered. Make one now.'}
                </p>
                <PasswordField label="Your password" value={recoveryPassword} onChange={setRecoveryPassword} />
                {recoveryError && <p className="modal-error">{recoveryError}</p>}
                <button type="submit" className="small-btn secondary">Make a new recovery code</button>
              </form>
            )}

            <div className="modal-actions"><button type="button" className="small-btn secondary" onClick={onClose}>Close</button></div>
          </>
        )}
      </div>
    </div>
  );
}
