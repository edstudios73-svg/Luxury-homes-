// Vercel serverless entry point. Every /api/* request is routed here (see vercel.json) and handled by
// the same API code the standalone server uses. Migrations run once per cold start; maintenance
// (releasing expired holds, completing finished stays) runs from the daily cron and opportunistically
// at most once a minute per instance.
import { config } from '../backend/src/config.js';
import { seedDemoIfEmpty } from '../backend/src/db/demo.js';
import { all, initDb, one, run, transaction } from '../backend/src/db/index.js';
import { readJson, sendJson } from '../backend/src/lib/http.js';
import { hashPassword, safeEqual } from '../backend/src/lib/security.js';
import { propertyPageHtml, residencesPageHtml } from '../backend/src/lib/page-meta.js';
import { handleApi } from '../backend/src/server.js';
import { runMaintenance } from '../backend/src/services/jobs.js';

let ready;

// Canonical site address: APP_URL, else the production domain Vercel assigns.
const siteUrl = () => config.appUrl;
let lastMaintenance = 0;

function ensureReady() {
  if (!config.databaseUrl) return Promise.resolve();
  ready ??= initDb()
    // Optional: show the labelled demo residences on a brand-new, empty database.
    .then(() => (process.env.SEED_DEMO_IF_EMPTY === '1' ? seedDemoIfEmpty() : 0))
    .catch((err) => {
      ready = undefined; // retry on the next request
      throw err;
    });
  return ready;
}

export default async function handler(req, res) {
  const url = new URL(req.url, 'http://localhost');

  // The residences list is rendered here with its first page of results inside, so cards and photos
  // appear at once. Cached at the edge and served stale while a fresh copy is made in the background.
  if (url.pathname === '/residences' || url.pathname === '/residences/') {
    let html;
    try {
      await ensureReady();
      html = await residencesPageHtml(siteUrl(req));
    } catch {
      html = await residencesPageHtml(siteUrl(req)).catch(() => '');
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=0, s-maxage=60, stale-while-revalidate=86400' });
    return res.end(html);
  }

  // Residence pages are rendered here so shared links show that residence's photo, name and price.
  const residence = /^\/properties\/([a-z0-9-]{1,100})\/?$/.exec(url.pathname);
  if (residence) {
    let html;
    try {
      await ensureReady();
      html = await propertyPageHtml(residence[1], siteUrl(req));
    } catch {
      html = await propertyPageHtml('', siteUrl(req));
    }
    res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'public, max-age=0, s-maxage=300, stale-while-revalidate=86400' });
    return res.end(html);
  }

  try {
    await ensureReady();
  } catch (err) {
    console.error('[api] database initialisation failed:', err.message);
    return sendJson(res, 503, { error: { code: 'DATABASE_UNAVAILABLE', message: 'The booking service is temporarily unavailable. Please try again shortly.' } });
  }

  // Vercel Cron: GET /api/cron/maintenance with Authorization: Bearer $CRON_SECRET
  if (url.pathname === '/api/cron/maintenance') {
    const auth = req.headers.authorization || '';
    if (!process.env.CRON_SECRET || !safeEqual(auth, `Bearer ${process.env.CRON_SECRET}`)) {
      return sendJson(res, 401, { error: { code: 'UNAUTHORIZED', message: 'Unauthorized.' } });
    }
    await runMaintenance();
    return sendJson(res, 200, { ok: true });
  }

  // One-time setup: promote an existing account to administrator while no administrator exists.
  // POST /api/setup/promote-admin  {"email": "...", "password"?: "..."}  with Authorization: Bearer $CRON_SECRET
  if (url.pathname === '/api/setup/promote-admin' && req.method === 'POST') {
    const auth = req.headers.authorization || '';
    if (!process.env.CRON_SECRET || !safeEqual(auth, `Bearer ${process.env.CRON_SECRET}`)) {
      return sendJson(res, 401, { error: { code: 'UNAUTHORIZED', message: 'Unauthorized.' } });
    }
    const { email, password } = await readJson(req).catch(() => ({}));
    if (typeof email !== 'string' || !email.includes('@')) return sendJson(res, 400, { error: { code: 'VALIDATION_ERROR', message: 'Provide an email.' } });
    if (await one("SELECT 1 AS x FROM users WHERE role = 'admin' LIMIT 1")) {
      return sendJson(res, 409, { error: { code: 'ADMIN_EXISTS', message: 'An administrator already exists. Manage staff from the admin dashboard.' } });
    }
    // With a password, the account is created (or its password set) at the same time.
    if (password !== undefined) {
      if (typeof password !== 'string' || password.length < 10 || password.length > 200) {
        return sendJson(res, 400, { error: { code: 'VALIDATION_ERROR', message: 'The password must be 10 to 200 characters.' } });
      }
      const hash = await hashPassword(password);
      const updated = await run('UPDATE users SET password_hash = :hash, updated_at = now() WHERE lower(email) = lower(:email)', { email, hash });
      if (!updated.changes) {
        await run("INSERT INTO users (email, password_hash, full_name, role, email_verified_at) VALUES (lower(:email), :hash, 'Aurelia Residence', 'admin', now()) RETURNING id", { email, hash });
      }
    }
    const r = await run("UPDATE users SET role = 'admin', email_verified_at = COALESCE(email_verified_at, now()), updated_at = now() WHERE lower(email) = lower(:email)", { email });
    if (!r.changes) return sendJson(res, 404, { error: { code: 'NOT_FOUND', message: 'No account with that email. Include a password to create it.' } });
    await run("DELETE FROM sessions WHERE user_id = (SELECT id FROM users WHERE lower(email) = lower(:email))", { email });
    return sendJson(res, 200, { ok: true, promoted: email });
  }

  // One-off: clear all client bookings and everything attached to them (payments, receipts, invoices,
  // reviews, emails) so the site starts fresh. Residences, settings and staff are kept.
  // POST /api/setup/reset-bookings {"dry_run": true} returns counts and a backup of the rows;
  // {"confirm": "DELETE ALL BOOKINGS"} deletes. Authorization: Bearer $CRON_SECRET
  if (url.pathname === '/api/setup/reset-bookings' && req.method === 'POST') {
    const auth = req.headers.authorization || '';
    if (!process.env.CRON_SECRET || !safeEqual(auth, `Bearer ${process.env.CRON_SECRET}`)) {
      return sendJson(res, 401, { error: { code: 'UNAUTHORIZED', message: 'Unauthorized.' } });
    }
    const body = await readJson(req).catch(() => ({}));
    const TABLES = ['refunds', 'reviews', 'invoices', 'payments', 'payment_sessions', 'bookings', 'payment_events', 'sandbox_transactions', 'email_outbox', 'notifications'];
    const counts = {};
    for (const t of TABLES) counts[t] = (await one(`SELECT COUNT(*) AS n FROM ${t}`)).n;
    if (body.dry_run) {
      const backup = {};
      for (const t of TABLES) backup[t] = await all(`SELECT * FROM ${t}`);
      return sendJson(res, 200, { counts, backup });
    }
    if (body.confirm !== 'DELETE ALL BOOKINGS') return sendJson(res, 400, { error: { code: 'CONFIRM', message: 'Send confirm.' } });
    await transaction(async () => {
      for (const t of TABLES) await run(`DELETE FROM ${t}`);
      await run('ALTER SEQUENCE receipt_number_seq RESTART WITH 1');
      await run('ALTER SEQUENCE invoice_number_seq RESTART WITH 1');
    });
    const after = {};
    for (const t of TABLES) after[t] = (await one(`SELECT COUNT(*) AS n FROM ${t}`)).n;
    return sendJson(res, 200, { ok: true, deleted: counts, now: after });
  }

  if (config.databaseUrl && Date.now() - lastMaintenance > 60_000) {
    lastMaintenance = Date.now();
    runMaintenance().catch((err) => console.error('[jobs]', err.message));
  }
  return handleApi(req, res, url);
}
