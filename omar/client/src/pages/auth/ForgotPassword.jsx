// FR 1.3 Reset Password – step 1: request a time-limited link.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { post } from '../../lib/api.js';
import { AuthArt } from './SignIn.jsx';

export default function ForgotPassword() {
  const [email, setEmail] = useState('');
  const [result, setResult] = useState(null);
  const [error, setError] = useState(null);
  const submit = async (e) => {
    e.preventDefault(); setError(null);
    try { setResult(await post('/identity/auth/forgot-password', { email })); } catch (err) { setError(err.message); }
  };
  return (
    <div className="auth">
      <AuthArt />
      <div className="auth-form">
        <form className="inner col" onSubmit={submit}>
          <h1>Reset your password</h1>
          <p className="muted" style={{ margin: 0 }}>We'll email a link that is valid for 30 minutes.</p>
          {error && <div className="callout bad">{error}</div>}
          {result ? (
            <div className="callout">
              <div>
                If an account exists for <b>{email}</b>, a reset link is on its way.
                {result.demoLink && <div className="mt-s small">Demo mode (no mail server): <a href={result.demoLink.replace(/^https?:\/\/[^/]+/, '')}>open the reset link</a></div>}
              </div>
            </div>
          ) : (
            <>
              <label className="field">Work email<input className="input" type="email" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
              <button className="btn primary lg block">Send reset link</button>
            </>
          )}
          <Link to="/sign-in" className="small">← Back to sign in</Link>
        </form>
      </div>
    </div>
  );
}
