// S10 Inventory – «controller» classes. Other services call these interfaces,
// never the managers (green arrows in the after-SOLID diagram).

export class StockController {           // implements IStockQueryController
  constructor(stock) { this.stock = stock; }
  getAvailable(sku, warehouseId) { return this.stock.getAvailable(sku, warehouseId); }
  searchStock(filter) { return this.stock.searchStock(filter); }
  checkLowStock(warehouseId) { return this.stock.checkLowStock(warehouseId); }
  setReorderPoint(id, value) { return this.stock.setReorderPoint(id, value); }
}

export class LedgerController {          // implements IStockLedgerController
  constructor(ledger) { this.ledger = ledger; }
  record(movement, c) { return this.ledger.record(movement, c); }
  getHistory(filter) { return this.ledger.getHistory(filter); }
}

export class ReservationController {     // implements IReservationController
  constructor(reservation) { this.reservation = reservation; }
  reserve(shipmentId, lines, warehouseId, c) { return this.reservation.reserve(shipmentId, lines, warehouseId, c); }
  release(shipmentId, c) { return this.reservation.release(shipmentId, c); }
  consume(shipmentId, reference, userId) { return this.reservation.consume(shipmentId, reference, userId); }
}

export class TransferController {        // implements ITransferController
  constructor(transfer) { this.transfer = transfer; }
  create(data) { return this.transfer.create(data); }
  advance(id, userId) { return this.transfer.advance(id, userId); }
  getStatus(id) { return this.transfer.getStatus(id); }
  list(warehouseId) { return this.transfer.list(warehouseId); }
}

export class ReplenishmentController {   // implements IReplenishmentController
  constructor(replenishment) { this.replenishment = replenishment; }
  getRecommendations(warehouseId) { return this.replenishment.getRecommendations(warehouseId); }
  refresh(warehouseId, sku) { return this.replenishment.refresh(warehouseId, sku); }
  approve(recId, qty, managerId) { return this.replenishment.approve(recId, qty, managerId); }
  reject(recId, reason, managerId) { return this.replenishment.reject(recId, reason, managerId); }
  setPolicy(name) { return this.replenishment.setPolicy(name); }
  reorderRequests(warehouseId) { return this.replenishment.reorderRequests(warehouseId); }
}
