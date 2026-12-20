// S5 Tracking service (FR6 Manage Tracking) – owner: Arsany Mansour.
// Provides: ITracking   Requires: IPrediction (S8), INotification (S6, via events), IShipment (S4)
// Stores location and status events and answers tracking queries.
import { Router } from 'express';
import { provide, require_ } from '../../core/container.js';
import { db } from '../../core/db.js';
import { events } from '../../core/events.js';
import { h, serviceMetrics, notFound, forbidden, badRequest } from '../../core/http.js';
import { requireAuth, requireRole, ADMIN, CUSTOMER, WAREHOUSE } from '../../core/auth.js';

const STATUS_ORDER = ['confirmed', 'picking', 'packing', 'ready', 'dispatched', 'in_transit', 'delivered'];

export class TrackingManager {                  // implements ITracking
  constructor({ shipments, prediction }) { this.shipments = shipments; this.prediction = prediction; }

  timeline(shipmentId) {
    return db.query('SELECT id, status, note, lat, lng, created_at FROM shipment_events WHERE shipment_id = $1 ORDER BY created_at, id', [shipmentId]);
  }

  /** The one entry point for a status change after creation (FR 6.3 + FR 7.1 via the event). */
  async recordStatus(shipmentId, status, note, { lat, lng } = {}) {
    const s = await this.shipments.setStatus(shipmentId, status, note);
    if (!s) throw notFound('Shipment not found');
    await db.query('INSERT INTO shipment_events (shipment_id, status, note, lat, lng) VALUES ($1,$2,$3,$4,$5)',
      [shipmentId, status, note || null, lat ?? null, lng ?? null]);
    events.publish('shipment.status_changed', { shipment: s, status });
    if (status === 'delivered') events.publish('shipment.delivered', { shipment: s, status });
    if (status === 'failed') events.publish('shipment.failed', { shipment: s, status, note });
    return s;
  }

  /** FR 12.4 → stores the driver's GPS fix. */
  async recordLocation(driverId, routeId, lat, lng) {
    if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) throw badRequest('Invalid coordinates');
    const id = await db.insert('INSERT INTO driver_locations (driver_id, route_id, lat, lng) VALUES ($1,$2,$3,$4)', [driverId, routeId || null, lat, lng]);
    return db.one('SELECT * FROM driver_locations WHERE id = $1', [id]);
  }

  async latestLocationForRoute(routeId) {
    if (!routeId) return null;
    return db.one('SELECT lat, lng, created_at FROM driver_locations WHERE route_id = $1 ORDER BY created_at DESC LIMIT 1', [routeId]);
  }

  /** FR 6.1 / 6.2 / 6.3 – everything the tracking page shows. */
  async track(shipment) {
    const [timeline, location, eta, stops, proofs] = await Promise.all([
      this.timeline(shipment.id),
      ['dispatched', 'in_transit'].includes(shipment.status) ? this.latestLocationForRoute(shipment.route_id) : null,
      this.prediction.predict(shipment.id),
      shipment.route_id
        ? db.query(`SELECT rs.seq, rs.status, s.lat, s.lng, s.id = $2 AS mine FROM route_stops rs JOIN shipments s ON s.id = rs.shipment_id WHERE rs.route_id = $1 ORDER BY rs.seq`, [shipment.route_id, shipment.id])
        : [],
      db.query('SELECT id, type, recipient_name, created_at FROM proofs WHERE shipment_id = $1 ORDER BY created_at', [shipment.id]),
    ]);
    const myStop = stops.find((s) => s.mine);
    const stopsBefore = myStop ? stops.filter((s) => s.seq < myStop.seq && s.status === 'pending').length : null;
    return {
      shipment,
      timeline,
      location,
      eta,
      proofs,
      stopsBefore,
      origin: { lat: shipment.origin_lat, lng: shipment.origin_lng, name: shipment.warehouse_name },
      destination: { lat: shipment.lat, lng: shipment.lng },
      progress: STATUS_ORDER.indexOf(shipment.status),
      refreshSeconds: 30,
    };
  }

  async findByTrackingNo(no) {
    const s = await this.shipments.findByTracking(no);
    if (!s) return null;
    return { ...s, timeline: await this.timeline(s.id) };
  }
}

export function initTracking(app) {
  const shipments = require_('IShipment');
  const prediction = require_('IPrediction');
  const manager = new TrackingManager({ shipments, prediction });
  provide('ITrackingController', manager);

  const r = Router();
  r.use(serviceMetrics('S5 Tracking'));

  // FR 6.4 Find Shipment – public lookup by tracking number (no personal data returned).
  r.get('/public/:trackingNo', h(async (req, res) => {
    const s = await shipments.findByTracking(req.params.trackingNo.trim());
    if (!s) throw notFound('No shipment with that tracking number');
    const t = await manager.track(s);
    res.json({
      trackingNo: s.tracking_no, status: s.status, city: s.city, serviceLevel: s.service_level,
      window: { date: s.window_date, start: s.window_start, end: s.window_end },
      eta: t.eta, timeline: t.timeline.map(({ status, note, created_at }) => ({ status, note, created_at })),
      location: t.location, destination: { lat: s.lat, lng: s.lng }, origin: t.origin, stopsBefore: t.stopsBefore,
    });
  }));

  r.use(requireAuth);
  r.get('/shipments/:id', requireRole(CUSTOMER, ADMIN, WAREHOUSE), h(async (req, res) => {
    const s = await shipments.findRaw(Number(req.params.id));
    if (!s) throw notFound('Shipment not found');
    if (req.user.role === CUSTOMER && s.customer_id !== req.user.id) throw forbidden();
    res.json(await manager.track(s));
  }));
  // Live map of everything moving (operations overview).
  r.get('/live', requireRole(ADMIN, WAREHOUSE), h(async (_req, res) => {
    res.json(await db.query(`
      SELECT rp.id AS route_id, v.plate, u.name AS driver, dl.lat, dl.lng, dl.created_at
      FROM route_plans rp
      JOIN driver_locations dl ON dl.id = (SELECT MAX(x.id) FROM driver_locations x WHERE x.route_id = rp.id)
      LEFT JOIN vehicles v ON v.id = rp.vehicle_id LEFT JOIN drivers d ON d.id = rp.driver_id LEFT JOIN users u ON u.id = d.user_id
      WHERE rp.status = 'in_progress' ORDER BY rp.id`));
  }));
  app.use('/api/tracking', r);
}
