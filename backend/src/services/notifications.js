// In-app notifications and transactional email.
import { config } from '../config.js';
import { one, run } from '../db/index.js';
import { bookingAccessToken } from '../lib/security.js';

export async function notify(userId, { type, title, body, link = null }) {
  if (!userId) return; // guest bookings have no account inbox; they are kept informed by email
  await run('INSERT INTO notifications (user_id, type, title, body, link) VALUES (:userId, :type, :title, :body, :link)', {
    userId, type, title, body, link,
  });
}

/**
 * Queue and send an email. With EMAIL_PROVIDER=log the message is stored in email_outbox and
 * printed to the server console (development). With EMAIL_PROVIDER=resend it is sent via the Resend API.
 */
export async function sendEmail({ to, subject, text }) {
  const { lastInsertRowid } = await run('INSERT INTO email_outbox (to_email, subject, body_text) VALUES (:to, :subject, :text) RETURNING id', { to, subject, text });
  const id = Number(lastInsertRowid);
  if (config.email.provider === 'resend' && config.email.resendApiKey) {
    try {
      const res = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: { Authorization: `Bearer ${config.email.resendApiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ from: config.email.from, to: [to], subject, text }),
        signal: AbortSignal.timeout(10_000),
      });
      if (!res.ok) throw new Error(`Email API responded ${res.status}`);
      await run("UPDATE email_outbox SET status = 'sent', sent_at = now() WHERE id = :id", { id });
    } catch (err) {
      await run("UPDATE email_outbox SET status = 'failed', error = :e WHERE id = :id", { id, e: String(err.message).slice(0, 500) });
      console.error(`[email] failed to send #${id}:`, err.message);
    }
    return;
  }
  await run("UPDATE email_outbox SET status = 'logged' WHERE id = :id", { id });
  if (config.env !== 'test') console.log(`\n[email:log] To: ${to}\nSubject: ${subject}\n${text}\n`);
}

// Fire-and-forget wrapper so email failures never break the request that triggered them.
export function sendEmailLater(message) {
  sendEmail(message).catch((err) => console.error('[email] unexpected error', err));
}

const money = (pesewas) => `GHS ${(pesewas / 100).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export async function bookingEmail(kind, bookingId) {
  const b = await one(
    `SELECT b.*, p.name AS property_name, p.area, p.city, p.address_line, p.check_in_time, p.check_out_time
     FROM bookings b JOIN properties p ON p.id = b.property_id WHERE b.id = :bookingId`,
    { bookingId },
  );
  if (!b) return;
  const link = `${config.appUrl}/bookings?ref=${encodeURIComponent(b.reference)}&key=${bookingAccessToken(b.reference)}`;
  const docs = kind === 'confirmed'
    ? (await one('SELECT reference FROM payment_sessions WHERE booking_id = :id ORDER BY id DESC LIMIT 1', { id: bookingId }))?.reference
    : null;
  const stay = `${b.property_name}, ${b.area}, ${b.city}\nCheck-in: ${b.check_in} from ${b.check_in_time}\nCheck-out: ${b.check_out} by ${b.check_out_time}\nGuests: ${b.guests}`;
  const templates = {
    reserved: {
      subject: `Reservation ${b.reference} received — payment required`,
      text: `Hello ${b.guest_name},\n\nWe are holding these dates for you:\n\n${stay}\nTotal: ${money(b.total_amount)}\n\nComplete payment before ${b.hold_expires_at} UTC to confirm your booking. Unpaid reservations are released automatically.\n\nPay or manage your booking: ${link}\n\nAurelia Residence`,
    },
    confirmed: {
      subject: `Booking ${b.reference} confirmed`,
      text: `Hello ${b.guest_name},\n\nYour payment has been verified and your booking is confirmed.\n\n${stay}\n${b.address_line ? `Address: ${b.address_line}\n` : ''}Amount paid: ${money(b.total_amount)}\n\n${docs ? `Your booking confirmation and payment receipt: ${config.appUrl}/checkout/${docs}\n` : ''}View your booking: ${link}\n\nAurelia Residence`,
    },
    expired: {
      subject: `Reservation ${b.reference} expired`,
      text: `Hello ${b.guest_name},\n\nThe payment deadline for reservation ${b.reference} passed, so the dates have been released.\nYou are welcome to make a new reservation if the dates are still available.\n\nAurelia Residence`,
    },
    cancelled: {
      subject: `Booking ${b.reference} cancelled`,
      text: `Hello ${b.guest_name},\n\nBooking ${b.reference} has been cancelled.${b.cancellation_reason ? `\nReason: ${b.cancellation_reason}` : ''}\nIf a refund applies, you will receive a separate update once it is processed.\n\nAurelia Residence`,
    },
  };
  const t = templates[kind];
  if (t) sendEmailLater({ to: b.guest_email, subject: t.subject, text: t.text });
}
