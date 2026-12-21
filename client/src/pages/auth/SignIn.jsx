// FR 1.1 Sign In · FR 1.2 Lock Account (messages come from the API)
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../lib/auth.jsx';
import { ROLE_HOME } from '../../lib/format.js';
import { Logo } from '../../components/icons.jsx';

const DEMO = [
  ['Administrator', 'admin@asls.demo'],
  ['Warehouse manager', 'warehouse@asls.demo'],
  ['Driver', 'driver@asls.demo'],
  ['Customer', 'customer@asls.demo'],
];

export function AuthArt() {
  return (
    <div className="auth-art">
      <div className="brand" style={{ padding: 0 }}><div className="brand-mark"><Logo /></div><div><b>ASLS</b><span>Smart Logistics</span></div></div>
      <div>
        <div className="small" style={{ color: '#7fd8c5', letterSpacing: '.08em', textTransform: 'uppercase', marginBottom: 12 }}>One network. Every delivery.</div>
        <h1>Your operation, working in sync.</h1>
        <p>A secure workspace for shipments, fleet, inventory and AI-assisted decisions – route optimization, delivery-time prediction and demand forecasting.</p>
        <svg viewBox="0 0 400 160" style={{ width: '100%', maxWidth: 420, marginTop: 24 }} aria-hidden="true">
          <polyline points="20,120 110,60 170,110 260,40 380,70" fill="none" stroke="#14a38b" strokeWidth="3" />
          {[[20, 120, 'AUS'], [110, 60, 'Waco'], [170, 110, 'TMP'], [260, 40, 'DAL'], [380, 70, 'PLN']].map(([x, y, t]) => (
            <g key={t}><rect x={x - 12} y={y - 12} width="24" height="24" rx="6" fill="#163c42" stroke="#14a38b" /><text x={x} y={y + 30} fill="#b9cfcc" fontSize="11" textAnchor="middle">{t}</text></g>
          ))}
        </svg>
      </div>
      <div className="small" style={{ color: '#7a9a96' }}>Encrypted access · Permissions by role · CSE251 Software Engineering</div>
    </div>
  );
}

export default function SignIn() {
  const { signIn, notice } = useAuth();
  const nav = useNavigate();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    setBusy(true); setError(null);
    try {
      const user = await signIn(email, password);
      nav(ROLE_HOME[user.role]);
    } catch (err) {
      const left = err.details?.attemptsLeft;
      setError(err.message + (left !== undefined && left < 5 ? ` (${left} attempt${left === 1 ? '' : 's'} left before the account locks)` : ''));
    } finally { setBusy(false); }
  };

  return (
    <div className="auth">
      <AuthArt />
      <div className="auth-form">
        <form className="inner col" onSubmit={submit}>
          <div className="badge b-green plain" style={{ alignSelf: 'flex-start' }}>Secure organization access</div>
          <div><h1>Welcome back</h1><p className="muted" style={{ margin: '6px 0 0' }}>Sign in to your ASLS workspace.</p></div>
          {notice && <div className="callout warn">{notice}</div>}
          {error && <div className="callout bad">{error}</div>}
          <label className="field">Work email<input className="input" type="email" autoComplete="username" value={email} onChange={(e) => setEmail(e.target.value)} required /></label>
          <label className="field">Password<input className="input" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} required /></label>
          <div className="row between small"><span className="muted">Sessions end after 15 min of inactivity</span><Link to="/forgot-password">Forgot password?</Link></div>
          <button className="btn primary lg block" disabled={busy}>{busy ? 'Signing in…' : 'Sign in →'}</button>
          <hr className="sep" />
          <div className="small muted">Demo accounts (password <span className="mono">Demo@1234</span>)</div>
          <div className="demo-users">
            {DEMO.map(([role, mail]) => (
              <button type="button" key={mail} onClick={() => { setEmail(mail); setPassword('Demo@1234'); }}><b>{role}</b>{mail}</button>
            ))}
          </div>
          <div className="small muted">Have a tracking number? <Link to="/track">Track a shipment</Link></div>
        </form>
      </div>
    </div>
  );
}
