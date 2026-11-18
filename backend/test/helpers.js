// Test setup: in-memory database, sandbox payments, quiet email.
process.env.NODE_ENV = 'test';
process.env.DATABASE_PATH = ':memory:';
process.env.PAYMENT_PROVIDER = 'dev-sandbox';
process.env.EMAIL_PROVIDER = 'log';
process.env.PAYSTACK_SECRET_KEY = 'sk_test_dummy_for_signature_tests';
process.env.UPLOAD_DIR = '/tmp/luxury-homes-test-uploads';

const db = await import('../src/db/index.js');
export const { getDb, run, one, all } = db;

export const isoDays = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);

let counter = 0;
export function createProperty(overrides = {}) {
  counter++;
  const { lastInsertRowid } = run(
    `INSERT INTO properties (slug, name, category, city, area, bedrooms, bathrooms, max_guests, nightly_rate, weekly_rate, monthly_rate, status, description)
     VALUES (:slug, :name, 'luxury_apartment', 'Accra', 'Test Area', 2, 2, 4, :nightly, :weekly, :monthly, 'published', 'A test property used by the automated test suite only.')`,
    { slug: `test-${counter}`, name: `Test ${counter}`, nightly: 100_000, weekly: null, monthly: null, ...overrides },
  );
  return one('SELECT * FROM properties WHERE id = :id', { id: Number(lastInsertRowid) });
}

export function createUser(overrides = {}) {
  counter++;
  const { lastInsertRowid } = run(
    "INSERT INTO users (email, password_hash, full_name, phone, role, email_verified_at) VALUES (:email, 'x', 'Test User', '+233200000000', :role, datetime('now'))",
    { email: `user${counter}@example.com`, role: 'customer', ...overrides },
  );
  return one('SELECT * FROM users WHERE id = :id', { id: Number(lastInsertRowid) });
}

export const guestInput = (p, checkIn, checkOut, extra = {}) => ({
  check_in: checkIn, check_out: checkOut, guests: 2, guest_name: 'Test Guest', guest_email: 'guest@example.com', guest_phone: '+233200000000', ...extra,
});
