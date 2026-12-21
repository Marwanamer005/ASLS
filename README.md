# ASLS – AI Smart Logistics Platform

**▶ [Watch the demo video](https://drive.google.com/file/d/1gfSmD1mKx-wreQ9Ei7Q0iaipVtMEFpXa/view?usp=sharing)** (Google Drive) · or download the [MP4 from this repo](docs/ASLS%20Demo.mp4) (23 MB)

An intelligent logistics platform for delivery planning, fleet management, inventory and shipment tracking, built for **CSE251 Software Engineering** (Alamein International University). It implements the requirements, use cases, architecture (Levels 0–3), class diagrams after SOLID, DFDs and sequence diagrams from our project proposal.

**Live demo:** [asls-ns7a.onrender.com](https://asls-ns7a.onrender.com/sign-in) – sign in with any of the [demo accounts](#demo-accounts-password-demo1234) below. (Free Render instance: the first load after a quiet period can take up to a minute.)

## Team

| ID | Name | Owns (subsystems) | Branch |
|---|---|---|---|
| 24100390 | Arsany Ehab Alfy Khalaf Mansour | S4 Shipment, S5 Tracking, S6 Notification (FR5–FR8) | `arsany` |
| 24100142 | Omar Mustafa Yousry Elnainay | S1 Identity, S2 Analytics, S3 Settings (FR1–FR4) | `omar` |
| 24100506 | Anas Abdelmoneim Khamis Mohamed Radwan | S7 Routing, S8 Prediction, S9 Fleet (FR9–FR12) | `anas` |
| 23101901 | Marwan Mohamed Mostafa Amer | S10 Inventory, S11 Forecast, S12 Warehouse (FR13–FR16) | `marwan` |

## What it does

Four user types, each with their own pages:

| User | Pages |
|---|---|
| **Customer** | Dashboard · My shipments · Create shipment (address check, stock check, price) · Live tracking with AI ETA and delay risk · Delivery history with proof of delivery · Support requests · Delivery & notification preferences |
| **Driver** (mobile) | Today's optimized route with map · Start route · GPS sharing (device or simulated) · Arrive / deliver / fail stops · Signature or photo proof |
| **Warehouse manager** | Fulfilment queues (pick → pack → ready → dispatch) · Dock schedule · Outbound readiness · Inventory (receipts, adjustments, movement ledger, low-stock alerts) · AI demand forecasting · Replenishment recommendations · Transfer orders |
| **Administrator** | Operations overview · Shipments · AI route planning (optimize → compare → approve, re-optimize) · Fleet & drivers · Analytics (KPIs, CSV/PDF export, scheduled reports) · Users, roles & audit log · API keys & webhooks · System health · Settings & automation rules · Support inbox |

Anyone can also look up a shipment at `/track` with its tracking number.

### AI features
- **Route optimization (FR9)** – nearest-neighbour + 2-opt + or-opt search over a travel-time matrix with delivery-window penalties; 50 stops in well under 10 s (NFR5).
- **Delivery-time prediction (FR10)** – multiple linear regression trained on 1,600 historical deliveries; MAE ≈ 5 min on held-out data (target ≤ 15). Delay probability = Φ((ETA − window end)/σ); "at risk" above 70%.
- **Demand forecasting (FR14)** – trend + weekly seasonality per SKU on 120 days of sales, with confidence band, driving factors and back-tested MAPE ≈ 12% (target ≤ 25%).
- **Replenishment (FR16)** – reorder quantity from the forecast with a swappable `ReorderPolicy` (safety stock or min/max).

## Tech stack
- **Frontend:** React 18 + Vite, React Router, Leaflet maps, Recharts
- **Backend:** Node.js 22 + Express 5, split into the 12 services of our Level 1 diagram (`server/src/services/s01…s12`)
- **Database:** MySQL 8.0 via `mysql2` (raw SQL through the Repository pattern – `IIdentityDB`, `IShipmentDB`, `IRouteDB`, `IInventoryDB`)
- **Auth:** bcrypt password hashes, JWT + server-side sessions with 15-minute idle timeout, role-based access on every endpoint
- **DevOps:** Docker, docker-compose, GitHub Actions CI, Render (app) + Aiven for MySQL (database)

## Run it locally

Prerequisites: **Node.js 20+** and **MySQL 8.0+** (or Docker).

### Option A – Docker (easiest)
```bash
docker compose up --build
# open http://localhost:4000
```

### Option B – Node + local MySQL
1. Install **MySQL 8** (Windows: *MySQL Installer* → MySQL Server + MySQL Workbench).
2. Create the database and a user (MySQL Workbench → new query tab, or the `mysql` command line as root):
   ```sql
   CREATE DATABASE asls;
   CREATE USER 'asls'@'localhost' IDENTIFIED BY 'asls';
   GRANT ALL PRIVILEGES ON asls.* TO 'asls'@'localhost';
   ```
3. Install, create the tables and run:
```bash
cp .env.example server/.env        # holds DATABASE_URL=mysql://asls:asls@localhost:3306/asls
npm run install:all
npm run db:reset                   # creates the tables and the demo data
npm run dev:server                 # API on http://localhost:4000
npm run dev:client                 # in a second terminal – app on http://localhost:5173
```
Already have MySQL with your own root password? Put it in `server/.env` instead: `DATABASE_URL=mysql://root:YOURPASS@localhost:3306/asls`.

For a production-style single server: `npm run build && npm start` → http://localhost:4000.

### Demo accounts (password `Demo@1234`)
| Role | Email |
|---|---|
| Administrator | `admin@asls.demo` |
| Warehouse manager (Austin) | `warehouse@asls.demo` |
| Driver | `driver@asls.demo` |
| Customer | `customer@asls.demo` |

More: `omar@asls.demo` (admin), `dallas.wh@asls.demo`, `sa.wh@asls.demo`, `casey@asls.demo`, `alex.m@asls.demo`, `cedar@asls.demo`, `atlas@asls.demo`…

The demo data is synthetic (as the proposal says): 3 Texas warehouses, 12 SKUs, 120 days of sales, 30 days of delivered shipments and today's live operation. Today's delivery windows start from the current hour, so **before recording the demo** press *System health → Reset demo data* (or run `npm run db:reset`).

### Tests
```bash
npm run db:reset && npm start     # terminal 1
npm test                          # terminal 2 – 17 integration tests through the real API + database
```

## Project structure
```
client/                  React frontend
  src/pages/customer|driver|warehouse|admin|auth|shared
  src/components         layout, map, tables, UI kit
server/
  db/schema.sql          MySQL schema (tables grouped by owning service)
  db/seed.js             synthetic demo data
  src/core               container (dependency inversion), event bus (Observer), RBAC, HTTP helpers
  src/gateways           Maps Gateway, Messaging Gateway («external» systems)
  src/services/s01-identity … s12-warehouse   one folder per subsystem
  test/api.test.js       integration tests
docs/                    architecture map, deployment guide, demo video script
```
