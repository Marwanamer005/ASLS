// Operations overview – network at a glance (FR 3.1 KPIs, FR 6 live map, AI priorities).
import { Link, useNavigate } from 'react-router-dom';
import { useApi } from '../../lib/hooks.js';
import { Card, Stat, Loading, PageHead, Badge, Bar, Empty } from '../../components/ui.jsx';
import MapView from '../../components/MapView.jsx';
import { fmtDate, fmtTime, hm, money, pct } from '../../lib/format.js';

export default function Overview() {
  const nav = useNavigate();
  const { data } = useApi('/analytics/overview', { interval: 30000 });
  const { data: live } = useApi('/tracking/live', { interval: 30000 });
  if (!data) return <Loading />;
  const k = data.kpis;
  return (
    <>
      <PageHead title="Your network, at a glance" sub={`${fmtDate(data.today)} · Central Texas network · ${data.counts.today} deliveries scheduled today`}>
        <Link className="btn" to="/admin/routes">AI route planning</Link>
        <Link className="btn primary" to="/admin/shipments">Shipments & orders</Link>
      </PageHead>
      <div className="grid g4">
        <Stat label="Active shipments" value={data.counts.active} sub={`${data.counts.in_transit} in transit · ${data.counts.delivered_today} delivered today`} />
        <Stat label="On-time delivery (30 days)" value={pct(k.onTimePct)} sub="Target ≥ 95% (BR2)" tone={k.onTimePct >= 95 ? 'up' : 'down'} />
        <Stat label="Fleet utilization" value={pct(k.fleetUtilizationPct)} sub={`Load factor ${pct(k.loadUtilizationPct)}`} />
        <Stat label="Exceptions to review" value={data.atRisk.length + data.lowStock.length + data.service.length} sub={`${data.atRisk.length} delay risk · ${data.lowStock.length} low stock · ${data.service.length} service`} tone="down" />
      </div>
      <div className="grid g-2-1 mt">
        <Card title="Shipment network" sub="Open shipments, warehouses and vehicles on route" action={<Link to="/admin/shipments" className="small">Open tracking ↗</Link>}>
          <MapView className="tall" depots={data.warehouses}
            stops={data.map.map((s) => ({ lat: s.lat, lng: s.lng, label: '', size: 14, color: s.risk === 'at_risk' ? '#c2412d' : s.status === 'in_transit' ? '#2b6cb0' : '#0f2e33', title: `${s.tracking_no} · ${s.city} · ${s.status}` }))}
            vehicle={live?.[0] ? { ...live[0], title: `${live[0].plate} · ${live[0].driver}` } : null} />
          <div className="row wrap small muted mt-s"><Badge tone="b-blue">In transit</Badge><Badge tone="b-gray">Waiting</Badge><Badge tone="b-red">At risk</Badge><span>· route savings 30 days: <b>{money(k.routeSavingsUsd)}</b> ({k.routeSavingsKm} km)</span></div>
        </Card>
        <Card title="Needs your attention">
          <div className="list">
            {data.atRisk.map((s) => (
              <div key={s.id} className="list-item click" style={{ cursor: 'pointer' }} onClick={() => nav(`/admin/shipments/${s.id}`)}>
                <Badge s="at_risk">{Math.round(s.delay_probability * 100)}%</Badge>
                <div className="grow"><b className="mono">{s.tracking_no}</b> · delay risk<div className="muted small">{s.city} · ETA {fmtTime(s.predicted_eta)} vs window end {hm(s.window_end)}</div></div>
              </div>
            ))}
            {data.lowStock.map((i) => (
              <div key={i.sku + i.code} className="list-item" style={{ cursor: 'pointer' }} onClick={() => nav('/admin/inventory')}>
                <Badge s="low">Stock</Badge><div className="grow"><b>{i.sku}</b> at {i.code}<div className="muted small">{i.name}: {i.available} available / reorder at {i.reorder_point}</div></div>
              </div>
            ))}
            {data.service.map((v) => (
              <div key={v.plate} className="list-item" style={{ cursor: 'pointer' }} onClick={() => nav('/admin/fleet')}>
                <Badge s="maintenance">Fleet</Badge><div className="grow"><b>{v.plate}</b> service due<div className="muted small">{fmtDate(v.next_service_date)}</div></div>
              </div>
            ))}
            {!data.atRisk.length && !data.lowStock.length && !data.service.length && <Empty>All clear.</Empty>}
          </div>
        </Card>
      </div>
      <div className="grid g-2-1 mt">
        <Card title="AI priorities" sub="Recommendations are estimates; dispatchers approve every change">
          <div className="col">
            {data.pendingRoutes.map((r) => (
              <div key={r.id} className="callout"><div className="grow"><b>Approve optimized route RT-{r.id} ({r.code}, {fmtDate(r.route_date)})</b>
                <div className="small">Saves {(r.original_km - r.optimized_km).toFixed(1)} km and {money(r.saved)} versus the manual order.</div></div>
                <Link className="btn sm" to={`/admin/routes/${r.id}`}>Review plan →</Link></div>
            ))}
            {data.pendingRecs.map((r) => (
              <div key={r.id} className="callout info"><div className="grow"><b>Replenish {r.name} at {r.code}</b>
                <div className="small">Forecast to run out {r.run_out_date ? fmtDate(r.run_out_date) : 'soon'} – reorder {r.recommended_qty} units.</div></div>
                <Link className="btn sm" to="/admin/inventory">Review →</Link></div>
            ))}
            {!data.pendingRoutes.length && !data.pendingRecs.length && <Empty>No pending AI recommendations.</Empty>}
          </div>
        </Card>
        <Card title="Warehouse readiness" sub="Today's outbound orders ready">
          <div className="col">
            {data.readiness.map((w) => {
              const p = w.total ? Math.round((w.ready / w.total) * 100) : 100;
              return <div key={w.code}><div className="row between small"><span>{w.code} · {w.name}</span><b>{p}%</b></div><Bar value={p} tone={p < 60 ? 'bad' : p < 85 ? 'warn' : ''} /><div className="muted small">{w.ready} of {w.total} orders</div></div>;
            })}
          </div>
        </Card>
      </div>
    </>
  );
}
