// Reservation lifecycle: create (temporary hold) → pay → confirm, plus expiry, cancellation and completion.
import { config } from '../config.js';
import { notifyStaff } from './push.js';
import { all, audit, isConflictError, one, run, savepoint, sqlNow, transaction } from '../db/index.js';
import { checkInMoment, todayIso } from '../lib/dates.js';
import { badRequest, conflict, HttpError } from '../lib/http.js';
import { bookingReference, checkBookingAccessToken } from '../lib/security.js';
import { bookingEmail, notify } from './notifications.js';
import { calculatePrice, checkStayRules, RuleError } from './pricing.js';
import { feesFor, toCard, unavailableNights } from './properties.js';
import { earliestCheckInDate, getSetting, lastCheckInDate } from './settings.js';

export const STATUS_LABELS = {
  pending_payment: 'Reserved — awaiting payment',
  payment_processing: 'Payment processing',
  confirmed: 'Confirmed',
  expired: 'Expired',
  cancelled: 'Cancelled',
  completed: 'Completed',
};

export async function quoteStay(property, { checkIn, checkOut, guests }) {
  if (property.is_demo) throw badRequest('This is a demonstration listing and cannot be booked. Please choose one of our residences.');
  try {
    const nights = checkStayRules({ checkIn, checkOut, guests, property, earliest: await earliestCheckInDate(), latest: await lastCheckInDate() });
    const blocked = await unavailableNights(property.id, checkIn, checkOut);
    if (blocked.length) {
      throw conflict('Some of these nights are no longer available. Choose different dates.', 'BOOKING_CONFLICT');
    }
    return calculatePrice(property, nights, Number(guests), await feesFor(property.id));
  } catch (err) {
    if (err instanceof RuleError) throw badRequest(err.message, { [err.field]: err.message });
    throw err;
  }
}

/** Creates a reservation (temporary hold). `user` is null for guest checkout. */
export async function createReservation(user, property, input) {
  const holdMinutes = Math.max(5, Number(await getSetting('payment_hold_minutes', 30)) || 30);
  const booking = await transaction(async () => {
    // Re-validate inside the write lock so the quote reflects the latest bookings.
    const quote = await quoteStay(property, { checkIn: input.check_in, checkOut: input.check_out, guests: input.guests });
    const holdExpires = sqlNow(new Date(Date.now() + holdMinutes * 60_000));
    for (let attempt = 0; attempt < 5; attempt++) {
      const reference = bookingReference();
      if (await one('SELECT 1 AS x FROM bookings WHERE reference = :reference', { reference })) continue;
      try {
        const { lastInsertRowid } = await run(
          `INSERT INTO bookings (reference, user_id, property_id, check_in, check_out, nights, guests, guest_name, guest_email,
             guest_phone, special_requests, status, subtotal, fees_total, total_amount, price_breakdown, hold_expires_at)
           VALUES (:reference, :userId, :propertyId, :checkIn, :checkOut, :nights, :guests, :guestName, :guestEmail,
             :guestPhone, :requests, 'pending_payment', :subtotal, :feesTotal, :total, :breakdown, :holdExpires)
           RETURNING id`,
          {
            reference,
            userId: user?.id ?? null,
            propertyId: property.id,
            checkIn: input.check_in,
            checkOut: input.check_out,
            nights: quote.nights,
            guests: quote.guests,
            guestName: input.guest_name,
            guestEmail: input.guest_email,
            guestPhone: input.guest_phone,
            requests: input.special_requests || '',
            subtotal: quote.subtotal,
            feesTotal: quote.fees_total,
            total: quote.total,
            breakdown: JSON.stringify(quote),
            holdExpires,
          },
        );
        return await one('SELECT * FROM bookings WHERE id = :id', { id: Number(lastInsertRowid) });
      } catch (err) {
        if (isConflictError(err)) throw conflict('These dates were just reserved by someone else. Choose different dates.', 'BOOKING_CONFLICT');
        throw err;
      }
    }
    throw new HttpError(500, 'Could not generate a booking reference. Please try again.');
  });

  await bookingEmail('reserved', booking.id);
  await audit(user?.id ?? null, 'booking.create', 'booking', booking.id, { reference: booking.reference, guest: !user });
  return booking;
}

/** A booking the requester may access: staff always; guests with the booking's private access key. */
export async function findAccessibleBooking(reference, { token, user } = {}) {
  if (typeof reference !== 'string' || reference.length > 40) return null;
  const b = await one('SELECT * FROM bookings WHERE reference = :reference', { reference });
  if (!b) return null;
  const isStaff = user && (user.role === 'admin' || user.role === 'staff');
  return isStaff || checkBookingAccessToken(b.reference, token) ? b : null;
}

/** The deadline after which an unpaid hold no longer blocks the dates. */
export function holdDeadline(b) {
  const base = new Date(b.hold_expires_at);
  return b.status === 'payment_processing' ? new Date(base.getTime() + config.rules.processingGraceMinutes * 60_000) : base;
}

export async function amountPaid(bookingId) {
  return await one("SELECT COALESCE(SUM(amount), 0) AS paid, COALESCE(SUM(amount_refunded), 0) AS refunded FROM payments WHERE booking_id = :bookingId AND status IN ('success', 'refunded', 'partially_refunded')", { bookingId });
}

export async function serializeBooking(b, { includePrivate = false } = {}) {
  const property = await one('SELECT * FROM properties WHERE id = :id', { id: b.property_id });
  const paid = await amountPaid(b.id);
  const payments = await all(`SELECT reference, provider, amount, currency, channel, status, amount_refunded, verified_at, created_at${includePrivate ? ', sender_network, sender_number, receipt_number' : ''} FROM payments WHERE booking_id = :id ORDER BY id DESC`, { id: b.id });
  const refunds = await all('SELECT id, amount, reason, status, created_at, processed_at FROM refunds WHERE booking_id = :id ORDER BY id DESC', { id: b.id });
  const review = await one('SELECT rating, comment, status, created_at FROM reviews WHERE booking_id = :id', { id: b.id });
  const showAddress = ['confirmed', 'completed'].includes(b.status);
  const isUnpaid = ['pending_payment', 'payment_processing'].includes(b.status);
  return {
    reference: b.reference,
    status: b.status,
    status_label: STATUS_LABELS[b.status],
    property: property ? { ...await toCard(property), check_in_time: property.check_in_time, check_out_time: property.check_out_time, address_line: showAddress ? property.address_line : null } : null,
    check_in: b.check_in,
    check_out: b.check_out,
    nights: b.nights,
    guests: b.guests,
    guest_name: b.guest_name,
    guest_email: b.guest_email,
    guest_phone: b.guest_phone,
    special_requests: b.special_requests,
    currency: b.currency,
    subtotal: b.subtotal,
    fees_total: b.fees_total,
    total_amount: b.total_amount,
    price_breakdown: JSON.parse(b.price_breakdown),
    amount_paid: paid.paid,
    amount_refunded: paid.refunded,
    payment_status: paymentStatusFor(b, paid),
    payment_deadline: isUnpaid ? holdDeadline(b).toISOString() : null,
    can_pay: isUnpaid && holdDeadline(b) > new Date(),
    cancellation: await cancellationPreview(b),
    can_review: b.status === 'completed' && !review,
    review,
    payments,
    refunds,
    created_at: b.created_at,
    confirmed_at: b.confirmed_at,
    cancelled_at: b.cancelled_at,
    cancellation_reason: b.cancellation_reason,
    ...(includePrivate ? { id: b.id, user_id: b.user_id, hold_expires_at: b.hold_expires_at } : {}),
  };
}

function paymentStatusFor(b, paid) {
  if (paid.refunded > 0) return paid.refunded >= paid.paid ? 'Refunded' : 'Partially refunded';
  if (paid.paid >= b.total_amount) return 'Paid';
  if (b.status === 'payment_processing') return 'Processing';
  if (b.status === 'pending_payment') return 'Awaiting payment';
  return 'Unpaid';
}

/** What happens if the customer cancels now. */
export async function cancellationPreview(b, now = new Date()) {
  if (['pending_payment', 'payment_processing'].includes(b.status)) {
    return { allowed: true, refund_amount: 0, message: 'This reservation has not been paid. Cancelling releases the dates.' };
  }
  if (b.status !== 'confirmed') return { allowed: false, refund_amount: 0, message: null };
  const property = await one('SELECT check_in_time FROM properties WHERE id = :id', { id: b.property_id });
  const checkIn = checkInMoment(b.check_in, property?.check_in_time || '14:00');
  if (checkIn <= now) return { allowed: false, refund_amount: 0, message: 'Your stay has started. Contact us for help with changes.' };
  const freeHours = Number(await getSetting('free_cancellation_hours', 72));
  const latePct = Math.min(100, Math.max(0, Number(await getSetting('late_cancellation_refund_percent', 0))));
  const hoursLeft = (checkIn - now) / 3_600_000;
  const { paid, refunded } = await amountPaid(b.id);
  const refundable = Math.max(0, paid - refunded);
  if (hoursLeft >= freeHours) {
    return { allowed: true, refund_amount: refundable, message: `You are cancelling more than ${freeHours} hours before check-in, so you are eligible for a full refund.` };
  }
  const amount = Math.round((refundable * latePct) / 100);
  return {
    allowed: true,
    refund_amount: amount,
    message: latePct > 0
      ? `Check-in is less than ${freeHours} hours away, so ${latePct}% of the amount paid is refundable.`
      : `Check-in is less than ${freeHours} hours away, so this cancellation is not eligible for a refund.`,
  };
}

/**
 * Cancel a booking. Customers get the policy refund; staff may override the refund amount.
 * Refunds are recorded as 'requested' and paid out by an authorised administrator.
 */
export async function cancelBooking(b, actor, { reason = '', refundAmount = null, byStaff = false } = {}) {
  const preview = await cancellationPreview(b);
  if (!byStaff && !preview.allowed) throw badRequest('This booking can no longer be cancelled online.');
  if (!['pending_payment', 'payment_processing', 'confirmed'].includes(b.status)) throw badRequest('Only active bookings can be cancelled.');
  const payment = await one("SELECT * FROM payments WHERE booking_id = :id AND status IN ('success', 'partially_refunded') ORDER BY id DESC LIMIT 1", { id: b.id });
  let refund = byStaff && refundAmount != null ? refundAmount : preview.refund_amount;
  if (payment) refund = Math.min(refund, payment.amount - payment.amount_refunded);
  else refund = 0;

  await transaction(async () => {
    await run(
      `UPDATE bookings SET status = 'cancelled', cancelled_at = now(), cancelled_by = :actor,
         cancellation_reason = :reason, updated_at = now() WHERE id = :id`,
      { id: b.id, actor: actor?.id ?? null, reason: reason || (byStaff ? 'Cancelled by Aurelia Residence' : 'Cancelled by guest') },
    );
    if (refund > 0 && payment) {
      await run(
        'INSERT INTO refunds (booking_id, payment_id, amount, reason, requested_by) VALUES (:bookingId, :paymentId, :amount, :reason, :actor)',
        { bookingId: b.id, paymentId: payment.id, amount: refund, reason: reason || 'Booking cancellation', actor: actor?.id ?? null },
      );
    }
  });
  await notify(b.user_id, {
    type: 'booking_cancelled',
    title: `Booking ${b.reference} cancelled`,
    body: refund > 0 ? `A refund of GHS ${(refund / 100).toFixed(2)} has been requested and will be processed by our team.` : 'Your booking has been cancelled.',
    link: `/bookings?booking=${b.reference}`,
  });
  await bookingEmail('cancelled', b.id);
  audit(actor?.id ?? null, 'booking.cancel', 'booking', b.id, { refund, byStaff });
  return { refund_amount: refund };
}

/** Marks a booking confirmed after a verified payment. Returns false if the dates were lost meanwhile. */
export async function confirmBooking(bookingId) {
  const b = await one('SELECT * FROM bookings WHERE id = :id', { id: bookingId });
  if (!b) return false;
  if (b.status === 'confirmed' || b.status === 'completed') return true;
  try {
    // A savepoint keeps the surrounding transaction usable if the dates turn out to be taken.
    await savepoint(async () => await run(
      "UPDATE bookings SET status = 'confirmed', confirmed_at = now(), updated_at = now() WHERE id = :id",
      { id: bookingId },
    ));
  } catch (err) {
    if (isConflictError(err)) return false;
    throw err;
  }
  await notify(b.user_id, {
    type: 'booking_confirmed',
    title: `Booking ${b.reference} confirmed`,
    body: `Your payment was verified. See you on ${b.check_in}.`,
    link: `/bookings?booking=${b.reference}`,
  });
  await bookingEmail('confirmed', bookingId);
  const info = await one('SELECT b.reference, b.guest_name, b.check_in, b.check_out, b.nights, b.total_amount, p.name AS property FROM bookings b JOIN properties p ON p.id = b.property_id WHERE b.id = :id', { id: bookingId });
  await notifyStaff('orders', {
    title: `New booking: ${info.property}`,
    body: `${info.guest_name} · ${info.check_in} to ${info.check_out} (${info.nights} night${info.nights === 1 ? '' : 's'}) · GHS ${(info.total_amount / 100).toLocaleString('en-GH')}`,
    url: `/admin#bookings/q=${encodeURIComponent(info.reference)}`,
    tag: `order-${info.reference}`,
  });
  return true;
}

/** Releases holds whose payment deadline has passed. Returns bookings that were expired. */
export async function expireUnpaidHolds() {
  const stale = await all(
    `SELECT id, user_id, reference FROM bookings
     WHERE (status = 'pending_payment' AND hold_expires_at <= now())
        OR (status = 'payment_processing' AND (hold_expires_at + interval '${config.rules.processingGraceMinutes} minutes') <= now())`,
  );
  for (const b of stale) {
    await run("UPDATE bookings SET status = 'expired', expired_at = now(), updated_at = now() WHERE id = :id AND status IN ('pending_payment', 'payment_processing')", { id: b.id });
    await notify(b.user_id, {
      type: 'booking_expired',
      title: `Reservation ${b.reference} expired`,
      body: 'The payment deadline passed and the dates were released.',
      link: `/bookings?booking=${b.reference}`,
    });
    await bookingEmail('expired', b.id);
  }
  return stale;
}

export async function completeFinishedStays() {
  const done = await all("SELECT id, user_id, reference FROM bookings WHERE status = 'confirmed' AND check_out <= :today", { today: todayIso() });
  for (const b of done) {
    await run("UPDATE bookings SET status = 'completed', completed_at = now(), updated_at = now() WHERE id = :id", { id: b.id });
    await notify(b.user_id, {
      type: 'booking_completed',
      title: 'Thank you for staying with us',
      body: `Your stay ${b.reference} is complete. You can now leave a review from your dashboard.`,
      link: `/bookings?booking=${b.reference}`,
    });
  }
  return done;
}
