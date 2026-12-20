// FR 6.1 Show Location · 6.2 Show ETA · 6.3 Show Timeline · 10.2 risk · 5.3 Edit / cancel · 8.2 proof of delivery
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { useAuth } from '../../lib/auth.jsx';
import { useApi, useAction } from '../../lib/hooks.js';
import { patch, post } from '../../lib/api.js';
import { Badge, Card, Loading, ErrorBox, Modal, Field, useToast, PageHead } from '../../components/ui.jsx';
import MapView from '../../components/MapView.jsx';
import { fmtDate, fmtDateTime, fmtTime, hm, money, label } from '../../lib/format.js';

export function Timeline({ events }) {
  if (!events?.length) return <p className="muted">No events yet.</p>;
  return (
    <ul className="timeline">
      {events.map((e, i) => (
        <li key={e.id || i} className={['failed', 'cancelled'].includes(e.status) ? 'bad' : 'done'}>
          <span className="tdot" />
          <div><b>{label(e.status)}</b>{e.note && <div className="muted small">{e.note}</div>}</div>
          <span className="muted small nowrap">{fmtDateTime(e.created_at)}</span>
        </li>
      ))}
    </ul>
  );
}

function EditModal({ s, onClose, onSaved }) {
  const toast = useToast();
  const [f, setF] = useState({
    recipientName: s.recipient_name, recipientPhone: s.recipient_phone || '', address: s.address, city: s.city,
    windowDate: s.window_date, windowStart: hm(s.window_start), windowEnd: hm(s.window_end), serviceLevel: s.service_level,
    instructions: s.instructions || '', lines: s.lines.map(({ sku, qty, name }) => ({ sku, qty, name })), weightKg: s.weight_kg,
  });
  const [err, setErr] = useState(null);
  const set = (k) => (e) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setErr(null);
    try {
      await patch(`/shipments/${s.id}`, { ...f, lines: f.lines.map(({ sku, qty }) => ({ sku, qty: Number(qty) })) });
      toast('Shipment updated – stock re-reserved'); onSaved();
    } catch (e) {
      const d = e.details;
      setErr(d?.address ? `${d.address.issues.join('. ')}${d.address.suggestion ? ` – did you mean ${d.address.suggestion.city}?` : ''}` : d?.stock?.length ? d.stock.map((m) => `${m.sku}: only ${m.available} available`).join('; ') : e.message);
    }
  };
  return (
    <Modal title={`Edit ${s.tracking_no}`} onClose={onClose} wide footer={<><button className="btn" onClick={onClose}>Close</button><button className="btn primary" onClick={save}>Save changes</button></>}>
      {err && <div className="callout bad mb">{err}</div>}
      <div className="form-grid">
        <Field label="Recipient"><input className="input" value={f.recipientName} onChange={set('recipientName')} /></Field>
        <Field label="Recipient phone"><input className="input" value={f.recipientPhone} onChange={set('recipientPhone')} /></Field>
        <Field label="Street address"><input className="input" value={f.address} onChange={set('address')} /></Field>
        <Field label="City"><input className="input" value={f.city} onChange={set('city')} /></Field>
        <Field label="Delivery date"><input className="input" type="date" value={f.windowDate} onChange={set('windowDate')} /></Field>
        <Field label="Service level"><select className="input" value={f.serviceLevel} onChange={set('serviceLevel')}><option value="standard">Standard</option><option value="express">Express</option></select></Field>
        <Field label="Window start"><input className="input" type="time" value={f.windowStart} onChange={set('windowStart')} /></Field>
        <Field label="Window end"><input className="input" type="time" value={f.windowEnd} onChange={set('windowEnd')} /></Field>
        <Field label="Weight (kg)"><input className="input" type="number" step="0.1" value={f.weightKg} onChange={set('weightKg')} /></Field>
        <Field label="Delivery instructions"><input className="input" value={f.instructions} onChange={set('instructions')} /></Field>
        <div className="full">
          <div className="small muted mb">Products</div>
          {f.lines.map((l, i) => (
            <div key={l.sku} className="row mt-s">
              <span className="mono grow">{l.sku} · {l.name}</span>
              <input className="input" type="number" min="1" style={{ width: 100 }} value={l.qty} onChange={(e) => { const lines = [...f.lines]; lines[i] = { ...l, qty: e.target.value }; setF({ ...f, lines }); }} />
            </div>
          ))}
        </div>
      </div>
    </Modal>
  );
}

function ProofModal({ shipmentId, proof, onClose }) {
  const { data } = useApi(`/portal/shipments/${shipmentId}/proofs/${proof.id}`);
  return (
    <Modal title={`Proof of delivery – ${label(proof.type)}`} onClose={onClose}
      footer={data && <a className="btn primary" href={data.data} download={`proof-${shipmentId}-${proof.id}.png`}>Download</a>}>
      {data ? <img src={data.data} alt="Proof of delivery" style={{ width: '100%', border: '1px solid var(--line)', borderRadius: 8, background: '#fff', minHeight: 120 }} /> : <Loading />}
      <p className="muted small">Received by {proof.recipient_name || '–'} · {fmtDateTime(proof.created_at)}</p>
    </Modal>
  );
}

export default function ShipmentDetail() {
  const { id } = useParams();
  const { user } = useAuth();
  const toast = useToast();
  const [run, busy] = useAction(toast);
  const { data, error, reload } = useApi(`/tracking/shipments/${id}`, { interval: 30000 });   // FR 6.1: refresh ≤ 60 s
  const [editing, setEditing] = useState(false);
  const [proof, setProof] = useState(null);

  if (error) return <ErrorBox error={error} />;
  if (!data) return <Loading />;
  const s = data.shipment;
  const editable = ['confirmed', 'picking', 'packing', 'ready'].includes(s.status) && ['customer', 'administrator'].includes(user.role);
  const proofs = data.proofs || [];
  const eta = data.eta;
  const base = user.role === 'customer' ? '/customer/shipments' : user.role === 'administrator' ? '/admin/shipments' : '/warehouse/shipments';

  return (
    <>
      <PageHead title={s.tracking_no} sub={`${s.recipient_name} · ${s.warehouse_name} → ${s.address}, ${s.city} · ${label(s.service_level)}`}>
        <Link className="btn" to={base}>← All shipments</Link>
        {user.role === 'customer' && <Link className="btn" to={`/customer/support?shipment=${s.id}`}>Contact support</Link>}
        {editable && <button className="btn" onClick={() => setEditing(true)}>Edit shipment</button>}
        {editable && <button className="btn danger" disabled={busy} onClick={() => window.confirm('Cancel this shipment? Reserved stock will be released.') && run(() => post(`/shipments/${s.id}/cancel`), 'Shipment cancelled').then(reload)}>Cancel shipment</button>}
      </PageHead>
      <div className="row wrap mb gap-s">
        <Badge s={s.status} />
        {s.risk && !eta?.final && <Badge s={s.risk}>{s.risk === 'at_risk' ? 'At risk of delay' : 'On schedule'}</Badge>}
        <span className="muted small">Created {fmtDateTime(s.created_at)} · map refreshes every 30 s</span>
      </div>
      <div className="grid g-2-1">
        <Card title="Delivery progress" sub={data.location ? `Last GPS update ${fmtTime(data.location.created_at)}` : 'Vehicle location appears once the driver is on route'}>
          <MapView className="tall" depots={[data.origin]} vehicle={data.location ? { ...data.location, title: 'Your delivery vehicle' } : null}
            stops={[{ ...data.destination, label: '★', color: '#0f2e33', title: s.address }]}
            routes={[{ points: [[data.origin.lat, data.origin.lng], ...(data.location ? [[data.location.lat, data.location.lng]] : []), [data.destination.lat, data.destination.lng]], dashed: !data.location }]} />
        </Card>
        <div className="col">
          <Card title="Arrival estimate" action={<span className="badge b-green plain">AI estimate</span>}>
            {eta?.final ? (
              <div style={{ fontSize: 30, fontWeight: 600 }}>{s.status === 'delivered' ? `Delivered ${fmtTime(s.delivered_at)}` : label(s.status)}</div>
            ) : (
              <>
                <div style={{ fontSize: 34, fontWeight: 600 }}>{fmtTime(eta?.eta)}</div>
                <div className="muted small">Likely range {fmtTime(eta?.range?.from)} – {fmtTime(eta?.range?.to)} CT</div>
                <dl className="kv mt">
                  <dt>Delivery window</dt><dd>{fmtDate(s.window_date)} {hm(s.window_start)}–{hm(s.window_end)}</dd>
                  <dt>Remaining distance</dt><dd>{eta?.km} km</dd>
                  <dt>Stops before yours</dt><dd>{eta?.stopsBefore ?? '–'}</dd>
                  <dt>Live traffic</dt><dd>{eta?.liveTraffic ? 'Included' : 'Not available'}</dd>
                </dl>
              </>
            )}
          </Card>
          {!eta?.final && (
            <Card title="Delay risk assessment">
              <div className="row between"><span>Probability of missing the window</span><b>{Math.round((eta?.probability || 0) * 100)}%</b></div>
              <div className={`bar mt-s ${eta?.risk === 'at_risk' ? 'bad' : ''}`}><span style={{ width: `${Math.round((eta?.probability || 0) * 100)}%` }} /></div>
              <p className="muted small">"At risk" means a predicted probability above 70% (FR 10.2).</p>
            </Card>
          )}
        </div>
      </div>
      <div className="grid g2 mt">
        <Card title="Shipment timeline"><Timeline events={data.timeline} /></Card>
        <Card title="Assignment & contents">
          <dl className="kv">
            <dt>Sender</dt><dd>{s.sender_name}</dd>
            <dt>Recipient</dt><dd>{s.recipient_name} {s.recipient_phone && <span className="muted">· {s.recipient_phone}</span>}</dd>
            <dt>Address</dt><dd>{s.address}, {s.city} <span className="muted">({s.zone})</span></dd>
            <dt>Fulfilment warehouse</dt><dd>{s.warehouse_name}</dd>
            <dt>Weight</dt><dd>{s.weight_kg} kg</dd>
            <dt>Price</dt><dd>{money(s.price)}</dd>
            <dt>Route</dt><dd>{s.route_id ? (user.role === 'administrator' ? <Link to={`/admin/routes/${s.route_id}`}>RT-{s.route_id}</Link> : `RT-${s.route_id}`) : 'Not routed yet'}</dd>
            {s.instructions && <><dt>Instructions</dt><dd>{s.instructions}</dd></>}
          </dl>
          <hr className="sep" />
          <table className="t"><thead><tr><th>SKU</th><th>Product</th><th className="right">Qty</th></tr></thead>
            <tbody>{s.lines.map((l) => <tr key={l.sku}><td className="mono">{l.sku}</td><td>{l.name}</td><td className="right">{l.qty}</td></tr>)}</tbody></table>
          {proofs.length > 0 && (
            <>
              <hr className="sep" />
              <div className="row wrap">{proofs.map((p) => <button key={p.id} className="btn sm" onClick={() => setProof(p)}>View {p.type} proof</button>)}</div>
            </>
          )}
        </Card>
      </div>
      {editing && <EditModal s={s} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); reload(); }} />}
      {proof && <ProofModal shipmentId={s.id} proof={proof} onClose={() => setProof(null)} />}
    </>
  );
}
