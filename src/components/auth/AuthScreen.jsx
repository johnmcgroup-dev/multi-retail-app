import { useState } from 'react';
import {
  loginByEmail, signUpAsNewTenantOwner, joinWithInviteCode, hasUnclaimedLegacyData, resendVerificationCode,
} from '../../db/users';
import VerifyEmailScreen from './VerifyEmailScreen';
import NewPasswordScreen from './NewPasswordScreen';
import RecoveryScreen from './RecoveryScreen';
import PasswordField from './PasswordField';
import { APP_NAME } from '../../brand';

const MODES = [
  { key: 'login', label: 'Log In' },
  { key: 'signup', label: 'Sign Up (New Business)' },
  { key: 'join', label: 'Join with Invite Code' },
];

export default function AuthScreen({ onDone, notice = '' }) {
  const [mode, setMode] = useState('login');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [pending, setPending] = useState(null);      // { email, devCode } while waiting for email verification
  const [newPassword, setNewPassword] = useState(null); // { mode, email, currentPassword } when a password must be chosen
  const [recovering, setRecovering] = useState(false);

  const [email, setEmail] = useState('');
  const [name, setName] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [tenantName, setTenantName] = useState('');
  const [code, setCode] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    setError('');
    if ((mode === 'signup' || mode === 'join') && password !== confirm) {
      setError('The two passwords do not match.');
      return;
    }
    setSaving(true);
    try {
      if (mode === 'login') {
        await loginByEmail(email, password);
        onDone();
      } else if (mode === 'signup') {
        const r = await signUpAsNewTenantOwner({ tenantName, name, email, password });
        setPending({ email, devCode: r.devCode });
      } else if (mode === 'join') {
        const r = await joinWithInviteCode({ code, name, email, password });
        setPending({ email, devCode: r.devCode });
      }
    } catch (err) {
      if (err.code === 'EMAIL_NOT_VERIFIED') {
        // The password was right but the email was never confirmed: send a fresh code.
        setPending({ email, devCode: await resendVerificationCode(email) });
      } else if (err.code === 'PASSWORD_NOT_SET') {
        setNewPassword({ mode: 'set', email });
      } else if (err.code === 'PASSWORD_CHANGE_REQUIRED') {
        setNewPassword({ mode: 'temp', email, currentPassword: password });
      } else {
        setError(err.message);
      }
    } finally {
      setSaving(false);
    }
  }

  function switchMode(next) {
    setMode(next);
    setError('');
    setPassword('');
    setConfirm('');
  }

  if (pending) {
    return <VerifyEmailScreen email={pending.email} devCode={pending.devCode} onVerified={onDone} onBack={() => setPending(null)} />;
  }
  if (newPassword) {
    return (
      <NewPasswordScreen
        mode={newPassword.mode} email={newPassword.email} currentPassword={newPassword.currentPassword}
        onDone={onDone} onBack={() => { setNewPassword(null); setPassword(''); }}
      />
    );
  }
  if (recovering) {
    return <RecoveryScreen onBack={() => setRecovering(false)} onDone={() => { setRecovering(false); setMode('login'); }} />;
  }

  return (
    <div className="auth-screen">
      <div className="auth-card">
        <h1>{APP_NAME}</h1>
        {notice && <p className="modal-hint legacy-data-notice">{notice}</p>}

        <div className="auth-mode-tabs">
          {MODES.map((m) => (
            <button key={m.key} type="button" className={mode === m.key ? 'nav-btn active' : 'nav-btn'} onClick={() => switchMode(m.key)}>
              {m.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="auth-form">
          {mode === 'login' && (
            <>
              <label className="modal-label">Email</label>
              <input type="email" className="modal-input" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" />
              <PasswordField label="Password" value={password} onChange={setPassword} />
              <p className="modal-hint">
                Forgot your password? Staff: ask your Owner or Admin to reset it for you. Owners: ask the Super Admin.{' '}
                <button type="button" className="link-btn name-link" onClick={() => setRecovering(true)}>I am the Super Admin</button>
              </p>
              <p className="modal-hint">
                Accounts created before passwords existed: enter your email and any password - you will be asked to create one.
              </p>
            </>
          )}

          {mode === 'signup' && (
            <>
              <p className="modal-hint">
                Signing up without an invite code creates a brand new business (tenant), with you as Owner.
                You will be asked to verify your email address before you can log in.
              </p>
              {hasUnclaimedLegacyData() && (
                <p className="modal-hint legacy-data-notice">
                  Existing products, sales, customers, and expenses from earlier testing were found.
                  The first person to sign up will automatically become the Owner of that existing
                  data, instead of starting empty.
                </p>
              )}
              <label className="modal-label">Business Name</label>
              <input className="modal-input" value={tenantName} onChange={(e) => setTenantName(e.target.value)} required />
              <label className="modal-label">Your Name</label>
              <input className="modal-input" value={name} onChange={(e) => setName(e.target.value)} required />
              <label className="modal-label">Email</label>
              <input type="email" className="modal-input" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" />
              <PasswordField label="Password" value={password} onChange={setPassword} who={{ email, name }} showRules autoComplete="new-password" />
              <PasswordField label="Confirm password" value={confirm} onChange={setConfirm} autoComplete="new-password" />
            </>
          )}

          {mode === 'join' && (
            <>
              <p className="modal-hint">
                Using an invite code joins the business (tenant) and role that code was created for -
                you never choose or type a tenant yourself. You will be asked to verify your email address
                before you can log in.
              </p>
              <label className="modal-label">Invite Code</label>
              <input className="modal-input" placeholder="XXXX-XXXX" value={code} onChange={(e) => setCode(e.target.value)} required />
              <label className="modal-label">Your Name</label>
              <input className="modal-input" value={name} onChange={(e) => setName(e.target.value)} required />
              <label className="modal-label">Email</label>
              <input type="email" className="modal-input" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" />
              <PasswordField label="Choose a password" value={password} onChange={setPassword} who={{ email, name }} showRules autoComplete="new-password" />
              <PasswordField label="Confirm password" value={confirm} onChange={setConfirm} autoComplete="new-password" />
            </>
          )}

          {error && <p className="modal-error">{error}</p>}

          <button type="submit" className="small-btn" disabled={saving}>
            {saving ? 'Please wait…' : MODES.find((m) => m.key === mode).label}
          </button>
        </form>
      </div>
    </div>
  );
}
