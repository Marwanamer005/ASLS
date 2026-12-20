// FR 5.1 Create Shipment · 5.2 Validate Address · 5.5 Link Products · 5.6 Check Stock
// Follows the "Manage Shipments" use case: form → verify address → check stock → summary with price → confirm.
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useApi } from '../../lib/hooks.js';
import { post, qs } from '../../lib/api.js';
import { Card, Field, PageHead, Loading, useToast, Seg } from '../../components/ui.jsx';
import { addDays, money, todayLocal } from '../../lib/format.js';

export default function CreateShipment() {
  const nav = useNavigate();
  const toast = useToast();
  const { data: warehouses } = useApi('/inventory/warehouses');
  const { data: prefs } = useApi('/portal/preferences');
  const [f, setF] = useState({
    recipientName: '', recipientPhone: '', address: '', city: '', warehouseId: 1, serviceLevel: 'standard',
    windowDate: addDays(todayLocal(), 1), windowStart: '09:00', windowEnd: '13:00', weightKg: '', instructions: '',
    lines: [{ sku: '', qty: 1 }],
  });
  const { data: availability } = useApi(`/inventory/availability${qs({ warehouseId: f.warehouseId })}`);
  const [addr, setAddr] = useState(null);
  const [quote, setQuote] = useState(null);
  const [problems, setProblems] = useState(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (prefs) setF((x) => ({ ...x, address: x.address || prefs.default_address || '', city: x.city || prefs.default_city || '', instructions: x.instructions || prefs.instructions || '' }));
  }, [prefs]);

  const set = (k) => (e) => { setF({ ...f, [k]: e.target.value }); setQuote(null); };
  const avail = useMemo(() => Object.fromEntries((availability || []).map((a) => [a.sku, a])), [availability]);
  const products = availability || [];
  const estWeight = f.lines.reduce((s, l) => s + (Number(l.qty) || 0) * 1.5, 0);

  // FR 5.2: check the address as soon as street and city are filled in
  const verify = async (address = f.address, city = f.city) => {
    if (!address || !city) return;
    try { setAddr(await post('/shipments/verify-address', { address, city })); } catch { /* ignore */ }
  };

  const body = () => ({ ...f, warehouseId: Number(f.warehouseId), weightKg: Number(f.weightKg || estWeight.toFixed(1)), lines: f.lines.filter((l) => l.sku).map((l) => ({ sku: l.sku, qty: Number(l.qty) })) });

  const review = async (e) => {
    e.preventDefault(); setBusy(true); setProblems(null);
    try { setQuote(await post('/shipments/quote', body())); }
    catch (err) { setProblems(err.details ? err.details : { message: err.message }); }
    finally { setBusy(false); }
  };
  const confirm = async () => {
    setBusy(true);
    try {
      const r = await post('/shipments', body());
      toast(`Shipment ${r.shipment.tracking_no} confirmed`);
      nav(`/customer/shipments/${r.shipment.id}`);
    } catch (err) { setProblems(err.details || { message: err.message }); setQuote(null); }
    finally { setBusy(false); }
  };

  if (!warehouses) return <Loading />;
  const lineProblem = (sku) => problems?.stock?.find((m) => m.sku === sku);

  return (
    <>
      <PageHead title="Create a shipment" sub="Shipments & orders / New shipment" />
      <form className="grid g-2-1" onSubmit={review}>
        <div className="col">
          <Card title="1 · Sender & recipient">
            <div className="form-grid">
              <Field label="Recipient name"><input className="input" required value={f.recipientName} onChange={set('recipientName')} /></Field>
              <Field label="Recipient phone"><input className="input" value={f.recipientPhone} onChange={set('recipientPhone')} placeholder="+1 214 555 0126" /></Field>
              <Field label="Street address" hint={addr && !addr.valid ? addr.issues.join('. ') : addr?.valid ? `✓ Address verified · zone ${addr.zone}` : 'House number and street'} bad={addr && !addr.valid}>
                <input className={`input ${addr && !addr.valid ? 'bad' : ''}`} required value={f.address} onChange={(e) => { set('address')(e); setAddr(null); }} onBlur={() => verify()} />
              </Field>
              <Field label="City"><input className={`input ${addr && !addr.valid ? 'bad' : ''}`} required value={f.city} onChange={(e) => { set('city')(e); setAddr(null); }} onBlur={() => verify()} list="cities" />
                <datalist id="cities">{(addr?.serviceCities || ['Austin', 'Dallas', 'San Antonio', 'Round Rock', 'Plano', 'Fort Worth']).map((c) => <option key={c} value={c} />)}</datalist>
              </Field>
              {addr?.suggestion && (
                <div className="full callout warn">Did you mean <b>{addr.suggestion.address}, {addr.suggestion.city}</b>?
                  <button type="button" className="btn sm" style={{ marginLeft: 'auto' }} onClick={() => { setF({ ...f, city: addr.suggestion.city }); setQuote(null); verify(f.address, addr.suggestion.city); }}>Use it</button></div>
              )}
              <Field label="Delivery instructions" full><input className="input" value={f.instructions} onChange={set('instructions')} placeholder="e.g. Receiving entrance – Dock B" /></Field>
            </div>
          </Card>
          <Card title="2 · Products & inventory" sub="Stock is checked at the fulfilment warehouse and reserved when you confirm.">
            <div className="form-grid">
              <Field label="Fulfilment warehouse"><select className="input" value={f.warehouseId} onChange={set('warehouseId')}>{warehouses.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}</select></Field>
              <Field label="Total weight (kg)" hint={f.weightKg ? '' : `Estimated ${estWeight.toFixed(1)} kg if left empty`}><input className="input" type="number" min="0.1" step="0.1" value={f.weightKg} onChange={set('weightKg')} /></Field>
            </div>
            {f.lines.map((l, i) => {
              const a = avail[l.sku]; const p = lineProblem(l.sku);
              return (
                <div key={i} className="row mt" style={{ alignItems: 'flex-end' }}>
                  <Field label={`Product ${i + 1}`}><select className={`input ${p ? 'bad' : ''}`} value={l.sku} onChange={(e) => { const lines = [...f.lines]; lines[i] = { ...l, sku: e.target.value }; setF({ ...f, lines }); setQuote(null); }}>
                    <option value="">Choose SKU…</option>
                    {products.map((x) => <option key={x.sku} value={x.sku}>{x.sku} · {x.name} ({x.available} available)</option>)}
                  </select></Field>
                  <Field label="Qty" hint={p ? `Only ${p.available} available` : a ? `${a.available} in stock` : ''} bad={!!p}>
                    <input className={`input ${p || (a && Number(l.qty) > a.available) ? 'bad' : ''}`} type="number" min="1" style={{ width: 110 }} value={l.qty} onChange={(e) => { const lines = [...f.lines]; lines[i] = { ...l, qty: e.target.value }; setF({ ...f, lines }); setQuote(null); }} />
                  </Field>
                  {f.lines.length > 1 && <button type="button" className="btn ghost" onClick={() => setF({ ...f, lines: f.lines.filter((_, k) => k !== i) })}>✕</button>}
                </div>
              );
            })}
            <button type="button" className="btn sm mt" onClick={() => setF({ ...f, lines: [...f.lines, { sku: '', qty: 1 }] })}>+ Add product</button>
          </Card>
          <Card title="3 · Service & delivery window">
            <div className="form-grid">
              <Field label="Service level"><Seg options={[['standard', 'Standard ground'], ['express', 'Express']]} value={f.serviceLevel} onChange={(v) => { setF({ ...f, serviceLevel: v }); setQuote(null); }} /></Field>
              <Field label="Delivery date"><input className="input" type="date" min={todayLocal()} value={f.windowDate} onChange={set('windowDate')} /></Field>
              <Field label="Window start (CT)"><input className="input" type="time" value={f.windowStart} onChange={set('windowStart')} /></Field>
              <Field label="Window end (CT)"><input className="input" type="time" value={f.windowEnd} onChange={set('windowEnd')} /></Field>
            </div>
          </Card>
        </div>
        <div className="col">
          <Card title="Order summary">
            {problems && (
              <div className="callout bad mb"><div>
                <b>Cannot create shipment</b>
                {problems.message && <div>{problems.message}</div>}
                {problems.address && <div>Address: {problems.address.issues.join('. ')}{problems.address.suggestion && ` – did you mean ${problems.address.suggestion.city}?`}</div>}
                {problems.stock?.map((m) => <div key={m.sku}>{m.sku}: you asked for {m.requested}, only {m.available} available</div>)}
              </div></div>
            )}
            {quote ? (
              <>
                <dl className="kv">
                  <dt>Recipient</dt><dd>{quote.shipment.recipient_name}</dd>
                  <dt>Address</dt><dd>{quote.shipment.address}, {quote.shipment.city}</dd>
                  <dt>Zone</dt><dd>{quote.shipment.zone}</dd>
                  <dt>From</dt><dd>{quote.warehouse.name}</dd>
                  <dt>Distance</dt><dd>{quote.pricing.km} km</dd>
                  <dt>Delivery</dt><dd>{quote.estimatedDelivery}</dd>
                </dl>
                <hr className="sep" />
                <dl className="kv">
                  <dt>Base transport</dt><dd>{money(quote.pricing.parts.base)}</dd>
                  <dt>Weight ({quote.shipment.weight_kg} kg)</dt><dd>{money(quote.pricing.parts.weight)}</dd>
                  <dt>Distance</dt><dd>{money(quote.pricing.parts.distance)}</dd>
                  {quote.pricing.parts.expressSurcharge && <><dt>Express surcharge</dt><dd>{money(quote.pricing.parts.expressSurcharge)}</dd></>}
                  <dt><b>Total</b></dt><dd style={{ fontSize: 18 }}>{money(quote.pricing.total)}</dd>
                </dl>
                <button type="button" className="btn primary lg block mt" disabled={busy} onClick={confirm}>{busy ? 'Confirming…' : 'Confirm shipment'}</button>
                <p className="muted small">Confirming saves the shipment, reserves the stock and gives you a tracking number.</p>
              </>
            ) : (
              <>
                <p className="muted">Fill in the form and press Review to verify the address, check stock and see the price.</p>
                <button className="btn primary lg block" disabled={busy}>{busy ? 'Checking…' : 'Review shipment →'}</button>
              </>
            )}
          </Card>
          <div className="callout info small">Pricing: Standard = $8 base + $1.20/kg + $0.22/km. Express adds $15. (Strategy pattern – PricingPolicy)</div>
        </div>
      </form>
    </>
  );
}
