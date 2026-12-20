// S10 Inventory – IInventoryDB (Repository). save / find / findOpen plus the
// queries the managers need. Methods accept an optional transaction client `c`.
import { db } from '../../core/db.js';

const STOCK_SELECT = `
  SELECT si.*, p.name, p.category, w.code AS warehouse_code
  FROM stock_items si JOIN products p ON p.sku = si.sku JOIN warehouses w ON w.id = si.warehouse_id`;

export class InventoryDB {
  warehouses() { return db.query('SELECT * FROM warehouses ORDER BY id'); }
  products() { return db.query('SELECT * FROM products ORDER BY sku'); }

  findStock(sku, warehouseId, c = db) {
    return c.one(`${STOCK_SELECT} WHERE si.sku = $1 AND si.warehouse_id = $2`, [sku, warehouseId]);
  }
  lockStock(sku, warehouseId, c) {
    return c.one('SELECT * FROM stock_items WHERE sku = $1 AND warehouse_id = $2 FOR UPDATE', [sku, warehouseId]);
  }
  searchStock({ warehouseId, q, category, status } = {}) {
    const where = [], p = [];
    if (warehouseId) { p.push(warehouseId); where.push(`si.warehouse_id = $${p.length}`); }
    if (q) { p.push(`%${q}%`); where.push(`(si.sku LIKE $${p.length} OR p.name LIKE $${p.length})`); }
    if (category) { p.push(category); where.push(`p.category = $${p.length}`); }
    if (status === 'out_of_stock') where.push('si.on_hand - si.reserved <= 0');
    if (status === 'low') where.push('si.on_hand - si.reserved > 0 AND si.on_hand - si.reserved < si.reorder_point');
    if (status === 'in_stock') where.push('si.on_hand - si.reserved >= si.reorder_point');
    return db.query(`${STOCK_SELECT} ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY si.warehouse_id, si.sku`, p);
  }
  async updateStock(id, { onHandDelta = 0, reservedDelta = 0 }, c) {
    await c.query('UPDATE stock_items SET on_hand = on_hand + $2, reserved = reserved + $3 WHERE id = $1', [id, onHandDelta, reservedDelta]);
    return c.one('SELECT * FROM stock_items WHERE id = $1', [id]);
  }
  async setReorderPoint(id, reorderPoint) {
    await db.query('UPDATE stock_items SET reorder_point = $2 WHERE id = $1', [id, reorderPoint]);
    return db.one('SELECT * FROM stock_items WHERE id = $1', [id]);
  }
  /** Returns the stock row for a SKU at a warehouse (creating it if new), locked for this transaction. */
  async ensureStockItem(sku, warehouseId, c) {
    await c.query('INSERT IGNORE INTO stock_items (sku, warehouse_id) VALUES ($1,$2)', [sku, warehouseId]);
    return this.lockStock(sku, warehouseId, c);
  }
  async insertMovement(m, c = db) {
    const id = await c.insert(
      `INSERT INTO stock_movements (sku, warehouse_id, qty, type, reference, reason, user_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7)`,
      [m.sku, m.warehouseId, m.qty, m.type, m.reference || null, m.reason || null, m.userId || null]);
    return c.one('SELECT * FROM stock_movements WHERE id = $1', [id]);
  }
  movements({ sku, warehouseId, type, limit = 100 } = {}) {
    const where = [], p = [];
    if (sku) { p.push(sku); where.push(`m.sku = $${p.length}`); }
    if (warehouseId) { p.push(warehouseId); where.push(`m.warehouse_id = $${p.length}`); }
    if (type) { p.push(type); where.push(`m.type = $${p.length}`); }
    p.push(Math.min(Number(limit) || 100, 500));
    return db.query(
      `SELECT m.*, u.name AS user_name, w.code AS warehouse_code, p.name AS product_name
       FROM stock_movements m LEFT JOIN users u ON u.id = m.user_id
       JOIN warehouses w ON w.id = m.warehouse_id JOIN products p ON p.sku = m.sku
       ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY m.created_at DESC LIMIT $${p.length}`, p);
  }
  // holds
  async insertHold(h, c) {
    const id = await c.insert('INSERT INTO stock_holds (shipment_id, sku, warehouse_id, qty) VALUES ($1,$2,$3,$4)',
      [h.shipmentId, h.sku, h.warehouseId, h.qty]);
    return c.one('SELECT * FROM stock_holds WHERE id = $1', [id]);
  }
  openHolds(shipmentId, c = db) {
    return c.query(`SELECT * FROM stock_holds WHERE shipment_id = $1 AND status = 'held' FOR UPDATE`, [shipmentId]);
  }
  setHoldStatus(id, status, c) { return c.query('UPDATE stock_holds SET status = $2 WHERE id = $1', [id, status]); }
  // transfers
  async insertTransfer(t, c) {
    const id = await c.insert('INSERT INTO transfer_orders (from_warehouse, to_warehouse, created_by) VALUES ($1,$2,$3)',
      [t.fromWarehouse, t.toWarehouse, t.createdBy]);
    return c.one('SELECT * FROM transfer_orders WHERE id = $1', [id]);
  }
  insertTransferLine(transferId, sku, qty, c) {
    return c.query('INSERT INTO transfer_lines (transfer_id, sku, qty) VALUES ($1,$2,$3)', [transferId, sku, qty]);
  }
  findTransfer(id, c = db) { return c.one('SELECT * FROM transfer_orders WHERE id = $1', [id]); }
  transferLines(id, c = db) { return c.query('SELECT tl.*, p.name FROM transfer_lines tl JOIN products p ON p.sku = tl.sku WHERE transfer_id = $1', [id]); }
  async setTransferStatus(id, status, c) {
    await c.query('UPDATE transfer_orders SET status = $2, updated_at = NOW(3) WHERE id = $1', [id, status]);
    return c.one('SELECT * FROM transfer_orders WHERE id = $1', [id]);
  }
  listTransfers(warehouseId) {
    return db.query(
      `SELECT t.*, wf.code AS from_code, wt.code AS to_code, u.name AS created_by_name,
         (SELECT JSON_ARRAYAGG(JSON_OBJECT('sku', tl.sku, 'qty', tl.qty)) FROM transfer_lines tl WHERE tl.transfer_id = t.id) AS \`lines\`
       FROM transfer_orders t JOIN warehouses wf ON wf.id = t.from_warehouse JOIN warehouses wt ON wt.id = t.to_warehouse
       LEFT JOIN users u ON u.id = t.created_by
       ${warehouseId ? 'WHERE t.from_warehouse = $1 OR t.to_warehouse = $1' : ''}
       ORDER BY t.created_at DESC`, warehouseId ? [warehouseId] : []);
  }
  // recommendations
  findOpenRecommendations(warehouseId) {
    return db.query(
      `SELECT r.*, p.name, w.code AS warehouse_code, u.name AS decided_by_name
       FROM recommendations r JOIN products p ON p.sku = r.sku JOIN warehouses w ON w.id = r.warehouse_id
       LEFT JOIN users u ON u.id = r.decided_by
       WHERE ($1 IS NULL OR r.warehouse_id = $1)
       ORDER BY (r.status = 'pending') DESC, r.run_out_date IS NULL, r.run_out_date, r.created_at DESC LIMIT 100`, [warehouseId || null]);
  }
  pendingRecommendation(sku, warehouseId) {
    return db.one(`SELECT * FROM recommendations WHERE sku = $1 AND warehouse_id = $2 AND status = 'pending'`, [sku, warehouseId]);
  }
  async saveRecommendation(r) {
    const id = await db.insert(
      `INSERT INTO recommendations (sku, warehouse_id, recommended_qty, run_out_date, policy)
       VALUES ($1,$2,$3,$4,$5)`, [r.sku, r.warehouseId, r.qty, r.runOutDate, r.policy]);
    return this.findRecommendation(id);
  }
  async updatePendingRecommendation(id, r) {
    await db.query('UPDATE recommendations SET recommended_qty = $2, run_out_date = $3, policy = $4 WHERE id = $1',
      [id, r.qty, r.runOutDate, r.policy]);
    return this.findRecommendation(id);
  }
  findRecommendation(id) { return db.one('SELECT * FROM recommendations WHERE id = $1', [id]); }
  /** Decides a pending recommendation; returns null if it was already decided. */
  async decideRecommendation(id, { status, qty, decidedBy, reason }) {
    const changed = await db.affected(
      `UPDATE recommendations SET status = $2, recommended_qty = COALESCE($3, recommended_qty), decided_by = $4,
         reason = $5, decided_at = NOW(3) WHERE id = $1 AND status = 'pending'`,
      [id, status, qty ?? null, decidedBy, reason || null]);
    return changed ? this.findRecommendation(id) : null;
  }
  async insertReorderRequest(r) {
    const id = await db.insert('INSERT INTO reorder_requests (recommendation_id, sku, warehouse_id, qty) VALUES ($1,$2,$3,$4)',
      [r.recommendationId, r.sku, r.warehouseId, r.qty]);
    return db.one('SELECT * FROM reorder_requests WHERE id = $1', [id]);
  }
  listReorderRequests(warehouseId) {
    return db.query(
      `SELECT rr.*, p.name, w.code AS warehouse_code FROM reorder_requests rr
       JOIN products p ON p.sku = rr.sku JOIN warehouses w ON w.id = rr.warehouse_id
       WHERE ($1 IS NULL OR rr.warehouse_id = $1) ORDER BY rr.created_at DESC LIMIT 50`, [warehouseId || null]);
  }
  async markReorderReceived(id, c) {
    const changed = await c.affected(`UPDATE reorder_requests SET status = 'received' WHERE id = $1 AND status = 'requested'`, [id]);
    return changed ? c.one('SELECT * FROM reorder_requests WHERE id = $1', [id]) : null;
  }
}
