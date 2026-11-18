// Customer self-service: profile, bookings, saved properties, notifications, reviews.
import { all, audit, one, run } from '../db/index.js';
import { badRequest, conflict, notFound, readJson, unauthorized } from '../lib/http.js';
import { Router } from '../lib/router.js';
import { hashPassword, rateLimit, verifyPassword } from '../lib/security.js';
import { pageParams, Validator } from '../lib/validate.js';
import { destroyAllSessions, publicUser, requireUser } from '../services/auth.js';
import { cancelBooking, findBookingForUser, serializeBooking } from '../services/bookings.js';
import { toCard } from '../services/properties.js';

export const accountRoutes = new Router();

const STATUS_GROUPS = {
  upcoming: "b.status = 'confirmed' AND b.check_in >= current_date",
  pending: "b.status IN ('pending_payment', 'payment_processing')",
  confirmed: "b.status = 'confirmed'",
  completed: "b.status = 'completed'",
  cancelled: "b.status IN ('cancelled', 'expired')",
};

accountRoutes.get('/me', requireUser, (ctx) => ({ user: publicUser(ctx.user) }));

accountRoutes.put('/me', requireUser, async (ctx) => {
  const data = new Validator(await readJson(ctx.req))
    .string('full_name', { min: 2, max: 120, label: 'Full name' })
    .phone('phone')
    .done();
  await run("UPDATE users SET full_name = :full_name, phone = :phone, updated_at = now() WHERE id = :id", { ...data, id: ctx.user.id });
  return { user: publicUser({ ...ctx.user, ...data }) };
});

accountRoutes.post('/me/password', requireUser, async (ctx) => {
  rateLimit(`pwchange:${ctx.user.id}`, 5, 3600_000);
  const body = await readJson(ctx.req);
  const data = new Validator(body).password('new_password', { label: 'New password' }).done();
  const row = await one('SELECT password_hash FROM users WHERE id = :id', { id: ctx.user.id });
  if (typeof body.current_password !== 'string' || !(await verifyPassword(body.current_password, row.password_hash))) {
    throw unauthorized('Your current password is incorrect.');
  }
  await run("UPDATE users SET password_hash = :h, updated_at = now() WHERE id = :id", { id: ctx.user.id, h: await hashPassword(data.new_password) });
  await destroyAllSessions(ctx.user.id, ctx.user.session_id);
  audit(ctx.user.id, 'user.password_change', 'user', ctx.user.id);
  return { ok: true };
});

accountRoutes.get('/me/overview', requireUser, async (ctx) => {
  const id = ctx.user.id;
  const stats = await one(
    `SELECT
       SUM(CASE WHEN status = 'confirmed' AND check_in >= current_date THEN 1 ELSE 0 END) AS upcoming,
       SUM(CASE WHEN status IN ('pending_payment', 'payment_processing') THEN 1 ELSE 0 END) AS pending,
       SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed,
       SUM(CASE WHEN status IN ('confirmed', 'completed') THEN nights ELSE 0 END) AS nights
     FROM bookings WHERE user_id = :id`,
    { id },
  );
  const upcoming = await all("SELECT * FROM bookings b WHERE user_id = :id AND status IN ('confirmed', 'pending_payment', 'payment_processing') AND check_out >= current_date ORDER BY check_in LIMIT 3", { id });
  const recent = await all('SELECT * FROM bookings WHERE user_id = :id ORDER BY created_at DESC LIMIT 5', { id });
  const unread = (await one('SELECT COUNT(*) AS n FROM notifications WHERE user_id = :id AND read_at IS NULL', { id })).n;
  const saved = (await one('SELECT COUNT(*) AS n FROM saved_properties WHERE user_id = :id', { id })).n;
  return {
    stats: { upcoming: stats.upcoming || 0, pending: stats.pending || 0, completed: stats.completed || 0, nights: stats.nights || 0, saved, unread },
    upcoming: await Promise.all(upcoming.map(async (b) => await serializeBooking(b))),
    recent: await Promise.all(recent.map(async (b) => await serializeBooking(b))),
  };
});

accountRoutes.get('/me/bookings', requireUser, async (ctx) => {
  const group = ctx.query.get('status');
  const where = ['b.user_id = :id'];
  if (group && STATUS_GROUPS[group]) where.push(STATUS_GROUPS[group]);
  const { size, offset, page } = pageParams(ctx.query, { defaultSize: 10 });
  const total = (await one(`SELECT COUNT(*) AS n FROM bookings b WHERE ${where.join(' AND ')}`, { id: ctx.user.id })).n;
  const rows = await all(`SELECT * FROM bookings b WHERE ${where.join(' AND ')} ORDER BY b.check_in DESC LIMIT :size OFFSET :offset`, { id: ctx.user.id, size, offset });
  return { total, page, items: await Promise.all(rows.map(async (b) => await serializeBooking(b))) };
});

accountRoutes.get('/me/bookings/:reference', requireUser, async (ctx) => {
  const b = await findBookingForUser(ctx.params.reference, ctx.user);
  if (!b || b.user_id !== ctx.user.id) throw notFound('Booking not found.');
  return { booking: await serializeBooking(b) };
});

accountRoutes.post('/me/bookings/:reference/cancel', requireUser, async (ctx) => {
  const b = await findBookingForUser(ctx.params.reference, ctx.user);
  if (!b || b.user_id !== ctx.user.id) throw notFound('Booking not found.');
  const body = await readJson(ctx.req);
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
  const result = await cancelBooking(b, ctx.user, { reason });
  return { ...result, booking: await serializeBooking(await one('SELECT * FROM bookings WHERE id = :id', { id: b.id })) };
});

accountRoutes.post('/me/bookings/:reference/review', requireUser, async (ctx) => {
  const b = await findBookingForUser(ctx.params.reference, ctx.user);
  if (!b || b.user_id !== ctx.user.id) throw notFound('Booking not found.');
  if (b.status !== 'completed') throw badRequest('You can review a stay once it is completed.');
  if (await one('SELECT 1 AS x FROM reviews WHERE booking_id = :id', { id: b.id })) throw conflict('You have already reviewed this stay.');
  const data = new Validator(await readJson(ctx.req))
    .int('rating', { min: 1, max: 5, label: 'Rating' })
    .string('comment', { min: 10, max: 2000, label: 'Review' })
    .done();
  await run('INSERT INTO reviews (booking_id, user_id, property_id, rating, comment) VALUES (:b, :u, :p, :rating, :comment)', {
    b: b.id, u: ctx.user.id, p: b.property_id, ...data,
  });
  ctx.status = 201;
  return { ok: true };
});

accountRoutes.get('/me/saved', requireUser, async (ctx) =>
  (await all(
    "SELECT p.* FROM saved_properties s JOIN properties p ON p.id = s.property_id WHERE s.user_id = :id AND p.status = 'published' ORDER BY s.created_at DESC",
    { id: ctx.user.id },
  )).map(toCard).reduce(async (acc, p) => [...(await acc), await p], []),
);

accountRoutes.get('/me/saved/ids', requireUser, async (ctx) =>
  (await all('SELECT property_id FROM saved_properties WHERE user_id = :id', { id: ctx.user.id })).map((r) => r.property_id),
);

accountRoutes.post('/me/saved/:propertyId', requireUser, async (ctx) => {
  const p = await one("SELECT id FROM properties WHERE id = :id AND status = 'published'", { id: Number(ctx.params.propertyId) });
  if (!p) throw notFound('Property not found.');
  await run('INSERT INTO saved_properties (user_id, property_id) VALUES (:u, :p) ON CONFLICT DO NOTHING', { u: ctx.user.id, p: p.id });
  return { saved: true };
});

accountRoutes.delete('/me/saved/:propertyId', requireUser, async (ctx) => {
  await run('DELETE FROM saved_properties WHERE user_id = :u AND property_id = :p', { u: ctx.user.id, p: Number(ctx.params.propertyId) });
  return { saved: false };
});

accountRoutes.get('/me/notifications', requireUser, async (ctx) => ({
  unread: (await one('SELECT COUNT(*) AS n FROM notifications WHERE user_id = :id AND read_at IS NULL', { id: ctx.user.id })).n,
  items: await all('SELECT id, type, title, body, link, read_at, created_at FROM notifications WHERE user_id = :id ORDER BY created_at DESC, id DESC LIMIT 50', { id: ctx.user.id }),
}));

accountRoutes.post('/me/notifications/read', requireUser, async (ctx) => {
  const { ids } = await readJson(ctx.req);
  if (Array.isArray(ids) && ids.length) {
    for (const id of ids.slice(0, 100)) {
      await run("UPDATE notifications SET read_at = now() WHERE id = :id AND user_id = :u AND read_at IS NULL", { id: Number(id), u: ctx.user.id });
    }
  } else {
    await run("UPDATE notifications SET read_at = now() WHERE user_id = :u AND read_at IS NULL", { u: ctx.user.id });
  }
  return { ok: true };
});
