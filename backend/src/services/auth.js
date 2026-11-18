// Sessions, current-user resolution and role/permission guards.
import { config } from '../config.js';
import { all, one, run, sqlNow } from '../db/index.js';
import { appendCookie, forbidden, parseCookies, serializeCookie, unauthorized } from '../lib/http.js';
import { randomToken, sha256 } from '../lib/security.js';

export const SESSION_COOKIE = 'lh_session';

export const PERMISSIONS = {
  'properties.manage': 'Manage properties, photos, pricing and availability',
  'bookings.manage': 'View and manage bookings and cancellations',
  'refunds.process': 'Approve and process refunds',
  'customers.manage': 'View and manage customer accounts',
  'reports.view': 'View reports, revenue and payment history',
  'content.manage': 'Moderate reviews and handle contact messages',
  'settings.manage': 'Edit company contact details and booking policy',
  'staff.manage': 'Manage staff accounts and permissions',
};

export async function createSession(res, user, req) {
  const token = randomToken(32);
  const ttlMs = config.sessionTtlHours * 3600_000;
  await run(
    'INSERT INTO sessions (id, user_id, ip, user_agent, expires_at) VALUES (:id, :userId, :ip, :ua, :exp)',
    {
      id: sha256(token),
      userId: user.id,
      ip: req.socket.remoteAddress || null,
      ua: String(req.headers['user-agent'] || '').slice(0, 300),
      exp: sqlNow(new Date(Date.now() + ttlMs)),
    },
  );
  await run("UPDATE users SET last_login_at = now() WHERE id = :id", { id: user.id });
  appendCookie(res, serializeCookie(SESSION_COOKIE, token, { maxAge: ttlMs / 1000 }));
}

export async function destroySession(req, res) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (token) await run('DELETE FROM sessions WHERE id = :id', { id: sha256(token) });
  appendCookie(res, serializeCookie(SESSION_COOKIE, '', { maxAge: 0 }));
}

export async function destroyAllSessions(userId, exceptSessionId = null) {
  await run('DELETE FROM sessions WHERE user_id = :userId AND id IS DISTINCT FROM :keep', { userId, keep: exceptSessionId });
}

/** Resolves the logged-in user for a request (or null). */
export async function loadUser(req) {
  const token = parseCookies(req)[SESSION_COOKIE];
  if (!token || token.length > 100) return null;
  const sessionId = sha256(token);
  const row = await one(
    `SELECT u.id, u.email, u.full_name, u.phone, u.role, u.status, u.email_verified_at, s.id AS session_id, s.last_seen_at
     FROM sessions s JOIN users u ON u.id = s.user_id
     WHERE s.id = :sessionId AND s.expires_at > now()`,
    { sessionId },
  );
  if (!row || row.status !== 'active') return null;
  // Touch the session at most every 5 minutes.
  if (Date.now() - new Date(row.last_seen_at).getTime() > 300_000) {
    await run("UPDATE sessions SET last_seen_at = now() WHERE id = :id", { id: sessionId });
  }
  row.permissions = await permissionsFor(row);
  return row;
}

export async function permissionsFor(user) {
  if (user.role === 'admin') return Object.keys(PERMISSIONS);
  if (user.role !== 'staff') return [];
  return (await all('SELECT permission FROM staff_permissions WHERE user_id = :id', { id: user.id })).map((r) => r.permission);
}

export function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    email: u.email,
    full_name: u.full_name,
    phone: u.phone,
    role: u.role,
    email_verified: Boolean(u.email_verified_at) || !config.requireEmailVerification,
    permissions: u.permissions || [],
  };
}

// ---- Route guards (used as router middleware) ----
export const requireUser = (ctx) => {
  if (!ctx.user) throw unauthorized();
};

export const requireVerifiedUser = (ctx) => {
  if (!ctx.user) throw unauthorized();
  if (config.requireEmailVerification && !ctx.user.email_verified_at) throw forbidden('Please verify your email address before making a reservation.');
};

export const requireStaff = (ctx) => {
  if (!ctx.user) throw unauthorized();
  if (ctx.user.role !== 'staff' && ctx.user.role !== 'admin') throw forbidden();
};

export const requirePermission = (permission) => (ctx) => {
  requireStaff(ctx);
  if (!ctx.user.permissions.includes(permission)) throw forbidden();
};
