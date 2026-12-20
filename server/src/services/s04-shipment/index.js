// S4 Shipment service (FR5 Manage Shipments, FR8 Manage Customer Portal) – owner: Arsany Mansour.
// Provides: IShipment   Requires: IInventory (S10), IMapsGateway, INotification (S6)
import { Router } from 'express';
import { provide, require_ } from '../../core/container.js';
import { h, required, serviceMetrics } from '../../core/http.js';
import { requireAuth, requireRole, ADMIN, CUSTOMER, WAREHOUSE } from '../../core/auth.js';
import { mapsGateway } from '../../gateways/MapsGateway.js';
import { ShipmentDB } from './repository.js';
import { AddressManager, StockManager, ShipmentManager, PortalManager } from './managers.js';
import { AddressController, StockController, ShipmentController, PortalController } from './controllers.js';

export function initShipment(app) {
  const sdb = new ShipmentDB();
  const inventory = require_('IInventory');
  const notifier = require_('INotification');

  const addressCtl = new AddressController(new AddressManager({ maps: mapsGateway }));
  const stockCtl = new StockController(new StockManager({ inventory }));
  const shipmentCtl = new ShipmentController(new ShipmentManager({ address: addressCtl, stock: stockCtl, db: sdb }));
  const portalCtl = new PortalController(new PortalManager({ db: sdb, notifier }));

  provide('IAddressCheckController', addressCtl);
  provide('IStockCheckController', stockCtl);
  provide('IShipment', shipmentCtl);
  provide('IPortalController', portalCtl);

  const r = Router();
  r.use(serviceMetrics('S4 Shipment'), requireAuth);

  // FR 5.2 – address check used live by the create form
  r.post('/verify-address', h(async (req, res) => res.json(await addressCtl.verify(req.body))));
  // FR 5.1 – quote (summary with price) then create
  r.post('/quote', requireRole(CUSTOMER), h(async (req, res) => res.json(await shipmentCtl.quote(req.user, req.body))));
  r.post('/', requireRole(CUSTOMER), h(async (req, res) => {
    required(req.body, ['recipientName', 'address', 'city', 'warehouseId', 'lines', 'windowDate']);
    res.status(201).json(await shipmentCtl.create(req.user, req.body));
  }));
  // FR 5.4 list / filter
  r.get('/', requireRole(CUSTOMER, ADMIN, WAREHOUSE), h(async (req, res) => {
    const f = { ...req.query };
    if (req.user.role === WAREHOUSE && !f.warehouseId) f.warehouseId = req.user.warehouseId;
    res.json(await shipmentCtl.list(req.user, f));
  }));
  r.get('/:id', requireRole(CUSTOMER, ADMIN, WAREHOUSE), h(async (req, res) => res.json(await shipmentCtl.get(req.user, Number(req.params.id)))));
  // FR 5.3 edit / cancel before dispatch
  r.patch('/:id', requireRole(CUSTOMER, ADMIN), h(async (req, res) => res.json(await shipmentCtl.update(req.user, Number(req.params.id), req.body))));
  r.post('/:id/cancel', requireRole(CUSTOMER, ADMIN), h(async (req, res) => res.json(await shipmentCtl.cancel(req.user, Number(req.params.id)))));

  app.use('/api/shipments', r);

  // FR8 customer portal
  const p = Router();
  p.use(serviceMetrics('S4 Shipment'), requireAuth);
  p.get('/dashboard', requireRole(CUSTOMER), h(async (req, res) => res.json(await portalCtl.dashboard(req.user.id))));
  p.get('/history', requireRole(CUSTOMER), h(async (req, res) => res.json(await portalCtl.getHistory(req.user.id))));
  p.get('/shipments/:id/proofs/:proofId', requireRole(CUSTOMER, ADMIN), h(async (req, res) => res.json(await portalCtl.proof(req.user, Number(req.params.id), req.params.proofId))));
  p.get('/tickets', requireRole(CUSTOMER, ADMIN), h(async (req, res) => res.json(await portalCtl.tickets(req.user.role === ADMIN ? null : req.user.id))));
  p.post('/tickets', requireRole(CUSTOMER), h(async (req, res) => res.status(201).json(await portalCtl.openTicket(req.user, req.body))));
  p.post('/tickets/:id/reply', requireRole(ADMIN), h(async (req, res) => {
    required(req.body, ['reply']);
    res.json(await portalCtl.reply(Number(req.params.id), req.body.reply, req.body.close));
  }));
  p.get('/preferences', requireRole(CUSTOMER), h(async (req, res) => res.json(await portalCtl.getPreferences(req.user.id))));
  p.put('/preferences', requireRole(CUSTOMER), h(async (req, res) => res.json(await portalCtl.savePreferences(req.user.id, req.body))));
  app.use('/api/portal', p);
}
