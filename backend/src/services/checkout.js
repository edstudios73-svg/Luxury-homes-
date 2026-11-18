// Branded checkout: a payment session gives each booking an unguessable /checkout/<reference> link.
//
// Mobile Money is paid directly into the business wallet (settings.momo_payee). The guest sends the
// fixed amount from their own phone, then submits the network, sending number and transaction ID.
// Nothing is confirmed from what the browser says: a staff member checks the wallet, then approves
// (booking confirmed, receipt numbered, guest emailed) or rejects the claim. While a claim is being
// checked, the dates stay held for a verification window.
//
// When a payment provider account is connected (Paystack etc.), card payments go through the existing
// provider flow (initializePayment/verifyPayment) and are confirmed automatically after server-side
// verification.
import { config } from '../config.js';
import { all, audit, one, run, transaction } from '../db/index.js';
import { badRequest, conflict, notFound } from '../lib/http.js';
import { randomToken } from '../lib/security.js';
import { activeProvider } from '../payments/index.js';
import { confirmBooking, holdDeadline } from './bookings.js';
import { sendEmailLater } from './notifications.js';
import { getAllSettings, getSetting } from './settings.js';

export const NETWORKS = { mtn: 'MTN MoMo', telecel: 'Telecel Cash', at: 'AT Money' };
const VERIFICATION_HOURS = 12;

const cedis = (p) => `GHS ${(p / 100).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const mask = (phone) => (phone ? `${phone.replace(/^\+233/, '0').slice(0, 3)} ••• ${phone.slice(-4)}` : '');

/** Ghana mobile number → +233XXXXXXXXX, or null. */
export function normaliseGhanaPhone(input) {
  const digits = String(input || '').replace(/[^\d+]/g, '');
  let local;
  if (/^\+233\d{9}$/.test(digits)) local = digits.slice(4);
  else if (/^233\d{9}$/.test(digits)) local = digits.slice(3);
  else if (/^0\d{9}$/.test(digits)) local = digits.slice(1);
  else return null;
  return /^[2-5]\d{8}$/.test(local) ? `+233${local}` : null;
}

async function payee() {
  const p = await getSetting('momo_payee', null);
  return p?.number ? p : null;
}

function cardAvailable() {
  try {
    return activeProvider().isConfigured(); // throws for the dev sandbox in production
  } catch {
    return false;
  }
}

/** Opens (or reuses) the payment session for a payable booking. */
export async function openSession(booking) {
  if (!['pending_payment', 'payment_processing'].includes(booking.status)) {
    throw badRequest(booking.status === 'confirmed' ? 'This booking is already paid.' : 'This reservation can no longer be paid. Please make a new reservation.');
  }
  const deadline = holdDeadline(booking);
  if (deadline <= new Date()) throw conflict('The payment deadline for this reservation has passed.', 'HOLD_EXPIRED');
  const existing = await one(
    "SELECT * FROM payment_sessions WHERE booking_id = :id AND status IN ('open', 'submitted') AND expires_at > now() ORDER BY id DESC LIMIT 1",
    { id: booking.id },
  );
  if (existing) return existing;
  const reference = `PS${randomToken(18).replace(/[^A-Za-z0-9]/g, '')}`.slice(0, 26);
  await run(
    `INSERT INTO payment_sessions (reference, booking_id, amount, currency, description, expires_at)
     VALUES (:reference, :booking, :amount, :currency, :description, :expires)`,
    {
      reference, booking: booking.id, amount: booking.total_amount, currency: booking.currency,
      description: `Accommodation, ${booking.nights} night${booking.nights === 1 ? '' : 's'}`, expires: deadline.toISOString(),
    },
  );
  audit(null, 'payment_session.open', 'booking', booking.id, { reference });
  return await one('SELECT * FROM payment_sessions WHERE reference = :reference', { reference });
}

async function sessionRow(reference) {
  if (typeof reference !== 'string' || !/^PS[A-Za-z0-9]{10,40}$/.test(reference)) return null;
  return await one('SELECT * FROM payment_sessions WHERE reference = :reference', { reference });
}

/** What the checkout page shows. Contains no guest contact details. */
export async function sessionView(reference) {
  const s = await sessionRow(reference);
  if (!s) throw notFound('This payment link is not valid.');
  const b = await one('SELECT * FROM bookings WHERE id = :id', { id: s.booking_id });
  const p = await one(
    `SELECT p.name, p.slug, p.area, p.city, p.id,
            (SELECT url FROM property_images i WHERE i.property_id = p.id ORDER BY is_cover DESC, sort_order, id LIMIT 1) AS cover_url
     FROM properties p WHERE p.id = :id`,
    { id: b.property_id },
  );
  // Keep the session status in step with the booking.
  let status = s.status;
  if (['confirmed', 'completed'].includes(b.status)) status = 'paid';
  else if (['expired', 'cancelled'].includes(b.status)) status = b.status === 'cancelled' ? 'cancelled' : 'expired';
  else if (status === 'open' && new Date(s.expires_at) <= new Date()) status = 'expired';
  if (status !== s.status) await run('UPDATE payment_sessions SET status = :status, updated_at = now() WHERE id = :id', { status, id: s.id });

  const claim = await one(
    `SELECT reference, status, sender_network, sender_number, provider_transaction_id, receipt_number, amount, verified_at, created_at, channel, provider
     FROM payments WHERE booking_id = :b ORDER BY id DESC LIMIT 1`,
    { b: b.id },
  );
  const settings = await getAllSettings();
  const wallet = await payee();
  return {
    reference: s.reference,
    status,
    amount: s.amount,
    currency: s.currency,
    description: s.description,
    expires_at: s.status === 'submitted' ? b.hold_expires_at : s.expires_at,
    booking: {
      reference: b.reference, status: b.status, check_in: b.check_in, check_out: b.check_out, nights: b.nights,
      guests: b.guests, guest_name: b.guest_name, created_at: b.created_at, price_breakdown: JSON.parse(b.price_breakdown),
    },
    property: { id: p.id, name: p.name, slug: p.slug, area: p.area, city: p.city, reference: `AUR-${String(p.id).padStart(3, '0')}`, cover_url: p.cover_url },
    business: { name: settings.company_name || 'Aurelia Residence', phone: settings.contact_phone || '', email: settings.contact_email || '' },
    methods: {
      momo: wallet ? { payee_name: wallet.name, payee_number: wallet.number, payee_network: wallet.network || '' } : null,
      card: cardAvailable(),
    },
    payment: claim ? {
      status: claim.status, network: claim.sender_network, sender: mask(claim.sender_number), transaction_id: claim.provider_transaction_id,
      receipt_number: claim.receipt_number, amount: claim.amount, verified_at: claim.verified_at, submitted_at: claim.created_at, provider: claim.provider,
    } : null,
  };
}

/** The guest says they sent the money: record the claim and hold the dates while staff check it. */
export async function submitMomoTransfer(reference, input) {
  const s = await sessionRow(reference);
  if (!s) throw notFound('This payment link is not valid.');
  const network = String(input.network || '');
  const sender = normaliseGhanaPhone(input.sender_number);
  const txn = String(input.transaction_id || '').trim().replace(/\s+/g, '');
  const errors = {};
  if (!NETWORKS[network]) errors.network = 'Choose the network you paid from.';
  if (!sender) errors.sender_number = 'Enter the Ghana mobile number you paid from, for example 024 123 4567.';
  if (!/^[A-Za-z0-9.\-]{6,40}$/.test(txn)) errors.transaction_id = 'Enter the transaction ID from your Mobile Money SMS (6–40 letters or numbers).';
  if (Object.keys(errors).length) throw badRequest('Please check the highlighted fields.', errors);
  if (!(await payee())) throw badRequest('Mobile Money is not available right now. Please contact us.');

  let paymentId;
  await transaction(async () => {
    const b = await one('SELECT * FROM bookings WHERE id = :id FOR UPDATE', { id: s.booking_id });
    if (!['pending_payment', 'payment_processing'].includes(b.status)) throw badRequest('This reservation can no longer be paid.');
    if (holdDeadline(b) <= new Date()) throw conflict('The payment deadline for this reservation has passed. Please make a new reservation.', 'HOLD_EXPIRED');
    const waiting = await one("SELECT 1 AS x FROM payments WHERE booking_id = :b AND provider = 'momo_manual' AND status = 'pending'", { b: b.id });
    if (waiting) throw conflict('We are already checking a payment for this booking. You will be notified once it is verified.', 'ALREADY_SUBMITTED');
    const used = await one("SELECT 1 AS x FROM payments WHERE provider = 'momo_manual' AND lower(provider_transaction_id) = lower(:t) AND status <> 'failed'", { t: txn });
    if (used) throw conflict('This transaction ID has already been used.', 'DUPLICATE_TRANSACTION');
    const ref = `MM-${b.reference}-${randomToken(4).replace(/[^A-Za-z0-9]/g, 'x')}`;
    const row = await one(
      `INSERT INTO payments (booking_id, session_id, provider, reference, provider_transaction_id, amount, currency, channel, status, sender_network, sender_number)
       VALUES (:b, :s, 'momo_manual', :ref, :txn, :amount, :currency, 'mobile_money', 'pending', :network, :sender) RETURNING id`,
      { b: b.id, s: s.id, ref, txn, amount: s.amount, currency: s.currency, network, sender },
    );
    paymentId = row.id;
    // Keep the dates while the wallet is checked.
    await run(
      `UPDATE bookings SET status = 'payment_processing', hold_expires_at = GREATEST(hold_expires_at, now() + interval '${VERIFICATION_HOURS} hours'), updated_at = now()
       WHERE id = :id`,
      { id: b.id },
    );
    await run("UPDATE payment_sessions SET status = 'submitted', updated_at = now() WHERE id = :id", { id: s.id });
  });
  audit(null, 'payment.momo_submitted', 'payment', paymentId, { network });
  const staff = (await getAllSettings()).contact_email;
  if (staff) {
    sendEmailLater({
      to: staff,
      subject: `Verify Mobile Money payment — ${cedis(s.amount)}`,
      text: `A guest reports a Mobile Money payment of ${cedis(s.amount)} from ${NETWORKS[network]} ${sender}, transaction ID ${txn}.\n\nCheck your wallet, then approve or reject it in Admin → Payments.\n${config.appUrl}/admin#payments`,
    });
  }
  return await sessionView(reference);
}

async function nextReceiptNumber() {
  const { n } = await one("SELECT nextval('receipt_number_seq') AS n");
  return `RCT-${new Date().getFullYear()}-${String(n).padStart(6, '0')}`;
}

/** Staff confirm the money arrived in the wallet: payment succeeds and the booking is confirmed. */
export async function approveMomoTransfer(paymentId, actor, notes = '') {
  let bookingId;
  await transaction(async () => {
    const pay = await one("SELECT * FROM payments WHERE id = :id AND provider = 'momo_manual' FOR UPDATE", { id: paymentId });
    if (!pay) throw notFound('Payment not found.');
    if (pay.status !== 'pending') throw badRequest(`This payment is already ${pay.status}.`);
    bookingId = pay.booking_id;
    const ok = await confirmBooking(pay.booking_id);
    if (!ok) throw conflict('These dates are no longer available, so the booking cannot be confirmed. Refund the guest instead.', 'BOOKING_CONFLICT');
    await run(
      `UPDATE payments SET status = 'success', verified_at = now(), verified_by = :u, receipt_number = :r, gateway_response = :notes, updated_at = now()
       WHERE id = :id`,
      { id: pay.id, u: actor.id, r: await nextReceiptNumber(), notes: notes ? `Verified: ${notes}`.slice(0, 300) : 'Verified in wallet' },
    );
    if (pay.session_id) await run("UPDATE payment_sessions SET status = 'paid', updated_at = now() WHERE id = :id", { id: pay.session_id });
  });
  audit(actor.id, 'payment.momo_approved', 'payment', paymentId, { notes });
  return bookingId;
}

/** Staff could not find the money: the claim fails and the guest may try again while the hold lasts. */
export async function rejectMomoTransfer(paymentId, actor, reason) {
  const pay = await one("SELECT * FROM payments WHERE id = :id AND provider = 'momo_manual'", { id: paymentId });
  if (!pay) throw notFound('Payment not found.');
  if (pay.status !== 'pending') throw badRequest(`This payment is already ${pay.status}.`);
  const hold = Number((await getSetting('payment_hold_minutes', 30)) || 30);
  await transaction(async () => {
    await run("UPDATE payments SET status = 'failed', verified_by = :u, gateway_response = :r, updated_at = now() WHERE id = :id", { id: pay.id, u: actor.id, r: `Rejected: ${reason}`.slice(0, 300) });
    await run(
      `UPDATE bookings SET status = 'pending_payment', hold_expires_at = now() + interval '${hold} minutes', updated_at = now()
       WHERE id = :id AND status = 'payment_processing'`,
      { id: pay.booking_id },
    );
    if (pay.session_id) {
      await run(`UPDATE payment_sessions SET status = 'open', expires_at = now() + interval '${hold} minutes', updated_at = now() WHERE id = :id`, { id: pay.session_id });
    }
  });
  const b = await one('SELECT reference, guest_email, guest_name FROM bookings WHERE id = :id', { id: pay.booking_id });
  sendEmailLater({
    to: b.guest_email,
    subject: `We could not verify your payment for ${b.reference}`,
    text: `Hello ${b.guest_name},\n\nWe could not find a Mobile Money payment matching transaction ID ${pay.provider_transaction_id}. Reason: ${reason}\n\nYour dates are held for another ${hold} minutes. Please check the transaction and try again from your booking page, or contact us.\n\nAurelia Residence`,
  });
  audit(actor.id, 'payment.momo_rejected', 'payment', paymentId, { reason });
}

/** Payments waiting for staff to check the wallet, oldest first. */
export async function pendingMomoTransfers() {
  return await all(
    `SELECT p.id, p.reference, p.amount, p.currency, p.sender_network, p.sender_number, p.provider_transaction_id, p.created_at,
            b.reference AS booking_reference, b.guest_name, b.guest_phone, b.check_in, b.check_out, b.hold_expires_at, pr.name AS property_name
     FROM payments p JOIN bookings b ON b.id = p.booking_id JOIN properties pr ON pr.id = b.property_id
     WHERE p.provider = 'momo_manual' AND p.status = 'pending' ORDER BY p.created_at`,
  );
}

/** Receipt data for a paid session (also used for the printable receipt). */
export async function receiptFor(reference) {
  const view = await sessionView(reference);
  if (view.status !== 'paid' || view.payment?.status !== 'success') throw notFound('A receipt is available once the payment is verified.');
  return view;
}

