import { createContext, useCallback, useContext, useState } from 'react';
import { statusColor, label } from '../lib/format.js';

export const Badge = ({ s, children, tone }) => <span className={`badge ${tone || statusColor(s)}`}>{children || label(s)}</span>;

export function Card({ title, sub, action, children, flush, className = '', style }) {
  return (
    <section className={`card ${flush ? 'flush' : ''} ${className}`} style={style}>
      {(title || action) && (
        <div className="card-head">
          <div><h2>{title}</h2>{sub && <p>{sub}</p>}</div>
          {action}
        </div>
      )}
      {children}
    </section>
  );
}

export const Stat = ({ label: l, value, sub, tone }) => (
  <div className="card stat"><label>{l}</label><b className={tone}>{value}</b>{sub && <small>{sub}</small>}</div>
);

export const PageHead = ({ title, sub, children }) => (
  <div className="page-head"><div><h1>{title}</h1>{sub && <p>{sub}</p>}</div><div className="row wrap">{children}</div></div>
);

export const Loading = ({ text = 'Loading…' }) => <div className="loading"><span className="spinner" /> {text}</div>;
export const Empty = ({ children = 'Nothing here yet.' }) => <div className="empty">{children}</div>;
export const ErrorBox = ({ error }) => (error ? <div className="callout bad">{error.message}</div> : null);

export function Modal({ title, onClose, children, footer, wide }) {
  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose?.()}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-label={title}>
        <div className="modal-head"><h2>{title}</h2><button className="btn ghost sm" onClick={onClose} aria-label="Close">✕</button></div>
        {children}
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  );
}

export function Tabs({ tabs, value, onChange }) {
  return (
    <div className="tabs">
      {tabs.map((t) => {
        const [k, l] = Array.isArray(t) ? t : [t, t];
        return <button key={k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>;
      })}
    </div>
  );
}

export function Seg({ options, value, onChange }) {
  return (
    <div className="seg">
      {options.map((o) => {
        const [k, l] = Array.isArray(o) ? o : [o, o];
        return <button type="button" key={k} className={value === k ? 'on' : ''} onClick={() => onChange(k)}>{l}</button>;
      })}
    </div>
  );
}

export const Field = ({ label: l, hint, bad, children, full }) => (
  <label className={`field ${full ? 'full' : ''}`}>{l}{children}{hint && <span className={`hint ${bad ? 'bad' : ''}`}>{hint}</span>}</label>
);

export const Bar = ({ value, tone }) => (
  <div className={`bar ${tone || ''}`}><span style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /></div>
);

// ── toasts ──
const ToastCtx = createContext(() => {});
export function ToastProvider({ children }) {
  const [items, setItems] = useState([]);
  const toast = useCallback((text, tone) => {
    const id = Math.random();
    setItems((x) => [...x, { id, text, tone }]);
    setTimeout(() => setItems((x) => x.filter((i) => i.id !== id)), 4200);
  }, []);
  return (
    <ToastCtx.Provider value={toast}>
      {children}
      <div className="toasts">{items.map((t) => <div key={t.id} className={`toast ${t.tone || ''}`}>{t.text}</div>)}</div>
    </ToastCtx.Provider>
  );
}
export const useToast = () => useContext(ToastCtx);
