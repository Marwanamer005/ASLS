// Outbound orders of the warehouse (read view of FR 5.4 for warehouse managers).
import { useState } from 'react';
import { useAuth } from '../../lib/auth.jsx';
import { useApi } from '../../lib/hooks.js';
import { qs } from '../../lib/api.js';
import { Card, PageHead, Loading } from '../../components/ui.jsx';
import ShipmentTable from '../../components/ShipmentTable.jsx';
import { ShipmentFilters } from '../customer/Shipments.jsx';
import { WarehousePicker } from './Operations.jsx';

export default function OutboundOrders() {
  const { user } = useAuth();
  const [wh, setWh] = useState(user.warehouseId || 1);
  const [f, setF] = useState({ q: '', status: 'active', from: '', to: '' });
  const { data } = useApi(`/shipments${qs({ ...f, warehouseId: wh })}`);
  return (
    <>
      <PageHead title="Outbound orders" sub="Shipments fulfilled by this warehouse"><WarehousePicker value={wh} onChange={setWh} /></PageHead>
      <Card flush>
        <ShipmentFilters f={f} setF={setF} />
        {data ? <ShipmentTable rows={data} base="/warehouse/shipments" showCustomer /> : <Loading />}
      </Card>
    </>
  );
}
