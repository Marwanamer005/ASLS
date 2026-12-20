// S4 Shipment – «model» classes (orange boxes in the after-SOLID diagram, drawn by Arsany Mansour).

export const EDITABLE = ['confirmed', 'picking', 'packing', 'ready'];   // not yet dispatched
export const ACTIVE = ['confirmed', 'picking', 'packing', 'ready', 'dispatched', 'in_transit'];

export class AddressResult {           // implements IAddressResult
  constructor(r) {
    this.address = r.address; this.city = r.city; this.valid = r.valid;
    this.lat = r.lat; this.lng = r.lng; this.zone = r.zone;
    this.issues = r.issues || []; this.suggestion = r.suggestion || null;
  }
  isValid() { return this.valid; }
  getZone() { return this.zone; }
}

export class StockResult {             // implements IStockResult
  constructor({ warehouseId, lines, missing }) {
    this.warehouseId = warehouseId; this.lines = lines; this.missing = missing;
    this.available = missing.length === 0;
  }
  isAvailable() { return this.available; }
  getMissing() { return this.missing; }
}

export class SupportTicket {           // implements ISupportTicket
  constructor(row) { Object.assign(this, row); }
  getStatus() { return this.status; }
}

export class Shipment {                // implements IShipment
  constructor(row = {}) { Object.assign(this, row); this.lines = row.lines || []; }
  getStatus() { return this.status; }
  getTrackingNo() { return this.tracking_no; }
  confirm() { this.status = 'confirmed'; }
  cancel() { this.status = 'cancelled'; }
  canEdit() { return EDITABLE.includes(this.status); }
  isActive() { return ACTIVE.includes(this.status); }
}
