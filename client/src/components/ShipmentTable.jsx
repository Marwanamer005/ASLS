import { useNavigate } from 'react-router-dom';
import { Badge, Empty } from './ui.jsx';
import { fmtDate, fmtTime, hm, money } from '../lib/format.js';

export default function ShipmentTable({ rows, base, showCustomer, showWarehouse }) {
  const nav = useNavigate();
  if (!rows?.length) return <Empty>No shipments match these filters.</Empty>;
  return (
    <div className="table-wrap">
      <table className="t">
        <thead><tr>
          <th>Shipment</th>{showCustomer && <th>Customer</th>}<th>Recipient</th><th>Route</th>{showWarehouse && <th>Warehouse</th>}
          <th>Service</th><th>Window</th><th>Status</th><th>ETA</th><th>Risk</th><th className="right">Price</th>
        </tr></thead>
        <tbody>
          {rows.map((s) => (
            <tr key={s.id} className="click" onClick={() => nav(`${base}/${s.id}`)}>
              <td><b className="mono">{s.tracking_no}</b></td>
              {showCustomer && <td>{s.customer_name}</td>}
              <td>{s.recipient_name}</td>
              <td className="nowrap">{s.warehouse_code} → {s.city}</td>
              {showWarehouse && <td>{s.warehouse_code}</td>}
              <td><Badge tone={s.service_level === 'express' ? 'b-blue' : 'b-gray'} s={s.service_level} /></td>
              <td className="nowrap">{fmtDate(s.window_date)} · {hm(s.window_start)}–{hm(s.window_end)}</td>
              <td><Badge s={s.status} /></td>
              <td className="nowrap">{s.status === 'delivered' ? `✓ ${fmtTime(s.delivered_at)}` : s.predicted_eta ? fmtTime(s.predicted_eta) : '–'}</td>
              <td>{s.risk && !['delivered', 'failed', 'cancelled'].includes(s.status) ? <Badge s={s.risk}>{s.risk === 'at_risk' ? `At risk ${Math.round(s.delay_probability * 100)}%` : 'On schedule'}</Badge> : '–'}</td>
              <td className="right">{money(s.price)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
