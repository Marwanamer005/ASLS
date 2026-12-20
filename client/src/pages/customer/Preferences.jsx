// FR 8.4 Delivery Preferences · FR 7.3 Choose Channels (per event type)
import { useEffect, useState } from 'react';
import { useApi, useAction } from '../../lib/hooks.js';
import { put } from '../../lib/api.js';
import { Card, PageHead, Loading, Field, useToast } from '../../components/ui.jsx';

const EVENTS = [['status', 'Status changes', 'Picked, dispatched, in transit…'], ['delay', 'Delay alerts', 'When the AI predicts a missed window'], ['delivered', 'Delivered', 'With proof of delivery']];
const CHANNELS = [['email', 'Email'], ['sms', 'SMS'], ['push', 'Push'], ['in_app', 'In-app']];

export default function Preferences() {
  const toast = useToast();
  const [run, busy] = useAction(toast);
  const { data: prefs } = useApi('/portal/preferences');
  const { data: channels } = useApi('/notifications/preferences');
  const [p, setP] = useState(null);
  const [c, setC] = useState(null);
  useEffect(() => { if (prefs) setP({ defaultAddress: prefs.default_address || '', defaultCity: prefs.default_city || '', instructions: prefs.instructions || '' }); }, [prefs]);
  useEffect(() => { if (channels) setC(channels); }, [channels]);
  if (!p || !c) return <Loading />;
  const toggle = (ev, ch) => setC({ ...c, [ev]: c[ev].includes(ch) ? c[ev].filter((x) => x !== ch) : [...c[ev], ch] });
  return (
    <>
      <PageHead title="Preferences" sub="Defaults for new shipments and how we notify you." />
      <div className="grid g2">
        <Card title="Delivery preferences" sub="Pre-filled on every new shipment">
          <div className="col">
            <Field label="Default street address"><input className="input" value={p.defaultAddress} onChange={(e) => setP({ ...p, defaultAddress: e.target.value })} /></Field>
            <Field label="Default city"><input className="input" value={p.defaultCity} onChange={(e) => setP({ ...p, defaultCity: e.target.value })} /></Field>
            <Field label="Delivery instructions"><textarea className="input" value={p.instructions} onChange={(e) => setP({ ...p, instructions: e.target.value })} /></Field>
            <button className="btn primary" disabled={busy} onClick={() => run(() => put('/portal/preferences', p), 'Delivery preferences saved')}>Save delivery preferences</button>
          </div>
        </Card>
        <Card title="Notification channels" sub="Choose channels for each type of event">
          <table className="t">
            <thead><tr><th>Event</th>{CHANNELS.map(([k, l]) => <th key={k} className="right">{l}</th>)}</tr></thead>
            <tbody>{EVENTS.map(([ev, l, hint]) => (
              <tr key={ev}><td><b>{l}</b><div className="muted small">{hint}</div></td>
                {CHANNELS.map(([ch]) => <td key={ch} className="right"><input type="checkbox" checked={c[ev].includes(ch)} onChange={() => toggle(ev, ch)} aria-label={`${l} by ${ch}`} /></td>)}
              </tr>))}
            </tbody>
          </table>
          <button className="btn primary mt" disabled={busy} onClick={() => run(() => put('/notifications/preferences', c), 'Notification channels saved')}>Save channels</button>
        </Card>
      </div>
    </>
  );
}
