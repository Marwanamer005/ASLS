-- ASLS – AI Smart Logistics Platform
-- MySQL 8.0 schema (InnoDB, utf8mb4). Tables are grouped by the service (S1–S12)
-- that owns them, following the Level 1 container diagram: a service only touches
-- its own tables; other services reach that data through the owner's controller interface.
-- All DATETIME values are UTC. db/setup.js drops the old tables before running this file.
-- Reserved words used as column names (`read`, `trigger`) are written in backticks.
-- Every table has a primary key (required by Aiven for MySQL: sql_require_primary_key).

-- ───────────── S1 Identity service (IIdentityDB) ─────────────
CREATE TABLE users (
  id            INT AUTO_INCREMENT PRIMARY KEY,
  name          VARCHAR(120) NOT NULL,
  email         VARCHAR(190) NOT NULL UNIQUE,
  password_hash VARCHAR(100) NOT NULL,
  role          VARCHAR(20)  NOT NULL CHECK (role IN ('customer','driver','warehouse_manager','administrator')),
  phone         VARCHAR(40),
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  failed_count  INT NOT NULL DEFAULT 0,
  locked_until  DATETIME(3),
  warehouse_id  INT,                       -- home warehouse for warehouse managers
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
);

CREATE TABLE sessions (                     -- model: SessionToken
  id            CHAR(36) PRIMARY KEY,
  user_id       INT NOT NULL,
  role          VARCHAR(20) NOT NULL,
  created_at    DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_activity DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  ended_at      DATETIME(3),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE login_attempts (               -- model: LoginAttempt
  id         INT AUTO_INCREMENT PRIMARY KEY,
  email      VARCHAR(190) NOT NULL,
  success    BOOLEAN NOT NULL,
  ip         VARCHAR(64),
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
);

CREATE TABLE reset_tokens (                 -- model: ResetToken
  token      VARCHAR(64) PRIMARY KEY,
  user_id    INT NOT NULL,
  expires_at DATETIME(3) NOT NULL,
  used       BOOLEAN NOT NULL DEFAULT FALSE,
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE audit_log (                    -- model: AuditEntry
  id         INT AUTO_INCREMENT PRIMARY KEY,
  user_id    INT,
  user_email VARCHAR(190),
  action     VARCHAR(80) NOT NULL,
  target     TEXT,
  result     VARCHAR(20) NOT NULL DEFAULT 'success',
  ip         VARCHAR(64),
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (user_id) REFERENCES users(id),
  INDEX idx_audit_created (created_at)
);

-- ───────────── S3 Settings service (ISettings) ─────────────
CREATE TABLE settings (
  name  VARCHAR(64) PRIMARY KEY,
  value JSON NOT NULL
);

CREATE TABLE automation_rules (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  name       VARCHAR(160) NOT NULL,
  `trigger`  VARCHAR(40) NOT NULL,         -- shipment.at_risk | stock.low | shipment.failed | vehicle.service_due
  action     VARCHAR(40) NOT NULL,         -- notify_customer | notify_admin | notify_warehouse | create_recommendation
  enabled    BOOLEAN NOT NULL DEFAULT TRUE,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
);

CREATE TABLE api_keys (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  name       VARCHAR(120) NOT NULL,
  prefix     VARCHAR(16) NOT NULL,
  key_hash   CHAR(64) NOT NULL,
  created_by INT,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  last_used  DATETIME(3),
  revoked_at DATETIME(3),
  FOREIGN KEY (created_by) REFERENCES users(id),
  INDEX idx_key_hash (key_hash)
);

CREATE TABLE webhooks (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  url        VARCHAR(500) NOT NULL,
  events     JSON NOT NULL,                -- array of event names
  secret     VARCHAR(64) NOT NULL,
  active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3)
);

CREATE TABLE webhook_deliveries (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  webhook_id  INT NOT NULL,
  event       VARCHAR(60) NOT NULL,
  status_code INT,
  ok          BOOLEAN NOT NULL,
  payload     JSON,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (webhook_id) REFERENCES webhooks(id) ON DELETE CASCADE
);

-- ───────────── S10 Inventory service (IInventoryDB) ─────────────
CREATE TABLE warehouses (
  id   INT AUTO_INCREMENT PRIMARY KEY,
  code VARCHAR(16) NOT NULL UNIQUE,
  name VARCHAR(120) NOT NULL,
  city VARCHAR(80) NOT NULL,
  lat  DOUBLE NOT NULL,
  lng  DOUBLE NOT NULL
);

CREATE TABLE products (
  sku       VARCHAR(32) PRIMARY KEY,
  name      VARCHAR(120) NOT NULL,
  category  VARCHAR(60) NOT NULL,
  weight_kg DECIMAL(8,2) NOT NULL DEFAULT 1
);

CREATE TABLE stock_items (                  -- model: StockItem
  id            INT AUTO_INCREMENT PRIMARY KEY,
  sku           VARCHAR(32) NOT NULL,
  warehouse_id  INT NOT NULL,
  on_hand       INT NOT NULL DEFAULT 0 CHECK (on_hand >= 0),
  reserved      INT NOT NULL DEFAULT 0 CHECK (reserved >= 0),
  reorder_point INT NOT NULL DEFAULT 20,
  UNIQUE KEY uq_stock (sku, warehouse_id),
  FOREIGN KEY (sku) REFERENCES products(sku),
  FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
);

CREATE TABLE stock_movements (              -- model: StockMovement (FR 13.6)
  id           INT AUTO_INCREMENT PRIMARY KEY,
  sku          VARCHAR(32) NOT NULL,
  warehouse_id INT NOT NULL,
  qty          INT NOT NULL,
  type         VARCHAR(20) NOT NULL CHECK (type IN ('receipt','adjustment','dispatch','transfer_out','transfer_in')),
  reference    VARCHAR(80),
  reason       VARCHAR(255),
  user_id      INT,
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (sku) REFERENCES products(sku),
  FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
  FOREIGN KEY (user_id) REFERENCES users(id),
  INDEX idx_mv_sku (sku, warehouse_id)
);

CREATE TABLE stock_holds (                  -- model: StockHold (reservation for a shipment)
  id           INT AUTO_INCREMENT PRIMARY KEY,
  shipment_id  INT NOT NULL,
  sku          VARCHAR(32) NOT NULL,
  warehouse_id INT NOT NULL,
  qty          INT NOT NULL,
  status       VARCHAR(12) NOT NULL DEFAULT 'held' CHECK (status IN ('held','released','consumed')),
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (sku) REFERENCES products(sku),
  FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
  INDEX idx_hold_ship (shipment_id)
);

CREATE TABLE recommendations (              -- model: Recommendation (FR16)
  id              INT AUTO_INCREMENT PRIMARY KEY,
  sku             VARCHAR(32) NOT NULL,
  warehouse_id    INT NOT NULL,
  recommended_qty INT NOT NULL,
  run_out_date    DATE,
  policy          VARCHAR(20) NOT NULL,
  status          VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
  decided_by      INT,
  reason          VARCHAR(500),
  created_at      DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  decided_at      DATETIME(3),
  FOREIGN KEY (sku) REFERENCES products(sku),
  FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
  FOREIGN KEY (decided_by) REFERENCES users(id)
);

CREATE TABLE reorder_requests (
  id                INT AUTO_INCREMENT PRIMARY KEY,
  recommendation_id INT,
  sku               VARCHAR(32) NOT NULL,
  warehouse_id      INT NOT NULL,
  qty               INT NOT NULL,
  status            VARCHAR(12) NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','received')),
  created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (recommendation_id) REFERENCES recommendations(id),
  FOREIGN KEY (sku) REFERENCES products(sku),
  FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
);

CREATE TABLE transfer_orders (              -- model: TransferOrder
  id             INT AUTO_INCREMENT PRIMARY KEY,
  from_warehouse INT NOT NULL,
  to_warehouse   INT NOT NULL,
  status         VARCHAR(12) NOT NULL DEFAULT 'requested' CHECK (status IN ('requested','in_transit','received')),
  created_by     INT,
  created_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  CHECK (from_warehouse <> to_warehouse),
  FOREIGN KEY (from_warehouse) REFERENCES warehouses(id),
  FOREIGN KEY (to_warehouse) REFERENCES warehouses(id),
  FOREIGN KEY (created_by) REFERENCES users(id)
);

CREATE TABLE transfer_lines (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  transfer_id INT NOT NULL,
  sku         VARCHAR(32) NOT NULL,
  qty         INT NOT NULL CHECK (qty > 0),
  FOREIGN KEY (transfer_id) REFERENCES transfer_orders(id) ON DELETE CASCADE,
  FOREIGN KEY (sku) REFERENCES products(sku)
);

-- ───────────── S11 Forecast service ─────────────
CREATE TABLE sales_history (                -- 120 days of synthetic daily demand
  sku          VARCHAR(32) NOT NULL,
  warehouse_id INT NOT NULL,
  day          DATE NOT NULL,
  qty          INT NOT NULL,
  PRIMARY KEY (sku, warehouse_id, day),
  FOREIGN KEY (sku) REFERENCES products(sku),
  FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
);

CREATE TABLE forecasts (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  sku          VARCHAR(32) NOT NULL,
  warehouse_id INT NOT NULL,
  horizon_days INT NOT NULL,
  total        DECIMAL(10,1) NOT NULL,
  daily        JSON NOT NULL,
  confidence   DECIMAL(5,1) NOT NULL,
  factors      JSON NOT NULL,
  mape         DECIMAL(6,1),
  created_at   DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (sku) REFERENCES products(sku),
  FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
);

-- ───────────── S4 Shipment service (IShipmentDB) ─────────────
CREATE TABLE shipments (                    -- model: Shipment
  id                INT AUTO_INCREMENT PRIMARY KEY,
  tracking_no       VARCHAR(32) NOT NULL UNIQUE,
  customer_id       INT NOT NULL,
  warehouse_id      INT NOT NULL,
  sender_name       VARCHAR(120) NOT NULL,
  recipient_name    VARCHAR(120) NOT NULL,
  recipient_phone   VARCHAR(40),
  address           VARCHAR(255) NOT NULL,
  city              VARCHAR(80) NOT NULL,
  lat               DOUBLE,
  lng               DOUBLE,
  zone              VARCHAR(16),
  weight_kg         DECIMAL(8,2) NOT NULL,
  service_level     VARCHAR(10) NOT NULL CHECK (service_level IN ('standard','express')),
  window_date       DATE NOT NULL,
  window_start      TIME NOT NULL,
  window_end        TIME NOT NULL,
  instructions      VARCHAR(500),
  price             DECIMAL(10,2) NOT NULL,
  status            VARCHAR(12) NOT NULL DEFAULT 'confirmed'
                    CHECK (status IN ('confirmed','picking','packing','ready','dispatched','in_transit','delivered','failed','cancelled')),
  route_id          INT,
  predicted_eta     DATETIME(3),
  delay_probability DECIMAL(5,3),
  risk              VARCHAR(12) CHECK (risk IN ('on_schedule','at_risk')),
  created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  updated_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  delivered_at      DATETIME(3),
  FOREIGN KEY (customer_id) REFERENCES users(id),
  FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
  INDEX idx_ship_customer (customer_id),
  INDEX idx_ship_status (status),
  INDEX idx_ship_window (warehouse_id, window_date),
  INDEX idx_ship_route (route_id)
);

CREATE TABLE shipment_lines (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  shipment_id INT NOT NULL,
  sku         VARCHAR(32) NOT NULL,
  qty         INT NOT NULL CHECK (qty > 0),
  FOREIGN KEY (shipment_id) REFERENCES shipments(id) ON DELETE CASCADE,
  FOREIGN KEY (sku) REFERENCES products(sku)
);

CREATE TABLE support_tickets (              -- model: SupportTicket
  id          INT AUTO_INCREMENT PRIMARY KEY,
  customer_id INT NOT NULL,
  shipment_id INT,
  subject     VARCHAR(200) NOT NULL,
  text        TEXT NOT NULL,
  status      VARCHAR(10) NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed')),
  reply       TEXT,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (customer_id) REFERENCES users(id),
  FOREIGN KEY (shipment_id) REFERENCES shipments(id)
);

CREATE TABLE customer_prefs (
  customer_id     INT PRIMARY KEY,
  default_address VARCHAR(255),
  default_city    VARCHAR(80),
  instructions    VARCHAR(500),
  channels        JSON,                     -- NULL = defaults (set by S6 Notification)
  FOREIGN KEY (customer_id) REFERENCES users(id)
);

-- ───────────── S5 Tracking service (ITracking) ─────────────
CREATE TABLE shipment_events (
  id          INT AUTO_INCREMENT PRIMARY KEY,
  shipment_id INT NOT NULL,
  status      VARCHAR(12) NOT NULL,
  note        VARCHAR(255),
  lat         DOUBLE,
  lng         DOUBLE,
  created_at  DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (shipment_id) REFERENCES shipments(id) ON DELETE CASCADE
);

-- ───────────── S6 Notification service (INotification) ─────────────
CREATE TABLE notifications (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  user_id    INT NOT NULL,
  event      VARCHAR(60) NOT NULL,
  channel    VARCHAR(10) NOT NULL CHECK (channel IN ('email','sms','push','in_app')),
  title      VARCHAR(200) NOT NULL,
  message    TEXT NOT NULL,
  link       VARCHAR(255),
  `read`     BOOLEAN NOT NULL DEFAULT FALSE,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (user_id) REFERENCES users(id),
  INDEX idx_notif_user (user_id, `read`)
);

-- ───────────── S9 Fleet service (IFleet) ─────────────
CREATE TABLE vehicles (
  id                INT AUTO_INCREMENT PRIMARY KEY,
  plate             VARCHAR(32) NOT NULL UNIQUE,
  type              VARCHAR(40) NOT NULL,
  capacity_kg       INT NOT NULL,
  status            VARCHAR(12) NOT NULL DEFAULT 'available' CHECK (status IN ('available','on_route','maintenance','retired')),
  next_service_date DATE,
  odometer_km       INT NOT NULL DEFAULT 0,
  home_warehouse    INT,
  FOREIGN KEY (home_warehouse) REFERENCES warehouses(id)
);

CREATE TABLE drivers (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  user_id    INT NOT NULL UNIQUE,
  license_no VARCHAR(40) NOT NULL,
  status     VARCHAR(12) NOT NULL DEFAULT 'available' CHECK (status IN ('available','on_route','off_duty','retired')),
  FOREIGN KEY (user_id) REFERENCES users(id)
);

CREATE TABLE driver_locations (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  driver_id  INT NOT NULL,
  route_id   INT,
  lat        DOUBLE NOT NULL,
  lng        DOUBLE NOT NULL,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (driver_id) REFERENCES drivers(id),
  INDEX idx_loc_driver (driver_id, created_at),
  INDEX idx_loc_route (route_id, created_at)
);

CREATE TABLE proofs (
  id             INT AUTO_INCREMENT PRIMARY KEY,
  shipment_id    INT NOT NULL,
  type           VARCHAR(10) NOT NULL CHECK (type IN ('signature','photo')),
  data           MEDIUMTEXT NOT NULL,       -- image as a data URL
  recipient_name VARCHAR(120),
  created_at     DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (shipment_id) REFERENCES shipments(id)
);

-- ───────────── S7 Routing service (IRouteDB) ─────────────
CREATE TABLE route_plans (                  -- model: RoutePlan + Savings + Approval
  id                INT AUTO_INCREMENT PRIMARY KEY,
  route_date        DATE NOT NULL,
  warehouse_id      INT NOT NULL,
  vehicle_id        INT,
  driver_id         INT,
  status            VARCHAR(20) NOT NULL DEFAULT 'draft'
                    CHECK (status IN ('draft','pending_approval','approved','rejected','in_progress','completed')),
  original_km       DECIMAL(8,1),
  optimized_km      DECIMAL(8,1),
  original_min      INT,
  optimized_min     INT,
  original_cost     DECIMAL(10,2),
  optimized_cost    DECIMAL(10,2),
  late_stops        INT NOT NULL DEFAULT 0,
  used_live_traffic BOOLEAN NOT NULL DEFAULT TRUE,
  load_kg           DECIMAL(8,1) NOT NULL DEFAULT 0,
  created_by        INT,
  approved_by       INT,
  reason            VARCHAR(500),
  decided_at        DATETIME(3),
  created_at        DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (warehouse_id) REFERENCES warehouses(id),
  FOREIGN KEY (vehicle_id) REFERENCES vehicles(id),
  FOREIGN KEY (driver_id) REFERENCES drivers(id),
  FOREIGN KEY (created_by) REFERENCES users(id),
  FOREIGN KEY (approved_by) REFERENCES users(id)
);

CREATE TABLE route_stops (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  route_id     INT NOT NULL,
  shipment_id  INT NOT NULL,
  seq          INT NOT NULL,
  original_seq INT NOT NULL,
  planned_eta  DATETIME(3),
  status       VARCHAR(12) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','arrived','delivered','failed')),
  fail_reason  VARCHAR(255),
  arrived_at   DATETIME(3),
  completed_at DATETIME(3),
  FOREIGN KEY (route_id) REFERENCES route_plans(id) ON DELETE CASCADE,
  FOREIGN KEY (shipment_id) REFERENCES shipments(id)
);

CREATE TABLE reoptimize_requests (          -- model: ReoptimizeRequest
  id           INT AUTO_INCREMENT PRIMARY KEY,
  route_id     INT NOT NULL,
  reason       VARCHAR(255) NOT NULL,
  requested_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (route_id) REFERENCES route_plans(id) ON DELETE CASCADE
);

-- ───────────── S8 Prediction service ─────────────
CREATE TABLE delivery_history (             -- training data for the ETA model
  id           INT AUTO_INCREMENT PRIMARY KEY,
  distance_km  DECIMAL(8,2) NOT NULL,
  traffic      DECIMAL(4,2) NOT NULL,
  stops_before INT NOT NULL,
  express      BOOLEAN NOT NULL,
  hour         INT NOT NULL,
  actual_min   DECIMAL(8,1) NOT NULL,
  window_min   DECIMAL(8,1) NOT NULL,
  late         BOOLEAN NOT NULL,
  day          DATE NOT NULL
);

-- ───────────── S12 Warehouse service ─────────────
CREATE TABLE dock_slots (
  id           INT AUTO_INCREMENT PRIMARY KEY,
  warehouse_id INT NOT NULL,
  dock         VARCHAR(40) NOT NULL,
  direction    VARCHAR(10) NOT NULL CHECK (direction IN ('inbound','outbound')),
  carrier      VARCHAR(120) NOT NULL,
  reference    VARCHAR(80),
  starts_at    DATETIME(3) NOT NULL,
  ends_at      DATETIME(3) NOT NULL,
  status       VARCHAR(12) NOT NULL DEFAULT 'scheduled' CHECK (status IN ('scheduled','in_progress','done')),
  FOREIGN KEY (warehouse_id) REFERENCES warehouses(id)
);

-- ───────────── S2 Analytics service ─────────────
CREATE TABLE report_schedules (
  id         INT AUTO_INCREMENT PRIMARY KEY,
  report     VARCHAR(40) NOT NULL,
  frequency  VARCHAR(10) NOT NULL CHECK (frequency IN ('weekly','monthly')),
  email      VARCHAR(190) NOT NULL,
  next_run   DATETIME(3) NOT NULL,
  last_run   DATETIME(3),
  created_by INT,
  created_at DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  FOREIGN KEY (created_by) REFERENCES users(id)
);
