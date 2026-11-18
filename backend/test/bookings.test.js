import assert from 'node:assert/strict';
import { test } from 'node:test';
import { all, createProperty, createUser, guestInput, isoDays, one, run } from './helpers.js';
import { cancelBooking, cancellationPreview, confirmBooking, createReservation, expireUnpaidHolds } from '../src/services/bookings.js';
import { HttpError } from '../src/lib/http.js';

test('creates a pending reservation with a reference and payment hold', async () => {
  const p = await createProperty();
  const u = await createUser();
  const b = await createReservation(u, p, guestInput(p, isoDays(10), isoDays(13)));
  assert.match(b.reference, /^LH-[A-Z0-9]{4}-[A-Z0-9]{4}$/);
  assert.equal(b.status, 'pending_payment');
  assert.equal(b.nights, 3);
  assert.equal(b.total_amount, 300_000);
  assert.ok(new Date(b.hold_expires_at) > new Date());
});

test('overlapping reservations are rejected with 409', async () => {
  const p = await createProperty();
  await createReservation(await createUser(), p, guestInput(p, isoDays(10), isoDays(13)));
  await assert.rejects(async () => await createReservation(await createUser(), p, guestInput(p, isoDays(12), isoDays(15))), (err) => err instanceof HttpError && err.status === 409);
});

test('back-to-back stays are allowed (check-out day = next check-in day)', async () => {
  const p = await createProperty();
  await createReservation(await createUser(), p, guestInput(p, isoDays(10), isoDays(13)));
  const b = await createReservation(await createUser(), p, guestInput(p, isoDays(13), isoDays(15)));
  assert.equal(b.status, 'pending_payment');
});

test('the database trigger blocks overlapping inserts even if application checks are bypassed', async () => {
  const p = await createProperty();
  const u = await createUser();
  await createReservation(u, p, guestInput(p, isoDays(20), isoDays(22)));
  await assert.rejects(
    async () => await run(
      `INSERT INTO bookings (reference, user_id, property_id, check_in, check_out, nights, guests, guest_name, guest_email, guest_phone, status, subtotal, total_amount, price_breakdown, hold_expires_at)
       VALUES ('LH-RAW1-TEST', :u, :p, :ci, :co, 1, 1, 'x', 'x@example.com', '1', 'confirmed', 1, 1, '{}', (now() + interval '1 hour'))`,
      { u: u.id, p: p.id, ci: isoDays(21), co: isoDays(22) },
    ),
    /BOOKING_CONFLICT/,
  );
});

test('expired holds release their dates', async () => {
  const p = await createProperty();
  const first = await createReservation(await createUser(), p, guestInput(p, isoDays(30), isoDays(32)));
  await run("UPDATE bookings SET hold_expires_at = (now() - interval '1 minute') WHERE id = :id", { id: first.id });
  // Even before the job runs, the stale hold no longer blocks the dates.
  const second = await createReservation(await createUser(), p, guestInput(p, isoDays(30), isoDays(32)));
  assert.equal(second.status, 'pending_payment');
  const expired = await expireUnpaidHolds();
  assert.ok(expired.some((b) => b.id === first.id));
  assert.equal((await one('SELECT status FROM bookings WHERE id = :id', { id: first.id })).status, 'expired');
});

test('a late payment cannot confirm dates that were re-booked', async () => {
  const p = await createProperty();
  const first = await createReservation(await createUser(), p, guestInput(p, isoDays(40), isoDays(42)));
  await run("UPDATE bookings SET hold_expires_at = (now() - interval '1 minute') WHERE id = :id", { id: first.id });
  await expireUnpaidHolds();
  const second = await createReservation(await createUser(), p, guestInput(p, isoDays(41), isoDays(43)));
  assert.equal(await confirmBooking(second.id), true);
  assert.equal(await confirmBooking(first.id), false);
  assert.equal((await one('SELECT status FROM bookings WHERE id = :id', { id: first.id })).status, 'expired');
});

test('admin availability blocks prevent reservations', async () => {
  const p = await createProperty();
  await run('INSERT INTO availability_blocks (property_id, start_date, end_date) VALUES (:p, :s, :e)', { p: p.id, s: isoDays(50), e: isoDays(55) });
  await assert.rejects(async () => await createReservation(await createUser(), p, guestInput(p, isoDays(54), isoDays(56))), (err) => err.status === 409);
});

test('cancellation policy: full refund outside the free window, policy percentage inside it', async () => {
  const p = await createProperty();
  const u = await createUser();
  const far = await createReservation(u, p, guestInput(p, isoDays(20), isoDays(22)));
  await confirmBooking(far.id);
  await run("INSERT INTO payments (booking_id, provider, reference, amount, status) VALUES (:b, 'dev-sandbox', 'PAY-FAR', 200000, 'success')", { b: far.id });
  const farPreview = await cancellationPreview(await one('SELECT * FROM bookings WHERE id = :id', { id: far.id }));
  assert.equal(farPreview.refund_amount, 200_000);

  await run("UPDATE settings SET value = '50' WHERE key = 'late_cancellation_refund_percent'");
  const near = await createReservation(u, p, guestInput(p, isoDays(2), isoDays(3)));
  await confirmBooking(near.id);
  await run("INSERT INTO payments (booking_id, provider, reference, amount, status) VALUES (:b, 'dev-sandbox', 'PAY-NEAR', 100000, 'success')", { b: near.id });
  const nearBooking = await one('SELECT * FROM bookings WHERE id = :id', { id: near.id });
  assert.equal((await cancellationPreview(nearBooking)).refund_amount, 50_000);

  const result = await cancelBooking(nearBooking, u, { reason: 'Change of plans' });
  assert.equal(result.refund_amount, 50_000);
  assert.equal((await one('SELECT status FROM bookings WHERE id = :id', { id: near.id })).status, 'cancelled');
  assert.equal((await all("SELECT * FROM refunds WHERE booking_id = :id AND status = 'requested'", { id: near.id })).length, 1);
});

test('cancelled bookings free their dates', async () => {
  const p = await createProperty();
  const u = await createUser();
  const b = await createReservation(u, p, guestInput(p, isoDays(60), isoDays(62)));
  await cancelBooking(b, u, {});
  const again = await createReservation(await createUser(), p, guestInput(p, isoDays(60), isoDays(62)));
  assert.equal(again.status, 'pending_payment');
});

test('simultaneous reservations for the same dates: exactly one succeeds', async () => {
  const p = await createProperty();
  const users = await Promise.all(Array.from({ length: 8 }, () => createUser()));
  const results = await Promise.allSettled(users.map((u) => createReservation(u, p, guestInput(p, isoDays(80), isoDays(83)))));
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 1);
  assert.ok(results.filter((r) => r.status === 'rejected').every((r) => r.reason.status === 409));
});

test('the exclusion constraint rejects overlapping confirmed stays even without the trigger', async () => {
  const p = await createProperty();
  const u = await createUser();
  const insert = (ref, ci, co) => run(
    `INSERT INTO bookings (reference, user_id, property_id, check_in, check_out, nights, guests, guest_name, guest_email, guest_phone, status, subtotal, total_amount, price_breakdown, hold_expires_at)
     VALUES (:ref, :u, :p, :ci, :co, 1, 1, 'x', 'x@example.com', '1', 'confirmed', 1, 1, '{}', now())`,
    { ref, u: u.id, p: p.id, ci, co },
  );
  await run('ALTER TABLE bookings DISABLE TRIGGER bookings_prevent_overlap');
  try {
    await insert('LH-EXCL-0001', isoDays(90), isoDays(92));
    await assert.rejects(() => insert('LH-EXCL-0002', isoDays(91), isoDays(93)), (err) => err.code === '23P01');
  } finally {
    await run('ALTER TABLE bookings ENABLE TRIGGER bookings_prevent_overlap');
  }
});
