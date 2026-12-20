import { useEffect, useRef, useState } from 'react';
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../lib/auth.jsx';
import { useApi } from '../lib/hooks.js';
import { post } from '../lib/api.js';
import { ago, initials, ROLE_LABEL, fmtDateTime } from '../lib/format.js';
import { Icon, Logo } from './icons.jsx';

export const NAV = {
  administrator: [
    ['Control tower', [
      ['/admin', 'Operations overview', Icon.home, true],
      ['/admin/shipments', 'Shipments & orders', Icon.box],
      ['/admin/routes', 'AI route planning', Icon.route],
      ['/admin/fleet', 'Fleet & drivers', Icon.truck],
    ]],
    ['Warehouse', [
      ['/admin/warehouse', 'Warehouse operations', Icon.warehouse],
      ['/admin/inventory', 'Inventory & replenishment', Icon.stock],
      ['/admin/forecast', 'Demand forecasting', Icon.spark],
    ]],
    ['Insights & admin', [
      ['/admin/analytics', 'Analytics & reports', Icon.chart],
      ['/admin/support', 'Support requests', Icon.help],
      ['/admin/users', 'Users, roles & audit', Icon.users],
      ['/admin/integrations', 'API & integrations', Icon.plug],
      ['/admin/health', 'System health', Icon.pulse],
      ['/admin/settings', 'Settings & automation', Icon.gear],
    ]],
  ],
  warehouse_manager: [
    ['Warehouse', [
      ['/warehouse', 'Warehouse operations', Icon.warehouse, true],
      ['/warehouse/inventory', 'Inventory', Icon.stock],
      ['/warehouse/replenishment', 'Replenishment & transfers', Icon.transfer],
      ['/warehouse/forecast', 'Demand forecasting', Icon.spark],
      ['/warehouse/shipments', 'Outbound orders', Icon.box],
    ]],
  ],
  customer: [
    ['My account', [
      ['/customer', 'Dashboard', Icon.home, true],
      ['/customer/shipments', 'My shipments', Icon.box],
      ['/customer/new', 'Create shipment', Icon.plus],
      ['/customer/history', 'Delivery history', Icon.history],
      ['/customer/support', 'Support', Icon.help],
      ['/customer/preferences', 'Preferences', Icon.sliders],
    ]],
  ],
};

function Notifications() {
  const { data, reload } = useApi('/notifications', { interval: 20000 });
  const [open, setOpen] = useState(false);
  const nav = useNavigate();
  const ref = useRef();
  useEffect(() => {
    const close = (e) => ref.current && !ref.current.contains(e.target) && setOpen(false);
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, []);
  const readAll = async () => { await post('/notifications/read', {}); reload(); };
  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <button className="icon-btn" onClick={() => setOpen(!open)} aria-label="Notifications">
        <span style={{ width: 18, height: 18, display: 'grid' }}><Icon.bell /></span>
        {data?.unread > 0 && <span className="dot">{data.unread > 99 ? '99+' : data.unread}</span>}
      </button>
      {open && (
        <div className="dropdown">
          <div className="row between" style={{ padding: '10px 14px', borderBottom: '1px solid var(--line)' }}>
            <b>Notifications</b>
            <button className="btn ghost sm" onClick={readAll}>Mark all read</button>
          </div>
          {!data?.items?.length && <div className="empty small">No notifications</div>}
          {data?.items?.map((n) => (
            <div key={n.id} className={`n-item ${n.read ? '' : 'unread'}`} onClick={async () => {
              await post('/notifications/read', { id: n.id }); reload(); setOpen(false); if (n.link) nav(n.link);
            }}>
              <div className="row between"><b>{n.title}</b><span className="muted small nowrap">{ago(n.created_at)}</span></div>
              <div className="muted" style={{ marginTop: 3 }}>{n.message}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function Layout() {
  const { user, signOut } = useAuth();
  const loc = useLocation();
  const groups = NAV[user.role] || [];
  const current = groups.flatMap(([, items]) => items).filter(([p, , , exact]) => (exact ? loc.pathname === p : loc.pathname.startsWith(p))).sort((a, b) => b[0].length - a[0].length)[0];
  const [clock, setClock] = useState(new Date());
  useEffect(() => { const t = setInterval(() => setClock(new Date()), 30000); return () => clearInterval(t); }, []);
  return (
    <div className="shell">
      <aside className="side">
        <div className="brand"><div className="brand-mark"><Logo /></div><div><b>ASLS</b><span>Smart Logistics</span></div></div>
        <div className="workspace"><small>Workspace</small><b>Lone Star Logistics</b></div>
        <nav className="nav">
          {groups.map(([g, items]) => (
            <div key={g}>
              <div className="nav-group">{g}</div>
              {items.map(([path, text, Ico, exact]) => (
                <NavLink key={path} to={path} end={!!exact}><Ico />{text}</NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="side-foot">
          <div className="avatar">{initials(user.name)}</div>
          <div className="grow" style={{ minWidth: 0 }}><b>{user.name}</b><span>{ROLE_LABEL[user.role]}</span></div>
          <button className="icon-btn" style={{ background: 'transparent', borderColor: 'rgba(255,255,255,.15)', color: '#cfe' }} onClick={signOut} title="Sign out" aria-label="Sign out">
            <span style={{ width: 16, height: 16, display: 'grid' }}><Icon.logout /></span>
          </button>
        </div>
      </aside>
      <div className="main">
        <header className="topbar">
          <div className="crumbs">{groups[0]?.[0]} / <b>{current?.[1] || 'Details'}</b></div>
          <div className="row">
            <span className="muted small">{fmtDateTime(clock)} CT</span>
            <Notifications />
          </div>
        </header>
        <main className="content"><Outlet /></main>
      </div>
    </div>
  );
}
