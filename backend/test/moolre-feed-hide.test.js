import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProperty, createUser, guestInput, isoDays, run } from './helpers.js';
import { config } from '../src/config.js';
import { createReservation, confirmBooking } from '../src/services/bookings.js';
import { hashPassword } from '../src/lib/security.js';
import { walletOverview, moolreFeed, moolreSetHidden } from '../src/services/moolre-wallet.js';

test('owner can delete the exact Moolre feed row (received), and it leaves the feed and totals', async () => {
  Object.assign(config.payments.moolre, { apiUser: 'u', publicKey: 'pub', privateKey: 'priv', accountNumber: '100', withdrawPasswordHash: await hashPassword('Aurelia') });
  const admin = { ...(await createUser({ role: 'admin' })), role: 'admin' };
  const mk = async (days, amount, tag) => {
    const p = await createProperty(); const u = await createUser();
    const b = await createReservation(u, p, guestInput(p, isoDays(days), isoDays(days + 2)));
    const ref = `AR-${tag}-${Math.random().toString(36).slice(2, 7)}`;
    await run(`INSERT INTO payments (booking_id, provider, reference, amount, currency, channel, status, verified_at, receipt_number)
               VALUES (:b,'moolre',:r,:a,'GHS','mobile_money','success', now(), :rc)`, { b: b.id, r: ref, a: amount, rc: `RCT-${tag}` });
    await confirmBooking(b.id); return ref;
  };
  const ref = await mk(10, 70000, 'DEL'); // GHS 700
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url); if (!u.startsWith('https://api.moolre.com')) return realFetch(url, init);
    const j = (o) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });
    const b = JSON.parse(init.body);
    if (u.endsWith('/open/account/status') && b.type === 1) return j({ status: 1, code: 'SW01', data: { balance: 0, accountname: 'Aurelia Residence' } });
    if (u.endsWith('/open/account/status') && b.type === 2) return j({ status: 1, code: 'ST08', data: { transactions: [
      { txstatus: 1, txtype: 1, amount: '700.00', value: '700.00', transactionid: 'TX-700', externalref: ref, ts },
    ] } });
    return j({ status: 0 });
  };
  try {
    // The owner feed lists the row with its Moolre transaction id.
    const feed = await moolreFeed(admin, 'Aurelia');
    const r = feed.items.find((x) => x.id === 'TX-700');
    assert.ok(r && !r.hidden, 'row is present and not hidden');
    // Delete that exact row.
    await moolreSetHidden(admin, { transaction_id: 'TX-700', reference: ref, kind: 'in', amount: 70000, hide: true, password: 'Aurelia' });
    const overview = await walletOverview(admin, true);
    assert.ok(!overview.transactions.some((t) => t.id === 'TX-700'), 'deleted row is gone from money in and out');
    assert.equal(overview.totals.in_month, 0, 'received this month no longer counts it');
    // Restore.
    await moolreSetHidden(admin, { transaction_id: 'TX-700', reference: ref, kind: 'in', amount: 70000, hide: false, password: 'Aurelia' });
    const back = await walletOverview(admin, true);
    assert.ok(back.transactions.some((t) => t.id === 'TX-700'), 'restored row shows again');
  } finally { globalThis.fetch = realFetch; config.payments.moolre.privateKey = ''; }
});
