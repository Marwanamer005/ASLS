// S10 Inventory – «manager» classes (FR13 Manage Inventory, FR16 Manage Replenishment).
import { db } from '../../core/db.js';
import { events } from '../../core/events.js';
import { badRequest, notFound, conflict } from '../../core/http.js';
import { StockItem, StockMovement, StockHold, TransferOrder, Recommendation } from './models.js';
import { policyFor } from './policies.js';

/** StockManager implements IStockQuery (FR 13.1 Show Stock, 13.2 Search Stock, 13.4 Low-Stock Alert). */
export class StockManager {
  constructor({ db: idb }) { this.db = idb; }
  async getAvailable(sku, warehouseId) {
    const row = await this.db.findStock(sku, warehouseId);
    return row ? new StockItem(row).getAvailable() : 0;
  }
  async getItem(sku, warehouseId) {
    const row = await this.db.findStock(sku, warehouseId);
    return row ? new StockItem(row) : null;
  }
  async searchStock(filter) { return (await this.db.searchStock(filter)).map((r) => new StockItem(r)); }
  async checkLowStock(warehouseId) { return (await this.searchStock({ warehouseId })).filter((i) => i.isLow()); }
  async setReorderPoint(id, value) {
    if (!(Number(value) >= 0)) throw badRequest('Reorder point must be 0 or more');
    return this.db.setReorderPoint(id, Number(value));
  }
}

/** LedgerManager implements IStockLedger (FR 13.3 Record Receipt, FR 13.6 Record Movement). */
export class LedgerManager {
  constructor({ db: idb }) { this.db = idb; }

  /** record(sku, warehouseId, qty, type, ...) — the single place that changes on_hand. */
  async record({ sku, warehouseId, qty, type, reference, reason, userId }, c = null) {
    qty = Number(qty);
    if (!Number.isInteger(qty) || qty === 0) throw badRequest('Quantity must be a whole number other than 0');
    if (type === 'receipt' && qty < 0) throw badRequest('A receipt must add stock');
    if (type === 'adjustment' && !reason) throw badRequest('Give a reason for the adjustment');
    const run = async (cx) => {
      const item = type === 'receipt' || type === 'transfer_in'
        ? await this.db.ensureStockItem(sku, warehouseId, cx)
        : await this.db.lockStock(sku, warehouseId, cx);
      if (!item) throw notFound(`SKU ${sku} is not stocked in this warehouse`);
      if (item.on_hand + qty < 0) throw badRequest(`Not enough stock: ${item.on_hand} on hand`);
      if (item.on_hand + qty < item.reserved && type !== 'dispatch') throw badRequest(`Cannot go below the ${item.reserved} units reserved for shipments`);
      const updated = await this.db.updateStock(item.id, { onHandDelta: qty }, cx);
      const mv = await this.db.insertMovement({ sku, warehouseId, qty, type, reference, reason, userId }, cx);
      return { item: updated, movement: new StockMovement(mv) };
    };
    const result = c ? await run(c) : await db.tx(run);
    if (!c) this.afterChange(sku, warehouseId); // inside a caller's transaction the caller checks after commit
    return result;
  }
  getHistory(filter) { return this.db.movements(filter); }

  async afterChange(sku, warehouseId) {
    const row = await this.db.findStock(sku, warehouseId);
    if (row && new StockItem(row).isLow()) events.publish('stock.low', { item: new StockItem(row).toJSON() });
  }
}

/** ReservationManager implements IReservation – holds stock for a confirmed shipment. */
export class ReservationManager {
  constructor({ db: idb, ledger }) { this.db = idb; this.ledger = ledger; }

  async reserve(shipmentId, lines, warehouseId, c) {
    const holds = [];
    for (const { sku, qty } of lines) {
      const item = await this.db.lockStock(sku, warehouseId, c);
      const available = item ? item.on_hand - item.reserved : 0;
      if (!item || available < qty) throw conflict(`Only ${available} of ${sku} available`, { sku, available });
      await this.db.updateStock(item.id, { reservedDelta: qty }, c);
      holds.push(new StockHold(await this.db.insertHold({ shipmentId, sku, warehouseId, qty }, c)));
    }
    return holds;
  }
  async release(shipmentId, c) {
    const run = async (cx) => {
      for (const hold of await this.db.openHolds(shipmentId, cx)) {
        const item = await this.db.lockStock(hold.sku, hold.warehouse_id, cx);
        await this.db.updateStock(item.id, { reservedDelta: -hold.qty }, cx);
        await this.db.setHoldStatus(hold.id, 'released', cx);
      }
    };
    return c ? run(c) : db.tx(run);
  }
  /** FR 13.5 Deduct Stock – on dispatch the held quantity leaves the warehouse. */
  async consume(shipmentId, reference, userId) {
    const touched = [];
    await db.tx(async (cx) => {
      for (const hold of await this.db.openHolds(shipmentId, cx)) {
        const item = await this.db.lockStock(hold.sku, hold.warehouse_id, cx);
        await this.db.updateStock(item.id, { reservedDelta: -hold.qty }, cx);
        await this.ledger.record({ sku: hold.sku, warehouseId: hold.warehouse_id, qty: -hold.qty, type: 'dispatch', reference, userId }, cx);
        await this.db.setHoldStatus(hold.id, 'consumed', cx);
        touched.push(hold);
      }
    });
    for (const t of touched) this.ledger.afterChange(t.sku, t.warehouse_id);
    return touched.length;
  }
}

/** TransferManager implements ITransfer (FR 16.3 Create Transfer, 16.4 Track Transfer). */
export class TransferManager {
  constructor({ ledger, db: idb }) { this.ledger = ledger; this.db = idb; }

  async create({ fromWarehouse, toWarehouse, lines, userId }) {
    fromWarehouse = Number(fromWarehouse); toWarehouse = Number(toWarehouse);
    if (!fromWarehouse || !toWarehouse || fromWarehouse === toWarehouse) throw badRequest('Choose two different warehouses');
    if (!Array.isArray(lines) || !lines.length) throw badRequest('Add at least one SKU line');
    return db.tx(async (c) => {
      for (const l of lines) {
        const item = await this.db.lockStock(l.sku, fromWarehouse, c);
        const available = item ? item.on_hand - item.reserved : 0;
        if (!(Number(l.qty) > 0)) throw badRequest('Quantities must be above 0');
        if (available < Number(l.qty)) throw conflict(`Source warehouse has only ${available} of ${l.sku} available`);
      }
      const t = await this.db.insertTransfer({ fromWarehouse, toWarehouse, createdBy: userId }, c);
      for (const l of lines) await this.db.insertTransferLine(t.id, l.sku, Number(l.qty), c);
      return new TransferOrder(t, lines);
    });
  }
  /** Moves a transfer to its next status, posting the ledger movements. */
  async advance(id, userId) {
    const result = await db.tx(async (c) => {
      const t = new TransferOrder(await this.db.findTransfer(id, c) || {});
      if (!t.id) throw notFound('Transfer not found');
      const next = t.nextStatus();
      if (!next) throw badRequest('Transfer is already received');
      const lines = await this.db.transferLines(id, c);
      for (const l of lines) {
        if (next === 'in_transit')
          await this.ledger.record({ sku: l.sku, warehouseId: t.from_warehouse, qty: -l.qty, type: 'transfer_out', reference: `TR-${id}`, userId }, c);
        else
          await this.ledger.record({ sku: l.sku, warehouseId: t.to_warehouse, qty: l.qty, type: 'transfer_in', reference: `TR-${id}`, userId }, c);
      }
      return new TransferOrder(await this.db.setTransferStatus(id, next, c), lines);
    });
    for (const l of result.lines) {
      this.ledger.afterChange(l.sku, result.status === 'in_transit' ? result.from_warehouse : result.to_warehouse);
    }
    return result;
  }
  receive(id, userId) { return this.advance(id, userId); }
  async getStatus(id) { const t = await this.db.findTransfer(id); return t?.status || null; }
  list(warehouseId) { return this.db.listTransfers(warehouseId); }
}

/** ReplenishmentManager implements IReplenishment (FR 16.1 Recommend Reorder, 16.2 Approve Reorder). */
export class ReplenishmentManager {
  constructor({ stock, forecast, notifier, db: idb, policy = policyFor('safety_stock') }) {
    this.stock = stock; this.forecast = forecast; this.notifier = notifier; this.db = idb; this.policy = policy;
  }
  setPolicy(name) { this.policy = policyFor(name); return this.policy.name; }

  /** refresh(warehouseId) – reads the latest forecast (include: Manage Demand Forecasts). */
  async refresh(warehouseId, onlySku = null) {
    const items = await this.stock.searchStock({ warehouseId });
    let created = 0;
    for (const item of items) {
      if (onlySku && item.sku !== onlySku) continue;
      const f = await this.forecast.forecast(item.sku, item.warehouseId, 30);
      const dailyAvg = f.total / 30;
      const available = item.getAvailable();
      const daysLeft = dailyAvg > 0 ? available / dailyAvg : Infinity;
      const runOut = Number.isFinite(daysLeft) ? new Date(Date.now() + daysLeft * 86_400_000).toISOString().slice(0, 10) : null;
      const willRunOut = daysLeft <= 21 || item.isLow();
      const qty = willRunOut ? this.policy.reorderQty({ dailyAvg, reorderPoint: item.reorderPoint }, available) : 0;
      const pending = await this.db.pendingRecommendation(item.sku, item.warehouseId);
      if (qty > 0) {
        const rec = { sku: item.sku, warehouseId: item.warehouseId, qty, runOutDate: runOut, policy: this.policy.name };
        if (pending) await this.db.updatePendingRecommendation(pending.id, rec);
        else { await this.db.saveRecommendation(rec); created += 1; }
      }
    }
    return { created, policy: this.policy.name };
  }

  async getRecommendations(warehouseId) {
    const recs = (await this.db.findOpenRecommendations(warehouseId)).map((r) => new Recommendation(r));
    // Extend point for Create Transfer Order: show warehouses with surplus of the same SKU.
    const all = await this.stock.searchStock({});
    for (const r of recs) {
      r.surplus = all
        .filter((i) => i.sku === r.sku && i.warehouseId !== r.warehouse_id && i.getAvailable() > i.reorderPoint * 2)
        .map((i) => ({ warehouseId: i.warehouseId, warehouseCode: i.warehouseCode, spare: i.getAvailable() - i.reorderPoint * 2 }));
    }
    return recs;
  }

  async approve(recId, qty, managerId) {
    const rec = await this.db.findRecommendation(recId);
    if (!rec) throw notFound('Recommendation not found');
    if (qty !== undefined && qty !== null && !(Number(qty) > 0)) throw badRequest('Quantity must be above 0');
    const decided = await this.db.decideRecommendation(recId, { status: 'approved', qty: qty ? Number(qty) : null, decidedBy: managerId });
    if (!decided) throw conflict('This recommendation was already decided');
    const request = await this.db.insertReorderRequest({ recommendationId: recId, sku: decided.sku, warehouseId: decided.warehouse_id, qty: decided.recommended_qty });
    return { recommendation: new Recommendation(decided), reorderRequest: request };
  }
  async reject(recId, reason, managerId) {
    if (!reason) throw badRequest('Enter a reason for rejecting');
    const decided = await this.db.decideRecommendation(recId, { status: 'rejected', decidedBy: managerId, reason });
    if (!decided) throw conflict('This recommendation was already decided or does not exist');
    return new Recommendation(decided);
  }
  reorderRequests(warehouseId) { return this.db.listReorderRequests(warehouseId); }
}
