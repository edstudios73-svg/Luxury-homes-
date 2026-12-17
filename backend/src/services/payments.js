// Payment orchestration. A booking is only ever confirmed after the server has verified the
// transaction directly with the gateway (callback verification or signed webhook → re-verify).
import { config } from '../config.js';
import { all, audit, one, run, transaction } from '../db/index.js';
import { badRequest, conflict, HttpError, notFound } from '../lib/http.js';
import { randomToken } from '../lib/security.js';
import { activeProvider, getProvider } from '../payments/index.js';
import { confirmBooking, holdDeadline } from './bookings.js';
import { nextReceiptNumber, normaliseGhanaPhone, sessionForBooking } from './checkout.js';
import { notifyStaff } from './push.js';
import { notify, sendEmailLater } from './notifications.js';

export async function initializePayment(booking, user) {
  if (!['pending_payment', 'payment_processing'].includes(booking.status)) {
    throw badRequest(booking.status === 'confirmed' ? 'This booking is already paid.' : 'This reservation can no longer be paid. Please make a new reservation.');
  }
  if (holdDeadline(booking) <= new Date()) throw conflict('The payment deadline for this reservation has passed.', 'HOLD_EXPIRED');
  if (config.payments.onHold) {
    throw new HttpError(503, 'Please pay by Mobile Money or bank transfer from your booking page. We confirm your booking as soon as we see the money.', 'PAYMENT_UNAVAILABLE');
  }
  const provider = activeProvider();
  if (!provider.isConfigured()) {
    throw new HttpError(503, 'Online payment is temporarily unavailable. Please contact us to complete your booking.', 'PAYMENT_UNAVAILABLE');
  }

  const reference = `${booking.reference}-${randomToken(6).replace(/[^A-Za-z0-9]/g, 'x')}`;
  const { lastInsertRowid } = await run(
    'INSERT INTO payments (booking_id, provider, reference, amount, currency) VALUES (:bookingId, :provider, :reference, :amount, :currency) RETURNING id',
    { bookingId: booking.id, provider: provider.name, reference, amount: booking.total_amount, currency: booking.currency },
  );
  const paymentId = Number(lastInsertRowid);
  try {
    const result = await provider.initialize({
      reference,
      amount: booking.total_amount,
      email: booking.guest_email,
      name: booking.guest_name,
      phone: booking.guest_phone,
      callbackUrl: `${config.appUrl}/payment-callback?reference=${encodeURIComponent(reference)}`,
      expiresAt: holdDeadline(booking),
      metadata: {
        booking_reference: booking.reference,
        custom_fields: [
          { display_name: 'Booking', variable_name: 'booking', value: booking.reference },
          { display_name: 'Guest', variable_name: 'guest', value: booking.guest_name },
          { display_name: 'Stay', variable_name: 'stay', value: `${booking.check_in} to ${booking.check_out} (${booking.nights} night${booking.nights === 1 ? '' : 's'})` },
        ],
      },
    });
    await run("UPDATE payments SET status = 'pending', updated_at = now() WHERE id = :id", { id: paymentId });
    await run("UPDATE bookings SET status = 'payment_processing', updated_at = now() WHERE id = :id AND status IN ('pending_payment', 'payment_processing')", { id: booking.id });
    audit(user?.id ?? null, 'payment.initialize', 'payment', paymentId, { provider: provider.name });
    return { reference, authorization_url: result.authorizationUrl, provider: provider.name };
  } catch (err) {
    await run("UPDATE payments SET status = 'failed', gateway_response = :msg, updated_at = now() WHERE id = :id", { id: paymentId, msg: String(err.message).slice(0, 300) });
    console.error('[payments] initialize failed:', err.message);
    throw new HttpError(502, 'We could not reach the payment provider. Please try again in a moment.', 'GATEWAY_ERROR');
  }
}

const MOMO_CHANNEL = { mtn: 'MTN', telecel: 'TELECEL', at: 'AT' };

/**
 * Send the Mobile Money prompt straight to the guest's phone from the checkout page (no hosted page),
 * so the USSD approval arrives as fast as the provider can send it. Moolre may first require a one-time
 * SMS code: we return 'otp_required', the guest enters the code, and we call again (same reference) with
 * it. On 'prompt_sent' the checkout page polls until the gateway confirms the payment.
 */
export async function startMomoCharge(sessionReference, { network, number, otpcode }) {
  const s = await one('SELECT * FROM payment_sessions WHERE reference = :r', { r: sessionReference });
  if (!s) throw notFound('This payment link is not valid.');
  const booking = await one('SELECT * FROM bookings WHERE id = :id', { id: s.booking_id });
  if (!booking) throw notFound('Booking not found.');
  if (!['pending_payment', 'payment_processing'].includes(booking.status)) {
    throw badRequest(booking.status === 'confirmed' ? 'This booking is already paid.' : 'This reservation can no longer be paid. Please make a new reservation.');
  }
  if (holdDeadline(booking) <= new Date()) throw conflict('The payment deadline for this reservation has passed.', 'HOLD_EXPIRED');
  const provider = activeProvider();
  if (provider.name !== 'moolre' || typeof provider.charge !== 'function' || !provider.isConfigured()) {
    throw new HttpError(503, 'Mobile Money payment is temporarily unavailable. Please use the secure payment page, or send Mobile Money directly.', 'PAYMENT_UNAVAILABLE');
  }
  const channel = MOMO_CHANNEL[String(network || '').toLowerCase()];
  if (!channel) throw badRequest('Choose the mobile money network you are paying from.', { network: 'Choose your network.' });
  const intl = normaliseGhanaPhone(number);
  if (!intl) throw badRequest('Enter a valid Ghana mobile number, for example 024 123 4567.', { number: 'Enter a valid Ghana mobile number.' });
  const payer = `0${intl.slice(4)}`; // Moolre wants the local 0-prefixed number

  const hasOtp = typeof otpcode === 'string' && otpcode.trim().length > 0;
  // When the guest sends the one-time code, reuse the payment started a moment ago (same externalref).
  let payment = hasOtp
    ? await one(`SELECT * FROM payments WHERE booking_id = :b AND provider = 'moolre' AND status IN ('initialized', 'pending') ORDER BY id DESC LIMIT 1`, { b: booking.id })
    : null;
  if (!payment) {
    const reference = `${booking.reference}-${randomToken(6).replace(/[^A-Za-z0-9]/g, 'x')}`;
    const { lastInsertRowid } = await run(
      `INSERT INTO payments (booking_id, session_id, provider, reference, amount, currency, channel, status, sender_network, sender_number)
       VALUES (:b, :s, 'moolre', :reference, :amount, :currency, 'mobile_money', 'initialized', :network, :sender) RETURNING id`,
      { b: booking.id, s: s.id, reference, amount: booking.total_amount, currency: booking.currency, network: String(network).toLowerCase(), sender: intl },
    );
    payment = await one('SELECT * FROM payments WHERE id = :id', { id: Number(lastInsertRowid) });
  }

  let result;
  try {
    result = await provider.charge({ reference: payment.reference, amount: payment.amount, payer, channel, otpcode: hasOtp ? otpcode.trim() : undefined });
  } catch (err) {
    console.error('[payments] momo charge failed:', err.message);
    throw new HttpError(502, 'We could not reach Mobile Money. Please try again in a moment.', 'GATEWAY_ERROR');
  }

  if (result.outcome === 'otp_required') {
    await run("UPDATE bookings SET status = 'payment_processing', updated_at = now() WHERE id = :id AND status IN ('pending_payment', 'payment_processing')", { id: booking.id });
    audit(null, 'payment.momo_otp', 'payment', payment.id, {});
    return { status: 'otp_required', message: result.message };
  }
  if (result.outcome === 'prompt_sent') {
    await run("UPDATE payments SET status = 'pending', provider_transaction_id = COALESCE(:tx, provider_transaction_id), updated_at = now() WHERE id = :id", { id: payment.id, tx: result.transactionId || null });
    await run("UPDATE bookings SET status = 'payment_processing', updated_at = now() WHERE id = :id AND status IN ('pending_payment', 'payment_processing')", { id: booking.id });
    audit(null, 'payment.momo_prompt', 'payment', payment.id, {});
    return { status: 'prompt_sent' };
  }
  await run("UPDATE payments SET status = 'failed', gateway_response = :msg, updated_at = now() WHERE id = :id", { id: payment.id, msg: String(result.message || 'Failed').slice(0, 300) });
  await run("UPDATE bookings SET status = 'pending_payment', updated_at = now() WHERE id = :id AND status = 'payment_processing'", { id: booking.id });
  throw new HttpError(400, result.message || 'The payment could not be started. Please check the number and try again, or use another method.', 'PAYMENT_FAILED');
}

/**
 * Verifies a transaction with its gateway and applies the result. Idempotent: safe to call
 * from the browser callback, webhooks and the background job for the same reference.
 */
export async function verifyPayment(reference) {
  const payment = await one('SELECT * FROM payments WHERE reference = :reference', { reference });
  if (!payment) throw notFound('Payment not found.');
  if (['success', 'refunded', 'partially_refunded'].includes(payment.status)) return await outcome(payment.id);

  const provider = getProvider(payment.provider);
  let result;
  try {
    result = await provider.verify(reference);
  } catch (err) {
    console.error('[payments] verify failed:', err.message);
    throw new HttpError(502, 'We could not confirm the payment status yet. Please refresh in a moment.', 'GATEWAY_ERROR');
  }

  let notifyConfirmed = false;
  let lostDates = false;
  await transaction(async () => {
    const current = await one('SELECT * FROM payments WHERE id = :id', { id: payment.id });
    if (current.status === 'success') return; // processed concurrently
    if (result.status === 'success') {
      const amountOk = result.amount >= current.amount && result.currency === current.currency;
      if (!amountOk) {
        await run(
          "UPDATE payments SET status = 'failed', gateway_response = :msg, provider_transaction_id = :tx, updated_at = now() WHERE id = :id",
          { id: current.id, msg: `Amount/currency mismatch: got ${result.amount} ${result.currency}`, tx: result.transactionId },
        );
        audit(null, 'payment.mismatch', 'payment', current.id, { result });
        return;
      }
      const booking = await one('SELECT * FROM bookings WHERE id = :id', { id: current.booking_id });
      // The booking confirmation and receipt live on its checkout page (/checkout/<session>).
      const session = await sessionForBooking(booking);
      await run(
        `UPDATE payments SET status = 'success', provider_transaction_id = :tx, channel = :channel, gateway_response = :resp,
           verified_at = now(), updated_at = now(), receipt_number = COALESCE(receipt_number, :receipt), session_id = COALESCE(session_id, :session)
         WHERE id = :id`,
        { id: current.id, tx: result.transactionId, channel: result.channel, resp: result.gatewayResponse ?? null, receipt: await nextReceiptNumber(), session: session.id },
      );
      await run("UPDATE payment_sessions SET status = 'paid', updated_at = now() WHERE id = :id", { id: session.id });
      const confirmable = ['pending_payment', 'payment_processing', 'expired'].includes(booking.status);
      if (confirmable && await confirmBooking(booking.id)) {
        notifyConfirmed = true;
      } else if (booking.status !== 'confirmed' && booking.status !== 'completed') {
        // Paid, but the dates are gone (hold expired and someone else booked, or the booking was cancelled).
        lostDates = true;
        if (booking.status !== 'cancelled') {
          await run(
            "UPDATE bookings SET status = 'cancelled', cancelled_at = now(), cancellation_reason = :r, updated_at = now() WHERE id = :id",
            { id: booking.id, r: 'Payment arrived after the reservation expired and the dates were no longer available.' },
          );
        }
        await run(
          'INSERT INTO refunds (booking_id, payment_id, amount, reason) VALUES (:b, :p, :a, :r)',
          { b: booking.id, p: current.id, a: current.amount, r: 'Automatic: payment received for unavailable dates' },
        );
        await notify(booking.user_id, {
          type: 'payment_refund_due',
          title: `Payment received for ${booking.reference}`,
          body: 'Your payment arrived after the reservation expired and the dates are no longer available. A full refund has been requested.',
          link: `/bookings?booking=${booking.reference}`,
        });
      }
    } else if (result.status === 'failed' || result.status === 'abandoned') {
      await run(
        "UPDATE payments SET status = :status, gateway_response = :resp, updated_at = now() WHERE id = :id",
        { id: current.id, status: result.status, resp: result.gatewayResponse ?? null },
      );
      // Let the guest retry while the hold is still valid.
      await run("UPDATE bookings SET status = 'pending_payment', updated_at = now() WHERE id = :id AND status = 'payment_processing'", { id: current.booking_id });
    }
  });
  if (notifyConfirmed) {
    audit(null, 'booking.confirmed', 'booking', payment.booking_id, { payment: reference });
    const x = await one(`SELECT p.amount, p.channel, p.provider, b.guest_name, b.reference, pr.name AS property FROM payments p JOIN bookings b ON b.id = p.booking_id
                         JOIN properties pr ON pr.id = b.property_id WHERE p.id = :id`, { id: payment.id });
    const how = { mobile_money: 'Mobile Money', card: 'card', bank: 'bank', bank_transfer: 'bank transfer' }[x.channel] || 'online payment';
    const via = x.provider === 'moolre' ? 'Moolre' : 'Paystack';
    await notifyStaff('payments', {
      title: `GHS ${(x.amount / 100).toLocaleString('en-GH', { minimumFractionDigits: 2 })} received via ${via}`,
      body: `${x.guest_name} paid by ${how} for ${x.property} (${x.reference}).${x.provider === 'moolre' ? ' It is in your Moolre wallet.' : ' It will be paid out to your account tomorrow.'}`,
      url: x.provider === 'moolre' ? '/admin#money/records' : '/admin#money/paystack',
      tag: `payment-${reference}`,
    });
  }
  if (lostDates) sendEmailLater({ to: (await one('SELECT guest_email FROM bookings WHERE id = :id', { id: payment.booking_id })).guest_email, subject: 'Your payment will be refunded', text: 'Your payment arrived after your reservation expired and the dates were no longer available. A full refund has been requested and our team will process it shortly.\n\nAurelia Residence' });
  return await outcome(payment.id);
}

async function outcome(paymentId) {
  const p = await one(
    `SELECT p.reference, p.status, p.amount, p.channel, p.receipt_number, b.reference AS booking_reference, b.status AS booking_status,
            (SELECT ps.reference FROM payment_sessions ps WHERE ps.booking_id = b.id ORDER BY ps.id DESC LIMIT 1) AS documents_reference
     FROM payments p JOIN bookings b ON b.id = p.booking_id WHERE p.id = :id`,
    { id: paymentId },
  );
  return p;
}

export async function handleWebhook(providerName, headers, rawBody) {
  const provider = getProvider(providerName);
  const parsed = provider.parseWebhook(headers, rawBody);
  const { lastInsertRowid } = await run(
    'INSERT INTO payment_events (provider, event_type, reference, payload, signature_valid) VALUES (:p, :e, :r, :payload, :v) RETURNING id',
    { p: providerName, e: String(parsed.event).slice(0, 100), r: parsed.reference, payload: rawBody.toString('utf8').slice(0, 20_000), v: parsed.valid },
  );
  const eventId = Number(lastInsertRowid);
  if (!parsed.valid) throw new HttpError(401, 'Invalid signature.', 'INVALID_SIGNATURE');
  try {
    // Some gateways (Moolre) send success and failure the same way: always re-check those with the gateway.
    const isCharge = parsed.verify || ['charge.success', 'charge.completed'].includes(parsed.event);
    if (isCharge && parsed.reference && await one('SELECT 1 AS x FROM payments WHERE reference = :r', { r: parsed.reference })) {
      // Never trust the webhook body alone — re-verify with the gateway.
      await verifyPayment(parsed.reference);
    }
    await run("UPDATE payment_events SET processed_at = now() WHERE id = :id", { id: eventId });
  } catch (err) {
    await run('UPDATE payment_events SET error = :e WHERE id = :id', { id: eventId, e: String(err.message).slice(0, 500) });
    throw err;
  }
}

/** Approve (pay out through the gateway), mark as paid manually, or reject a refund request. */
export async function processRefund(refundId, actor, action, notes = '') {
  const refund = await one('SELECT * FROM refunds WHERE id = :id', { id: refundId });
  if (!refund) throw notFound('Refund not found.');
  if (!['requested', 'failed'].includes(refund.status)) throw badRequest('This refund has already been handled.');
  const payment = await one('SELECT * FROM payments WHERE id = :id', { id: refund.payment_id });
  if (refund.amount > payment.amount - payment.amount_refunded) throw badRequest('Refund exceeds the remaining refundable amount.');

  if (action === 'reject') {
    await run("UPDATE refunds SET status = 'rejected', notes = :notes, processed_by = :a, processed_at = now() WHERE id = :id", { id: refundId, notes, a: actor.id });
    audit(actor.id, 'refund.reject', 'refund', refundId, { notes });
    return;
  }

  let status = 'completed';
  let providerRefundId = null;
  if (action === 'approve') {
    try {
      const r = await getProvider(payment.provider).refund({ payment, amount: refund.amount });
      status = r.status;
      providerRefundId = r.providerRefundId;
    } catch (err) {
      await run("UPDATE refunds SET status = 'failed', notes = :notes WHERE id = :id", { id: refundId, notes: `Gateway error: ${String(err.message).slice(0, 300)}` });
      throw new HttpError(502, `The payment provider rejected the refund: ${err.message}`, 'GATEWAY_ERROR');
    }
  } else if (action !== 'mark_completed') {
    throw badRequest('Unknown refund action.');
  }

  await transaction(async () => {
    await run(
      "UPDATE refunds SET status = :status, provider_refund_id = :pr, notes = :notes, processed_by = :a, processed_at = now() WHERE id = :id",
      { id: refundId, status, pr: providerRefundId, notes: notes || (action === 'mark_completed' ? 'Refunded manually' : ''), a: actor.id },
    );
    const refunded = payment.amount_refunded + refund.amount;
    await run(
      "UPDATE payments SET amount_refunded = :r, status = :s, updated_at = now() WHERE id = :id",
      { id: payment.id, r: refunded, s: refunded >= payment.amount ? 'refunded' : 'partially_refunded' },
    );
  });
  const booking = await one('SELECT user_id, reference, guest_email FROM bookings WHERE id = :id', { id: refund.booking_id });
  await notify(booking.user_id, {
    type: 'refund_processed',
    title: `Refund for ${booking.reference}`,
    body: `A refund of GHS ${(refund.amount / 100).toFixed(2)} has been ${status === 'completed' ? 'issued' : 'submitted to the payment provider'}.`,
    link: `/bookings?booking=${booking.reference}`,
  });
  sendEmailLater({ to: booking.guest_email, subject: `Refund for booking ${booking.reference}`, text: `A refund of GHS ${(refund.amount / 100).toFixed(2)} for booking ${booking.reference} has been ${status === 'completed' ? 'issued' : 'submitted to the payment provider'}. Depending on your bank or wallet it may take a few business days to appear.\n\nAurelia Residence` });
  audit(actor.id, `refund.${action}`, 'refund', refundId, { status });
}

/** Before releasing a processing hold, ask the gateway one last time whether payment succeeded. */
export async function reconcileProcessingPayments() {
  // Ask the gateway about online payments that have been waiting a couple of minutes, so a booking is
  // confirmed even when the guest closes the page before returning (and no webhook arrives).
  const due = await all(
    `SELECT p.reference FROM payments p JOIN bookings b ON b.id = p.booking_id
     WHERE b.status IN ('payment_processing', 'pending_payment', 'expired') AND p.status IN ('initialized', 'pending')
       AND p.provider NOT IN ('momo_manual', 'bank_transfer', 'cash', 'card_terminal')
       AND p.created_at <= now() - interval '2 minutes' AND p.created_at >= now() - interval '3 days'
     ORDER BY p.created_at DESC LIMIT 25`,
  );
  for (const { reference } of due) {
    try { await verifyPayment(reference); } catch (err) { console.error('[payments] reconcile', reference, err.message); }
  }
}
