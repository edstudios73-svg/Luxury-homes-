// Test setup: a dedicated PostgreSQL database that is reset for each test file,
// sandbox payments and quiet email. Override with TEST_DATABASE_URL.
process.env.NODE_ENV = 'test';
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL || 'postgres://postgres:devpass@localhost:5432/aurelia_test';
process.env.PAYMENT_PROVIDER = 'dev-sandbox';
process.env.EMAIL_PROVIDER = 'log';
process.env.REQUIRE_EMAIL_VERIFICATION = '1';
process.env.PAYSTACK_SECRET_KEY = 'sk_test_dummy_for_signature_tests';
process.env.UPLOAD_DIR = '/tmp/aurelia-test-uploads';
process.env.SUPABASE_SECRET_KEY = '';

const { after } = await import('node:test');
const db = await import('../src/db/index.js');
export const { run, one, all, closeDb } = db;

// Reset the schema, then apply migrations exactly as the server does on startup.
await db.getPool().query('drop schema if exists public cascade; create schema public;');
await db.initDb();
// Tests book dates months ahead; the live booking window (end of December) is tested on its own.
await db.run("DELETE FROM settings WHERE key = 'booking_window_end'");
after(() => db.closeDb());

export const isoDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

let counter = 0;
export async function createProperty(overrides = {}) {
  counter++;
  const { lastInsertRowid } = await run(
    `INSERT INTO properties (slug, name, category, city, area, bedrooms, bathrooms, max_guests, nightly_rate, weekly_rate, monthly_rate, status, description, allow_overlapping)
     VALUES (:slug, :name, 'luxury_apartment', 'Accra', 'Test Area', 2, 2, 4, :nightly, :weekly, :monthly, 'published', 'A test property used by the automated test suite only.', :overlap)
     RETURNING id`,
    { slug: `test-${counter}`, name: `Test ${counter}`, nightly: 100_000, weekly: null, monthly: null, overlap: false, ...overrides },
  );
  return await one('SELECT * FROM properties WHERE id = :id', { id: lastInsertRowid });
}

export async function createUser(overrides = {}) {
  counter++;
  const { lastInsertRowid } = await run(
    "INSERT INTO users (email, password_hash, full_name, phone, role, email_verified_at) VALUES (:email, 'x', 'Test User', '+233200000000', :role, now()) RETURNING id",
    { email: `user${counter}@example.com`, role: 'customer', ...overrides },
  );
  return await one('SELECT * FROM users WHERE id = :id', { id: lastInsertRowid });
}

export const guestInput = (p, checkIn, checkOut, extra = {}) => ({
  check_in: checkIn, check_out: checkOut, guests: 2, guest_name: 'Test Guest', guest_email: 'guest@example.com', guest_phone: '+233200000000', ...extra,
});
