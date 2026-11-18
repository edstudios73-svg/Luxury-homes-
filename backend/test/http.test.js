import assert from 'node:assert/strict';
import { after, before, test } from 'node:test';
import { createProperty, one, run } from './helpers.js';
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

test('registration validates input server-side', async () => {
  const r = await call('/api/auth/register', { method: 'POST', body: { full_name: 'A', email: 'not-an-email', phone: '12', password: 'short' } });
  assert.equal(r.status, 400);
  assert.ok(r.json.error.details.email);
  assert.ok(r.json.error.details.password);
  assert.ok(r.json.error.details.phone);
});

test('registration hashes the password and starts a session', async () => {
  resetRateLimits();
  const r = await call('/api/auth/register', { method: 'POST', body: { full_name: 'Kofi Mensah', email: 'kofi@example.com', phone: '+233241234567', password: 'goodpassword1' } });
  assert.equal(r.status, 201);
  const row = await one("SELECT password_hash FROM users WHERE email = 'kofi@example.com'");
  assert.match(row.password_hash, /^scrypt\$/);
  const cookie = cookieOf(r);
  assert.match(r.headers.get('set-cookie'), /HttpOnly/);
  const session = await call('/api/auth/session', { cookie });
  assert.equal(session.json.user.email, 'kofi@example.com');
  // Unverified customers cannot reserve
  const book = await call('/api/bookings', { method: 'POST', cookie, body: {} });
  assert.equal(book.status, 403);
});

test('login rejects wrong passwords with a generic message', async () => {
  resetRateLimits();
  const r = await call('/api/auth/login', { method: 'POST', body: { email: 'kofi@example.com', password: 'wrongpassword1' } });
  assert.equal(r.status, 401);
  assert.equal(r.json.error.message, 'Email or password is incorrect.');
});

test('admin API requires a staff session and the right permission', async () => {
  resetRateLimits();
  assert.equal((await call('/api/admin/overview')).status, 401);
  const login = await call('/api/auth/login', { method: 'POST', body: { email: 'kofi@example.com', password: 'goodpassword1' } });
  const customerCookie = cookieOf(login);
  assert.equal((await call('/api/admin/overview', { cookie: customerCookie })).status, 403);

  await run("INSERT INTO users (email, password_hash, full_name, role, email_verified_at) VALUES ('staff@example.com', :h, 'Staff', 'staff', now())", { h: await hashPassword('staffpassword1') });
  const staffId = (await one("SELECT id FROM users WHERE email = 'staff@example.com'")).id;
  await run("INSERT INTO staff_permissions (user_id, permission) VALUES (:id, 'bookings.manage')", { id: staffId });
  const staffLogin = await call('/api/auth/login', { method: 'POST', body: { email: 'staff@example.com', password: 'staffpassword1' } });
  const staffCookie = cookieOf(staffLogin);
  assert.equal((await call('/api/admin/bookings', { cookie: staffCookie })).status, 200);
  assert.equal((await call('/api/admin/properties', { cookie: staffCookie })).status, 403);
  assert.equal((await call('/api/admin/staff', { cookie: staffCookie })).status, 403);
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
