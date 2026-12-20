// S8 Prediction service (FR10 Manage Delivery Predictions – AI).
// Provides: IPrediction   Requires: IMapsGateway, IShipment (S4), INotification (S6)
//
// ETA model: multiple linear regression (ordinary least squares, solved with
// the normal equations) trained on the delivery_history table:
//   minutes ≈ β0 + β1·km + β2·km·traffic + β3·stopsBefore + β4·express + β5·peakHour
// The last 20% of days are held out and the mean absolute error is reported
// (NFR5 target MAE ≤ 15 min).
// Delay risk: residuals are ~normal with σ = test RMSE, so
//   P(late) = Φ((predicted arrival − window end) / σ);  "at risk" when P > 0.70 (FR 10.2).
import { every } from '../../core/scheduler.js';
import { Router } from 'express';
import { provide, require_ } from '../../core/container.js';
import { db } from '../../core/db.js';
import { events } from '../../core/events.js';
import { h, serviceMetrics, notFound } from '../../core/http.js';
import { requireAuth, requireRole, ADMIN, DRIVER } from '../../core/auth.js';
import { mapsGateway, haversineKm, trafficFactor } from '../../gateways/MapsGateway.js';

const RISK_THRESHOLD = 0.7;
const CT_OFFSET_H = 6; // Central Standard Time = UTC−6

const features = (r) => [1, r.km, r.km * r.traffic, r.stopsBefore, r.express ? 1 : 0, r.peak ? 1 : 0];

function solve(A, b) {               // Gaussian elimination with partial pivoting
  const n = A.length, M = A.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    [M[c], M[p]] = [M[p], M[c]];
    if (Math.abs(M[c][c]) < 1e-12) continue;
    for (let r = 0; r < n; r++) if (r !== c) {
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= n; k++) M[r][k] -= f * M[c][k];
    }
  }
  return M.map((row, i) => (Math.abs(row[i]) < 1e-12 ? 0 : row[n] / row[i]));
}

function ols(X, y, ridge = 1e-6) {
  const k = X[0].length;
  const XtX = Array.from({ length: k }, () => Array(k).fill(0)), Xty = Array(k).fill(0);
  for (let i = 0; i < X.length; i++)
    for (let a = 0; a < k; a++) {
      Xty[a] += X[i][a] * y[i];
      for (let b = 0; b < k; b++) XtX[a][b] += X[i][a] * X[i][b];
    }
  for (let a = 0; a < k; a++) XtX[a][a] += ridge;
  return solve(XtX, Xty);
}

const dot = (w, x) => w.reduce((s, wi, i) => s + wi * x[i], 0);
const phi = (z) => 0.5 * (1 + Math.tanh(Math.sqrt(2 / Math.PI) * (z + 0.044715 * z ** 3))); // normal CDF approx

function windowEndUtc(s) {
  const [hh, mm] = String(s.window_end).split(':').map(Number);
  const d = new Date(`${s.window_date}T00:00:00Z`);
  return new Date(d.getTime() + ((hh + CT_OFFSET_H) * 60 + mm) * 60_000);
}
function windowStartUtc(s) {
  const [hh, mm] = String(s.window_start).split(':').map(Number);
  return new Date(new Date(`${s.window_date}T00:00:00Z`).getTime() + ((hh + CT_OFFSET_H) * 60 + mm) * 60_000);
}
function dayStartUtc(s) {
  const d = new Date(`${s.window_date}T00:00:00Z`);
  return new Date(d.getTime() + (8 + CT_OFFSET_H) * 3_600_000); // routes leave 08:00 local
}

export class PredictionManager {                   // implements IPrediction
  constructor({ shipments, notifier, settings }) {
    this.shipments = shipments; this.notifier = notifier; this.settings = settings;
    this.model = null;
  }

  async train() {
    const rows = await db.query('SELECT * FROM delivery_history ORDER BY day, id');
    if (rows.length < 50) { this.model = null; return null; }
    const data = rows.map((r) => ({ km: r.distance_km, traffic: r.traffic, stopsBefore: r.stops_before, express: r.express, peak: (r.hour >= 7 && r.hour < 9) || (r.hour >= 16 && r.hour < 19), y: r.actual_min, day: r.day }));
    const cut = Math.floor(data.length * 0.8);
    const train = data.slice(0, cut), test = data.slice(cut);
    const w = ols(train.map(features), train.map((d) => d.y));
    const errs = test.map((d) => dot(w, features(d)) - d.y);
    const mae = errs.reduce((s, e) => s + Math.abs(e), 0) / errs.length;
    const rmse = Math.sqrt(errs.reduce((s, e) => s + e * e, 0) / errs.length);
    this.model = {
      weights: w, mae: +mae.toFixed(2), rmse: +rmse.toFixed(2), trainSize: train.length, testSize: test.length,
      trainedAt: new Date().toISOString(), meetsTarget: mae <= 15,
      features: ['intercept', 'distance_km', 'distance_km × traffic', 'stops_before', 'express', 'peak_hour'],
    };
    return this.model;
  }

  /** Estimate minutes to the stop from the current position. */
  estimateMinutes({ km, stopsBefore, express, at = new Date() }) {
    const traffic = mapsGateway.available ? trafficFactor(at) : 1;
    const h = (at.getUTCHours() + 24 - CT_OFFSET_H) % 24;
    const peak = (h >= 7 && h < 9) || (h >= 16 && h < 19);
    if (!this.model) return (km / 55) * 60 * traffic + stopsBefore * 8;
    return Math.max(2, dot(this.model.weights, features({ km, traffic, stopsBefore, express, peak })));
  }

  /** FR 10.1 Predict ETA + FR 10.2 Classify Risk for one shipment. */
  async predict(shipmentId) {
    if (!this.model) await this.train();
    const s = await this.shipments.findRaw(shipmentId);
    if (!s) return null;
    if (['delivered', 'failed', 'cancelled'].includes(s.status)) return { status: s.status, eta: s.delivered_at, final: true };
    const now = new Date();
    let start = { lat: s.origin_lat, lng: s.origin_lng }, departAt = new Date(Math.max(now, dayStartUtc(s)));
    let path = [];
    if (s.route_id) {
      const stops = await db.query(
        `SELECT rs.seq, rs.status, sh.id, sh.lat, sh.lng FROM route_stops rs JOIN shipments sh ON sh.id = rs.shipment_id
         WHERE rs.route_id = $1 ORDER BY rs.seq`, [s.route_id]);
      const mine = stops.find((x) => x.id === s.id);
      path = stops.filter((x) => x.status === 'pending' && (!mine || x.seq <= mine.seq));
      if (['dispatched', 'in_transit'].includes(s.status)) {
        const loc = await db.one('SELECT lat, lng FROM driver_locations WHERE route_id = $1 ORDER BY created_at DESC LIMIT 1', [s.route_id]);
        if (loc) start = loc;
        departAt = now;
      }
    }
    if (!path.length || path[path.length - 1].id !== s.id) path.push({ id: s.id, lat: s.lat, lng: s.lng });
    let km = 0, prev = start;
    for (const p of path) { km += haversineKm([prev.lat, prev.lng], [p.lat, p.lng]) * 1.3; prev = p; }
    const stopsBefore = path.length - 1;
    const minutes = this.estimateMinutes({ km, stopsBefore, express: s.service_level === 'express', at: departAt });
    // A vehicle that arrives early waits for the delivery window to open.
    const eta = new Date(Math.max(departAt.getTime() + minutes * 60_000, windowStartUtc(s).getTime()));
    const sigma = Math.max(6, this.model?.rmse || 12);
    const mae = this.model?.mae || 10;
    const slackMin = (windowEndUtc(s) - eta) / 60_000;
    const probability = +phi(-slackMin / sigma).toFixed(3);
    const risk = probability > RISK_THRESHOLD ? 'at_risk' : 'on_schedule';
    return {
      eta: eta.toISOString(), minutes: Math.round(minutes), km: +km.toFixed(1), stopsBefore,
      probability, risk, windowEnd: windowEndUtc(s).toISOString(),
      range: { from: new Date(eta.getTime() - mae * 60_000).toISOString(), to: new Date(eta.getTime() + mae * 60_000).toISOString() },
      liveTraffic: mapsGateway.available,
    };
  }

  /** Runs every 2 minutes: re-predicts active shipments and raises alerts (FR 10.3). */
  async evaluateAll() {
    const active = await this.shipments.findMany({ status: 'active', limit: 1000 });
    let flagged = 0;
    for (const s of active) {
      const p = await this.predict(s.id);
      if (!p || p.final) continue;
      await this.shipments.setPrediction(s.id, { eta: p.eta, probability: p.probability, risk: p.risk });
      if (p.risk === 'at_risk' && s.risk !== 'at_risk') {
        flagged += 1;
        events.publish('shipment.at_risk', { shipment: { ...s, predicted_eta: p.eta }, probability: p.probability });
        await this.alertRisk(s, p);
      }
    }
    return { evaluated: active.length, newlyAtRisk: flagged };
  }

  /** FR 10.3 Alert Risk – driver and administrator. */
  async alertRisk(s, p) {
    const msg = `${s.tracking_no} to ${s.city}: ${Math.round(p.probability * 100)}% chance of missing the ${String(s.window_end).slice(0, 5)} window (ETA ${new Date(p.eta).toLocaleTimeString('en-US', { timeZone: 'America/Chicago', hour: '2-digit', minute: '2-digit' })}).`;
    if (await this.settings.isRuleEnabled('shipment.at_risk', 'notify_admin'))
      await this.notifier.notifyRole('administrator', 'shipment.delay_risk', 'Delivery at risk of delay', msg, { link: `/admin/shipments/${s.id}`, channels: ['in_app'] });
    if (s.route_id) {
      const d = await db.one('SELECT d.user_id FROM route_plans rp JOIN drivers d ON d.id = rp.driver_id WHERE rp.id = $1', [s.route_id]);
      if (d) await this.notifier.notify(d.user_id, 'shipment.delay_risk', 'Stop at risk of delay', msg, { link: '/driver', channels: ['in_app', 'push'] });
    }
  }
}

export function initPrediction(app) {
  const manager = new PredictionManager({
    shipments: require_('IShipment'), notifier: require_('INotification'), settings: require_('ISettingsController'),
  });
  provide('IPrediction', manager);

  // A new GPS fix re-predicts ETAs, at most once every 20 s per route.
  const lastRun = new Map();
  events.subscribe('location.updated', async ({ routeId }) => {
    if (Date.now() - (lastRun.get(routeId) || 0) < 20_000) return;
    lastRun.set(routeId, Date.now());
    await manager.evaluateAll();
  });
  // FR 10.2 / 7.2: re-predict every 2 minutes (the model trains itself on first use).
  every('prediction.evaluate', 120_000, () => manager.evaluateAll(), { firstRunMs: 1500 });

  const r = Router();
  r.use(serviceMetrics('S8 Prediction'), requireAuth);
  r.get('/model', requireRole(ADMIN), h(async (_req, res) => res.json(manager.model || (await manager.train()))));
  r.post('/train', requireRole(ADMIN), h(async (_req, res) => res.json(await manager.train())));
  r.post('/run', requireRole(ADMIN), h(async (_req, res) => res.json(await manager.evaluateAll())));
  r.get('/shipments/:id', requireRole(ADMIN, DRIVER), h(async (req, res) => {
    const p = await manager.predict(Number(req.params.id));
    if (!p) throw notFound('Shipment not found');
    res.json(p);
  }));
  r.get('/at-risk', requireRole(ADMIN), h(async (_req, res) => res.json(await require_('IShipment').findMany({ status: 'active', risk: 'at_risk' }))));
  app.use('/api/predictions', r);
}
