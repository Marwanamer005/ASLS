// S2 Analytics service (FR3 Manage Analytics).
// Provides: IAnalytics   Requires: IShipment (S4), IFleet (S9), IInventory (S10), INotification (S6)
// KPI queries are read-only aggregates over the other services' data.
import { every } from '../../core/scheduler.js';
import { Router } from 'express';
import PDFDocument from 'pdfkit';
import { provide, require_ } from '../../core/container.js';
import { db } from '../../core/db.js';
import { h, required, serviceMetrics, badRequest, notFound } from '../../core/http.js';
import { requireAuth, requireRole, ipOf, ADMIN } from '../../core/auth.js';

const CT = 'America/Chicago';
// Delivered on time = local (Central, UTC−6) delivery time is not after the window end.
// A fixed offset is used so hosted MySQL servers need no time-zone tables.
const ON_TIME = `CONVERT_TZ(s.delivered_at, '+00:00', '-06:00') <= TIMESTAMP(s.window_date, s.window_end)`;
const localToday = () => new Date(Date.now() - 6 * 3_600_000).toISOString().slice(0, 10);

function range(q) {
  const to = q.to || localToday();
  const from = q.from || new Date(new Date(to).getTime() - 29 * 86_400_000).toISOString().slice(0, 10);
  if (from > to) throw badRequest('From date must be before To date');
  return { from, to, warehouseId: q.warehouseId ? Number(q.warehouseId) : null, service: ['standard', 'express'].includes(q.service) ? q.service : null };
}

export class AnalyticsManager {                  // implements IAnalytics
  constructor({ notifier, audit }) { this.notifier = notifier; this.audit = audit; }

  /** FR 3.1 Show KPIs + FR 3.2 Filter Analytics */
  async kpis(q) {
    const f = range(q);
    const p = [f.from, f.to, f.warehouseId, f.service];
    const filt = `s.window_date BETWEEN $1 AND $2 AND ($3 IS NULL OR s.warehouse_id = $3) AND ($4 IS NULL OR s.service_level = $4)`;
    const k = await db.one(`
      SELECT COUNT(*) AS delivered,
        COALESCE(ROUND(100.0 * AVG(CASE WHEN ${ON_TIME} THEN 1 ELSE 0 END), 1), 0) AS on_time_pct,
        COALESCE(ROUND(AVG(TIMESTAMPDIFF(SECOND,
          (SELECT MIN(e.created_at) FROM shipment_events e WHERE e.shipment_id = s.id AND e.status IN ('dispatched','in_transit')),
          s.delivered_at)) / 60, 1), 0) AS avg_delivery_min,
        COALESCE(ROUND(AVG(s.price), 2), 0) AS avg_price
      FROM shipments s WHERE ${filt} AND s.status = 'delivered'`, p);
    const totals = await db.one(`SELECT COUNT(*) AS total,
        COALESCE(SUM(status = 'failed'), 0) AS failed,
        COALESCE(SUM(status IN ('confirmed','picking','packing','ready','dispatched','in_transit')), 0) AS active
      FROM shipments s WHERE ${filt}`, p);
    const routes = await db.one(`
      SELECT COALESCE(SUM(optimized_cost), 0) AS cost, COALESCE(SUM(original_cost - optimized_cost), 0) AS saved, COALESCE(SUM(original_km - optimized_km), 0) AS saved_km,
        COUNT(DISTINCT CONCAT(vehicle_id, '-', route_date)) AS vehicle_days, COALESCE(AVG(load_kg / NULLIF(v.capacity_kg, 0)), 0) AS load_util
      FROM route_plans rp LEFT JOIN vehicles v ON v.id = rp.vehicle_id
      WHERE rp.route_date BETWEEN $1 AND $2 AND ($3 IS NULL OR rp.warehouse_id = $3) AND rp.status IN ('approved','in_progress','completed')`, [f.from, f.to, f.warehouseId]);
    const fleet = await db.one(`SELECT COUNT(*) AS n FROM vehicles WHERE status <> 'retired'`);
    const days = Math.round((new Date(f.to) - new Date(f.from)) / 86_400_000) + 1;
    const utilization = fleet.n ? Math.min(100, (routes.vehicle_days / (fleet.n * days)) * 100) : 0;
    const trend = await db.query(`
      SELECT s.window_date AS day, CAST(SUM(s.status = 'delivered') AS SIGNED) AS delivered,
        CAST(SUM(s.status = 'failed') AS SIGNED) AS failed,
        ROUND(100.0 * AVG(CASE WHEN s.status = 'delivered' AND ${ON_TIME} THEN 1
                               WHEN s.status = 'delivered' THEN 0 END), 1) AS on_time_pct
      FROM shipments s WHERE ${filt} GROUP BY s.window_date ORDER BY s.window_date`, p);
    const byWarehouse = await db.query(`
      SELECT w.code, COUNT(s.id) AS shipments, CAST(COALESCE(SUM(s.status = 'delivered'), 0) AS SIGNED) AS delivered
      FROM warehouses w LEFT JOIN shipments s ON s.warehouse_id = w.id AND s.window_date BETWEEN $1 AND $2 AND ($3 IS NULL OR s.service_level = $3)
      GROUP BY w.code ORDER BY w.code`, [f.from, f.to, f.service]);
    return {
      filter: f,
      kpis: {
        onTimePct: Number(k.on_time_pct),
        costPerDelivery: k.delivered ? +(routes.cost / k.delivered).toFixed(2) : 0,
        fleetUtilizationPct: +utilization.toFixed(1),
        loadUtilizationPct: +(routes.load_util * 100).toFixed(1),
        avgDeliveryMin: Number(k.avg_delivery_min),
        delivered: k.delivered, total: totals.total, failed: totals.failed, active: totals.active,
        routeSavingsUsd: +Number(routes.saved).toFixed(2), routeSavingsKm: +Number(routes.saved_km).toFixed(1),
      },
      trend, byWarehouse,
    };
  }

  /** Operations overview (desktop home for administrators). */
  async overview() {
    const today = localToday();
    const k = await this.kpis({ from: new Date(Date.now() - 37 * 86_400_000).toISOString().slice(0, 10), to: today });
    const atRisk = await db.query(`SELECT id, tracking_no, city, delay_probability, predicted_eta, window_end FROM shipments WHERE risk = 'at_risk' AND status IN ('confirmed','picking','packing','ready','dispatched','in_transit') ORDER BY delay_probability DESC LIMIT 6`);
    const lowStock = await db.query(`SELECT si.sku, p.name, w.code, si.on_hand - si.reserved AS available, si.reorder_point FROM stock_items si JOIN products p ON p.sku = si.sku JOIN warehouses w ON w.id = si.warehouse_id WHERE si.on_hand - si.reserved < si.reorder_point ORDER BY (si.on_hand - si.reserved) / GREATEST(si.reorder_point, 1) LIMIT 6`);
    const service = await db.query(`SELECT plate, next_service_date FROM vehicles WHERE status <> 'retired' AND next_service_date <= CURRENT_DATE + INTERVAL 3 DAY ORDER BY next_service_date`);
    const pendingRoutes = await db.query(`SELECT rp.id, rp.route_date, w.code, rp.original_km, rp.optimized_km, rp.original_cost - rp.optimized_cost AS saved FROM route_plans rp JOIN warehouses w ON w.id = rp.warehouse_id WHERE status = 'pending_approval' ORDER BY rp.id DESC LIMIT 4`);
    const pendingRecs = await db.query(`SELECT r.id, r.sku, p.name, w.code, r.recommended_qty, r.run_out_date FROM recommendations r JOIN products p ON p.sku = r.sku JOIN warehouses w ON w.id = r.warehouse_id WHERE status = 'pending' ORDER BY run_out_date IS NULL, run_out_date LIMIT 4`);
    const todayCounts = await db.one(`SELECT CAST(COALESCE(SUM(status IN ('confirmed','picking','packing','ready','dispatched','in_transit')), 0) AS SIGNED) AS active,
      CAST(COALESCE(SUM(status = 'in_transit'), 0) AS SIGNED) AS in_transit, CAST(COALESCE(SUM(status = 'delivered' AND window_date = $1), 0) AS SIGNED) AS delivered_today,
      CAST(COALESCE(SUM(window_date = $1), 0) AS SIGNED) AS today FROM shipments`, [today]);
    const readiness = await db.query(`SELECT w.code, w.name, COUNT(s.id) AS total, CAST(COALESCE(SUM(s.status IN ('ready','dispatched','in_transit','delivered')), 0) AS SIGNED) AS ready
      FROM warehouses w LEFT JOIN shipments s ON s.warehouse_id = w.id AND s.window_date = $1 AND s.status <> 'cancelled' GROUP BY w.id, w.code, w.name ORDER BY w.id`, [today]);
    const map = await db.query(`SELECT id, tracking_no, lat, lng, status, risk, city FROM shipments WHERE status IN ('dispatched','in_transit','ready','packing','picking','confirmed') AND lat IS NOT NULL LIMIT 200`);
    const warehouses = await db.query('SELECT id, code, name, lat, lng FROM warehouses');
    return { today, counts: todayCounts, kpis: k.kpis, atRisk, lowStock, service, pendingRoutes, pendingRecs, readiness, map, warehouses };
  }

  /** FR 3.3 Export Report */
  async exportCsv(q) {
    const f = range(q);
    const rows = await db.query(`
      SELECT s.tracking_no, w.code AS warehouse, s.service_level, s.window_date, s.status, s.city, s.price, s.delivered_at,
        CASE WHEN s.status = 'delivered' THEN ${ON_TIME} END AS on_time
      FROM shipments s JOIN warehouses w ON w.id = s.warehouse_id
      WHERE s.window_date BETWEEN $1 AND $2 AND ($3 IS NULL OR s.warehouse_id = $3) AND ($4 IS NULL OR s.service_level = $4)
      ORDER BY s.window_date, s.tracking_no`, [f.from, f.to, f.warehouseId, f.service]);
    const k = (await this.kpis(q)).kpis;
    const esc = (v) => (v === null || v === undefined ? '' : /[",\n]/.test(String(v)) ? `"${String(v).replace(/"/g, '""')}"` : String(v));
    const lines = [
      `# ASLS delivery report ${f.from} to ${f.to}`,
      `# On-time %,${k.onTimePct},Cost per delivery,${k.costPerDelivery},Fleet utilization %,${k.fleetUtilizationPct},Avg delivery min,${k.avgDeliveryMin}`,
      'tracking_no,warehouse,service_level,window_date,status,city,price,delivered_at,on_time',
      ...rows.map((r) => [r.tracking_no, r.warehouse, r.service_level, r.window_date, r.status, r.city, r.price, r.delivered_at?.toISOString?.() || '', r.on_time ?? ''].map(esc).join(',')),
    ];
    return lines.join('\n');
  }

  async exportPdf(q, res) {
    const data = await this.kpis(q);
    const doc = new PDFDocument({ margin: 48, size: 'A4' });
    doc.pipe(res);
    doc.fillColor('#0f3d3e').fontSize(20).text('ASLS – Delivery performance report');
    doc.moveDown(0.3).fillColor('#555').fontSize(10).text(`${data.filter.from} to ${data.filter.to}${data.filter.warehouseId ? ` · warehouse ${data.filter.warehouseId}` : ''}${data.filter.service ? ` · ${data.filter.service}` : ''} · generated ${new Date().toLocaleString('en-US', { timeZone: CT })}`);
    doc.moveDown();
    const k = data.kpis;
    const cards = [['On-time delivery', `${k.onTimePct}%`], ['Cost per delivery', `$${k.costPerDelivery}`], ['Fleet utilization', `${k.fleetUtilizationPct}%`], ['Avg delivery time', `${k.avgDeliveryMin} min`],
      ['Delivered', k.delivered], ['Failed', k.failed], ['Route savings', `$${k.routeSavingsUsd}`], ['Km saved', k.routeSavingsKm]];
    cards.forEach(([label, value], i) => {
      const x = 48 + (i % 4) * 125, y = 120 + Math.floor(i / 4) * 64;
      doc.roundedRect(x, y, 115, 54, 6).fillAndStroke('#f1f6f5', '#d5e3e0');
      doc.fillColor('#666').fontSize(8).text(label, x + 10, y + 10, { width: 100 });
      doc.fillColor('#0f3d3e').fontSize(16).text(String(value), x + 10, y + 24, { width: 100 });
    });
    doc.y = 270; doc.x = 48;
    doc.fillColor('#0f3d3e').fontSize(13).text('Daily deliveries');
    doc.moveDown(0.4).fontSize(9).fillColor('#333');
    const max = Math.max(1, ...data.trend.map((t) => t.delivered));
    for (const t of data.trend.slice(-20)) {
      const y = doc.y;
      doc.fillColor('#333').text(t.day, 48, y, { width: 70 });
      doc.rect(120, y + 1, (t.delivered / max) * 300, 8).fill('#1f8a70');
      doc.fillColor('#333').text(`${t.delivered} delivered · ${t.on_time_pct ?? '–'}% on time`, 430, y, { width: 140 });
      doc.y = y + 14;
    }
    doc.moveDown().fillColor('#0f3d3e').fontSize(13).text('By warehouse', 48);
    doc.fontSize(9).fillColor('#333');
    for (const w of data.byWarehouse) doc.text(`${w.code}: ${w.shipments} shipments, ${w.delivered} delivered`);
    doc.end();
  }

  // FR 3.4 Schedule Report
  listSchedules() { return db.query('SELECT * FROM report_schedules ORDER BY created_at DESC'); }
  async schedule(actor, { report, frequency, email }, ip) {
    if (!['weekly', 'monthly'].includes(frequency)) throw badRequest('Frequency must be weekly or monthly');
    if (!/^\S+@\S+\.\S+$/.test(email || '')) throw badRequest('Enter a valid email');
    const next = new Date(Date.now() + (frequency === 'weekly' ? 7 : 30) * 86_400_000);
    const id = await db.insert('INSERT INTO report_schedules (report, frequency, email, next_run, created_by) VALUES ($1,$2,$3,$4,$5)',
      [report || 'delivery_kpis', frequency, email, next, actor.id]);
    const row = await db.one('SELECT * FROM report_schedules WHERE id = $1', [id]);
    await this.audit.record(actor, 'report.schedule', 'success', { target: `${frequency} → ${email}`, ip });
    return row;
  }
  async deleteSchedule(id) { if (!(await db.affected('DELETE FROM report_schedules WHERE id = $1', [id]))) throw notFound(); }
  async runSchedule(id) {
    const s = await db.one('SELECT * FROM report_schedules WHERE id = $1', [id]);
    if (!s) throw notFound('Schedule not found');
    const days = s.frequency === 'weekly' ? 7 : 30;
    const to = localToday(), from = new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);
    const k = (await this.kpis({ from, to })).kpis;
    const body = `Report ${from}–${to}: on-time ${k.onTimePct}%, cost per delivery $${k.costPerDelivery}, fleet utilization ${k.fleetUtilizationPct}%, avg delivery ${k.avgDeliveryMin} min, ${k.delivered} delivered.`;
    if (s.created_by) await this.notifier.notify(s.created_by, 'report.scheduled', `ASLS ${s.frequency} report → ${s.email}`, body, { channels: ['email', 'in_app'], link: '/admin/analytics' });
    await db.query('UPDATE report_schedules SET last_run = NOW(3), next_run = NOW(3) + INTERVAL $2 DAY WHERE id = $1', [id, days]);
    return { sent: true, to: s.email, body };
  }
  async runDue() {
    for (const s of await db.query('SELECT id FROM report_schedules WHERE next_run <= NOW(3)')) await this.runSchedule(s.id);
  }
}

export function initAnalytics(app) {
  const manager = new AnalyticsManager({ notifier: require_('INotification'), audit: require_('IAuditController') });
  provide('IAnalytics', manager);
  every('analytics.scheduled_reports', 3_600_000, () => manager.runDue(), { firstRunMs: 60_000 });  // FR 3.4

  const r = Router();
  r.use(serviceMetrics('S2 Analytics'), requireAuth, requireRole(ADMIN));
  r.get('/overview', h(async (_req, res) => res.json(await manager.overview())));
  r.get('/kpis', h(async (req, res) => res.json(await manager.kpis(req.query))));
  r.get('/export', h(async (req, res) => {
    const name = `asls-report-${req.query.from || 'last30'}-${req.query.to || 'today'}`;
    await require_('IAuditController').record(req.user, 'report.export', 'success', { target: req.query.format || 'csv', ip: ipOf(req) });
    if (req.query.format === 'pdf') {
      res.setHeader('content-type', 'application/pdf');
      res.setHeader('content-disposition', `attachment; filename="${name}.pdf"`);
      return manager.exportPdf(req.query, res);
    }
    res.setHeader('content-type', 'text/csv');
    res.setHeader('content-disposition', `attachment; filename="${name}.csv"`);
    res.send(await manager.exportCsv(req.query));
  }));
  r.get('/schedules', h(async (_req, res) => res.json(await manager.listSchedules())));
  r.post('/schedules', h(async (req, res) => {
    required(req.body, ['frequency', 'email']);
    res.status(201).json(await manager.schedule(req.user, req.body, ipOf(req)));
  }));
  r.post('/schedules/:id/run', h(async (req, res) => res.json(await manager.runSchedule(Number(req.params.id)))));
  r.delete('/schedules/:id', h(async (req, res) => { await manager.deleteSchedule(Number(req.params.id)); res.json({ ok: true }); }));
  app.use('/api/analytics', r);
}
