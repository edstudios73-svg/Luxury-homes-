import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { test } from 'node:test';
import { createProperty, createUser, guestInput, isoDays, one, run } from './helpers.js';
import { createReservation, expireUnpaidHolds } from '../src/services/bookings.js';
import { handleWebhook, initializePayment, processRefund, verifyPayment } from '../src/services/payments.js';
import { getProvider } from '../src/payments/index.js';

const sandbox = getProvider('dev-sandbox');

async function reserveAndInit(days = 10) {
  const p = createProperty();
  const u = createUser();
  const b = createReservation(u, p, guestInput(p, isoDays(days), isoDays(days + 2)));
  const init = await initializePayment(b, u);
  return { p, u, b, init };
}

test('booking is confirmed only after server-side verification succeeds', async () => {
  const { b, init } = await reserveAndInit(10);
  assert.equal(one('SELECT status FROM bookings WHERE id = :id', { id: b.id }).status, 'payment_processing');
  let r = await verifyPayment(init.reference);
  assert.equal(r.status, 'pending');
  assert.equal(r.booking_status, 'payment_processing');
  sandbox.complete(init.reference, 'success');
  r = await verifyPayment(init.reference);
  assert.equal(r.status, 'success');
  assert.equal(r.booking_status, 'confirmed');
  // Idempotent
  r = await verifyPayment(init.reference);
  assert.equal(r.booking_status, 'confirmed');
});

test('a failed payment returns the reservation to pending so the guest can retry', async () => {
  const { b, init } = await reserveAndInit(14);
  sandbox.complete(init.reference, 'failed');
  const r = await verifyPayment(init.reference);
  assert.equal(r.status, 'failed');
  assert.equal(one('SELECT status FROM bookings WHERE id = :id', { id: b.id }).status, 'pending_payment');
});

test('an underpaid transaction is never accepted', async () => {
  const { b, init } = await reserveAndInit(18);
  run('UPDATE sandbox_transactions SET amount = 100, outcome = :o WHERE reference = :r', { r: init.reference, o: 'success' });
  const r = await verifyPayment(init.reference);
  assert.equal(r.status, 'failed');
  assert.notEqual(one('SELECT status FROM bookings WHERE id = :id', { id: b.id }).status, 'confirmed');
});

test('payment for dates lost after expiry cancels the booking and requests a full refund', async () => {
  const { p, b, init } = await reserveAndInit(22);
  run("UPDATE bookings SET hold_expires_at = datetime('now', '-30 minutes') WHERE id = :id", { id: b.id });
  expireUnpaidHolds();
  createReservation(createUser(), p, guestInput(p, isoDays(22), isoDays(24)));
  sandbox.complete(init.reference, 'success');
  const r = await verifyPayment(init.reference);
  assert.equal(r.status, 'success');
  assert.equal(r.booking_status, 'cancelled');
  const refund = one('SELECT * FROM refunds WHERE booking_id = :id', { id: b.id });
  assert.equal(refund.amount, b.total_amount);
  assert.equal(refund.status, 'requested');
});

test('refunds update the payment once processed', async () => {
  const { b, init } = await reserveAndInit(26);
  sandbox.complete(init.reference, 'success');
  await verifyPayment(init.reference);
  const payment = one('SELECT * FROM payments WHERE reference = :r', { r: init.reference });
  const { lastInsertRowid } = run('INSERT INTO refunds (booking_id, payment_id, amount) VALUES (:b, :p, :a)', { b: b.id, p: payment.id, a: 50_000 });
  const admin = createUser({ role: 'admin' });
  await processRefund(Number(lastInsertRowid), admin, 'approve');
  const after = one('SELECT * FROM payments WHERE id = :id', { id: payment.id });
  assert.equal(after.amount_refunded, 50_000);
  assert.equal(after.status, 'partially_refunded');
  await assert.rejects(() => processRefund(Number(lastInsertRowid), admin, 'approve'), /already been handled/);
});

test('webhooks with an invalid signature are rejected and logged', async () => {
  const body = Buffer.from(JSON.stringify({ event: 'charge.success', data: { reference: 'nope' } }));
  await assert.rejects(() => handleWebhook('paystack', { 'x-paystack-signature': 'bad' }, body), (err) => err.status === 401);
  assert.equal(one("SELECT signature_valid FROM payment_events ORDER BY id DESC LIMIT 1").signature_valid, 0);
});

test('webhooks with a valid Paystack signature are accepted', async () => {
  const body = Buffer.from(JSON.stringify({ event: 'charge.success', data: { reference: 'unknown-ref' } }));
  const sig = crypto.createHmac('sha512', process.env.PAYSTACK_SECRET_KEY).update(body).digest('hex');
  await handleWebhook('paystack', { 'x-paystack-signature': sig }, body);
  const ev = one('SELECT * FROM payment_events ORDER BY id DESC LIMIT 1');
  assert.equal(ev.signature_valid, 1);
  assert.ok(ev.processed_at);
});

test('payment cannot start once the hold has expired', async () => {
  const p = createProperty();
  const u = createUser();
  const b = createReservation(u, p, guestInput(p, isoDays(30), isoDays(31)));
  run("UPDATE bookings SET hold_expires_at = datetime('now', '-1 minute') WHERE id = :id", { id: b.id });
  await assert.rejects(() => initializePayment(one('SELECT * FROM bookings WHERE id = :id', { id: b.id }), u), (err) => err.status === 409);
});
