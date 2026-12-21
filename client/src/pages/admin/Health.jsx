// FR 4.5 Show Health – availability, latency and error rate per service; AI model quality (NFR5).
import { useApi, useAction } from '../../lib/hooks.js';
import { post } from '../../lib/api.js';
import { Card, PageHead, Loading, Badge, Stat, useToast } from '../../components/ui.jsx';

export default function Health() {
  const toast = useToast();
  const [run, busy] = useAction(toast);
  const { data, reload } = useApi('/settings/health', { interval: 10000 });
  const { data: model, reload: reloadModel } = useApi('/predictions/model');
  if (!data) return <Loading />;
  const maps = data.gateways.find((g) => g.name === 'Maps Gateway');
  const up = Math.floor(data.deployment.uptimeSec / 3600);
  return (
    <>
      <PageHead title="System health & delivery" sub="Live metrics from every service · refreshes every 10 s">
        <button className="btn" disabled={busy} onClick={async () => { await run(() => post('/predictions/run'), (r) => `Re-predicted ${r.evaluated} shipments · ${r.newlyAtRisk} newly at risk`); }}>Run AI predictions now</button>
      </PageHead>
      <div className="grid g4">
        <Stat label="Services healthy" value={`${data.services.filter((s) => s.status === 'healthy').length}/${data.services.length}`} />
        <Stat label="Database" value={data.database.ok ? 'Online' : 'Down'} sub={`Ping ${data.database.latencyMs} ms · MySQL`} tone={data.database.ok ? 'up' : 'down'} />
        <Stat label="Uptime" value={`${up}h ${Math.floor((data.deployment.uptimeSec % 3600) / 60)}m`} sub={`${data.deployment.environment} · ${data.deployment.node}`} />
        <Stat label="Deployed commit" value={data.deployment.commit} sub={`v${data.deployment.version}`} />
      </div>
      <div className="grid g-2-1 mt">
        <Card title="Platform services" sub="One row per service of the Level 1 container diagram" flush>
          <table className="t">
            <thead><tr><th>Service</th><th className="right">Requests</th><th className="right">Avg latency</th><th className="right">p95</th><th className="right">Error rate</th><th className="right">Availability</th><th>Status</th></tr></thead>
            <tbody>{data.services.map((s) => (
              <tr key={s.name}><td><b>{s.name}</b></td><td className="right">{s.requests}</td><td className="right">{s.avgLatencyMs} ms</td><td className="right">{s.p95LatencyMs} ms</td>
                <td className="right">{s.errorRate}%</td><td className="right">{s.availability}%</td><td><Badge s={s.status} /></td></tr>))}</tbody>
          </table>
          <p className="muted small" style={{ padding: '0 18px 12px' }}>NFR1 target: 95% of API requests under 500 ms. Docker / Render restart a failed service automatically (NFR3).</p>
        </Card>
        <div className="col">
          <Card title="External gateways">
            {data.gateways.map((g) => (
              <div key={g.name} className="list-item"><Badge s={g.ok ? 'healthy' : 'degraded'}>{g.ok ? 'OK' : 'Degraded'}</Badge><div className="grow"><b>{g.name}</b><div className="muted small">{g.note}</div></div></div>
            ))}
            <button className="btn sm mt" onClick={async () => { await run(() => post('/settings/maps-outage', { outage: maps.ok }), maps.ok ? 'Maps outage simulated – routing uses cached distances' : 'Maps Gateway restored'); reload(); }}>
              {maps.ok ? 'Simulate Maps Gateway outage' : 'Restore Maps Gateway'}
            </button>
          </Card>
          <Card title="AI model quality (NFR5)">
            {model ? (
              <dl className="kv">
                <dt>ETA model MAE</dt><dd>{model.mae} min {model.meetsTarget ? <Badge s="healthy">≤ 15 target met</Badge> : <Badge s="degraded">Above target</Badge>}</dd>
                <dt>RMSE (risk σ)</dt><dd>{model.rmse} min</dd>
                <dt>Train / held-out test</dt><dd>{model.trainSize} / {model.testSize}</dd>
                <dt>Features</dt><dd className="small">{model.features.join(', ')}</dd>
              </dl>
            ) : <Loading />}
            <button className="btn sm mt" onClick={async () => { await run(() => post('/predictions/train'), 'ETA model retrained'); reloadModel(); }}>Retrain ETA model</button>
          </Card>
          <Card title="Demo data">
            <p className="muted small">Rebuilds every table with fresh synthetic data whose delivery windows start from the current hour. Use it right before recording the demo. Everyone is signed out.</p>
            <button className="btn danger" disabled={busy} onClick={async () => { if (window.confirm('Reset all demo data? This deletes every change made in the app.')) { const r = await run(() => post('/settings/demo-reset')); if (r) { toast(r.message); setTimeout(() => window.location.assign('/sign-in'), 1200); } } }}>Reset demo data</button>
          </Card>
        </div>
      </div>
      <Card title="Provided interfaces in the container" sub="Each service registers the interfaces it provides; others resolve them by name (dependency inversion)" className="mt">
        <div className="row wrap gap-s">{data.deployment.interfaces.map((i) => <span key={i} className="badge b-gray plain mono">{i}</span>)}</div>
      </Card>
    </>
  );
}
