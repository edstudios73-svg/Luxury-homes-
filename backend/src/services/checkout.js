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
import { notifyStaff } from './push.js';
import { sendEmailLater } from './notifications.js';
import { getAllSettings, getSetting } from './settings.js';

export const NETWORKS = { mtn: 'MTN MoMo', telecel: 'Telecel Cash', at: 'AT Money' };
export const MANUAL_PROVIDERS = ['momo_manual', 'bank_transfer'];
const MANUAL_SQL = "('momo_manual', 'bank_transfer')";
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
  return (await wallets())[0] || null;
}

/** Business Mobile Money wallets guests can pay into (momo_payee, then momo_payee_2). */
async function wallets() {
  const list = [await getSetting('momo_payee', null), await getSetting('momo_payee_2', null)];
  return list.filter((w) => w?.number);
}

/** The business bank account for direct transfers, once the owner has provided it. */
async function bankPayee() {
  const b = await getSetting('bank_payee', null);
  return b?.account_number && b?.bank_name && b?.account_name ? b : null;
}

function cardAvailable() {
  if (config.payments.onHold) return false;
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

let statusCache = { at: 0, notices: [] };
/** Ghana Mobile Money maintenance or incidents on Paystack's status page, happening now or within 2 hours. */
export async function paymentNotices(now = Date.now()) {
  if (now - statusCache.at < 5 * 60_000) return statusCache.notices;
  let notices = [];
  try {
    const res = await fetch('https://status.paystack.com/api/v2/summary.json', { signal: AbortSignal.timeout(4000) });
    const d = await res.json();
    const items = [...(d.activeMaintenances || []).map((m) => ({ ...m, kind: 'maintenance' })), ...(d.activeIncidents || []).map((m) => ({ ...m, kind: 'incident' }))];
    notices = items.filter((m) => /ghana/i.test(m.name || '') && /(mtn|telecel|vodafone|airtel|\bat\b|mobile money|momo)/i.test(m.name || ''))
      .map((m) => {
        const start = new Date(m.start || m.started || now).getTime();
        const end = m.duration ? start + Number(m.duration) * 60_000 : null;
        return { name: m.name, kind: m.kind, start: new Date(start).toISOString(), end: end ? new Date(end).toISOString() : null, network: (/(mtn|telecel|vodafone|airtel|\bat\b)/i.exec(m.name) || [''])[0].toUpperCase() };
      })
      .filter((n) => (!n.end || new Date(n.end).getTime() > now) && new Date(n.start).getTime() - now < 2 * 3600_000);
  } catch { notices = statusCache.notices; }
  statusCache = { at: now, notices };
  return notices;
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
  const bank = await bankPayee();
  const stay = status === 'paid'
    ? await one('SELECT address_line, check_in_time, check_out_time, region FROM properties WHERE id = :id', { id: b.property_id })
    : null;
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
      confirmed_at: b.confirmed_at,
    },
    // Shown on the booking confirmation once the stay is paid and confirmed.
    stay: stay ? { address: stay.address_line, check_in_time: stay.check_in_time, check_out_time: stay.check_out_time, region: stay.region } : null,
    property: { id: p.id, name: p.name, slug: p.slug, area: p.area, city: p.city, reference: `AUR-${String(p.id).padStart(3, '0')}`, cover_url: p.cover_url },
    business: { name: settings.company_name || 'Aurelia Residence', phone: settings.contact_phone || '', email: settings.contact_email || '' },
    methods: {
      momo: wallet ? {
        payee_name: wallet.name, payee_number: wallet.number, payee_network: wallet.network || '',
        wallets: (await wallets()).map((w) => ({ name: w.name, number: w.number, network: w.network || '' })),
      } : null,
      bank: bank ? { bank_name: bank.bank_name, account_name: bank.account_name, account_number: bank.account_number, branch: bank.branch || '', swift: bank.swift || '' } : null,
      card: cardAvailable(),
      card_provider: cardAvailable() ? activeProvider().name : null,
      notices: cardAvailable() && activeProvider().name === 'paystack' ? await paymentNotices() : [],
    },
    payment: claim ? {
      status: claim.status, network: claim.sender_network, sender: claim.provider === 'momo_manual' ? mask(claim.sender_number) : claim.sender_number,
      receipt_number: claim.receipt_number, amount: claim.amount, verified_at: claim.verified_at, submitted_at: claim.created_at, provider: claim.provider, channel: claim.channel,
    } : null,
  };
}

/**
 * The guest says they sent the money (Mobile Money to the wallet, or a bank transfer to the account):
 * record the claim and hold the dates while staff check it. Guests quote the booking reference in the
 * transfer, so staff match on reference, amount and the payer's number or account name.
 */
export async function submitTransfer(reference, input) {
  const s = await sessionRow(reference);
  if (!s) throw notFound('This payment link is not valid.');
  const method = input.method === 'bank' ? 'bank' : 'momo';
  const errors = {};
  let network;
  let sender;
  if (method === 'momo') {
    network = String(input.network || '');
    sender = normaliseGhanaPhone(input.sender_number);
    if (!NETWORKS[network]) errors.network = 'Choose the network you paid from.';
    if (!sender) errors.sender_number = 'Enter the Ghana mobile number you paid from, for example 024 123 4567.';
    if (!(await payee())) throw badRequest('Mobile Money is not available right now. Please contact us.');
  } else {
    network = String(input.bank_name || '').trim().slice(0, 80);
    sender = String(input.account_name || '').trim().replace(/\s+/g, ' ').slice(0, 120);
    if (network.length < 2) errors.bank_name = 'Enter the bank you paid from.';
    if (sender.length < 2) errors.account_name = 'Enter the name on the account you paid from.';
    if (!(await bankPayee())) throw badRequest('Bank transfer is not available right now. Please contact us.');
  }
  if (Object.keys(errors).length) throw badRequest('Please check the highlighted fields.', errors);
  const provider = method === 'bank' ? 'bank_transfer' : 'momo_manual';

  let paymentId;
  await transaction(async () => {
    const b = await one('SELECT * FROM bookings WHERE id = :id FOR UPDATE', { id: s.booking_id });
    if (!['pending_payment', 'payment_processing'].includes(b.status)) throw badRequest('This reservation can no longer be paid.');
    if (holdDeadline(b) <= new Date()) throw conflict('The payment deadline for this reservation has passed. Please make a new reservation.', 'HOLD_EXPIRED');
    const waiting = await one(`SELECT 1 AS x FROM payments WHERE booking_id = :b AND provider IN ${MANUAL_SQL} AND status = 'pending'`, { b: b.id });
    if (waiting) throw conflict('We are already checking a payment for this booking. You will be notified once it is verified.', 'ALREADY_SUBMITTED');
    const ref = `${method === 'bank' ? 'BT' : 'MM'}-${b.reference}-${randomToken(4).replace(/[^A-Za-z0-9]/g, 'x')}`;
    const row = await one(
      `INSERT INTO payments (booking_id, session_id, provider, reference, amount, currency, channel, status, sender_network, sender_number)
       VALUES (:b, :s, :provider, :ref, :amount, :currency, :channel, 'pending', :network, :sender) RETURNING id`,
      { b: b.id, s: s.id, provider, ref, amount: s.amount, currency: s.currency, channel: method === 'bank' ? 'bank_transfer' : 'mobile_money', network, sender },
    );
    paymentId = row.id;
    // Keep the dates while the wallet or account is checked.
    await run(
      `UPDATE bookings SET status = 'payment_processing', hold_expires_at = GREATEST(hold_expires_at, now() + interval '${VERIFICATION_HOURS} hours'), updated_at = now()
       WHERE id = :id`,
      { id: b.id },
    );
    await run("UPDATE payment_sessions SET status = 'submitted', updated_at = now() WHERE id = :id", { id: s.id });
  });
  audit(null, `payment.${provider}_submitted`, 'payment', paymentId, { network });
  // Phone alert so staff can check the wallet and approve quickly.
  const who = await one('SELECT b.reference, b.guest_name FROM bookings b WHERE b.id = :id', { id: s.booking_id });
  await notifyStaff('payments', {
    title: `Check your ${method === 'bank' ? 'bank account' : 'MoMo'}: ${cedis(s.amount)} sent directly`,
    body: `${who.guest_name} says they sent ${cedis(s.amount)} ${method === 'bank' ? `from ${sender} (${network})` : `from ${NETWORKS[network]} ${sender}`} for ${who.reference}. Approve it in Payments → To verify.`,
    url: '/admin#money/verify',
    tag: `verify-${paymentId}`,
  });
  const staff = (await getAllSettings()).contact_email;
  if (staff) {
    const booking = await one('SELECT reference FROM bookings WHERE id = :id', { id: s.booking_id });
    sendEmailLater({
      to: staff,
      subject: `Verify ${method === 'bank' ? 'bank transfer' : 'Mobile Money payment'} — ${cedis(s.amount)}`,
      text: `A guest reports a ${method === 'bank' ? `bank transfer from ${sender} (${network})` : `Mobile Money payment from ${NETWORKS[network]} ${sender}`} of ${cedis(s.amount)}, reference ${booking.reference}.\n\nCheck your ${method === 'bank' ? 'account' : 'wallet'}, then approve or reject it in Admin → Payments.\n${config.appUrl}/admin#payments`,
    });
  }
  return await sessionView(reference);
}

/** Kept for the original Mobile Money route. */
export const submitMomoTransfer = (reference, input) => submitTransfer(reference, { ...input, method: 'momo' });

export async function nextReceiptNumber() {
  const { n } = await one("SELECT nextval('receipt_number_seq') AS n");
  return `RCT-${new Date().getFullYear()}-${String(n).padStart(6, '0')}`;
}

/** Staff confirm the money arrived in the wallet: payment succeeds and the booking is confirmed. */
export async function approveMomoTransfer(paymentId, actor, notes = '') {
  let bookingId;
  await transaction(async () => {
    const pay = await one(`SELECT * FROM payments WHERE id = :id AND provider IN ${MANUAL_SQL} FOR UPDATE`, { id: paymentId });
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
  const pay = await one(`SELECT * FROM payments WHERE id = :id AND provider IN ${MANUAL_SQL}`, { id: paymentId });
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
    text: `Hello ${b.guest_name},\n\nWe could not find your ${pay.provider === 'bank_transfer' ? 'bank transfer' : 'Mobile Money payment'} for booking ${b.reference}. Reason: ${reason}\n\nYour dates are held for another ${hold} minutes. Please check the transaction and try again from your booking page, or contact us.\n\nAurelia Residence`,
  });
  audit(actor.id, 'payment.momo_rejected', 'payment', paymentId, { reason });
}

/** Payments waiting for staff to check the wallet, oldest first. */
export async function pendingMomoTransfers() {
  return await all(
    `SELECT p.id, p.reference, p.provider, p.amount, p.currency, p.sender_network, p.sender_number, p.created_at,
            b.reference AS booking_reference, b.guest_name, b.guest_phone, b.check_in, b.check_out, b.hold_expires_at, pr.name AS property_name
     FROM payments p JOIN bookings b ON b.id = p.booking_id JOIN properties pr ON pr.id = b.property_id
     WHERE p.provider IN ${MANUAL_SQL} AND p.status = 'pending' ORDER BY p.created_at`,
  );
}

/** Receipt data for a paid session (also used for the printable receipt). */
export async function receiptFor(reference) {
  const view = await sessionView(reference);
  if (view.status !== 'paid' || view.payment?.status !== 'success') throw notFound('A receipt is available once the payment is verified.');
  return view;
}


const STAFF_METHODS = {
  mtn: { provider: 'momo_manual', channel: 'mobile_money', network: 'mtn' },
  telecel: { provider: 'momo_manual', channel: 'mobile_money', network: 'telecel' },
  at: { provider: 'momo_manual', channel: 'mobile_money', network: 'at' },
  bank: { provider: 'bank_transfer', channel: 'bank_transfer', network: 'Bank transfer' },
  cash: { provider: 'cash', channel: 'cash', network: 'Cash' },
  card: { provider: 'card_terminal', channel: 'card', network: 'Card' },
};
export const STAFF_METHOD_CODES = Object.keys(STAFF_METHODS);

/** The payment session (and its /checkout link) a booking's documents live on, created if missing. */
export async function sessionForBooking(b) {
  const s = await one("SELECT * FROM payment_sessions WHERE booking_id = :id ORDER BY id DESC LIMIT 1", { id: b.id });
  if (s) return s;
  const reference = `PS${randomToken(18).replace(/[^A-Za-z0-9]/g, '')}`.slice(0, 26);
  return await one(
    `INSERT INTO payment_sessions (reference, booking_id, amount, currency, description, expires_at)
     VALUES (:reference, :booking, :amount, :currency, :description, now() + interval '1 day') RETURNING *`,
    { reference, booking: b.id, amount: b.total_amount, currency: b.currency, description: `Accommodation, ${b.nights} night${b.nights === 1 ? '' : 's'}` },
  );
}

/**
 * Staff accept a booking because the money has arrived (a pending transfer claim, or a payment the guest
 * made another way: MoMo, bank, cash or card). The booking is confirmed, the payment is recorded with a
 * receipt number, and the guest is emailed their booking confirmation and receipt link.
 */
export async function acceptBooking(reference, actor, { method, received_from = '', notes = '' }) {
  let sessionRef;
  let bookingId;
  await transaction(async () => {
    const b = await one('SELECT * FROM bookings WHERE reference = :r FOR UPDATE', { r: reference });
    if (!b) throw notFound('Booking not found.');
    if (['confirmed', 'completed'].includes(b.status)) throw badRequest('This booking is already confirmed.');
    if (b.status === 'cancelled') throw badRequest('This booking was cancelled and cannot be accepted.');
    bookingId = b.id;
    const s = await sessionForBooking(b);
    sessionRef = s.reference;
    const pending = await one(`SELECT * FROM payments WHERE booking_id = :b AND provider IN ${MANUAL_SQL} AND status = 'pending' ORDER BY id DESC LIMIT 1 FOR UPDATE`, { b: b.id });
    if (!pending && !STAFF_METHODS[method]) throw badRequest('Choose how the guest paid.', { method: 'Choose how the guest paid.' });
    if (!(await confirmBooking(b.id))) throw conflict('These dates are no longer available, so the booking cannot be confirmed.', 'BOOKING_CONFLICT');
    const receipt = await nextReceiptNumber();
    const note = notes ? `Accepted: ${notes}`.slice(0, 300) : 'Accepted by staff';
    if (pending) {
      await run(
        `UPDATE payments SET status = 'success', verified_at = now(), verified_by = :u, receipt_number = :r, gateway_response = :n, updated_at = now() WHERE id = :id`,
        { id: pending.id, u: actor.id, r: receipt, n: note },
      );
    } else {
      const m = STAFF_METHODS[method];
      const from = method === 'mtn' || method === 'telecel' || method === 'at'
        ? (normaliseGhanaPhone(received_from) || String(received_from).trim().slice(0, 40))
        : String(received_from).trim().replace(/\s+/g, ' ').slice(0, 120);
      await run(
        `INSERT INTO payments (booking_id, session_id, provider, reference, amount, currency, channel, status, sender_network, sender_number,
                               verified_at, verified_by, receipt_number, gateway_response)
         VALUES (:b, :s, :provider, :ref, :amount, :currency, :channel, 'success', :network, :sender, now(), :u, :r, :n)`,
        {
          b: b.id, s: s.id, provider: m.provider, ref: `ST-${b.reference}-${randomToken(4).replace(/[^A-Za-z0-9]/g, 'x')}`,
          amount: b.total_amount, currency: b.currency, channel: m.channel, network: m.network, sender: from || null, u: actor.id, r: receipt, n: note,
        },
      );
    }
    await run("UPDATE payment_sessions SET status = 'paid', updated_at = now() WHERE id = :id", { id: s.id });
  });
  audit(actor.id, 'booking.accepted', 'booking', bookingId, { method: method || 'claim' });
  return { checkout_reference: sessionRef };
}

/** The /checkout reference holding a booking's confirmation and receipt, if one exists. */
export async function documentsReference(bookingId) {
  return (await one('SELECT reference FROM payment_sessions WHERE booking_id = :id ORDER BY id DESC LIMIT 1', { id: bookingId }))?.reference || null;
}

/**
 * The reference of a still-open online payment (card/gateway, not a manual transfer) for a checkout
 * session's booking. Used to re-verify with the gateway when the guest returns from the payment page,
 * so the checkout screen can advance by itself instead of waiting for the webhook or the background job.
 */
export async function pendingOnlinePaymentRef(sessionReference) {
  const s = await sessionRow(sessionReference);
  if (!s) return null;
  const p = await one(
    `SELECT reference FROM payments
     WHERE booking_id = :b AND provider NOT IN ${MANUAL_SQL} AND provider NOT IN ('cash', 'card_terminal')
       AND status IN ('initialized', 'pending', 'processing')
     ORDER BY id DESC LIMIT 1`,
    { b: s.booking_id },
  );
  return p?.reference || null;
}
