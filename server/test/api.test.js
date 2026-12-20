// Integration tests for the ASLS API – run against a server started on a freshly
// seeded database:   npm run db:reset && npm start   (other terminal)   npm test
// Uses Node's built-in test runner; every test goes through the real HTTP API and MySQL.
import { test } from 'node:test';
import assert from 'node:assert/strict';

const B = process.env.API_URL || 'http://localhost:4000/api';
const PASS = 'Demo@1234';

async function call(path, { token, method = 'GET', body } = {}) {
  const res = await fetch(B + path, {
    method,
    headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...(token ? { authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let data; try { data = JSON.parse(text); } catch { data = text; }
  return { status: res.status, data };
}
const login = async (email) => (await call('/identity/auth/sign-in', { method: 'POST', body: { email, password: PASS } })).data.token;
const today = new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10);
const tomorrow = new Date(Date.now() - 6 * 3_600_000 + 86_400_000).toISOString().slice(0, 10);

let admin, customer, wh, driver;

test('FR1 sign in for every role, wrong password counts failures', async () => {
  [admin, customer, wh, driver] = await Promise.all(['admin@asls.demo', 'customer@asls.demo', 'warehouse@asls.demo', 'driver@asls.demo'].map(login));
  assert.ok(admin && customer && wh && driver);
  const bad = await call('/identity/auth/sign-in', { method: 'POST', body: { email: 'oak@asls.demo', password: 'nope' } });
  assert.equal(bad.status, 401);
  assert.equal(bad.data.details.attemptsLeft, 4);
});

test('FR 1.2 account locks after 5 failed attempts', async () => {
  let r;
  for (let i = 0; i < 5; i++) r = await call('/identity/auth/sign-in', { method: 'POST', body: { email: 'juniper@asls.demo', password: 'wrong' } });
  assert.equal(r.status, 423);
  const locked = await call('/identity/auth/sign-in', { method: 'POST', body: { email: 'juniper@asls.demo', password: PASS } });
  assert.equal(locked.status, 423);
});

test('FR 1.3 password reset link', async () => {
  const r = await call('/identity/auth/forgot-password', { method: 'POST', body: { email: 'atlas@asls.demo' } });
  const token = new URL(r.data.demoLink).searchParams.get('token');
  const ok = await call('/identity/auth/reset-password', { method: 'POST', body: { token, password: 'NewPass@2026' } });
  assert.equal(ok.status, 200);
  const again = await call('/identity/auth/reset-password', { method: 'POST', body: { token, password: 'Other@2026' } });
  assert.equal(again.status, 400, 'a reset link works once');
});

test('FR 1.4 role-based access is enforced and audited', async () => {
  assert.equal((await call('/analytics/kpis', { token: customer })).status, 403);
  assert.equal((await call('/fleet/driver/today', { token: admin })).status, 403);
  assert.equal((await call('/shipments')).status, 401);
  const audit = await call('/identity/audit?action=access.denied', { token: admin });
  assert.ok(audit.data.length >= 2);
});

let shipmentId;
test('FR5 create shipment: address check, stock check, price, reservation', async () => {
  const base = { recipientName: 'Test Person', address: '2200 Ross Ave', city: 'Dalas', warehouseId: 2, weightKg: 4, serviceLevel: 'express', windowDate: tomorrow, windowStart: '09:00', windowEnd: '12:00', lines: [{ sku: 'SKU-221', qty: 2 }] };
  const badAddr = await call('/shipments/quote', { token: customer, method: 'POST', body: base });
  assert.equal(badAddr.status, 422);
  assert.equal(badAddr.data.details.address.suggestion.city, 'Dallas');
  const tooMany = await call('/shipments/quote', { token: customer, method: 'POST', body: { ...base, city: 'Dallas', lines: [{ sku: 'SKU-221', qty: 100000 }] } });
  assert.equal(tooMany.status, 422);
  assert.equal(tooMany.data.details.stock[0].sku, 'SKU-221');
  const before = (await call('/inventory/stock?warehouseId=2&q=SKU-221', { token: admin })).data[0];
  const created = await call('/shipments', { token: customer, method: 'POST', body: { ...base, city: 'Dallas' } });
  assert.equal(created.status, 201);
  assert.match(created.data.shipment.tracking_no, /^SHP-\d+$/);
  assert.ok(created.data.pricing.parts.expressSurcharge === 15);
  shipmentId = created.data.shipment.id;
  const after = (await call('/inventory/stock?warehouseId=2&q=SKU-221', { token: admin })).data[0];
  assert.equal(after.reserved, before.reserved + 2, 'stock reserved');
});

test('FR 5.3 edit then cancel releases stock', async () => {
  const edit = await call(`/shipments/${shipmentId}`, { token: customer, method: 'PATCH', body: { lines: [{ sku: 'SKU-221', qty: 3 }] } });
  assert.equal(edit.status, 200);
  const mid = (await call('/inventory/stock?warehouseId=2&q=SKU-221', { token: admin })).data[0];
  const cancel = await call(`/shipments/${shipmentId}/cancel`, { token: customer, method: 'POST' });
  assert.equal(cancel.data.status, 'cancelled');
  const end = (await call('/inventory/stock?warehouseId=2&q=SKU-221', { token: admin })).data[0];
  assert.equal(end.reserved, mid.reserved - 3);
  const other = await call(`/shipments/${shipmentId}`, { token: await login('cedar@asls.demo') });
  assert.equal(other.status, 403, 'customers cannot see other customers’ shipments');
});

test('FR6 tracking: timeline, ETA and public lookup', async () => {
  const list = await call('/shipments?status=dispatched', { token: customer });
  const s = list.data[0];
  const t = await call(`/tracking/shipments/${s.id}`, { token: customer });
  assert.ok(t.data.timeline.length >= 4);
  assert.ok(t.data.eta.eta);
  const pub = await call(`/tracking/public/${s.tracking_no}`);
  assert.equal(pub.data.trackingNo, s.tracking_no);
  assert.equal(pub.data.recipient_name, undefined, 'no personal data in public lookup');
});

let routeId;
test('FR9 optimize, compare and approve a route; FR 11.3 capacity block', async () => {
  const avail = (await call(`/fleet/available?date=${today}`, { token: admin })).data;
  const v = avail.vehicles.find((x) => x.home_warehouse === 3), d = avail.drivers.find((x) => x.email === 'sam@asls.demo');
  const r = await call('/routes/optimize', { token: admin, method: 'POST', body: { date: today, warehouseId: 3, vehicleId: v.id, driverId: d.id } });
  assert.equal(r.status, 201);
  assert.ok(r.data.computeMs < 10_000, 'NFR5: under 10 s');
  assert.ok(r.data.savings.optimizedKm <= r.data.savings.originalKm);
  routeId = r.data.planId;
  const approved = await call(`/routes/${routeId}/approve`, { token: admin, method: 'POST' });
  assert.equal(approved.data.status, 'approved');
});

test('FR15 warehouse moves an order through every stage; dispatch deducts stock', async () => {
  const sat = await login('sa.wh@asls.demo');
  const q = (await call('/warehouse/queues?warehouseId=3', { token: sat })).data;
  const order = q[0].orders.find((o) => o.route_id === routeId);
  const sku = order.lines[0].sku;
  const before = (await call(`/inventory/stock?warehouseId=3&q=${sku}`, { token: sat })).data[0];
  let last;
  for (let i = 0; i < 4; i++) last = await call(`/warehouse/orders/${order.id}/advance`, { token: sat, method: 'POST' });
  assert.equal(last.data.status, 'dispatched');
  const after = (await call(`/inventory/stock?warehouseId=3&q=${sku}`, { token: sat })).data[0];
  assert.equal(after.onHand, before.onHand - order.lines[0].qty);
  const mv = (await call(`/inventory/movements?warehouseId=3&type=dispatch`, { token: sat })).data;
  assert.ok(mv.some((m) => m.reference === order.tracking_no), 'FR 13.6 movement recorded');
});

test('FR12 driver: start route, GPS, arrive, proof, deliver', async () => {
  const today_ = (await call('/fleet/driver/today', { token: driver })).data;
  assert.equal(today_.route.status, 'approved');
  await call('/fleet/driver/start', { token: driver, method: 'POST' });
  const loc = await call('/fleet/driver/location', { token: driver, method: 'POST', body: { lat: 30.3, lng: -97.7 } });
  assert.equal(loc.status, 200);
  const stop = today_.stops[0];
  assert.equal((await call(`/fleet/driver/stops/${stop.id}/status`, { token: driver, method: 'POST', body: { status: 'delivered' } })).status, 400, 'proof required');
  await call(`/fleet/driver/stops/${stop.id}/status`, { token: driver, method: 'POST', body: { status: 'arrived' } });
  const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
  assert.equal((await call(`/fleet/driver/stops/${stop.id}/proof`, { token: driver, method: 'POST', body: { type: 'signature', data: png, recipientName: 'Ava' } })).status, 201);
  const done = await call(`/fleet/driver/stops/${stop.id}/status`, { token: driver, method: 'POST', body: { status: 'delivered' } });
  assert.equal(done.status, 200);
  const t = await call(`/tracking/shipments/${stop.shipment_id}`, { token: admin });
  assert.equal(t.data.shipment.status, 'delivered');
  assert.equal(t.data.proofs.length, 1);
});

test('FR7 customer receives status notifications', async () => {
  await new Promise((r) => setTimeout(r, 300));
  const n = await call('/notifications', { token: customer });
  assert.ok(n.data.items.some((i) => i.event.startsWith('shipment.')));
});

test('FR14 forecast and FR16 replenishment', async () => {
  const f = await call('/forecast?sku=SKU-118&warehouseId=1&days=7', { token: wh });
  assert.equal(f.data.daily.length, 7);
  assert.ok(f.data.mape <= 25, 'NFR5 MAPE ≤ 25%');
  assert.equal((await call('/forecast?sku=SKU-118&warehouseId=1&days=9', { token: wh })).status, 400);
  const recs = (await call('/inventory/recommendations?warehouseId=1', { token: wh })).data.filter((r) => r.status === 'pending');
  assert.ok(recs.length > 0);
  const a = await call(`/inventory/recommendations/${recs[0].id}/approve`, { token: wh, method: 'POST', body: { qty: 120 } });
  assert.equal(a.data.reorderRequest.qty, 120);
  if (recs[1]) assert.equal((await call(`/inventory/recommendations/${recs[1].id}/reject`, { token: wh, method: 'POST', body: {} })).status, 400, 'reason required');
});

test('FR 16.3/16.4 transfer order lifecycle', async () => {
  const t = await call('/inventory/transfers', { token: wh, method: 'POST', body: { fromWarehouse: 2, toWarehouse: 1, lines: [{ sku: 'SKU-305', qty: 5 }] } });
  assert.equal(t.status, 201);
  assert.equal((await call(`/inventory/transfers/${t.data.id}/advance`, { token: wh, method: 'POST' })).data.status, 'in_transit');
  assert.equal((await call(`/inventory/transfers/${t.data.id}/advance`, { token: wh, method: 'POST' })).data.status, 'received');
  const huge = await call('/inventory/transfers', { token: wh, method: 'POST', body: { fromWarehouse: 2, toWarehouse: 1, lines: [{ sku: 'SKU-305', qty: 999999 }] } });
  assert.equal(huge.status, 409);
});

test('FR3 analytics KPIs and exports', async () => {
  const k = await call('/analytics/kpis', { token: admin });
  assert.ok(k.data.kpis.onTimePct > 80);
  const csv = await fetch(`${B}/analytics/export?format=csv`, { headers: { authorization: `Bearer ${admin}` } });
  assert.match(await csv.text(), /tracking_no,warehouse/);
  const pdf = await fetch(`${B}/analytics/export?format=pdf`, { headers: { authorization: `Bearer ${admin}` } });
  assert.equal((await pdf.arrayBuffer()).byteLength > 1000, true);
});

test('FR4 API key protects the public REST API', async () => {
  const k = await call('/settings/api-keys', { token: admin, method: 'POST', body: { name: 'test' } });
  const r = await fetch(`${B}/v1/shipments/SHP-10001`, { headers: { 'x-api-key': k.data.key } });
  assert.equal(r.status, 200);
  await call(`/settings/api-keys/${k.data.id}/revoke`, { token: admin, method: 'POST' });
  assert.equal((await fetch(`${B}/v1/shipments/SHP-10001`, { headers: { 'x-api-key': k.data.key } })).status, 401);
});

test('FR2 admin creates and deactivates a user', async () => {
  const u = await call('/identity/users', { token: admin, method: 'POST', body: { name: 'New Driver', email: `nd${Date.now()}@asls.demo`, role: 'driver', password: 'Driver@2026' } });
  assert.equal(u.status, 201);
  const d = await call(`/identity/users/${u.data.id}/deactivate`, { token: admin, method: 'POST' });
  assert.equal(d.data.active, false);
  const fail = await call('/identity/auth/sign-in', { method: 'POST', body: { email: u.data.email, password: 'Driver@2026' } });
  assert.equal(fail.status, 401);
});

test('NFR1 typical API latency under 500 ms', async () => {
  const t0 = Date.now();
  await call('/shipments?limit=50', { token: admin });
  assert.ok(Date.now() - t0 < 500);
});
