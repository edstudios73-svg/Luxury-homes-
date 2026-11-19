import { config } from '../config.js';
import { audit, one, run, sqlNow } from '../db/index.js';
import { badRequest, conflict, HttpError, readJson, unauthorized } from '../lib/http.js';
import { Router } from '../lib/router.js';
import { burnPasswordCheck, hashPassword, randomToken, rateLimit, sha256, verifyPassword } from '../lib/security.js';
import { Validator } from '../lib/validate.js';
import { createSession, destroyAllSessions, destroySession, loadUser, permissionsFor, publicUser } from '../services/auth.js';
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


authRoutes.get('/session', (ctx) => ({ user: publicUser(ctx.user) }));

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

// Signed-in users change their own password; other devices are signed out, this one stays signed in.
authRoutes.post('/change-password', async (ctx) => {
  if (!ctx.user) throw unauthorized('Please log in to continue.');
  rateLimit(`change-password:${ctx.user.id}`, 10, 3600_000);
  const body = await readJson(ctx.req);
  const data = new Validator(body).password('new_password', { label: 'New password' }).done();
  const user = await one('SELECT id, password_hash FROM users WHERE id = :id', { id: ctx.user.id });
  if (typeof body.current_password !== 'string' || !(await verifyPassword(body.current_password, user.password_hash))) {
    throw badRequest('Your current password is incorrect.', { current_password: 'Your current password is incorrect.' });
  }
  if (body.current_password === data.new_password) throw badRequest('Choose a password different from your current one.', { new_password: 'Choose a different password.' });
  await run('UPDATE users SET password_hash = :h, updated_at = now() WHERE id = :id', { id: user.id, h: await hashPassword(data.new_password) });
  await destroyAllSessions(user.id, ctx.user.session_id);
  audit(user.id, 'user.password_changed', 'user', user.id);
  return { ok: true };
});

export { loadUser };
