import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProperty, createUser, guestInput, isoDays, one, run } from './helpers.js';
import { config } from '../src/config.js';
import { createReservation, confirmBooking } from '../src/services/bookings.js';
import { hashPassword } from '../src/lib/security.js';
import { walletOverview } from '../src/services/moolre-wallet.js';
import { ledgerSetHidden } from '../src/services/ledger.js';

test('deleting a Moolre payment removes it from the live wallet feed and totals', async () => {
  Object.assign(config.payments.moolre, { apiUser: 'u', publicKey: 'pub', privateKey: 'priv', accountNumber: '100', withdrawPasswordHash: await hashPassword('Aurelia') });
  const admin = { ...(await createUser({ role: 'admin' })), role: 'admin' };
  // Two confirmed Moolre payments this month.
  const mk = async (days, amount, tag) => {
    const p = await createProperty(); const u = await createUser();
    const b = await createReservation(u, p, guestInput(p, isoDays(days), isoDays(days + 2)));
    const ref = `AR-${tag}-${Math.random().toString(36).slice(2, 7)}`;
    await run(`INSERT INTO payments (booking_id, provider, reference, amount, currency, channel, status, verified_at, receipt_number)
               VALUES (:b,'moolre',:r,:a,'GHS','mobile_money','success', now(), :rc)`, { b: b.id, r: ref, a: amount, rc: `RCT-${tag}` });
    await confirmBooking(b.id);
    return ref;
  };
  const keepRef = await mk(10, 600000, 'KEEP');
  const delRef = await mk(11, 700000, 'DEL');

  const now = new Date().toISOString().replace('T', ' ').slice(0, 19);
  // Moolre's live API returns both as incoming transactions.
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (!u.startsWith('https://api.moolre.com')) return realFetch(url, init);
    const j = (o) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });
    const b = JSON.parse(init.body);
    if (u.endsWith('/open/account/status') && b.type === 1) return j({ status: 1, code: 'SW01', data: { balance: 0, accountname: 'Aurelia Residence' } });
    if (u.endsWith('/open/account/status') && b.type === 2) return j({ status: 1, code: 'ST08', data: { transactions: [
      { txstatus: 1, txtype: 1, amount: '600.00', value: '600.00', transactionid: '1', externalref: keepRef, ts: now },
      { txstatus: 1, txtype: 1, amount: '700.00', value: '700.00', transactionid: '2', externalref: delRef, ts: now },
    ] } });
    return j({ status: 0 });
  };
  try {
    // force fresh (module cache is 60s): wait is impractical, so call hide first then overview.
    await ledgerSetHidden(admin, { reference: delRef, password: 'Aurelia', hide: true });
    // Primary device: sees everything except the deleted one.
    const d = await walletOverview(admin, true);
    const refsShown = d.transactions.filter((t) => t.type === 'in').map((t) => t.reference);
    assert.ok(refsShown.includes(keepRef), 'kept payment still shows');
    assert.ok(!refsShown.includes(delRef), 'deleted payment is gone from the feed');
    assert.ok(!d.transactions.some((t) => t.amount === 700000 && t.type === 'in'), 'no 700 incoming row');
    // in_month must not count the deleted 700.
    assert.equal(d.totals.in_month, 60000, 'received this month = only the kept GHS 600, not the deleted 700');
  } finally {
    globalThis.fetch = realFetch;
    config.payments.moolre.privateKey = '';
  }
});
