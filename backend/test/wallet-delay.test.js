import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProperty, createUser, guestInput, isoDays, run } from './helpers.js';
import { config } from '../src/config.js';
import { createReservation, confirmBooking } from '../src/services/bookings.js';
import { walletOverview } from '../src/services/moolre-wallet.js';

test('30-minute delay applies to the live Moolre feed for non-primary devices', async () => {
  Object.assign(config.payments.moolre, { apiUser: 'u', publicKey: 'pub', privateKey: 'priv', accountNumber: '100' });
  const admin = { ...(await createUser({ role: 'admin' })), role: 'admin' };
  const mk = async (days, amount, tag) => {
    const p = await createProperty(); const u = await createUser();
    const b = await createReservation(u, p, guestInput(p, isoDays(days), isoDays(days + 2)));
    const ref = `AR-${tag}-${Math.random().toString(36).slice(2, 7)}`;
    await run(`INSERT INTO payments (booking_id, provider, reference, amount, currency, channel, status, verified_at, receipt_number)
               VALUES (:b,'moolre',:r,:a,'GHS','mobile_money','success', now(), :rc)`, { b: b.id, r: ref, a: amount, rc: `RCT-${tag}` });
    await confirmBooking(b.id); return ref;
  };
  const freshRef = await mk(10, 500000, 'FRESH');
  const oldRef = await mk(11, 900000, 'OLD');
  const ts = (m) => new Date(Date.now() - m * 60000).toISOString().replace('T', ' ').slice(0, 19);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url); if (!u.startsWith('https://api.moolre.com')) return realFetch(url, init);
    const j = (o) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });
    const b = JSON.parse(init.body);
    if (u.endsWith('/open/account/status') && b.type === 1) return j({ status: 1, code: 'SW01', data: { balance: 0, accountname: 'Aurelia Residence' } });
    if (u.endsWith('/open/account/status') && b.type === 2) return j({ status: 1, code: 'ST08', data: { transactions: [
      { txstatus: 1, txtype: 1, amount: '5000.00', value: '5000.00', transactionid: '1', externalref: freshRef, ts: ts(2) },   // 2 min ago
      { txstatus: 1, txtype: 1, amount: '9000.00', value: '9000.00', transactionid: '2', externalref: oldRef, ts: ts(45) },    // 45 min ago
    ] } });
    return j({ status: 0 });
  };
  try {
    const refs = (d) => d.transactions.filter((t) => t.type === 'in').map((t) => t.reference);
    const primary = await walletOverview(admin, true);
    assert.ok(refs(primary).includes(freshRef) && refs(primary).includes(oldRef), 'primary sees both');
    // Cache is 60s; call again with non-primary. The cached transactions are reused, but the delay is applied per call.
    const other = await walletOverview(admin, false);
    assert.ok(!refs(other).includes(freshRef), 'other device does NOT see the 2-min-old payment');
    assert.ok(refs(other).includes(oldRef), 'other device sees the 45-min-old payment');
  } finally { globalThis.fetch = realFetch; config.payments.moolre.privateKey = ''; }
});
