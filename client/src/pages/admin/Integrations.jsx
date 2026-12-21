// FR 4.3 Manage Keys · FR 4.4 Register Webhooks · public REST API
import { useState } from 'react';
import { useApi, useAction } from '../../lib/hooks.js';
import { post, del } from '../../lib/api.js';
import { Card, PageHead, Loading, Badge, Field, useToast, Empty, Modal } from '../../components/ui.jsx';
import { ago, fmtDateTime, label } from '../../lib/format.js';

export default function Integrations() {
  const toast = useToast();
  const [run, busy] = useAction(toast);
  const { data: keys, reload: reloadKeys } = useApi('/settings/api-keys');
  const { data: hooks, reload: reloadHooks } = useApi('/settings/webhooks', { interval: 15000 });
  const [name, setName] = useState('ERP connector');
  const [newKey, setNewKey] = useState(null);
  const [hook, setHook] = useState({ url: '', events: [] });
  const origin = window.location.origin;
  return (
    <>
      <PageHead title="API & integrations" sub="Connect ERP, maps and other systems without code changes" />
      <div className="grid g2">
        <Card title="API keys" sub="Send as the X-API-Key header. A key is shown once.">
          <div className="row">
            <input className="input" value={name} onChange={(e) => setName(e.target.value)} placeholder="Key name" />
            <button className="btn primary" disabled={busy || !name} onClick={async () => { const k = await run(() => post('/settings/api-keys', { name }), 'API key generated'); if (k) { setNewKey(k); reloadKeys(); } }}>Generate key</button>
          </div>
          {!keys ? <Loading /> : keys.length ? (
            <table className="t mt"><thead><tr><th>Name</th><th>Key</th><th>Created</th><th>Last used</th><th>Status</th><th /></tr></thead>
              <tbody>{keys.map((k) => (
                <tr key={k.id}><td>{k.name}</td><td className="mono">{k.prefix}…</td><td>{fmtDateTime(k.created_at)}</td><td>{k.last_used ? ago(k.last_used) : 'Never'}</td>
                  <td>{k.revoked_at ? <Badge s="cancelled">Revoked</Badge> : <Badge s="available">Active</Badge>}</td>
                  <td className="right">{!k.revoked_at && <button className="btn sm danger" onClick={async () => { await run(() => post(`/settings/api-keys/${k.id}/revoke`), 'Key revoked'); reloadKeys(); }}>Revoke</button>}</td></tr>))}</tbody></table>
          ) : <Empty>No API keys yet.</Empty>}
          <div className="callout info mt small"><div>Example: <span className="mono">curl -H "X-API-Key: asls_…" {origin}/api/v1/shipments/SHP-10731</span></div></div>
        </Card>
        <Card title="Webhooks" sub="ASLS POSTs shipment events, signed with HMAC-SHA256 (X-ASLS-Signature)">
          <div className="col">
            <Field label="Endpoint URL" hint="Tip: use a free https://webhook.site URL to watch deliveries live"><input className="input" value={hook.url} onChange={(e) => setHook({ ...hook, url: e.target.value })} placeholder="https://example.com/asls-events" /></Field>
            <div className="row wrap">{hooks?.events?.map((ev) => (
              <label key={ev} className="check"><input type="checkbox" checked={hook.events.includes(ev)} onChange={() => setHook({ ...hook, events: hook.events.includes(ev) ? hook.events.filter((x) => x !== ev) : [...hook.events, ev] })} /> {ev}</label>))}</div>
            <button className="btn primary" disabled={busy || !hook.url} onClick={async () => { if (await run(() => post('/settings/webhooks', hook), 'Webhook registered')) { setHook({ url: '', events: [] }); reloadHooks(); } }}>Register webhook</button>
          </div>
          {hooks?.webhooks?.length ? hooks.webhooks.map((w) => (
            <div key={w.id} className="card mt" style={{ padding: 12 }}>
              <div className="row between"><b className="mono small" style={{ wordBreak: 'break-all' }}>{w.url}</b>
                <div className="row gap-s"><button className="btn sm" onClick={async () => { await run(() => post(`/settings/webhooks/${w.id}/test`), 'Test event sent'); reloadHooks(); }}>Send test</button>
                  <button className="btn sm danger" onClick={async () => { await run(() => del(`/settings/webhooks/${w.id}`), 'Webhook removed'); reloadHooks(); }}>Remove</button></div></div>
              <div className="small muted mt-s">Events: {w.events.join(', ')} · secret <span className="mono">{w.secret.slice(0, 6)}…</span></div>
              {w.deliveries?.length ? <div className="mt-s">{w.deliveries.map((d) => <div key={d.id} className="small row gap-s"><Badge s={d.ok ? 'success' : 'failure'}>{d.status_code || 'error'}</Badge>{label(d.event)} · {ago(d.created_at)}</div>)}</div> : <div className="small muted mt-s">No deliveries yet</div>}
            </div>
          )) : <Empty>No webhooks registered.</Empty>}
        </Card>
      </div>
      {newKey && (
        <Modal title="Copy your new API key" onClose={() => setNewKey(null)} footer={<button className="btn primary" onClick={() => { navigator.clipboard?.writeText(newKey.key); toast('Copied'); }}>Copy key</button>}>
          <p>This is the only time the full key is shown. Store it in your integration's secrets.</p>
          <div className="mono" style={{ background: 'var(--line-2)', padding: 12, borderRadius: 8, wordBreak: 'break-all' }}>{newKey.key}</div>
        </Modal>
      )}
    </>
  );
}
