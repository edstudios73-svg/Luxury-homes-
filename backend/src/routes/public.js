import { all, one, run } from '../db/index.js';
import { notFound, readJson } from '../lib/http.js';
import { Router } from '../lib/router.js';
import { rateLimit } from '../lib/security.js';
import { isIsoDate, pageParams, Validator } from '../lib/validate.js';
import { quoteStay } from '../services/bookings.js';
import { availabilityWindow, CATEGORIES, findPublishedBySlug, searchProperties, toCard, toDetail } from '../services/properties.js';
import { publicSettings } from '../services/settings.js';

export const publicRoutes = new Router();

publicRoutes.get('/settings', async () => await publicSettings());

publicRoutes.get('/amenities', async () => await all('SELECT code, name, icon FROM amenities ORDER BY name'));

publicRoutes.get('/properties', async (ctx) => {
  const q = ctx.query;
  const list = (k) => (q.get(k) || '').split(',').map((s) => s.trim()).filter(Boolean);
  const int = (k) => { const n = Number.parseInt(q.get(k) || '', 10); return Number.isFinite(n) && n > 0 ? n : null; };
  const cedis = (k) => { const n = Number(q.get(k)); return q.get(k) && Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null; };
  const checkIn = q.get('check_in');
  const checkOut = q.get('check_out');
  const filters = {
    destination: (q.get('destination') || '').trim().slice(0, 80),
    guests: int('guests'),
    bedrooms: int('bedrooms'),
    bathrooms: int('bathrooms'),
    priceMin: cedis('price_min'),
    priceMax: cedis('price_max'),
    categories: list('category'),
    amenities: list('amenities'),
    sort: q.get('sort') || 'recommended',
    ...(isIsoDate(checkIn) && isIsoDate(checkOut) && checkOut > checkIn ? { checkIn, checkOut } : {}),
  };
  const { page, size, offset } = pageParams(q, { defaultSize: 9, maxSize: 30 });
  const result = await searchProperties(filters, { offset, size });
  return { ...result, page, page_size: size, has_more: offset + result.items.length < result.total };
});

publicRoutes.get('/properties/featured', async () => {
  const rows = await all("SELECT * FROM properties WHERE status = 'published' ORDER BY featured DESC, created_at DESC LIMIT 6");
  return Promise.all(rows.map(toCard));
});

publicRoutes.get('/properties/:slug', async (ctx) => {
  const p = await findPublishedBySlug(ctx.params.slug);
  if (!p) throw notFound('This property is not available.');
  const related = await all("SELECT * FROM properties WHERE status = 'published' AND id <> :id AND (category = :c OR city = :city) ORDER BY featured DESC LIMIT 3", { id: p.id, c: p.category, city: p.city });
  return { property: await toDetail(p), related: await Promise.all(related.map(toCard)) };
});

publicRoutes.get('/properties/:slug/availability', async (ctx) => {
  const p = await findPublishedBySlug(ctx.params.slug);
  if (!p) throw notFound('This property is not available.');
  const from = ctx.query.get('from');
  const months = Math.min(12, Math.max(1, Number(ctx.query.get('months')) || 3));
  return await availabilityWindow(p, isIsoDate(from) ? from : null, months);
});

publicRoutes.post('/properties/:slug/quote', async (ctx) => {
  rateLimit(`quote:${ctx.ip}`, 120, 60_000);
  const p = await findPublishedBySlug(ctx.params.slug);
  if (!p) throw notFound('This property is not available.');
  const body = await readJson(ctx.req);
  return await quoteStay(p, { checkIn: body.check_in, checkOut: body.check_out, guests: body.guests });
});

publicRoutes.get('/categories', async () => {
  const counts = Object.fromEntries((await all("SELECT category, COUNT(*) AS n FROM properties WHERE status = 'published' GROUP BY category")).map((r) => [r.category, r.n]));
  return Promise.all(Object.entries(CATEGORIES).map(async ([key, c]) => {
    const cover = await one(
      `SELECT i.url FROM property_images i JOIN properties p ON p.id = i.property_id
       WHERE p.category = :key AND p.status = 'published' ORDER BY p.featured DESC, i.is_cover DESC, i.sort_order LIMIT 1`,
      { key },
    );
    return { key, label: c.label, type: c.type, count: counts[key] || 0, cover_image: cover?.url || null };
  }));
});

// Destinations are derived from the live inventory — never invented.
publicRoutes.get('/destinations', async () => {
  const rows = await all(
    `SELECT city, area, COUNT(*) AS properties, MIN(nightly_rate) AS from_rate FROM properties
     WHERE status = 'published' GROUP BY city, area ORDER BY properties DESC, area LIMIT 12`,
  );
  return Promise.all(rows.map(async (r) => {
    const cover = await one(
      `SELECT i.url FROM property_images i JOIN properties p ON p.id = i.property_id
       WHERE p.city = :city AND p.area = :area AND p.status = 'published' ORDER BY p.featured DESC, i.is_cover DESC, i.sort_order LIMIT 1`,
      r,
    );
    return { ...r, cover_image: cover?.url || null };
  }));
});

// Testimonials are approved, featured reviews written by guests after completed stays.
publicRoutes.get('/testimonials', async () =>
  (await all(
    `SELECT r.rating, r.comment, r.created_at, u.full_name, p.name AS property_name, p.area, b.check_in
     FROM reviews r JOIN users u ON u.id = r.user_id JOIN properties p ON p.id = r.property_id JOIN bookings b ON b.id = r.booking_id
     WHERE r.status = 'approved' AND r.featured ORDER BY r.created_at DESC LIMIT 9`,
  )).map((t) => ({
    rating: t.rating,
    comment: t.comment,
    // First name and initial only, to protect guest privacy.
    author: t.full_name.split(/\s+/).map((part, i) => (i === 0 ? part : `${part[0]}.`)).slice(0, 2).join(' '),
    property_name: t.property_name,
    area: t.area,
    stayed: t.check_in.slice(0, 7),
  })),
);

publicRoutes.get('/properties/:slug/reviews', async (ctx) => {
  const p = await findPublishedBySlug(ctx.params.slug);
  if (!p) throw notFound();
  const rows = await all(
    `SELECT r.rating, r.comment, r.created_at, u.full_name FROM reviews r JOIN users u ON u.id = r.user_id
     WHERE r.property_id = :id AND r.status = 'approved' ORDER BY r.created_at DESC LIMIT 20`,
    { id: p.id },
  );
  const stats = await one("SELECT COUNT(*) AS count, ROUND(AVG(rating), 1) AS average FROM reviews WHERE property_id = :id AND status = 'approved'", { id: p.id });
  return { ...stats, items: rows.map((r) => ({ rating: r.rating, comment: r.comment, created_at: r.created_at, author: r.full_name.split(/\s+/)[0] })) };
});

publicRoutes.post('/contact', async (ctx) => {
  rateLimit(`contact:${ctx.ip}`, 5, 3600_000);
  const body = await readJson(ctx.req);
  if (body.website) return { ok: true }; // honeypot field filled → silently drop
  const data = new Validator(body)
    .string('name', { min: 2, max: 120, label: 'Name' })
    .email('email')
    .phone('phone', { required: false })
    .string('subject', { min: 2, max: 150, label: 'Subject' })
    .string('message', { min: 10, max: 4000, label: 'Message' })
    .done();
  await run('INSERT INTO contact_messages (name, email, phone, subject, message) VALUES (:name, :email, :phone, :subject, :message)', data);
  ctx.status = 201;
  return { ok: true };
});
