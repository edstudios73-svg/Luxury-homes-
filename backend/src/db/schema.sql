-- Aurelia Residence database schema (SQLite).
-- Money is stored as integer pesewas (1 GHS = 100 pesewas).
-- Dates are ISO 'YYYY-MM-DD'; timestamps are UTC 'YYYY-MM-DD HH:MM:SS' (Ghana is UTC+0, no DST).
-- Stays use half-open ranges: [check_in, check_out).

PRAGMA foreign_keys = ON;

CREATE TABLE IF NOT EXISTS schema_migrations (
  version INTEGER PRIMARY KEY,
  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------------------------------------------------------------- Accounts
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY,
  email TEXT NOT NULL UNIQUE COLLATE NOCASE,
  password_hash TEXT NOT NULL,
  full_name TEXT NOT NULL,
  phone TEXT,
  role TEXT NOT NULL DEFAULT 'customer' CHECK (role IN ('customer', 'staff', 'admin')),
  status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended')),
  email_verified_at TEXT,
  last_login_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS staff_permissions (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  permission TEXT NOT NULL,
  PRIMARY KEY (user_id, permission)
);

CREATE TABLE IF NOT EXISTS sessions (
  id TEXT PRIMARY KEY,               -- sha256 of the session token; the raw token only lives in the cookie
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ip TEXT,
  user_agent TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS auth_tokens (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose TEXT NOT NULL CHECK (purpose IN ('verify_email', 'reset_password')),
  token_hash TEXT NOT NULL UNIQUE,
  expires_at TEXT NOT NULL,
  used_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- -------------------------------------------------------------- Inventory
CREATE TABLE IF NOT EXISTS properties (
  id INTEGER PRIMARY KEY,
  slug TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  category TEXT NOT NULL CHECK (category IN ('luxury_apartment', 'serviced_apartment', 'modern_house', 'luxury_home')),
  summary TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  city TEXT NOT NULL,
  area TEXT NOT NULL,                       -- neighbourhood
  region TEXT NOT NULL DEFAULT '',
  address_line TEXT NOT NULL DEFAULT '',     -- shared with guests only after confirmation
  latitude REAL,
  longitude REAL,
  bedrooms INTEGER NOT NULL CHECK (bedrooms >= 0),
  bathrooms INTEGER NOT NULL CHECK (bathrooms >= 0),
  living_areas INTEGER NOT NULL DEFAULT 1 CHECK (living_areas >= 0),
  max_guests INTEGER NOT NULL CHECK (max_guests >= 1),
  nightly_rate INTEGER NOT NULL CHECK (nightly_rate > 0),
  weekly_rate INTEGER CHECK (weekly_rate IS NULL OR weekly_rate > 0),   -- total for 7 nights
  monthly_rate INTEGER CHECK (monthly_rate IS NULL OR monthly_rate > 0), -- total for 30 nights
  house_rules TEXT NOT NULL DEFAULT '',      -- one rule per line
  check_in_time TEXT NOT NULL DEFAULT '14:00',
  check_out_time TEXT NOT NULL DEFAULT '11:00',
  status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'unpublished', 'archived')),
  featured INTEGER NOT NULL DEFAULT 0,
  is_demo INTEGER NOT NULL DEFAULT 0,
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_properties_status ON properties(status);
CREATE INDEX IF NOT EXISTS idx_properties_area ON properties(city, area);

CREATE TABLE IF NOT EXISTS property_images (
  id INTEGER PRIMARY KEY,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  url TEXT NOT NULL,
  alt TEXT NOT NULL DEFAULT '',
  sort_order INTEGER NOT NULL DEFAULT 0,
  is_cover INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_images_property ON property_images(property_id, sort_order);

CREATE TABLE IF NOT EXISTS amenities (
  id INTEGER PRIMARY KEY,
  code TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  icon TEXT NOT NULL DEFAULT 'check'
);

CREATE TABLE IF NOT EXISTS property_amenities (
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  amenity_id INTEGER NOT NULL REFERENCES amenities(id) ON DELETE CASCADE,
  PRIMARY KEY (property_id, amenity_id)
);

CREATE TABLE IF NOT EXISTS property_fees (
  id INTEGER PRIMARY KEY,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  label TEXT NOT NULL,
  amount INTEGER NOT NULL CHECK (amount >= 0),
  charge_type TEXT NOT NULL CHECK (charge_type IN ('per_stay', 'per_night', 'per_guest'))
);

-- Dates closed by administrators (maintenance, owner use, ...). [start_date, end_date)
CREATE TABLE IF NOT EXISTS availability_blocks (
  id INTEGER PRIMARY KEY,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  start_date TEXT NOT NULL,
  end_date TEXT NOT NULL,
  reason TEXT NOT NULL DEFAULT '',
  created_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (end_date > start_date)
);
CREATE INDEX IF NOT EXISTS idx_blocks_property ON availability_blocks(property_id, start_date, end_date);

-- --------------------------------------------------------------- Bookings
CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY,
  reference TEXT NOT NULL UNIQUE,
  user_id INTEGER NOT NULL REFERENCES users(id),
  property_id INTEGER NOT NULL REFERENCES properties(id),
  check_in TEXT NOT NULL,
  check_out TEXT NOT NULL,
  nights INTEGER NOT NULL CHECK (nights BETWEEN 1 AND 30),
  guests INTEGER NOT NULL CHECK (guests >= 1),
  guest_name TEXT NOT NULL,
  guest_email TEXT NOT NULL,
  guest_phone TEXT NOT NULL,
  special_requests TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('pending_payment', 'payment_processing', 'confirmed', 'expired', 'cancelled', 'completed')),
  currency TEXT NOT NULL DEFAULT 'GHS',
  subtotal INTEGER NOT NULL,
  fees_total INTEGER NOT NULL DEFAULT 0,
  total_amount INTEGER NOT NULL,
  price_breakdown TEXT NOT NULL,             -- JSON snapshot of the quote at booking time
  hold_expires_at TEXT NOT NULL,
  confirmed_at TEXT,
  cancelled_at TEXT,
  cancelled_by INTEGER REFERENCES users(id),
  cancellation_reason TEXT,
  expired_at TEXT,
  completed_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now')),
  CHECK (check_out > check_in)
);
CREATE INDEX IF NOT EXISTS idx_bookings_property_dates ON bookings(property_id, check_in, check_out);
CREATE INDEX IF NOT EXISTS idx_bookings_user ON bookings(user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_bookings_status ON bookings(status, hold_expires_at);

-- Database-level double-booking protection.
-- A booking "occupies" its dates when it is confirmed, or while its payment hold is still valid
-- (pending_payment until hold_expires_at; payment_processing until hold_expires_at + 15 minutes grace,
-- which must match config.rules.processingGraceMinutes). Admin availability blocks also occupy dates.
CREATE TRIGGER IF NOT EXISTS bookings_prevent_overlap_insert
BEFORE INSERT ON bookings
WHEN NEW.status IN ('pending_payment', 'payment_processing', 'confirmed')
BEGIN
  SELECT RAISE(ABORT, 'BOOKING_CONFLICT')
  WHERE EXISTS (
    SELECT 1 FROM bookings b
    WHERE b.property_id = NEW.property_id
      AND b.check_in < NEW.check_out AND b.check_out > NEW.check_in
      AND (
        b.status = 'confirmed'
        OR (b.status = 'pending_payment' AND b.hold_expires_at > datetime('now'))
        OR (b.status = 'payment_processing' AND datetime(b.hold_expires_at, '+15 minutes') > datetime('now'))
      )
  ) OR EXISTS (
    SELECT 1 FROM availability_blocks a
    WHERE a.property_id = NEW.property_id
      AND a.start_date < NEW.check_out AND a.end_date > NEW.check_in
  );
END;

CREATE TRIGGER IF NOT EXISTS bookings_prevent_overlap_update
BEFORE UPDATE OF status, check_in, check_out, property_id ON bookings
WHEN NEW.status IN ('pending_payment', 'payment_processing', 'confirmed')
  AND (OLD.status NOT IN ('pending_payment', 'payment_processing', 'confirmed')
       OR NEW.check_in <> OLD.check_in OR NEW.check_out <> OLD.check_out OR NEW.property_id <> OLD.property_id)
BEGIN
  SELECT RAISE(ABORT, 'BOOKING_CONFLICT')
  WHERE EXISTS (
    SELECT 1 FROM bookings b
    WHERE b.id <> NEW.id
      AND b.property_id = NEW.property_id
      AND b.check_in < NEW.check_out AND b.check_out > NEW.check_in
      AND (
        b.status = 'confirmed'
        OR (b.status = 'pending_payment' AND b.hold_expires_at > datetime('now'))
        OR (b.status = 'payment_processing' AND datetime(b.hold_expires_at, '+15 minutes') > datetime('now'))
      )
  ) OR EXISTS (
    SELECT 1 FROM availability_blocks a
    WHERE a.property_id = NEW.property_id
      AND a.start_date < NEW.check_out AND a.end_date > NEW.check_in
  );
END;

-- --------------------------------------------------------------- Payments
CREATE TABLE IF NOT EXISTS payments (
  id INTEGER PRIMARY KEY,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  provider TEXT NOT NULL,
  reference TEXT NOT NULL UNIQUE,            -- our transaction reference sent to the gateway
  provider_transaction_id TEXT,
  amount INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'GHS',
  channel TEXT,
  status TEXT NOT NULL DEFAULT 'initialized'
    CHECK (status IN ('initialized', 'pending', 'success', 'failed', 'abandoned', 'refunded', 'partially_refunded')),
  amount_refunded INTEGER NOT NULL DEFAULT 0,
  gateway_response TEXT,
  verified_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_payments_booking ON payments(booking_id);

CREATE TABLE IF NOT EXISTS refunds (
  id INTEGER PRIMARY KEY,
  booking_id INTEGER NOT NULL REFERENCES bookings(id),
  payment_id INTEGER NOT NULL REFERENCES payments(id),
  amount INTEGER NOT NULL CHECK (amount > 0),
  reason TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'requested' CHECK (status IN ('requested', 'processing', 'completed', 'failed', 'rejected')),
  provider_refund_id TEXT,
  notes TEXT NOT NULL DEFAULT '',
  requested_by INTEGER REFERENCES users(id),
  processed_by INTEGER REFERENCES users(id),
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  processed_at TEXT
);

-- Webhook log, used for idempotency and auditing.
CREATE TABLE IF NOT EXISTS payment_events (
  id INTEGER PRIMARY KEY,
  provider TEXT NOT NULL,
  event_type TEXT NOT NULL,
  reference TEXT,
  payload TEXT NOT NULL,
  signature_valid INTEGER NOT NULL,
  received_at TEXT NOT NULL DEFAULT (datetime('now')),
  processed_at TEXT,
  error TEXT
);

-- Used only by the development payment sandbox (refused in production).
CREATE TABLE IF NOT EXISTS sandbox_transactions (
  reference TEXT PRIMARY KEY,
  amount INTEGER NOT NULL,
  outcome TEXT NOT NULL DEFAULT 'pending' CHECK (outcome IN ('pending', 'success', 'failed')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

-- ---------------------------------------------------------------- Content
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY,
  booking_id INTEGER NOT NULL UNIQUE REFERENCES bookings(id),
  user_id INTEGER NOT NULL REFERENCES users(id),
  property_id INTEGER NOT NULL REFERENCES properties(id),
  rating INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5),
  comment TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  featured INTEGER NOT NULL DEFAULT 0,        -- approved + featured reviews appear as homepage testimonials
  moderated_by INTEGER REFERENCES users(id),
  moderated_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS saved_properties (
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  property_id INTEGER NOT NULL REFERENCES properties(id) ON DELETE CASCADE,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (user_id, property_id)
);

CREATE TABLE IF NOT EXISTS notifications (
  id INTEGER PRIMARY KEY,
  user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  type TEXT NOT NULL,
  title TEXT NOT NULL,
  body TEXT NOT NULL,
  link TEXT,
  read_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_notifications_user ON notifications(user_id, created_at);

CREATE TABLE IF NOT EXISTS contact_messages (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL,
  email TEXT NOT NULL,
  phone TEXT NOT NULL DEFAULT '',
  subject TEXT NOT NULL,
  message TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'handled')),
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,                         -- JSON
  updated_by INTEGER REFERENCES users(id),
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE TABLE IF NOT EXISTS email_outbox (
  id INTEGER PRIMARY KEY,
  to_email TEXT NOT NULL,
  subject TEXT NOT NULL,
  body_text TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'sent', 'failed', 'logged')),
  error TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  sent_at TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
  id INTEGER PRIMARY KEY,
  user_id INTEGER REFERENCES users(id),
  action TEXT NOT NULL,
  entity TEXT NOT NULL,
  entity_id TEXT,
  details TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
