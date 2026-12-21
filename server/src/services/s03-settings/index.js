// S3 Settings service (FR4 Manage Settings).
// Provides: ISettings   Requires: INotification (S6), ITracking (S5, for the public API)
import crypto from 'node:crypto';
import { Router } from 'express';
import { provide, require_, providers } from '../../core/container.js';
import { db } from '../../core/db.js';
import { events } from '../../core/events.js';
import { h, required, serviceMetrics, metrics, badRequest, notFound, HttpError } from '../../core/http.js';
import { requireAuth, requireRole, ipOf, ADMIN } from '../../core/auth.js';
import { mapsGateway } from '../../gateways/MapsGateway.js';

export const TRIGGERS = ['shipment.at_risk', 'shipment.failed', 'stock.low', 'vehicle.service_due'];
export const ACTIONS = ['notify_customer', 'notify_admin', 'notify_warehouse', 'create_recommendation'];
export const WEBHOOK_EVENTS = ['shipment.created', 'shipment.status_changed', 'shipment.delivered', 'shipment.at_risk'];
const DEFAULT_ORG = { name: 'Lone Star Logistics', timeZone: 'America/Chicago', units: 'metric', currency: 'USD', defaultWindowStart: '09:00', defaultWindowEnd: '17:00', sessionTimeoutMin: 15 };

const sha = (s) => crypto.createHash('sha256').update(s).digest('hex');

export class SettingsManager {                 // implements ISettings
  constructor({ audit }) { this.audit = audit; }

  async getOrganization() {
    const row = await db.one(`SELECT value FROM settings WHERE name = 'organization'`);
    return { ...DEFAULT_ORG, ...(row?.value || {}) };
  }
  async saveOrganization(actor, value, ip) {
    const current = await this.getOrganization();
    const next = { ...current };
    for (const k of Object.keys(DEFAULT_ORG)) if (value[k] !== undefined) next[k] = value[k];
    if (!['metric', 'imperial'].includes(next.units)) throw badRequest('Units must be metric or imperial');
    if (!/^\d\d:\d\d$/.test(next.defaultWindowStart) || !/^\d\d:\d\d$/.test(next.defaultWindowEnd) || next.defaultWindowStart >= next.defaultWindowEnd)
      throw badRequest('Default delivery window must be HH:MM and start before it ends');
    await db.query(`INSERT INTO settings (name, value) VALUES ('organization', $1) ON DUPLICATE KEY UPDATE value = VALUES(value)`, [next]);
    await this.audit.record(actor, 'settings.organization', 'success', { ip });
    return next;
  }

  // FR 4.1 automation rules
  listRules() { return db.query('SELECT * FROM automation_rules ORDER BY id'); }
  async createRule(actor, { name, trigger, action }, ip) {
    if (!TRIGGERS.includes(trigger)) throw badRequest(`Trigger must be one of ${TRIGGERS.join(', ')}`);
    if (!ACTIONS.includes(action)) throw badRequest(`Action must be one of ${ACTIONS.join(', ')}`);
    const id = await db.insert('INSERT INTO automation_rules (name, `trigger`, action) VALUES ($1,$2,$3)', [name, trigger, action]);
    const row = await db.one('SELECT * FROM automation_rules WHERE id = $1', [id]);
    await this.audit.record(actor, 'settings.rule_create', 'success', { target: name, ip });
    return row;
  }
  async setRuleEnabled(actor, id, enabled, ip) {
    await db.query('UPDATE automation_rules SET enabled = $2 WHERE id = $1', [id, !!enabled]);
    const row = await db.one('SELECT * FROM automation_rules WHERE id = $1', [id]);
    if (!row) throw notFound('Rule not found');
    await this.audit.record(actor, enabled ? 'settings.rule_enable' : 'settings.rule_disable', 'success', { target: row.name, ip });
    return row;
  }
  async deleteRule(actor, id, ip) {
    const row = await db.one('SELECT * FROM automation_rules WHERE id = $1', [id]);
    if (row) await db.query('DELETE FROM automation_rules WHERE id = $1', [id]);
    if (!row) throw notFound('Rule not found');
    await this.audit.record(actor, 'settings.rule_delete', 'success', { target: row.name, ip });
  }
  async isRuleEnabled(trigger, action) {
    return !!(await db.one('SELECT 1 FROM automation_rules WHERE `trigger` = $1 AND action = $2 AND enabled', [trigger, action]));
  }

  // FR 4.3 API keys
  listKeys() { return db.query('SELECT id, name, prefix, created_at, last_used, revoked_at FROM api_keys ORDER BY created_at DESC'); }
  async generateKey(actor, name, ip) {
    const raw = `asls_${crypto.randomBytes(20).toString('hex')}`;
    const id = await db.insert(
      'INSERT INTO api_keys (name, prefix, key_hash, created_by) VALUES ($1,$2,$3,$4)',
      [name, raw.slice(0, 12), sha(raw), actor.id]);
    const row = await db.one('SELECT id, name, prefix, created_at FROM api_keys WHERE id = $1', [id]);
    await this.audit.record(actor, 'settings.api_key_create', 'success', { target: `${name} (${row.prefix}…)`, ip });
    return { ...row, key: raw }; // shown once
  }
  async revokeKey(actor, id, ip) {
    const changed = await db.affected('UPDATE api_keys SET revoked_at = NOW(3) WHERE id = $1 AND revoked_at IS NULL', [id]);
    const row = await db.one('SELECT * FROM api_keys WHERE id = $1', [id]);
    if (!changed || !row) throw notFound('Key not found or already revoked');
    await this.audit.record(actor, 'settings.api_key_revoke', 'success', { target: `${row.name} (${row.prefix}…)`, ip });
    return { ok: true };
  }
  async verifyKey(raw) {
    if (!raw) return null;
    const row = await db.one('SELECT * FROM api_keys WHERE key_hash = $1 AND revoked_at IS NULL', [sha(raw)]);
    if (row) await db.query('UPDATE api_keys SET last_used = NOW(3) WHERE id = $1', [row.id]);
    return row;
  }

  // FR 4.4 webhooks
  async listWebhooks() {
    const hooks = await db.query('SELECT * FROM webhooks ORDER BY created_at DESC');
    for (const w of hooks) {
      w.deliveries = await db.query(
        'SELECT id, event, status_code, ok, created_at FROM webhook_deliveries WHERE webhook_id = $1 ORDER BY created_at DESC LIMIT 5', [w.id]);
    }
    return hooks;
  }
  async registerWebhook(actor, { url, events: evts }, ip) {
    if (!/^https?:\/\/\S+$/.test(url || '')) throw badRequest('URL must start with http:// or https://');
    const list = (evts && evts.length ? evts : WEBHOOK_EVENTS).filter((e) => WEBHOOK_EVENTS.includes(e));
    if (!list.length) throw badRequest('Choose at least one event');
    const id = await db.insert('INSERT INTO webhooks (url, events, secret) VALUES ($1,$2,$3)',
      [url, JSON.stringify(list), crypto.randomBytes(16).toString('hex')]);
    const row = await db.one('SELECT * FROM webhooks WHERE id = $1', [id]);
    await this.audit.record(actor, 'settings.webhook_register', 'success', { target: url, ip });
    return row;
  }
  async deleteWebhook(actor, id, ip) {
    const row = await db.one('SELECT * FROM webhooks WHERE id = $1', [id]);
    if (row) await db.query('DELETE FROM webhooks WHERE id = $1', [id]);
    if (!row) throw notFound('Webhook not found');
    await this.audit.record(actor, 'settings.webhook_delete', 'success', { target: row.url, ip });
  }
  async dispatch(event, data) {
    const hooks = await db.query('SELECT * FROM webhooks WHERE active AND JSON_CONTAINS(events, JSON_QUOTE($1))', [event]);
    for (const hook of hooks) {
      const body = JSON.stringify({ event, data, sentAt: new Date().toISOString() });
      const signature = crypto.createHmac('sha256', hook.secret).update(body).digest('hex');
      let status = null, ok = false;
      try {
        const resp = await fetch(hook.url, {
          method: 'POST', body, signal: AbortSignal.timeout(5000),
          headers: { 'content-type': 'application/json', 'x-asls-event': event, 'x-asls-signature': signature },
        });
        status = resp.status; ok = resp.ok;
      } catch { ok = false; }
      await db.query('INSERT INTO webhook_deliveries (webhook_id, event, status_code, ok, payload) VALUES ($1,$2,$3,$4,$5)',
        [hook.id, event, status, ok, JSON.parse(body)]);
    }
  }

  // FR 4.5 service health
  async health() {
    const t0 = Date.now();
    let dbOk = true;
    try { await db.query('SELECT 1'); } catch { dbOk = false; }
    const dbLatency = Date.now() - t0;
    const services = [...metrics.entries()].map(([name, m]) => {
      const sorted = [...m.samples].sort((a, b) => a - b);
      const p95 = sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))] : 0;
      const errorRate = m.requests ? m.errors / m.requests : 0;
      return {
        name, requests: m.requests, errors: m.errors,
        errorRate: +(errorRate * 100).toFixed(2),
        avgLatencyMs: m.requests ? +(m.totalMs / m.requests).toFixed(1) : 0,
        p95LatencyMs: +p95.toFixed(1),
        availability: +(100 - errorRate * 100).toFixed(2),
        status: !dbOk ? 'down' : errorRate > 0.05 ? 'degraded' : 'healthy',
      };
    }).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
    return {
      services,
      database: { ok: dbOk, latencyMs: dbLatency },
      gateways: [
        { name: 'Maps Gateway', ok: mapsGateway.available, note: mapsGateway.available ? 'Live traffic' : 'Simulated outage – using cached distances' },
        { name: 'Messaging Gateway', ok: true, note: 'Email / SMS / push (logged)' },
      ],
      deployment: {
        version: process.env.npm_package_version || '1.0.0',
        commit: (process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || 'local').slice(0, 7),
        environment: process.env.NODE_ENV || 'development',
        uptimeSec: Math.round(process.uptime()),
        node: process.version,
        interfaces: providers(),
      },
    };
  }

  async setMapsOutage(actor, outage, ip) {
    mapsGateway.available = !outage;
    await this.audit.record(actor, outage ? 'settings.maps_outage_on' : 'settings.maps_outage_off', 'success', { ip });
    return { available: mapsGateway.available };
  }
}

export function initSettings(app) {
  const audit = require_('IAuditController');
  const manager = new SettingsManager({ audit });
  provide('ISettingsController', manager);
  const tracking = require_('ITrackingController');

  // Observer: forward shipment events to registered webhooks.
  for (const evt of WEBHOOK_EVENTS) {
    events.subscribe(evt, (payload) => {
      const s = payload.shipment || payload;
      return manager.dispatch(evt, {
        trackingNo: s.tracking_no, status: payload.status || s.status, city: s.city,
        probability: payload.probability, eta: s.predicted_eta,
      });
    });
  }

  const r = Router();
  r.use(serviceMetrics('S3 Settings'));
  r.get('/organization', requireAuth, h(async (_req, res) => res.json(await manager.getOrganization())));
  r.put('/organization', requireAuth, requireRole(ADMIN), h(async (req, res) => res.json(await manager.saveOrganization(req.user, req.body, ipOf(req)))));
  r.get('/rules', requireAuth, requireRole(ADMIN), h(async (_req, res) => res.json({ rules: await manager.listRules(), triggers: TRIGGERS, actions: ACTIONS })));
  r.post('/rules', requireAuth, requireRole(ADMIN), h(async (req, res) => {
    required(req.body, ['name', 'trigger', 'action']);
    res.status(201).json(await manager.createRule(req.user, req.body, ipOf(req)));
  }));
  r.patch('/rules/:id', requireAuth, requireRole(ADMIN), h(async (req, res) => res.json(await manager.setRuleEnabled(req.user, Number(req.params.id), req.body.enabled, ipOf(req)))));
  r.delete('/rules/:id', requireAuth, requireRole(ADMIN), h(async (req, res) => { await manager.deleteRule(req.user, Number(req.params.id), ipOf(req)); res.json({ ok: true }); }));
  r.get('/api-keys', requireAuth, requireRole(ADMIN), h(async (_req, res) => res.json(await manager.listKeys())));
  r.post('/api-keys', requireAuth, requireRole(ADMIN), h(async (req, res) => {
    required(req.body, ['name']);
    res.status(201).json(await manager.generateKey(req.user, req.body.name, ipOf(req)));
  }));
  r.post('/api-keys/:id/revoke', requireAuth, requireRole(ADMIN), h(async (req, res) => res.json(await manager.revokeKey(req.user, Number(req.params.id), ipOf(req)))));
  r.get('/webhooks', requireAuth, requireRole(ADMIN), h(async (_req, res) => res.json({ webhooks: await manager.listWebhooks(), events: WEBHOOK_EVENTS })));
  r.post('/webhooks', requireAuth, requireRole(ADMIN), h(async (req, res) => {
    required(req.body, ['url']);
    res.status(201).json(await manager.registerWebhook(req.user, req.body, ipOf(req)));
  }));
  r.delete('/webhooks/:id', requireAuth, requireRole(ADMIN), h(async (req, res) => { await manager.deleteWebhook(req.user, Number(req.params.id), ipOf(req)); res.json({ ok: true }); }));
  r.post('/webhooks/:id/test', requireAuth, requireRole(ADMIN), h(async (req, res) => {
    const hook = await db.one('SELECT * FROM webhooks WHERE id = $1', [Number(req.params.id)]);
    if (!hook) throw notFound('Webhook not found');
    await manager.dispatch(hook.events[0], { test: true, message: 'ASLS test delivery' });
    res.json({ ok: true });
  }));
  r.get('/health', requireAuth, requireRole(ADMIN), h(async (_req, res) => res.json(await manager.health())));
  // Rebuilds the demo data with delivery windows relative to the current time.
  r.post('/demo-reset', requireAuth, requireRole(ADMIN), h(async (_req, res) => {
    if (process.env.ALLOW_DEMO_RESET === 'false') throw new HttpError(403, 'Demo reset is disabled on this deployment');
    const { resetDatabase } = await import('../../../db/setup.js');
    await resetDatabase();
    await require_('IPrediction').train();
    require_('IPrediction').evaluateAll().catch(() => {});
    for (const w of await db.query('SELECT id FROM warehouses')) await require_('IReplenishmentController').refresh(w.id);
    res.json({ ok: true, message: 'Demo data rebuilt. Please sign in again.' });
  }));
  r.post('/maps-outage', requireAuth, requireRole(ADMIN), h(async (req, res) => res.json(await manager.setMapsOutage(req.user, !!req.body.outage, ipOf(req)))));
  app.use('/api/settings', r);

  // Public REST API for integrations (ERP etc.), authenticated with an API key (FR 4.3).
  const pub = Router();
  pub.use(serviceMetrics('S3 Settings'));
  pub.use(h(async (req, _res, next) => {
    const key = await manager.verifyKey(req.headers['x-api-key']);
    if (!key) throw new HttpError(401, 'Valid X-API-Key header required');
    next();
  }));
  pub.get('/shipments/:trackingNo', h(async (req, res) => {
    const s = await tracking.findByTrackingNo(req.params.trackingNo);
    if (!s) throw notFound('Shipment not found');
    res.json({ trackingNo: s.tracking_no, status: s.status, city: s.city, eta: s.predicted_eta, risk: s.risk, timeline: s.timeline });
  }));
  app.use('/api/v1', pub);
}
