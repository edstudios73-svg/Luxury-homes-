import assert from 'node:assert/strict';
import { test } from 'node:test';
import { all, createProperty, createUser, guestInput, isoDays, one, run } from './helpers.js';
import { cancelBooking, cancellationPreview, confirmBooking, createReservation, expireUnpaidHolds } from '../src/services/bookings.js';
import { HttpError } from '../src/lib/http.js';

test('creates a pending reservation with a reference and payment hold', () => {
  const p = createProperty();
  const u = createUser();
  const b = createReservation(u, p, guestInput(p, isoDays(10), isoDays(13)));
  assert.match(b.reference, /^LH-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  assert.equal(b.status, 'pending_payment');
  assert.equal(b.nights, 3);
  assert.equal(b.total_amount, 300_000);
  assert.ok(new Date(b.hold_expires_at.replace(' ', 'T') + 'Z') > new Date());
});

test('overlapping reservations are rejected with 409', () => {
  const p = createProperty();
  createReservation(createUser(), p, guestInput(p, isoDays(10), isoDays(13)));
  assert.throws(() => createReservation(createUser(), p, guestInput(p, isoDays(12), isoDays(15))), (err) => err instanceof HttpError && err.status === 409);
});

test('back-to-back stays are allowed (check-out day = next check-in day)', () => {
  const p = createProperty();
  createReservation(createUser(), p, guestInput(p, isoDays(10), isoDays(13)));
  const b = createReservation(createUser(), p, guestInput(p, isoDays(13), isoDays(15)));
  assert.equal(b.status, 'pending_payment');
});

test('the database trigger blocks overlapping inserts even if application checks are bypassed', () => {
  const p = createProperty();
  const u = createUser();
  createReservation(u, p, guestInput(p, isoDays(20), isoDays(22)));
  assert.throws(
    () => run(
      `INSERT INTO bookings (reference, user_id, property_id, check_in, check_out, nights, guests, guest_name, guest_email, guest_phone, status, subtotal, total_amount, price_breakdown, hold_expires_at)
       VALUES ('LH-RAW1-TEST', :u, :p, :ci, :co, 1, 1, 'x', 'x@example.com', '1', 'confirmed', 1, 1, '{}', datetime('now', '+1 hour'))`,
      { u: u.id, p: p.id, ci: isoDays(21), co: isoDays(22) },
    ),
    /BOOKING_CONFLICT/,
  );
});

test('expired holds release their dates', () => {
  const p = createProperty();
  const first = createReservation(createUser(), p, guestInput(p, isoDays(30), isoDays(32)));
  run("UPDATE bookings SET hold_expires_at = datetime('now', '-1 minute') WHERE id = :id", { id: first.id });
  // Even before the job runs, the stale hold no longer blocks the dates.
  const second = createReservation(createUser(), p, guestInput(p, isoDays(30), isoDays(32)));
  assert.equal(second.status, 'pending_payment');
  const expired = expireUnpaidHolds();
  assert.ok(expired.some((b) => b.id === first.id));
  assert.equal(one('SELECT status FROM bookings WHERE id = :id', { id: first.id }).status, 'expired');
});

test('a late payment cannot confirm dates that were re-booked', () => {
  const p = createProperty();
  const first = createReservation(createUser(), p, guestInput(p, isoDays(40), isoDays(42)));
  run("UPDATE bookings SET hold_expires_at = datetime('now', '-1 minute') WHERE id = :id", { id: first.id });
  expireUnpaidHolds();
  const second = createReservation(createUser(), p, guestInput(p, isoDays(41), isoDays(43)));
  assert.equal(confirmBooking(second.id), true);
  assert.equal(confirmBooking(first.id), false);
  assert.equal(one('SELECT status FROM bookings WHERE id = :id', { id: first.id }).status, 'expired');
});

test('admin availability blocks prevent reservations', () => {
  const p = createProperty();
  run('INSERT INTO availability_blocks (property_id, start_date, end_date) VALUES (:p, :s, :e)', { p: p.id, s: isoDays(50), e: isoDays(55) });
  assert.throws(() => createReservation(createUser(), p, guestInput(p, isoDays(54), isoDays(56))), (err) => err.status === 409);
});

test('cancellation policy: full refund outside the free window, policy percentage inside it', () => {
  const p = createProperty();
  const u = createUser();
  const far = createReservation(u, p, guestInput(p, isoDays(20), isoDays(22)));
  confirmBooking(far.id);
  run("INSERT INTO payments (booking_id, provider, reference, amount, status) VALUES (:b, 'dev-sandbox', 'PAY-FAR', 200000, 'success')", { b: far.id });
  const farPreview = cancellationPreview(one('SELECT * FROM bookings WHERE id = :id', { id: far.id }));
  assert.equal(farPreview.refund_amount, 200_000);

  run("UPDATE settings SET value = '50' WHERE key = 'late_cancellation_refund_percent'");
  const near = createReservation(u, p, guestInput(p, isoDays(2), isoDays(3)));
  confirmBooking(near.id);
  run("INSERT INTO payments (booking_id, provider, reference, amount, status) VALUES (:b, 'dev-sandbox', 'PAY-NEAR', 100000, 'success')", { b: near.id });
  const nearBooking = one('SELECT * FROM bookings WHERE id = :id', { id: near.id });
  assert.equal(cancellationPreview(nearBooking).refund_amount, 50_000);

  const result = cancelBooking(nearBooking, u, { reason: 'Change of plans' });
  assert.equal(result.refund_amount, 50_000);
  assert.equal(one('SELECT status FROM bookings WHERE id = :id', { id: near.id }).status, 'cancelled');
  assert.equal(all("SELECT * FROM refunds WHERE booking_id = :id AND status = 'requested'", { id: near.id }).length, 1);
});

test('cancelled bookings free their dates', () => {
  const p = createProperty();
  const u = createUser();
  const b = createReservation(u, p, guestInput(p, isoDays(60), isoDays(62)));
  cancelBooking(b, u, {});
  const again = createReservation(createUser(), p, guestInput(p, isoDays(60), isoDays(62)));
  assert.equal(again.status, 'pending_payment');
});
