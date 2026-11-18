import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createProperty, isoDays, one, run } from './helpers.js';
import { createServer } from '../src/server.js';
import { hashPassword } from '../src/lib/security.js';
import { resetRateLimits } from '../src/lib/security.js';

let server;
let base;
before(async () => {
  server = createServer();
  await new Promise((r) => server.listen(0, r));
  base = `http://127.0.0.1:${server.address().port}`;
  await createProperty();
});
after(() => server.close());

const H = { 'Content-Type': 'application/json', 'X-Requested-With': 'fetch' };
async function call(path, { method = 'GET', body, cookie, headers = H } = {}) {
  const res = await fetch(base + path, { method, headers: { ...headers, ...(cookie ? { Cookie: cookie } : {}) }, body: body ? JSON.stringify(body) : undefined, redirect: 'manual' });
  const text = await res.text();
  let json = null;
  try { json = JSON.parse(text); } catch { /* not json */ }
  return { status: res.status, json, headers: res.headers };
}
const cookieOf = (res) => res.headers.get('set-cookie')?.split(';')[0];

test('state-changing requests without the CSRF header are rejected', async () => {
  const r = await call('/api/auth/login', { method: 'POST', body: { email: 'a@b.co', password: 'x' }, headers: { 'Content-Type': 'application/json' } });
  assert.equal(r.status, 403);
  assert.equal(r.json.error.code, 'CSRF');
});

test('cross-origin requests are rejected', async () => {
  const r = await call('/api/auth/login', { method: 'POST', body: {}, headers: { ...H, Origin: 'https://evil.example' } });
  assert.equal(r.status, 403);
});

test('there is no public sign-up: guests book without an account', async () => {
  const r = await call('/api/auth/register', { method: 'POST', body: { full_name: 'Kofi Mensah', email: 'kofi@example.com', phone: '+233241234567', password: 'goodpassword1' } });
  assert.equal(r.status, 404);
});

test('guests reserve without logging in and manage the booking with its private key', async () => {
  resetRateLimits();
  const p = await createProperty({ slug: 'guest-flow' });
  const body = { property: p.slug, check_in: isoDays(40), check_out: isoDays(43), guests: 2, guest_name: 'Ama Mensah', guest_email: 'Ama@Example.com', guest_phone: '+233241234567', accept_policies: true };
  const bad = await call('/api/bookings', { method: 'POST', body: { ...body, guest_email: 'nope' } });
  assert.equal(bad.status, 400);
  assert.equal((await call('/api/bookings', { method: 'POST', body: { ...body, accept_policies: false } })).status, 400);

  const r = await call('/api/bookings', { method: 'POST', body });
  assert.equal(r.status, 201);
  const { booking, key } = r.json;
  assert.match(booking.reference, /^AR-/);
  assert.equal(booking.status, 'pending_payment');
  assert.equal(typeof key, 'string');
  assert.equal(key.length, 32);
  assert.equal((await one('SELECT user_id FROM bookings WHERE reference = :r', { r: booking.reference })).user_id, null);

  const ref = encodeURIComponent(booking.reference);
  // Without (or with a wrong) key the booking is invisible
  assert.equal((await call(`/api/bookings/${ref}`)).status, 404);
  assert.equal((await call(`/api/bookings/${ref}?key=${'x'.repeat(32)}`)).status, 404);
  assert.equal((await call('/api/payments/initialize', { method: 'POST', body: { booking_reference: booking.reference } })).status, 404);
  // With the key it works (query string or header)
  assert.equal((await call(`/api/bookings/${ref}?key=${key}`)).json.booking.reference, booking.reference);
  assert.equal((await call(`/api/bookings/${ref}`, { headers: { ...H, 'X-Booking-Key': key } })).status, 200);
  const pay = await call('/api/payments/initialize', { method: 'POST', body: { booking_reference: booking.reference, key } });
  assert.equal(pay.status, 200);
  assert.ok(pay.json.authorization_url);

  // Recover on another device with reference + email (case-insensitive); wrong email reveals nothing
  assert.equal((await call('/api/bookings/lookup', { method: 'POST', body: { reference: booking.reference, email: 'other@example.com' } })).status, 404);
  const found = await call('/api/bookings/lookup', { method: 'POST', body: { reference: booking.reference.toLowerCase(), email: 'ama@example.com' } });
  assert.equal(found.status, 200);
  assert.equal(found.json.key, key);

  // The same dates cannot be held twice
  resetRateLimits();
  const clash = await call('/api/bookings', { method: 'POST', body: { ...body, guest_email: 'kwame@example.com' } });
  assert.equal(clash.status, 409);

  // Cancel with the key frees the dates
  const cancel = await call(`/api/bookings/${ref}/cancel`, { method: 'POST', body: { key, reason: 'Plans changed' } });
  assert.equal(cancel.status, 200);
  assert.equal(cancel.json.booking.status, 'cancelled');
  resetRateLimits();
  assert.equal((await call('/api/bookings', { method: 'POST', body: { ...body, guest_email: 'kwame@example.com' } })).status, 201);
});

test('one email cannot hold more than two unpaid reservations', async () => {
  resetRateLimits();
  const p = await createProperty({ slug: 'hold-limit' });
  const base = { property: p.slug, guests: 1, guest_name: 'Esi Owusu', guest_email: 'esi@example.com', guest_phone: '+233241234567', accept_policies: true };
  for (const n of [0, 1]) assert.equal((await call('/api/bookings', { method: 'POST', body: { ...base, check_in: isoDays(50 + n * 5), check_out: isoDays(52 + n * 5) } })).status, 201);
  const third = await call('/api/bookings', { method: 'POST', body: { ...base, check_in: isoDays(70), check_out: isoDays(72) } });
  assert.equal(third.status, 409);
  assert.equal(third.json.error.code, 'TOO_MANY_HOLDS');
});

test('login rejects wrong passwords with a generic message', async () => {
  resetRateLimits();
  await run("INSERT INTO users (email, password_hash, full_name, role, email_verified_at) VALUES ('owner@example.com', :h, 'Owner', 'staff', now())", { h: await hashPassword('ownerpassword1') });
  const r = await call('/api/auth/login', { method: 'POST', body: { email: 'owner@example.com', password: 'wrongpassword1' } });
  assert.equal(r.status, 401);
  assert.equal(r.json.error.message, 'Email or password is incorrect.');
});

test('admin API requires a staff session and the right permission', async () => {
  resetRateLimits();
  assert.equal((await call('/api/admin/overview')).status, 401);
  await run("INSERT INTO users (email, password_hash, full_name, role, email_verified_at) VALUES ('staff@example.com', :h, 'Staff', 'staff', now())", { h: await hashPassword('staffpassword1') });
  const staffId = (await one("SELECT id FROM users WHERE email = 'staff@example.com'")).id;
  await run("INSERT INTO staff_permissions (user_id, permission) VALUES (:id, 'bookings.manage')", { id: staffId });
  const staffLogin = await call('/api/auth/login', { method: 'POST', body: { email: 'staff@example.com', password: 'staffpassword1' } });
  const staffCookie = cookieOf(staffLogin);
  assert.equal((await call('/api/admin/bookings', { cookie: staffCookie })).status, 200);
  assert.equal((await call('/api/admin/properties', { cookie: staffCookie })).status, 403);
  assert.equal((await call('/api/admin/staff', { cookie: staffCookie })).status, 403);
  assert.equal((await call('/api/admin/customers', { cookie: staffCookie })).status, 403);
});

test('the admin page redirects anonymous visitors to login', async () => {
  const r = await call('/admin');
  assert.equal(r.status, 302);
  assert.match(r.headers.get('location'), /^\/login\?next=/);
});

test('public property search only returns published properties', async () => {
  await createProperty({ slug: 'hidden-draft', name: 'Draft property' });
  await run("UPDATE properties SET status = 'draft' WHERE slug = 'hidden-draft'");
  const r = await call('/api/properties');
  assert.equal(r.status, 200);
  assert.ok(r.json.items.every((p) => p.slug !== 'hidden-draft'));
  assert.equal((await call('/api/properties/hidden-draft')).status, 404);
});

test('pages are served with security headers', async () => {
  const res = await fetch(`${base}/`);
  assert.equal(res.status, 200);
  assert.match(res.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal(res.headers.get('x-frame-options'), 'DENY');
  const traversal = await fetch(`${base}/assets/..%2f..%2fbackend%2f.env`);
  assert.equal(traversal.status, 404);
});

test('demonstration listings are showcases only and cannot be quoted or reserved', async () => {
  resetRateLimits();
  const p = await createProperty({ slug: 'demo-showcase' });
  await run('UPDATE properties SET is_demo = true WHERE id = :id', { id: p.id });
  const quote = await call(`/api/properties/${p.slug}/quote`, { method: 'POST', body: { check_in: isoDays(30), check_out: isoDays(32), guests: 1 } });
  assert.equal(quote.status, 400);
  const book = await call('/api/bookings', { method: 'POST', body: { property: p.slug, check_in: isoDays(30), check_out: isoDays(32), guests: 1, guest_name: 'Yaw Boateng', guest_email: 'yaw@example.com', guest_phone: '+233241234567', accept_policies: true } });
  assert.equal(book.status, 400);
  assert.equal(await one('SELECT COUNT(*) AS n FROM bookings WHERE property_id = :id', { id: p.id }).then((r) => r.n), 0);
});

test('the real residences are published with photos and the shared amenity list', async () => {
  const r = await call('/api/properties/the-platinum-penthouse');
  assert.equal(r.status, 200);
  assert.equal(r.json.property.is_demo, false);
  assert.equal(r.json.property.nightly_rate, 90000);
  assert.ok(r.json.property.images.length >= 10);
  assert.equal(r.json.property.amenities.length, 9);
});

// ------------------------------------------------------------------ Branded checkout (direct Mobile Money)
async function staffCookie(email, perms = ['bookings.manage']) {
  await run("INSERT INTO users (email, password_hash, full_name, role, email_verified_at) VALUES (:e, :h, 'Finance', 'staff', now()) ON CONFLICT DO NOTHING", { e: email, h: await hashPassword('financepass1') });
  const id = (await one('SELECT id FROM users WHERE email = :e', { e: email })).id;
  for (const p of perms) await run('INSERT INTO staff_permissions (user_id, permission) VALUES (:id, :p) ON CONFLICT DO NOTHING', { id, p });
  return cookieOf(await call('/api/auth/login', { method: 'POST', body: { email, password: 'financepass1' } }));
}
async function reserve(slug, offset, email) {
  resetRateLimits();
  const r = await call('/api/bookings', { method: 'POST', body: { property: slug, check_in: isoDays(offset), check_out: isoDays(offset + 2), guests: 2, guest_name: 'Adwoa Mensah', guest_email: email, guest_phone: '+233241234567', accept_policies: true } });
  assert.equal(r.status, 201);
  return r.json;
}

test('checkout: session, Mobile Money claim, staff approval, receipt', async () => {
  const p = await createProperty({ slug: 'checkout-flow' });
  const { booking, key } = await reserve(p.slug, 60, 'adwoa@example.com');
  // A session needs the booking key
  assert.equal((await call('/api/payments/sessions', { method: 'POST', body: { booking_reference: booking.reference } })).status, 404);
  const s = await call('/api/payments/sessions', { method: 'POST', body: { booking_reference: booking.reference, key } });
  assert.equal(s.status, 201);
  assert.match(s.json.reference, /^PS[A-Za-z0-9]{10,}$/);
  // Re-opening reuses the same session
  assert.equal((await call('/api/payments/sessions', { method: 'POST', body: { booking_reference: booking.reference, key } })).json.reference, s.json.reference);

  const view = await call(`/api/payments/sessions/${s.json.reference}`);
  assert.equal(view.status, 200);
  assert.equal(view.json.amount, booking.total_amount);
  assert.equal(view.json.status, 'open');
  assert.equal(view.json.methods.momo.payee_number, '+233506192590');
  assert.equal(view.json.booking.guest_email, undefined, 'no contact details on the checkout');
  assert.equal((await call('/api/payments/sessions/PSnotarealreference123')).status, 404);

  // Validation, then a claim; the amount cannot be supplied by the client
  const bad = await call(`/api/payments/sessions/${s.json.reference}/momo`, { method: 'POST', body: { network: 'xx', sender_number: '12', transaction_id: '1' } });
  assert.equal(bad.status, 400);
  assert.ok(bad.json.error.details.network && bad.json.error.details.sender_number && bad.json.error.details.transaction_id);
  const claim = await call(`/api/payments/sessions/${s.json.reference}/momo`, { method: 'POST', body: { network: 'mtn', sender_number: '024 412 3456', transaction_id: '51249370021', amount: 1 } });
  assert.equal(claim.status, 200);
  assert.equal(claim.json.status, 'submitted');
  assert.equal(claim.json.payment.status, 'pending');
  const pay = await one("SELECT * FROM payments WHERE provider_transaction_id = '51249370021'");
  assert.equal(pay.amount, booking.total_amount);
  assert.equal(pay.sender_number, '+233244123456');
  const held = await one('SELECT status, hold_expires_at FROM bookings WHERE reference = :r', { r: booking.reference });
  assert.equal(held.status, 'payment_processing');
  assert.ok(new Date(held.hold_expires_at) > new Date(Date.now() + 11 * 3600_000), 'dates held while staff verify');
  // No second claim while one is pending; the same transaction ID cannot be reused elsewhere
  assert.equal((await call(`/api/payments/sessions/${s.json.reference}/momo`, { method: 'POST', body: { network: 'mtn', sender_number: '0244123456', transaction_id: 'OTHER123456' } })).status, 409);
  const other = await reserve(p.slug, 70, 'kojo@example.com');
  const s2 = await call('/api/payments/sessions', { method: 'POST', body: { booking_reference: other.booking.reference, key: other.key } });
  assert.equal((await call(`/api/payments/sessions/${s2.json.reference}/momo`, { method: 'POST', body: { network: 'telecel', sender_number: '0501234567', transaction_id: '51249370021' } })).status, 409);
  // Nothing is confirmed and no receipt exists until staff verify
  assert.equal((await call(`/api/payments/sessions/${s.json.reference}/receipt`)).status, 404);

  const cookie = await staffCookie('finance@example.com');
  assert.equal((await call(`/api/admin/payments/${pay.id}/approve`, { method: 'POST', body: {} })).status, 401);
  const awaiting = await call('/api/admin/payments/awaiting', { cookie });
  assert.ok(awaiting.json.some((x) => x.id === pay.id));
  assert.equal((await call(`/api/admin/payments/${pay.id}/approve`, { method: 'POST', cookie, body: { notes: 'Seen in wallet' } })).status, 200);
  assert.equal((await call(`/api/admin/payments/${pay.id}/approve`, { method: 'POST', cookie, body: {} })).status, 400, 'cannot approve twice');
  assert.equal((await one('SELECT status FROM bookings WHERE reference = :r', { r: booking.reference })).status, 'confirmed');
  const receipt = await call(`/api/payments/sessions/${s.json.reference}/receipt`);
  assert.equal(receipt.status, 200);
  assert.equal(receipt.json.status, 'paid');
  assert.match(receipt.json.payment.receipt_number, /^RCT-\d{4}-\d{6}$/);
});

test('checkout: a rejected Mobile Money claim lets the guest try again', async () => {
  const p = await createProperty({ slug: 'checkout-reject' });
  const { booking, key } = await reserve(p.slug, 80, 'esi.r@example.com');
  const s = await call('/api/payments/sessions', { method: 'POST', body: { booking_reference: booking.reference, key } });
  await call(`/api/payments/sessions/${s.json.reference}/momo`, { method: 'POST', body: { network: 'at', sender_number: '0261234567', transaction_id: 'FAKE000001' } });
  const pay = await one("SELECT id FROM payments WHERE provider_transaction_id = 'FAKE000001'");
  const cookie = await staffCookie('finance2@example.com');
  assert.equal((await call(`/api/admin/payments/${pay.id}/reject`, { method: 'POST', cookie, body: { reason: 'Not in wallet' } })).status, 200);
  assert.equal((await one('SELECT status FROM bookings WHERE reference = :r', { r: booking.reference })).status, 'pending_payment');
  const view = await call(`/api/payments/sessions/${s.json.reference}`);
  assert.equal(view.json.status, 'open');
  assert.equal(view.json.payment.status, 'failed');
  // A corrected claim (even reusing the rejected ID) is accepted
  assert.equal((await call(`/api/payments/sessions/${s.json.reference}/momo`, { method: 'POST', body: { network: 'at', sender_number: '0261234567', transaction_id: 'REAL000002' } })).status, 200);
});
