// FR 6.4 Find Shipment – anyone with a tracking number can look it up.
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { get } from '../../lib/api.js';
import { Badge, Card } from '../../components/ui.jsx';
import MapView from '../../components/MapView.jsx';
import { Timeline } from '../shared/ShipmentDetail.jsx';
import { fmtDate, fmtTime, hm } from '../../lib/format.js';
import { Logo } from '../../components/icons.jsx';

export default function PublicTrack() {
  const { no } = useParams();
  const nav = useNavigate();
  const [q, setQ] = useState(no || '');
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    if (!no) return;
    let t;
    const load = () => get(`/tracking/public/${encodeURIComponent(no)}`).then((d) => { setData(d); setError(null); }).catch((e) => { setError(e.message); setData(null); });
    load();
    t = setInterval(load, 30000);
    return () => clearInterval(t);
  }, [no]);

  return (
    <div style={{ minHeight: '100vh' }}>
      <div style={{ background: 'var(--side)', color: '#fff', padding: '16px 28px' }} className="row between">
        <div className="brand" style={{ padding: 0 }}><div className="brand-mark"><Logo /></div><div><b>ASLS</b><span>Track a shipment</span></div></div>
        <Link to="/sign-in" style={{ color: '#cfe' }}>Sign in</Link>
      </div>
      <div className="content" style={{ maxWidth: 1000, margin: '0 auto' }}>
        <form className="row" onSubmit={(e) => { e.preventDefault(); if (q.trim()) nav(`/track/${q.trim()}`); }}>
          <input className="input" placeholder="Tracking number, e.g. SHP-10731" value={q} onChange={(e) => setQ(e.target.value)} style={{ maxWidth: 360 }} />
          <button className="btn primary">Track</button>
        </form>
        {error && <div className="callout bad mt">{error}</div>}
        {data && (
          <div className="grid g-2-1 mt">
            <Card title={data.trackingNo} sub={`To ${data.city} · ${data.serviceLevel} · window ${fmtDate(data.window.date)} ${hm(data.window.start)}–${hm(data.window.end)}`} action={<Badge s={data.status} />}>
              <MapView depots={[data.origin]} stops={[{ ...data.destination, label: '★', color: '#0f2e33', title: 'Destination' }]}
                vehicle={data.location} routes={data.location ? [{ points: [[data.location.lat, data.location.lng], [data.destination.lat, data.destination.lng]], dashed: true }] : []} />
            </Card>
            <Card title="Arrival estimate">
              <div style={{ fontSize: 34, fontWeight: 600 }}>{data.eta?.final ? 'Delivered' : fmtTime(data.eta?.eta)}</div>
              {!data.eta?.final && <p className="muted small">Likely between {fmtTime(data.eta?.range?.from)} and {fmtTime(data.eta?.range?.to)} CT{data.stopsBefore != null ? ` · ${data.stopsBefore} stop(s) before yours` : ''}</p>}
              {data.eta?.risk === 'at_risk' && <div className="callout warn">This delivery may miss its window. We're on it.</div>}
              <hr className="sep" />
              <Timeline events={data.timeline} />
            </Card>
          </div>
        )}
      </div>
    </div>
  );
}
