// FR 8.1 Customer Dashboard
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../lib/auth.jsx';
import { useApi } from '../../lib/hooks.js';
import { Card, Stat, Loading, PageHead, Badge, Empty } from '../../components/ui.jsx';
import MapView from '../../components/MapView.jsx';
import { fmtDate, fmtTime, hm } from '../../lib/format.js';

export default function CustomerDashboard() {
  const { user } = useAuth();
  const nav = useNavigate();
  const { data } = useApi('/portal/dashboard', { interval: 30000 });
  if (!data) return <Loading />;
  const c = data.counts;
  return (
    <>
      <PageHead title={`Hello, ${user.name}`} sub="Your shipments at a glance.">
        <Link className="btn" to="/customer/history">Delivery history</Link>
        <Link className="btn primary" to="/customer/new">+ Create shipment</Link>
      </PageHead>
      <div className="grid g4">
        <Stat label="Active shipments" value={c.active} sub="Not yet delivered" />
        <Stat label="On the road" value={c.inTransit} sub="Dispatched or in transit" />
        <Stat label="Delivered" value={c.delivered} sub="All time" />
        <Stat label="At risk of delay" value={c.atRisk} tone={c.atRisk ? 'down' : ''} sub="AI prediction" />
      </div>
      <div className="grid g-2-1 mt">
        <Card title="Active shipments" sub="Click a shipment to track it live" flush>
          {data.active.length ? (
            <table className="t"><thead><tr><th>Shipment</th><th>To</th><th>Window</th><th>Status</th><th>ETA</th></tr></thead>
              <tbody>{data.active.map((s) => (
                <tr key={s.id} className="click" onClick={() => nav(`/customer/shipments/${s.id}`)}>
                  <td className="mono"><b>{s.tracking_no}</b></td><td>{s.recipient_name}, {s.city}</td>
                  <td className="nowrap">{fmtDate(s.window_date)} {hm(s.window_start)}–{hm(s.window_end)}</td>
                  <td><Badge s={s.status} /> {s.risk === 'at_risk' && <Badge s="at_risk">At risk</Badge>}</td>
                  <td>{fmtTime(s.predicted_eta)}</td>
                </tr>))}
              </tbody></table>
          ) : <Empty>No active shipments. <Link to="/customer/new">Create one</Link>.</Empty>}
        </Card>
        <Card title="Where they are">
          <MapView stops={data.active.filter((s) => s.lat).map((s, i) => ({ lat: s.lat, lng: s.lng, label: i + 1, color: s.risk === 'at_risk' ? '#c2412d' : '#0f2e33', title: `${s.tracking_no} · ${s.city}` }))} />
        </Card>
      </div>
      <Card title="Recent deliveries" className="mt" flush>
        {data.recentDeliveries.length ? (
          <table className="t"><tbody>{data.recentDeliveries.map((s) => (
            <tr key={s.id} className="click" onClick={() => nav(`/customer/shipments/${s.id}`)}>
              <td className="mono">{s.tracking_no}</td><td>{s.recipient_name}, {s.city}</td><td>Delivered {fmtDate(s.delivered_at)} {fmtTime(s.delivered_at)}</td><td><Badge s="delivered" /></td>
            </tr>))}</tbody></table>
        ) : <Empty />}
      </Card>
    </>
  );
}
