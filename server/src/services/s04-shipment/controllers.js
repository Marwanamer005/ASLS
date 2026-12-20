// S4 Shipment – «controller» classes (blue boxes in the after-SOLID diagram).

export class AddressController {          // implements IAddressCheckController
  constructor(address) { this.address = address; }          // address: IAddressCheck
  verify(address) { return this.address.verify(address); }
  suggest(text) { return this.address.suggest(text); }
}

export class StockController {            // implements IStockCheckController
  constructor(stock) { this.stock = stock; }                // stock: IStockCheck
  check(lines, warehouseId, credit) { return this.stock.check(lines, warehouseId, credit); }
  reserve(shipmentId, lines, warehouseId, c) { return this.stock.reserve(shipmentId, lines, warehouseId, c); }
  release(shipmentId, c) { return this.stock.release(shipmentId, c); }
}

export class PortalController {           // implements IPortalController
  constructor(portal) { this.portal = portal; }             // portal: IPortal
  dashboard(customerId) { return this.portal.dashboard(customerId); }
  getHistory(customerId) { return this.portal.getHistory(customerId); }
  proof(actor, shipmentId, proofId) { return this.portal.proof(actor, shipmentId, proofId); }
  openTicket(customer, data) { return this.portal.openTicket(customer, data); }
  tickets(customerId) { return this.portal.tickets(customerId); }
  reply(id, text, close) { return this.portal.reply(id, text, close); }
  getPreferences(customerId) { return this.portal.getPreferences(customerId); }
  savePreferences(customerId, prefs) { return this.portal.savePreferences(customerId, prefs); }
}

export class ShipmentController {         // implements IShipmentOrdersController
  constructor(orders) { this.orders = orders; }             // orders: IShipmentOrders
  quote(actor, request) { return this.orders.quote(actor, request); }
  create(actor, request) { return this.orders.create(actor, request); }
  get(actor, id) { return this.orders.get(actor, id); }
  update(actor, id, changes) { return this.orders.update(actor, id, changes); }
  cancel(actor, id) { return this.orders.cancel(actor, id); }
  list(actor, filter) { return this.orders.list(actor, filter); }
  // IShipment – used by S2, S5, S7, S8, S9 and S12
  setStatus(id, status, note, extra) { return this.orders.setStatus(id, status, note, extra); }
  setPrediction(id, p) { return this.orders.setPrediction(id, p); }
  assignRoute(id, routeId, c) { return this.orders.assignRoute(id, routeId, c); }
  findByTracking(no) { return this.orders.findByTracking(no); }
  findRaw(id) { return this.orders.findRaw(id); }
  findMany(filter) { return this.orders.findMany(filter); }
}
