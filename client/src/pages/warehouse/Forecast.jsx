// FR 14.1 Generate Forecast · 14.2 Show Confidence · 14.3 Show Factors · 14.4 Measure Accuracy
import { useState } from 'react';
import { ResponsiveContainer, ComposedChart, Line, Area, XAxis, YAxis, Tooltip, CartesianGrid, Legend, BarChart, Bar as RBar } from 'recharts';
import { useAuth } from '../../lib/auth.jsx';
import { useApi } from '../../lib/hooks.js';
import { qs } from '../../lib/api.js';
import { Card, PageHead, Loading, Seg, Stat, Badge } from '../../components/ui.jsx';
import { WarehousePicker } from './Operations.jsx';

export default function Forecast() {
  const { user } = useAuth();
  const [wh, setWh] = useState(user.warehouseId || 1);
  const [sku, setSku] = useState('SKU-118');
  const [days, setDays] = useState(14);
  const { data: products } = useApi('/inventory/products');
  const { data: f, loading } = useApi(`/forecast${qs({ sku, warehouseId: wh, days })}`);
  const { data: acc } = useApi(`/forecast/accuracy${qs({ warehouseId: wh })}`);

  const chart = f ? [
    ...f.history.map((h) => ({ day: h.day.slice(5), actual: h.qty })),
    ...f.daily.map((d) => ({ day: d.day.slice(5), forecast: d.qty, band: [Math.max(0, d.qty - f.confidenceBand), d.qty + f.confidenceBand] })),
  ] : [];

  return (
    <>
      <PageHead title="AI demand forecasting" sub="Trend + weekly-seasonality model trained on 120 days of sales per SKU">
        <WarehousePicker value={wh} onChange={setWh} />
        <select className="input" style={{ width: 240 }} value={sku} onChange={(e) => setSku(e.target.value)}>{products?.map((p) => <option key={p.sku} value={p.sku}>{p.sku} · {p.name}</option>)}</select>
        <Seg options={[[7, '7 days'], [14, '14 days'], [30, '30 days']]} value={days} onChange={setDays} />
      </PageHead>
      {!f || loading ? <Loading text="Running forecast model…" /> : (
        <>
          <div className="grid g4">
            <Stat label={`Forecast demand · next ${days} days`} value={Math.round(f.total)} sub={`≈ ${(f.total / days).toFixed(1)} units per day`} />
            <Stat label="Confidence" value={`${f.confidence}%`} sub={`±${f.confidenceBand} units/day (80% band)`} tone={f.confidence >= 70 ? 'up' : 'down'} />
            <Stat label="Back-test accuracy" value={`${f.accuracy.accuracyPct}%`} sub={`MAPE ${f.mape}% on the last 14 days`} />
            <Stat label="Target (NFR5)" value={f.mape <= 25 ? 'Met' : 'Not met'} sub="MAPE ≤ 25%" tone={f.mape <= 25 ? 'up' : 'down'} />
          </div>
          <div className="grid g-2-1 mt">
            <Card title="Historical demand and forecast" sub="Last 60 days of actual sales, then the forecast with its confidence band">
              <div style={{ height: 320 }}>
                <ResponsiveContainer>
                  <ComposedChart data={chart} margin={{ left: -10, right: 10 }}>
                    <CartesianGrid stroke="#eef3f2" vertical={false} />
                    <XAxis dataKey="day" tick={{ fontSize: 11 }} interval={Math.ceil(chart.length / 12)} />
                    <YAxis tick={{ fontSize: 11 }} />
                    <Tooltip />
                    <Legend />
                    <Area dataKey="band" name="Confidence band" stroke="none" fill="#14a38b" fillOpacity={0.15} />
                    <Line dataKey="actual" name="Actual" stroke="#0f2e33" dot={false} strokeWidth={1.6} />
                    <Line dataKey="forecast" name="Forecast" stroke="#14a38b" dot={false} strokeWidth={2.4} strokeDasharray="5 4" />
                  </ComposedChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card title="What drives this forecast" sub="Largest impact first">
              <div className="list">
                {f.factors.map((x) => (
                  <div key={x.factor} className="list-item" style={{ alignItems: 'flex-start' }}>
                    <Badge tone={x.impact >= 0 ? 'b-green' : 'b-amber'}>{x.impact >= 0 ? '+' : ''}{x.impact}%</Badge>
                    <div><b>{x.factor}</b><div className="muted small">{x.text}</div></div>
                  </div>
                ))}
              </div>
            </Card>
          </div>
          <div className="grid g2 mt">
            <Card title="Forecast vs actual (back-test)" sub="Model trained without the last 14 days, then compared with what really sold">
              <div style={{ height: 240 }}>
                <ResponsiveContainer>
                  <BarChart data={f.accuracy.test.map((t) => ({ ...t, day: t.day.slice(5) }))} margin={{ left: -10 }}>
                    <CartesianGrid stroke="#eef3f2" vertical={false} /><XAxis dataKey="day" tick={{ fontSize: 11 }} /><YAxis tick={{ fontSize: 11 }} /><Tooltip /><Legend />
                    <RBar dataKey="actual" name="Actual" fill="#0f2e33" radius={[3, 3, 0, 0]} />
                    <RBar dataKey="predicted" name="Forecast" fill="#14a38b" radius={[3, 3, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </Card>
            <Card title="Accuracy by SKU" sub={acc ? `Average MAPE ${acc.averageMape}% · ${acc.meetsTarget ? 'meets' : 'misses'} the 25% target` : ''} flush>
              {acc ? (
                <table className="t"><thead><tr><th>SKU</th><th className="right">MAPE</th><th className="right">Accuracy</th><th className="right">Confidence</th></tr></thead>
                  <tbody>{acc.skus.map((s) => (
                    <tr key={s.sku} className="click" onClick={() => setSku(s.sku)}><td className="mono">{s.sku}</td><td className="right">{s.mape}%</td><td className="right">{s.accuracyPct}%</td><td className="right">{s.confidence}%</td></tr>))}</tbody></table>
              ) : <Loading />}
            </Card>
          </div>
        </>
      )}
    </>
  );
}
