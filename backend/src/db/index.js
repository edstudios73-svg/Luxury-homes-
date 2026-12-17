// Database access: PostgreSQL (Supabase in production) through a connection pool.
// Multi-step writes go through `transaction()`, which pins one connection for the duration of an
// async callback (via AsyncLocalStorage) so every query inside it joins the same transaction.
// Double bookings are prevented in the database itself (trigger + exclusion constraint).
import { AsyncLocalStorage } from 'node:async_hooks';
import fs from 'node:fs';
import path from 'node:path';
import pg from 'pg';
import { config } from '../config.js';

// Return numbers, not strings, for bigint/numeric; keep dates as 'YYYY-MM-DD'; timestamps as ISO strings.
pg.types.setTypeParser(20, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(1700, (v) => (v === null ? null : Number(v)));
pg.types.setTypeParser(1082, (v) => v);
pg.types.setTypeParser(1184, (v) => (v === null ? null : new Date(v).toISOString()));
pg.types.setTypeParser(1114, (v) => (v === null ? null : new Date(`${v}Z`).toISOString()));

export const DEFAULT_AMENITIES = [
  ['wifi', 'Free Wi-Fi', 'wifi'],
  ['air_conditioning', 'Air conditioning', 'snow'],
  ['kitchen', 'Full kitchen', 'pan'],
  ['washer', 'In-unit washer', 'washer'],
  ['pool', 'Swimming pool', 'waves'],
  ['gym', 'Gym', 'dumbbell'],
  ['parking', 'Free parking', 'car'],
  ['cable_tv', 'Cable TV', 'tv'],
  ['essentials', 'Linen and towels', 'sparkle'],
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
    { q: 'How long can I stay?', a: 'Stays run from 1 to 30 nights, and you can book any check-in date from today onwards.' },
    { q: 'When is my booking confirmed?', a: 'Your dates are held as soon as you reserve. The booking is confirmed once your payment has been verified. Unpaid reservations are released when the payment deadline passes.' },
    { q: 'How can I pay?', a: 'You can pay with supported Mobile Money wallets or a bank card. All prices are in Ghanaian Cedis (GHS).' },
    { q: 'Can I cancel my booking?', a: 'Yes. You can cancel from the Bookings page. Refund eligibility follows our cancellation policy, based on how close to check-in you cancel.' },
  ],
};

let pool;
const txStore = new AsyncLocalStorage();
// Cloudflare Workers tie each TCP socket to the request that opened it: a socket opened in one request
// cannot be used in another, so a long-lived pool shared across requests fails intermittently with
// "Cannot perform I/O on behalf of a different request" (surfacing as a 1101). On Workers we therefore
// run each request (and the cron) inside its own short-lived pool, held in this store; everywhere else
// (local server, tests) the module-level `pool` is reused as before.
const reqPoolStore = new AsyncLocalStorage();

function newPool() {
  const p = new pg.Pool({
    connectionString: config.databaseUrl,
    ssl: config.databaseSsl ? { rejectUnauthorized: false } : undefined,
    max: Number(process.env.DATABASE_POOL_SIZE || 10),
    idleTimeoutMillis: 30_000,
  });
  // An unhandled 'error' on an idle client would otherwise crash the isolate.
  p.on('error', (err) => console.error('[db pool]', err?.message || err));
  return p;
}

export function getPool() {
  const reqPool = reqPoolStore.getStore();
  if (reqPool) return reqPool;
  pool ??= newPool();
  return pool;
}

/**
 * Runs `fn` with a fresh pool bound to this request (Workers). The pool is returned so the caller can
 * close it once the response AND any background work (keepAlive) have finished — closing earlier would
 * break payment polling that queries the database after responding.
 */
export function withRequestPool(fn) {
  const requestPool = newPool();
  return { requestPool, result: reqPoolStore.run(requestPool, fn) };
}

export async function closeDb() {
  if (pool) await pool.end();
  pool = undefined;
}

/** Applies any migration in supabase/migrations that has not run yet, then seeds reference data. */
export async function initDb() {
  // Everything runs in one transaction holding a transaction-level advisory lock, so concurrent
  // cold starts (e.g. several serverless instances) cannot apply a migration twice. This also
  // works through Supabase's transaction pooler.
  const client = await getPool().connect();
  try {
    await client.query('begin');
    await client.query('select pg_advisory_xact_lock(727274)');
    await client.query('create table if not exists schema_migrations (version text primary key, applied_at timestamptz not null default now())');
    const done = new Set((await client.query('select version from schema_migrations')).rows.map((r) => r.version));
    // No filesystem on Cloudflare Workers: skip migration scanning there (the Supabase database is
    // already migrated by the primary deployment; cold starts just connect and serve).
    let files = [];
    try {
      if (fs.existsSync(config.migrationsDir)) files = fs.readdirSync(config.migrationsDir).filter((f) => f.endsWith('.sql')).sort();
    } catch { files = []; }
    for (const file of files) {
      const version = file.replace(/\.sql$/, '');
      if (done.has(version)) continue;
      try {
        await client.query(fs.readFileSync(path.join(config.migrationsDir, file), 'utf8'));
      } catch (err) {
        throw new Error(`Migration ${file} failed: ${err.message}`);
      }
      await client.query('insert into schema_migrations (version) values ($1) on conflict do nothing', [version]);
      if (config.env !== 'test') console.log(`[db] applied migration ${file}`);
    }
    // Reference data in two statements (cold starts on serverless should be quick).
    await client.query(
      'insert into amenities (code, name, icon) select * from unnest($1::text[], $2::text[], $3::text[]) on conflict (code) do nothing',
      [DEFAULT_AMENITIES.map((a) => a[0]), DEFAULT_AMENITIES.map((a) => a[1]), DEFAULT_AMENITIES.map((a) => a[2])],
    );
    const settings = Object.entries(DEFAULT_SETTINGS);
    await client.query(
      'insert into settings (key, value) select * from unnest($1::text[], $2::text[]) on conflict (key) do nothing',
      [settings.map(([k]) => k), settings.map(([, v]) => JSON.stringify(v))],
    );
    await client.query('commit');
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

// Named parameters (:name) become positional ($1, $2 …). Postgres casts (::date) are left alone.
const compiled = new Map();
function compile(sql) {
  let c = compiled.get(sql);
  if (!c) {
    const names = [];
    const text = sql.replace(/(?<![:\w]):([a-zA-Z_][a-zA-Z0-9_]*)/g, (_, name) => {
      let i = names.indexOf(name);
      if (i === -1) { names.push(name); i = names.length - 1; }
      return '$' + (i + 1);
    });
    c = { text, names };
    compiled.set(sql, c);
  }
  return c;
}

async function query(sql, params = {}) {
  const { text, names } = compile(sql);
  const values = Array.isArray(params) ? params : names.map((n) => (params[n] === undefined ? null : params[n]));
  const client = txStore.getStore() || getPool();
  return client.query(text, values);
}

export const one = async (sql, params) => (await query(sql, params)).rows[0] ?? null;
export const all = async (sql, params) => (await query(sql, params)).rows;
/** Runs a statement. Add `returning id` to an INSERT to receive lastInsertRowid. */
export const run = async (sql, params) => {
  const r = await query(sql, params);
  return { changes: r.rowCount, lastInsertRowid: r.rows[0]?.id ?? null };
};

/** Runs fn inside a transaction. Nested calls join the outer transaction. */
export async function transaction(fn) {
  if (txStore.getStore()) return fn();
  const client = await getPool().connect();
  try {
    await client.query('begin');
    const result = await txStore.run(client, fn);
    await client.query('commit');
    return result;
  } catch (err) {
    await client.query('rollback').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/** Runs fn inside a savepoint when in a transaction, so a failed statement can be recovered from. */
let spCounter = 0;
export async function savepoint(fn) {
  const client = txStore.getStore();
  if (!client) return fn();
  const name = `sp_${++spCounter}`;
  await client.query(`savepoint ${name}`);
  try {
    const result = await fn();
    await client.query(`release savepoint ${name}`);
    return result;
  } catch (err) {
    await client.query(`rollback to savepoint ${name}`);
    throw err;
  }
}

/** True for overlap violations raised by the trigger or the exclusion constraint. */
export function isConflictError(err) {
  return Boolean(err && (/BOOKING_CONFLICT/.test(err.message || '') || err.code === '23P01'));
}

export function sqlNow(date = new Date()) {
  return date.toISOString();
}

export async function audit(userId, action, entity, entityId, details) {
  await run(
    'insert into audit_log (user_id, action, entity, entity_id, details) values (:u, :a, :e, :id, :d)',
    { u: userId ?? null, a: action, e: entity, id: entityId == null ? null : String(entityId), d: details ? JSON.stringify(details) : null },
  );
}
