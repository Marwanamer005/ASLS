// Demo data generator (synthetic, as described in the proposal's technical approach):
// 3 warehouses, 12 SKUs, 120 days of daily sales per SKU (for demand forecasting),
// 1,600 historical deliveries (for the ETA model), 30 days of past shipments and
// routes (for analytics), and today's live operation for every user type.
// Every demo account uses the password  Demo@1234
import bcrypt from 'bcryptjs';
import { db } from '../src/core/db.js';
import { mapsGateway } from '../src/gateways/MapsGateway.js';
import { OptimizationManager, TrafficManager } from '../src/services/s07-routing/index.js';

export const DEMO_PASSWORD = 'Demo@1234';
const CT = 6; // UTC−6

function rng(seed) {
  return () => { seed |= 0; seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const R = rng(251);
const pick = (a) => a[Math.floor(R() * a.length)];
const int = (a, b) => a + Math.floor(R() * (b - a + 1));
const gauss = () => { let u = 0, v = 0; while (!u) u = R(); while (!v) v = R(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };

const localToday = () => new Date(Date.now() - CT * 3_600_000).toISOString().slice(0, 10);
const addDays = (d, n) => new Date(new Date(`${d}T12:00:00Z`).getTime() + n * 86_400_000).toISOString().slice(0, 10);
const at = (day, hh, mm = 0) => new Date(new Date(`${day}T00:00:00Z`).getTime() + ((hh + CT) * 60 + mm) * 60_000);
const hhmm = (m) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`;

async function bulk(c, table, cols, rows) {
  for (let i = 0; i < rows.length; i += 400) {
    const chunk = rows.slice(i, i + 400);
    const params = [];
    const values = chunk.map((r) => `(${r.map((v) => { params.push(v); return `$${params.length}`; }).join(',')})`).join(',');
    await c.query(`INSERT INTO ${table} (${cols.map((x) => `\`${x}\``).join(',')}) VALUES ${values}`, params);
  }
}

const STREETS = ['Congress Ave', 'Lamar Blvd', 'Main St', 'Elm St', 'Ross Ave', 'Commerce St', 'Oak Lawn Ave', 'Riverside Dr', 'Burnet Rd', 'Guadalupe St',
  'Houston St', 'Market St', 'Cedar Ln', 'Maple Ave', 'Industrial Blvd', 'Lakeview Dr', 'Pecan St', 'Mesquite Rd', 'Bluebonnet Ln', 'Travis St'];
const REGION = {
  1: ['Austin', 'Austin', 'Austin', 'Round Rock', 'Pflugerville', 'Cedar Park', 'Georgetown', 'San Marcos'],
  2: ['Dallas', 'Dallas', 'Irving', 'Garland', 'Mesquite', 'Arlington', 'Plano', 'Fort Worth'],
  3: ['San Antonio', 'San Antonio', 'San Antonio', 'New Braunfels', 'Seguin', 'Boerne'],
};
const RECIPIENTS = ['Alex Chen', 'Maria Lopez', 'Sam Patel', 'Jamie Fox', 'Chris Wong', 'Dana Kim', 'Lee Harper', 'Robin Diaz', 'Pat Morgan', 'Kim Nguyen',
  'Jordan Park', 'Ava Brooks', 'Noah Reyes', 'Mia Turner', 'Ethan Cole', 'Zoe Patel', 'Liam Scott', 'Emma Ward'];

export async function seed() {
  const today = localToday();
  const hash = await bcrypt.hash(DEMO_PASSWORD, 10);

  await db.tx(async (c) => {
    // ── warehouses & products ──
    await bulk(c, 'warehouses', ['code', 'name', 'city', 'lat', 'lng'], [
      ['AUS', 'Austin Distribution Center', 'Austin', 30.2241, -97.7713],
      ['DAL', 'Dallas Hub', 'Dallas', 32.7831, -96.8067],
      ['SAT', 'San Antonio DC', 'San Antonio', 29.4520, -98.5250],
    ]);
    const products = [
      ['SKU-110', 'Retail care kit', 'Retail', 1.8], ['SKU-118', 'Insulated mailer', 'Packaging', 0.6], ['SKU-204', 'Medical supply box', 'Medical', 3.2],
      ['SKU-221', 'Smart thermostat', 'Electronics', 0.9], ['SKU-305', 'LED panel 60x60', 'Electronics', 4.5], ['SKU-312', 'Kitchen starter set', 'Home', 6.0],
      ['SKU-407', 'Office chair kit', 'Furniture', 14.0], ['SKU-415', 'Printer toner', 'Office', 1.1], ['SKU-509', 'Pet food 10 kg', 'Grocery', 10.0],
      ['SKU-520', 'Water filter', 'Home', 1.4], ['SKU-611', 'Phone case pack', 'Retail', 0.4], ['SKU-702', 'Coffee beans 5 kg', 'Grocery', 5.0],
    ];
    await bulk(c, 'products', ['sku', 'name', 'category', 'weight_kg'], products);
    const weight = Object.fromEntries(products.map((p) => [p[0], p[3]]));

    // ── users ──
    const users = [
      ['Avery Taylor', 'admin@asls.demo', 'administrator', '+1 512 555 0100', null],
      ['Omar Elnainay', 'omar@asls.demo', 'administrator', '+1 512 555 0101', null],
      ['Morgan Lee', 'warehouse@asls.demo', 'warehouse_manager', '+1 512 555 0110', 1],
      ['Priya Shah', 'dallas.wh@asls.demo', 'warehouse_manager', '+1 214 555 0111', 2],
      ['Diego Ramos', 'sa.wh@asls.demo', 'warehouse_manager', '+1 210 555 0112', 3],
      ['Jordan Lee', 'driver@asls.demo', 'driver', '+1 512 555 0120', null],
      ['Casey Davis', 'casey@asls.demo', 'driver', '+1 512 555 0121', null],
      ['Alex Morgan', 'alex.m@asls.demo', 'driver', '+1 214 555 0122', null],
      ['Taylor Brooks', 'taylor@asls.demo', 'driver', '+1 214 555 0123', null],
      ['Sam Carter', 'sam@asls.demo', 'driver', '+1 210 555 0124', null],
      ['Riley Nguyen', 'riley@asls.demo', 'driver', '+1 210 555 0125', null],
      ['Northstar Retail', 'customer@asls.demo', 'customer', '+1 512 555 0130', null],
      ['Cedar Medical', 'cedar@asls.demo', 'customer', '+1 512 555 0131', null],
      ['Atlas Home', 'atlas@asls.demo', 'customer', '+1 214 555 0132', null],
      ['Juniper Goods', 'juniper@asls.demo', 'customer', '+1 210 555 0133', null],
      ['Oak Supply', 'oak@asls.demo', 'customer', '+1 512 555 0134', null],
    ];
    await bulk(c, 'users', ['name', 'email', 'role', 'phone', 'warehouse_id', 'password_hash'], users.map((u) => [...u, hash]));
    const uid = Object.fromEntries((await c.query('SELECT id, email FROM users')).map((u) => [u.email, u.id]));
    const nameById = Object.fromEntries((await c.query('SELECT id, name FROM users')).map((u) => [u.id, u.name]));
    const customers = ['customer@asls.demo', 'cedar@asls.demo', 'atlas@asls.demo', 'juniper@asls.demo', 'oak@asls.demo'].map((e) => uid[e]);
    const driverEmails = ['driver@asls.demo', 'casey@asls.demo', 'alex.m@asls.demo', 'taylor@asls.demo', 'sam@asls.demo', 'riley@asls.demo'];
    await bulk(c, 'drivers', ['user_id', 'license_no'], driverEmails.map((e, i) => [uid[e], `TX-DL-${48210 + i * 37}`]));
    const did = Object.fromEntries((await c.query('SELECT d.id, u.email FROM drivers d JOIN users u ON u.id = d.user_id')).map((d) => [d.email, d.id]));
    const driversByWh = { 1: [did['driver@asls.demo'], did['casey@asls.demo']], 2: [did['alex.m@asls.demo'], did['taylor@asls.demo']], 3: [did['sam@asls.demo'], did['riley@asls.demo']] };

    await bulk(c, 'customer_prefs', ['customer_id', 'default_address', 'default_city', 'instructions'], [
      [uid['customer@asls.demo'], '2200 Ross Ave', 'Dallas', 'Receiving entrance – Dock B'],
      [uid['cedar@asls.demo'], '1501 Medical Pkwy', 'Austin', 'Front desk, sign required'],
    ]);

    // ── vehicles ──
    await bulk(c, 'vehicles', ['plate', 'type', 'capacity_kg', 'status', 'next_service_date', 'odometer_km', 'home_warehouse'], [
      ['VAN-024', 'Cargo van', 1200, 'available', addDays(today, 40), 48210, 1],
      ['VAN-028', 'Cargo van', 1200, 'available', addDays(today, 2), 61200, 1],
      ['TRK-112', 'Box truck', 3500, 'available', addDays(today, 75), 90341, 1],
      ['VAN-031', 'Cargo van', 1200, 'available', addDays(today, 51), 30422, 2],
      ['TRK-118', 'Box truck', 3500, 'available', addDays(today, 18), 112030, 2],
      ['VAN-035', 'Cargo van', 1000, 'available', addDays(today, 64), 22800, 3],
      ['VAN-040', 'Cargo van', 1000, 'available', addDays(today, 33), 41760, 3],
      ['TRK-120', 'Box truck', 4000, 'maintenance', addDays(today, 0), 154900, 2],
    ]);
    const vid = Object.fromEntries((await c.query('SELECT id, plate FROM vehicles')).map((v) => [v.plate, v.id]));
    const vehiclesByWh = { 1: [vid['VAN-024'], vid['TRK-112']], 2: [vid['VAN-031'], vid['TRK-118']], 3: [vid['VAN-035'], vid['VAN-040']] };

    // ── stock & sales history ──
    const season = [0.68, 1.12, 1.08, 1.04, 1.1, 1.28, 0.7];       // Sun … Sat
    const stockRows = [], salesRows = [];
    for (const wh of [1, 2, 3]) {
      for (const [sku] of products) {
        const base = 3 + R() * 18, trend = (R() - 0.4) * 0.006;
        let total30 = 0;
        for (let k = 120; k >= 1; k--) {
          const day = addDays(today, -k);
          const dow = new Date(`${day}T12:00:00Z`).getUTCDay();
          const q = Math.max(0, Math.round(base * (1 + trend * (120 - k)) * season[dow] * (1 + gauss() * 0.13)));
          salesRows.push([sku, wh, day, q]);
          if (k <= 30) total30 += q;
        }
        const daily = total30 / 30;
        const reorder = Math.max(15, Math.round(daily * 6));
        // a few items deliberately close to running out so replenishment has work to do
        const lowItem = (wh === 1 && ['SKU-118', 'SKU-509'].includes(sku)) || (wh === 2 && sku === 'SKU-204') || (wh === 3 && sku === 'SKU-702');
        const onHand = lowItem ? Math.round(reorder * (0.5 + R() * 0.3)) + 40 : Math.round(daily * (20 + R() * 25)) + 80;
        stockRows.push([sku, wh, onHand, 0, reorder]);
      }
    }
    await bulk(c, 'stock_items', ['sku', 'warehouse_id', 'on_hand', 'reserved', 'reorder_point'], stockRows);
    await bulk(c, 'sales_history', ['sku', 'warehouse_id', 'day', 'qty'], salesRows);

    // receipts in the ledger so the movement history is not empty
    const mv = [];
    for (const [sku, wh, onHand] of stockRows) mv.push([sku, wh, onHand, 'receipt', `PO-${int(4000, 4999)}`, 'Opening stock', uid['warehouse@asls.demo'], at(addDays(today, -31), 9, int(0, 59))]);
    await bulk(c, 'stock_movements', ['sku', 'warehouse_id', 'qty', 'type', 'reference', 'reason', 'user_id', 'created_at'], mv);

    // ── ETA model training data (90 days) ──
    const hist = [];
    for (let i = 0; i < 1600; i++) {
      const hour = int(8, 18), km = +(3 + R() * 57).toFixed(2), stops = int(0, 12), express = R() < 0.25;
      const traffic = (hour >= 7 && hour < 9) || (hour >= 16 && hour < 19) ? 1.45 : hour >= 11 && hour < 14 ? 1.15 : 1.0;
      const peak = traffic === 1.45;
      const actual = Math.max(3, 4 + 0.55 * km + 0.42 * km * traffic + 7.5 * stops - (express ? 3 : 0) + (peak ? 5 : 0) + gauss() * 6);
      const windowMin = actual + gauss() * 15 + 18;
      hist.push([km, traffic, stops, express, hour, +actual.toFixed(1), +windowMin.toFixed(1), actual > windowMin, addDays(today, -90 + Math.floor(i / 1600 * 90))]);
    }
    await bulk(c, 'delivery_history', ['distance_km', 'traffic', 'stops_before', 'express', 'hour', 'actual_min', 'window_min', 'late', 'day'], hist);

    // ── past 30 days of shipments, routes and events ──
    const whRows = await c.query('SELECT * FROM warehouses ORDER BY id');
    const shipRows = [], lineRows = [], eventRows = [], routeRows = [], stopRows = [], proofRows = [];
    let sid = 0, rid = 0;
    const newShipment = (wh, day, status, opts = {}) => {
      sid += 1;
      const city = opts.city || pick(REGION[wh]);
      const street = `${int(100, 9800)} ${pick(STREETS)}`;
      const g = mapsGateway.geocode(street, city);
      const lines = []; const n = int(1, 2); const used = new Set();
      for (let k = 0; k < n; k++) { let sku; do { sku = pick(products)[0]; } while (used.has(sku)); used.add(sku); lines.push([sku, int(1, 6)]); }
      const w = +(lines.reduce((s, [sku, q]) => s + weight[sku] * q, 0) + 0.5).toFixed(2);
      const express = R() < 0.22;
      let start = express ? pick([9, 10, 11]) * 60 : pick([8, 9, 10, 12, 13, 14]) * 60;
      if (opts.windowBase !== undefined) start = Math.min(opts.windowBase + pick([60, 60, 120, 120, 180, 240]), 20 * 60);
      const end = Math.min(start + (express ? 120 : pick([180, 240])), 23 * 60 + 59);
      const price = +(8 + w * 1.2 + 0.22 * 18 + (express ? 15 : 0)).toFixed(2);
      const customer = opts.customer || pick(customers);
      const created = at(addDays(day, -1), int(9, 16), int(0, 59));
      shipRows.push([sid, `SHP-${10000 + sid}`, customer, wh, opts.sender || nameById[customer], pick(RECIPIENTS), `+1 512 555 ${String(int(1000, 9999))}`,
        g.address, g.city, g.lat, g.lng, g.zone, w, express ? 'express' : 'standard', day, hhmm(start), hhmm(end), null, price, status,
        null, created, created, null]);
      for (const [sku, q] of lines) lineRows.push([sid, sku, q]);
      eventRows.push([sid, 'confirmed', 'Shipment created', created]);
      return { id: sid, wh, day, lat: g.lat, lng: g.lng, start, end, weight: w, lines, row: shipRows[shipRows.length - 1], created };
    };

    for (let back = 30; back >= 1; back--) {
      const day = addDays(today, -back);
      for (const wh of [1, 2, 3]) {
        const count = int(6, 10);
        const list = [];
        for (let k = 0; k < count; k++) {
          const r = R();
          const status = r < 0.93 ? 'delivered' : r < 0.97 ? 'failed' : 'cancelled';
          list.push(newShipment(wh, day, status, { customer: k === 0 && wh === 2 ? uid['customer@asls.demo'] : undefined }));
        }
        const routed = list.filter((s) => s.row[19] !== 'cancelled');
        rid += 1;
        const depot = whRows[wh - 1];
        const km0 = routed.reduce((s, x) => s + Math.hypot(x.lat - depot.lat, x.lng - depot.lng) * 111 * 1.3 * 1.25, 0);
        const saving = 0.12 + R() * 0.12;
        const optKm = km0 * (1 - saving);
        const v = vehiclesByWh[wh][back % 2], d = driversByWh[wh][back % 2];
        const min0 = Math.round(km0 / 62 * 60 + routed.length * 8), min1 = Math.round(optKm / 62 * 60 + routed.length * 8);
        routeRows.push([rid, day, wh, v, d, 'completed', +km0.toFixed(1), +optKm.toFixed(1), min0, min1, +(km0 * 0.62 + min0 * 0.35).toFixed(2), +(optKm * 0.62 + min1 * 0.35).toFixed(2), 0, true,
          routed.reduce((s, x) => s + x.weight, 0), uid['admin@asls.demo'], uid['admin@asls.demo'], at(addDays(day, -1), 17)]);
        let t = 8 * 60 + 20;
        routed.sort((a, b) => a.end - b.end).forEach((s, idx) => {
          s.row[20] = rid;
          t += int(14, 38);
          const onTime = R() < 0.94;
          const delivMin = onTime ? Math.min(Math.max(t, s.start + 5), s.end - int(1, 30)) : s.end + int(5, 45);
          const deliveredAt = at(day, 0, delivMin);
          const status = s.row[19];
          [['picking', -14 * 60], ['packing', -13 * 60], ['ready', -12 * 60], ['dispatched', 8 * 60 + 5], ['in_transit', 8 * 60 + 20]].forEach(([st, m]) => {
            eventRows.push([s.id, st, null, m < 0 ? at(day, 0, 24 * 60 + m - 24 * 60) : at(day, 0, m)]);
          });
          if (status === 'delivered') {
            s.row[23] = deliveredAt; s.row[22] = deliveredAt;
            eventRows.push([s.id, 'delivered', 'Delivered', deliveredAt]);
            proofRows.push([s.id, 'signature', 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=', pick(RECIPIENTS), deliveredAt]);
          } else {
            eventRows.push([s.id, 'failed', 'Delivery failed: recipient not available', deliveredAt]);
            s.row[22] = deliveredAt;
          }
          stopRows.push([rid, s.id, idx + 1, idx + 1, deliveredAt, status === 'delivered' ? 'delivered' : 'failed', status === 'failed' ? 'Recipient not available' : null, deliveredAt, deliveredAt]);
          t = delivMin + 8;
        });
        list.filter((s) => s.row[19] === 'cancelled').forEach((s) => eventRows.push([s.id, 'cancelled', 'Cancelled by customer', at(addDays(day, -1), 18)]));
      }
    }

    // ── today: live operation ──
    // Delivery windows start from the current local hour (08:00 at the earliest), so the
    // demo works whenever it is seeded. Re-seed with "Reset demo data" before recording.
    const nowLocal = new Date(Date.now() - CT * 3_600_000);
    const opStart = Math.min(Math.max(8 * 60, nowLocal.getUTCHours() * 60), 19 * 60);
    const todays = { 1: [], 2: [], 3: [] };
    const mine = uid['customer@asls.demo'];
    // AUS – six shipments on Jordan's approved route, already dispatched by the warehouse
    for (let k = 0; k < 6; k++) todays[1].push(newShipment(1, today, 'dispatched', { windowBase: opStart, customer: k < 3 ? mine : undefined, city: ['Austin', 'Round Rock', 'Georgetown', 'Austin', 'San Marcos', 'Austin'][k] }));
    // AUS – unrouted shipments moving through the warehouse queues (route-planning candidates)
    const stages = ['confirmed', 'confirmed', 'picking', 'picking', 'packing', 'ready', 'ready', 'confirmed'];
    const ausOpen = stages.map((st, k) => newShipment(1, today, st, { windowBase: opStart, customer: k % 3 === 0 ? mine : undefined }));
    // DAL – seven ready shipments in a route waiting for approval
    for (let k = 0; k < 7; k++) todays[2].push(newShipment(2, today, 'ready', { windowBase: opStart, customer: k === 1 ? mine : undefined }));
    // SAT – five confirmed shipments
    const satOpen = Array.from({ length: 5 }, () => newShipment(3, today, 'confirmed', { windowBase: opStart }));
    // tomorrow
    const tomorrow = Array.from({ length: 6 }, (_, k) => newShipment(1, addDays(today, 1), 'confirmed', { customer: k < 2 ? mine : undefined }));

    // events for today's in-flight shipments
    for (const s of [...todays[1], ...ausOpen, ...todays[2]]) {
      const st = s.row[19];
      const flow = ['picking', 'packing', 'ready', 'dispatched'];
      for (const f of flow.slice(0, flow.indexOf(st) + 1)) {
        const m = opStart - { picking: 90, packing: 60, ready: 30, dispatched: 10 }[f];
        eventRows.push([s.id, f, f === 'dispatched' ? 'Dispatched from AUS' : null, at(today, 0, m)]);
      }
    }

    // today's routes with the real optimizer
    const optimizer = new OptimizationManager({ traffic: new TrafficManager({ maps: mapsGateway }) });
    const planToday = (wh, list, vehicle, driver, status) => {
      rid += 1;
      const depot = whRows[wh - 1];
      const stops = list.map((s) => ({ id: s.id, lat: s.lat, lng: s.lng, startMin: s.start, endMin: s.end, tracking_no: s.row[1] }));
      const res = optimizer.plan(depot, stops, at(today, 0, opStart), opStart);
      routeRows.push([rid, today, wh, vehicle, driver, status, res.original.km, res.optimized.km, res.original.minutes, res.optimized.minutes,
        res.original.cost, res.optimized.cost, res.optimized.late.length, true, list.reduce((s, x) => s + x.weight, 0), uid['admin@asls.demo'],
        status === 'approved' ? uid['admin@asls.demo'] : null, status === 'approved' ? at(today, 7, 30) : null]);
      res.optimized.order.forEach((i, k) => {
        list[i].row[20] = rid;
        stopRows.push([rid, list[i].id, k + 1, i + 1, at(today, 0, Math.round(res.optimized.etas[k])), 'pending', null, null, null]);
      });
    };
    planToday(1, todays[1], vid['VAN-024'], did['driver@asls.demo'], 'approved');
    planToday(2, todays[2], vid['VAN-031'], did['alex.m@asls.demo'], 'pending_approval');

    await bulk(c, 'shipments', ['id', 'tracking_no', 'customer_id', 'warehouse_id', 'sender_name', 'recipient_name', 'recipient_phone', 'address', 'city', 'lat', 'lng', 'zone',
      'weight_kg', 'service_level', 'window_date', 'window_start', 'window_end', 'instructions', 'price', 'status', 'route_id', 'created_at', 'updated_at', 'delivered_at'], shipRows);
    await bulk(c, 'shipment_lines', ['shipment_id', 'sku', 'qty'], lineRows);
    await bulk(c, 'shipment_events', ['shipment_id', 'status', 'note', 'created_at'], eventRows);
    await bulk(c, 'route_plans', ['id', 'route_date', 'warehouse_id', 'vehicle_id', 'driver_id', 'status', 'original_km', 'optimized_km', 'original_min', 'optimized_min',
      'original_cost', 'optimized_cost', 'late_stops', 'used_live_traffic', 'load_kg', 'created_by', 'approved_by', 'decided_at'], routeRows);
    await bulk(c, 'route_stops', ['route_id', 'shipment_id', 'seq', 'original_seq', 'planned_eta', 'status', 'fail_reason', 'arrived_at', 'completed_at'], stopRows);
    await bulk(c, 'proofs', ['shipment_id', 'type', 'data', 'recipient_name', 'created_at'], proofRows);

    // reserve stock for today's / tomorrow's shipments that have not left the warehouse
    for (const s of [...ausOpen, ...todays[2], ...satOpen, ...tomorrow]) {
      for (const [sku, q] of s.lines) {
        await c.query('INSERT INTO stock_holds (shipment_id, sku, warehouse_id, qty) VALUES ($1,$2,$3,$4)', [s.id, sku, s.wh, q]);
        await c.query('UPDATE stock_items SET on_hand = GREATEST(on_hand, reserved + $3), reserved = reserved + $3 WHERE sku = $1 AND warehouse_id = $2', [sku, s.wh, q]);
      }
    }
    // dispatched shipments already left: record the dispatch movements
    for (const s of todays[1]) for (const [sku, q] of s.lines) {
      await c.query('UPDATE stock_items SET on_hand = GREATEST(0, on_hand - $3) WHERE sku = $1 AND warehouse_id = $2', [sku, 1, q]);
      await c.query(`INSERT INTO stock_movements (sku, warehouse_id, qty, type, reference, user_id, created_at) VALUES ($1,1,$2,'dispatch',$3,$4,$5)`,
        [sku, -q, s.row[1], uid['warehouse@asls.demo'], at(today, 0, opStart - 10)]);
    }

    // ── docks ──
    const dock = (wh, d, dir, carrier, ref, h1, m1, h2, m2, status = 'scheduled') => [wh, d, dir, carrier, ref, at(today, h1, m1), at(today, h2, m2), status];
    await bulk(c, 'dock_slots', ['warehouse_id', 'dock', 'direction', 'carrier', 'reference', 'starts_at', 'ends_at', 'status'], [
      dock(1, 'Dock 1', 'outbound', 'ASLS VAN-024', 'RT today', 7, 30, 8, 15, 'done'),
      dock(1, 'Dock 2', 'inbound', 'Gulf Freight', 'PO-4471', 9, 0, 10, 0, 'in_progress'),
      dock(1, 'Dock 3', 'inbound', 'Hill Country Supply', 'PO-4480', 11, 0, 12, 0),
      dock(1, 'Dock 1', 'outbound', 'ASLS TRK-112', 'Afternoon wave', 13, 30, 14, 15),
      dock(1, 'Dock 2', 'inbound', 'Lone Star Paper', 'PO-4492', 15, 0, 16, 0),
      dock(2, 'Dock A', 'outbound', 'ASLS VAN-031', 'Pending route', 8, 0, 8, 45),
      dock(2, 'Dock B', 'inbound', 'Metro Electronics', 'PO-5120', 10, 30, 11, 30),
      dock(3, 'Bay 1', 'inbound', 'Alamo Grocers', 'PO-6011', 9, 30, 10, 30),
    ]);

    // ── automation rules, notifications, support ──
    await bulk(c, 'automation_rules', ['name', 'trigger', 'action', 'enabled'], [
      ['Notify customer when a delivery is at risk', 'shipment.at_risk', 'notify_customer', true],
      ['Alert administrators about delay risk', 'shipment.at_risk', 'notify_admin', true],
      ['Alert warehouse managers on low stock', 'stock.low', 'notify_warehouse', true],
      ['Create a reorder recommendation on low stock', 'stock.low', 'create_recommendation', true],
      ['Alert administrators when a delivery fails', 'shipment.failed', 'notify_admin', true],
      ['Alert administrators when a vehicle is due for service', 'vehicle.service_due', 'notify_admin', true],
    ]);
    await bulk(c, 'settings', ['name', 'value'], [['organization', JSON.stringify({ name: 'Lone Star Logistics', timeZone: 'America/Chicago', units: 'metric', currency: 'USD', defaultWindowStart: '09:00', defaultWindowEnd: '17:00', sessionTimeoutMin: 15 })]]);
    const firstMine = todays[1][0];
    await bulk(c, 'notifications', ['user_id', 'event', 'channel', 'title', 'message', 'link', 'created_at'], [
      [mine, 'shipment.status', 'in_app', `Shipment ${firstMine.row[1]} is dispatched`, `Your shipment to ${firstMine.row[5]} left the Austin Distribution Center.`, `/customer/shipments/${firstMine.id}`, at(today, 7, 50)],
      [uid['admin@asls.demo'], 'route.pending', 'in_app', 'Route waiting for approval', 'The Dallas route for today saves distance and time – review it in AI route planning.', '/admin/routes', at(today, 7, 40)],
      [uid['warehouse@asls.demo'], 'stock.low', 'in_app', 'Low stock: SKU-118 at AUS', 'Insulated mailer is below its reorder point.', '/warehouse/inventory', at(today, 6, 45)],
    ]);
    await c.query(`INSERT INTO support_tickets (customer_id, shipment_id, subject, text, status, reply, created_at) VALUES
      ($1, $2, 'Delivery instructions', 'Please use the receiving entrance at Dock B for all deliveries.', 'closed', 'Thanks – the instruction is saved on your account and shown to drivers.', $3)`,
      [mine, shipRows.find((r) => r[2] === mine)[0], at(addDays(today, -6), 10)]);
  });
}
