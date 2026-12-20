// FR 9.1 Optimize Route · 9.2 Compare Routes · 9.3 Approve Route · 9.4 Re-optimize Route · 11.3 Assign Vehicle
import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { useApi, useAction } from '../../lib/hooks.js';
import { post, qs } from '../../lib/api.js';
import { Card, PageHead, Loading, Badge, Modal, Field, Tabs, useToast, Empty, Bar } from '../../components/ui.jsx';
import MapView from '../../components/MapView.jsx';
import { fmtDate, fmtTime, hm, money, todayLocal, label } from '../../lib/format.js';

function Planner({ onCreated }) {
  const toast = useToast();
  const [run, busy] = useAction(toast);
  const [date, setDate] = useState(todayLocal());
  const [wh, setWh] = useState(1);
  const { data: warehouses } = useApi('/inventory/warehouses');
  const { data: avail } = useApi(`/fleet/available${qs({ date })}`);
  const { data: candidates } = useApi(`/routes/candidates${qs({ date, warehouseId: wh })}`);
  const [vehicle, setVehicle] = useState('');
  const [driver, setDriver] = useState('');
  const [picked, setPicked] = useState(new Set());
  useEffect(() => { setPicked(new Set((candidates || []).map((c) => c.id))); }, [candidates]);
  const load = (candidates || []).filter((c) => picked.has(c.id)).reduce((s, c) => s + Number(c.weight_kg), 0);
  const v = avail?.vehicles.find((x) => x.id === Number(vehicle));
  const over = v && load > v.capacity_kg;
  const optimize = async () => {
    const r = await run(() => post('/routes/optimize', { date, warehouseId: wh, vehicleId: Number(vehicle), driverId: Number(driver), shipmentIds: [...picked] }),
      (x) => `Plan RT-${x.planId} ready in ${x.computeMs} ms – saves ${x.savings.savedKm} km`);
    if (r) onCreated(r.planId);
  };
  return (
    <Card title="Plan a smarter route" sub="Select a vehicle and its deliveries, then let the AI order the stops (distance, live traffic, delivery windows)">
      <div className="form-grid">
        <Field label="Date"><input className="input" type="date" value={date} onChange={(e) => setDate(e.target.value)} /></Field>
        <Field label="Warehouse"><select className="input" value={wh} onChange={(e) => setWh(Number(e.target.value))}>{warehouses?.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}</select></Field>
        <Field label="Vehicle (available)"><select className="input" value={vehicle} onChange={(e) => setVehicle(e.target.value)}><option value="">Choose…</option>{avail?.vehicles.map((x) => <option key={x.id} value={x.id}>{x.plate} · {x.type} · {x.capacity_kg} kg</option>)}</select></Field>
        <Field label="Driver (available)"><select className="input" value={driver} onChange={(e) => setDriver(e.target.value)}><option value="">Choose…</option>{avail?.drivers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select></Field>
      </div>
      <div className="mt">
        <div className="row between small"><span>Load {load.toFixed(1)} kg {v ? `of ${v.capacity_kg} kg` : ''}</span>{over && <b style={{ color: 'var(--bad)' }}>Over capacity – assignment will be blocked</b>}</div>
        {v && <Bar value={(load / v.capacity_kg) * 100} tone={over ? 'bad' : ''} />}
      </div>
      <div className="mt" style={{ maxHeight: 260, overflowY: 'auto', border: '1px solid var(--line)', borderRadius: 8 }}>
        {!candidates ? <Loading /> : candidates.length ? (
          <table className="t"><thead><tr><th><input type="checkbox" checked={picked.size === candidates.length} onChange={(e) => setPicked(new Set(e.target.checked ? candidates.map((c) => c.id) : []))} /></th><th>Shipment</th><th>City</th><th>Window</th><th className="right">kg</th><th>Status</th></tr></thead>
            <tbody>{candidates.map((c) => (
              <tr key={c.id}><td><input type="checkbox" checked={picked.has(c.id)} onChange={() => { const n = new Set(picked); n.has(c.id) ? n.delete(c.id) : n.add(c.id); setPicked(n); }} /></td>
                <td className="mono">{c.tracking_no}</td><td>{c.city}</td><td>{hm(c.window_start)}–{hm(c.window_end)}</td><td className="right">{c.weight_kg}</td><td><Badge s={c.status} /></td></tr>))}</tbody></table>
        ) : <Empty>No unrouted deliveries for this warehouse and date.</Empty>}
      </div>
      <button className="btn primary lg mt" disabled={busy || !vehicle || !driver || !picked.size} onClick={optimize}>✦ Optimize route</button>
    </Card>
  );
}

function RouteDetail({ id }) {
  const toast = useToast();
  const [run, busy] = useAction(toast);
  const nav = useNavigate();
  const { data, reload } = useApi(`/routes/${id}`, { interval: 30000 });
  const [reject, setReject] = useState(null);
  const [reopt, setReopt] = useState(null);
  const { data: extra } = useApi(data ? `/routes/candidates${qs({ date: data.plan.route_date, warehouseId: data.plan.warehouse_id })}` : null);
  const orig = useMemo(() => {
    if (!data) return [];
    const by = Object.fromEntries(data.stops.map((s) => [s.shipment_id, s]));
    return data.originalOrder.map((sid) => by[sid]).filter(Boolean);
  }, [data]);
  if (!data) return <Loading />;
  const { plan, stops, savings } = data;
  const depot = { lat: plan.depot_lat, lng: plan.depot_lng, name: plan.warehouse_name };
  const line = (list) => [[depot.lat, depot.lng], ...list.map((s) => [s.lat, s.lng]), [depot.lat, depot.lng]];
  const active = ['approved', 'in_progress', 'pending_approval'].includes(plan.status);
  return (
    <>
      <PageHead title={`Route RT-${plan.id}`} sub={`${plan.warehouse_name} · ${fmtDate(plan.route_date)} · ${plan.plate || 'no vehicle'} · ${plan.driver_name || 'no driver'}`}>
        <Link className="btn" to="/admin/routes">← All routes</Link>
        {active && <button className="btn" onClick={() => setReopt({ reason: 'Traffic conditions changed', addShipmentId: '' })}>Re-optimize</button>}
        {plan.status === 'pending_approval' && <>
          <button className="btn danger" onClick={() => setReject({ reason: '' })}>Reject</button>
          <button className="btn primary" disabled={busy} onClick={async () => { if (await run(() => post(`/routes/${plan.id}/approve`), 'Route approved and sent to the driver app')) reload(); }}>Approve & dispatch plan</button>
        </>}
      </PageHead>
      <div className="row wrap mb gap-s">
        <Badge s={plan.status} />
        {!plan.used_live_traffic && <Badge tone="b-amber">Live traffic not included – cached distances</Badge>}
        {plan.late_stops > 0 && <Badge tone="b-red">{plan.late_stops} stop(s) will be late</Badge>}
        {plan.approved_by_name && <span className="muted small">Approved by {plan.approved_by_name}</span>}
        {plan.reason && <span className="muted small">Note: {plan.reason}</span>}
      </div>
      {plan.status === 'pending_approval' && <div className="callout mb"><div><b>Optimization ready for review.</b> The route reaches the driver only after an administrator approves it (FR 9.3).</div></div>}
      <div className="grid g-2-1">
        <Card title="Proposed route" sub="Teal = optimized order · dashed grey = original order">
          <MapView className="tall" depots={[depot]} vehicle={data.location}
            stops={stops.map((s) => ({ lat: s.lat, lng: s.lng, label: s.seq, color: s.status === 'delivered' ? '#14a38b' : s.status === 'failed' ? '#c2412d' : '#0f2e33', title: `${s.seq}. ${s.tracking_no} · ${s.city}` }))}
            routes={[{ points: line(orig), color: '#8a9a9c', dashed: true, weight: 3, opacity: 0.7 }, { points: line(stops) }]} />
        </Card>
        <Card title="Before / after optimization">
          <table className="t">
            <thead><tr><th>Measure</th><th className="right">Original</th><th className="right">Optimized</th><th className="right">Saving</th></tr></thead>
            <tbody>
              <tr><td>Distance</td><td className="right">{plan.original_km} km</td><td className="right">{plan.optimized_km} km</td><td className="right nowrap"><b>−{savings.savedKm} km ({savings.savedPct}%)</b></td></tr>
              <tr><td>Drive + service</td><td className="right">{Math.floor(plan.original_min / 60)}h {plan.original_min % 60}m</td><td className="right">{Math.floor(plan.optimized_min / 60)}h {plan.optimized_min % 60}m</td><td className="right"><b>−{savings.savedMin} min</b></td></tr>
              <tr><td>Operating cost</td><td className="right">{money(plan.original_cost)}</td><td className="right">{money(plan.optimized_cost)}</td><td className="right nowrap"><b>−{money(savings.savedCost)}</b></td></tr>
              <tr><td>Load</td><td className="right" colSpan={2}>{plan.load_kg} kg of {plan.capacity_kg} kg</td><td className="right">{Math.round((plan.load_kg / plan.capacity_kg) * 100)}%</td></tr>
            </tbody>
          </table>
          <div className="callout info mt small"><div><b>Why this sequence?</b> Nearest-neighbour start, improved with 2-opt and or-opt moves. Every minute past a delivery window costs 25× a driving minute, so windows are respected first, then distance.</div></div>
        </Card>
      </div>
      <Card title="Stop sequence" className="mt" flush>
        <table className="t">
          <thead><tr><th>#</th><th>Was</th><th>Shipment</th><th>Recipient</th><th>City</th><th>Window</th><th>Planned ETA</th><th>Status</th></tr></thead>
          <tbody>{stops.map((s) => (
            <tr key={s.id} className="click" onClick={() => nav(`/admin/shipments/${s.shipment_id}`)}>
              <td><b>{s.seq}</b></td><td className="muted">{s.original_seq}</td><td className="mono">{s.tracking_no}</td><td>{s.recipient_name}</td><td>{s.city}</td>
              <td>{hm(s.window_start)}–{hm(s.window_end)}</td><td>{fmtTime(s.planned_eta)}</td><td><Badge s={s.status} /></td></tr>))}</tbody>
        </table>
      </Card>
      {data.reoptimizations.length > 0 && (
        <Card title="Re-optimization log" className="mt">
          {data.reoptimizations.map((r) => <div key={r.id} className="small">{fmtTime(r.requested_at)} – {r.reason}</div>)}
        </Card>
      )}
      {reject && (
        <Modal title={`Reject RT-${plan.id}`} onClose={() => setReject(null)} footer={<><button className="btn" onClick={() => setReject(null)}>Cancel</button>
          <button className="btn danger solid" disabled={!reject.reason || busy} onClick={async () => { if (await run(() => post(`/routes/${plan.id}/reject`, reject), 'Route rejected – original order kept')) { setReject(null); reload(); } }}>Reject route</button></>}>
          <Field label="Reason"><textarea className="input" value={reject.reason} onChange={(e) => setReject({ reason: e.target.value })} /></Field>
        </Modal>
      )}
      {reopt && (
        <Modal title="Re-optimize remaining stops" onClose={() => setReopt(null)} footer={<><button className="btn" onClick={() => setReopt(null)}>Cancel</button>
          <button className="btn primary" disabled={busy} onClick={async () => { const r = await run(() => post(`/routes/${plan.id}/reoptimize`, { reason: reopt.reason, addShipmentId: reopt.addShipmentId || null }), (x) => `Re-optimized – ${x.status === 'pending_approval' ? 'waiting for approval' : 'driver notified'}`); if (r) { setReopt(null); reload(); } }}>Re-optimize</button></>}>
          <div className="col">
            <Field label="Reason"><select className="input" value={reopt.reason} onChange={(e) => setReopt({ ...reopt, reason: e.target.value })}>
              <option>Traffic conditions changed</option><option>Stop added</option><option>Customer changed delivery window</option></select></Field>
            <Field label="Add a stop (optional)" hint="Unrouted shipments from the same warehouse and date"><select className="input" value={reopt.addShipmentId} onChange={(e) => setReopt({ ...reopt, addShipmentId: e.target.value, reason: e.target.value ? 'Stop added' : reopt.reason })}>
              <option value="">No new stop</option>{extra?.map((c) => <option key={c.id} value={c.id}>{c.tracking_no} · {c.city} · {c.weight_kg} kg</option>)}</select></Field>
            <p className="muted small">Only pending stops are re-ordered, starting from the vehicle's last GPS position. A route that has not started goes back for approval.</p>
          </div>
        </Modal>
      )}
    </>
  );
}

export default function RoutesPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const [tab, setTab] = useState('pending_approval');
  const { data, reload } = useApi(`/routes${qs({ status: tab === 'all' ? '' : tab })}`);
  if (id) return <RouteDetail id={id} key={id} />;
  return (
    <>
      <PageHead title="AI route planning" sub="Optimize, compare and approve delivery routes" />
      <div className="grid g-1-2">
        <Planner onCreated={(pid) => { reload(); nav(`/admin/routes/${pid}`); }} />
        <Card title="Routes" flush>
          <div style={{ padding: '0 18px' }}><Tabs tabs={[['pending_approval', 'Waiting for approval'], ['approved', 'Approved'], ['in_progress', 'In progress'], ['completed', 'Completed'], ['all', 'All']]} value={tab} onChange={setTab} /></div>
          {!data ? <Loading /> : data.length ? (
            <div className="table-wrap"><table className="t">
              <thead><tr><th>Route</th><th>Date</th><th>WH</th><th>Vehicle · driver</th><th className="right">Stops</th><th className="right">Saved</th><th>Status</th></tr></thead>
              <tbody>{data.map((r) => (
                <tr key={r.id} className="click" onClick={() => nav(`/admin/routes/${r.id}`)}>
                  <td><b>RT-{r.id}</b></td><td>{fmtDate(r.route_date)}</td><td>{r.warehouse_code}</td><td>{r.plate} · {r.driver_name}</td>
                  <td className="right">{r.done_count}/{r.stop_count}</td><td className="right">{(r.original_km - r.optimized_km).toFixed(1)} km</td><td><Badge s={r.status}>{label(r.status)}</Badge></td></tr>))}</tbody></table></div>
          ) : <Empty>No routes in this list.</Empty>}
        </Card>
      </div>
    </>
  );
}
