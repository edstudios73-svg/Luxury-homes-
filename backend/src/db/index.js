// Database access. A single synchronous SQLite connection (node:sqlite) in WAL mode.
// All multi-step writes go through `transaction()` which uses BEGIN IMMEDIATE so that
// concurrent booking attempts are serialised at the database level.
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { config } from '../config.js';

const here = path.dirname(fileURLToPath(import.meta.url));

export const DEFAULT_AMENITIES = [
  ['wifi', 'High-speed Wi-Fi', 'wifi'],
  ['air_conditioning', 'Air conditioning', 'snow'],
  ['backup_power', 'Backup power', 'bolt'],
  ['water_storage', 'Water storage', 'drop'],
  ['kitchen', 'Fully equipped kitchen', 'pan'],
  ['parking', 'Secure parking', 'car'],
  ['pool', 'Swimming pool', 'waves'],
  ['gym', 'Fitness room', 'dumbbell'],
  ['security', '24-hour security', 'shield'],
  ['housekeeping', 'Housekeeping', 'sparkle'],
  ['smart_tv', 'Smart TV', 'tv'],
  ['workspace', 'Dedicated workspace', 'desk'],
  ['washer', 'Washing machine', 'washer'],
  ['balcony', 'Balcony or terrace', 'sun'],
  ['garden', 'Private garden', 'leaf'],
  ['elevator', 'Elevator', 'elevator'],
];

// Editable in the admin dashboard. Contact details are intentionally empty until the company enters them.
export const DEFAULT_SETTINGS = {
  company_name: 'Aurelia Residence',
  contact_email: '',
  contact_phone: '',
  whatsapp_number: '',
  office_address: '',
  office_hours: '',
  social_links: { instagram: '', facebook: '', x: '', tiktok: '', linkedin: '' },
  payment_hold_minutes: 30,
  free_cancellation_hours: 72,
  late_cancellation_refund_percent: 0,
  faqs: [
    { q: 'How long can I stay?', a: 'Stays run from 1 to 30 nights. Bookings must be made at least 24 hours before check-in.' },
    { q: 'When is my booking confirmed?', a: 'Your dates are held as soon as you reserve. The booking is confirmed once your payment has been verified. Unpaid reservations are released when the payment deadline passes.' },
    { q: 'How can I pay?', a: 'You can pay with supported Mobile Money wallets or a bank card. All prices are in Ghanaian Cedis (GHS).' },
    { q: 'Can I cancel my booking?', a: 'Yes. You can cancel from your dashboard. Refund eligibility follows our cancellation policy, based on how close to check-in you cancel.' },
  ],
};

let db;

export function getDb() {
  if (!db) db = openDatabase(config.databasePath);
  return db;
}

export function openDatabase(file) {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const conn = new DatabaseSync(file);
  conn.exec('PRAGMA journal_mode = WAL;');
  conn.exec('PRAGMA foreign_keys = ON;');
  conn.exec('PRAGMA busy_timeout = 5000;');
  conn.exec(fs.readFileSync(path.join(here, 'schema.sql'), 'utf8'));
  seedReferenceData(conn);
  return conn;
}

/** Replace the shared connection (used by tests). */
export function useDatabase(conn) {
  db = conn;
}

function seedReferenceData(conn) {
  const insertAmenity = conn.prepare('INSERT OR IGNORE INTO amenities (code, name, icon) VALUES (?, ?, ?)');
  for (const a of DEFAULT_AMENITIES) insertAmenity.run(...a);
  const insertSetting = conn.prepare('INSERT OR IGNORE INTO settings (key, value) VALUES (?, ?)');
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) insertSetting.run(k, JSON.stringify(v));
  // Brand rename: update databases created under the previous name.
  conn.prepare('UPDATE settings SET value = ? WHERE key = ? AND value = ?').run(JSON.stringify('Aurelia Residence'), 'company_name', JSON.stringify('Luxury Homes'));
}

let depth = 0;
/** Run fn inside a write transaction. Nested calls join the outer transaction. */
export function transaction(fn) {
  const conn = getDb();
  if (depth > 0) return fn(conn);
  conn.exec('BEGIN IMMEDIATE');
  depth++;
  try {
    const result = fn(conn);
    depth--;
    conn.exec('COMMIT');
    return result;
  } catch (err) {
    depth--;
    try { conn.exec('ROLLBACK'); } catch { /* already rolled back */ }
    throw err;
  }
}

// Small query helpers. Named parameters use the `:name` form; keys not used by the SQL are dropped,
// undefined becomes NULL and booleans become 0/1 so callers can pass plain objects.
const stmtCache = new Map();
function prepare(sql) {
  const conn = getDb();
  let entry = stmtCache.get(sql);
  if (!entry || entry.conn !== conn) {
    entry = { conn, stmt: conn.prepare(sql), names: new Set([...sql.matchAll(/:([a-zA-Z_][a-zA-Z0-9_]*)/g)].map((m) => m[1])) };
    stmtCache.set(sql, entry);
  }
  return entry;
}
const toSql = (v) => (v === undefined ? null : typeof v === 'boolean' ? (v ? 1 : 0) : v);
function bind(entry, params) {
  if (Array.isArray(params)) return params.map(toSql);
  const out = {};
  for (const name of entry.names) out[name] = toSql(params[name]);
  return out;
}
const exec = (method) => (sql, params = {}) => {
  const entry = prepare(sql);
  const bound = bind(entry, params);
  return Array.isArray(bound) ? entry.stmt[method](...bound) : entry.stmt[method](bound);
};
const getOne = exec('get');
export const one = (sql, params) => getOne(sql, params) ?? null;
export const all = exec('all');
export const run = exec('run');

export function isConflictError(err) {
  return err && /BOOKING_CONFLICT/.test(err.message || '');
}

/** UTC timestamp in SQLite's datetime() format. */
export function sqlNow(date = new Date()) {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

export function audit(userId, action, entity, entityId, details) {
  run(
    'INSERT INTO audit_log (user_id, action, entity, entity_id, details) VALUES (:u, :a, :e, :id, :d)',
    { u: userId ?? null, a: action, e: entity, id: entityId == null ? null : String(entityId), d: details ? JSON.stringify(details) : null },
  );
}
