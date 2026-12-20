// S10 Inventory service (FR13 Manage Inventory, FR16 Manage Replenishment).
// Provides: IInventory (stock query, ledger, reservation, transfer, replenishment controllers)
// Requires: IForecast (S11), INotification (S6), ISettings (S3, automation rules)
import { Router } from 'express';
import { provide, require_ } from '../../core/container.js';
import { events } from '../../core/events.js';
import { db } from '../../core/db.js';
import { h, required, serviceMetrics, conflict } from '../../core/http.js';
import { requireAuth, requireRole, STAFF } from '../../core/auth.js';
import { InventoryDB } from './repository.js';
import { StockManager, LedgerManager, ReservationManager, TransferManager, ReplenishmentManager } from './managers.js';
import { StockController, LedgerController, ReservationController, TransferController, ReplenishmentController } from './controllers.js';

export function initInventory(app) {
  const idb = new InventoryDB();
  const forecast = require_('IForecast');
  const notifier = require_('INotification');
  const settings = require_('ISettingsController');

  const stockCtl = new StockController(new StockManager({ db: idb }));
  const ledgerMgr = new LedgerManager({ db: idb });
  const ledgerCtl = new LedgerController(ledgerMgr);
  const reservationCtl = new ReservationController(new ReservationManager({ db: idb, ledger: ledgerMgr }));
  const transferCtl = new TransferController(new TransferManager({ ledger: ledgerMgr, db: idb }));
  const replenishmentCtl = new ReplenishmentController(new ReplenishmentManager({ stock: stockCtl, forecast, notifier, db: idb }));

  provide('IStockQueryController', stockCtl);
  provide('IStockLedgerController', ledgerCtl);
  provide('IReservationController', reservationCtl);
  provide('ITransferController', transferCtl);
  provide('IReplenishmentController', replenishmentCtl);
  // IInventory – the facade other services (S2, S4, S12) see in the Level 1 diagram.
  provide('IInventory', {
    getAvailable: (sku, wh) => stockCtl.getAvailable(sku, wh),
    searchStock: (f) => stockCtl.searchStock(f),
    reserve: (id, lines, wh, c) => reservationCtl.reserve(id, lines, wh, c),
    release: (id, c) => reservationCtl.release(id, c),
    consume: (id, ref, uid) => reservationCtl.consume(id, ref, uid),
    warehouses: () => idb.warehouses(),
    products: () => idb.products(),
  });

  // FR 13.4 Low-Stock Alert (+ automation rules from S3)
  const lastAlert = new Map();
  events.subscribe('stock.low', async ({ item }) => {
    const key = `${item.sku}@${item.warehouseId}`;
    if (Date.now() - (lastAlert.get(key) || 0) < 10 * 60_000) return; // de-duplicate for 10 min
    lastAlert.set(key, Date.now());
    if (await settings.isRuleEnabled('stock.low', 'notify_warehouse')) {
      await notifier.notifyRole('warehouse_manager', 'stock.low', `Low stock: ${item.sku} at ${item.warehouseCode}`,
        `${item.name}: ${item.available} available, below the reorder point of ${item.reorderPoint}.`,
        { warehouseId: item.warehouseId, link: '/warehouse/inventory' });
    }
    if (await settings.isRuleEnabled('stock.low', 'create_recommendation')) {
      await replenishmentCtl.refresh(item.warehouseId, item.sku);
    }
  });

  const scopeWh = (req) => (req.query.warehouseId === 'all' ? null : Number(req.query.warehouseId) || (req.user.role === 'warehouse_manager' ? req.user.warehouseId : null));

  const r = Router();
  r.use(serviceMetrics('S10 Inventory'), requireAuth);
  r.get('/warehouses', h(async (_req, res) => res.json(await idb.warehouses())));
  r.get('/products', h(async (_req, res) => res.json(await idb.products())));
  // Customers need availability when they create a shipment (FR 5.6).
  r.get('/availability', h(async (req, res) => {
    const items = await stockCtl.searchStock({ warehouseId: Number(req.query.warehouseId) || undefined });
    res.json(items.map((i) => ({ sku: i.sku, name: i.name, warehouseId: i.warehouseId, available: i.getAvailable() })));
  }));

  r.use(requireRole(...STAFF));
  // FR 13.1 / 13.2
  r.get('/stock', h(async (req, res) => res.json(await stockCtl.searchStock({ ...req.query, warehouseId: scopeWh(req) }))));
  r.get('/stock/low', h(async (req, res) => res.json(await stockCtl.checkLowStock(scopeWh(req)))));
  r.patch('/stock/:id', h(async (req, res) => res.json(await stockCtl.setReorderPoint(Number(req.params.id), req.body.reorderPoint))));
  // FR 13.3 receipt / adjustment, FR 13.6 movement history
  r.post('/receipts', h(async (req, res) => {
    required(req.body, ['sku', 'warehouseId', 'qty']);
    res.status(201).json(await ledgerCtl.record({ ...req.body, type: 'receipt', userId: req.user.id }));
  }));
  r.post('/adjustments', h(async (req, res) => {
    required(req.body, ['sku', 'warehouseId', 'qty', 'reason']);
    res.status(201).json(await ledgerCtl.record({ ...req.body, type: 'adjustment', userId: req.user.id }));
  }));
  r.get('/movements', h(async (req, res) => res.json(await ledgerCtl.getHistory({ ...req.query, warehouseId: scopeWh(req) }))));
  // FR 16.1 / 16.2
  r.get('/recommendations', h(async (req, res) => res.json(await replenishmentCtl.getRecommendations(scopeWh(req)))));
  r.post('/recommendations/refresh', h(async (req, res) => {
    if (req.body.policy) replenishmentCtl.setPolicy(req.body.policy);
    res.json(await replenishmentCtl.refresh(Number(req.body.warehouseId) || req.user.warehouseId || 1));
  }));
  r.post('/recommendations/:id/approve', h(async (req, res) => res.json(await replenishmentCtl.approve(Number(req.params.id), req.body.qty, req.user.id))));
  r.post('/recommendations/:id/reject', h(async (req, res) => res.json(await replenishmentCtl.reject(Number(req.params.id), req.body.reason, req.user.id))));
  r.get('/reorders', h(async (req, res) => res.json(await replenishmentCtl.reorderRequests(scopeWh(req)))));
  r.post('/reorders/:id/receive', h(async (req, res) => {
    const out = await db.tx(async (c) => {
      const rr = await idb.markReorderReceived(Number(req.params.id), c);
      if (!rr) throw conflict('This reorder was already received');
      await ledgerCtl.record({ sku: rr.sku, warehouseId: rr.warehouse_id, qty: rr.qty, type: 'receipt', reference: `RO-${rr.id}`, userId: req.user.id }, c);
      return rr;
    });
    res.json(out);
  }));
  // FR 16.3 / 16.4
  r.get('/transfers', h(async (req, res) => res.json(await transferCtl.list(scopeWh(req)))));
  r.post('/transfers', h(async (req, res) => {
    required(req.body, ['fromWarehouse', 'toWarehouse', 'lines']);
    res.status(201).json(await transferCtl.create({ ...req.body, userId: req.user.id }));
  }));
  r.post('/transfers/:id/advance', h(async (req, res) => res.json(await transferCtl.advance(Number(req.params.id), req.user.id))));

  app.use('/api/inventory', r);
}
