// FR 15.1 Show Queues · 15.2 Move Order · 15.3 Dock Schedule · 15.4 Outbound Readiness
import { useState } from 'react';
import { useAuth } from '../../lib/auth.jsx';
import { useApi, useAction } from '../../lib/hooks.js';
import { post, patch, qs } from '../../lib/api.js';
import { Card, PageHead, Loading, Badge, Modal, Field, Bar, useToast, Empty } from '../../components/ui.jsx';
import { fmtDate, fmtTime, hm, todayLocal } from '../../lib/format.js';

const NEXT = { confirmed: 'Start picking', picking: 'Picked → pack', packing: 'Packed → ready', ready: 'Dispatch' };

export function WarehousePicker({ value, onChange }) {
  const { data } = useApi('/inventory/warehouses');
  return (
    <select className="input" style={{ width: 230 }} value={value} onChange={(e) => onChange(Number(e.target.value))}>
      {data?.map((w) => <option key={w.id} value={w.id}>{w.code} · {w.name}</option>)}
    </select>
  );
}

function DockModal({ wh, onClose, onSaved }) {
  const toast = useToast();
  const [run, busy] = useAction(toast);
  const d = todayLocal();
  const [f, setF] = useState({ dock: 'Dock 1', direction: 'inbound', carrier: '', reference: '', start: '14:00', end: '15:00' });
  const toIso = (t) => new Date(new Date(`${d}T00:00:00Z`).getTime() + (Number(t.slice(0, 2)) + 6) * 3_600_000 + Number(t.slice(3, 5)) * 60_000).toISOString();
  return (
    <Modal title="Book a dock slot" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy} onClick={async () => { if (await run(() => post('/warehouse/docks', { warehouseId: wh, ...f, startsAt: toIso(f.start), endsAt: toIso(f.end) }), 'Dock slot booked')) onSaved(); }}>Book slot</button></>}>
      <div className="form-grid">
        <Field label="Dock"><input className="input" value={f.dock} onChange={(e) => setF({ ...f, dock: e.target.value })} /></Field>
        <Field label="Direction"><select className="input" value={f.direction} onChange={(e) => setF({ ...f, direction: e.target.value })}><option value="inbound">Inbound (receiving)</option><option value="outbound">Outbound</option></select></Field>
        <Field label="Carrier"><input className="input" value={f.carrier} onChange={(e) => setF({ ...f, carrier: e.target.value })} /></Field>
        <Field label="Reference (PO / route)"><input className="input" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} /></Field>
        <Field label="Start (CT, today)"><input className="input" type="time" value={f.start} onChange={(e) => setF({ ...f, start: e.target.value })} /></Field>
        <Field label="End"><input className="input" type="time" value={f.end} onChange={(e) => setF({ ...f, end: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

export default function WarehouseOps() {
  const { user } = useAuth();
  const toast = useToast();
  const [run, busy] = useAction(toast);
  const [wh, setWh] = useState(user.warehouseId || 1);
  const { data: queues, reload } = useApi(`/warehouse/queues${qs({ warehouseId: wh })}`, { interval: 30000 });
  const { data: docks, reload: reloadDocks } = useApi(`/warehouse/docks${qs({ warehouseId: wh })}`);
  const { data: readiness, reload: reloadReady } = useApi('/warehouse/readiness');
  const [dockModal, setDockModal] = useState(false);

  const advance = async (o) => {
    const r = await run(() => post(`/warehouse/orders/${o.id}/advance`), (s) => `${s.tracking_no} → ${s.status.replace('_', ' ')}`);
    if (r) { reload(); reloadReady(); }
  };
  const mine = readiness?.find((r) => r.id === wh);

  return (
    <>
      <PageHead title="Warehouse operations" sub="Fulfilment queues, docks and outbound readiness">
        <WarehousePicker value={wh} onChange={setWh} />
      </PageHead>
      <div className="grid g4">
        {queues?.map((q) => <div key={q.stage} className="card stat"><label>{q.label}</label><b>{q.orders.length}</b><small>orders</small></div>)}
      </div>
      <Card title="Fulfilment queues" sub="Express and earliest windows first. Dispatch deducts stock and needs an approved route." className="mt">
        {!queues ? <Loading /> : (
          <div className="kanban">
            {queues.map((q) => (
              <div key={q.stage} className="lane">
                <div className="lane-head"><span>{q.label}</span><span className="muted">{q.orders.length}</span></div>
                {q.orders.map((o) => (
                  <div key={o.id} className="ticket">
                    <div className="row between"><b className="mono">{o.tracking_no}</b>{o.service_level === 'express' && <Badge tone="b-blue" s="express" />}</div>
                    <div className="muted">{o.recipient_name} · {o.city}</div>
                    <div className="muted">{fmtDate(o.window_date)} {hm(o.window_start)}–{hm(o.window_end)} · {o.weight_kg} kg</div>
                    <div className="small mt-s">{o.lines.map((l) => `${l.sku}×${l.qty}`).join(', ')}</div>
                    <div className="row between mt-s">
                      <span className="small muted">{o.route_id ? `RT-${o.route_id}` : 'No route'}</span>
                      <button className="btn sm primary" disabled={busy} onClick={() => advance(o)}>{NEXT[o.status]}</button>
                    </div>
                  </div>
                ))}
                {!q.orders.length && <div className="muted small" style={{ padding: 8 }}>Empty</div>}
              </div>
            ))}
          </div>
        )}
      </Card>
      <div className="grid g-2-1 mt">
        <Card title="Dock & receiving schedule" sub="Today" action={<button className="btn sm" onClick={() => setDockModal(true)}>+ Book slot</button>} flush>
          {docks?.length ? (
            <table className="t"><thead><tr><th>Time</th><th>Dock</th><th>Direction</th><th>Carrier</th><th>Reference</th><th>Status</th><th /></tr></thead>
              <tbody>{docks.map((d) => (
                <tr key={d.id}>
                  <td className="nowrap">{fmtTime(d.starts_at)}–{fmtTime(d.ends_at)}</td><td>{d.dock}</td>
                  <td><Badge tone={d.direction === 'inbound' ? 'b-blue' : 'b-green'} s={d.direction} /></td><td>{d.carrier}</td><td className="mono">{d.reference}</td>
                  <td><Badge s={d.status} /></td>
                  <td className="right">{d.status !== 'done' && <button className="btn sm" onClick={async () => { await run(() => patch(`/warehouse/docks/${d.id}`, { status: d.status === 'scheduled' ? 'in_progress' : 'done' })); reloadDocks(); }}>{d.status === 'scheduled' ? 'Start' : 'Done'}</button>}</td>
                </tr>))}</tbody></table>
          ) : <Empty>No dock slots today.</Empty>}
        </Card>
        <Card title="Outbound readiness" sub="Orders due today that are ready or gone">
          {mine && <div className="stat"><b>{mine.readyPct}%</b><small>{mine.ready} of {mine.total} orders ready at {mine.code}</small></div>}
          <div className="col mt">
            {readiness?.map((r) => (
              <div key={r.id}><div className="row between small"><span>{r.code} · {r.name}</span><b>{r.readyPct}%</b></div>
                <Bar value={r.readyPct} tone={r.readyPct < 60 ? 'bad' : r.readyPct < 85 ? 'warn' : ''} /></div>
            ))}
          </div>
        </Card>
      </div>
      {dockModal && <DockModal wh={wh} onClose={() => setDockModal(false)} onSaved={() => { setDockModal(false); reloadDocks(); }} />}
    </>
  );
}
