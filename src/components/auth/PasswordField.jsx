import { useState } from 'react';
import { validatePassword } from '../../db/passwords';

// A password box with Show/Hide. With `showRules`, it checks the password as it is
// typed (length, common passwords, name/email) so mistakes are caught before sending.
export default function PasswordField({ label, value, onChange, who = {}, showRules = false, autoComplete = 'current-password', required = true }) {
  const [shown, setShown] = useState(false);
  const problem = showRules && value ? validatePassword(value, who) : null;
  return (
    <div className="password-field">
      <label className="modal-label">{label}</label>
      <div className="password-input-row">
        <input
          className="modal-input" type={shown ? 'text' : 'password'} value={value}
          onChange={(e) => onChange(e.target.value)} autoComplete={autoComplete} required={required}
        />
        <button type="button" className="link-btn" onClick={() => setShown((s) => !s)}>{shown ? 'Hide' : 'Show'}</button>
      </div>
      {showRules && (
        value
          ? (problem ? <p className="modal-error pw-hint">{problem}</p> : <p className="saved-msg pw-hint">Looks good.</p>)
          : <p className="modal-hint pw-hint">At least 8 characters. Avoid common passwords, your name and your email.</p>
      )}
    </div>
  );
}
