import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProperty, createUser, guestInput, isoDays, one, run } from './helpers.js';
import { config } from '../src/config.js';
import { createReservation, confirmBooking } from '../src/services/bookings.js';
import { hashPassword } from '../src/lib/security.js';
import { ledgerList, ledgerSetHidden } from '../src/services/ledger.js';

async function paidBooking(days, amount = 500000) {
  const p = await createProperty();
  const u = await createUser();
  const b = await createReservation(u, p, guestInput(p, isoDays(days), isoDays(days + 2)));
  const ref = `AR-${days}-${Math.random().toString(36).slice(2, 8)}`;
  await run(
    `INSERT INTO payments (booking_id, provider, reference, amount, currency, channel, status, verified_at, receipt_number)
     VALUES (:b, 'moolre', :r, :a, 'GHS', 'mobile_money', 'success', now(), :rc)`,
    { b: b.id, r: ref, a: amount, rc: `RCT-2026-${days}00` },
  );
  await confirmBooking(b.id);
  return { booking: b, ref };
}

const revenue = async () => (await one("SELECT COALESCE(SUM(amount - amount_refunded), 0)::int AS n FROM payments WHERE status IN ('success','partially_refunded','refunded') AND hidden_at IS NULL")).n;

test('ledger: hiding a payment removes it from revenue; restoring brings it back; booking stays confirmed', async () => {
  const admin = await createUser({ role: 'admin' });
  const asAdmin = { ...admin, role: 'admin' };
  config.payments.moolre.withdrawPasswordHash = await hashPassword('Aurelia');
  const { booking, ref } = await paidBooking(200, 500000);
  const before = await revenue();
  assert.ok(before >= 500000);

  // Wrong password and non-admin are refused; nothing is hidden.
  await assert.rejects(() => ledgerSetHidden(asAdmin, { reference: ref, password: 'nope', hide: true }), (e) => e.status === 400);
  await assert.rejects(() => ledgerSetHidden({ ...admin, role: 'staff' }, { reference: ref, password: 'Aurelia', hide: true }), (e) => e.status === 403);
  assert.equal(await revenue(), before);

  // Hide it: revenue drops, booking is still confirmed.
  await ledgerSetHidden(asAdmin, { reference: ref, password: 'Aurelia', hide: true });
  assert.equal(await revenue(), before - 500000);
  assert.equal((await one('SELECT status FROM bookings WHERE id = :id', { id: booking.id })).status, 'confirmed');

  // The hidden one shows in the ledger list as hidden.
  const list = await ledgerList(asAdmin, 'Aurelia');
  assert.equal(list.items.find((x) => x.reference === ref).hidden, true);

  // Restore it: revenue returns.
  await ledgerSetHidden(asAdmin, { reference: ref, password: 'Aurelia', hide: false });
  assert.equal(await revenue(), before);
});

test('ledger: locks after five wrong passwords', async () => {
  const admin = { ...(await createUser({ role: 'admin' })), role: 'admin' };
  config.payments.moolre.withdrawPasswordHash = await hashPassword('Aurelia');
  await run("DELETE FROM audit_log WHERE action = 'ledger.bad_password'");
  for (let i = 0; i < 5; i++) await assert.rejects(() => ledgerList(admin, 'wrong'), (e) => e.status === 400);
  await assert.rejects(() => ledgerList(admin, 'Aurelia'), (e) => e.status === 429);
});
