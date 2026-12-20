// S10 Inventory – «model» classes (attributes + the small model-interface behaviour).

export class StockItem {               // implements IStockItem
  constructor(row) {
    this.id = row.id;
    this.sku = row.sku;
    this.name = row.name;
    this.category = row.category;
    this.warehouseId = row.warehouse_id;
    this.warehouseCode = row.warehouse_code;
    this.onHand = row.on_hand;
    this.reserved = row.reserved;
    this.reorderPoint = row.reorder_point;
  }
  getAvailable() { return this.onHand - this.reserved; }
  isLow() { return this.getAvailable() < this.reorderPoint; }
  status() {
    const a = this.getAvailable();
    if (a <= 0) return 'out_of_stock';
    if (a < this.reorderPoint) return 'low';
    return 'in_stock';
  }
  toJSON() { return { ...this, available: this.getAvailable(), status: this.status() }; }
}

export class StockMovement {           // implements IStockMovement
  constructor(row) { Object.assign(this, row); }
  getQty() { return this.qty; }
  getType() { return this.type; }
}

export class StockHold {               // implements IStockHold
  constructor(row) { Object.assign(this, row); }
  isExpired() { return this.status !== 'held'; }
}

export class TransferOrder {           // implements ITransferOrder
  constructor(row, lines = []) { Object.assign(this, row); this.lines = lines; }
  getStatus() { return this.status; }
  nextStatus() { return { requested: 'in_transit', in_transit: 'received' }[this.status] || null; }
}

export class Recommendation {          // implements IRecommendation
  constructor(row) { Object.assign(this, row); }
  getSku() { return this.sku; }
  getStatus() { return this.status; }
}
