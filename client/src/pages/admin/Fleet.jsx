// FR 11.1 Manage Vehicles · 11.2 Show Status · 11.4 Maintenance Alert
import { useState } from 'react';
import { useApi, useAction } from '../../lib/hooks.js';
import { patch, post } from '../../lib/api.js';
import { Card, PageHead, Loading, Badge, Modal, Field, Tabs, useToast, Stat } from '../../components/ui.jsx';
import MapView from '../../components/MapView.jsx';
import { ago, fmtDate, num } from '../../lib/format.js';

function VehicleModal({ v, onClose, onSaved }) {
  const toast = useToast();
  const [run, busy] = useAction(toast);
  const [f, setF] = useState(v ? { plate: v.plate, type: v.type, capacityKg: v.capacity_kg, nextServiceDate: v.next_service_date || '', homeWarehouse: v.home_warehouse || 1, status: v.status }
    : { plate: '', type: 'Cargo van', capacityKg: 1200, nextServiceDate: '', homeWarehouse: 1 });
  const save = async () => {
    if (await run(() => (v ? patch(`/fleet/vehicles/${v.id}`, f) : post('/fleet/vehicles', f)), v ? 'Vehicle updated' : 'Vehicle added')) onSaved();
  };
  return (
    <Modal title={v ? `Edit ${v.plate}` : 'Add vehicle'} onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}>Save</button></>}>
      <div className="form-grid">
        <Field label="Plate"><input className="input" value={f.plate} onChange={(e) => setF({ ...f, plate: e.target.value })} /></Field>
        <Field label="Type"><select className="input" value={f.type} onChange={(e) => setF({ ...f, type: e.target.value })}><option>Cargo van</option><option>Box truck</option><option>Pickup</option></select></Field>
        <Field label="Capacity (kg)"><input className="input" type="number" value={f.capacityKg} onChange={(e) => setF({ ...f, capacityKg: e.target.value })} /></Field>
        <Field label="Next service date"><input className="input" type="date" value={f.nextServiceDate} onChange={(e) => setF({ ...f, nextServiceDate: e.target.value })} /></Field>
        <Field label="Home warehouse"><select className="input" value={f.homeWarehouse} onChange={(e) => setF({ ...f, homeWarehouse: Number(e.target.value) })}><option value={1}>AUS</option><option value={2}>DAL</option><option value={3}>SAT</option></select></Field>
        {v && <Field label="Status"><select className="input" value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="available">Available</option><option value="maintenance">Maintenance</option><option value="on_route">On route</option></select></Field>}
      </div>
    </Modal>
  );
}

export default function Fleet() {
  const toast = useToast();
  const [run] = useAction(toast);
  const [tab, setTab] = useState('vehicles');
  const { data: vehicles, reload } = useApi('/fleet/vehicles', { interval: 30000 });
  const { data: drivers, reload: reloadD } = useApi('/fleet/drivers', { interval: 30000 });
  const [modal, setModal] = useState(null);
  if (!vehicles || !drivers) return <Loading />;
  const live = vehicles.filter((v) => v.status !== 'retired');
  const due = live.filter((v) => v.service_due);
  return (
    <>
      <PageHead title="Fleet & drivers" sub="Vehicle and driver status, assignments and maintenance">
        <button className="btn primary" onClick={() => setModal({})}>+ Add vehicle</button>
      </PageHead>
      <div className="grid g4 mb">
        <Stat label="Available vehicles" value={live.filter((v) => v.status === 'available').length} sub={`of ${live.length} active`} />
        <Stat label="On route" value={live.filter((v) => v.status === 'on_route').length} />
        <Stat label="In maintenance" value={live.filter((v) => v.status === 'maintenance').length} />
        <Stat label="Drivers available" value={drivers.filter((d) => d.status === 'available' && d.active).length} sub={`of ${drivers.length}`} />
      </div>
      {due.length > 0 && <div className="callout warn mb"><div><b>Maintenance alert:</b> {due.map((v) => `${v.plate} due ${fmtDate(v.next_service_date)}`).join(' · ')}</div></div>}
      <Card flush>
        <div style={{ padding: '0 18px' }}><Tabs tabs={[['vehicles', 'Vehicles'], ['drivers', 'Drivers'], ['map', 'Driver locations']]} value={tab} onChange={setTab} /></div>
        {tab === 'vehicles' && (
          <div className="table-wrap"><table className="t">
            <thead><tr><th>Plate</th><th>Type</th><th className="right">Capacity</th><th>Home</th><th>Status</th><th>Next service</th><th className="right">Odometer</th><th>Route</th><th /></tr></thead>
            <tbody>{vehicles.map((v) => (
              <tr key={v.id}>
                <td><b className="mono">{v.plate}</b></td><td>{v.type}</td><td className="right">{num(v.capacity_kg)} kg</td><td>{v.home_code}</td>
                <td><Badge s={v.status} /></td>
                <td>{fmtDate(v.next_service_date)} {v.service_due && v.status !== 'retired' && <Badge tone="b-amber">Due</Badge>}</td>
                <td className="right">{num(v.odometer_km)} km</td><td>{v.active_route ? `RT-${v.active_route}` : '–'}</td>
                <td className="right nowrap">
                  {v.status !== 'retired' && <>
                    {v.service_due && <button className="btn sm" onClick={async () => { await run(() => post(`/fleet/vehicles/${v.id}/service-done`), `${v.plate} serviced – next in 90 days`); reload(); }}>Service done</button>}{' '}
                    <button className="btn sm" onClick={() => setModal(v)}>Edit</button>{' '}
                    <button className="btn sm danger" onClick={async () => { if (window.confirm(`Retire ${v.plate}?`)) { await run(() => post(`/fleet/vehicles/${v.id}/retire`), `${v.plate} retired`); reload(); } }}>Retire</button>
                  </>}
                </td>
              </tr>))}</tbody></table></div>
        )}
        {tab === 'drivers' && (
          <div className="table-wrap"><table className="t">
            <thead><tr><th>Driver</th><th>Email</th><th>Phone</th><th>License</th><th>Status</th><th>Route</th><th>Last GPS</th><th /></tr></thead>
            <tbody>{drivers.map((d) => (
              <tr key={d.id}>
                <td><b>{d.name}</b></td><td>{d.email}</td><td>{d.phone}</td><td className="mono">{d.license_no}</td><td><Badge s={d.status} /></td>
                <td>{d.active_route ? `RT-${d.active_route}` : '–'}</td><td className="small">{d.last_location ? ago(d.last_location.created_at) : '–'}</td>
                <td className="right"><select className="input" style={{ width: 130, height: 28 }} value={d.status} onChange={async (e) => { await run(() => patch(`/fleet/drivers/${d.id}`, { status: e.target.value }), 'Driver status updated'); reloadD(); }}>
                  <option value="available">Available</option><option value="on_route">On route</option><option value="off_duty">Off duty</option><option value="retired">Retired</option></select></td>
              </tr>))}</tbody></table>
            <p className="muted small" style={{ padding: '0 18px 14px' }}>New drivers are added as user accounts with the Driver role (Users, roles & audit).</p></div>
        )}
        {tab === 'map' && (
          <div style={{ padding: 18 }}>
            <MapView className="tall" stops={drivers.filter((d) => d.last_location).map((d) => ({ lat: d.last_location.lat, lng: d.last_location.lng, label: d.name.split(' ').map((p) => p[0]).join(''), color: '#2b6cb0', title: `${d.name} · ${ago(d.last_location.created_at)}` }))} />
          </div>
        )}
      </Card>
      {modal && <VehicleModal v={modal.id ? modal : null} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); }} />}
    </>
  );
}
