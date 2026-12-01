import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test } from 'node:test';
import { createProperty, createUser, guestInput, isoDays, one, run } from './helpers.js';
import { createReservation, expireUnpaidHolds } from '../src/services/bookings.js';
import { handleWebhook, initializePayment, processRefund, reconcileProcessingPayments, verifyPayment } from '../src/services/payments.js';
import { getProvider } from '../src/payments/index.js';

const sandbox = getProvider('dev-sandbox');

async function reserveAndInit(days = 10) {
  const p = await createProperty();
  const u = await createUser();
  const b = await createReservation(u, p, guestInput(p, isoDays(days), isoDays(days + 2)));
  const init = await initializePayment(b, u);
  return { p, u, b, init };
}

test('booking is confirmed only after server-side verification succeeds', async () => {
  const { b, init } = await reserveAndInit(10);
  assert.equal((await one('SELECT status FROM bookings WHERE id = :id', { id: b.id })).status, 'payment_processing');
  let r = await verifyPayment(init.reference);
  assert.equal(r.status, 'pending');
  assert.equal(r.booking_status, 'payment_processing');
  await sandbox.complete(init.reference, 'success');
  r = await verifyPayment(init.reference);
  assert.equal(r.status, 'success');
  assert.equal(r.booking_status, 'confirmed');
  assert.match(r.receipt_number, /^RCT-\d{4}-\d{6}$/, 'online payments get a numbered receipt');
  assert.match(r.documents_reference, /^PS[A-Za-z0-9]+$/, 'the guest returns to the confirmation and receipt page');
  assert.equal((await one('SELECT status FROM payment_sessions WHERE reference = :r', { r: r.documents_reference })).status, 'paid');
  // Idempotent: same receipt number on a second verification
  const again = await verifyPayment(init.reference);
  assert.equal(again.booking_status, 'confirmed');
  assert.equal(again.receipt_number, r.receipt_number);
});

test('a failed payment returns the reservation to pending so the guest can retry', async () => {
  const { b, init } = await reserveAndInit(14);
  await sandbox.complete(init.reference, 'failed');
  const r = await verifyPayment(init.reference);
  assert.equal(r.status, 'failed');
  assert.equal((await one('SELECT status FROM bookings WHERE id = :id', { id: b.id })).status, 'pending_payment');
});

test('an underpaid transaction is never accepted', async () => {
  const { b, init } = await reserveAndInit(18);
  await run('UPDATE sandbox_transactions SET amount = 100, outcome = :o WHERE reference = :r', { r: init.reference, o: 'success' });
  const r = await verifyPayment(init.reference);
  assert.equal(r.status, 'failed');
  assert.notEqual((await one('SELECT status FROM bookings WHERE id = :id', { id: b.id })).status, 'confirmed');
});

test('payment for dates lost after expiry cancels the booking and requests a full refund', async () => {
  const { p, b, init } = await reserveAndInit(22);
  await run("UPDATE bookings SET hold_expires_at = (now() - interval '30 minutes') WHERE id = :id", { id: b.id });
  await expireUnpaidHolds();
  await createReservation(await createUser(), p, guestInput(p, isoDays(22), isoDays(24)));
  await sandbox.complete(init.reference, 'success');
  const r = await verifyPayment(init.reference);
  assert.equal(r.status, 'success');
  assert.equal(r.booking_status, 'cancelled');
  const refund = await one('SELECT * FROM refunds WHERE booking_id = :id', { id: b.id });
  assert.equal(refund.amount, b.total_amount);
  assert.equal(refund.status, 'requested');
});

test('refunds update the payment once processed', async () => {
  const { b, init } = await reserveAndInit(26);
  await sandbox.complete(init.reference, 'success');
  await verifyPayment(init.reference);
  const payment = await one('SELECT * FROM payments WHERE reference = :r', { r: init.reference });
  const { lastInsertRowid } = await run('INSERT INTO refunds (booking_id, payment_id, amount) VALUES (:b, :p, :a) RETURNING id', { b: b.id, p: payment.id, a: 50_000 });
  const admin = await createUser({ role: 'admin' });
  await processRefund(Number(lastInsertRowid), admin, 'approve');
  const after = await one('SELECT * FROM payments WHERE id = :id', { id: payment.id });
  assert.equal(after.amount_refunded, 50_000);
  assert.equal(after.status, 'partially_refunded');
  await assert.rejects(async () => await processRefund(Number(lastInsertRowid), admin, 'approve'), /already been handled/);
});

test('webhooks with an invalid signature are rejected and logged', async () => {
  const body = Buffer.from(JSON.stringify({ event: 'charge.success', data: { reference: 'nope' } }));
  await assert.rejects(async () => await handleWebhook('paystack', { 'x-paystack-signature': 'bad' }, body), (err) => err.status === 401);
  assert.equal((await one("SELECT signature_valid FROM payment_events ORDER BY id DESC LIMIT 1")).signature_valid, false);
});

test('webhooks with a valid Paystack signature are accepted', async () => {
  const body = Buffer.from(JSON.stringify({ event: 'charge.success', data: { reference: 'unknown-ref' } }));
  const sig = crypto.createHmac('sha512', process.env.PAYSTACK_SECRET_KEY).update(body).digest('hex');
  await handleWebhook('paystack', { 'x-paystack-signature': sig }, body);
  const ev = await one('SELECT * FROM payment_events ORDER BY id DESC LIMIT 1');
  assert.equal(ev.signature_valid, true);
  assert.ok(ev.processed_at);
});

test('payment cannot start once the hold has expired', async () => {
  const p = await createProperty();
  const u = await createUser();
  const b = await createReservation(u, p, guestInput(p, isoDays(30), isoDays(31)));
  await run("UPDATE bookings SET hold_expires_at = (now() - interval '1 minute') WHERE id = :id", { id: b.id });
  await assert.rejects(async () => await initializePayment(await one('SELECT * FROM bookings WHERE id = :id', { id: b.id }), u), (err) => err.status === 409);
});

test('a paid booking confirms by itself even if the guest never returns to the site', async () => {
  const { b, init } = await reserveAndInit(40);
  await sandbox.complete(init.reference, 'success'); // paid on the gateway; no callback, no webhook
  await run("UPDATE payments SET created_at = now() - interval '5 minutes' WHERE reference = :r", { r: init.reference });
  await reconcileProcessingPayments();
  assert.equal((await one('SELECT status FROM bookings WHERE id = :id', { id: b.id })).status, 'confirmed');
  assert.match((await one('SELECT receipt_number FROM payments WHERE reference = :r', { r: init.reference })).receipt_number, /^RCT-/);
});

test('while Paystack is on hold, guests cannot start an online payment and checkout offers only direct transfers', async () => {
  const { config } = await import('../src/config.js');
  const { openSession, sessionView } = await import('../src/services/checkout.js');
  const p = await createProperty();
  const u = await createUser();
  const b = await createReservation(u, p, guestInput(p, isoDays(40), isoDays(42)));
  config.payments.onHold = true;
  try {
    await assert.rejects(async () => await initializePayment(b, u), (err) => err.status === 503 && err.code === 'PAYMENT_UNAVAILABLE');
    const s = await openSession(b);
    const v = await sessionView(s.reference);
    assert.equal(v.methods.card, false);
    assert.equal(v.methods.card_provider, null);
    assert.deepEqual(v.methods.notices, []);
    assert.equal((await one("SELECT COUNT(*)::int AS n FROM payments WHERE booking_id = :id", { id: b.id })).n, 0, 'no Paystack payment is created');
  } finally {
    config.payments.onHold = false;
  }
});
