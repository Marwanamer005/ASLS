// FR 5.4 List Shipments – filter by status, date and reference number.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../../lib/hooks.js';
import { qs } from '../../lib/api.js';
import { Card, PageHead, Loading } from '../../components/ui.jsx';
import ShipmentTable from '../../components/ShipmentTable.jsx';

export const STATUSES = ['', 'active', 'confirmed', 'picking', 'packing', 'ready', 'dispatched', 'in_transit', 'delivered', 'failed', 'cancelled'];

export function ShipmentFilters({ f, setF, children }) {
  return (
    <div className="row wrap" style={{ padding: '14px 18px', borderBottom: '1px solid var(--line)' }}>
      <input className="input" style={{ width: 260 }} placeholder="Search tracking no, recipient or city" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
      <select className="input" style={{ width: 160 }} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}>
        {STATUSES.map((s) => <option key={s} value={s}>{s ? s.replace('_', ' ') : 'All statuses'}</option>)}
      </select>
      <label className="row small muted gap-s">From <input className="input" type="date" style={{ width: 150 }} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
      <label className="row small muted gap-s">To <input className="input" type="date" style={{ width: 150 }} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
      {children}
      <button className="btn ghost sm" onClick={() => setF({ q: '', status: '', from: '', to: '' })}>Clear</button>
    </div>
  );
}

export default function CustomerShipments() {
  const [f, setF] = useState({ q: '', status: '', from: '', to: '' });
  const { data } = useApi(`/shipments${qs(f)}`);
  return (
    <>
      <PageHead title="My shipments" sub="Edit or cancel any shipment that has not been dispatched yet.">
        <Link className="btn primary" to="/customer/new">+ Create shipment</Link>
      </PageHead>
      <Card flush>
        <ShipmentFilters f={f} setF={setF} />
        {data ? <ShipmentTable rows={data} base="/customer/shipments" /> : <Loading />}
      </Card>
    </>
  );
}
