// Driver mobile app – FR 12.1 Show Route · 12.2 Update Stop · 12.3 Capture Proof · 12.4 Send Location
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, Route, Routes, useNavigate, useParams } from 'react-router-dom';
import { useAuth } from '../../lib/auth.jsx';
import { useApi, useAction } from '../../lib/hooks.js';
import { post } from '../../lib/api.js';
import { Badge, Loading, useToast, Field, Seg } from '../../components/ui.jsx';
import MapView from '../../components/MapView.jsx';
import { fmtTime, hm, label } from '../../lib/format.js';

const SEND_EVERY_MS = 30_000;     // FR 12.4: at least every 30 seconds while on route

/** Shares the driver's location: real device GPS, or a simulation that drives toward the next stop. */
function useLocationSharing(route, stops, onSent) {
  const [mode, setMode] = useState('simulate');
  const [last, setLast] = useState(null);
  const pos = useRef(null);
  const active = route?.status === 'in_progress';

  const send = useCallback(async (lat, lng) => {
    pos.current = { lat, lng };
    try { await post('/fleet/driver/location', { lat, lng }); setLast({ lat, lng, at: new Date() }); onSent?.(); } catch { /* retry next tick */ }
  }, [onSent]);

  useEffect(() => {
    if (!active) return undefined;
    if (mode === 'gps' && navigator.geolocation) {
      let latest = null;
      const id = navigator.geolocation.watchPosition((p) => { latest = p.coords; }, () => {}, { enableHighAccuracy: true });
      const t = setInterval(() => latest && send(latest.latitude, latest.longitude), SEND_EVERY_MS);
      navigator.geolocation.getCurrentPosition((p) => send(p.coords.latitude, p.coords.longitude));
      return () => { navigator.geolocation.clearWatch(id); clearInterval(t); };
    }
    // simulation: move 35% of the way to the next open stop each tick (every 15 s)
    const tick = () => {
      const next = stops.find((s) => ['pending', 'arrived'].includes(s.status));
      const from = pos.current || { lat: route.origin_lat, lng: route.origin_lng };
      if (!next) return;
      const k = 0.35;
      send(from.lat + (next.lat - from.lat) * k, from.lng + (next.lng - from.lng) * k);
    };
    tick();
    const t = setInterval(tick, 15_000);
    return () => clearInterval(t);
  }, [active, mode, stops, route, send]);

  return { mode, setMode, last };
}

function TopBar({ data, title, back }) {
  const { user, signOut } = useAuth();
  const { data: notes } = useApi('/notifications', { interval: 20000 });
  return (
    <div className="m-top">
      <div className="row between">
        <div>
          {back ? <Link to={back} style={{ color: '#9fe3d4' }}>← Today’s route</Link> : <small>{user.name} · {data?.route ? `${data.route.plate} · RT-${data.route.id}` : 'No route'}</small>}
          <h2 style={{ color: '#fff', marginTop: 4 }}>{title}</h2>
        </div>
        <div className="row gap-s">
          {notes?.unread > 0 && <span className="badge b-red plain">{notes.unread} new</span>}
          <button className="btn sm" style={{ background: 'transparent', color: '#cfe', borderColor: 'rgba(255,255,255,.2)' }} onClick={signOut}>Sign out</button>
        </div>
      </div>
    </div>
  );
}

function Today({ data, reload }) {
  const toast = useToast();
  const [run, busy] = useAction(toast);
  const nav = useNavigate();
  const { route, stops } = data;
  const share = useLocationSharing(route, stops);
  const { data: notes } = useApi('/notifications?unread=true', { interval: 20000 });
  const risk = notes?.items?.filter((n) => n.event === 'shipment.delay_risk').slice(0, 2) || [];

  if (!route) return (
    <div className="m-body"><div className="card empty">No route assigned yet. Your route appears here once an administrator approves it.</div></div>
  );
  const next = stops.find((s) => ['pending', 'arrived'].includes(s.status));
  const done = stops.filter((s) => ['delivered', 'failed'].includes(s.status)).length;
  return (
    <div className="m-body">
      {risk.map((n) => <div key={n.id} className="callout bad small"><div><b>{n.title}</b><div>{n.message}</div></div></div>)}
      <div className="card" style={{ padding: 12 }}>
        <div className="row between"><div><b>{route.warehouse_name}</b><div className="muted small">{stops.length} stops · {route.optimized_km} km · {Math.round(route.optimized_min / 60 * 10) / 10} h</div></div><Badge s={route.status} /></div>
        <div className="mt-s"><div className="bar"><span style={{ width: `${(done / stops.length) * 100}%` }} /></div><div className="muted small mt-s">{done} of {stops.length} stops done</div></div>
        {route.status === 'approved' && <button className="btn primary lg block mt" disabled={busy} onClick={async () => { const r = await run(() => post('/fleet/driver/start'), 'Route started – customers notified'); if (r?.awaitingDispatch) toast(`${r.awaitingDispatch} stop(s) are still waiting for warehouse dispatch`, 'bad'); reload(); }}>Start route</button>}
        {route.status === 'in_progress' && (
          <div className="row between mt small">
            <Seg options={[['simulate', 'Simulated GPS'], ['gps', 'Device GPS']]} value={share.mode} onChange={share.setMode} />
            <span className="muted">{share.last ? `📍 sent ${fmtTime(share.last.at)}` : 'Sharing location…'}</span>
          </div>
        )}
      </div>
      <MapView className="short" depots={[{ lat: route.origin_lat, lng: route.origin_lng, name: route.warehouse_name }]}
        vehicle={share.last}
        stops={stops.map((s) => ({ lat: s.lat, lng: s.lng, label: s.seq, color: ['delivered'].includes(s.status) ? '#14a38b' : s.status === 'failed' ? '#c2412d' : next?.id === s.id ? '#2b6cb0' : '#0f2e33', title: `${s.seq}. ${s.recipient_name}` }))}
        routes={[{ points: [[route.origin_lat, route.origin_lng], ...stops.map((s) => [s.lat, s.lng])] }]} />
      {stops.map((s) => (
        <div key={s.id} className={`stop ${next?.id === s.id ? 'next' : ''} ${['delivered', 'failed'].includes(s.status) ? 'closed' : ''}`} onClick={() => nav(`/driver/stop/${s.id}`)} style={{ cursor: 'pointer' }}>
          <div className="seq">{s.status === 'delivered' ? '✓' : s.seq}</div>
          <div>
            <div className="row between"><b>{s.recipient_name}</b><Badge s={s.status} /></div>
            <div className="muted small">{s.address}, {s.city}</div>
            <div className="row wrap small mt-s gap-s">
              <span>Window {hm(s.window_start)}–{hm(s.window_end)}</span>
              <span className="muted">· ETA {fmtTime(s.predicted_eta || s.planned_eta)}</span>
              {s.risk === 'at_risk' && !['delivered', 'failed'].includes(s.status) && <Badge s="at_risk">At risk</Badge>}
              {s.service_level === 'express' && <Badge tone="b-blue" s="express" />}
              {!['dispatched', 'in_transit', 'delivered', 'failed'].includes(s.shipment_status) && <Badge tone="b-amber">Awaiting dispatch</Badge>}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

function SignaturePad({ onChange }) {
  const ref = useRef();
  const drawing = useRef(false);
  useEffect(() => {
    const c = ref.current; const r = c.getBoundingClientRect();
    c.width = r.width * 2; c.height = r.height * 2;
    const ctx = c.getContext('2d'); ctx.scale(2, 2); ctx.lineWidth = 2.4; ctx.lineCap = 'round'; ctx.strokeStyle = '#0f2e33';
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, r.width, r.height);
  }, []);
  const p = (e) => { const r = ref.current.getBoundingClientRect(); const t = e.touches?.[0] || e; return [t.clientX - r.left, t.clientY - r.top]; };
  const start = (e) => { drawing.current = true; const ctx = ref.current.getContext('2d'); ctx.beginPath(); ctx.moveTo(...p(e)); };
  const move = (e) => { if (!drawing.current) return; e.preventDefault(); const ctx = ref.current.getContext('2d'); ctx.lineTo(...p(e)); ctx.stroke(); };
  const end = () => { if (drawing.current) { drawing.current = false; onChange(ref.current.toDataURL('image/png')); } };
  const clear = () => { const c = ref.current; const ctx = c.getContext('2d'); ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height); onChange(null); };
  return (
    <div>
      <canvas ref={ref} className="sig" onMouseDown={start} onMouseMove={move} onMouseUp={end} onMouseLeave={end} onTouchStart={start} onTouchMove={move} onTouchEnd={end} />
      <button type="button" className="btn ghost sm mt-s" onClick={clear}>Clear signature</button>
    </div>
  );
}

function resizePhoto(file) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, 1024 / Math.max(img.width, img.height));
      const c = document.createElement('canvas'); c.width = img.width * scale; c.height = img.height * scale;
      c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL('image/jpeg', 0.8));
    };
    img.src = URL.createObjectURL(file);
  });
}

function StopDetail({ data, reload }) {
  const { id } = useParams();
  const nav = useNavigate();
  const toast = useToast();
  const [run, busy] = useAction(toast);
  const stop = data.stops.find((s) => String(s.id) === id);
  const [type, setType] = useState('signature');
  const [image, setImage] = useState(null);
  const [recipient, setRecipient] = useState('');
  const [reason, setReason] = useState('');
  if (!stop) return <div className="m-body"><div className="card empty">Stop not found.</div></div>;
  const closed = ['delivered', 'failed'].includes(stop.status);
  const status = (s, extra = {}) => run(() => post(`/fleet/driver/stops/${stop.id}/status`, { status: s, ...extra }), `Stop marked ${label(s).toLowerCase()}`).then((r) => { reload(); return r; });

  const deliver = async () => {
    if (!image) return toast('Capture a signature or photo first', 'bad');
    const p = await run(() => post(`/fleet/driver/stops/${stop.id}/proof`, { type, data: image, recipientName: recipient }));
    if (!p) return;
    const r = await status('delivered');
    if (r) nav('/driver');
  };
  return (
    <div className="m-body">
      <div className="card">
        <div className="row between"><h2>Stop {stop.seq} · {stop.tracking_no}</h2><Badge s={stop.status} /></div>
        <dl className="kv mt">
          <dt>Recipient</dt><dd>{stop.recipient_name}</dd>
          <dt>Phone</dt><dd>{stop.recipient_phone ? <a href={`tel:${stop.recipient_phone}`}>{stop.recipient_phone}</a> : '–'}</dd>
          <dt>Address</dt><dd>{stop.address}, {stop.city}</dd>
          <dt>Window</dt><dd>{hm(stop.window_start)}–{hm(stop.window_end)}</dd>
          <dt>ETA</dt><dd>{fmtTime(stop.predicted_eta || stop.planned_eta)}</dd>
          <dt>Weight</dt><dd>{stop.weight_kg} kg</dd>
          {stop.instructions && <><dt>Instructions</dt><dd>{stop.instructions}</dd></>}
        </dl>
        <a className="btn block mt" href={stop.navigationUrl} target="_blank" rel="noreferrer">Open navigation ↗</a>
      </div>
      {!closed && data.route.status === 'in_progress' && (
        <>
          {stop.status === 'pending' && <button className="btn lg block" disabled={busy} onClick={() => status('arrived')}>I have arrived</button>}
          <div className="card col">
            <h3>Proof of delivery</h3>
            <Seg options={[['signature', 'Signature'], ['photo', 'Photo']]} value={type} onChange={(t) => { setType(t); setImage(null); }} />
            {type === 'signature' ? <SignaturePad onChange={setImage} /> : (
              <div>
                <input type="file" accept="image/*" capture="environment" onChange={async (e) => e.target.files[0] && setImage(await resizePhoto(e.target.files[0]))} />
                {image && <img src={image} alt="Proof" style={{ width: '100%', marginTop: 8, borderRadius: 8 }} />}
              </div>
            )}
            <Field label="Received by"><input className="input" value={recipient} onChange={(e) => setRecipient(e.target.value)} placeholder={stop.recipient_name} /></Field>
            <button className="btn primary lg block" disabled={busy || !image} onClick={deliver}>Confirm delivered</button>
          </div>
          <div className="card col">
            <h3>Could not deliver?</h3>
            <select className="input" value={reason} onChange={(e) => setReason(e.target.value)}>
              <option value="">Choose a reason…</option>
              <option>Recipient not available</option><option>Address not found</option><option>Refused by recipient</option><option>Damaged package</option><option>Unsafe to deliver</option>
            </select>
            <button className="btn danger block" disabled={busy || !reason} onClick={async () => { if (await status('failed', { reason })) nav('/driver'); }}>Mark delivery failed</button>
          </div>
        </>
      )}
      {!closed && data.route.status !== 'in_progress' && <div className="callout warn">Start the route to update this stop.</div>}
      {closed && <div className="callout">{stop.status === 'delivered' ? 'Delivered with proof.' : `Failed: ${stop.fail_reason}`}</div>}
    </div>
  );
}

export default function DriverApp() {
  const { data, reload } = useApi('/fleet/driver/today', { interval: 30000 });
  if (!data) return <div className="mobile"><Loading /></div>;
  return (
    <div className="mobile">
      <Routes>
        <Route index element={<><TopBar data={data} title="Today’s route" /><Today data={data} reload={reload} /></>} />
        <Route path="stop/:id" element={<><TopBar data={data} title="Delivery & proof" back="/driver" /><StopDetail data={data} reload={reload} /></>} />
      </Routes>
    </div>
  );
}
