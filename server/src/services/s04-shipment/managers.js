// S4 Shipment – «manager» classes (FR5 Manage Shipments, FR8 Manage Customer Portal).
// ShipmentManager.create() follows the "Create Shipment" sequence diagram step by step.
import { db } from '../../core/db.js';
import { events } from '../../core/events.js';
import { HttpError, badRequest, notFound, forbidden } from '../../core/http.js';
import { AddressResult, StockResult, SupportTicket, Shipment, ACTIVE } from './models.js';
import { pricingFor } from './pricing.js';

/** AddressManager implements IAddressCheck (FR 5.2 Validate Address) – uses IMapsGateway. */
export class AddressManager {
  constructor({ maps }) { this.maps = maps; }
  verify({ address, city }) { return new AddressResult(this.maps.geocode(address, city)); }
  suggest(text) { return this.maps.suggest(text); }
}

/** StockManager implements IStockCheck (FR 5.6 Check Stock) – asks IInventory (S10). */
export class StockManager {
  constructor({ inventory }) { this.inventory = inventory; }
  /** credit = lines this shipment already holds (when editing), counted as available. */
  async check(lines, warehouseId, credit = []) {
    const missing = [];
    for (const l of lines) {
      const own = credit.filter((c) => c.sku === l.sku).reduce((n, c) => n + c.qty, 0);
      const available = (await this.inventory.getAvailable(l.sku, warehouseId)) + own;
      if (available < l.qty) missing.push({ sku: l.sku, requested: l.qty, available });
    }
    return new StockResult({ warehouseId, lines, missing });
  }
  reserve(shipmentId, lines, warehouseId, c) { return this.inventory.reserve(shipmentId, lines, warehouseId, c); }
  release(shipmentId, c) { return this.inventory.release(shipmentId, c); }
}

function normaliseLines(lines) {
  if (!Array.isArray(lines) || !lines.length) throw badRequest('Add at least one product (SKU and quantity)');
  const merged = new Map();
  for (const l of lines) {
    const qty = Number(l.qty);
    if (!l.sku || !Number.isInteger(qty) || qty <= 0) throw badRequest('Every product needs a SKU and a whole quantity above 0');
    merged.set(l.sku, (merged.get(l.sku) || 0) + qty);
  }
  return [...merged].map(([sku, qty]) => ({ sku, qty }));
}

function validateWindow({ window_date, window_start, window_end, service_level }) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(window_date || '')) throw badRequest('Choose a delivery date');
  const today = new Date().toISOString().slice(0, 10);
  if (window_date < today) throw badRequest('Delivery date cannot be in the past');
  if (!/^\d\d:\d\d/.test(window_start || '') || !/^\d\d:\d\d/.test(window_end || '')) throw badRequest('Choose a delivery window');
  if (window_start >= window_end) throw badRequest('Delivery window must start before it ends');
  if (!['standard', 'express'].includes(service_level)) throw badRequest('Service level must be standard or express');
}

/** ShipmentManager implements IShipmentOrders (FR 5.1, 5.3, 5.4, 5.5). */
export class ShipmentManager {
  constructor({ address, stock, db: sdb }) {
    this.address = address;     // IAddressCheckController
    this.stock = stock;         // IStockCheckController
    this.db = sdb;              // IShipmentDB
  }

  /** Builds and prices a shipment without saving it (main flow steps 3–6). */
  async quote(customer, req, credit = []) {
    const lines = normaliseLines(req.lines);
    const s = {
      customer_id: customer.id,
      warehouse_id: Number(req.warehouseId),
      sender_name: req.senderName || customer.name,
      recipient_name: req.recipientName,
      recipient_phone: req.recipientPhone,
      address: req.address, city: req.city,
      weight_kg: Number(req.weightKg),
      service_level: req.serviceLevel || 'standard',
      window_date: req.windowDate, window_start: req.windowStart, window_end: req.windowEnd,
      instructions: req.instructions, lines,
    };
    if (!s.recipient_name) throw badRequest('Enter the recipient name');
    if (!(s.weight_kg > 0)) throw badRequest('Enter the package weight in kg');
    validateWindow(s);
    const warehouse = await this.db.warehouse(s.warehouse_id);
    if (!warehouse) throw badRequest('Choose a fulfilment warehouse');

    // 3: verify(address) → AddressResult
    const addressResult = await this.address.verify({ address: s.address, city: s.city });
    // 4: check(lines, warehouseId) → StockResult
    const stockResult = await this.stock.check(lines, s.warehouse_id, credit);
    if (!addressResult.isValid() || !stockResult.isAvailable()) {
      throw new HttpError(422, 'Cannot create shipment', {
        address: addressResult.isValid() ? null : { issues: addressResult.issues, suggestion: addressResult.suggestion },
        stock: stockResult.getMissing(),
      });
    }
    Object.assign(s, { address: addressResult.address, city: addressResult.city, lat: addressResult.lat, lng: addressResult.lng, zone: addressResult.zone });
    // 6: price(shipment)
    const pricing = pricingFor(s.service_level).price({ ...s, origin: warehouse });
    s.price = pricing.total;
    return { shipment: new Shipment(s), pricing, warehouse, estimatedDelivery: `${s.window_date} ${s.window_start}–${s.window_end}` };
  }

  /** create(request) – sequence diagram "Create Shipment". */
  async create(customer, req) {
    const { shipment, pricing } = await this.quote(customer, req);
    const saved = await db.tx(async (c) => {
      shipment.confirm();                                                     // 7: confirm()
      const { id, tracking_no } = await this.db.save(shipment, c);            // 9: save(shipment)
      Object.assign(shipment, { id, tracking_no });
      await this.stock.reserve(id, shipment.lines, shipment.warehouse_id, c); // 8: reserve(shipmentId, lines)
      await c.query(`INSERT INTO shipment_events (shipment_id, status, note) VALUES ($1, 'confirmed', 'Shipment created')`, [id]);
      return id;
    });
    const full = new Shipment(await this.db.findById(saved));
    events.publish('shipment.created', { shipment: full, status: 'confirmed' });
    return { shipment: full, pricing };
  }

  async get(actor, id) {
    const row = await this.db.findById(id);
    if (!row) throw notFound('Shipment not found');
    if (actor.role === 'customer' && row.customer_id !== actor.id) throw forbidden();
    return new Shipment(row);
  }

  /** FR 5.3 Edit Shipment – only before dispatch; stock is re-reserved. */
  async update(actor, id, changes) {
    const current = await this.get(actor, id);
    if (!current.canEdit()) throw badRequest('A dispatched shipment cannot be changed');
    const req = {
      warehouseId: current.warehouse_id,
      senderName: changes.senderName ?? current.sender_name,
      recipientName: changes.recipientName ?? current.recipient_name,
      recipientPhone: changes.recipientPhone ?? current.recipient_phone,
      address: changes.address ?? current.address,
      city: changes.city ?? current.city,
      weightKg: changes.weightKg ?? current.weight_kg,
      serviceLevel: changes.serviceLevel ?? current.service_level,
      windowDate: changes.windowDate ?? current.window_date,
      windowStart: changes.windowStart ?? String(current.window_start).slice(0, 5),
      windowEnd: changes.windowEnd ?? String(current.window_end).slice(0, 5),
      instructions: changes.instructions ?? current.instructions,
      lines: changes.lines ?? current.lines.map(({ sku, qty }) => ({ sku, qty })),
    };
    const owner = { id: current.customer_id, name: current.sender_name };
    // Re-verify the address and stock; the units this shipment already holds count as available.
    const { shipment: s } = await this.quote(owner, req, current.lines);
    await db.tx(async (c) => {
      await this.stock.release(id, c);           // free the old reservation …
      await this.db.update(id, {
        sender_name: s.sender_name, recipient_name: s.recipient_name, recipient_phone: s.recipient_phone || null,
        address: s.address, city: s.city, lat: s.lat, lng: s.lng, zone: s.zone, weight_kg: s.weight_kg,
        service_level: s.service_level, window_date: s.window_date, window_start: s.window_start, window_end: s.window_end,
        instructions: s.instructions || null, price: s.price,
      }, c);
      await this.db.replaceLines(id, s.lines, c);
      await this.stock.reserve(id, s.lines, current.warehouse_id, c); // … and hold the new quantities
      await c.query(`INSERT INTO shipment_events (shipment_id, status, note) VALUES ($1, $2, 'Shipment details edited')`, [id, current.status]);
    });
    return new Shipment(await this.db.findById(id));
  }

  async cancel(actor, id) {
    const current = await this.get(actor, id);
    if (!current.canEdit()) throw badRequest('A dispatched shipment cannot be cancelled');
    await db.tx(async (c) => {
      await this.stock.release(id, c);
      await this.db.update(id, { status: 'cancelled', route_id: null }, c);
      await c.query(`DELETE FROM route_stops WHERE shipment_id = $1 AND status = 'pending'`, [id]);
      await c.query(`INSERT INTO shipment_events (shipment_id, status, note) VALUES ($1, 'cancelled', 'Cancelled by ${actor.role}')`, [id]);
    });
    const s = new Shipment(await this.db.findById(id));
    events.publish('shipment.status_changed', { shipment: s, status: 'cancelled' });
    return s;
  }

  /** FR 5.4 List Shipments – customers see only their own. */
  async list(actor, filter) {
    const f = { ...filter };
    if (actor.role === 'customer') f.customerId = actor.id;
    return (await this.db.find(f)).map((r) => new Shipment(r));
  }

  /** Single writer of shipments.status – used by S5 (tracking), S9 (deliveries) and S12 (warehouse). */
  async setStatus(id, status, note, extra = {}) {
    const fields = { status, ...extra };
    if (status === 'delivered') fields.delivered_at = new Date();
    const row = await this.db.update(id, fields);
    return row ? new Shipment(await this.db.findById(id)) : null;
  }
  setPrediction(id, { eta, probability, risk }) {
    return this.db.update(id, { predicted_eta: eta, delay_probability: probability, risk });
  }
  assignRoute(id, routeId, c) { return this.db.update(id, { route_id: routeId }, c); }
  findByTracking(no) { return this.db.findByTracking(no); }
  findRaw(id) { return this.db.findById(id); }
  findMany(filter) { return this.db.find(filter); }
}

/** PortalManager implements IPortal (FR8 Manage Customer Portal). */
export class PortalManager {
  constructor({ db: sdb, notifier }) { this.db = sdb; this.notifier = notifier; }

  async dashboard(customerId) {
    const all = (await this.db.find({ customerId, limit: 500 })).map((r) => new Shipment(r));
    const active = all.filter((s) => ACTIVE.includes(s.status));
    return {
      counts: {
        active: active.length,
        inTransit: all.filter((s) => s.status === 'in_transit' || s.status === 'dispatched').length,
        delivered: all.filter((s) => s.status === 'delivered').length,
        atRisk: active.filter((s) => s.risk === 'at_risk').length,
      },
      active: active.slice(0, 8),
      recentDeliveries: all.filter((s) => s.status === 'delivered').slice(0, 5),
    };
  }
  /** FR 8.2 – history with proofs of delivery. */
  async getHistory(customerId) {
    const rows = (await this.db.find({ customerId, limit: 500 })).filter((r) => ['delivered', 'failed', 'cancelled'].includes(r.status));
    for (const r of rows) r.proofs = (await this.db.proofs(r.id)).map(({ data, ...p }) => p);
    return rows;
  }
  async proof(actor, shipmentId, proofId) {
    const s = await this.db.findById(shipmentId);
    if (!s) throw notFound();
    if (actor.role === 'customer' && s.customer_id !== actor.id) throw forbidden();
    const p = (await this.db.proofs(shipmentId)).find((x) => x.id === Number(proofId));
    if (!p) throw notFound('Proof not found');
    return p;
  }
  /** FR 8.3 Support Request */
  async openTicket(customer, { shipmentId, subject, text }) {
    if (!subject || !text) throw badRequest('Enter a subject and a message');
    if (shipmentId) {
      const s = await this.db.findById(shipmentId);
      if (!s || s.customer_id !== customer.id) throw badRequest('Choose one of your shipments');
    }
    const t = new SupportTicket(await this.db.insertTicket({ customerId: customer.id, shipmentId, subject, text }));
    await this.notifier.notifyRole('administrator', 'support.new', `New support request #${t.id}`, `${customer.name}: ${subject}`, { link: '/admin/support', channels: ['in_app'] });
    return t;
  }
  tickets(customerId) { return this.db.tickets(customerId); }
  async reply(ticketId, reply, close) {
    const t = await this.db.replyTicket(ticketId, reply, close);
    if (!t) throw notFound('Ticket not found');
    await this.notifier.notify(t.customer_id, 'support.reply', `Reply to support request #${t.id}`, reply, { link: '/customer/support' });
    return t;
  }
  /** FR 8.4 Delivery Preferences */
  async getPreferences(customerId) { return (await this.db.prefs(customerId)) || { default_address: null, default_city: null, instructions: null }; }
  savePreferences(customerId, prefs) { return this.db.savePrefs(customerId, prefs); }
}
