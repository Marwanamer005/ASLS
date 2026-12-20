// FR 8.2 Delivery History with proof of delivery view / download.
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useApi } from '../../lib/hooks.js';
import { get } from '../../lib/api.js';
import { Card, PageHead, Loading, Badge, Empty, Modal } from '../../components/ui.jsx';
import { fmtDate, fmtDateTime, fmtTime, money, label } from '../../lib/format.js';

export default function History() {
  const { data } = useApi('/portal/history');
  const [proof, setProof] = useState(null);
  const open = async (s, p) => setProof({ ...p, shipment: s, data: (await get(`/portal/shipments/${s.id}/proofs/${p.id}`)).data });
  if (!data) return <Loading />;
  return (
    <>
      <PageHead title="Delivery history" sub={`${data.length} closed shipments`} />
      <Card flush>
        {data.length ? (
          <div className="table-wrap"><table className="t">
            <thead><tr><th>Shipment</th><th>Recipient</th><th>Window</th><th>Result</th><th>Delivered</th><th>Proof of delivery</th><th className="right">Price</th></tr></thead>
            <tbody>{data.map((s) => (
              <tr key={s.id}>
                <td><Link className="mono" to={`/customer/shipments/${s.id}`}>{s.tracking_no}</Link></td>
                <td>{s.recipient_name}, {s.city}</td>
                <td>{fmtDate(s.window_date)}</td>
                <td><Badge s={s.status} /></td>
                <td>{s.delivered_at ? fmtTime(s.delivered_at) : '–'}</td>
                <td>{s.proofs.length ? s.proofs.map((p) => <button key={p.id} className="btn sm" onClick={() => open(s, p)}>{label(p.type)}</button>) : <span className="muted">–</span>}</td>
                <td className="right">{money(s.price)}</td>
              </tr>))}
            </tbody></table></div>
        ) : <Empty>No delivered shipments yet.</Empty>}
      </Card>
      {proof && (
        <Modal title={`Proof of delivery · ${proof.shipment.tracking_no}`} onClose={() => setProof(null)}
          footer={<a className="btn primary" href={proof.data} download={`${proof.shipment.tracking_no}-${proof.type}.png`}>Download</a>}>
          <img src={proof.data} alt="Proof" style={{ width: '100%', minHeight: 120, border: '1px solid var(--line)', borderRadius: 8 }} />
          <p className="muted small">Received by {proof.recipient_name || '–'} · {fmtDateTime(proof.created_at)}</p>
        </Modal>
      )}
    </>
  );
}
