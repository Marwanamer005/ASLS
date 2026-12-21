// FR 1.3 Reset Password – step 2: set a new password with the emailed token.
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { post } from '../../lib/api.js';
import { AuthArt } from './SignIn.jsx';

export default function ResetPassword() {
  const [params] = useSearchParams();
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [done, setDone] = useState(false);
  const [error, setError] = useState(null);
  const submit = async (e) => {
    e.preventDefault(); setError(null);
    if (password !== confirm) return setError('Passwords do not match');
    try { await post('/identity/auth/reset-password', { token: params.get('token'), password }); setDone(true); } catch (err) { setError(err.message); }
  };
  return (
    <div className="auth">
      <AuthArt />
      <div className="auth-form">
        <form className="inner col" onSubmit={submit}>
          <h1>Choose a new password</h1>
          {error && <div className="callout bad">{error}</div>}
          {done ? (
            <div className="callout">Password changed. All other sessions were signed out. <Link to="/sign-in">Sign in</Link></div>
          ) : (
            <>
              <label className="field">New password<input className="input" type="password" minLength={8} value={password} onChange={(e) => setPassword(e.target.value)} required /><span className="hint">At least 8 characters</span></label>
              <label className="field">Confirm password<input className="input" type="password" value={confirm} onChange={(e) => setConfirm(e.target.value)} required /></label>
              <button className="btn primary lg block">Save password</button>
            </>
          )}
        </form>
      </div>
    </div>
  );
}
