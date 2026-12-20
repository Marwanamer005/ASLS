// Shipments & orders for administrators (FR 5.4 across all customers, FR 10 risk).
import { useState } from 'react';
import { useApi } from '../../lib/hooks.js';
import { qs } from '../../lib/api.js';
import { Card, PageHead, Loading, Stat } from '../../components/ui.jsx';
import ShipmentTable from '../../components/ShipmentTable.jsx';
import { ShipmentFilters } from '../customer/Shipments.jsx';
import { todayLocal } from '../../lib/format.js';

export default function AdminShipments() {
  const [f, setF] = useState({ q: '', status: '', from: '', to: '', warehouseId: '', risk: '' });
  const { data } = useApi(`/shipments${qs(f)}`, { interval: 30000 });
  const { data: today } = useApi(`/shipments${qs({ from: todayLocal(), to: todayLocal() })}`);
  const count = (fn) => today?.filter(fn).length ?? '–';
  return (
    <>
      <PageHead title="Shipments & orders" sub="Every shipment in the network, with live AI delivery-time and risk predictions" />
      <div className="grid g4 mb">
        <Stat label="Today's shipments" value={today?.length ?? '–'} />
        <Stat label="In transit" value={count((s) => ['dispatched', 'in_transit'].includes(s.status))} />
        <Stat label="Awaiting dispatch" value={count((s) => ['confirmed', 'picking', 'packing', 'ready'].includes(s.status))} />
        <Stat label="At risk" value={count((s) => s.risk === 'at_risk' && !['delivered', 'failed', 'cancelled'].includes(s.status))} tone="down" />
      </div>
      <Card flush>
        <ShipmentFilters f={f} setF={(x) => setF({ ...f, ...x })}>
          <select className="input" style={{ width: 150 }} value={f.warehouseId} onChange={(e) => setF({ ...f, warehouseId: e.target.value })}>
            <option value="">All warehouses</option><option value="1">AUS</option><option value="2">DAL</option><option value="3">SAT</option>
          </select>
          <select className="input" style={{ width: 140 }} value={f.risk} onChange={(e) => setF({ ...f, risk: e.target.value })}>
            <option value="">Any risk</option><option value="at_risk">At risk</option><option value="on_schedule">On schedule</option>
          </select>
        </ShipmentFilters>
        {data ? <ShipmentTable rows={data} base="/admin/shipments" showCustomer /> : <Loading />}
      </Card>
    </>
  );
}
