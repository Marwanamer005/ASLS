// FR 2.1 Create User · 2.2 Edit User · 2.3 Record Audit · 2.4 Search Audit
import { useState } from 'react';
import { useApi, useAction } from '../../lib/hooks.js';
import { patch, post, qs } from '../../lib/api.js';
import { Card, PageHead, Loading, Badge, Modal, Field, Tabs, useToast, Empty } from '../../components/ui.jsx';
import { fmtDateTime, ROLE_LABEL, initials } from '../../lib/format.js';
import { useAuth } from '../../lib/auth.jsx';

function UserModal({ u, onClose, onSaved }) {
  const toast = useToast();
  const [run, busy] = useAction(toast);
  const [f, setF] = useState(u ? { name: u.name, phone: u.phone || '', role: u.role, warehouseId: u.warehouseId || '' } : { name: '', email: '', role: 'customer', password: '', phone: '', warehouseId: '', licenseNo: '' });
  const save = async () => {
    const body = { ...f, warehouseId: f.warehouseId ? Number(f.warehouseId) : null };
    if (await run(() => (u ? patch(`/identity/users/${u.id}`, body) : post('/identity/users', body)), u ? 'User updated' : 'User created')) onSaved();
  };
  return (
    <Modal title={u ? `Edit ${u.email}` : 'Create user account'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}>{u ? 'Save' : 'Create account'}</button></>}>
      <div className="form-grid">
        <Field label="Full name"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></Field>
        {!u && <Field label="Work email"><input className="input" type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>}
        <Field label="Role" hint={u && f.role !== u.role ? 'Changing the role signs the user out' : ''}><select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>{Object.entries(ROLE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></Field>
        <Field label="Phone"><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        {f.role === 'warehouse_manager' && <Field label="Warehouse"><select className="input" value={f.warehouseId} onChange={(e) => setF({ ...f, warehouseId: e.target.value })}><option value="">Choose…</option><option value="1">AUS</option><option value="2">DAL</option><option value="3">SAT</option></select></Field>}
        {!u && f.role === 'driver' && <Field label="Driver license no."><input className="input" value={f.licenseNo} onChange={(e) => setF({ ...f, licenseNo: e.target.value })} /></Field>}
        {!u && <Field label="Temporary password" hint="At least 8 characters"><input className="input" type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>}
      </div>
    </Modal>
  );
}

export default function Users() {
  const { user: me } = useAuth();
  const toast = useToast();
  const [run] = useAction(toast);
  const [tab, setTab] = useState('users');
  const [f, setF] = useState({ q: '', role: '' });
  const [a, setA] = useState({ user: '', action: '', from: '', to: '' });
  const { data: users, reload } = useApi(`/identity/users${qs(f)}`);
  const { data: audit } = useApi(tab === 'audit' ? `/identity/audit${qs(a)}` : null);
  const [modal, setModal] = useState(null);
  return (
    <>
      <PageHead title="Users, roles & audit" sub="Every privileged action is recorded with user, time and IP address">
        <button className="btn primary" onClick={() => setModal({})}>+ Create user</button>
      </PageHead>
      <Card flush>
        <div style={{ padding: '0 18px' }}><Tabs tabs={[['users', 'User accounts'], ['roles', 'Roles & permissions'], ['audit', 'Audit log']]} value={tab} onChange={setTab} /></div>
        {tab === 'users' && (
          <>
            <div className="row wrap" style={{ padding: '0 18px 14px' }}>
              <input className="input" style={{ width: 260 }} placeholder="Search name or email" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
              <select className="input" style={{ width: 200 }} value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}><option value="">All roles</option>{Object.entries(ROLE_LABEL).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select>
            </div>
            {!users ? <Loading /> : (
              <div className="table-wrap"><table className="t">
                <thead><tr><th>User</th><th>Role</th><th>Phone</th><th>Status</th><th>Created</th><th /></tr></thead>
                <tbody>{users.map((u) => (
                  <tr key={u.id}>
                    <td><div className="row"><div className="avatar" style={{ width: 28, height: 28 }}>{initials(u.name)}</div><div><b>{u.name}</b><div className="muted small">{u.email}</div></div></div></td>
                    <td>{ROLE_LABEL[u.role]}{u.warehouseId ? ` · WH ${u.warehouseId}` : ''}</td><td>{u.phone}</td>
                    <td>{!u.active ? <Badge s="retired">Deactivated</Badge> : u.locked ? <Badge s="locked">Locked</Badge> : <Badge s="available">Active</Badge>}</td>
                    <td>{fmtDateTime(u.createdAt)}</td>
                    <td className="right nowrap"><button className="btn sm" onClick={() => setModal(u)}>Edit</button>{' '}
                      {u.id !== me.id && (u.active
                        ? <button className="btn sm danger" onClick={async () => { await run(() => post(`/identity/users/${u.id}/deactivate`), `${u.email} deactivated`); reload(); }}>Deactivate</button>
                        : <button className="btn sm" onClick={async () => { await run(() => post(`/identity/users/${u.id}/activate`), `${u.email} activated`); reload(); }}>Activate</button>)}
                    </td>
                  </tr>))}</tbody></table></div>
            )}
          </>
        )}
        {tab === 'roles' && (
          <div className="table-wrap" style={{ padding: '0 0 10px' }}><table className="t">
            <thead><tr><th>Area</th><th>Customer</th><th>Driver</th><th>Warehouse manager</th><th>Administrator</th></tr></thead>
            <tbody>{[
              ['Create / edit own shipments', '✓', '', '', '✓ (edit / cancel)'], ['Track shipments', 'Own', '', 'Warehouse', 'All'], ['Customer portal & support', '✓', '', '', 'Reply'],
              ['Driver route, stops, proof, GPS', '', '✓', '', ''], ['Warehouse queues & docks', '', '', '✓', '✓'], ['Inventory, forecast, replenishment', '', '', '✓', '✓'],
              ['AI route planning & approval', '', '', '', '✓'], ['Fleet & drivers', '', '', '', '✓'], ['Analytics & reports', '', '', '', '✓'], ['Users, audit, API keys, settings', '', '', '', '✓'],
            ].map((r) => <tr key={r[0]}>{r.map((c, i) => <td key={i}>{i === 0 ? <b>{c}</b> : c || <span className="muted">–</span>}</td>)}</tr>)}</tbody></table>
            <p className="muted small" style={{ padding: '0 18px' }}>Enforced on every API endpoint (requireRole middleware); denied attempts are written to the audit log.</p></div>
        )}
        {tab === 'audit' && (
          <>
            <div className="row wrap" style={{ padding: '0 18px 14px' }}>
              <input className="input" style={{ width: 200 }} placeholder="User email" value={a.user} onChange={(e) => setA({ ...a, user: e.target.value })} />
              <input className="input" style={{ width: 200 }} placeholder="Action (e.g. auth, user., route)" value={a.action} onChange={(e) => setA({ ...a, action: e.target.value })} />
              <input className="input" type="date" style={{ width: 150 }} value={a.from} onChange={(e) => setA({ ...a, from: e.target.value })} />
              <input className="input" type="date" style={{ width: 150 }} value={a.to} onChange={(e) => setA({ ...a, to: e.target.value })} />
            </div>
            {!audit ? <Loading /> : audit.length ? (
              <div className="table-wrap"><table className="t">
                <thead><tr><th>Time</th><th>User</th><th>Action</th><th>Target</th><th>Result</th><th>IP</th></tr></thead>
                <tbody>{audit.map((e) => (
                  <tr key={e.id}><td className="nowrap">{fmtDateTime(e.created_at)}</td><td>{e.user_email}</td><td className="mono">{e.action}</td><td className="small">{e.target}</td><td><Badge s={e.result} /></td><td className="mono small">{e.ip}</td></tr>))}</tbody></table></div>
            ) : <Empty>No audit entries match.</Empty>}
          </>
        )}
      </Card>
      {modal && <UserModal u={modal.id ? modal : null} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} />}
    </>
  );
}
