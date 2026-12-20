// FR 8.3 Support Request – linked to a shipment, raised in one step.
import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useApi, useAction } from '../../lib/hooks.js';
import { post } from '../../lib/api.js';
import { Card, PageHead, Loading, Badge, Empty, Field, useToast } from '../../components/ui.jsx';
import { fmtDateTime } from '../../lib/format.js';

export default function Support() {
  const [params] = useSearchParams();
  const toast = useToast();
  const [run, busy] = useAction(toast);
  const { data: tickets, reload } = useApi('/portal/tickets');
  const { data: shipments } = useApi('/shipments?limit=100');
  const [f, setF] = useState({ shipmentId: params.get('shipment') || '', subject: '', text: '' });
  const submit = async (e) => {
    e.preventDefault();
    const r = await run(() => post('/portal/tickets', { ...f, shipmentId: f.shipmentId ? Number(f.shipmentId) : null }), (t) => `Support request #${t.id} sent`);
    if (r) { setF({ shipmentId: '', subject: '', text: '' }); reload(); }
  };
  return (
    <>
      <PageHead title="Support" sub="Our team replies in the portal and by email." />
      <div className="grid g-1-2">
        <Card title="New support request">
          <form className="col" onSubmit={submit}>
            <Field label="Shipment (optional)"><select className="input" value={f.shipmentId} onChange={(e) => setF({ ...f, shipmentId: e.target.value })}>
              <option value="">Not about a specific shipment</option>
              {shipments?.map((s) => <option key={s.id} value={s.id}>{s.tracking_no} · {s.recipient_name}, {s.city}</option>)}
            </select></Field>
            <Field label="Subject"><input className="input" required value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} /></Field>
            <Field label="Message"><textarea className="input" required value={f.text} onChange={(e) => setF({ ...f, text: e.target.value })} /></Field>
            <button className="btn primary" disabled={busy}>Send request</button>
          </form>
        </Card>
        <Card title="My requests" flush>
          {!tickets ? <Loading /> : tickets.length ? (
            <div style={{ padding: '0 18px' }} className="list">{tickets.map((t) => (
              <div key={t.id} className="list-item top" style={{ alignItems: 'flex-start' }}>
                <div className="grow">
                  <div className="row between"><b>#{t.id} · {t.subject}</b><Badge s={t.status} /></div>
                  <div className="muted small">{t.tracking_no ? `${t.tracking_no} · ` : ''}{fmtDateTime(t.created_at)}</div>
                  <p style={{ margin: '6px 0' }}>{t.text}</p>
                  {t.reply && <div className="callout small"><div><b>ASLS support:</b> {t.reply}</div></div>}
                </div>
              </div>))}</div>
          ) : <Empty>No requests yet.</Empty>}
        </Card>
      </div>
    </>
  );
}
