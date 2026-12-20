// S6 Notification service (FR7 Manage Notifications).
// Provides: INotification   Requires: IMessagingGateway
// Factory pattern: NotificationChannelFactory builds the channel object for
// email / sms / push / in_app, so adding a channel is one new class.
import { Router } from 'express';
import { provide, require_ } from '../../core/container.js';
import { db } from '../../core/db.js';
import { events } from '../../core/events.js';
import { h, serviceMetrics, badRequest } from '../../core/http.js';
import { requireAuth, requireRole, CUSTOMER, ADMIN } from '../../core/auth.js';
import { messagingGateway } from '../../gateways/MessagingGateway.js';

const CHANNELS = ['email', 'sms', 'push', 'in_app'];
const DEFAULT_PREFS = { status: ['email', 'in_app'], delay: ['email', 'sms', 'in_app'], delivered: ['email', 'in_app'] };

// ── channels (Factory) ──
class Channel {
  constructor(name, gateway) { this.name = name; this.gateway = gateway; }
  async deliver(user, n) {
    const to = this.name === 'sms' ? user.phone || user.email : user.email;
    await this.gateway.send(this.name, to, n.title, n.message);
    const id = await db.insert(
      `INSERT INTO notifications (user_id, event, channel, title, message, link)
       VALUES ($1,$2,$3,$4,$5,$6)`,
      [user.id, n.event, this.name, n.title, n.message, n.link || null]);
    return db.one('SELECT * FROM notifications WHERE id = $1', [id]);
  }
}
class EmailChannel extends Channel {}
class SmsChannel extends Channel {
  async deliver(user, n) { return super.deliver(user, { ...n, message: n.message.slice(0, 160) }); }
}
class PushChannel extends Channel {}
class InAppChannel extends Channel {}

export class NotificationChannelFactory {
  static create(name, gateway) {
    switch (name) {
      case 'email': return new EmailChannel(name, gateway);
      case 'sms': return new SmsChannel(name, gateway);
      case 'push': return new PushChannel(name, gateway);
      case 'in_app': return new InAppChannel(name, gateway);
      default: throw new Error(`Unknown channel ${name}`);
    }
  }
}

// ── manager ──
export class NotificationManager {             // implements INotification
  constructor({ gateway }) { this.gateway = gateway; }

  categoryOf(event) {
    if (event.includes('delay') || event.includes('risk')) return 'delay';
    if (event.includes('delivered')) return 'delivered';
    return 'status';
  }

  async channelsFor(user, event) {
    if (user.role !== 'customer') return ['in_app', 'email'];
    const row = await db.one('SELECT channels FROM customer_prefs WHERE customer_id = $1', [user.id]);
    const prefs = { ...DEFAULT_PREFS, ...(row?.channels || {}) };
    return prefs[this.categoryOf(event)] || ['in_app'];
  }

  /** notify(userId, event, title, message, { channels?, link? }) */
  async notify(userId, event, title, message, opts = {}) {
    const user = await db.one('SELECT id, email, phone, role FROM users WHERE id = $1 AND active', [userId]);
    if (!user) return [];
    const channels = opts.channels || (await this.channelsFor(user, event));
    const out = [];
    for (const ch of channels) {
      out.push(await NotificationChannelFactory.create(ch, this.gateway).deliver(user, { event, title, message, link: opts.link }));
    }
    return out;
  }

  async notifyRole(role, event, title, message, opts = {}) {
    const p = [role];
    let extra = '';
    if (opts.warehouseId) { p.push(opts.warehouseId); extra = ` AND (warehouse_id = $2 OR warehouse_id IS NULL)`; }
    const users = await db.query(`SELECT id FROM users WHERE role = $1 AND active${extra}`, p);
    for (const u of users) await this.notify(u.id, event, title, message, { ...opts, channels: opts.channels || ['in_app', 'email'] });
  }

  list(userId, { unread, limit = 50 } = {}) {
    return db.query(
      `SELECT * FROM notifications WHERE user_id = $1 AND channel = 'in_app' ${unread === 'true' ? 'AND NOT `read`' : ''}
       ORDER BY created_at DESC LIMIT $2`, [userId, Math.min(Number(limit) || 50, 200)]);
  }
  async unreadCount(userId) {
    return (await db.one("SELECT COUNT(*) AS n FROM notifications WHERE user_id = $1 AND channel = 'in_app' AND NOT `read`", [userId])).n;
  }
  markRead(userId, id) { return db.query('UPDATE notifications SET `read` = TRUE WHERE user_id = $1 AND ($2 IS NULL OR id = $2)', [userId, id ?? null]); }

  async getPreferences(customerId) {
    const row = await db.one('SELECT channels FROM customer_prefs WHERE customer_id = $1', [customerId]);
    return { ...DEFAULT_PREFS, ...(row?.channels || {}) };
  }
  async savePreferences(customerId, prefs) {
    const clean = {};
    for (const key of Object.keys(DEFAULT_PREFS)) {
      const list = Array.isArray(prefs[key]) ? prefs[key] : DEFAULT_PREFS[key];
      if (list.some((c) => !CHANNELS.includes(c))) throw badRequest(`Unknown channel in ${key}`);
      clean[key] = [...new Set(list)];
    }
    await db.query(
      `INSERT INTO customer_prefs (customer_id, channels) VALUES ($1, $2)
       ON DUPLICATE KEY UPDATE channels = VALUES(channels)`, [customerId, clean]);
    return clean;
  }
}

export function initNotification(app) {
  const manager = new NotificationManager({ gateway: messagingGateway });
  provide('INotification', manager);
  const settings = require_('ISettingsController');

  // FR 7.1 Status Alert – within 1 minute of a status change (immediately here).
  events.subscribe('shipment.status_changed', async ({ shipment, status }) => {
    const label = status.replace('_', ' ');
    await manager.notify(shipment.customer_id, status === 'delivered' ? 'shipment.delivered' : 'shipment.status',
      `Shipment ${shipment.tracking_no} is ${label}`,
      `Your shipment to ${shipment.recipient_name} (${shipment.city}) is now ${label}.`,
      { link: `/customer/shipments/${shipment.id}` });
  });
  // FR 7.2 Delay Alert – within 5 minutes after the AI predicts a missed window.
  events.subscribe('shipment.at_risk', async ({ shipment, probability }) => {
    if (!(await settings.isRuleEnabled('shipment.at_risk', 'notify_customer'))) return;
    await manager.notify(shipment.customer_id, 'shipment.delay_risk',
      `Possible delay: ${shipment.tracking_no}`,
      `Our AI predicts a ${Math.round(probability * 100)}% chance your shipment misses its ${String(shipment.window_start).slice(0, 5)}–${String(shipment.window_end).slice(0, 5)} window. We are working to keep it on time.`,
      { link: `/customer/shipments/${shipment.id}` });
  });

  const r = Router();
  r.use(serviceMetrics('S6 Notification'), requireAuth);
  r.get('/', h(async (req, res) => res.json({ items: await manager.list(req.user.id, req.query), unread: await manager.unreadCount(req.user.id) })));
  r.post('/read', h(async (req, res) => { await manager.markRead(req.user.id, req.body.id ?? null); res.json({ ok: true }); }));
  // FR 7.3 Choose Channels
  r.get('/preferences', requireRole(CUSTOMER), h(async (req, res) => res.json(await manager.getPreferences(req.user.id))));
  r.put('/preferences', requireRole(CUSTOMER), h(async (req, res) => res.json(await manager.savePreferences(req.user.id, req.body))));
  r.get('/outbox', requireRole(ADMIN), h(async (_req, res) => res.json(messagingGateway.sent.slice(-30).reverse())));
  app.use('/api/notifications', r);
}
