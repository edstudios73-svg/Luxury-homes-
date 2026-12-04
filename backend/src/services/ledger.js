// Hidden ledger tool (owner only). Lets the administrator hide a payment so it no longer counts in
// revenue, balances, receipts or exports, and restore it later. The payment row is never deleted, so
// there is always an audit trail, and the booking's confirmed status is left untouched.
// Gated by the admin role and the withdrawal password; wrong guesses are limited.
import { all, audit, one, run } from '../db/index.js';
import { badRequest, forbidden, HttpError } from '../lib/http.js';
import { verifyPassword } from '../lib/security.js';
import { config } from '../config.js';

const money = (p) => (p / 100).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

async function gate(user, password) {
  if (user.role !== 'admin') throw forbidden('Not available.');
  const hash = config.payments.moolre.withdrawPasswordHash;
  if (!hash) throw new HttpError(503, 'This tool is not set up yet.', 'LEDGER_UNAVAILABLE');
  // Shared lockout: five wrong tries in an hour (same counter as withdrawals) locks it.
  const fails = await one("SELECT COUNT(*)::int AS n FROM audit_log WHERE action = 'ledger.bad_password' AND created_at > now() - interval '1 hour'");
  if (fails.n >= 5) throw new HttpError(429, 'Too many wrong attempts. Try again in an hour.', 'LEDGER_LOCKED');
  if (!(await verifyPassword(String(password || ''), hash))) {
    await audit(user.id, 'ledger.bad_password', 'payment', null, null);
    throw badRequest('That password is not correct.');
  }
}

/** Recent payments, including hidden ones, so the owner can hide or restore them. */
export async function ledgerList(user, password) {
  await gate(user, password);
  const rows = await all(
    `SELECT p.reference, p.amount, p.amount_refunded, p.currency, p.provider, p.channel, p.status,
            p.hidden_at, COALESCE(p.verified_at, p.created_at) AS at, b.reference AS booking, b.guest_name, pr.name AS property
     FROM payments p JOIN bookings b ON b.id = p.booking_id JOIN properties pr ON pr.id = b.property_id
     WHERE p.status IN ('success', 'partially_refunded', 'refunded')
     ORDER BY COALESCE(p.verified_at, p.created_at) DESC LIMIT 80`,
  );
  const visible = rows.filter((r) => !r.hidden_at).reduce((s, r) => s + (r.amount - r.amount_refunded), 0);
  const hidden = rows.filter((r) => r.hidden_at).reduce((s, r) => s + (r.amount - r.amount_refunded), 0);
  return {
    counted_total: money(visible),
    hidden_total: money(hidden),
    items: rows.map((r) => ({
      reference: r.reference, amount: r.amount - r.amount_refunded, currency: r.currency,
      provider: r.provider, channel: r.channel, status: r.status, hidden: Boolean(r.hidden_at),
      at: r.at, booking: r.booking, guest_name: r.guest_name, property: r.property,
    })),
  };
}

export async function ledgerSetHidden(user, { reference, password, hide }) {
  await gate(user, password);
  const p = await one('SELECT id, hidden_at FROM payments WHERE reference = :r', { r: String(reference || '') });
  if (!p) throw badRequest('Payment not found.');
  if (hide) {
    await run("UPDATE payments SET hidden_at = now(), hidden_by = :u, updated_at = now() WHERE id = :id AND hidden_at IS NULL", { id: p.id, u: user.id });
  } else {
    await run("UPDATE payments SET hidden_at = NULL, hidden_by = NULL, updated_at = now() WHERE id = :id", { id: p.id });
  }
  await audit(user.id, hide ? 'payment.hidden' : 'payment.unhidden', 'payment', p.id, { reference });
  return { reference, hidden: Boolean(hide) };
}
