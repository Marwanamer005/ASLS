// S4 Shipment – IShipmentDB (Repository): save / findById / find.
import { db } from '../../core/db.js';

const SELECT = `
  SELECT s.*, w.code AS warehouse_code, w.name AS warehouse_name, w.lat AS origin_lat, w.lng AS origin_lng,
         u.name AS customer_name, u.email AS customer_email,
         COALESCE((SELECT JSON_ARRAYAGG(JSON_OBJECT('sku', l.sku, 'qty', l.qty, 'name', p.name))
                   FROM shipment_lines l JOIN products p ON p.sku = l.sku WHERE l.shipment_id = s.id), JSON_ARRAY()) AS \`lines\`
  FROM shipments s JOIN warehouses w ON w.id = s.warehouse_id JOIN users u ON u.id = s.customer_id`;

export class ShipmentDB {
  /** Inserts the shipment, gives it its tracking number (SHP-10000 + id) and saves its lines. */
  async save(s, c) {
    const id = await c.insert(
      `INSERT INTO shipments (tracking_no, customer_id, warehouse_id, sender_name, recipient_name, recipient_phone,
         address, city, lat, lng, zone, weight_kg, service_level, window_date, window_start, window_end, instructions, price, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
      [`TMP-${Date.now()}-${Math.random()}`.slice(0, 32), s.customer_id, s.warehouse_id, s.sender_name, s.recipient_name, s.recipient_phone || null,
        s.address, s.city, s.lat, s.lng, s.zone, s.weight_kg, s.service_level, s.window_date, s.window_start, s.window_end,
        s.instructions || null, s.price, s.status]);
    await c.query('UPDATE shipments SET tracking_no = $2 WHERE id = $1', [id, `SHP-${10000 + id}`]);
    for (const l of s.lines) await c.query('INSERT INTO shipment_lines (shipment_id, sku, qty) VALUES ($1,$2,$3)', [id, l.sku, l.qty]);
    return c.one('SELECT * FROM shipments WHERE id = $1', [id]);
  }

  async update(id, fields, c = db) {
    const cols = Object.keys(fields);
    const sets = cols.map((k, i) => `${k} = $${i + 2}`).join(', ');
    await c.query(`UPDATE shipments SET ${sets}, updated_at = NOW(3) WHERE id = $1`, [id, ...cols.map((k) => fields[k])]);
    return c.one('SELECT * FROM shipments WHERE id = $1', [id]);
  }

  async replaceLines(id, lines, c) {
    await c.query('DELETE FROM shipment_lines WHERE shipment_id = $1', [id]);
    for (const l of lines) await c.query('INSERT INTO shipment_lines (shipment_id, sku, qty) VALUES ($1,$2,$3)', [id, l.sku, l.qty]);
  }

  findById(id, c = db) { return c.one(`${SELECT} WHERE s.id = $1`, [id]); }
  findByTracking(no) { return db.one(`${SELECT} WHERE UPPER(s.tracking_no) = UPPER($1)`, [no]); }

  find({ customerId, warehouseId, status, from, to, q, routeId, risk, limit = 200 } = {}) {
    const where = [], p = [];
    const add = (sql, v) => { p.push(v); where.push(sql.replace('?', `$${p.length}`)); };
    if (customerId) add('s.customer_id = ?', customerId);
    if (warehouseId) add('s.warehouse_id = ?', warehouseId);
    if (routeId) add('s.route_id = ?', routeId);
    if (risk) add('s.risk = ?', risk);
    if (status === 'active') where.push(`s.status IN ('confirmed','picking','packing','ready','dispatched','in_transit')`);
    else if (status) add('s.status = ?', status);
    if (from) add('s.window_date >= ?', from);
    if (to) add('s.window_date <= ?', to);
    if (q) { p.push(`%${q}%`); where.push(`(s.tracking_no LIKE $${p.length} OR s.recipient_name LIKE $${p.length} OR s.city LIKE $${p.length})`); }
    p.push(Math.min(Number(limit) || 200, 1000));
    return db.query(`${SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY s.created_at DESC LIMIT $${p.length}`, p);
  }

  // portal
  tickets(customerId) {
    return db.query(
      `SELECT t.*, s.tracking_no, u.name AS customer_name FROM support_tickets t
       LEFT JOIN shipments s ON s.id = t.shipment_id JOIN users u ON u.id = t.customer_id
       WHERE ($1 IS NULL OR t.customer_id = $1) ORDER BY t.created_at DESC`, [customerId || null]);
  }
  async insertTicket(t) {
    const id = await db.insert('INSERT INTO support_tickets (customer_id, shipment_id, subject, text) VALUES ($1,$2,$3,$4)',
      [t.customerId, t.shipmentId || null, t.subject, t.text]);
    return db.one('SELECT * FROM support_tickets WHERE id = $1', [id]);
  }
  async replyTicket(id, reply, close) {
    await db.query(`UPDATE support_tickets SET reply = $2, status = CASE WHEN $3 THEN 'closed' ELSE status END WHERE id = $1`, [id, reply, !!close]);
    return db.one('SELECT * FROM support_tickets WHERE id = $1', [id]);
  }
  prefs(customerId) { return db.one('SELECT default_address, default_city, instructions FROM customer_prefs WHERE customer_id = $1', [customerId]); }
  async savePrefs(customerId, p) {
    await db.query(
      `INSERT INTO customer_prefs (customer_id, default_address, default_city, instructions) VALUES ($1,$2,$3,$4)
       ON DUPLICATE KEY UPDATE default_address = VALUES(default_address),
         default_city = VALUES(default_city), instructions = VALUES(instructions)`,
      [customerId, p.defaultAddress || null, p.defaultCity || null, p.instructions || null]);
    return this.prefs(customerId);
  }
  proofs(shipmentId) { return db.query('SELECT id, type, recipient_name, created_at, data FROM proofs WHERE shipment_id = $1 ORDER BY created_at', [shipmentId]); }
  warehouse(id) { return db.one('SELECT * FROM warehouses WHERE id = $1', [id]); }
}
