// FR 3.1 Show KPIs · 3.2 Filter Analytics · 3.3 Export Report · 3.4 Schedule Report
import { useState } from 'react';
import { ResponsiveContainer, LineChart, Line, BarChart, Bar, XAxis, YAxis, Tooltip, CartesianGrid, Legend } from 'recharts';
import { useApi, useAction } from '../../lib/hooks.js';
import { download, post, del, qs } from '../../lib/api.js';
import { Card, PageHead, Loading, Stat, Field, useToast, Empty } from '../../components/ui.jsx';
import { addDays, fmtDateTime, money, pct, todayLocal, label } from '../../lib/format.js';

export default function Analytics() {
  const toast = useToast();
  const [run, busy] = useAction(toast);
  const [f, setF] = useState({ from: addDays(todayLocal(), -29), to: todayLocal(), warehouseId: '', service: '' });
  const { data } = useApi(`/analytics/kpis${qs(f)}`);
  const { data: schedules, reload } = useApi('/analytics/schedules');
  const [s, setS] = useState({ frequency: 'weekly', email: 'ops@lonestar.example' });
  const k = data?.kpis;
  return (
    <>
      <PageHead title="Analytics & reports" sub="Delivery KPIs from live operational data">
        <button className="btn" onClick={() => run(() => download(`/analytics/export${qs({ ...f, format: 'csv' })}`, `asls-report-${f.from}-${f.to}.csv`), 'CSV exported')}>Export CSV</button>
        <button className="btn primary" onClick={() => run(() => download(`/analytics/export${qs({ ...f, format: 'pdf' })}`, `asls-report-${f.from}-${f.to}.pdf`), 'PDF exported')}>Export PDF</button>
      </PageHead>
      <Card>
        <div className="row wrap">
          <Field label="From"><input className="input" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></Field>
          <Field label="To"><input className="input" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></Field>
          <Field label="Warehouse"><select className="input" value={f.warehouseId} onChange={(e) => setF({ ...f, warehouseId: e.target.value })}><option value="">All</option><option value="1">AUS</option><option value="2">DAL</option><option value="3">SAT</option></select></Field>
          <Field label="Service type"><select className="input" value={f.service} onChange={(e) => setF({ ...f, service: e.target.value })}><option value="">All</option><option value="standard">Standard</option><option value="express">Express</option></select></Field>
        </div>
      </Card>
      {!data ? <Loading /> : (
        <>
          <div className="grid g4 mt">
            <Stat label="On-time delivery" value={pct(k.onTimePct)} sub="Target ≥ 95%" tone={k.onTimePct >= 95 ? 'up' : 'down'} />
            <Stat label="Cost per delivery" value={money(k.costPerDelivery)} sub="Route cost ÷ delivered" />
            <Stat label="Fleet utilization" value={pct(k.fleetUtilizationPct)} sub={`Load factor ${pct(k.loadUtilizationPct)}`} />
            <Stat label="Average delivery time" value={`${k.avgDeliveryMin} min`} sub="Dispatch → delivered" />
          </div>
          <div className="grid g4 mt">
            <Stat label="Delivered" value={k.delivered} sub={`of ${k.total} shipments`} />
            <Stat label="Failed" value={k.failed} tone={k.failed ? 'down' : ''} />
            <Stat label="AI route savings" value={money(k.routeSavingsUsd)} sub={`${k.routeSavingsKm} km saved`} tone="up" />
            <Stat label="Active now" value={k.active} />
          </div>
          <div className="grid g-2-1 mt">
            <Card title="Deliveries and on-time % per day">
              <div style={{ height: 300 }}>
                <ResponsiveContainer>
                  <LineChart data={data.trend.map((t) => ({ ...t, day: t.day.slice(5), on_time_pct: t.on_time_pct === null ? null : Number(t.on_time_pct) }))} margin={{ left: -10, right: 10 }}>
                    <CartesianGrid stroke="#eef3f2" vertical={false} /><XAxis dataKey="day" tick={{ fontSize: 11 }} /><YAxis yAxisId="l" tick={{ fontSize: 11 }} /><YAxis yAxisId="r" orientation="right" domain={[60, 100]} tick={{ fontSize: 11 }} /><Tooltip /><Legend />
                    <Line yAxisId="l" dataKey="delivered" name="Delivered" stroke="#0f2e33" strokeWidth={2} dot={false} />
                    <Line yAxisId="l" dataKey="failed" name="Failed" stroke="#c2412d" strokeWidth={1.5} dot={false} />
                    <Line yAxisId="r" dataKey="on_time_pct" name="On-time %" stroke="#14a38b" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card title="By warehouse">
              <div style={{ height: 300 }}>
                <ResponsiveContainer>
                  <BarChart data={data.byWarehouse} margin={{ left: -10 }}>
                    <CartesianGrid stroke="#eef3f2" vertical={false} /><XAxis dataKey="code" /><YAxis tick={{ fontSize: 11 }} /><Tooltip /><Legend />
                    <Bar dataKey="shipments" name="Shipments" fill="#9bc9bf" radius={[4, 4, 0, 0]} /><Bar dataKey="delivered" name="Delivered" fill="#0f8a75" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
          </div>
        </>
      )}
      <Card title="Scheduled reports" sub="Emailed automatically with the KPIs of the last week or month" className="mt">
        <div className="row wrap" style={{ alignItems: 'flex-end' }}>
          <Field label="Frequency"><select className="input" value={s.frequency} onChange={(e) => setS({ ...s, frequency: e.target.value })}><option value="weekly">Weekly</option><option value="monthly">Monthly</option></select></Field>
          <Field label="Email to"><input className="input" style={{ width: 260 }} value={s.email} onChange={(e) => setS({ ...s, email: e.target.value })} /></Field>
          <button className="btn primary" disabled={busy} onClick={async () => { if (await run(() => post('/analytics/schedules', s), 'Report scheduled')) reload(); }}>Schedule report</button>
        </div>
        {schedules?.length ? (
          <table className="t mt"><thead><tr><th>Report</th><th>Frequency</th><th>Email</th><th>Next run</th><th>Last run</th><th /></tr></thead>
            <tbody>{schedules.map((x) => (
              <tr key={x.id}><td>{label(x.report)}</td><td>{label(x.frequency)}</td><td>{x.email}</td><td>{fmtDateTime(x.next_run)}</td><td>{x.last_run ? fmtDateTime(x.last_run) : '–'}</td>
                <td className="right nowrap"><button className="btn sm" onClick={async () => { await run(() => post(`/analytics/schedules/${x.id}/run`), (r) => `Report sent to ${r.to}`); reload(); }}>Send now</button>{' '}
                  <button className="btn sm danger" onClick={async () => { await run(() => del(`/analytics/schedules/${x.id}`), 'Schedule removed'); reload(); }}>Remove</button></td></tr>))}</tbody></table>
        ) : <Empty>No scheduled reports.</Empty>}
      </Card>
    </>
  );
}
