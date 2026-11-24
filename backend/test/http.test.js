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

test('a client can hold several unpaid reservations at once', async () => {
  resetRateLimits();
  const p = await createProperty({ slug: 'hold-many' });
  const q = await createProperty({ slug: 'hold-many-2' });
  const base = { guests: 1, guest_name: 'Esi Owusu', guest_email: 'esi@example.com', guest_phone: '+233241234567', accept_policies: true };
  for (const [slug, n] of [[p.slug, 0], [p.slug, 1], [q.slug, 2], [q.slug, 3]]) {
    const r = await call('/api/bookings', { method: 'POST', body: { ...base, property: slug, check_in: isoDays(50 + n * 5), check_out: isoDays(52 + n * 5) } });
    assert.equal(r.status, 201, `reservation ${n + 1} accepted`);
  }
  assert.equal((await one("SELECT COUNT(*) AS n FROM bookings WHERE guest_email = 'esi@example.com' AND status = 'pending_payment'")).n, 4);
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
  assert.equal((await call('/api/payments/sessions', { method: 'POST', body: { booking_reference: booking.reference, key } })).json.reference, s.json.reference);

  const view = await call(`/api/payments/sessions/${s.json.reference}`);
  assert.equal(view.status, 200);
  assert.equal(view.json.amount, booking.total_amount);
  assert.equal(view.json.status, 'open');
  assert.equal(view.json.methods.momo.payee_number, '+233506192590');
  assert.deepEqual(view.json.methods.momo.wallets.map((w) => w.number), ['+233506192590', '+233247004120'], 'Telecel and MTN wallets');
  assert.equal(view.json.methods.momo.wallets[1].name, 'DORIS MENSAH');
  assert.equal(view.json.methods.bank.bank_name, 'GCB Bank', 'company bank account shown');
  assert.equal(view.json.methods.bank.account_number, '1011101978210');
  assert.equal(view.json.booking.guest_email, undefined, 'no contact details on the checkout');
  assert.equal(view.json.stay, null, 'address only after confirmation');
  assert.equal((await call('/api/payments/sessions/PSnotarealreference123')).status, 404);

  // Validation, then a claim: network and number only; the amount cannot be supplied by the client
  const bad = await call(`/api/payments/sessions/${s.json.reference}/transfer`, { method: 'POST', body: { method: 'momo', network: 'xx', sender_number: '12' } });
  assert.equal(bad.status, 400);
  assert.ok(bad.json.error.details.network && bad.json.error.details.sender_number);
  const claim = await call(`/api/payments/sessions/${s.json.reference}/transfer`, { method: 'POST', body: { method: 'momo', network: 'mtn', sender_number: '024 412 3456', amount: 1 } });
  assert.equal(claim.status, 200);
  assert.equal(claim.json.status, 'submitted');
  assert.equal(claim.json.payment.status, 'pending');
  const pay = await one("SELECT * FROM payments WHERE booking_id = (SELECT id FROM bookings WHERE reference = :r) AND provider = 'momo_manual'", { r: booking.reference });
  assert.equal(pay.amount, booking.total_amount);
  assert.equal(pay.sender_number, '+233244123456');
  const held = await one('SELECT status, hold_expires_at FROM bookings WHERE reference = :r', { r: booking.reference });
  assert.equal(held.status, 'payment_processing');
  assert.ok(new Date(held.hold_expires_at) > new Date(Date.now() + 11 * 3600_000), 'dates held while staff verify');
  assert.equal((await call(`/api/payments/sessions/${s.json.reference}/transfer`, { method: 'POST', body: { method: 'momo', network: 'mtn', sender_number: '0244123456' } })).status, 409, 'one claim at a time');
  assert.equal((await call(`/api/payments/sessions/${s.json.reference}/receipt`)).status, 404, 'no receipt before verification');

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
  assert.ok(receipt.json.stay && receipt.json.stay.check_in_time, 'booking confirmation details after payment');
});

test('checkout: a rejected claim lets the guest try again; bank transfer once details are set', async () => {
  const p = await createProperty({ slug: 'checkout-reject' });
  const { booking, key } = await reserve(p.slug, 80, 'esi.r@example.com');
  const s = await call('/api/payments/sessions', { method: 'POST', body: { booking_reference: booking.reference, key } });
  await call(`/api/payments/sessions/${s.json.reference}/transfer`, { method: 'POST', body: { method: 'momo', network: 'at', sender_number: '0261234567' } });
  const pay = await one("SELECT id FROM payments WHERE booking_id = (SELECT id FROM bookings WHERE reference = :r)", { r: booking.reference });
  const cookie = await staffCookie('finance2@example.com');
  assert.equal((await call(`/api/admin/payments/${pay.id}/reject`, { method: 'POST', cookie, body: { reason: 'Not in wallet' } })).status, 200);
  assert.equal((await one('SELECT status FROM bookings WHERE reference = :r', { r: booking.reference })).status, 'pending_payment');
  const view = await call(`/api/payments/sessions/${s.json.reference}`);
  assert.equal(view.json.status, 'open');
  assert.equal(view.json.payment.status, 'failed');

  // Bank transfer is refused when no business account is configured, then accepted
  await run("DELETE FROM settings WHERE key = 'bank_payee'");
  assert.equal((await call(`/api/payments/sessions/${s.json.reference}/transfer`, { method: 'POST', body: { method: 'bank', bank_name: 'GCB Bank', account_name: 'Esi Ofori' } })).status, 400);
  await run("INSERT INTO settings (key, value) VALUES ('bank_payee', :v) ON CONFLICT (key) DO UPDATE SET value = excluded.value", { v: JSON.stringify({ bank_name: 'Test Bank', account_name: 'AURELIA RESIDENCE', account_number: '1234567890', branch: 'Accra' }) });
  const withBank = await call(`/api/payments/sessions/${s.json.reference}`);
  assert.equal(withBank.json.methods.bank.account_number, '1234567890');
  const bad = await call(`/api/payments/sessions/${s.json.reference}/transfer`, { method: 'POST', body: { method: 'bank', bank_name: '', account_name: '' } });
  assert.ok(bad.json.error.details.bank_name && bad.json.error.details.account_name);
  const ok = await call(`/api/payments/sessions/${s.json.reference}/transfer`, { method: 'POST', body: { method: 'bank', bank_name: 'GCB Bank', account_name: 'Esi Ofori' } });
  assert.equal(ok.status, 200);
  const bt = await one("SELECT provider, sender_network, sender_number FROM payments WHERE booking_id = (SELECT id FROM bookings WHERE reference = :r) AND status = 'pending'", { r: booking.reference });
  assert.deepEqual(bt, { provider: 'bank_transfer', sender_network: 'GCB Bank', sender_number: 'Esi Ofori' });
  await run("DELETE FROM settings WHERE key = 'bank_payee'");
});

test('admin: accept a booking paid another way sends a numbered receipt; invoices', async () => {
  const p = await createProperty({ slug: 'accept-flow' });
  const { booking } = await reserve(p.slug, 100, 'kofi.a@example.com');
  const cookie = await staffCookie('frontdesk@example.com', ['bookings.manage']);
  const url = `/api/admin/bookings/${booking.reference}/accept`;
  assert.equal((await call(url, { method: 'POST', body: { method: 'cash' } })).status, 401);
  assert.equal((await call(url, { method: 'POST', cookie, body: { method: 'bitcoin' } })).status, 400);
  const ok = await call(url, { method: 'POST', cookie, body: { method: 'cash', received_from: 'Paid at the front desk' } });
  assert.equal(ok.status, 200);
  assert.match(ok.json.documents_url, /\/checkout\/PS[A-Za-z0-9]+$/);
  assert.equal((await call(url, { method: 'POST', cookie, body: { method: 'cash' } })).status, 400, 'already confirmed');
  const receipt = await call(`/api/payments/sessions/${ok.json.checkout_reference}/receipt`);
  assert.equal(receipt.status, 200);
  assert.equal(receipt.json.payment.provider, 'cash');
  assert.match(receipt.json.payment.receipt_number, /^RCT-\d{4}-\d{6}$/);
  const mail = await one("SELECT body_text FROM email_outbox WHERE to_email = 'kofi.a@example.com' AND subject LIKE '%confirmed' ORDER BY id DESC LIMIT 1");
  assert.ok(mail.body_text.includes(`/checkout/${ok.json.checkout_reference}`), 'confirmation email links the receipt');

  // Invoices
  assert.equal((await call('/api/admin/invoices', { method: 'POST', cookie, body: { client_name: 'Event Co', items: [] } })).status, 400);
  const inv = await call('/api/admin/invoices', {
    method: 'POST', cookie,
    body: { client_name: 'Event Co', client_email: 'events@example.com', booking_reference: booking.reference, items: [{ description: 'Hall hire', quantity: 2, unit_ghs: '150.50' }, { description: 'Cleaning', quantity: 1, unit_ghs: 100 }] },
  });
  assert.equal(inv.status, 201);
  assert.match(inv.json.number, /^INV-\d{4}-\d{4}$/);
  assert.equal(inv.json.total, 40100);
  const upd = await call(`/api/admin/invoices/${inv.json.id}`, { method: 'PUT', cookie, body: { client_name: 'Event Co', client_email: 'events@example.com', status: 'paid', items: [{ description: 'Hall hire', quantity: 1, unit_ghs: 300 }] } });
  assert.equal(upd.json.total, 30000);
  assert.equal(upd.json.status, 'paid');
  assert.ok(upd.json.paid_at);
  assert.equal((await call(`/api/admin/invoices/${inv.json.id}/email`, { method: 'POST', cookie })).status, 200);
  const list = await call('/api/admin/invoices?q=Event', { cookie });
  assert.ok(list.json.some((x) => x.id === inv.json.id && x.booking_reference === booking.reference));
});

test('admin settings: payment accounts can be edited and validated', async () => {
  resetRateLimits();
  const cookie = await staffCookie('settings.admin@example.com', ['settings.manage']);
  const current = (await call('/api/admin/settings', { cookie })).json;
  const base = { company_name: current.company_name, payment_hold_minutes: current.payment_hold_minutes, free_cancellation_hours: current.free_cancellation_hours, late_cancellation_refund_percent: current.late_cancellation_refund_percent };
  const bad = await call('/api/admin/settings', { method: 'PUT', cookie, body: { ...base, momo_payee: { name: 'A', number: '123' }, bank_payee: { bank_name: '', account_name: '', account_number: '12' } } });
  assert.equal(bad.status, 400);
  assert.ok(bad.json.error.details['momo_payee.number'] && bad.json.error.details['bank_payee.account_number']);
  const ok = await call('/api/admin/settings', { method: 'PUT', cookie, body: { ...base, momo_payee: { name: 'ANDY ASHIRIFI GOGO', number: '050 619 2590', network: 'Telecel Cash' }, bank_payee: { bank_name: 'GCB Bank', account_name: 'ABENA OFORIWAA', account_number: '1011 1019 78210', branch: '' } } });
  assert.equal(ok.status, 200);
  assert.equal(ok.json.momo_payee.number, '+233506192590');
  assert.equal(ok.json.bank_payee.account_number, '1011101978210');
});

test('auth: a signed-in user can change their password', async () => {
  resetRateLimits();
  const cookie = await staffCookie('pwchange@example.com', ['bookings.manage']);
  const url = '/api/auth/change-password';
  assert.equal((await call(url, { method: 'POST', body: { current_password: 'financepass1', new_password: 'Newpass@1234' } })).status, 401);
  assert.equal((await call(url, { method: 'POST', cookie, body: { current_password: 'wrong', new_password: 'Newpass@1234' } })).status, 400);
  assert.equal((await call(url, { method: 'POST', cookie, body: { current_password: 'financepass1', new_password: 'short' } })).status, 400);
  assert.equal((await call(url, { method: 'POST', cookie, body: { current_password: 'financepass1', new_password: 'Newpass@1234' } })).status, 200);
  assert.equal((await call('/api/auth/session', { cookie })).json.user.email, 'pwchange@example.com', 'this device stays signed in');
  resetRateLimits();
  assert.equal((await call('/api/auth/login', { method: 'POST', body: { email: 'pwchange@example.com', password: 'financepass1' } })).status, 401);
  assert.equal((await call('/api/auth/login', { method: 'POST', body: { email: 'pwchange@example.com', password: 'Newpass@1234' } })).status, 200);
});

test('admin: same dates can be reserved twice; staff see the overlap and can delete bookings', async () => {
  const p = await createProperty({ slug: 'overlap-delete', overlap: true });
  const a = await reserve(p.slug, 120, 'first.guest@example.com');
  const b = await reserve(p.slug, 120, 'second.guest@example.com');
  assert.notEqual(a.booking.reference, b.booking.reference, 'both clients reserved the same dates');
  const cookie = await staffCookie('deleter@example.com', ['bookings.manage']);
  const detail = await call(`/api/admin/bookings/${a.booking.reference}`, { cookie });
  assert.ok(detail.json.overlapping.some((o) => o.reference === b.booking.reference), 'overlap listed');
  // Accept the first; the second can still be accepted or removed by staff
  assert.equal((await call(`/api/admin/bookings/${a.booking.reference}/accept`, { method: 'POST', cookie, body: { method: 'cash' } })).status, 200);
  assert.equal((await call(`/api/admin/bookings/${a.booking.reference}`, { method: 'DELETE' })).status, 401);
  assert.equal((await call(`/api/admin/bookings/${a.booking.reference}`, { method: 'DELETE', cookie })).json.deleted, 1);
  assert.equal(await one('SELECT id FROM bookings WHERE reference = :r', { r: a.booking.reference }), null);
  assert.equal((await one("SELECT COUNT(*) AS n FROM payments p JOIN bookings x ON x.id = p.booking_id WHERE x.reference = :r", { r: a.booking.reference })).n, 0);
  assert.equal((await call('/api/admin/bookings/delete', { method: 'POST', cookie, body: { references: [b.booking.reference] } })).json.deleted, 1);
  await run("UPDATE bookings SET status = 'expired' WHERE id IN (SELECT id FROM bookings WHERE status = 'pending_payment' LIMIT 2)");
  const expired = (await one("SELECT COUNT(*) AS n FROM bookings WHERE status = 'expired'")).n;
  assert.equal((await call('/api/admin/bookings/delete', { method: 'POST', cookie, body: { status: 'expired' } })).json.deleted, expired);
  assert.equal((await call('/api/admin/bookings/delete', { method: 'POST', cookie, body: {} })).status, 400);
});

test('admin: the administrator can clear all bookings at once', async () => {
  const p = await createProperty({ slug: 'clear-all', overlap: true });
  await reserve(p.slug, 140, 'clear1@example.com');
  await reserve(p.slug, 141, 'clear2@example.com');
  const staff = await staffCookie('frontdesk.clear@example.com', ['bookings.manage']);
  assert.equal((await call('/api/admin/bookings/clear-all', { method: 'POST', cookie: staff, body: { confirm: 'CLEAR ALL' } })).status, 403, 'staff cannot');
  await run("INSERT INTO users (email, password_hash, full_name, role, email_verified_at) VALUES ('owner.clear@example.com', :h, 'Owner', 'admin', now()) ON CONFLICT DO NOTHING", { h: await hashPassword('ownerpass123') });
  resetRateLimits();
  const owner = cookieOf(await call('/api/auth/login', { method: 'POST', body: { email: 'owner.clear@example.com', password: 'ownerpass123' } }));
  const sum = await call('/api/admin/booking-summary', { cookie: owner });
  assert.ok(sum.json.total >= 2);
  assert.equal((await call('/api/admin/bookings/clear-all', { method: 'POST', cookie: owner, body: { confirm: 'yes' } })).status, 400, 'needs the typed confirmation');
  const res = await call('/api/admin/bookings/clear-all', { method: 'POST', cookie: owner, body: { confirm: 'CLEAR ALL' } });
  assert.equal(res.json.deleted, sum.json.total);
  assert.equal((await one('SELECT COUNT(*) AS n FROM bookings')).n, 0);
  assert.equal((await one('SELECT COUNT(*) AS n FROM payments')).n, 0);
  assert.ok((await one('SELECT COUNT(*) AS n FROM properties')).n > 0, 'residences stay');
});

test('owner setting opens earlier check-in dates, even days already passed', async () => {
  const p = await createProperty({ slug: 'past-dates', overlap: true });
  const past = isoDays(-5);
  await run("INSERT INTO settings (key, value) VALUES ('earliest_bookable_date', :v) ON CONFLICT (key) DO UPDATE SET value = excluded.value", { v: JSON.stringify(isoDays(-10)) });
  const avail = await call(`/api/properties/${p.slug}/availability`);
  assert.equal(avail.json.earliest_check_in, isoDays(-10));
  resetRateLimits();
  const ok = await call('/api/bookings', { method: 'POST', body: { property: p.slug, check_in: past, check_out: isoDays(-3), guests: 1, guest_name: 'Past Guest', guest_email: 'past@example.com', guest_phone: '+233241234567', accept_policies: true } });
  assert.equal(ok.status, 201, 'a date before today can be booked');
  const tooEarly = await call('/api/bookings', { method: 'POST', body: { property: p.slug, check_in: isoDays(-20), check_out: isoDays(-18), guests: 1, guest_name: 'Past Guest', guest_email: 'past2@example.com', guest_phone: '+233241234567', accept_policies: true } });
  assert.equal(tooEarly.status, 400, 'not before the earliest date');
  await run("DELETE FROM settings WHERE key = 'earliest_bookable_date'");
  assert.equal((await call(`/api/properties/${p.slug}/availability`)).json.earliest_check_in, isoDays(0), 'without the setting it starts today');
});

test('booking window: check-in from today up to the last check-in date', async () => {
  const p = await createProperty({ slug: 'window', overlap: true });
  const last = isoDays(20);
  await run("INSERT INTO settings (key, value) VALUES ('booking_window_end', :v) ON CONFLICT (key) DO UPDATE SET value = excluded.value", { v: JSON.stringify(last) });
  const avail = (await call(`/api/properties/${p.slug}/availability`)).json;
  assert.equal(avail.earliest_check_in, isoDays(0), 'opens today');
  assert.equal(avail.last_check_in, last);
  assert.equal(avail.to, isoDays(21), 'calendar ends the day after the last check-in');
  const body = (ci, co, n) => ({ property: p.slug, check_in: ci, check_out: co, guests: 1, guest_name: 'Window Guest', guest_email: `window${n}@example.com`, guest_phone: '+233241234567', accept_policies: true });
  resetRateLimits();
  assert.equal((await call('/api/bookings', { method: 'POST', body: body(last, isoDays(21), 1) })).status, 201, 'last night (check out the next day) is bookable');
  assert.equal((await call('/api/bookings', { method: 'POST', body: body(isoDays(21), isoDays(22), 2) })).status, 400, 'after the window');
  assert.equal((await call('/api/bookings', { method: 'POST', body: body(isoDays(19), isoDays(23), 3) })).status, 400, 'cannot run past the window');
  assert.equal((await call('/api/bookings', { method: 'POST', body: body(isoDays(-1), isoDays(1), 4) })).status, 400, 'yesterday is closed');
  await run("DELETE FROM settings WHERE key = 'booking_window_end'");
});

test('many clients on one shared internet address can all reserve', async () => {
  resetRateLimits();
  const p = await createProperty({ slug: 'busy-day', overlap: true });
  for (let n = 0; n < 15; n++) {
    const r = await call('/api/bookings', { method: 'POST', body: { property: p.slug, check_in: isoDays(30 + (n % 5)), check_out: isoDays(32 + (n % 5)), guests: 2, guest_name: `Client ${n + 1}`, guest_email: `busy${n}@example.com`, guest_phone: '+233241234567', accept_policies: true } });
    assert.equal(r.status, 201, `client ${n + 1} reserved`);
  }
});

test('admin bookings list shows paid bookings only', async () => {
  const p = await createProperty({ slug: 'paid-only', overlap: true });
  const unpaid = await reserve(p.slug, 60, 'unpaid.guest@example.com');
  const paid = await reserve(p.slug, 61, 'paid.guest@example.com');
  const cookie = await staffCookie('paidonly@example.com', ['bookings.manage']);
  assert.equal((await call(`/api/admin/bookings/${paid.booking.reference}/accept`, { method: 'POST', cookie, body: { method: 'cash' } })).status, 200);
  const list = await call(`/api/admin/bookings?q=${encodeURIComponent('guest@example.com')}`, { cookie });
  const refs = list.json.items.map((b) => b.reference);
  assert.ok(refs.includes(paid.booking.reference), 'paid booking listed');
  assert.ok(!refs.includes(unpaid.booking.reference), 'unpaid reservation hidden');
});

test('a long stay over New Year (28 Dec to 7 Jan) can be booked', async () => {
  const p = await createProperty({ slug: 'new-year', overlap: true });
  resetRateLimits();
  const r = await call('/api/bookings', { method: 'POST', body: { property: p.slug, check_in: '2026-12-28', check_out: '2027-01-07', guests: 2, guest_name: 'New Year Guest', guest_email: 'newyear@example.com', guest_phone: '+233241234567', accept_policies: true } });
  assert.equal(r.status, 201);
  assert.equal(r.json.booking.nights, 10);
});

test('payout schedule: paid today, paid out tomorrow at the usual time', async () => {
  const { expectedPayout, usualPayoutMinute } = await import('../src/services/payouts.js');
  const minute = usualPayoutMinute([{ createdAt: '2026-11-23T00:49:30Z' }, { createdAt: '2026-11-21T00:49:03Z' }, { createdAt: '2026-11-08T00:47:21Z' }]);
  assert.equal(minute, 49);
  assert.equal(expectedPayout('2026-11-22T20:44:42Z', minute).toISOString(), '2026-11-23T00:49:00.000Z');
  assert.equal(usualPayoutMinute([]), 50, 'default when there is no history');
});

test('admin devices can turn notifications on and off', async () => {
  const cookie = await staffCookie('notify@example.com', ['bookings.manage']);
  const sub = { endpoint: 'https://push.example.com/send/abc123', keys: { p256dh: 'BPublicKeyForTest', auth: 'authsecret' } };
  assert.equal((await call('/api/admin/push/subscribe', { method: 'POST', body: { subscription: sub } })).status, 401);
  const on = await call('/api/admin/push/subscribe', { method: 'POST', cookie, body: { subscription: sub, topics: ['orders', 'payouts', 'nonsense'] } });
  assert.deepEqual(on.json.topics, ['orders', 'payouts']);
  assert.deepEqual((await call('/api/admin/push/status', { method: 'POST', cookie, body: { endpoint: sub.endpoint } })).json, { subscribed: true, topics: ['orders', 'payouts'] });
  assert.equal((await call('/api/admin/push/subscribe', { method: 'POST', cookie, body: { subscription: { endpoint: 'http://insecure' } } })).status, 400);
  await call('/api/admin/push/unsubscribe', { method: 'POST', cookie, body: { endpoint: sub.endpoint } });
  assert.equal((await call('/api/admin/push/status', { method: 'POST', cookie, body: { endpoint: sub.endpoint } })).json.subscribed, false);
});

test('admin: website order of residences, and bookings open up to the last check-in date', async () => {
  const a = await createProperty({ slug: 'order-a', name: 'Order A' });
  const b = await createProperty({ slug: 'order-b', name: 'Order B' });
  const c = await createProperty({ slug: 'order-c', name: 'Order C' });
  const cookie = await staffCookie('order.admin@example.com', ['properties.manage']);
  assert.equal((await call('/api/admin/properties/order', { method: 'PUT', body: { ids: [c.id] } })).status, 401);
  assert.equal((await call('/api/admin/properties/order', { method: 'PUT', cookie, body: { ids: [c.id, c.id] } })).status, 400);
  assert.equal((await call('/api/admin/properties/order', { method: 'PUT', cookie, body: { ids: [c.id, 999999] } })).status, 400);
  // C first, A second, B last among the three.
  assert.equal((await call('/api/admin/properties/order', { method: 'PUT', cookie, body: { ids: [c.id, a.id, b.id] } })).status, 200);
  const list = await call('/api/admin/properties/order', { cookie });
  assert.deepEqual(list.json.slice(0, 3).map((r) => r.id), [c.id, a.id, b.id]);
  const site = (await call('/api/properties')).json.items.map((r) => r.slug);
  assert.deepEqual(site.slice(0, 3), ['order-c', 'order-a', 'order-b']);
  await run('UPDATE properties SET pin_order = NULL');

  // Rolling window: from today to the last check-in date, about 8 months ahead.
  const last = isoDays(245);
  await run("INSERT INTO settings (key, value) VALUES ('booking_window_end', :v) ON CONFLICT (key) DO UPDATE SET value = excluded.value", { v: JSON.stringify(last) });
  try {
    const w = (await call(`/api/properties/${a.slug}/availability?months=12`)).json;
    assert.equal(w.earliest_check_in, isoDays(0));
    assert.equal(w.last_check_in, last);
    assert.equal(w.to, isoDays(246), 'the calendar reaches the checkout after the last check-in');
  } finally {
    await run("DELETE FROM settings WHERE key = 'booking_window_end'");
  }
});
