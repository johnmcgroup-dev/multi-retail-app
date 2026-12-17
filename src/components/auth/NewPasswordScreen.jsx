import { useState } from 'react';
import { setInitialPassword, completePasswordChange } from '../../db/users';
import PasswordField from './PasswordField';

// Two cases where someone must choose a password before they can go in:
//  - 'set':  an account made before passwords existed has none yet.
//  - 'temp': an Owner/Admin reset the password and gave a temporary one.
export default function NewPasswordScreen({ mode, email, currentPassword, onDone, onBack }) {
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if (password !== confirm) { setError('The two passwords do not match.'); return; }
    setSaving(true);
    try {
      if (mode === 'set') await setInitialPassword({ email, newPassword: password });
      else await completePasswordChange({ email, currentPassword, newPassword: password });
      onDone();
    } catch (err) {
      setError(err.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="auth-screen">
      <div className="auth-card">
        <h1>{mode === 'set' ? 'Create your password' : 'Choose a new password'}</h1>
        <p className="subtitle">
          {mode === 'set'
            ? `The account ${email} was created before passwords were introduced, so it has none yet. Choose one now - you will use it every time you log in.`
            : 'Your password was reset by an Owner or Admin. Choose your own new password to continue.'}
        </p>
        <form onSubmit={handleSubmit} className="auth-form">
          <PasswordField label="New password" value={password} onChange={setPassword} who={{ email }} showRules autoComplete="new-password" />
          <PasswordField label="Confirm new password" value={confirm} onChange={setConfirm} autoComplete="new-password" />
          {error && <p className="modal-error">{error}</p>}
          <button type="submit" className="small-btn" disabled={saving}>{saving ? 'Saving…' : 'Save and continue'}</button>
        </form>
        <p className="modal-hint"><button type="button" className="link-btn" onClick={onBack}>Back to log in</button></p>
      </div>
    </div>
  );
}
