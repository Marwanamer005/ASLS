// S9 Fleet service (FR11 Manage Fleet, FR12 Manage Deliveries – driver app).
// Provides: IFleet   Requires: ITracking (S5), INotification (S6), ISettings (S3)
import { every } from '../../core/scheduler.js';
import { Router } from 'express';
import { provide, require_ } from '../../core/container.js';
import { db } from '../../core/db.js';
import { events } from '../../core/events.js';
import { h, required, serviceMetrics, badRequest, notFound, conflict, forbidden } from '../../core/http.js';
import { requireAuth, requireRole, ADMIN, DRIVER } from '../../core/auth.js';

const SERVICE_INTERVAL_DAYS = 90;

export class FleetManager {                          // implements IFleet (FR11)
  constructor({ notifier, settings }) { this.notifier = notifier; this.settings = settings; }

  vehicles() {
    return db.query(`
      SELECT v.*, w.code AS home_code,
        (v.next_service_date IS NOT NULL AND v.next_service_date <= CURRENT_DATE + INTERVAL 3 DAY) AS service_due,
        (SELECT rp.id FROM route_plans rp WHERE rp.vehicle_id = v.id AND rp.status IN ('approved','in_progress') ORDER BY rp.route_date DESC LIMIT 1) AS active_route
      FROM vehicles v LEFT JOIN warehouses w ON w.id = v.home_warehouse ORDER BY v.status = 'retired', v.plate`);
  }
  drivers() {
    return db.query(`
      SELECT d.*, u.name, u.email, u.phone, u.active,
        (SELECT rp.id FROM route_plans rp WHERE rp.driver_id = d.id AND rp.status IN ('approved','in_progress') ORDER BY rp.route_date DESC LIMIT 1) AS active_route,
        (SELECT JSON_OBJECT('lat', l.lat, 'lng', l.lng, 'created_at', DATE_FORMAT(l.created_at, '%Y-%m-%dT%H:%i:%s.%fZ')) FROM driver_locations l WHERE l.id = (SELECT MAX(x.id) FROM driver_locations x WHERE x.driver_id = d.id)) AS last_location
      FROM drivers d JOIN users u ON u.id = d.user_id ORDER BY d.status = 'retired', u.name`);
  }
  async addVehicle({ plate, type, capacityKg, nextServiceDate, homeWarehouse }) {
    if (!plate || !type || !(Number(capacityKg) > 0)) throw badRequest('Plate, type and a capacity above 0 are required');
    const id = await db.insert(`INSERT INTO vehicles (plate, type, capacity_kg, next_service_date, home_warehouse) VALUES ($1,$2,$3,$4,$5)`,
      [plate.toUpperCase(), type, Number(capacityKg), nextServiceDate || null, homeWarehouse || null]);
    return db.one('SELECT * FROM vehicles WHERE id = $1', [id]);
  }
  async editVehicle(id, b) {
    const v = await db.one('SELECT * FROM vehicles WHERE id = $1', [id]);
    if (!v) throw notFound('Vehicle not found');
    const status = b.status ?? v.status;
    if (!['available', 'on_route', 'maintenance', 'retired'].includes(status)) throw badRequest('Unknown status');
    await db.query(`UPDATE vehicles SET plate = $2, type = $3, capacity_kg = $4, next_service_date = $5, status = $6, home_warehouse = $7 WHERE id = $1`,
      [id, (b.plate ?? v.plate).toUpperCase(), b.type ?? v.type, Number(b.capacityKg ?? v.capacity_kg), b.nextServiceDate || v.next_service_date, status, b.homeWarehouse ?? v.home_warehouse]);
    return db.one('SELECT * FROM vehicles WHERE id = $1', [id]);
  }
  async retireVehicle(id) {
    const active = await db.one(`SELECT 1 FROM route_plans WHERE vehicle_id = $1 AND status IN ('approved','in_progress')`, [id]);
    if (active) throw conflict('This vehicle is on an active route');
    await db.query(`UPDATE vehicles SET status = 'retired' WHERE id = $1`, [id]);
    return db.one('SELECT * FROM vehicles WHERE id = $1', [id]);
  }
  async serviceDone(id) {
    await db.query(`UPDATE vehicles SET status = 'available', next_service_date = CURRENT_DATE + INTERVAL $2 DAY WHERE id = $1`, [id, SERVICE_INTERVAL_DAYS]);
    return db.one('SELECT * FROM vehicles WHERE id = $1', [id]);
  }
  async registerDriver(userId, licenseNo) {
    await db.query('INSERT IGNORE INTO drivers (user_id, license_no) VALUES ($1,$2)', [userId, licenseNo]);
    return db.one('SELECT * FROM drivers WHERE user_id = $1', [userId]);
  }
  async editDriver(id, { licenseNo, status }) {
    if (status && !['available', 'on_route', 'off_duty', 'retired'].includes(status)) throw badRequest('Unknown status');
    await db.query('UPDATE drivers SET license_no = COALESCE($2, license_no), status = COALESCE($3, status) WHERE id = $1', [id, licenseNo || null, status || null]);
    const d = await db.one('SELECT * FROM drivers WHERE id = $1', [id]);
    if (!d) throw notFound('Driver not found');
    return d;
  }
  /** getAvailable(date) – vehicles and drivers free for routing (FR 11.2). */
  async getAvailable(date) {
    const busyV = await db.query(`SELECT vehicle_id FROM route_plans WHERE route_date = $1 AND status IN ('approved','in_progress') AND vehicle_id IS NOT NULL`, [date]);
    const busyD = await db.query(`SELECT driver_id FROM route_plans WHERE route_date = $1 AND status IN ('approved','in_progress') AND driver_id IS NOT NULL`, [date]);
    const bv = new Set(busyV.map((r) => r.vehicle_id)), bd = new Set(busyD.map((r) => r.driver_id));
    return {
      vehicles: (await this.vehicles()).filter((v) => v.status === 'available' && !bv.has(v.id)),
      drivers: (await this.drivers()).filter((d) => d.status === 'available' && d.active && !bd.has(d.id)),
    };
  }
  /** assign(planId, vehicleId, driverId) – FR 11.3, blocked when load > capacity. */
  async checkAssignment(vehicleId, driverId, loadKg) {
    const v = await db.one('SELECT * FROM vehicles WHERE id = $1', [vehicleId]);
    if (!v || v.status === 'retired') throw badRequest('Choose an active vehicle');
    if (v.status === 'maintenance') throw conflict(`${v.plate} is in maintenance`);
    if (loadKg > v.capacity_kg) throw conflict(`Load of ${Math.round(loadKg)} kg exceeds ${v.plate} capacity of ${v.capacity_kg} kg`, { loadKg, capacityKg: v.capacity_kg });
    const d = await db.one('SELECT d.*, u.active FROM drivers d JOIN users u ON u.id = d.user_id WHERE d.id = $1', [driverId]);
    if (!d || !d.active || d.status === 'retired') throw badRequest('Choose an active driver');
    return { vehicle: v, driver: d };
  }
  async assign(planId, vehicleId, driverId, loadKg) {
    await this.checkAssignment(vehicleId, driverId, loadKg);
    await db.query('UPDATE route_plans SET vehicle_id = $2, driver_id = $3 WHERE id = $1', [planId, vehicleId, driverId]);
    return { ok: true };
  }
  /** FR 11.4 Maintenance Alert */
  async checkMaintenance() {
    const due = await db.query(`SELECT * FROM vehicles WHERE status <> 'retired' AND next_service_date <= CURRENT_DATE + INTERVAL 3 DAY`);
    if (due.length && (await this.settings.isRuleEnabled('vehicle.service_due', 'notify_admin'))) {
      for (const v of due) {
        const already = await db.one(`SELECT 1 FROM notifications WHERE event = 'vehicle.service_due' AND message LIKE $1 AND created_at > NOW(3) - INTERVAL 1 DAY`, [`%${v.plate}%`]);
        if (!already) await this.notifier.notifyRole('administrator', 'vehicle.service_due', `Service due: ${v.plate}`,
          `${v.plate} (${v.type}) is due for scheduled maintenance on ${v.next_service_date}.`, { link: '/admin/fleet', channels: ['in_app', 'email'] });
      }
    }
    return due;
  }
}

export class DeliveryManager {                       // driver app (FR12)
  constructor({ tracking }) { this.tracking = tracking; }

  async driverFor(userId) {
    const d = await db.one('SELECT * FROM drivers WHERE user_id = $1', [userId]);
    if (!d) throw forbidden('No driver profile for this account');
    return d;
  }
  /** FR 12.1 Show Route */
  async today(userId) {
    const d = await this.driverFor(userId);
    const route = await db.one(`
      SELECT rp.*, v.plate, v.type AS vehicle_type, w.name AS warehouse_name, w.lat AS origin_lat, w.lng AS origin_lng
      FROM route_plans rp LEFT JOIN vehicles v ON v.id = rp.vehicle_id JOIN warehouses w ON w.id = rp.warehouse_id
      WHERE rp.driver_id = $1 AND rp.status IN ('approved','in_progress')
      ORDER BY rp.route_date, rp.id LIMIT 1`, [d.id]);
    if (!route) return { driver: d, route: null, stops: [] };
    const stops = await db.query(`
      SELECT rs.*, s.tracking_no, s.recipient_name, s.recipient_phone, s.address, s.city, s.lat, s.lng, s.status AS shipment_status,
             s.window_start, s.window_end, s.instructions, s.predicted_eta, s.risk, s.delay_probability, s.weight_kg, s.service_level,
             (SELECT COUNT(*) FROM proofs p WHERE p.shipment_id = s.id) AS proofs
      FROM route_stops rs JOIN shipments s ON s.id = rs.shipment_id WHERE rs.route_id = $1 ORDER BY rs.seq`, [route.id]);
    for (const s of stops) s.navigationUrl = `https://www.google.com/maps/dir/?api=1&destination=${s.lat},${s.lng}`;
    return { driver: d, route, stops };
  }
  async startRoute(userId) {
    const { driver, route, stops } = await this.today(userId);
    if (!route) throw notFound('No route assigned to you');
    if (route.status === 'in_progress') return { ok: true };
    await db.query(`UPDATE route_plans SET status = 'in_progress' WHERE id = $1`, [route.id]);
    await db.query(`UPDATE vehicles SET status = 'on_route' WHERE id = $1`, [route.vehicle_id]);
    await db.query(`UPDATE drivers SET status = 'on_route' WHERE id = $1`, [driver.id]);
    let waiting = 0;
    for (const s of stops) {
      if (s.shipment_status === 'dispatched') await this.tracking.recordStatus(s.shipment_id, 'in_transit', `Out for delivery with ${route.plate}`);
      else if (s.shipment_status !== 'in_transit') waiting += 1;
    }
    await this.tracking.recordLocation(driver.id, route.id, route.origin_lat, route.origin_lng);
    return { ok: true, awaitingDispatch: waiting };
  }
  async stopFor(userId, stopId) {
    const { driver, route } = await this.today(userId);
    const stop = route && await db.one('SELECT rs.*, s.status AS shipment_status FROM route_stops rs JOIN shipments s ON s.id = rs.shipment_id WHERE rs.id = $1 AND rs.route_id = $2', [stopId, route.id]);
    if (!stop) throw notFound('Stop not on your current route');
    return { driver, route, stop };
  }
  /** FR 12.2 Update Stop */
  async updateStop(userId, stopId, { status, reason }) {
    const { driver, route, stop } = await this.stopFor(userId, stopId);
    if (route.status !== 'in_progress') throw badRequest('Start the route first');
    if (!['arrived', 'delivered', 'failed'].includes(status)) throw badRequest('Status must be arrived, delivered or failed');
    if (['delivered', 'failed'].includes(stop.status)) throw conflict('This stop is already closed');
    if (!['dispatched', 'in_transit'].includes(stop.shipment_status)) throw conflict('This shipment has not been dispatched by the warehouse yet');
    if (status === 'failed' && !reason) throw badRequest('Give a reason for the failed delivery');
    if (status === 'delivered') {
      const proof = await db.one('SELECT 1 FROM proofs WHERE shipment_id = $1', [stop.shipment_id]);
      if (!proof) throw badRequest('Capture a signature or photo before marking delivered');
    }
    const loc = await db.one('SELECT lat, lng FROM driver_locations WHERE driver_id = $1 ORDER BY created_at DESC LIMIT 1', [driver.id]);
    if (status === 'arrived') {
      await db.query(`UPDATE route_stops SET status = 'arrived', arrived_at = NOW(3) WHERE id = $1`, [stopId]);
      await this.tracking.recordStatus(stop.shipment_id, 'in_transit', 'Driver arrived at the delivery address', loc || {});
    } else {
      await db.query(`UPDATE route_stops SET status = $2, fail_reason = $3, completed_at = NOW(3) WHERE id = $1`, [stopId, status, reason || null]);
      await this.tracking.recordStatus(stop.shipment_id, status, status === 'failed' ? `Delivery failed: ${reason}` : 'Delivered', loc || {});
    }
    const open = await db.one(`SELECT COUNT(*) AS n FROM route_stops WHERE route_id = $1 AND status IN ('pending','arrived')`, [route.id]);
    if (open.n === 0) {
      await db.query(`UPDATE route_plans SET status = 'completed' WHERE id = $1`, [route.id]);
      await db.query(`UPDATE vehicles SET status = 'available', odometer_km = odometer_km + $2 WHERE id = $1`, [route.vehicle_id, Math.round(route.optimized_km || 0)]);
      await db.query(`UPDATE drivers SET status = 'available' WHERE id = $1`, [driver.id]);
    }
    return { ok: true, routeCompleted: open.n === 0 };
  }
  /** FR 12.3 Capture Proof */
  async captureProof(userId, stopId, { type, data, recipientName }) {
    const { stop } = await this.stopFor(userId, stopId);
    if (!['signature', 'photo'].includes(type)) throw badRequest('Proof type must be signature or photo');
    if (!/^data:image\/(png|jpeg|webp);base64,/.test(data || '')) throw badRequest('Proof must be an image');
    if (data.length > 2_500_000) throw badRequest('Image is too large (max ~1.8 MB)');
    const id = await db.insert('INSERT INTO proofs (shipment_id, type, data, recipient_name) VALUES ($1,$2,$3,$4)',
      [stop.shipment_id, type, data, recipientName || null]);
    return db.one('SELECT id, type, recipient_name, created_at FROM proofs WHERE id = $1', [id]);
  }
  /** FR 12.4 Send Location */
  async sendLocation(userId, { lat, lng }) {
    const { driver, route } = await this.today(userId);
    const row = await this.tracking.recordLocation(driver.id, route?.id, Number(lat), Number(lng));
    if (route) events.publish('location.updated', { routeId: route.id, lat, lng });
    return row;
  }
}

export function initFleet(app) {
  const fleet = new FleetManager({ notifier: require_('INotification'), settings: require_('ISettingsController') });
  const deliveries = new DeliveryManager({ tracking: require_('ITrackingController') });
  provide('IFleet', fleet);
  provide('IFleetDriverController', { registerDriver: (uid, lic) => fleet.registerDriver(uid, lic) });

  every('fleet.maintenance', 6 * 3_600_000, () => fleet.checkMaintenance(), { firstRunMs: 4000 });  // FR 11.4

  const r = Router();
  r.use(serviceMetrics('S9 Fleet'), requireAuth);
  // FR11 – administrators
  r.get('/vehicles', requireRole(ADMIN), h(async (_req, res) => res.json(await fleet.vehicles())));
  r.post('/vehicles', requireRole(ADMIN), h(async (req, res) => res.status(201).json(await fleet.addVehicle(req.body))));
  r.patch('/vehicles/:id', requireRole(ADMIN), h(async (req, res) => res.json(await fleet.editVehicle(Number(req.params.id), req.body))));
  r.post('/vehicles/:id/retire', requireRole(ADMIN), h(async (req, res) => res.json(await fleet.retireVehicle(Number(req.params.id)))));
  r.post('/vehicles/:id/service-done', requireRole(ADMIN), h(async (req, res) => res.json(await fleet.serviceDone(Number(req.params.id)))));
  r.get('/drivers', requireRole(ADMIN), h(async (_req, res) => res.json(await fleet.drivers())));
  r.patch('/drivers/:id', requireRole(ADMIN), h(async (req, res) => res.json(await fleet.editDriver(Number(req.params.id), req.body))));
  r.get('/available', requireRole(ADMIN), h(async (req, res) => res.json(await fleet.getAvailable(req.query.date || new Date().toISOString().slice(0, 10)))));
  r.get('/maintenance', requireRole(ADMIN), h(async (_req, res) => res.json(await fleet.checkMaintenance())));
  // FR12 – driver app
  r.get('/driver/today', requireRole(DRIVER), h(async (req, res) => res.json(await deliveries.today(req.user.id))));
  r.post('/driver/start', requireRole(DRIVER), h(async (req, res) => res.json(await deliveries.startRoute(req.user.id))));
  r.post('/driver/stops/:id/status', requireRole(DRIVER), h(async (req, res) => {
    required(req.body, ['status']);
    res.json(await deliveries.updateStop(req.user.id, Number(req.params.id), req.body));
  }));
  r.post('/driver/stops/:id/proof', requireRole(DRIVER), h(async (req, res) => {
    required(req.body, ['type', 'data']);
    res.status(201).json(await deliveries.captureProof(req.user.id, Number(req.params.id), req.body));
  }));
  r.post('/driver/location', requireRole(DRIVER), h(async (req, res) => {
    required(req.body, ['lat', 'lng']);
    res.json(await deliveries.sendLocation(req.user.id, req.body));
  }));
  app.use('/api/fleet', r);
}
