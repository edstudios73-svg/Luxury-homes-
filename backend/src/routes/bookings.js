import { config } from '../config.js';
import { notFound, readJson } from '../lib/http.js';
import { Router } from '../lib/router.js';
import { rateLimit } from '../lib/security.js';
import { Validator } from '../lib/validate.js';
import { requireUser, requireVerifiedUser } from '../services/auth.js';
import { createReservation, findBookingForUser, serializeBooking } from '../services/bookings.js';
import { findPublishedBySlug } from '../services/properties.js';
import { handleWebhook, initializePayment, verifyPayment } from '../services/payments.js';
import { readBody, forbidden } from '../lib/http.js';
import { getProvider } from '../payments/index.js';
import { one } from '../db/index.js';

export const bookingRoutes = new Router();

// Create a reservation (temporary hold) — instant, no manual approval.
bookingRoutes.post('/bookings', requireVerifiedUser, async (ctx) => {
  rateLimit(`book:${ctx.user.id}`, 20, 3600_000);
  const body = await readJson(ctx.req);
  const data = new Validator(body)
    .string('property', { max: 120, label: 'Property' })
    .date('check_in', { label: 'Check-in' })
    .date('check_out', { label: 'Check-out' })
    .int('guests', { min: 1, max: 50, label: 'Guests' })
    .string('guest_name', { min: 2, max: 120, label: 'Full name' })
    .email('guest_email')
    .phone('guest_phone')
    .string('special_requests', { required: false, max: 1000, label: 'Special requests' })
    .done();
  if (body.accept_policies !== true) {
    new Validator({}).fail('accept_policies', 'Please accept the booking terms and cancellation policy.').done();
  }
  const property = await findPublishedBySlug(data.property);
  if (!property) throw notFound('This property is not available.');
  const booking = await createReservation(ctx.user, property, data);
  ctx.status = 201;
  return { booking: await serializeBooking(booking) };
});

bookingRoutes.get('/bookings/:reference', requireUser, async (ctx) => {
  const b = await findBookingForUser(ctx.params.reference, ctx.user);
  if (!b) throw notFound('Booking not found.');
  return { booking: await serializeBooking(b) };
});

bookingRoutes.post('/payments/initialize', requireUser, async (ctx) => {
  rateLimit(`payinit:${ctx.user.id}`, 15, 3600_000);
  const { booking_reference: ref } = await readJson(ctx.req);
  const b = typeof ref === 'string' ? await findBookingForUser(ref, ctx.user) : null;
  if (!b || b.user_id !== ctx.user.id) throw notFound('Booking not found.');
  return await initializePayment(b, ctx.user);
});

// Called by the payment callback page. Verification happens server-to-server with the gateway.
bookingRoutes.post('/payments/verify', requireUser, async (ctx) => {
  rateLimit(`payverify:${ctx.user.id}`, 60, 3600_000);
  const { reference } = await readJson(ctx.req);
  if (typeof reference !== 'string' || reference.length > 80) throw notFound('Payment not found.');
  const owner = await one('SELECT b.user_id FROM payments p JOIN bookings b ON b.id = p.booking_id WHERE p.reference = :reference', { reference });
  if (!owner || (owner.user_id !== ctx.user.id && ctx.user.role === 'customer')) throw notFound('Payment not found.');
  return await verifyPayment(reference);
});

// Gateway webhooks (signature-verified; exempt from the CSRF header check in server.js).
for (const provider of ['paystack', 'flutterwave']) {
  bookingRoutes.post(`/payments/webhook/${provider}`, async (ctx) => {
    const raw = await readBody(ctx.req, 200_000);
    await handleWebhook(provider, ctx.req.headers, raw);
    return { received: true };
  });
}

// Development sandbox checkout (disabled in production).
bookingRoutes.get('/payments/sandbox/:reference', requireUser, async (ctx) => {
  if (config.isProduction || config.payments.provider !== 'dev-sandbox') throw notFound();
  const row = await one(
    `SELECT p.reference, p.amount, p.status, b.reference AS booking_reference, b.user_id, pr.name AS property_name
     FROM payments p JOIN bookings b ON b.id = p.booking_id JOIN properties pr ON pr.id = b.property_id WHERE p.reference = :r`,
    { r: ctx.params.reference },
  );
  if (!row || row.user_id !== ctx.user.id) throw notFound();
  return { reference: row.reference, amount: row.amount, booking_reference: row.booking_reference, property_name: row.property_name };
});

bookingRoutes.post('/payments/sandbox/:reference', requireUser, async (ctx) => {
  if (config.isProduction || config.payments.provider !== 'dev-sandbox') throw notFound();
  const { outcome } = await readJson(ctx.req);
  const row = await one('SELECT b.user_id FROM payments p JOIN bookings b ON b.id = p.booking_id WHERE p.reference = :r', { r: ctx.params.reference });
  if (!row || row.user_id !== ctx.user.id) throw forbidden();
  await getProvider('dev-sandbox').complete(ctx.params.reference, outcome === 'success' ? 'success' : 'failed');
  return { ok: true };
});
