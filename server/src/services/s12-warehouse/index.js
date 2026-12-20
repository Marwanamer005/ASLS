// S12 Warehouse service (FR15 Manage Warehouse).
// Provides: IWarehouse   Requires: IShipment (S4), IInventory (S10), ITracking (S5, timeline)
import { Router } from 'express';
import { provide, require_ } from '../../core/container.js';
import { db } from '../../core/db.js';
import { h, required, serviceMetrics, badRequest, notFound, conflict } from '../../core/http.js';
import { requireAuth, requireRole, STAFF } from '../../core/auth.js';

export const STAGES = ['confirmed', 'picking', 'packing', 'ready', 'dispatched'];
const QUEUE_LABEL = { confirmed: 'To pick', picking: 'Picking', packing: 'Packing', ready: 'Ready to dispatch' };

export class WarehouseManager {                  // implements IWarehouse
  constructor({ shipments, inventory, tracking }) { Object.assign(this, { shipments, inventory, tracking }); }

  /** FR 15.1 Show Queues */
  async queues(warehouseId, date) {
    const rows = await db.query(`
      SELECT s.id, s.tracking_no, s.recipient_name, s.city, s.status, s.service_level, s.window_date, s.window_start, s.window_end,
             s.weight_kg, s.route_id, s.updated_at,
             COALESCE((SELECT JSON_ARRAYAGG(JSON_OBJECT('sku', l.sku, 'qty', l.qty)) FROM shipment_lines l WHERE l.shipment_id = s.id), JSON_ARRAY()) AS \`lines\`
      FROM shipments s WHERE s.warehouse_id = $1 AND s.status IN ('confirmed','picking','packing','ready')
        AND ($2 IS NULL OR s.window_date <= $2)
      ORDER BY s.window_date, (s.service_level = 'express') DESC, s.window_end, s.id`, [warehouseId, date || null]);
    return Object.keys(QUEUE_LABEL).map((stage) => ({ stage, label: QUEUE_LABEL[stage], orders: rows.filter((r) => r.status === stage) }));
  }

  /** FR 15.2 Move Order – one stage forward; dispatch deducts stock (FR 13.5). */
  async moveOrder(shipmentId, actor) {
    const s = await this.shipments.findRaw(shipmentId);
    if (!s) throw notFound('Order not found');
    if (actor.role === 'warehouse_manager' && actor.warehouseId && s.warehouse_id !== actor.warehouseId) throw conflict('This order belongs to another warehouse');
    const i = STAGES.indexOf(s.status);
    if (i < 0 || i === STAGES.length - 1) throw badRequest(`An order that is ${s.status.replace('_', ' ')} cannot move to another fulfilment stage`);
    const next = STAGES[i + 1];
    if (next === 'dispatched') {
      if (!s.route_id) throw conflict('Assign this order to an approved route before dispatch');
      const route = await db.one('SELECT status FROM route_plans WHERE id = $1', [s.route_id]);
      if (!['approved', 'in_progress'].includes(route?.status)) throw conflict('The route for this order is not approved yet');
      await this.inventory.consume(shipmentId, s.tracking_no, actor.id);
    }
    const notes = { picking: 'Picking started', packing: 'Picked – packing', ready: 'Packed – ready to dispatch', dispatched: `Dispatched from ${s.warehouse_code}` };
    return this.tracking.recordStatus(shipmentId, next, notes[next]);
  }

  /** FR 15.3 Dock Schedule */
  docks(warehouseId, date) {
    return db.query(`SELECT * FROM dock_slots WHERE warehouse_id = $1 AND DATE(CONVERT_TZ(starts_at, '+00:00', '-06:00')) = $2 ORDER BY starts_at, dock`, [warehouseId, date]);
  }
  async addDockSlot(warehouseId, b) {
    if (!['inbound', 'outbound'].includes(b.direction)) throw badRequest('Direction must be inbound or outbound');
    const s = new Date(b.startsAt), e = new Date(b.endsAt);
    if (!(e > s)) throw badRequest('Slot must end after it starts');
    const clash = await db.one(`SELECT 1 FROM dock_slots WHERE warehouse_id = $1 AND dock = $2 AND starts_at < $4 AND ends_at > $3`, [warehouseId, b.dock, s, e]);
    if (clash) throw conflict(`${b.dock} is already booked at that time`);
    const id = await db.insert(`INSERT INTO dock_slots (warehouse_id, dock, direction, carrier, reference, starts_at, ends_at) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [warehouseId, b.dock, b.direction, b.carrier, b.reference || null, s, e]);
    return db.one('SELECT * FROM dock_slots WHERE id = $1', [id]);
  }
  async setDockStatus(id, status) {
    if (!['scheduled', 'in_progress', 'done'].includes(status)) throw badRequest('Unknown status');
    await db.query('UPDATE dock_slots SET status = $2 WHERE id = $1', [id, status]);
    return db.one('SELECT * FROM dock_slots WHERE id = $1', [id]);
  }

  /** FR 15.4 Outbound Readiness – share of orders due by the date that are ready or gone. */
  async readiness(date) {
    const rows = await db.query(`
      SELECT w.id, w.code, w.name,
        CAST(COALESCE(SUM(s.status <> 'cancelled'), 0) AS SIGNED) AS total,
        CAST(COALESCE(SUM(s.status IN ('ready','dispatched','in_transit','delivered')), 0) AS SIGNED) AS ready,
        CAST(COALESCE(SUM(s.status IN ('confirmed','picking','packing')), 0) AS SIGNED) AS open
      FROM warehouses w LEFT JOIN shipments s ON s.warehouse_id = w.id AND s.window_date = $1
      GROUP BY w.id, w.code, w.name ORDER BY w.id`, [date]);
    return rows.map((r) => ({ ...r, readyPct: r.total ? Math.round((r.ready / r.total) * 100) : 100 }));
  }
}

export function initWarehouse(app) {
  const manager = new WarehouseManager({
    shipments: require_('IShipment'), inventory: require_('IInventory'), tracking: require_('ITrackingController'),
  });
  provide('IWarehouse', manager);

  const today = () => new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10);
  const wh = (req) => Number(req.query.warehouseId || req.body?.warehouseId) || req.user.warehouseId || 1;

  const r = Router();
  r.use(serviceMetrics('S12 Warehouse'), requireAuth, requireRole(...STAFF));
  r.get('/queues', h(async (req, res) => res.json(await manager.queues(wh(req), req.query.date))));
  r.post('/orders/:id/advance', h(async (req, res) => res.json(await manager.moveOrder(Number(req.params.id), req.user))));
  r.get('/docks', h(async (req, res) => res.json(await manager.docks(wh(req), req.query.date || today()))));
  r.post('/docks', h(async (req, res) => {
    required(req.body, ['dock', 'direction', 'carrier', 'startsAt', 'endsAt']);
    res.status(201).json(await manager.addDockSlot(wh(req), req.body));
  }));
  r.patch('/docks/:id', h(async (req, res) => res.json(await manager.setDockStatus(Number(req.params.id), req.body.status))));
  r.get('/readiness', h(async (req, res) => res.json(await manager.readiness(req.query.date || today()))));
  app.use('/api/warehouse', r);
}
