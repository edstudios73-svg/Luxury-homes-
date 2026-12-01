// Private administration API. Every route requires a staff/admin session and a specific permission.
import { all, audit, one, run, transaction } from '../db/index.js';
import { badRequest, conflict, forbidden, notFound, readBody, readJson, sendText } from '../lib/http.js';
import { Router } from '../lib/router.js';
import { hashPassword } from '../lib/security.js';
import { isIsoDate, pageParams, slugify, Validator } from '../lib/validate.js';
import { PERMISSIONS, requirePermission, requireStaff } from '../services/auth.js';
import { cancelBooking, serializeBooking, STATUS_LABELS } from '../services/bookings.js';
import { sendEmailLater } from '../services/notifications.js';
import { acceptBooking, approveMomoTransfer, documentsReference, normaliseGhanaPhone, pendingMomoTransfers, rejectMomoTransfer, STAFF_METHOD_CODES } from '../services/checkout.js';
import { processRefund } from '../services/payments.js';
import { amenitiesFor, CATEGORIES, feesFor, imagesFor } from '../services/properties.js';
import { getAllSettings, setSetting } from '../services/settings.js';
import { deleteImageFile, MAX_UPLOAD_BYTES, saveImage } from '../services/uploads.js';
import { config } from '../config.js';
import { paystackApi } from '../payments/paystack.js';
import { expectedPayout, recentSettlements, usualPayoutMinute } from '../services/payouts.js';
import { checkDestination, walletOverview, withdraw } from '../services/moolre-wallet.js';
import { pushConfigured, removeSubscription, saveSubscription, sendTest, subscriptionFor, TOPICS } from '../services/push.js';

export const adminRoutes = new Router();
const can = requirePermission;

// The admin works with paid bookings only. Unpaid reservations stay out of every list and count.
const PAID_SQL = `(b.status IN ('confirmed', 'completed') OR (b.status = 'cancelled' AND EXISTS (
  SELECT 1 FROM payments px WHERE px.booking_id = b.id AND px.status IN ('success', 'partially_refunded', 'refunded'))))`;

// Guests book without accounts, so customers are grouped by the email used on their bookings.
const GUEST_SQL = `SELECT lower(b.guest_email) AS email, (array_agg(b.guest_name ORDER BY b.created_at DESC))[1] AS full_name,
    (array_agg(b.guest_phone ORDER BY b.created_at DESC))[1] AS phone, MIN(b.created_at) AS created_at, MAX(b.created_at) AS last_booking_at,
    COUNT(*) AS bookings, SUM(CASE WHEN b.status IN ('confirmed', 'completed') THEN 1 ELSE 0 END) AS stays,
    COALESCE(SUM((SELECT COALESCE(SUM(p.amount - p.amount_refunded), 0) FROM payments p WHERE p.booking_id = b.id AND p.status IN ('success', 'partially_refunded', 'refunded'))), 0) AS lifetime_value
  FROM bookings b`;

// ------------------------------------------------------------------ Overview
adminRoutes.get('/overview', requireStaff, async () => {
  const counts = await one(
    `SELECT
       (SELECT COUNT(*) FROM properties WHERE status <> 'archived') AS total_properties,
       (SELECT COUNT(*) FROM properties WHERE status = 'published') AS active_properties,
       (SELECT COUNT(*) FROM bookings b WHERE ${PAID_SQL}) AS total_bookings,
       (SELECT COUNT(*) FROM bookings WHERE status = 'confirmed' AND check_in >= current_date) AS upcoming_stays,
       (SELECT COUNT(*) FROM bookings WHERE status = 'completed') AS completed_bookings,
       (SELECT COUNT(*) FROM bookings WHERE status IN ('pending_payment', 'payment_processing')) AS pending_payments,
       (SELECT COUNT(*) FROM payments WHERE provider IN ('momo_manual', 'bank_transfer') AND status = 'pending') AS awaiting_verification,
       (SELECT COALESCE(SUM(amount - amount_refunded), 0) FROM payments WHERE status IN ('success', 'partially_refunded', 'refunded')) AS total_revenue,
       (SELECT COUNT(*) FROM refunds WHERE status = 'requested') AS refunds_requested,
       (SELECT COUNT(*) FROM reviews WHERE status = 'pending') AS reviews_pending,
       (SELECT COUNT(*) FROM contact_messages WHERE status = 'new') AS messages_new,
       (SELECT COALESCE(SUM(amount - amount_refunded), 0) FROM payments WHERE status IN ('success', 'partially_refunded', 'refunded') AND verified_at >= date_trunc('month', now())) AS month_revenue,
       (SELECT COUNT(*) FROM bookings b WHERE ${PAID_SQL} AND b.created_at >= date_trunc('month', now())) AS month_bookings,
       (SELECT COUNT(*) FROM bookings WHERE status = 'confirmed' AND check_in = current_date) AS arrivals_today,
       (SELECT COUNT(*) FROM invoices WHERE status = 'issued') AS invoices_open`,
  );
  const arrivals = await all(
    `SELECT b.reference, b.check_in, b.check_out, b.guests, b.guest_name, b.guest_phone, p.name AS property_name
     FROM bookings b JOIN properties p ON p.id = b.property_id
     WHERE b.status = 'confirmed' AND b.check_in BETWEEN current_date AND (current_date + 7) ORDER BY b.check_in LIMIT 10`,
  );
  const departures = await all(
    `SELECT b.reference, b.check_in, b.check_out, b.guests, b.guest_name, b.guest_phone, p.name AS property_name
     FROM bookings b JOIN properties p ON p.id = b.property_id
     WHERE b.status = 'confirmed' AND b.check_out BETWEEN current_date AND (current_date + 7) ORDER BY b.check_out LIMIT 10`,
  );
  const revenueByMonth = await all(
    `SELECT to_char(verified_at, 'YYYY-MM') AS month, SUM(amount - amount_refunded) AS revenue, COUNT(*) AS payments
     FROM payments WHERE status IN ('success', 'partially_refunded', 'refunded') AND verified_at >= (date_trunc('month', now()) - interval '5 months')
     GROUP BY month ORDER BY month`,
  );
  const recent = await Promise.all((await all(`SELECT * FROM bookings b WHERE ${PAID_SQL} ORDER BY COALESCE(b.confirmed_at, b.created_at) DESC LIMIT 6`)).map(async (b) => await adminBookingRow(b)));
  return { counts, arrivals, departures, revenue_by_month: revenueByMonth, recent_bookings: recent };
});

// ---------------------------------------------------------------- Properties
function propertyInput(body) {
  const v = new Validator(body)
    .string('name', { min: 3, max: 120, label: 'Property name' })
    .oneOf('category', Object.keys(CATEGORIES), { label: 'Category' })
    .string('summary', { required: false, max: 280, label: 'Short summary' })
    .string('description', { required: false, max: 8000, label: 'Description' })
    .string('city', { min: 2, max: 80, label: 'City' })
    .string('area', { min: 2, max: 80, label: 'Neighbourhood' })
    .string('region', { required: false, max: 80, label: 'Region' })
    .string('address_line', { required: false, max: 200, label: 'Address' })
    .number('latitude', { min: -90, max: 90, label: 'Latitude' })
    .number('longitude', { min: -180, max: 180, label: 'Longitude' })
    .int('bedrooms', { min: 0, max: 30, label: 'Bedrooms' })
    .int('bathrooms', { min: 0, max: 30, label: 'Bathrooms' })
    .int('living_areas', { min: 0, max: 20, label: 'Living areas' })
    .int('max_guests', { min: 1, max: 50, label: 'Guest capacity' })
    .money('nightly_rate_ghs', { label: 'Nightly rate', min: 1 })
    .money('weekly_rate_ghs', { required: false, label: 'Weekly rate', min: 1 })
    .money('monthly_rate_ghs', { required: false, label: 'Monthly rate', min: 1 })
    .string('house_rules', { required: false, max: 4000, label: 'House rules' })
    .time('check_in_time', { label: 'Check-in time' })
    .time('check_out_time', { label: 'Check-out time' })
    .bool('featured');
  const out = v.out;
  const amenities = Array.isArray(body.amenities) ? body.amenities.filter((c) => typeof c === 'string').slice(0, 50) : [];
  const fees = [];
  if (Array.isArray(body.fees)) {
    body.fees.slice(0, 10).forEach((f, i) => {
      const fv = new Validator(f || {})
        .string('label', { min: 2, max: 80, label: 'Fee name' })
        .money('amount_ghs', { label: 'Fee amount' })
        .oneOf('charge_type', ['per_stay', 'per_night', 'per_guest'], { label: 'Fee type' });
      if (Object.keys(fv.errors).length) v.fail(`fees.${i}`, Object.values(fv.errors)[0]);
      else fees.push({ label: fv.out.label, amount: fv.out.amount_ghs, charge_type: fv.out.charge_type });
    });
  }
  v.done();
  return { ...out, amenities, fees };
}

async function writePropertyRelations(propertyId, input) {
  await run('DELETE FROM property_amenities WHERE property_id = :id', { id: propertyId });
  for (const code of input.amenities) {
    await run('INSERT INTO property_amenities (property_id, amenity_id) SELECT :id, id FROM amenities WHERE code = :code ON CONFLICT DO NOTHING', { id: propertyId, code });
  }
  await run('DELETE FROM property_fees WHERE property_id = :id', { id: propertyId });
  for (const f of input.fees) {
    await run('INSERT INTO property_fees (property_id, label, amount, charge_type) VALUES (:id, :label, :amount, :charge_type)', { id: propertyId, ...f });
  }
}

async function adminProperty(p) {
  return {
    ...p,
    featured: Boolean(p.featured),
    is_demo: Boolean(p.is_demo),
    images: await imagesFor(p.id),
    amenities: (await amenitiesFor(p.id)).map((a) => a.code),
    fees: await feesFor(p.id),
    blocks: await all('SELECT id, start_date, end_date, reason FROM availability_blocks WHERE property_id = :id AND end_date >= date(\'now\') ORDER BY start_date', { id: p.id }),
    bookings_count: (await one('SELECT COUNT(*) AS n FROM bookings WHERE property_id = :id', { id: p.id })).n,
  };
}

async function uniqueSlug(name, excludeId = null) {
  const base = slugify(name) || 'property';
  let slug = base;
  for (let i = 2; await one('SELECT 1 AS x FROM properties WHERE slug = :slug AND id IS DISTINCT FROM :ex', { slug, ex: excludeId }); i++) slug = `${base}-${i}`;
  return slug;
}

const propertyParams = (input) => ({
  name: input.name, category: input.category, summary: input.summary, description: input.description, city: input.city,
  area: input.area, region: input.region, address_line: input.address_line, latitude: input.latitude, longitude: input.longitude,
  bedrooms: input.bedrooms, bathrooms: input.bathrooms, living_areas: input.living_areas ?? 1, max_guests: input.max_guests,
  nightly: input.nightly_rate_ghs, weekly: input.weekly_rate_ghs, monthly: input.monthly_rate_ghs, house_rules: input.house_rules,
  cin: input.check_in_time, cout: input.check_out_time, featured: Boolean(input.featured),
});

adminRoutes.get('/properties', can('properties.manage'), async (ctx) => {
  const status = ctx.query.get('status');
  const q = (ctx.query.get('q') || '').trim();
  const where = ['1 = 1'];
  const params = {};
  if (status && ['draft', 'published', 'unpublished', 'archived'].includes(status)) { where.push('p.status = :status'); params.status = status; }
  else where.push("p.status <> 'archived'");
  if (q) { where.push('(p.name ILIKE :q OR p.area ILIKE :q OR p.city ILIKE :q)'); params.q = `%${q}%`; }
  return await all(
    `SELECT p.id, p.slug, p.name, p.category, p.city, p.area, p.status, p.nightly_rate, p.max_guests, p.bedrooms, p.featured, p.is_demo, p.updated_at,
       (SELECT url FROM property_images i WHERE i.property_id = p.id ORDER BY is_cover DESC, sort_order LIMIT 1) AS cover,
       (SELECT COUNT(*) FROM bookings b WHERE b.property_id = p.id AND b.status = 'confirmed' AND b.check_out >= current_date) AS upcoming
     FROM properties p WHERE ${where.join(' AND ')} ORDER BY p.updated_at DESC`,
    params,
  );
});

// The order residences appear in on the website (pin_order). Residences without a position come after,
// newest first.
adminRoutes.get('/properties/order', can('properties.manage'), async () => {
  return await all(
    `SELECT p.id, p.name, p.area, p.city, p.status, p.pin_order,
       (SELECT url FROM property_images i WHERE i.property_id = p.id ORDER BY is_cover DESC, sort_order LIMIT 1) AS cover
     FROM properties p WHERE p.status <> 'archived'
     ORDER BY (p.pin_order IS NULL), p.pin_order, p.pinned DESC, p.featured DESC, p.created_at DESC, p.id`,
  );
});

adminRoutes.put('/properties/order', can('properties.manage'), async (ctx) => {
  const body = await readJson(ctx.req);
  const ids = Array.isArray(body.ids) ? body.ids.map(Number) : [];
  if (!ids.length || ids.length > 500 || ids.some((n) => !Number.isInteger(n) || n <= 0) || new Set(ids).size !== ids.length) {
    throw badRequest('Send the residences in the order you want them.');
  }
  const found = await all(`SELECT id FROM properties WHERE id IN (${ids.map((_, i) => `:i${i}`).join(', ')})`, Object.fromEntries(ids.map((id, i) => [`i${i}`, id])));
  if (found.length !== ids.length) throw badRequest('One of these residences no longer exists. Reload the page and try again.');
  await transaction(async () => {
    await run('UPDATE properties SET pin_order = NULL WHERE pin_order IS NOT NULL');
    for (const [i, id] of ids.entries()) await run('UPDATE properties SET pin_order = :n WHERE id = :id', { n: i + 1, id });
  });
  audit(ctx.user.id, 'property.reorder', 'property', null, { ids });
  return { ok: true };
});

adminRoutes.get('/properties/:id', can('properties.manage'), async (ctx) => {
  const p = await one('SELECT * FROM properties WHERE id = :id', { id: Number(ctx.params.id) });
  if (!p) throw notFound('Property not found.');
  return await adminProperty(p);
});

adminRoutes.post('/properties', can('properties.manage'), async (ctx) => {
  const input = propertyInput(await readJson(ctx.req));
  const id = await transaction(async () => {
    const { lastInsertRowid } = await run(
      `INSERT INTO properties (slug, name, category, summary, description, city, area, region, address_line, latitude, longitude,
         bedrooms, bathrooms, living_areas, max_guests, nightly_rate, weekly_rate, monthly_rate, house_rules, check_in_time, check_out_time,
         featured, status, created_by)
       VALUES (:slug, :name, :category, :summary, :description, :city, :area, :region, :address_line, :latitude, :longitude,
         :bedrooms, :bathrooms, :living_areas, :max_guests, :nightly, :weekly, :monthly, :house_rules, :cin, :cout, :featured, 'draft', :by)
       RETURNING id`,
      { ...propertyParams(input), slug: await uniqueSlug(input.name), by: ctx.user.id },
    );
    await writePropertyRelations(Number(lastInsertRowid), input);
    return Number(lastInsertRowid);
  });
  audit(ctx.user.id, 'property.create', 'property', id);
  ctx.status = 201;
  return await adminProperty(await one('SELECT * FROM properties WHERE id = :id', { id }));
});

adminRoutes.put('/properties/:id', can('properties.manage'), async (ctx) => {
  const id = Number(ctx.params.id);
  const existing = await one('SELECT * FROM properties WHERE id = :id', { id });
  if (!existing) throw notFound('Property not found.');
  const input = propertyInput(await readJson(ctx.req));
  await transaction(async () => {
    await run(
      `UPDATE properties SET name = :name, category = :category, summary = :summary, description = :description, city = :city, area = :area,
         region = :region, address_line = :address_line, latitude = :latitude, longitude = :longitude, bedrooms = :bedrooms, bathrooms = :bathrooms,
         living_areas = :living_areas, max_guests = :max_guests, nightly_rate = :nightly, weekly_rate = :weekly, monthly_rate = :monthly,
         house_rules = :house_rules, check_in_time = :cin, check_out_time = :cout, featured = :featured, updated_at = now()
       WHERE id = :id`,
      { ...propertyParams(input), id },
    );
    await writePropertyRelations(id, input);
  });
  audit(ctx.user.id, 'property.update', 'property', id);
  return await adminProperty(await one('SELECT * FROM properties WHERE id = :id', { id }));
});

adminRoutes.post('/properties/:id/status', can('properties.manage'), async (ctx) => {
  const id = Number(ctx.params.id);
  const p = await one('SELECT * FROM properties WHERE id = :id', { id });
  if (!p) throw notFound('Property not found.');
  const { status } = await readJson(ctx.req);
  if (!['draft', 'published', 'unpublished', 'archived'].includes(status)) throw badRequest('Unknown status.');
  if (status === 'published') {
    if (!await one('SELECT 1 AS x FROM property_images WHERE property_id = :id', { id })) throw badRequest('Add at least one photograph before publishing.');
    if (!p.description || p.description.length < 40) throw badRequest('Add a description of at least 40 characters before publishing.');
  }
  if (status === 'archived' && await one("SELECT 1 AS x FROM bookings WHERE property_id = :id AND status IN ('confirmed', 'pending_payment', 'payment_processing') AND check_out >= current_date", { id })) {
    throw conflict('This property has upcoming bookings. Unpublish it instead, or cancel those bookings first.');
  }
  await run("UPDATE properties SET status = :status, updated_at = now() WHERE id = :id", { id, status });
  audit(ctx.user.id, `property.${status}`, 'property', id);
  return await adminProperty(await one('SELECT * FROM properties WHERE id = :id', { id }));
});

adminRoutes.delete('/properties/:id', can('properties.manage'), async (ctx) => {
  const id = Number(ctx.params.id);
  const p = await one('SELECT * FROM properties WHERE id = :id', { id });
  if (!p) throw notFound('Property not found.');
  if (await one('SELECT 1 AS x FROM bookings WHERE property_id = :id', { id })) {
    throw conflict('Properties with booking history cannot be deleted. Archive it instead to keep records intact.');
  }
  const images = await imagesFor(id);
  await run('DELETE FROM properties WHERE id = :id', { id });
  images.forEach((i) => deleteImageFile(i.url));
  audit(ctx.user.id, 'property.delete', 'property', id, { name: p.name });
  return { deleted: true };
});

// Upload one image per request: raw bytes, alt text via ?alt=
adminRoutes.post('/properties/:id/images', can('properties.manage'), async (ctx) => {
  const id = Number(ctx.params.id);
  if (!await one('SELECT 1 AS x FROM properties WHERE id = :id', { id })) throw notFound('Property not found.');
  const count = (await one('SELECT COUNT(*) AS n FROM property_images WHERE property_id = :id', { id })).n;
  if (count >= 40) throw badRequest('A property can have at most 40 photographs.');
  const buffer = await readBody(ctx.req, MAX_UPLOAD_BYTES);
  const url = await saveImage(id, buffer);
  const alt = (ctx.query.get('alt') || '').slice(0, 200);
  await run('INSERT INTO property_images (property_id, url, alt, sort_order, is_cover) VALUES (:id, :url, :alt, :sort, :cover)', {
    id, url, alt, sort: count, cover: count === 0 ? 1 : 0,
  });
  audit(ctx.user.id, 'property.image_upload', 'property', id);
  ctx.status = 201;
  return await imagesFor(id);
});

// The residence's branded link-preview card, drawn in the admin's browser (1200×630 JPEG).
adminRoutes.post('/properties/:id/og-card', can('properties.manage'), async (ctx) => {
  const id = Number(ctx.params.id);
  const p = await one('SELECT id, og_image_url FROM properties WHERE id = :id', { id });
  if (!p) throw notFound('Property not found.');
  const buffer = await readBody(ctx.req, 3 * 1024 * 1024);
  const url = await saveImage(id, buffer);
  await run('UPDATE properties SET og_image_url = :url, updated_at = now() WHERE id = :id', { id, url });
  if (p.og_image_url) await deleteImageFile(p.og_image_url).catch(() => {});
  audit(ctx.user.id, 'property.og_card', 'property', id);
  return { og_image_url: url };
});

adminRoutes.put('/properties/:id/images', can('properties.manage'), async (ctx) => {
  const id = Number(ctx.params.id);
  const { order, cover_id: coverId, alts } = await readJson(ctx.req);
  await transaction(async () => {
    if (Array.isArray(order)) {
      for (const [i, imageId] of order.entries()) await run('UPDATE property_images SET sort_order = :i WHERE id = :img AND property_id = :id', { i, img: Number(imageId), id });
    }
    if (coverId) {
      await run('UPDATE property_images SET is_cover = false WHERE property_id = :id', { id });
      await run('UPDATE property_images SET is_cover = true WHERE id = :img AND property_id = :id', { img: Number(coverId), id });
    }
    if (alts && typeof alts === 'object') {
      for (const [imgId, alt] of Object.entries(alts)) await run('UPDATE property_images SET alt = :alt WHERE id = :img AND property_id = :id', { alt: String(alt).slice(0, 200), img: Number(imgId), id });
    }
  });
  return await imagesFor(id);
});

adminRoutes.delete('/properties/:id/images/:imageId', can('properties.manage'), async (ctx) => {
  const id = Number(ctx.params.id);
  const img = await one('SELECT * FROM property_images WHERE id = :img AND property_id = :id', { img: Number(ctx.params.imageId), id });
  if (!img) throw notFound('Image not found.');
  await run('DELETE FROM property_images WHERE id = :img', { img: img.id });
  if (img.is_cover) await run('UPDATE property_images SET is_cover = true WHERE id = (SELECT id FROM property_images WHERE property_id = :id ORDER BY sort_order LIMIT 1)', { id });
  deleteImageFile(img.url);
  return await imagesFor(id);
});

adminRoutes.post('/properties/:id/blocks', can('properties.manage'), async (ctx) => {
  const id = Number(ctx.params.id);
  if (!await one('SELECT 1 AS x FROM properties WHERE id = :id', { id })) throw notFound('Property not found.');
  const data = new Validator(await readJson(ctx.req))
    .date('start_date', { label: 'Start date' })
    .date('end_date', { label: 'End date' })
    .string('reason', { required: false, max: 200, label: 'Reason' })
    .done();
  if (data.end_date <= data.start_date) throw badRequest('The end date must be after the start date.', { end_date: 'Must be after the start date.' });
  const clash = await one(
    `SELECT reference FROM bookings b WHERE b.property_id = :id AND b.check_in < :end AND b.check_out > :start AND b.status IN ('confirmed', 'pending_payment', 'payment_processing') LIMIT 1`,
    { id, start: data.start_date, end: data.end_date },
  );
  if (clash) throw conflict(`These dates overlap booking ${clash.reference}. Cancel or move it first.`);
  await run('INSERT INTO availability_blocks (property_id, start_date, end_date, reason, created_by) VALUES (:id, :s, :e, :r, :u)', {
    id, s: data.start_date, e: data.end_date, r: data.reason, u: ctx.user.id,
  });
  audit(ctx.user.id, 'property.block_dates', 'property', id, data);
  return await adminProperty(await one('SELECT * FROM properties WHERE id = :id', { id }));
});

adminRoutes.delete('/properties/:id/blocks/:blockId', can('properties.manage'), async (ctx) => {
  const id = Number(ctx.params.id);
  await run('DELETE FROM availability_blocks WHERE id = :b AND property_id = :id', { b: Number(ctx.params.blockId), id });
  return await adminProperty(await one('SELECT * FROM properties WHERE id = :id', { id }));
});

adminRoutes.get('/properties/:id/calendar', can('properties.manage'), async (ctx) => {
  const id = Number(ctx.params.id);
  const from = isIsoDate(ctx.query.get('from')) ? ctx.query.get('from') : new Date().toISOString().slice(0, 10);
  return await all(
    `SELECT reference, check_in, check_out, status, guest_name FROM bookings
     WHERE property_id = :id AND check_out >= :from AND status IN ('confirmed', 'pending_payment', 'payment_processing', 'completed') ORDER BY check_in LIMIT 200`,
    { id, from },
  );
});

adminRoutes.get('/amenities', requireStaff, async () => await all('SELECT id, code, name, icon FROM amenities ORDER BY name'));

adminRoutes.post('/amenities', can('properties.manage'), async (ctx) => {
  const data = new Validator(await readJson(ctx.req)).string('name', { min: 2, max: 60, label: 'Amenity name' }).done();
  const code = slugify(data.name).replace(/-/g, '_');
  if (!code) throw badRequest('Enter an amenity name.');
  await run("INSERT INTO amenities (code, name, icon) VALUES (:code, :name, 'check') ON CONFLICT (code) DO NOTHING", { code, name: data.name });
  return await all('SELECT id, code, name, icon FROM amenities ORDER BY name');
});

// ------------------------------------------------------------------ Bookings
async function adminBookingRow(b) {
  const p = await one('SELECT name, area FROM properties WHERE id = :id', { id: b.property_id });
  return {
    reference: b.reference, status: b.status, status_label: STATUS_LABELS[b.status], check_in: b.check_in, check_out: b.check_out,
    nights: b.nights, guests: b.guests, guest_name: b.guest_name, guest_email: b.guest_email, guest_phone: b.guest_phone,
    total_amount: b.total_amount, property_name: p?.name, property_area: p?.area, created_at: b.created_at,
  };
}

adminRoutes.get('/bookings', can('bookings.manage'), async (ctx) => {
  const q = ctx.query;
  const where = [PAID_SQL];
  const params = {};
  const status = q.get('status');
  if (status && STATUS_LABELS[status]) { where.push('b.status = :status'); params.status = status; }
  const search = (q.get('q') || '').trim();
  if (search) { where.push('(b.reference ILIKE :s OR b.guest_name ILIKE :s OR b.guest_email ILIKE :s OR b.guest_phone ILIKE :s)'); params.s = `%${search}%`; }
  if (q.get('property')) { where.push('b.property_id = :pid'); params.pid = Number(q.get('property')); }
  if (isIsoDate(q.get('from'))) { where.push('b.check_out >= :from'); params.from = q.get('from'); }
  if (isIsoDate(q.get('to'))) { where.push('b.check_in <= :to'); params.to = q.get('to'); }
  const view = q.get('view');
  if (view === 'arrivals') where.push("b.status = 'confirmed' AND b.check_in >= current_date");
  if (view === 'departures') where.push("b.status = 'confirmed' AND b.check_out >= current_date");
  const order = view === 'arrivals' ? 'b.check_in ASC' : view === 'departures' ? 'b.check_out ASC' : 'b.created_at DESC';
  const { page, size, offset } = pageParams(q, { defaultSize: 20, maxSize: 100 });
  const total = (await one(`SELECT COUNT(*) AS n FROM bookings b WHERE ${where.join(' AND ')}`, params)).n;
  const rows = await all(`SELECT b.* FROM bookings b WHERE ${where.join(' AND ')} ORDER BY ${order} LIMIT :size OFFSET :offset`, { ...params, size, offset });
  return { total, page, page_size: size, items: await Promise.all(rows.map(adminBookingRow)) };
});

adminRoutes.get('/bookings/:reference', can('bookings.manage'), async (ctx) => {
  const b = await one('SELECT * FROM bookings WHERE reference = :r', { r: ctx.params.reference });
  if (!b) throw notFound('Booking not found.');
  const customer = await one(`${GUEST_SQL} WHERE lower(b.guest_email) = lower(:email) GROUP BY lower(b.guest_email)`, { email: b.guest_email });
  const refunds = await all('SELECT * FROM refunds WHERE booking_id = :id ORDER BY id DESC', { id: b.id });
  // Other bookings for the same residence on overlapping dates, so staff can choose whom to accept.
  const overlapping = await all(
    `SELECT reference, guest_name, check_in, check_out, status, total_amount FROM bookings
     WHERE property_id = :p AND id <> :id AND check_in < :out AND check_out > :in AND status IN ('pending_payment', 'payment_processing', 'confirmed', 'completed', 'expired')
     ORDER BY CASE status WHEN 'confirmed' THEN 0 WHEN 'completed' THEN 1 WHEN 'payment_processing' THEN 2 ELSE 3 END, created_at LIMIT 20`,
    { p: b.property_id, id: b.id, in: b.check_in, out: b.check_out },
  );
  return {
    booking: await serializeBooking(b, { includePrivate: true }), customer, refunds, documents_reference: await documentsReference(b.id),
    overlapping: overlapping.map((o) => ({ ...o, status_label: STATUS_LABELS[o.status] || o.status })),
  };
});

adminRoutes.post('/bookings/:reference/cancel', can('bookings.manage'), async (ctx) => {
  const b = await one('SELECT * FROM bookings WHERE reference = :r', { r: ctx.params.reference });
  if (!b) throw notFound('Booking not found.');
  const body = await readJson(ctx.req);
  const data = new Validator(body)
    .string('reason', { min: 3, max: 500, label: 'Reason' })
    .money('refund_amount_ghs', { required: false, label: 'Refund amount' })
    .done();
  if (data.refund_amount_ghs != null && !ctx.user.permissions.includes('refunds.process')) throw forbidden('You need refund permission to set a refund amount.');
  const result = await cancelBooking(b, ctx.user, { reason: data.reason, refundAmount: data.refund_amount_ghs, byStaff: true });
  return { ...result, booking: await serializeBooking(await one('SELECT * FROM bookings WHERE id = :id', { id: b.id }), { includePrivate: true }) };
});

// Accept a booking: the money is in (a transfer claim, or paid another way). Confirms it, records the
// payment with a receipt number and emails the guest their confirmation and receipt.
adminRoutes.post('/bookings/:reference/accept', can('bookings.manage'), async (ctx) => {
  const body = await readJson(ctx.req);
  const method = typeof body.method === 'string' ? body.method : '';
  if (method && !STAFF_METHOD_CODES.includes(method)) throw badRequest('Choose how the guest paid.', { method: 'Choose how the guest paid.' });
  const res = await acceptBooking(ctx.params.reference, ctx.user, {
    method,
    received_from: typeof body.received_from === 'string' ? body.received_from : '',
    notes: typeof body.notes === 'string' ? body.notes.trim().slice(0, 200) : '',
  });
  return { ok: true, ...res, documents_url: `${config.appUrl}/checkout/${res.checkout_reference}` };
});

// Permanently delete bookings and everything attached to them (payments, payment links, refunds,
// reviews). Invoices are kept but unlinked. Used to clear test, duplicate or abandoned bookings.
async function deleteBookings(ids, actor) {
  if (!ids.length) return 0;
  const params = Object.fromEntries(ids.map((id, i) => [`b${i}`, id]));
  const list = ids.map((_, i) => `:b${i}`).join(', ');
  await transaction(async () => {
    await run(`DELETE FROM refunds WHERE booking_id IN (${list})`, params);
    await run(`DELETE FROM reviews WHERE booking_id IN (${list})`, params);
    await run(`UPDATE invoices SET booking_id = NULL WHERE booking_id IN (${list})`, params);
    await run(`DELETE FROM payments WHERE booking_id IN (${list})`, params);
    await run(`DELETE FROM payment_sessions WHERE booking_id IN (${list})`, params);
    await run(`DELETE FROM bookings WHERE id IN (${list})`, params);
  });
  audit(actor.id, 'booking.delete', 'booking', null, { count: ids.length, ids });
  return ids.length;
}

adminRoutes.delete('/bookings/:reference', can('bookings.manage'), async (ctx) => {
  const b = await one('SELECT id FROM bookings WHERE reference = :r', { r: ctx.params.reference });
  if (!b) throw notFound('Booking not found.');
  return { deleted: await deleteBookings([b.id], ctx.user) };
});

// {"references": [...]} deletes those bookings; {"status": "expired"} (or "cancelled") deletes all with that status.
adminRoutes.post('/bookings/delete', can('bookings.manage'), async (ctx) => {
  const body = await readJson(ctx.req);
  let rows = [];
  if (Array.isArray(body.references) && body.references.length) {
    const refs = body.references.filter((r) => typeof r === 'string').slice(0, 200);
    const params = Object.fromEntries(refs.map((r, i) => [`r${i}`, r]));
    rows = refs.length ? await all(`SELECT id FROM bookings WHERE reference IN (${refs.map((_, i) => `:r${i}`).join(', ')})`, params) : [];
  } else if (['expired', 'cancelled'].includes(body.status)) {
    rows = await all('SELECT id FROM bookings WHERE status = :s LIMIT 1000', { s: body.status });
  } else {
    throw badRequest('Choose the bookings to delete.');
  }
  return { deleted: await deleteBookings(rows.map((r) => r.id), ctx.user) };
});

// Clear every booking at once (owner only). Counts first, so the confirmation shows what goes.
adminRoutes.get('/booking-summary', can('bookings.manage'), async () => ({
  total: (await one('SELECT COUNT(*) AS n FROM bookings')).n,
  by_status: await all('SELECT status, COUNT(*) AS n FROM bookings GROUP BY status ORDER BY n DESC'),
  paid: (await one("SELECT COUNT(DISTINCT booking_id) AS n FROM payments WHERE status IN ('success', 'partially_refunded', 'refunded')")).n,
}));

adminRoutes.post('/bookings/clear-all', can('bookings.manage'), async (ctx) => {
  if (ctx.user.role !== 'admin') throw forbidden('Only the administrator can clear all bookings.');
  const body = await readJson(ctx.req);
  if (body.confirm !== 'CLEAR ALL') throw badRequest('Type CLEAR ALL to confirm.', { confirm: 'Type CLEAR ALL to confirm.' });
  const { n } = await one('SELECT COUNT(*) AS n FROM bookings');
  await transaction(async () => {
    await run('DELETE FROM refunds');
    await run('DELETE FROM reviews WHERE booking_id IS NOT NULL');
    await run('UPDATE invoices SET booking_id = NULL WHERE booking_id IS NOT NULL');
    await run('DELETE FROM payments');
    await run('DELETE FROM payment_sessions');
    await run('DELETE FROM bookings');
  });
  audit(ctx.user.id, 'booking.clear_all', 'booking', null, { count: n });
  return { deleted: n };
});

// ------------------------------------------------------------------ Paystack (live from the gateway)
// Only payments created by this website: their references start with the booking reference (AR-…),
// and they carry booking_reference in the metadata. Other apps on the same Paystack account are left out.
let paystackCache = { at: 0, data: null };
const OURS = (t) => /^AR-[A-Z0-9]{4}-[A-Z0-9]{4}-/.test(t.reference || '') || Boolean(t.metadata?.booking_reference);

// Payment attempts that did not go through (failed or abandoned), with Paystack's step-by-step log,
// so staff can see where clients get stuck (code not entered, prompt not approved, network refused...).
adminRoutes.get('/paystack/attempts', can('reports.view'), async (ctx) => {
  if (config.payments.paystackOnHold || !config.payments.paystackSecretKey) return { connected: false, on_hold: config.payments.paystackOnHold, items: [] };
  const days = Math.min(Math.max(Number(ctx.query.get('days')) || 3, 1), 14);
  const from = new Date(Date.now() - days * 86_400_000).toISOString();
  const pages = await Promise.all([1, 2, 3].map((n) => paystackApi(`/transaction?perPage=100&page=${n}&from=${from}`).then((j) => j.data).catch(() => [])));
  const seen = new Set();
  const list = pages.flat().filter((t) => t && OURS(t) && t.status !== 'success' && !seen.has(t.id) && seen.add(t.id))
    .sort((a, b) => String(b.created_at || b.createdAt).localeCompare(String(a.created_at || a.createdAt))).slice(0, 25);
  const items = await Promise.all(list.map(async (t) => {
    const tl = await paystackApi(`/transaction/timeline/${t.id}`).then((j) => j.data).catch(() => null);
    const a = t.authorization || {};
    return {
      id: t.id, reference: t.reference, booking_reference: t.metadata?.booking_reference || String(t.reference).split('-').slice(0, 3).join('-'),
      amount: t.amount, status: t.status, channel: t.channel, created_at: t.created_at || t.createdAt,
      gateway_response: t.gateway_response || '', network: a.bank || '', last4: a.last4 || '',
      payer: [t.customer?.first_name, t.customer?.last_name].filter(Boolean).join(' ') || t.customer?.email || '',
      time_spent: tl?.time_spent ?? null, attempts: tl?.attempts ?? null, errors: tl?.errors ?? null, success: tl?.success ?? null,
      steps: (tl?.history || []).map((h) => ({ type: h.type, message: h.message, time: h.time })),
    };
  }));
  // Guest name, phone and booking state from our records, so staff can call the client.
  const refs = [...new Set(items.map((x) => x.booking_reference))];
  const rows = refs.length
    ? await all(`SELECT b.reference, b.guest_name, b.guest_phone, b.status, p.name AS property FROM bookings b JOIN properties p ON p.id = b.property_id
                 WHERE b.reference IN (${refs.map((_, i) => `:r${i}`).join(', ')})`, Object.fromEntries(refs.map((r, i) => [`r${i}`, r])))
    : [];
  const byRef = Object.fromEntries(rows.map((r) => [r.reference, r]));
  for (const x of items) {
    const b = byRef[x.booking_reference];
    x.booking = b ? { guest_name: b.guest_name, phone: b.guest_phone, status: b.status, property: b.property } : null;
  }
  return { connected: true, days, items };
});

// Whether Paystack is on hold, so the admin can leave it out.
adminRoutes.get('/payment-status', requireStaff, async () => ({
  paystack_on_hold: config.payments.paystackOnHold || config.payments.provider !== 'paystack',
  paystack_connected: Boolean(config.payments.paystackSecretKey),
  online_provider: config.payments.onHold ? null : config.payments.provider,
  moolre_connected: Boolean(config.payments.moolre.apiUser && config.payments.moolre.publicKey && config.payments.moolre.accountNumber),
}));

adminRoutes.get('/paystack', can('reports.view'), async (ctx) => {
  const paystackHeld = config.payments.paystackOnHold || config.payments.provider !== 'paystack';
  if (!config.payments.paystackSecretKey) return { connected: false, on_hold: paystackHeld };
  if (paystackCache.data && Date.now() - paystackCache.at < 60_000 && ctx.query.get('fresh') !== '1') return paystackCache.data;
  const [balance, ...pages] = await Promise.all([
    paystackApi('/balance').then((j) => j.data).catch(() => null),
    ...[1, 2, 3, 4, 5].map((n) => paystackApi(`/transaction?status=success&perPage=100&page=${n}`).then((j) => j.data).catch(() => [])),
  ]);
  const seen = new Set();
  const txs = pages.flat().filter((t) => t && OURS(t) && !seen.has(t.id) && seen.add(t.id));
  const refs = [...new Set(txs.map((t) => t.metadata?.booking_reference || String(t.reference).split('-').slice(0, 3).join('-')))];
  const bookings = refs.length
    ? await all(`SELECT b.reference, b.guest_name, b.guest_phone, b.check_in, b.check_out, b.nights, b.status, p.name AS property_name
                 FROM bookings b JOIN properties p ON p.id = b.property_id WHERE b.reference IN (${refs.map((_, i) => `:r${i}`).join(', ')})`,
      Object.fromEntries(refs.map((r, i) => [`r${i}`, r])))
    : [];
  const byRef = Object.fromEntries(bookings.map((b) => [b.reference, b]));
  const items = txs.map((t) => {
    const bookingRef = t.metadata?.booking_reference || String(t.reference).split('-').slice(0, 3).join('-');
    const b = byRef[bookingRef] || null;
    const a = t.authorization || {};
    const c = t.customer || {};
    const fees = Number(t.fees) || 0;
    return {
      id: t.id, reference: t.reference, booking_reference: bookingRef, amount: t.amount, fees, net: t.amount - fees, currency: t.currency,
      paid_at: t.paid_at || t.paidAt, channel: t.channel,
      method: t.channel === 'mobile_money' ? `${a.bank || 'Mobile Money'}${a.last4 ? ` •••${a.last4}` : ''}` : `${a.brand ? a.brand[0].toUpperCase() + a.brand.slice(1) : (t.channel || '').replace(/_/g, ' ')}${a.last4 ? ` ••••${a.last4}` : ''}`,
      payer: { name: b?.guest_name || [c.first_name, c.last_name].filter(Boolean).join(' ') || c.email || '', email: c.email || '', phone: c.phone || b?.guest_phone || '' },
      booking: b ? { property: b.property_name, check_in: b.check_in, check_out: b.check_out, nights: b.nights, status: b.status } : null,
    };
  }).sort((x, y) => String(y.paid_at).localeCompare(String(x.paid_at)));
  // Payouts: each day's payments reach the account the next day at the usual payout time.
  const settlements = await recentSettlements(20).catch(() => []);
  const minute = usualPayoutMinute(settlements);
  const paidOut = Object.fromEntries(settlements.filter((x) => x.status === 'success').map((x) => [String(x.settlement_date).slice(0, 10), x]));
  for (const it of items) {
    const due = expectedPayout(it.paid_at, minute);
    const settled = paidOut[due.toISOString().slice(0, 10)];
    it.payout = settled
      ? { status: 'paid', at: settled.createdAt, settlement_id: settled.id }
      : { status: due > new Date() ? 'scheduled' : 'processing', at: due.toISOString() };
  }
  const pending = items.filter((x) => x.payout.status !== 'paid').sort((x, y) => x.payout.at.localeCompare(y.payout.at));
  const nextAt = pending[0]?.payout.at || null;
  const nextGroup = nextAt ? pending.filter((x) => x.payout.at === nextAt) : [];
  const payouts = {
    usual_time_utc: `${String(Math.floor(minute / 60)).padStart(2, '0')}:${String(minute % 60).padStart(2, '0')}`,
    next: nextAt ? { at: nextAt, amount: nextGroup.reduce((t, x) => t + x.net, 0), count: nextGroup.length, status: nextGroup[0].payout.status } : null,
    pending_amount: pending.reduce((t, x) => t + x.net, 0),
    // Payouts Paystack has started but not completed (pending, processing or failed).
    unsettled: settlements.filter((x) => x.status !== 'success').map((x) => ({ id: x.id, status: x.status, amount: x.total_amount, date: String(x.settlement_date).slice(0, 10), at: x.createdAt })),
    recent: settlements.slice(0, 8).map((x) => ({ id: x.id, status: x.status, amount: x.total_amount, fees: x.total_fees || 0, date: String(x.settlement_date).slice(0, 10), at: x.createdAt })),
  };
  const month = new Date().toISOString().slice(0, 7);
  const sum = (list, k) => list.reduce((s, x) => s + x[k], 0);
  const thisMonth = items.filter((x) => String(x.paid_at).startsWith(month));
  const data = {
    connected: true,
    on_hold: paystackHeld,
    mode: String(config.payments.paystackSecretKey).includes('_live_') ? 'live' : 'test',
    balance: balance ? balance.map((b) => ({ currency: b.currency, amount: b.balance })) : null,
    totals: { count: items.length, gross: sum(items, 'amount'), fees: sum(items, 'fees'), net: sum(items, 'net'), month_gross: sum(thisMonth, 'amount'), month_count: thisMonth.length },
    items,
    payouts,
    fetched_at: new Date().toISOString(),
  };
  paystackCache = { at: Date.now(), data };
  return data;
});

// ------------------------------------------------------------------ Moolre wallet
adminRoutes.get('/moolre', can('reports.view'), async (ctx) => await walletOverview(ctx.user));
adminRoutes.post('/moolre/check', can('reports.view'), async (ctx) => await checkDestination(ctx.user, await readJson(ctx.req)));
adminRoutes.post('/moolre/withdraw', can('reports.view'), async (ctx) => await withdraw(ctx.user, await readJson(ctx.req)));

// ------------------------------------------------------------------ Notifications (Web Push)
adminRoutes.get('/push', requireStaff, async () => ({ configured: pushConfigured(), public_key: config.push.publicKey, topics: TOPICS }));

adminRoutes.post('/push/status', requireStaff, async (ctx) => {
  const { endpoint } = await readJson(ctx.req);
  if (typeof endpoint !== 'string') return { subscribed: false };
  const s = await subscriptionFor(endpoint);
  return s ? { subscribed: true, topics: s.topics } : { subscribed: false };
});

adminRoutes.post('/push/subscribe', requireStaff, async (ctx) => {
  const { subscription: sub, topics } = await readJson(ctx.req);
  if (!sub || typeof sub.endpoint !== 'string' || !/^https:\/\//.test(sub.endpoint) || !sub.keys?.p256dh || !sub.keys?.auth) throw badRequest('This browser did not provide a valid subscription.');
  const saved = await saveSubscription(ctx.user.id, { ...sub, userAgent: String(ctx.req.headers['user-agent'] || '').slice(0, 200) }, Array.isArray(topics) ? topics : TOPICS);
  audit(ctx.user.id, 'push.subscribe', 'user', ctx.user.id, { topics: saved });
  return { subscribed: true, topics: saved };
});

adminRoutes.post('/push/unsubscribe', requireStaff, async (ctx) => {
  const { endpoint } = await readJson(ctx.req);
  if (typeof endpoint === 'string') await removeSubscription(endpoint);
  return { subscribed: false };
});

adminRoutes.post('/push/test', requireStaff, async (ctx) => {
  const { endpoint } = await readJson(ctx.req);
  await sendTest(String(endpoint || ''));
  return { sent: true };
});

// ------------------------------------------------------------------ Invoices
async function nextInvoiceNumber() {
  const { n } = await one("SELECT nextval('invoice_number_seq') AS n");
  return `INV-${new Date().getFullYear()}-${String(n).padStart(4, '0')}`;
}

function invoiceInput(body) {
  const data = new Validator(body)
    .string('client_name', { min: 2, max: 120, label: 'Client name' })
    .string('client_email', { required: false, max: 254, label: 'Email', pattern: /^$|^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/ })
    .string('client_phone', { required: false, max: 30, label: 'Phone' })
    .string('notes', { required: false, max: 2000, label: 'Notes' })
    .date('issue_date', { required: false, label: 'Issue date' })
    .date('due_date', { required: false, label: 'Due date' })
    .oneOf('status', ['draft', 'issued', 'paid', 'void'], { required: false, label: 'Status' })
    .done();
  const raw = Array.isArray(body.items) ? body.items.slice(0, 50) : [];
  const items = raw.map((it) => ({
    description: String(it?.description ?? '').trim().slice(0, 200),
    quantity: Math.max(0, Math.min(10_000, Number(it?.quantity) || 0)),
    unit_amount: Math.round(Math.max(0, Math.min(10_000_000, Number(it?.unit_ghs) || 0)) * 100),
  })).filter((it) => it.description && it.quantity > 0);
  if (!items.length) throw badRequest('Add at least one line with a description and quantity.', { items: 'Add at least one line.' });
  const total = items.reduce((s, it) => s + Math.round(it.quantity * it.unit_amount), 0);
  return { ...data, items, total };
}

const invoiceRow = (r) => (r ? { ...r, items: typeof r.items === 'string' ? JSON.parse(r.items) : r.items } : r);

adminRoutes.get('/invoices', can('bookings.manage'), async (ctx) => {
  const q = (ctx.query.get('q') || '').trim();
  const rows = await all(
    `SELECT i.*, b.reference AS booking_reference FROM invoices i LEFT JOIN bookings b ON b.id = i.booking_id
     ${q ? 'WHERE i.number ILIKE :s OR i.client_name ILIKE :s OR i.client_email ILIKE :s OR b.reference ILIKE :s' : ''}
     ORDER BY i.created_at DESC LIMIT 200`,
    q ? { s: `%${q}%` } : {},
  );
  return rows.map(invoiceRow);
});

adminRoutes.get('/invoices/:id', can('bookings.manage'), async (ctx) => {
  const r = await one('SELECT i.*, b.reference AS booking_reference FROM invoices i LEFT JOIN bookings b ON b.id = i.booking_id WHERE i.id = :id', { id: Number(ctx.params.id) || 0 });
  if (!r) throw notFound('Invoice not found.');
  return invoiceRow(r);
});

adminRoutes.post('/invoices', can('bookings.manage'), async (ctx) => {
  const body = await readJson(ctx.req);
  const d = invoiceInput(body);
  let bookingId = null;
  if (typeof body.booking_reference === 'string' && body.booking_reference.trim()) {
    const b = await one('SELECT id FROM bookings WHERE reference = :r', { r: body.booking_reference.trim() });
    if (!b) throw badRequest('That booking reference was not found.', { booking_reference: 'Booking not found.' });
    bookingId = b.id;
  }
  const row = await one(
    `INSERT INTO invoices (number, booking_id, client_name, client_email, client_phone, items, total, notes, status, issue_date, due_date, paid_at, created_by)
     VALUES (:number, :booking, :name, :email, :phone, (:items)::jsonb, :total, :notes, :status, COALESCE((:issue)::date, current_date), :due,
             CASE WHEN :status = 'paid' THEN now() END, :u) RETURNING id`,
    {
      number: await nextInvoiceNumber(), booking: bookingId, name: d.client_name, email: d.client_email || '', phone: d.client_phone || '',
      items: JSON.stringify(d.items), total: d.total, notes: d.notes || '', status: d.status || 'issued', issue: d.issue_date, due: d.due_date, u: ctx.user.id,
    },
  );
  audit(ctx.user.id, 'invoice.create', 'invoice', row.id, { total: d.total });
  ctx.status = 201;
  return invoiceRow(await one('SELECT * FROM invoices WHERE id = :id', { id: row.id }));
});

adminRoutes.put('/invoices/:id', can('bookings.manage'), async (ctx) => {
  const id = Number(ctx.params.id) || 0;
  if (!(await one('SELECT 1 AS x FROM invoices WHERE id = :id', { id }))) throw notFound('Invoice not found.');
  const d = invoiceInput(await readJson(ctx.req));
  await run(
    `UPDATE invoices SET client_name = :name, client_email = :email, client_phone = :phone, items = (:items)::jsonb, total = :total, notes = :notes,
       status = COALESCE(:status, status), issue_date = COALESCE((:issue)::date, issue_date), due_date = :due,
       paid_at = CASE WHEN COALESCE(:status, status) = 'paid' THEN COALESCE(paid_at, now()) ELSE NULL END, updated_at = now() WHERE id = :id`,
    { id, name: d.client_name, email: d.client_email || '', phone: d.client_phone || '', items: JSON.stringify(d.items), total: d.total, notes: d.notes || '', status: d.status, issue: d.issue_date, due: d.due_date },
  );
  audit(ctx.user.id, 'invoice.update', 'invoice', id, {});
  return invoiceRow(await one('SELECT * FROM invoices WHERE id = :id', { id }));
});

adminRoutes.post('/invoices/:id/email', can('bookings.manage'), async (ctx) => {
  const inv = invoiceRow(await one('SELECT * FROM invoices WHERE id = :id', { id: Number(ctx.params.id) || 0 }));
  if (!inv) throw notFound('Invoice not found.');
  if (!inv.client_email) throw badRequest('Add the client\'s email to the invoice first.');
  const settings = await getAllSettings();
  const ghs = (p) => `GHS ${(p / 100).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const lines = inv.items.map((it) => `${it.description} — ${it.quantity} × ${ghs(it.unit_amount)} = ${ghs(Math.round(it.quantity * it.unit_amount))}`).join('\n');
  sendEmailLater({
    to: inv.client_email,
    subject: `Invoice ${inv.number} from ${settings.company_name || 'Aurelia Residence'}`,
    text: `Hello ${inv.client_name},\n\nPlease find your invoice below.\n\nInvoice ${inv.number}\nIssued ${String(inv.issue_date).slice(0, 10)}${inv.due_date ? `, due ${String(inv.due_date).slice(0, 10)}` : ''}\n\n${lines}\n\nTotal: ${ghs(inv.total)}${inv.status === 'paid' ? ' (paid)' : ''}\n${inv.notes ? `\n${inv.notes}\n` : ''}\n${settings.company_name || 'Aurelia Residence'}${settings.contact_phone ? `\n${settings.contact_phone}` : ''}`,
  });
  audit(ctx.user.id, 'invoice.email', 'invoice', inv.id, {});
  return { ok: true };
});

// ------------------------------------------------------------------- Refunds
adminRoutes.get('/refunds', can('refunds.process'), async (ctx) => {
  const status = ctx.query.get('status');
  return await all(
    `SELECT r.*, b.reference AS booking_reference, b.guest_name, p.reference AS payment_reference, p.provider, p.channel
     FROM refunds r JOIN bookings b ON b.id = r.booking_id JOIN payments p ON p.id = r.payment_id
     ${status ? 'WHERE r.status = :status' : ''} ORDER BY CASE r.status WHEN 'requested' THEN 0 ELSE 1 END, r.created_at DESC LIMIT 200`,
    status ? { status } : {},
  );
});

adminRoutes.post('/refunds/:id/process', can('refunds.process'), async (ctx) => {
  const { action, notes } = await readJson(ctx.req);
  await processRefund(Number(ctx.params.id), ctx.user, action, typeof notes === 'string' ? notes.slice(0, 500) : '');
  return await one('SELECT * FROM refunds WHERE id = :id', { id: Number(ctx.params.id) });
});

// ------------------------------------------------------------------ Payments
function paymentFilters(q) {
  const where = ['1 = 1'];
  const params = {};
  if (q.get('status')) { where.push('p.status = :status'); params.status = q.get('status'); }
  if (isIsoDate(q.get('from'))) { where.push('(p.created_at)::date >= :from'); params.from = q.get('from'); }
  if (isIsoDate(q.get('to'))) { where.push('(p.created_at)::date <= :to'); params.to = q.get('to'); }
  if (q.get('q')) { where.push('(p.reference ILIKE :s OR b.reference ILIKE :s OR b.guest_name ILIKE :s)'); params.s = `%${q.get('q').trim()}%`; }
  return { where: where.join(' AND '), params };
}

// Mobile Money sent directly to the business wallet: staff check the wallet, then approve or reject.
adminRoutes.get('/payments/awaiting', can('bookings.manage'), async () => await pendingMomoTransfers());

adminRoutes.post('/payments/:id/approve', can('bookings.manage'), async (ctx) => {
  const body = await readJson(ctx.req);
  const id = Number(ctx.params.id);
  if (!Number.isInteger(id)) throw notFound('Payment not found.');
  await approveMomoTransfer(id, ctx.user, typeof body.notes === 'string' ? body.notes.trim().slice(0, 200) : '');
  return { ok: true };
});

adminRoutes.post('/payments/:id/reject', can('bookings.manage'), async (ctx) => {
  const body = await readJson(ctx.req);
  const id = Number(ctx.params.id);
  if (!Number.isInteger(id)) throw notFound('Payment not found.');
  const data = new Validator(body).string('reason', { min: 3, max: 300, label: 'Reason' }).done();
  await rejectMomoTransfer(id, ctx.user, data.reason);
  return { ok: true };
});

adminRoutes.get('/payments', can('reports.view'), async (ctx) => {
  const { where, params } = paymentFilters(ctx.query);
  const { page, size, offset } = pageParams(ctx.query, { defaultSize: 25, maxSize: 100 });
  const total = (await one(`SELECT COUNT(*) AS n FROM payments p JOIN bookings b ON b.id = p.booking_id WHERE ${where}`, params)).n;
  const items = await all(
    `SELECT p.reference, p.provider, p.provider_transaction_id, p.amount, p.amount_refunded, p.currency, p.channel, p.status, p.verified_at, p.created_at,
       p.receipt_number, p.sender_network, p.sender_number, b.reference AS booking_reference, b.guest_name, pr.name AS property_name,
       (SELECT ps.reference FROM payment_sessions ps WHERE ps.booking_id = b.id ORDER BY ps.id DESC LIMIT 1) AS documents_reference
     FROM payments p JOIN bookings b ON b.id = p.booking_id JOIN properties pr ON pr.id = b.property_id WHERE ${where} ORDER BY p.created_at DESC LIMIT :size OFFSET :offset`,
    { ...params, size, offset },
  );
  return { total, page, page_size: size, items };
});

const csvCell = (v) => {
  let s = v == null ? '' : String(v);
  if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`; // neutralise spreadsheet formula injection
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

adminRoutes.get('/payments/export.csv', can('reports.view'), async (ctx) => {
  const { where, params } = paymentFilters(ctx.query);
  const rows = await all(
    `SELECT p.created_at, p.verified_at, p.reference, b.reference AS booking_reference, b.guest_name, p.provider, p.channel, p.status,
       p.amount, p.amount_refunded FROM payments p JOIN bookings b ON b.id = p.booking_id WHERE ${where} ORDER BY p.created_at DESC`,
    params,
  );
  const header = ['Created', 'Verified', 'Payment reference', 'Booking reference', 'Guest', 'Provider', 'Channel', 'Status', 'Amount (GHS)', 'Refunded (GHS)'];
  const lines = [header.join(',')].concat(rows.map((r) => [r.created_at, r.verified_at, r.reference, r.booking_reference, r.guest_name, r.provider, r.channel, r.status, (r.amount / 100).toFixed(2), (r.amount_refunded / 100).toFixed(2)].map(csvCell).join(',')));
  sendText(ctx.res, 200, lines.join('\n'), 'text/csv; charset=utf-8', { 'Content-Disposition': 'attachment; filename="aurelia-residence-payments.csv"', 'Cache-Control': 'no-store' });
});

// ------------------------------------------------------------------- Reports
adminRoutes.get('/reports', can('reports.view'), async (ctx) => {
  const today = new Date().toISOString().slice(0, 10);
  // Default: the current calendar year, so confirmed upcoming stays are included.
  const from = isIsoDate(ctx.query.get('from')) ? ctx.query.get('from') : `${today.slice(0, 4)}-01-01`;
  const to = isIsoDate(ctx.query.get('to')) ? ctx.query.get('to') : `${today.slice(0, 4)}-12-31`;
  if (to < from) throw badRequest('The end date must be after the start date.');
  const days = Math.round((new Date(to) - new Date(from)) / 86_400_000) + 1;
  const params = { from, to };

  const monthly = await all(
    `SELECT to_char(b.check_in, 'YYYY-MM') AS month, COUNT(*) AS bookings,
       SUM(CASE WHEN b.status IN ('confirmed', 'completed') THEN b.nights ELSE 0 END) AS nights,
       SUM(CASE WHEN b.status IN ('confirmed', 'completed') THEN b.total_amount ELSE 0 END) AS booked_value,
       SUM(CASE WHEN b.status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled,
       SUM(CASE WHEN b.status = 'expired' THEN 1 ELSE 0 END) AS expired
     FROM bookings b WHERE b.check_in BETWEEN :from AND :to GROUP BY month ORDER BY month`,
    params,
  );
  const revenue = await all(
    `SELECT to_char(verified_at, 'YYYY-MM') AS month, SUM(amount) AS gross, SUM(amount_refunded) AS refunded, COUNT(*) AS payments
     FROM payments WHERE status IN ('success', 'partially_refunded', 'refunded') AND (verified_at)::date BETWEEN :from AND :to
     GROUP BY month ORDER BY month`,
    params,
  );
  // Occupancy: booked nights inside the window / available nights inside the window.
  const properties = (await all(
    `SELECT p.id, p.name, p.area,
       (SELECT COUNT(*) FROM bookings b WHERE b.property_id = p.id AND b.status IN ('confirmed', 'completed') AND b.check_in BETWEEN :from AND :to) AS bookings,
       (SELECT COALESCE(SUM(b.total_amount), 0) FROM bookings b WHERE b.property_id = p.id AND b.status IN ('confirmed', 'completed') AND b.check_in BETWEEN :from AND :to) AS booked_value,
       (SELECT COALESCE(SUM(GREATEST(0, LEAST(b.check_out, (:to)::date + 1) - GREATEST(b.check_in, (:from)::date))), 0)
          FROM bookings b WHERE b.property_id = p.id AND b.status IN ('confirmed', 'completed') AND b.check_in <= :to AND b.check_out > :from) AS booked_nights
     FROM properties p WHERE p.status IN ('published', 'unpublished') ORDER BY bookings DESC, booked_value DESC`,
    params,
  )).map((p) => ({ ...p, booked_nights: Math.round(p.booked_nights), occupancy: Math.round((p.booked_nights / days) * 1000) / 10 }));
  const totalNights = properties.reduce((s, p) => s + p.booked_nights, 0);
  const statusBreakdown = await all('SELECT status, COUNT(*) AS n FROM bookings WHERE check_in BETWEEN :from AND :to GROUP BY status', params);
  const channels = await all(
    `SELECT COALESCE(channel, 'unknown') AS channel, COUNT(*) AS n, SUM(amount) AS amount FROM payments
     WHERE status IN ('success', 'partially_refunded', 'refunded') AND (verified_at)::date BETWEEN :from AND :to GROUP BY channel`,
    params,
  );
  return {
    from, to, days, monthly, revenue, properties, status_breakdown: statusBreakdown, channels,
    totals: {
      gross: revenue.reduce((s, r) => s + r.gross, 0),
      refunded: revenue.reduce((s, r) => s + r.refunded, 0),
      bookings: monthly.reduce((s, m) => s + m.bookings, 0),
      nights: totalNights,
      occupancy: properties.length ? Math.round((totalNights / (days * properties.length)) * 1000) / 10 : 0,
    },
  };
});

// ----------------------------------------------------------------- Customers
adminRoutes.get('/customers', can('customers.manage'), async (ctx) => {
  const q = (ctx.query.get('q') || '').trim();
  const { page, size, offset } = pageParams(ctx.query, { defaultSize: 25, maxSize: 100 });
  const where = q ? 'WHERE (b.guest_name ILIKE :q OR b.guest_email ILIKE :q OR b.guest_phone ILIKE :q)' : '';
  const params = q ? { q: `%${q}%` } : {};
  const total = (await one(`SELECT COUNT(DISTINCT lower(b.guest_email)) AS n FROM bookings b ${where}`, params)).n;
  const items = await all(`${GUEST_SQL} ${where} GROUP BY lower(b.guest_email) ORDER BY MAX(b.created_at) DESC LIMIT :size OFFSET :offset`, { ...params, size, offset });
  return { total, page, page_size: size, items };
});

adminRoutes.get('/customers/:email', can('customers.manage'), async (ctx) => {
  const email = ctx.params.email;
  const customer = await one(`${GUEST_SQL} WHERE lower(b.guest_email) = lower(:email) GROUP BY lower(b.guest_email)`, { email });
  if (!customer) throw notFound('Customer not found.');
  const rows = await all('SELECT * FROM bookings WHERE lower(guest_email) = lower(:email) ORDER BY created_at DESC', { email });
  return { customer, bookings: await Promise.all(rows.map(adminBookingRow)) };
});

// --------------------------------------------------------- Reviews & messages
adminRoutes.get('/reviews', can('content.manage'), async () =>
  await all(
    `SELECT r.*, b.guest_name AS full_name, p.name AS property_name, b.reference AS booking_reference FROM reviews r
     JOIN properties p ON p.id = r.property_id JOIN bookings b ON b.id = r.booking_id
     ORDER BY CASE r.status WHEN 'pending' THEN 0 ELSE 1 END, r.created_at DESC LIMIT 200`,
  ),
);

adminRoutes.post('/reviews/:id', can('content.manage'), async (ctx) => {
  const body = await readJson(ctx.req);
  const id = Number(ctx.params.id);
  const review = await one('SELECT * FROM reviews WHERE id = :id', { id });
  if (!review) throw notFound('Review not found.');
  const status = ['approved', 'rejected', 'pending'].includes(body.status) ? body.status : review.status;
  const featured = status === 'approved' && body.featured === true;
  await run("UPDATE reviews SET status = :status, featured = :featured, moderated_by = :u, moderated_at = now() WHERE id = :id", { id, status, featured, u: ctx.user.id });
  audit(ctx.user.id, 'review.moderate', 'review', id, { status, featured });
  return await one('SELECT * FROM reviews WHERE id = :id', { id });
});

adminRoutes.get('/messages', can('content.manage'), async () => await all('SELECT * FROM contact_messages ORDER BY CASE status WHEN \'new\' THEN 0 ELSE 1 END, created_at DESC LIMIT 200'));

adminRoutes.post('/messages/:id', can('content.manage'), async (ctx) => {
  const { status } = await readJson(ctx.req);
  if (!['new', 'handled'].includes(status)) throw badRequest('Unknown status.');
  await run('UPDATE contact_messages SET status = :status WHERE id = :id', { status, id: Number(ctx.params.id) });
  return { ok: true };
});

// --------------------------------------------------------------------- Staff
adminRoutes.get('/staff', can('staff.manage'), async () => ({
  permissions: PERMISSIONS,
  items: (await all("SELECT id, full_name, email, phone, role, status, last_login_at, created_at FROM users WHERE role IN ('staff', 'admin') ORDER BY role, full_name")).map(async (u) => ({
    ...u,
    permissions: u.role === 'admin' ? Object.keys(PERMISSIONS) : (await all('SELECT permission FROM staff_permissions WHERE user_id = :id', { id: u.id })).map((r) => r.permission),
  })).reduce(async (acc, p) => [...(await acc), await p], []),
}));

function cleanPermissions(list) {
  return Array.isArray(list) ? [...new Set(list.filter((p) => PERMISSIONS[p]))] : [];
}

adminRoutes.post('/staff', can('staff.manage'), async (ctx) => {
  const body = await readJson(ctx.req);
  const data = new Validator(body)
    .string('full_name', { min: 2, max: 120, label: 'Full name' })
    .email('email')
    .phone('phone', { required: false })
    .password('password', { label: 'Temporary password' })
    .oneOf('role', ['staff', 'admin'], { label: 'Role' })
    .done();
  if (data.role === 'admin' && ctx.user.role !== 'admin') throw forbidden('Only administrators can create administrator accounts.');
  if (await one('SELECT 1 AS x FROM users WHERE email = :email', { email: data.email })) throw conflict('An account with this email already exists.');
  const passwordHash = await hashPassword(data.password);
  const id = await transaction(async () => {
    const { lastInsertRowid } = await run(
      "INSERT INTO users (email, password_hash, full_name, phone, role, email_verified_at) VALUES (:email, :hash, :name, :phone, :role, now()) RETURNING id",
      { email: data.email, hash: passwordHash, name: data.full_name, phone: data.phone || null, role: data.role },
    );
    const uid = Number(lastInsertRowid);
    if (data.role === 'staff') for (const p of cleanPermissions(body.permissions)) await run('INSERT INTO staff_permissions (user_id, permission) VALUES (:uid, :p)', { uid, p });
    return uid;
  });
  sendEmailLater({ to: data.email, subject: 'Your Aurelia Residence staff account', text: `Hello ${data.full_name},\n\nA staff account has been created for you. Log in at ${config.appUrl}/login with this email address and the temporary password shared by your administrator. To choose your own password, use "Forgot your password?" on the login page.\n\nAurelia Residence` });
  audit(ctx.user.id, 'staff.create', 'user', id, { role: data.role });
  ctx.status = 201;
  return { id };
});

adminRoutes.put('/staff/:id', can('staff.manage'), async (ctx) => {
  const id = Number(ctx.params.id);
  const target = await one("SELECT * FROM users WHERE id = :id AND role IN ('staff', 'admin')", { id });
  if (!target) throw notFound('Staff member not found.');
  if (target.role === 'admin' && ctx.user.role !== 'admin') throw forbidden('Only administrators can change administrator accounts.');
  const body = await readJson(ctx.req);
  if (id === ctx.user.id && body.status === 'suspended') throw badRequest('You cannot suspend your own account.');
  const status = ['active', 'suspended'].includes(body.status) ? body.status : target.status;
  await transaction(async () => {
    await run("UPDATE users SET status = :status, updated_at = now() WHERE id = :id", { id, status });
    if (target.role === 'staff' && Array.isArray(body.permissions)) {
      await run('DELETE FROM staff_permissions WHERE user_id = :id', { id });
      for (const p of cleanPermissions(body.permissions)) await run('INSERT INTO staff_permissions (user_id, permission) VALUES (:id, :p)', { id, p });
    }
  });
  if (status === 'suspended') await run('DELETE FROM sessions WHERE user_id = :id', { id });
  audit(ctx.user.id, 'staff.update', 'user', id, { status, permissions: body.permissions });
  return { ok: true };
});

// ------------------------------------------------------------------ Settings
const SETTING_FIELDS = ['company_name', 'contact_email', 'contact_phone', 'whatsapp_number', 'office_address', 'office_hours', 'social_links', 'payment_hold_minutes', 'free_cancellation_hours', 'late_cancellation_refund_percent', 'faqs', 'momo_payee', 'momo_payee_2', 'bank_payee', 'earliest_bookable_date', 'booking_window_end'];

adminRoutes.get('/settings', can('settings.manage'), async () => {
  const s = await getAllSettings();
  return Object.fromEntries(SETTING_FIELDS.map((k) => [k, s[k]]));
});

adminRoutes.put('/settings', can('settings.manage'), async (ctx) => {
  const body = await readJson(ctx.req, 100_000);
  const v = new Validator(body)
    .string('company_name', { min: 2, max: 80, label: 'Company name' })
    .email('contact_email', { required: false, label: 'Contact email' })
    .phone('contact_phone', { required: false, label: 'Contact phone' })
    .phone('whatsapp_number', { required: false, label: 'WhatsApp number' })
    .string('office_address', { required: false, max: 300, label: 'Office address' })
    .string('office_hours', { required: false, max: 200, label: 'Office hours' })
    .int('payment_hold_minutes', { min: 10, max: 10080, label: 'Payment deadline (minutes)' })
    .int('free_cancellation_hours', { min: 0, max: 720, label: 'Free cancellation window (hours)' })
    .int('late_cancellation_refund_percent', { min: 0, max: 100, label: 'Late cancellation refund (%)' })
    .date('earliest_bookable_date', { required: false, label: 'Open bookings from' })
    .date('booking_window_end', { required: false, label: 'Last check-in date' });
  const social = {};
  for (const key of ['instagram', 'facebook', 'x', 'tiktok', 'linkedin']) {
    const url = String(body.social_links?.[key] || '').trim();
    if (url && !/^https:\/\/[^\s]+$/.test(url)) v.fail(`social_links.${key}`, 'Social links must start with https://');
    social[key] = url.slice(0, 300);
  }
  const faqs = Array.isArray(body.faqs)
    ? body.faqs.slice(0, 30).map((f) => ({ q: String(f?.q || '').trim().slice(0, 200), a: String(f?.a || '').trim().slice(0, 2000) })).filter((f) => f.q && f.a)
    : [];
  // Payment accounts guests pay into. Leaving the bank account number empty hides bank transfer.
  const txt = (o, k, max) => String(o?.[k] ?? '').trim().replace(/\s+/g, ' ').slice(0, max);
  const payees = {};
  if (body.momo_payee && typeof body.momo_payee === 'object') {
    const number = normaliseGhanaPhone(body.momo_payee.number);
    if (!number) v.fail('momo_payee.number', 'Enter a valid Ghana mobile number.');
    const name = txt(body.momo_payee, 'name', 80);
    if (name.length < 2) v.fail('momo_payee.name', 'Enter the name on the wallet.');
    payees.momo_payee = { name, number, network: txt(body.momo_payee, 'network', 40) };
  }
  // Optional second wallet; leaving its number empty removes it from the checkout.
  if (body.momo_payee_2 && typeof body.momo_payee_2 === 'object') {
    const raw = txt(body.momo_payee_2, 'number', 20);
    if (!raw) payees.momo_payee_2 = null;
    else {
      const number = normaliseGhanaPhone(raw);
      if (!number) v.fail('momo_payee_2.number', 'Enter a valid Ghana mobile number.');
      const name = txt(body.momo_payee_2, 'name', 80);
      if (name.length < 2) v.fail('momo_payee_2.name', 'Enter the name on the wallet.');
      payees.momo_payee_2 = { name, number, network: txt(body.momo_payee_2, 'network', 40) };
    }
  }
  if (body.bank_payee && typeof body.bank_payee === 'object') {
    const bank = { bank_name: txt(body.bank_payee, 'bank_name', 80), account_name: txt(body.bank_payee, 'account_name', 120), account_number: txt(body.bank_payee, 'account_number', 34).replace(/\s/g, ''), branch: txt(body.bank_payee, 'branch', 80), swift: txt(body.bank_payee, 'swift', 20) };
    if (bank.account_number && !/^[0-9A-Za-z-]{6,34}$/.test(bank.account_number)) v.fail('bank_payee.account_number', 'Enter a valid account number.');
    if (bank.account_number && (!bank.bank_name || !bank.account_name)) v.fail('bank_payee.bank_name', 'Enter the bank and the account name.');
    payees.bank_payee = bank;
  }
  if (body.earliest_bookable_date && body.booking_window_end && body.booking_window_end < body.earliest_bookable_date) v.fail('booking_window_end', 'The last check-in date must be after the opening date.');
  const data = v.done();
  for (const [k, val] of Object.entries({ ...data, social_links: social, faqs, ...payees })) await setSetting(k, val, ctx.user.id);
  audit(ctx.user.id, 'settings.update', 'settings', null);
  const saved = await getAllSettings();
  return Object.fromEntries(SETTING_FIELDS.map((k) => [k, saved[k]]));
});

adminRoutes.get('/audit', can('staff.manage'), async () =>
  await all('SELECT a.*, u.full_name FROM audit_log a LEFT JOIN users u ON u.id = a.user_id ORDER BY a.id DESC LIMIT 200'),
);

