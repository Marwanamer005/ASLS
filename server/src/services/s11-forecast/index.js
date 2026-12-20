// S11 Forecast service (FR14 Manage Demand Forecasts – AI).
// Provides: IForecast   Requires: none
//
// Model: trend + weekly seasonality, fitted on the daily sales history
// (90+ days). For each SKU and warehouse:
//   level/trend  – least-squares line on the last 56 days
//   seasonality  – weekday index = mean(weekday) / overall mean
//   forecast(d)  = max(0, (a + b·t) · season[weekday])
// Confidence comes from the in-sample error (coefficient of variation).
// Accuracy (FR 14.4) is a back-test: train without the last 14 days, predict
// them, and report MAPE against the actual demand (NFR5 target ≤ 25%).
import { Router } from 'express';
import { provide } from '../../core/container.js';
import { db } from '../../core/db.js';
import { h, serviceMetrics, badRequest } from '../../core/http.js';
import { requireAuth, requireRole, STAFF } from '../../core/auth.js';

const DAY = 86_400_000;
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

function fit(series) {
  // series: [{ day: 'YYYY-MM-DD', qty }], ordered by day
  const recent = series.slice(-56);
  const n = recent.length;
  if (!n) return null;
  const xs = recent.map((_, i) => i), ys = recent.map((s) => s.qty);
  const mx = xs.reduce((a, b) => a + b, 0) / n, my = ys.reduce((a, b) => a + b, 0) / n;
  let num = 0, den = 0;
  for (let i = 0; i < n; i++) { num += (xs[i] - mx) * (ys[i] - my); den += (xs[i] - mx) ** 2; }
  const b = den ? num / den : 0, a = my - b * mx;
  const overall = series.reduce((s, r) => s + r.qty, 0) / series.length || 1;
  const season = Array(7).fill(0), counts = Array(7).fill(0);
  for (const r of series) { const d = new Date(r.day + 'T12:00:00Z').getUTCDay(); season[d] += r.qty; counts[d] += 1; }
  for (let d = 0; d < 7; d++) season[d] = counts[d] ? season[d] / counts[d] / overall : 1;
  // in-sample residuals
  let sq = 0;
  recent.forEach((r, i) => {
    const pred = Math.max(0, (a + b * i) * season[new Date(r.day + 'T12:00:00Z').getUTCDay()]);
    sq += (r.qty - pred) ** 2;
  });
  const rmse = Math.sqrt(sq / n);
  return { a, b, season, n, my, rmse, lastDay: series[series.length - 1].day };
}

function predict(model, days) {
  const start = new Date(model.lastDay + 'T12:00:00Z').getTime();
  const out = [];
  for (let k = 1; k <= days; k++) {
    const date = new Date(start + k * DAY);
    const t = model.n - 1 + k;
    const qty = Math.max(0, (model.a + model.b * t) * model.season[date.getUTCDay()]);
    out.push({ day: date.toISOString().slice(0, 10), qty: +qty.toFixed(1) });
  }
  return out;
}

function mape(actual, predicted) {
  let s = 0, n = 0;
  actual.forEach((a, i) => { if (a.qty > 0) { s += Math.abs(a.qty - predicted[i].qty) / a.qty; n += 1; } });
  return n ? (s / n) * 100 : 0;
}

export class ForecastManager {                       // implements IForecast
  async history(sku, warehouseId) {
    return db.query('SELECT day, qty FROM sales_history WHERE sku = $1 AND warehouse_id = $2 ORDER BY day', [sku, warehouseId]);
  }

  /** forecast(sku, warehouseId, days) → Forecast (not saved – used by replenishment). */
  async forecast(sku, warehouseId, days = 30) {
    const series = await this.history(sku, warehouseId);
    if (series.length < 14) return { sku, warehouseId, days, total: 0, daily: [], confidence: 0, factors: [], history: series, mape: null };
    const model = fit(series);
    const daily = predict(model, days);
    const total = daily.reduce((s, d) => s + d.qty, 0);
    const cv = model.my ? model.rmse / model.my : 1;
    const confidence = Math.max(5, Math.min(98, 100 - cv * 60));
    // back-test for accuracy
    const train = series.slice(0, -14), test = series.slice(-14);
    const backModel = fit(train);
    const backPred = predict(backModel, 14);
    const err = mape(test, backPred);
    return {
      sku, warehouseId, days, total: +total.toFixed(1), daily,
      confidence: +confidence.toFixed(1),
      confidenceBand: +(model.rmse * 1.28).toFixed(1),     // ±80% band per day
      factors: this.factors(model, series),
      history: series.slice(-60),
      mape: +err.toFixed(1),
      accuracy: { mape: +err.toFixed(1), accuracyPct: +(100 - err).toFixed(1), test: test.map((t, i) => ({ day: t.day, actual: t.qty, predicted: backPred[i].qty })) },
    };
  }

  /** FR 14.3 – main factors behind the forecast, largest impact first. */
  factors(model, series) {
    const weeklyTrendPct = model.my ? (model.b * 7 / model.my) * 100 : 0;
    const peak = model.season.indexOf(Math.max(...model.season));
    const low = model.season.indexOf(Math.min(...model.season));
    const last7 = series.slice(-7).reduce((s, r) => s + r.qty, 0) / 7;
    const last28 = series.slice(-28).reduce((s, r) => s + r.qty, 0) / 28;
    const momentum = last28 ? ((last7 - last28) / last28) * 100 : 0;
    const list = [
      { factor: 'Trend', impact: +weeklyTrendPct.toFixed(1), text: `Demand is ${weeklyTrendPct >= 0 ? 'rising' : 'falling'} about ${Math.abs(weeklyTrendPct).toFixed(1)}% per week over the last 8 weeks.` },
      { factor: 'Weekly seasonality', impact: +((model.season[peak] - 1) * 100).toFixed(1), text: `${WEEKDAYS[peak]} is the busiest day (+${((model.season[peak] - 1) * 100).toFixed(0)}%), ${WEEKDAYS[low]} the quietest (${((model.season[low] - 1) * 100).toFixed(0)}%).` },
      { factor: 'Recent momentum', impact: +momentum.toFixed(1), text: `The last 7 days are ${momentum >= 0 ? 'above' : 'below'} the 28-day average by ${Math.abs(momentum).toFixed(0)}%.` },
    ];
    return list.sort((a, b) => Math.abs(b.impact) - Math.abs(a.impact));
  }

  /** FR 14.1 – generate and store a forecast for a selectable horizon. */
  async generate(sku, warehouseId, days) {
    if (![7, 14, 30].includes(Number(days))) throw badRequest('Horizon must be 7, 14 or 30 days');
    const f = await this.forecast(sku, warehouseId, Number(days));
    const id = await db.insert(
      `INSERT INTO forecasts (sku, warehouse_id, horizon_days, total, daily, confidence, factors, mape)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [sku, warehouseId, days, f.total, JSON.stringify(f.daily), f.confidence, JSON.stringify(f.factors), f.mape]);
    const row = await db.one('SELECT id, created_at FROM forecasts WHERE id = $1', [id]);
    return { ...f, id: row.id, createdAt: row.created_at };
  }

  /** FR 14.4 – accuracy summary across every SKU of a warehouse. */
  async accuracyReport(warehouseId) {
    const skus = await db.query('SELECT DISTINCT sku FROM sales_history WHERE warehouse_id = $1 ORDER BY sku', [warehouseId]);
    const rows = [];
    for (const { sku } of skus) {
      const f = await this.forecast(sku, warehouseId, 7);
      rows.push({ sku, mape: f.mape, accuracyPct: f.accuracy?.accuracyPct, confidence: f.confidence });
    }
    const avg = rows.length ? rows.reduce((s, r) => s + r.mape, 0) / rows.length : 0;
    return { warehouseId, averageMape: +avg.toFixed(1), meetsTarget: avg <= 25, skus: rows };
  }
}

export function initForecast(app) {
  const manager = new ForecastManager();
  provide('IForecast', manager);

  const r = Router();
  r.use(serviceMetrics('S11 Forecast'), requireAuth, requireRole(...STAFF));
  r.get('/', h(async (req, res) => {
    const wh = Number(req.query.warehouseId) || req.user.warehouseId || 1;
    res.json(await manager.generate(req.query.sku, wh, Number(req.query.days) || 14));
  }));
  r.get('/accuracy', h(async (req, res) => res.json(await manager.accuracyReport(Number(req.query.warehouseId) || req.user.warehouseId || 1))));
  r.get('/recent', h(async (req, res) => res.json(await db.query(
    `SELECT f.id, f.sku, p.name, f.warehouse_id, f.horizon_days, f.total, f.confidence, f.mape, f.created_at
     FROM forecasts f JOIN products p ON p.sku = f.sku ORDER BY f.created_at DESC LIMIT 20`))));
  app.use('/api/forecast', r);
}
