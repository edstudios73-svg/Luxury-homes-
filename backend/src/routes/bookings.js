// Guest checkout: anyone can reserve and pay without an account.
// Each booking has a private access key (see lib/security.js) that the guest receives on reservation
// and in emails; it is required to view, pay for, cancel or review that booking. Staff sessions can
// access any booking. Guests on another device recover the key with reference + email.
import { config } from '../config.js';
import { one, run } from '../db/index.js';
import { badRequest, conflict, notFound, readBody, readJson } from '../lib/http.js';
import { Router } from '../lib/router.js';
import { bookingAccessToken, rateLimit, safeEqual } from '../lib/security.js';
import { Validator } from '../lib/validate.js';
import { getProvider } from '../payments/index.js';
import { cancelBooking, createReservation, findAccessibleBooking, serializeBooking } from '../services/bookings.js';
import { openSession, pendingOnlinePaymentRef, receiptFor, sessionView, submitMomoTransfer, submitTransfer } from '../services/checkout.js';
import { handleWebhook, initializePayment, startMomoCharge, verifyPayment } from '../services/payments.js';
import { findPublishedBySlug } from '../services/properties.js';

export const bookingRoutes = new Router();

const keyFrom = (ctx, body = {}) => body.key || ctx.query.get('key') || ctx.req.headers['x-booking-key'];

async function accessible(ctx, reference, body) {
  const b = await findAccessibleBooking(reference, { token: keyFrom(ctx, body), user: ctx.user });
  if (!b) throw notFound('Booking not found. Check the reference and your booking link.');
  return b;
}

// Create a reservation (temporary hold) — instant, no account or manual approval needed.
bookingRoutes.post('/bookings', async (ctx) => {
  // Holds block dates for other guests, so limit how many one visitor can create.
  rateLimit(`book-ip:${ctx.ip}`, 300, 3600_000); // many phones share one mobile-network address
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
  // Clients may hold several unpaid reservations at once (staff decide which to accept); this only
  // stops automated abuse.
  rateLimit(`book-email:${data.guest_email}`, 60, 3600_000);
  const property = await findPublishedBySlug(data.property);
  if (!property) throw notFound('This residence is not available.');
  const booking = await createReservation(ctx.user, property, data);
  ctx.status = 201;
  return { booking: await serializeBooking(booking), key: bookingAccessToken(booking.reference) };
});

// Recover access on another device: reference + the email used when booking.
bookingRoutes.post('/bookings/lookup', async (ctx) => {
  rateLimit(`lookup:${ctx.ip}`, 120, 15 * 60_000);
  const body = await readJson(ctx.req);
  const reference = String(body.reference || '').trim().toUpperCase();
  const email = String(body.email || '').trim().toLowerCase();
  if (!reference || !email) throw badRequest('Enter your booking reference and email.');
  const b = await one('SELECT * FROM bookings WHERE reference = :reference', { reference });
  if (!b || !safeEqual(b.guest_email.toLowerCase(), email)) throw notFound('No booking matches that reference and email.');
  return { booking: await serializeBooking(b), key: bookingAccessToken(b.reference) };
});

bookingRoutes.get('/bookings/:reference', async (ctx) => {
  const b = await accessible(ctx, ctx.params.reference);
  return { booking: await serializeBooking(b) };
});

bookingRoutes.post('/bookings/:reference/cancel', async (ctx) => {
  const body = await readJson(ctx.req);
  const b = await accessible(ctx, ctx.params.reference, body);
  const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 500) : '';
  const result = await cancelBooking(b, ctx.user, { reason });
  return { ...result, booking: await serializeBooking(await one('SELECT * FROM bookings WHERE id = :id', { id: b.id })) };
});

bookingRoutes.post('/bookings/:reference/review', async (ctx) => {
  const body = await readJson(ctx.req);
  const b = await accessible(ctx, ctx.params.reference, body);
  if (b.status !== 'completed') throw badRequest('You can review a stay once it is completed.');
  if (await one('SELECT 1 AS x FROM reviews WHERE booking_id = :id', { id: b.id })) throw conflict('This stay has already been reviewed.');
  const data = new Validator(body)
    .int('rating', { min: 1, max: 5, label: 'Rating' })
    .string('comment', { min: 10, max: 2000, label: 'Review' })
    .done();
  await run('INSERT INTO reviews (booking_id, user_id, property_id, rating, comment) VALUES (:b, :u, :p, :rating, :comment)', {
    b: b.id, u: b.user_id, p: b.property_id, ...data,
  });
  ctx.status = 201;
  return { ok: true };
});

// ------------------------------------------------------------------ Branded checkout
// The booking key opens a checkout session; after that the unguessable session reference is the
// capability for /checkout/<reference>. The amount is always taken from the booking on the server.
bookingRoutes.post('/payments/sessions', async (ctx) => {
  rateLimit(`paysession:${ctx.ip}`, 600, 3600_000);
  const body = await readJson(ctx.req);
  const b = await accessible(ctx, body.booking_reference, body);
  const s = await openSession(b);
  ctx.status = 201;
  return { reference: s.reference, url: `/checkout/${s.reference}` };
});

bookingRoutes.get('/payments/sessions/:reference', async (ctx) => {
  rateLimit(`payview:${ctx.ip}`, 5000, 3600_000);
  return await sessionView(ctx.params.reference);
});

// The guest has sent Mobile Money to the business wallet and gives the transaction details.
bookingRoutes.post('/payments/sessions/:reference/momo', async (ctx) => {
  rateLimit(`paymomo:${ctx.ip}`, 300, 3600_000);
  return await submitMomoTransfer(ctx.params.reference, await readJson(ctx.req));
});

// Mobile Money or bank transfer sent directly to the business: the guest gives the payer details.
bookingRoutes.post('/payments/sessions/:reference/transfer', async (ctx) => {
  rateLimit(`paymomo:${ctx.ip}`, 300, 3600_000);
  return await submitTransfer(ctx.params.reference, await readJson(ctx.req));
});

// Card (or any connected gateway): starts the provider's hosted payment page.
bookingRoutes.post('/payments/sessions/:reference/card', async (ctx) => {
  rateLimit(`payinit:${ctx.ip}`, 300, 3600_000);
  const view = await sessionView(ctx.params.reference);
  const b = await one('SELECT * FROM bookings WHERE reference = :r', { r: view.booking.reference });
  return await initializePayment(b, null);
});

// Send the Mobile Money prompt straight to the guest's phone from the checkout page (fast path, no
// hosted page). Returns { status: 'prompt_sent' | 'otp_required', message? }.
bookingRoutes.post('/payments/sessions/:reference/charge', async (ctx) => {
  rateLimit(`paycharge:${ctx.ip}`, 120, 3600_000);
  const body = await readJson(ctx.req);
  return await startMomoCharge(ctx.params.reference, { network: body.network, number: body.number, otpcode: body.otpcode });
});

// The guest has come back from the payment company's page: re-check the online payment with the gateway
// so the checkout screen moves on to verification and the receipt without waiting for the webhook.
bookingRoutes.post('/payments/sessions/:reference/refresh', async (ctx) => {
  rateLimit(`payrefresh:${ctx.ip}`, 1200, 3600_000);
  const ref = await pendingOnlinePaymentRef(ctx.params.reference);
  if (ref) {
    try { await verifyPayment(ref); } catch (err) { console.error('[payments] refresh verify:', err.message); }
  }
  return await sessionView(ctx.params.reference);
});

bookingRoutes.get('/payments/sessions/:reference/receipt', async (ctx) => {
  rateLimit(`payview:${ctx.ip}`, 5000, 3600_000);
  return await receiptFor(ctx.params.reference);
});

bookingRoutes.post('/payments/initialize', async (ctx) => {
  rateLimit(`payinit:${ctx.ip}`, 300, 3600_000);
  const body = await readJson(ctx.req);
  const b = await accessible(ctx, body.booking_reference, body);
  return await initializePayment(b, ctx.user);
});

// Called by the payment callback page. Verification happens server-to-server with the gateway and
// is idempotent; payment references are unguessable, and only the outcome is returned.
bookingRoutes.post('/payments/verify', async (ctx) => {
  rateLimit(`payverify:${ctx.ip}`, 1200, 3600_000);
  const { reference } = await readJson(ctx.req);
  if (typeof reference !== 'string' || reference.length > 80) throw notFound('Payment not found.');
  return await verifyPayment(reference);
});

// Gateway webhooks (signature-verified; exempt from the CSRF header check in server.js).
for (const provider of ['paystack', 'flutterwave', 'moolre']) {
  bookingRoutes.post(`/payments/webhook/${provider}`, async (ctx) => {
    const raw = await readBody(ctx.req, 200_000);
    await handleWebhook(provider, ctx.req.headers, raw);
    return { received: true };
  });
}

// Development sandbox checkout (refused in production).
bookingRoutes.get('/payments/sandbox/:reference', async (ctx) => {
  if (config.isProduction || config.payments.provider !== 'dev-sandbox') throw notFound();
  const row = await one(
    `SELECT p.reference, p.amount, b.reference AS booking_reference, pr.name AS property_name
     FROM payments p JOIN bookings b ON b.id = p.booking_id JOIN properties pr ON pr.id = b.property_id WHERE p.reference = :r`,
    { r: ctx.params.reference },
  );
  if (!row) throw notFound();
  return row;
});

bookingRoutes.post('/payments/sandbox/:reference', async (ctx) => {
  if (config.isProduction || config.payments.provider !== 'dev-sandbox') throw notFound();
  const { outcome } = await readJson(ctx.req);
  await getProvider('dev-sandbox').complete(ctx.params.reference, outcome === 'success' ? 'success' : 'failed');
  return { ok: true };
});
