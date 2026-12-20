// ASLS – AI Smart Logistics Platform · API server
// Wires the 12 services of the Level 1 container diagram into one Express app.
// Each service registers its provided interfaces in the container and mounts
// its own router under /api/<service>.
import './core/env.js';
import express from 'express';
import helmet from 'helmet';
import compression from 'compression';
import morgan from 'morgan';
import cors from 'cors';
import path from 'node:path';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { errorHandler } from './core/http.js';
import { db } from './core/db.js';
import { ensureDatabase } from '../db/setup.js';

import { initNotification } from './services/s06-notification/index.js';
import { initSettings } from './services/s03-settings/index.js';
import { initIdentity } from './services/s01-identity/index.js';
import { initForecast } from './services/s11-forecast/index.js';
import { initInventory } from './services/s10-inventory/index.js';
import { initShipment } from './services/s04-shipment/index.js';
import { initTracking } from './services/s05-tracking/index.js';
import { initPrediction } from './services/s08-prediction/index.js';
import { initFleet } from './services/s09-fleet/index.js';
import { initRouting } from './services/s07-routing/index.js';
import { initWarehouse } from './services/s12-warehouse/index.js';
import { initAnalytics } from './services/s02-analytics/index.js';
import { require_ } from './core/container.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT || 4000);

async function main() {
  await ensureDatabase();            // creates tables + demo data on an empty database

  const app = express();
  app.set('trust proxy', 1);
  app.use(helmet({ contentSecurityPolicy: false, crossOriginEmbedderPolicy: false }));
  app.use(compression());
  app.use(cors({ origin: process.env.CORS_ORIGIN?.split(',') || true }));
  app.use(express.json({ limit: '4mb' }));
  if (process.env.NODE_ENV !== 'test') app.use(morgan('dev', { skip: (req) => !req.path.startsWith('/api') }));

  app.get('/api/health', async (_req, res) => {
    try { await db.query('SELECT 1'); res.json({ ok: true, service: 'asls', time: new Date().toISOString() }); }
    catch { res.status(503).json({ ok: false }); }
  });

  // Order does not matter for wiring (interfaces resolve lazily) but follows the diagram.
  initNotification(app);   // S6
  initSettings(app);       // S3
  initIdentity(app);       // S1
  initForecast(app);       // S11
  initInventory(app);      // S10
  initShipment(app);       // S4
  initTracking(app);       // S5
  initPrediction(app);     // S8
  initFleet(app);          // S9
  initRouting(app);        // S7
  initWarehouse(app);      // S12
  initAnalytics(app);      // S2

  app.use('/api', (_req, res) => res.status(404).json({ error: 'Unknown API route' }));

  // Serve the built React frontend (single deploy on Render).
  const dist = path.resolve(__dirname, '../../client/dist');
  if (fs.existsSync(dist)) {
    app.use(express.static(dist, { maxAge: '1h', index: false }));
    app.use((req, res, next) => (req.method === 'GET' ? res.sendFile(path.join(dist, 'index.html')) : next()));
  }
  app.use(errorHandler);

  app.listen(PORT, () => console.log(`ASLS API listening on http://localhost:${PORT}`));

  // First run: generate replenishment recommendations from the forecasts.
  setTimeout(async () => {
    try {
      const { n } = await db.one('SELECT COUNT(*) AS n FROM recommendations');
      if (n === 0) {
        const rep = require_('IReplenishmentController');
        for (const w of await db.query('SELECT id FROM warehouses')) await rep.refresh(w.id);
        console.log('[startup] replenishment recommendations generated');
      }
    } catch (e) { console.error('[startup]', e.message); }
  }, 5000);
}

main().catch((err) => { console.error(err); process.exit(1); });
