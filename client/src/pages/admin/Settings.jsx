// FR 4.1 Set Rules · FR 4.2 Set Organization
import { useEffect, useState } from 'react';
import { useApi, useAction } from '../../lib/hooks.js';
import { put, post, patch, del } from '../../lib/api.js';
import { Card, PageHead, Loading, Field, useToast, Empty } from '../../components/ui.jsx';
import { label } from '../../lib/format.js';

export default function Settings() {
  const toast = useToast();
  const [run, busy] = useAction(toast);
  const { data: org } = useApi('/settings/organization');
  const { data: rules, reload } = useApi('/settings/rules');
  const [o, setO] = useState(null);
  const [r, setR] = useState({ name: '', trigger: 'shipment.at_risk', action: 'notify_admin' });
  useEffect(() => { if (org) setO(org); }, [org]);
  if (!o) return <Loading />;
  return (
    <>
      <PageHead title="Settings & automation" sub="Organization defaults and automation rules" />
      <div className="grid g-1-2">
        <Card title="Organization">
          <div className="col">
            <Field label="Organization name"><input className="input" value={o.name} onChange={(e) => setO({ ...o, name: e.target.value })} /></Field>
            <Field label="Time zone"><select className="input" value={o.timeZone} onChange={(e) => setO({ ...o, timeZone: e.target.value })}>
              {['America/Chicago', 'America/New_York', 'America/Denver', 'America/Los_Angeles', 'Africa/Cairo', 'Europe/London'].map((z) => <option key={z}>{z}</option>)}</select></Field>
            <Field label="Units"><select className="input" value={o.units} onChange={(e) => setO({ ...o, units: e.target.value })}><option value="metric">Metric (km, kg)</option><option value="imperial">Imperial (mi, lb)</option></select></Field>
            <div className="form-grid">
              <Field label="Default window start"><input className="input" type="time" value={o.defaultWindowStart} onChange={(e) => setO({ ...o, defaultWindowStart: e.target.value })} /></Field>
              <Field label="Default window end"><input className="input" type="time" value={o.defaultWindowEnd} onChange={(e) => setO({ ...o, defaultWindowEnd: e.target.value })} /></Field>
            </div>
            <Field label="Session timeout" hint="Fixed at 15 minutes of inactivity (FR 1.5)"><input className="input" value={`${o.sessionTimeoutMin} minutes`} disabled /></Field>
            <button className="btn primary" disabled={busy} onClick={() => run(() => put('/settings/organization', o), 'Organization settings saved')}>Save settings</button>
          </div>
        </Card>
        <Card title="Automation rules" sub="When a trigger happens, the action runs automatically">
          <div className="row wrap" style={{ alignItems: 'flex-end' }}>
            <Field label="Rule name"><input className="input" style={{ width: 220 }} value={r.name} onChange={(e) => setR({ ...r, name: e.target.value })} placeholder="e.g. Tell ops about failures" /></Field>
            <Field label="When"><select className="input" value={r.trigger} onChange={(e) => setR({ ...r, trigger: e.target.value })}>{rules?.triggers.map((t) => <option key={t} value={t}>{t}</option>)}</select></Field>
            <Field label="Then"><select className="input" value={r.action} onChange={(e) => setR({ ...r, action: e.target.value })}>{rules?.actions.map((t) => <option key={t} value={t}>{label(t)}</option>)}</select></Field>
            <button className="btn primary" disabled={busy || !r.name} onClick={async () => { if (await run(() => post('/settings/rules', r), 'Rule created')) { setR({ ...r, name: '' }); reload(); } }}>Add rule</button>
          </div>
          {!rules ? <Loading /> : rules.rules.length ? (
            <table className="t mt"><thead><tr><th>Enabled</th><th>Rule</th><th>When</th><th>Then</th><th /></tr></thead>
              <tbody>{rules.rules.map((x) => (
                <tr key={x.id}>
                  <td><input type="checkbox" checked={x.enabled} onChange={async () => { await run(() => patch(`/settings/rules/${x.id}`, { enabled: !x.enabled }), x.enabled ? 'Rule disabled' : 'Rule enabled'); reload(); }} aria-label="Enabled" /></td>
                  <td><b>{x.name}</b></td><td className="mono small">{x.trigger}</td><td>{label(x.action)}</td>
                  <td className="right"><button className="btn sm danger" onClick={async () => { await run(() => del(`/settings/rules/${x.id}`), 'Rule deleted'); reload(); }}>Delete</button></td>
                </tr>))}</tbody></table>
          ) : <Empty>No rules.</Empty>}
          <div className="callout info mt small"><div>Rules are evaluated by the services that raise each event (Observer pattern): S8 Prediction for <span className="mono">shipment.at_risk</span>, S10 Inventory for <span className="mono">stock.low</span>, S9 Fleet for <span className="mono">vehicle.service_due</span>.</div></div>
        </Card>
      </div>
    </>
  );
}
