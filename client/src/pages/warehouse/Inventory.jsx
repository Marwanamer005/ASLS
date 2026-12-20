// FR 13.1 Show Stock · 13.2 Search Stock · 13.3 Record Receipt · 13.4 Low-Stock Alert · 13.6 Record Movement
import { useState } from 'react';
import { useAuth } from '../../lib/auth.jsx';
import { useApi, useAction } from '../../lib/hooks.js';
import { post, patch, qs } from '../../lib/api.js';
import { Card, PageHead, Loading, Badge, Modal, Field, Tabs, useToast, Empty, Stat } from '../../components/ui.jsx';
import { fmtDateTime, label } from '../../lib/format.js';
import { WarehousePicker } from './Operations.jsx';

function MovementModal({ kind, wh, item, products, onClose, onSaved }) {
  const toast = useToast();
  const [run, busy] = useAction(toast);
  const [f, setF] = useState({ sku: item?.sku || '', qty: '', reference: '', reason: kind === 'receipt' ? 'Goods received' : '' });
  const save = async () => {
    const r = await run(() => post(kind === 'receipt' ? '/inventory/receipts' : '/inventory/adjustments', { ...f, qty: Number(f.qty), warehouseId: wh }),
      kind === 'receipt' ? 'Receipt recorded' : 'Adjustment recorded');
    if (r) onSaved();
  };
  return (
    <Modal title={kind === 'receipt' ? 'Record goods received' : 'Manual stock adjustment'} onClose={onClose}
      footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={busy} onClick={save}>Save</button></>}>
      <div className="form-grid">
        <Field label="SKU" full><select className="input" value={f.sku} onChange={(e) => setF({ ...f, sku: e.target.value })}>
          <option value="">Choose…</option>{products?.map((p) => <option key={p.sku} value={p.sku}>{p.sku} · {p.name}</option>)}</select></Field>
        <Field label={kind === 'receipt' ? 'Quantity received' : 'Change (+ or −)'} hint={kind === 'adjustment' ? 'Use a negative number to remove stock' : ''}>
          <input className="input" type="number" value={f.qty} onChange={(e) => setF({ ...f, qty: e.target.value })} /></Field>
        <Field label="Reference"><input className="input" value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} placeholder={kind === 'receipt' ? 'PO-4471' : 'Cycle count'} /></Field>
        <Field label="Reason" full hint={kind === 'adjustment' ? 'Required for adjustments' : ''}><input className="input" value={f.reason} onChange={(e) => setF({ ...f, reason: e.target.value })} placeholder="Damaged, cycle count, found…" /></Field>
      </div>
    </Modal>
  );
}

export default function Inventory() {
  const { user } = useAuth();
  const toast = useToast();
  const [run] = useAction(toast);
  const [wh, setWh] = useState(user.warehouseId || 1);
  const [tab, setTab] = useState('stock');
  const [f, setF] = useState({ q: '', category: '', status: '' });
  const { data: stock, reload } = useApi(`/inventory/stock${qs({ ...f, warehouseId: wh })}`);
  const { data: all } = useApi(`/inventory/stock${qs({ warehouseId: wh })}`);
  const { data: movements, reload: reloadMv } = useApi(`/inventory/movements${qs({ warehouseId: wh, limit: 80 })}`);
  const { data: products } = useApi('/inventory/products');
  const [modal, setModal] = useState(null);
  const cats = [...new Set(products?.map((p) => p.category) || [])];
  const low = all?.filter((i) => i.status !== 'in_stock') || [];
  const units = all?.reduce((s, i) => s + i.onHand, 0) || 0;
  const reserved = all?.reduce((s, i) => s + i.reserved, 0) || 0;

  return (
    <>
      <PageHead title="Inventory" sub="Stock levels by SKU and warehouse, with every movement recorded">
        <WarehousePicker value={wh} onChange={setWh} />
        <button className="btn" onClick={() => setModal({ kind: 'adjustment' })}>Adjust stock</button>
        <button className="btn primary" onClick={() => setModal({ kind: 'receipt' })}>+ Record receipt</button>
      </PageHead>
      <div className="grid g4 mb">
        <Stat label="SKUs stocked" value={all?.length ?? '–'} />
        <Stat label="Units on hand" value={units.toLocaleString()} />
        <Stat label="Reserved for shipments" value={reserved.toLocaleString()} />
        <Stat label="Low / out of stock" value={low.length} tone={low.length ? 'down' : ''} sub="Below reorder point" />
      </div>
      {low.length > 0 && <div className="callout warn mb"><div><b>Low-stock alert:</b> {low.map((i) => `${i.sku} (${i.available} available, reorder at ${i.reorderPoint})`).join(' · ')}</div></div>}
      <Card flush>
        <div style={{ padding: '0 18px' }}><Tabs tabs={[['stock', 'Stock levels'], ['movements', 'Movement history']]} value={tab} onChange={setTab} /></div>
        {tab === 'stock' && (
          <>
            <div className="row wrap" style={{ padding: '0 18px 14px' }}>
              <input className="input" style={{ width: 240 }} placeholder="Search SKU or name" value={f.q} onChange={(e) => setF({ ...f, q: e.target.value })} />
              <select className="input" style={{ width: 160 }} value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}><option value="">All categories</option>{cats.map((c) => <option key={c}>{c}</option>)}</select>
              <select className="input" style={{ width: 160 }} value={f.status} onChange={(e) => setF({ ...f, status: e.target.value })}><option value="">Any status</option><option value="in_stock">In stock</option><option value="low">Low</option><option value="out_of_stock">Out of stock</option></select>
            </div>
            {!stock ? <Loading /> : stock.length ? (
              <div className="table-wrap"><table className="t">
                <thead><tr><th>SKU</th><th>Product</th><th>Category</th><th>Warehouse</th><th className="right">On hand</th><th className="right">Reserved</th><th className="right">Available</th><th className="right">Reorder point</th><th>Status</th><th /></tr></thead>
                <tbody>{stock.map((i) => (
                  <tr key={i.id}>
                    <td className="mono">{i.sku}</td><td>{i.name}</td><td>{i.category}</td><td>{i.warehouseCode}</td>
                    <td className="right">{i.onHand}</td><td className="right">{i.reserved}</td><td className="right"><b>{i.available}</b></td>
                    <td className="right"><input className="input" type="number" style={{ width: 80, height: 28 }} defaultValue={i.reorderPoint}
                      onBlur={(e) => Number(e.target.value) !== i.reorderPoint && run(() => patch(`/inventory/stock/${i.id}`, { reorderPoint: Number(e.target.value) }), 'Reorder point saved').then(reload)} /></td>
                    <td><Badge s={i.status} /></td>
                    <td className="right nowrap"><button className="btn sm" onClick={() => setModal({ kind: 'receipt', item: i })}>Receive</button></td>
                  </tr>))}</tbody></table></div>
            ) : <Empty>No items match.</Empty>}
          </>
        )}
        {tab === 'movements' && (!movements ? <Loading /> : (
          <div className="table-wrap"><table className="t">
            <thead><tr><th>Time</th><th>SKU</th><th>Type</th><th className="right">Qty</th><th>Reference</th><th>Reason</th><th>User</th></tr></thead>
            <tbody>{movements.map((m) => (
              <tr key={m.id}><td className="nowrap">{fmtDateTime(m.created_at)}</td><td className="mono">{m.sku}</td><td><Badge tone={m.qty > 0 ? 'b-green' : 'b-amber'}>{label(m.type)}</Badge></td>
                <td className="right"><b>{m.qty > 0 ? `+${m.qty}` : m.qty}</b></td><td className="mono">{m.reference}</td><td>{m.reason}</td><td>{m.user_name}</td></tr>))}
            </tbody></table></div>
        ))}
      </Card>
      {modal && <MovementModal kind={modal.kind} item={modal.item} wh={wh} products={products} onClose={() => setModal(null)} onSaved={() => { setModal(null); reload(); reloadMv(); }} />}
    </>
  );
}
