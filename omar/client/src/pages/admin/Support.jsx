// Support inbox for administrators – replies to FR 8.3 support requests.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi, useAction } from '../../lib/hooks.js';
import { post } from '../../lib/api.js';
import { Card, PageHead, Loading, Badge, Empty, useToast } from '../../components/ui.jsx';
import { fmtDateTime } from '../../lib/format.js';

export default function AdminSupport() {
  const toast = useToast();
  const [run, busy] = useAction(toast);
  const { data, reload } = useApi('/portal/tickets', { interval: 30000 });
  const [reply, setReply] = useState({});
  return (
    <>
      <PageHead title="Support requests" sub="Customer requests raised from the portal" />
      <Card flush>
        {!data ? <Loading /> : data.length ? (
          <div style={{ padding: '0 18px' }} className="list">{data.map((t) => (
            <div key={t.id} className="list-item" style={{ alignItems: 'flex-start' }}>
              <div className="grow">
                <div className="row between"><b>#{t.id} · {t.subject}</b><Badge s={t.status} /></div>
                <div className="muted small">{t.customer_name} · {t.shipment_id ? <Link to={`/admin/shipments/${t.shipment_id}`}>{t.tracking_no}</Link> : 'general'} · {fmtDateTime(t.created_at)}</div>
                <p style={{ margin: '6px 0' }}>{t.text}</p>
                {t.reply ? <div className="callout small"><div><b>Reply:</b> {t.reply}</div></div> : (
                  <div className="row">
                    <input className="input" placeholder="Write a reply…" value={reply[t.id] || ''} onChange={(e) => setReply({ ...reply, [t.id]: e.target.value })} />
                    <button className="btn primary" disabled={busy || !reply[t.id]} onClick={async () => { if (await run(() => post(`/portal/tickets/${t.id}/reply`, { reply: reply[t.id], close: true }), 'Reply sent to the customer')) reload(); }}>Reply & close</button>
                  </div>
                )}
              </div>
            </div>))}</div>
        ) : <Empty>No support requests.</Empty>}
      </Card>
    </>
  );
}
