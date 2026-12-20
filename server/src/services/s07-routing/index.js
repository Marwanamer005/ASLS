// S7 Routing service (FR9 Manage Routes – AI). Follows the after-SOLID class
// diagram drawn by Anas Radwan: Traffic, Optimization, Reoptimization,
// Comparison and Approval managers, each behind a controller interface.
// Provides: IRouting   Requires: IFleet (S9), IMapsGateway, IShipment (S4), INotification (S6)
//
// Optimizer: nearest-neighbour construction followed by 2-opt and or-opt local
// search. The objective is total drive + service minutes plus a heavy penalty
// for every minute a stop arrives after its delivery window (FR 9.1).
import { Router } from 'express';
import { provide, require_ } from '../../core/container.js';
import { db } from '../../core/db.js';
import { h, required, serviceMetrics, badRequest, notFound, conflict } from '../../core/http.js';
import { requireAuth, requireRole, ipOf, ADMIN } from '../../core/auth.js';
import { mapsGateway } from '../../gateways/MapsGateway.js';

const SERVICE_MIN = 8;            // minutes at each stop
const LATE_PENALTY = 25;          // objective weight per late minute
const COST_PER_KM = 0.62;         // fuel + wear (USD)
const COST_PER_MIN = 0.35;        // driver time (USD)
const CT_OFFSET_H = 6;

const toMin = (t) => { const [h, m] = String(t).split(':').map(Number); return h * 60 + m; };

// ── models ──
class TravelMatrix { constructor({ km, minutes, live }) { this.km = km; this.minutes = minutes; this.live = live; this.fetchedAt = new Date(); }
  getMinutes(a, b) { return this.minutes[a][b]; } getKm(a, b) { return this.km[a][b]; } }
class Savings { constructor(o, n) {
  this.originalKm = o.km; this.optimizedKm = n.km; this.savedKm = +(o.km - n.km).toFixed(1);
  this.savedPct = o.km ? +(((o.km - n.km) / o.km) * 100).toFixed(1) : 0;
  this.savedMin = Math.round(o.minutes - n.minutes); this.savedCost = +(o.cost - n.cost).toFixed(2);
  this.originalLate = o.late.length; this.optimizedLate = n.late.length; }
  getSavedKm() { return this.savedKm; } getSavedPct() { return this.savedPct; } }

// ── abstract ApprovalRule (Strategy) ──
class ApprovalRule { needsApproval() { throw new Error('abstract'); } }
class ManualApprovalRule extends ApprovalRule { needsApproval() { return true; } }          // FR 9.3: always ask
class SavingsThresholdRule extends ApprovalRule {
  constructor(minSavingPct = 5) { super(); this.minSavingPct = minSavingPct; }
  needsApproval(_plan, savings) { return savings.savedPct >= this.minSavingPct; }
}

// ── managers ──
export class TrafficManager {                     // implements ITraffic
  constructor({ maps }) { this.maps = maps; }
  getTravelTimes(points, at) { return new TravelMatrix(this.maps.getTravelTimes(points, at)); }
}

/** Simulates driving an order of stops; index 0 of the matrix is the depot. */
function simulate(order, stops, matrix, departMin) {
  let t = departMin, km = 0, prev = 0, drive = 0;
  const late = [], etas = [];
  for (const i of order) {
    const node = i + 1;
    const leg = matrix.getMinutes(prev, node);
    t += leg; drive += leg; km += matrix.getKm(prev, node);
    const s = stops[i];
    if (t < s.startMin) t = s.startMin;                // wait for the window to open
    etas.push(t);
    if (t > s.endMin) late.push({ shipmentId: s.id, trackingNo: s.tracking_no, lateMin: Math.round(t - s.endMin) });
    t += SERVICE_MIN; prev = node;
  }
  const back = matrix.getMinutes(prev, 0); km += matrix.getKm(prev, 0); t += back; drive += back;
  const minutes = t - departMin;
  const lateMin = late.reduce((s, l) => s + l.lateMin, 0);
  return { order, km: +km.toFixed(1), minutes: Math.round(minutes), drive, late, etas,
    cost: +(km * COST_PER_KM + minutes * COST_PER_MIN).toFixed(2), score: drive + stops.length * SERVICE_MIN + lateMin * LATE_PENALTY };
}

export class OptimizationManager {                // implements IOptimize
  constructor({ traffic }) { this.traffic = traffic; this.model = 'nearest-neighbour + 2-opt + or-opt'; }

  optimizeOrder(stops, matrix, departMin) {
    const n = stops.length;
    if (n <= 1) return simulate([...Array(n).keys()], stops, matrix, departMin);
    // nearest neighbour, preferring stops whose window closes first when distances tie
    const left = new Set([...Array(n).keys()]);
    let cur = 0; const order = [];
    while (left.size) {
      let best = null, bestScore = Infinity;
      for (const i of left) {
        const score = matrix.getMinutes(cur, i + 1) + stops[i].endMin * 0.05;
        if (score < bestScore) { bestScore = score; best = i; }
      }
      order.push(best); left.delete(best); cur = best + 1;
    }
    let bestSim = simulate(order, stops, matrix, departMin);
    let improved = true, rounds = 0;
    while (improved && rounds++ < 60) {
      improved = false;
      for (let i = 0; i < n - 1; i++)                    // 2-opt: reverse a segment
        for (let k = i + 1; k < n; k++) {
          const cand = [...bestSim.order.slice(0, i), ...bestSim.order.slice(i, k + 1).reverse(), ...bestSim.order.slice(k + 1)];
          const sim = simulate(cand, stops, matrix, departMin);
          if (sim.score + 1e-9 < bestSim.score) { bestSim = sim; improved = true; }
        }
      for (let i = 0; i < n; i++)                        // or-opt: move one stop elsewhere
        for (let j = 0; j < n; j++) {
          if (i === j) continue;
          const cand = [...bestSim.order]; const [x] = cand.splice(i, 1); cand.splice(j, 0, x);
          const sim = simulate(cand, stops, matrix, departMin);
          if (sim.score + 1e-9 < bestSim.score) { bestSim = sim; improved = true; }
        }
    }
    return bestSim;
  }

  /** optimize(date, stops, vehicleId) → { original, optimized, matrix } */
  plan(depot, stops, departAt, departMin, originalOrder) {
    const points = [[depot.lat, depot.lng], ...stops.map((s) => [s.lat, s.lng])];
    const matrix = this.traffic.getTravelTimes(points, departAt);
    const original = simulate(originalOrder || stops.map((_, i) => i), stops, matrix, departMin);
    const optimized = this.optimizeOrder(stops, matrix, departMin);
    return { original, optimized, live: matrix.live };
  }
}

export class ComparisonManager {                  // implements IComparison
  compare(original, optimized) { return new Savings(original, optimized); }
}

export class RouteDB {                            // IRouteDB
  async save(plan, stops, c) {
    const id = await c.insert(
      `INSERT INTO route_plans (route_date, warehouse_id, vehicle_id, driver_id, status, original_km, optimized_km, original_min,
         optimized_min, original_cost, optimized_cost, late_stops, used_live_traffic, load_kg, created_by)
       VALUES ($1,$2,$3,$4,'pending_approval',$5,$6,$7,$8,$9,$10,$11,$12,$13,$14)`,
      [plan.date, plan.warehouseId, plan.vehicleId, plan.driverId, plan.original.km, plan.optimized.km, plan.original.minutes,
        plan.optimized.minutes, plan.original.cost, plan.optimized.cost, plan.optimized.late.length, plan.live, plan.loadKg, plan.createdBy]);
    await this.saveStops(id, stops, plan, c);
    return c.one('SELECT * FROM route_plans WHERE id = $1', [id]);
  }
  async saveStops(routeId, stops, plan, c) {
    await c.query(`DELETE FROM route_stops WHERE route_id = $1 AND status = 'pending'`, [routeId]);
    const base = await c.one(`SELECT COALESCE(MAX(seq), 0) AS m FROM route_stops WHERE route_id = $1`, [routeId]);
    for (let k = 0; k < plan.optimized.order.length; k++) {
      const i = plan.optimized.order[k];
      const etaMin = plan.optimized.etas[k];
      const eta = new Date(new Date(`${plan.date}T00:00:00Z`).getTime() + (etaMin + CT_OFFSET_H * 60) * 60_000);
      await c.query('INSERT INTO route_stops (route_id, shipment_id, seq, original_seq, planned_eta) VALUES ($1,$2,$3,$4,$5)',
        [routeId, stops[i].id, base.m + k + 1, base.m + (plan.original.order.indexOf(i)) + 1, eta]);
      await c.query('UPDATE shipments SET route_id = $2 WHERE id = $1', [stops[i].id, routeId]);
    }
  }
  findById(id) {
    return db.one(`
      SELECT rp.*, w.name AS warehouse_name, w.code AS warehouse_code, w.lat AS depot_lat, w.lng AS depot_lng,
        v.plate, v.capacity_kg, u.name AS driver_name, a.name AS approved_by_name
      FROM route_plans rp JOIN warehouses w ON w.id = rp.warehouse_id LEFT JOIN vehicles v ON v.id = rp.vehicle_id
      LEFT JOIN drivers d ON d.id = rp.driver_id LEFT JOIN users u ON u.id = d.user_id LEFT JOIN users a ON a.id = rp.approved_by
      WHERE rp.id = $1`, [id]);
  }
  stops(routeId) {
    return db.query(`
      SELECT rs.*, s.tracking_no, s.recipient_name, s.city, s.lat, s.lng, s.window_start, s.window_end, s.weight_kg, s.status AS shipment_status
      FROM route_stops rs JOIN shipments s ON s.id = rs.shipment_id WHERE rs.route_id = $1 ORDER BY rs.seq`, [routeId]);
  }
  list({ date, status }) {
    return db.query(`
      SELECT rp.*, w.code AS warehouse_code, v.plate, u.name AS driver_name,
        (SELECT COUNT(*) FROM route_stops rs WHERE rs.route_id = rp.id) AS stop_count,
        (SELECT COUNT(*) FROM route_stops rs WHERE rs.route_id = rp.id AND rs.status IN ('delivered','failed')) AS done_count
      FROM route_plans rp JOIN warehouses w ON w.id = rp.warehouse_id LEFT JOIN vehicles v ON v.id = rp.vehicle_id
      LEFT JOIN drivers d ON d.id = rp.driver_id LEFT JOIN users u ON u.id = d.user_id
      WHERE ($1 IS NULL OR rp.route_date = $1) AND ($2 IS NULL OR rp.status = $2)
      ORDER BY rp.route_date DESC, rp.id DESC LIMIT 100`, [date || null, status || null]);
  }
}

export class ApprovalManager {                    // implements IRouteApproval
  constructor({ comparison, db: rdb, fleet, notifier, audit, rule = new ManualApprovalRule() }) {
    Object.assign(this, { comparison, db: rdb, fleet, notifier, audit, rule });
  }
  pending() { return this.db.list({ status: 'pending_approval' }); }
  /** FR 9.3 Approve Route – the route reaches the driver only after this. */
  async approve(planId, admin, ip) {
    const plan = await this.db.findById(planId);
    if (!plan) throw notFound('Route not found');
    if (plan.status !== 'pending_approval') throw conflict(`Route is ${plan.status.replace('_', ' ')}`);
    await this.fleet.assign(planId, plan.vehicle_id, plan.driver_id, plan.load_kg);    // capacity re-checked (FR 11.3)
    const wasInProgress = await db.one(`SELECT 1 FROM route_stops WHERE route_id = $1 AND status <> 'pending'`, [planId]);
    await db.query(`UPDATE route_plans SET status = $2, approved_by = $3, decided_at = NOW(3) WHERE id = $1`, [planId, wasInProgress ? 'in_progress' : 'approved', admin.id]);
    await this.audit.record(admin, 'route.approve', 'success', { target: `RT-${planId}`, ip });
    const d = await db.one('SELECT user_id FROM drivers WHERE id = $1', [plan.driver_id]);
    if (d) await this.notifier.notify(d.user_id, 'route.assigned', `Route RT-${planId} assigned`, `Your ${plan.route_date} route is ready in the driver app.`, { link: '/driver', channels: ['in_app', 'push'] });
    return this.db.findById(planId);
  }
  async reject(planId, reason, admin, ip) {
    if (!reason) throw badRequest('Give a reason for rejecting the route');
    const plan = await this.db.findById(planId);
    if (!plan || plan.status !== 'pending_approval') throw conflict('Only a route waiting for approval can be rejected');
    const started = await db.one(`SELECT 1 FROM route_stops WHERE route_id = $1 AND status <> 'pending'`, [planId]);
    if (started) {
      // a re-optimization was rejected: keep the route running as it was
      await db.query(`UPDATE route_plans SET status = 'in_progress', reason = $2 WHERE id = $1`, [planId, reason]);
    } else {
      await db.query(`UPDATE route_plans SET status = 'rejected', reason = $2, decided_at = NOW(3), approved_by = $3 WHERE id = $1`, [planId, reason, admin.id]);
      await db.query(`UPDATE shipments SET route_id = NULL WHERE route_id = $1`, [planId]);
    }
    await this.audit.record(admin, 'route.reject', 'success', { target: `RT-${planId}: ${reason}`, ip });
    return this.db.findById(planId);
  }
}

export class ReoptimizationManager {              // implements IReoptimize (FR 9.4)
  constructor({ optimizer, db: rdb, notifier }) { this.optimizer = optimizer; this.db = rdb; this.notifier = notifier; }
  async reoptimize(planId, reason, addShipmentId) {
    const plan = await this.db.findById(planId);
    if (!plan) throw notFound('Route not found');
    if (!['approved', 'in_progress', 'pending_approval'].includes(plan.status)) throw conflict('Only an active route can be re-optimized');
    if (addShipmentId) {
      const s = await db.one('SELECT * FROM shipments WHERE id = $1', [addShipmentId]);
      if (!s || s.route_id || !['confirmed', 'picking', 'packing', 'ready', 'dispatched'].includes(s.status)) throw badRequest('That shipment cannot be added');
      if (s.warehouse_id !== plan.warehouse_id) throw badRequest('Shipment belongs to another warehouse');
      if (Number(plan.load_kg) + Number(s.weight_kg) > plan.capacity_kg) throw conflict(`Adding it would exceed ${plan.plate} capacity`);
      await db.query(`INSERT INTO route_stops (route_id, shipment_id, seq, original_seq) VALUES ($1,$2,999,999)`, [planId, s.id]);
      await db.query(`UPDATE shipments SET route_id = $2 WHERE id = $1`, [s.id, planId]);
      await db.query(`UPDATE route_plans SET load_kg = load_kg + $2 WHERE id = $1`, [planId, s.weight_kg]);
    }
    const pending = (await this.db.stops(planId)).filter((s) => s.status === 'pending');
    const loc = await db.one('SELECT lat, lng FROM driver_locations WHERE route_id = $1 ORDER BY created_at DESC LIMIT 1', [planId]);
    const depot = loc || { lat: plan.depot_lat, lng: plan.depot_lng };
    const stops = pending.map((s) => ({ ...s, id: s.shipment_id, startMin: toMin(s.window_start), endMin: toMin(s.window_end) }));
    const now = new Date();
    const localNowMin = ((now.getUTCHours() + 24 - CT_OFFSET_H) % 24) * 60 + now.getUTCMinutes();
    const today = new Date(now.getTime() - CT_OFFSET_H * 3_600_000).toISOString().slice(0, 10);
    const departMin = plan.route_date === today ? Math.max(8 * 60, localNowMin) : 8 * 60;
    const currentOrder = stops.map((_, i) => i);
    const result = this.optimizer.plan(depot, stops, now, departMin, currentOrder);
    await db.tx(async (c) => {
      await this.db.saveStops(planId, stops, { date: plan.route_date, ...result }, c);
      // A route that has not started goes back for approval; a running route keeps going with the
      // new order (the administrator who pressed Re-optimize reviewed the result on screen).
      const nextStatus = plan.status === 'in_progress' ? 'in_progress' : 'pending_approval';
      await c.query(`UPDATE route_plans SET status = $7, optimized_km = $2, optimized_min = $3, optimized_cost = $4, late_stops = $5, used_live_traffic = $6 WHERE id = $1`,
        [planId, result.optimized.km, result.optimized.minutes, result.optimized.cost, result.optimized.late.length, result.live, nextStatus]);
      await c.query('INSERT INTO reoptimize_requests (route_id, reason) VALUES ($1,$2)', [planId, reason || 'Manual re-optimization']);
    });
    if (plan.status === 'in_progress' && this.notifier) {
      const d = await db.one('SELECT user_id FROM drivers WHERE id = $1', [plan.driver_id]);
      if (d) await this.notifier.notify(d.user_id, 'route.reoptimized', `Route RT-${planId} updated`, `Your remaining stops were re-ordered: ${reason || 'route change'}.`, { link: '/driver', channels: ['in_app', 'push'] });
    }
    return { planId, status: plan.status === 'in_progress' ? 'in_progress' : 'pending_approval', savings: new Savings(result.original, result.optimized), late: result.optimized.late, live: result.live };
  }
}

export function initRouting(app) {
  const fleet = require_('IFleet');
  const notifier = require_('INotification');
  const audit = require_('IAuditController');
  const rdb = new RouteDB();
  const traffic = new TrafficManager({ maps: mapsGateway });
  const optimizer = new OptimizationManager({ traffic });
  const comparison = new ComparisonManager();
  const approval = new ApprovalManager({ comparison, db: rdb, fleet, notifier, audit, rule: new ManualApprovalRule() });
  const reopt = new ReoptimizationManager({ optimizer, db: rdb, notifier });

  /** FR 9.1 + 9.2 – build a plan for a vehicle and its deliveries, save it pending approval. */
  async function optimize({ date, warehouseId, vehicleId, driverId, shipmentIds }, actor) {
    if (!date || !warehouseId || !vehicleId || !driverId) throw badRequest('Choose a date, warehouse, vehicle and driver');
    const where = shipmentIds?.length ? 'AND s.id IN ($3)' : '';
    const params = [Number(warehouseId), date]; if (where) params.push(shipmentIds.map(Number));
    const stops = (await db.query(
      `SELECT s.* FROM shipments s WHERE s.warehouse_id = $1 AND s.window_date = $2 AND s.route_id IS NULL
         AND s.status IN ('confirmed','picking','packing','ready','dispatched') ${where} ORDER BY s.id`, params))
      .map((s) => ({ ...s, startMin: toMin(s.window_start), endMin: toMin(s.window_end) }));
    if (!stops.length) throw badRequest('No unrouted deliveries for this warehouse and date');
    if (stops.length > 60) throw badRequest('At most 60 stops per route');
    const loadKg = stops.reduce((s, x) => s + Number(x.weight_kg), 0);
    await fleet.checkAssignment(Number(vehicleId), Number(driverId), loadKg);           // FR 11.3 block over capacity
    const depot = await db.one('SELECT * FROM warehouses WHERE id = $1', [warehouseId]);
    const t0 = Date.now();
    // Depart 08:00 local, or now if planning for today after 08:00.
    const now = new Date();
    const localNow = new Date(now.getTime() - CT_OFFSET_H * 3_600_000);
    const isToday = localNow.toISOString().slice(0, 10) === date;
    const departMin = isToday ? Math.max(8 * 60, localNow.getUTCHours() * 60 + localNow.getUTCMinutes()) : 8 * 60;
    const departAt = new Date(new Date(`${date}T00:00:00Z`).getTime() + (departMin + CT_OFFSET_H * 60) * 60_000);
    const result = optimizer.plan(depot, stops, departAt, departMin);
    const ms = Date.now() - t0;
    const plan = { date, warehouseId: Number(warehouseId), vehicleId: Number(vehicleId), driverId: Number(driverId), loadKg, createdBy: actor.id, ...result };
    const row = await db.tx((c) => rdb.save(plan, stops, c));
    return { planId: row.id, computeMs: ms, savings: comparison.compare(result.original, result.optimized), late: result.optimized.late, live: result.live, needsApproval: approval.rule.needsApproval(plan, comparison.compare(result.original, result.optimized)) };
  }

  async function details(id) {
    const plan = await rdb.findById(id);
    if (!plan) throw notFound('Route not found');
    const stops = await rdb.stops(id);
    const byOriginal = [...stops].sort((a, b) => a.original_seq - b.original_seq);
    const reqs = await db.query('SELECT * FROM reoptimize_requests WHERE route_id = $1 ORDER BY requested_at DESC', [id]);
    const location = await db.one('SELECT lat, lng, created_at FROM driver_locations WHERE route_id = $1 ORDER BY created_at DESC LIMIT 1', [id]);
    return {
      plan, stops, originalOrder: byOriginal.map((s) => s.shipment_id), reoptimizations: reqs, location,
      savings: { savedKm: +(plan.original_km - plan.optimized_km).toFixed(1), savedPct: plan.original_km ? +(((plan.original_km - plan.optimized_km) / plan.original_km) * 100).toFixed(1) : 0,
        savedMin: plan.original_min - plan.optimized_min, savedCost: +(plan.original_cost - plan.optimized_cost).toFixed(2) },
    };
  }

  provide('IRouting', { optimize, details, list: (f) => rdb.list(f) });

  const r = Router();
  r.use(serviceMetrics('S7 Routing'), requireAuth, requireRole(ADMIN));
  r.get('/', h(async (req, res) => res.json(await rdb.list(req.query))));
  r.get('/candidates', h(async (req, res) => {
    required(req.query, ['date', 'warehouseId']);
    res.json(await db.query(`SELECT id, tracking_no, recipient_name, city, lat, lng, weight_kg, window_start, window_end, status, service_level
      FROM shipments WHERE warehouse_id = $1 AND window_date = $2 AND route_id IS NULL AND status IN ('confirmed','picking','packing','ready','dispatched') ORDER BY id`,
    [Number(req.query.warehouseId), req.query.date]));
  }));
  r.post('/optimize', h(async (req, res) => res.status(201).json(await optimize(req.body, req.user))));
  r.get('/pending', h(async (_req, res) => res.json(await approval.pending())));
  r.get('/:id', h(async (req, res) => res.json(await details(Number(req.params.id)))));
  r.post('/:id/approve', h(async (req, res) => res.json(await approval.approve(Number(req.params.id), req.user, ipOf(req)))));
  r.post('/:id/reject', h(async (req, res) => res.json(await approval.reject(Number(req.params.id), req.body.reason, req.user, ipOf(req)))));
  r.post('/:id/reoptimize', h(async (req, res) => res.json(await reopt.reoptimize(Number(req.params.id), req.body.reason, req.body.addShipmentId ? Number(req.body.addShipmentId) : null))));
  app.use('/api/routes', r);
}
