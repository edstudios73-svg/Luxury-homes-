import { config } from '../config.js';
import { audit, one, run, sqlNow } from '../db/index.js';
import { badRequest, conflict, HttpError, readJson, unauthorized } from '../lib/http.js';
import { Router } from '../lib/router.js';
import { burnPasswordCheck, hashPassword, randomToken, rateLimit, sha256, verifyPassword } from '../lib/security.js';
import { Validator } from '../lib/validate.js';
import { createSession, destroyAllSessions, destroySession, loadUser, permissionsFor, publicUser, requireUser } from '../services/auth.js';
import { sendEmailLater } from '../services/notifications.js';

export const authRoutes = new Router();

async function issueToken(userId, purpose, hours) {
  const token = randomToken(32);
  await run("UPDATE auth_tokens SET used_at = now() WHERE user_id = :userId AND purpose = :purpose AND used_at IS NULL", { userId, purpose });
  await run('INSERT INTO auth_tokens (user_id, purpose, token_hash, expires_at) VALUES (:userId, :purpose, :hash, :exp)', {
    userId, purpose, hash: sha256(token), exp: sqlNow(new Date(Date.now() + hours * 3600_000)),
  });
  return token;
}

async function consumeToken(token, purpose) {
  if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
  const row = await one(
    "SELECT * FROM auth_tokens WHERE token_hash = :hash AND purpose = :purpose AND used_at IS NULL AND expires_at > now()",
    { hash: sha256(token), purpose },
  );
  if (!row) return null;
  await run("UPDATE auth_tokens SET used_at = now() WHERE id = :id", { id: row.id });
  return row;
}

async function sendVerification(user) {
  const token = await issueToken(user.id, 'verify_email', 48);
  sendEmailLater({
    to: user.email,
    subject: 'Verify your email for Aurelia Residence',
    text: `Hello ${user.full_name},\n\nConfirm your email address to start booking:\n${config.appUrl}/verify-email?token=${token}\n\nThis link expires in 48 hours. If you did not create an account, you can ignore this email.\n\nAurelia Residence`,
  });
}

authRoutes.get('/session', (ctx) => ({ user: publicUser(ctx.user) }));

authRoutes.post('/register', async (ctx) => {
  rateLimit(`register:${ctx.ip}`, 10, 3600_000);
  const v = new Validator(await readJson(ctx.req))
    .string('full_name', { min: 2, max: 120, label: 'Full name' })
    .email('email')
    .phone('phone')
    .password('password');
  const data = v.done();
  if (await one('SELECT 1 AS x FROM users WHERE email = :email', { email: data.email })) {
    throw conflict('An account with this email already exists. Log in or reset your password.', 'EMAIL_TAKEN');
  }
  const { lastInsertRowid } = await run(
    "INSERT INTO users (email, password_hash, full_name, phone, role) VALUES (:email, :hash, :name, :phone, 'customer') RETURNING id",
    { email: data.email, hash: await hashPassword(data.password), name: data.full_name, phone: data.phone },
  );
  const user = await one('SELECT * FROM users WHERE id = :id', { id: Number(lastInsertRowid) });
  await sendVerification(user);
  await createSession(ctx.res, user, ctx.req);
  audit(user.id, 'user.register', 'user', user.id);
  ctx.status = 201;
  return { user: publicUser({ ...user, permissions: [] }) };
});

authRoutes.post('/login', async (ctx) => {
  const body = await readJson(ctx.req);
  const email = String(body.email || '').trim().toLowerCase();
  rateLimit(`login-ip:${ctx.ip}`, 30, 15 * 60_000);
  rateLimit(`login-email:${email}`, 8, 15 * 60_000);
  if (!email || typeof body.password !== 'string' || !body.password) throw badRequest('Enter your email and password.');
  const user = await one('SELECT * FROM users WHERE email = :email', { email });
  if (!user) {
    await burnPasswordCheck(body.password);
    throw unauthorized('Email or password is incorrect.');
  }
  if (!(await verifyPassword(body.password, user.password_hash))) {
    audit(user.id, 'user.login_failed', 'user', user.id, { ip: ctx.ip });
    throw unauthorized('Email or password is incorrect.');
  }
  if (user.status !== 'active') throw new HttpError(403, 'This account is suspended. Contact us for help.', 'ACCOUNT_SUSPENDED');
  await createSession(ctx.res, user, ctx.req);
  audit(user.id, 'user.login', 'user', user.id, { ip: ctx.ip });
  return { user: publicUser({ ...user, permissions: await permissionsFor(user) }) };
});

authRoutes.post('/logout', async (ctx) => {
  await destroySession(ctx.req, ctx.res);
  return { ok: true };
});

authRoutes.post('/verify-email', async (ctx) => {
  rateLimit(`verify:${ctx.ip}`, 20, 3600_000);
  const { token } = await readJson(ctx.req);
  const row = await consumeToken(token, 'verify_email');
  if (!row) throw badRequest('This verification link is invalid or has expired. Request a new one from your dashboard.');
  await run("UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()), updated_at = now() WHERE id = :id", { id: row.user_id });
  return { ok: true };
});

authRoutes.post('/resend-verification', requireUser, async (ctx) => {
  rateLimit(`resend:${ctx.user.id}`, 3, 3600_000);
  if (ctx.user.email_verified_at) return { ok: true, already_verified: true };
  await sendVerification(ctx.user);
  return { ok: true };
});

authRoutes.post('/forgot-password', async (ctx) => {
  rateLimit(`forgot:${ctx.ip}`, 5, 3600_000);
  const data = new Validator(await readJson(ctx.req)).email('email').done();
  const user = await one("SELECT * FROM users WHERE email = :email AND status = 'active'", { email: data.email });
  if (user) {
    const token = await issueToken(user.id, 'reset_password', 1);
    sendEmailLater({
      to: user.email,
      subject: 'Reset your Aurelia Residence password',
      text: `Hello ${user.full_name},\n\nReset your password using this link (valid for 1 hour):\n${config.appUrl}/reset-password?token=${token}\n\nIf you did not request this, you can ignore this email.\n\nAurelia Residence`,
    });
  }
  // Same response either way so emails cannot be enumerated.
  return { ok: true };
});

authRoutes.post('/reset-password', async (ctx) => {
  rateLimit(`reset:${ctx.ip}`, 10, 3600_000);
  const body = await readJson(ctx.req);
  const data = new Validator(body).password('password').done();
  const row = await consumeToken(body.token, 'reset_password');
  if (!row) throw badRequest('This reset link is invalid or has expired. Request a new one.');
  await run("UPDATE users SET password_hash = :h, updated_at = now() WHERE id = :id", { id: row.user_id, h: await hashPassword(data.password) });
  await destroyAllSessions(row.user_id);
  audit(row.user_id, 'user.password_reset', 'user', row.user_id);
  return { ok: true };
});

export { loadUser };
