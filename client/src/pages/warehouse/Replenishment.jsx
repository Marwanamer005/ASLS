// FR 16.1 Recommend Reorder · 16.2 Approve Reorder · 16.3 Create Transfer · 16.4 Track Transfer
import { useState } from 'react';
import { useAuth } from '../../lib/auth.jsx';
import { useApi, useAction } from '../../lib/hooks.js';
import { post, qs } from '../../lib/api.js';
import { Card, PageHead, Loading, Badge, Modal, Field, useToast, Empty, Seg } from '../../components/ui.jsx';
import { fmtDate, fmtDateTime, label } from '../../lib/format.js';
import { WarehousePicker } from './Operations.jsx';

function TransferModal({ wh, preset, warehouses, products, onClose, onSaved }) {
  const toast = useToast();
  const [run, busy] = useAction(toast);
  const [f, setF] = useState({ fromWarehouse: preset?.from || warehouses.find((w) => w.id !== wh)?.id, toWarehouse: preset?.to || wh, sku: preset?.sku || '', qty: preset?.qty || '' });
  return (
    <Modal title="Create transfer order" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button>
      <button className="btn primary" disabled={busy} onClick={async () => { if (await run(() => post('/inventory/transfers', { fromWarehouse: f.fromWarehouse, toWarehouse: f.toWarehouse, lines: [{ sku: f.sku, qty: Number(f.qty) }] }), (t) => `Transfer TR-${t.id} requested`)) onSaved(); }}>Create transfer</button></>}>
      <div className="form-grid">
        <Field label="From (source)"><select className="input" value={f.fromWarehouse} onChange={(e) => setF({ ...f, fromWarehouse: Number(e.target.value) })}>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.code}</option>)}</select></Field>
        <Field label="To (destination)"><select className="input" value={f.toWarehouse} onChange={(e) => setF({ ...f, toWarehouse: Number(e.target.value) })}>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.code}</option>)}</select></Field>
        <Field label="SKU"><select className="input" value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })}><option value="">Choose…</option>{products?.map((p) => <option key={p.sku} value={p.sku}>{p.sku} · {p.name}</option>)}</select></Field>
        <Field label="Quantity" hint="Checked against the source warehouse's available stock"><input className="input" type="number" min="1" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field>
      </div>
    </Modal>
  );
}

export default function Replenishment({ embedded }) {
  const { user } = useAuth();
  const toast = useToast();
  const [run, busy] = useAction(toast);
  const [wh, setWh] = useState(user.warehouseId || 1);
  const [policy, setPolicy] = useState('safety_stock');
  const { data: recs, reload } = useApi(`/inventory/recommendations${qs({ warehouseId: wh })}`);
  const { data: reorders, reload: reloadRo } = useApi(`/inventory/reorders${qs({ warehouseId: wh })}`);
  const { data: transfers, reload: reloadTr } = useApi(`/inventory/transfers${qs({ warehouseId: wh })}`);
  const { data: warehouses } = useApi('/inventory/warehouses');
  const { data: products } = useApi('/inventory/products');
  const [qty, setQty] = useState({});
  const [reject, setReject] = useState(null);
  const [transfer, setTransfer] = useState(null);
  const pending = recs?.filter((r) => r.status === 'pending') || [];
  const decided = recs?.filter((r) => r.status !== 'pending').slice(0, 10) || [];

  return (
    <>
      {embedded ? <h2 className="mb">Replenishment & transfers</h2> : (
        <PageHead title="Replenishment & transfers" sub="AI reorder recommendations based on the latest demand forecast">
          <WarehousePicker value={wh} onChange={setWh} />
        </PageHead>
      )}
      <Card title="Reorder recommendations" sub="SKUs forecast to run out within 21 days or already below the reorder point"
        action={<div className="row"><Seg options={[['safety_stock', 'Safety stock'], ['min_max', 'Min / max']]} value={policy} onChange={setPolicy} />
          <button className="btn sm" disabled={busy} onClick={async () => { const r = await run(() => post('/inventory/recommendations/refresh', { warehouseId: wh, policy }), (x) => `Forecast re-read · ${x.created} new recommendation(s) · ${label(x.policy)}`); if (r) reload(); }}>Refresh from forecast</button></div>} flush>
        {!recs ? <Loading /> : pending.length ? (
          <div className="table-wrap"><table className="t">
            <thead><tr><th>SKU</th><th>Product</th><th>Run-out date</th><th>Policy</th><th className="right">Recommended qty</th><th>Other warehouses</th><th /></tr></thead>
            <tbody>{pending.map((r) => (
              <tr key={r.id}>
                <td className="mono">{r.sku}</td><td>{r.name}</td>
                <td><Badge tone={r.run_out_date && new Date(r.run_out_date) - Date.now() < 7 * 86_400_000 ? 'b-red' : 'b-amber'}>{r.run_out_date ? fmtDate(r.run_out_date) : 'Below reorder point'}</Badge></td>
                <td className="small">{label(r.policy)}</td>
                <td className="right"><input className="input" type="number" style={{ width: 90, height: 28 }} value={qty[r.id] ?? r.recommended_qty} onChange={(e) => setQty({ ...qty, [r.id]: e.target.value })} /></td>
                <td className="small">{r.surplus?.length ? r.surplus.map((s) => (
                  <button key={s.warehouseId} className="btn sm" onClick={() => setTransfer({ from: s.warehouseId, to: r.warehouse_id, sku: r.sku, qty: Math.min(s.spare, Number(qty[r.id] ?? r.recommended_qty)) })}>Transfer from {s.warehouseCode} ({s.spare} spare)</button>
                )) : <span className="muted">No surplus</span>}</td>
                <td className="right nowrap">
                  <button className="btn sm primary" disabled={busy} onClick={async () => { if (await run(() => post(`/inventory/recommendations/${r.id}/approve`, { qty: Number(qty[r.id] ?? r.recommended_qty) }), 'Approved – reorder request created')) { reload(); reloadRo(); } }}>Approve</button>{' '}
                  <button className="btn sm" onClick={() => setReject({ id: r.id, reason: '' })}>Reject</button>
                </td>
              </tr>))}</tbody></table></div>
        ) : <Empty>No replenishment needed.</Empty>}
      </Card>

      <div className="grid g2 mt">
        <Card title="Reorder requests" sub="Approved recommendations – receive them when the goods arrive" flush>
          {reorders?.length ? (
            <table className="t"><thead><tr><th>#</th><th>SKU</th><th className="right">Qty</th><th>Created</th><th>Status</th><th /></tr></thead>
              <tbody>{reorders.map((r) => (
                <tr key={r.id}><td>RO-{r.id}</td><td className="mono">{r.sku}</td><td className="right">{r.qty}</td><td>{fmtDateTime(r.created_at)}</td><td><Badge s={r.status} /></td>
                  <td className="right">{r.status === 'requested' && <button className="btn sm" disabled={busy} onClick={async () => { if (await run(() => post(`/inventory/reorders/${r.id}/receive`), 'Goods received – stock updated')) reloadRo(); }}>Receive</button>}</td></tr>))}
              </tbody></table>
          ) : <Empty>No reorder requests yet.</Empty>}
        </Card>
        <Card title="Transfer orders" sub="Requested → In transit → Received" action={<button className="btn sm" onClick={() => setTransfer({})}>+ New transfer</button>} flush>
          {transfers?.length ? (
            <table className="t"><thead><tr><th>#</th><th>Route</th><th>Lines</th><th>Status</th><th /></tr></thead>
              <tbody>{transfers.map((t) => (
                <tr key={t.id}><td>TR-{t.id}</td><td>{t.from_code} → {t.to_code}</td><td className="small">{t.lines?.map((l) => `${l.sku}×${l.qty}`).join(', ')}</td><td><Badge s={t.status} /></td>
                  <td className="right">{t.status !== 'received' && <button className="btn sm" disabled={busy} onClick={async () => { if (await run(() => post(`/inventory/transfers/${t.id}/advance`), (x) => `TR-${x.id} is ${label(x.status)}`)) reloadTr(); }}>{t.status === 'requested' ? 'Ship (in transit)' : 'Mark received'}</button>}</td></tr>))}
              </tbody></table>
          ) : <Empty>No transfers.</Empty>}
        </Card>
      </div>

      {decided.length > 0 && (
        <Card title="Recent decisions" className="mt" flush>
          <table className="t"><tbody>{decided.map((r) => (
            <tr key={r.id}><td className="mono">{r.sku}</td><td>{r.name}</td><td className="right">{r.recommended_qty}</td><td><Badge s={r.status} /></td><td>{r.decided_by_name}</td><td className="muted small">{r.reason}</td><td>{fmtDateTime(r.decided_at)}</td></tr>))}
          </tbody></table>
        </Card>
      )}

      {reject && (
        <Modal title="Reject recommendation" onClose={() => setReject(null)} footer={<><button className="btn" onClick={() => setReject(null)}>Cancel</button>
          <button className="btn danger solid" disabled={busy || !reject.reason} onClick={async () => { if (await run(() => post(`/inventory/recommendations/${reject.id}/reject`, { reason: reject.reason }), 'Recommendation rejected')) { setReject(null); reload(); } }}>Reject</button></>}>
          <Field label="Reason (kept for the next forecast review)"><textarea className="input" value={reject.reason} onChange={(e) => setReject({ ...reject, reason: e.target.value })} /></Field>
        </Modal>
      )}
      {transfer && warehouses && <TransferModal wh={wh} preset={transfer} warehouses={warehouses} products={products} onClose={() => setTransfer(null)} onSaved={() => { setTransfer(null); reloadTr(); }} />}
    </>
  );
}
