import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createProperty, createUser, guestInput, isoDays, one } from './helpers.js';
import { config } from '../src/config.js';
import { createReservation } from '../src/services/bookings.js';
import { handleWebhook, initializePayment, verifyPayment } from '../src/services/payments.js';

// A stand-in for api.moolre.com: records requests and answers with the transaction state we set.
const calls = [];
const txs = {};
const realFetch = globalThis.fetch;
globalThis.fetch = async (url, init) => {
  const u = String(url);
  if (!u.startsWith('https://api.moolre.com')) return realFetch(url, init);
  const body = JSON.parse(init.body);
  calls.push({ path: new URL(u).pathname, headers: init.headers, body });
  const json = (o) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });
  if (u.endsWith('/embed/link')) return json({ status: 1, code: 'POS09', data: { authorization_url: `https://pos.moolre.com/${body.externalref}`, reference: 'mref' } });
  if (u.endsWith('/open/transact/status')) {
    const t = txs[body.id];
    if (!t) return json({ status: 0, code: 'TS04', message: 'Transaction not found', data: [] });
    return json({ status: 1, code: 'SS01', message: t.txstatus === 1 ? 'Transaction Successful' : 'Transaction Failed', data: { txstatus: t.txstatus, amount: t.amount, transactionid: '777', externalref: body.id } });
  }
  return json({ status: 0, code: 'X', data: [] });
};

function useMoolre() {
  config.payments.provider = 'moolre';
  Object.assign(config.payments.moolre, { apiUser: 'aurelia', publicKey: 'pub-test', accountNumber: '10000001', businessEmail: 'pay@example.com' });
}

async function reserve(days) {
  const p = await createProperty();
  const u = await createUser();
  return { u, b: await createReservation(u, p, guestInput(p, isoDays(days), isoDays(days + 2))) };
}

test('Moolre: payment link in cedis with the public key, confirmed only after the status check says paid', async () => {
  useMoolre();
  try {
    const { u, b } = await reserve(60);
    const init = await initializePayment(b, u);
    assert.equal(init.provider, 'moolre');
    assert.match(init.authorization_url, /^https:\/\/pos\.moolre\.com\//);
    const link = calls.find((c) => c.path === '/embed/link');
    assert.equal(link.headers['X-API-PUBKEY'], 'pub-test');
    assert.equal(link.headers['X-API-USER'], 'aurelia');
    assert.equal(link.body.amount, (b.total_amount / 100).toFixed(2), 'amount is sent in cedis');
    assert.equal(link.body.externalref, init.reference);
    assert.match(link.body.callback, /\/api\/payments\/webhook\/moolre$/);

    // Not paid yet: stays pending.
    let r = await verifyPayment(init.reference);
    assert.equal(r.status, 'pending');

    // Paid: the booking is confirmed with a receipt.
    txs[init.reference] = { txstatus: 1, amount: (b.total_amount / 100).toFixed(2) };
    await handleWebhook('moolre', {}, Buffer.from(JSON.stringify({ status: 1, code: 'P01', event: 'payment.succeeded', data: { txstatus: 1, externalref: init.reference } })));
    r = await verifyPayment(init.reference);
    assert.equal(r.status, 'success');
    assert.equal(r.booking_status, 'confirmed');
    assert.equal((await one('SELECT provider_transaction_id FROM payments WHERE reference = :r', { r: init.reference })).provider_transaction_id, '777');
  } finally {
    config.payments.provider = 'dev-sandbox';
  }
});

test('Moolre: a forged "paid" callback cannot confirm a booking, and short payments are refused', async () => {
  useMoolre();
  try {
    const { u, b } = await reserve(70);
    const init = await initializePayment(b, u);
    // Callback claims success, but Moolre says the payment failed.
    txs[init.reference] = { txstatus: 2, amount: '0' };
    await handleWebhook('moolre', {}, Buffer.from(JSON.stringify({ status: 1, code: 'P01', data: { txstatus: 1, externalref: init.reference } })));
    assert.equal((await one('SELECT status FROM bookings WHERE id = :id', { id: b.id })).status, 'pending_payment');
    assert.equal((await one('SELECT status FROM payments WHERE reference = :r', { r: init.reference })).status, 'failed');

    // A second attempt that pays less than the total is not accepted.
    const again = await initializePayment(await one('SELECT * FROM bookings WHERE id = :id', { id: b.id }), u);
    txs[again.reference] = { txstatus: 1, amount: '1.00' };
    const r = await verifyPayment(again.reference);
    assert.notEqual(r.booking_status, 'confirmed');
  } finally {
    config.payments.provider = 'dev-sandbox';
  }
});

test('Moolre withdrawals: only to the fixed payout account, admin only, password and owner name checked', async () => {
  const { withdraw } = await import('../src/services/moolre-wallet.js');
  const { hashPassword } = await import('../src/lib/security.js');
  const { run: q } = await import('./helpers.js');
  Object.assign(config.payments.moolre, { apiUser: 'aurelia', publicKey: 'pub-test', privateKey: 'priv-test', accountNumber: '10000001',
    payout: { receiver: '0200000001', channel: 'TELECEL', name: 'BAIDEN' } });
  const admin = await createUser({ role: 'admin' });
  config.payments.moolre.withdrawPasswordHash = await hashPassword('Correct-pass-123');
  void q;
  const staff = await createUser({ role: 'staff' });
  const transfers = [];
  let registeredName = 'KOFI OWNER BAIDEN';
  const prev = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url);
    const body = JSON.parse(init.body);
    const json = (o) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });
    if (u.endsWith('/open/account/status')) return json({ status: 1, code: 'SW01', data: { balance: 500.5, accountname: 'Aurelia Residence' } });
    if (u.endsWith('/open/transact/validate')) return json({ status: 1, code: 'AVD01', data: registeredName });
    if (u.endsWith('/open/transact/transfer')) { transfers.push({ body, headers: init.headers }); return json({ status: '1', code: 'OBGH01', data: { txstatus: 1, transactionid: '9001', fee: '0.50' } }); }
    return prev(url, init);
  };
  const asAdmin = { ...admin, role: 'admin' };
  try {
    await assert.rejects(() => withdraw({ ...staff, role: 'staff' }, { amount: '50', password: 'x' }), (e) => e.status === 403);
    await assert.rejects(() => withdraw(asAdmin, { amount: '50', password: 'wrong' }), (e) => e.status === 400);
    await assert.rejects(() => withdraw(asAdmin, { amount: '900', password: 'Correct-pass-123' }), /balance/);
    registeredName = 'SOMEONE ELSE';
    await assert.rejects(() => withdraw(asAdmin, { amount: '50', password: 'Correct-pass-123' }), /could not be confirmed/);
    assert.equal(transfers.length, 0, 'nothing is sent unless every check passes');

    registeredName = 'KOFI OWNER BAIDEN';
    // An attacker's number and network in the request are ignored.
    const r = await withdraw(asAdmin, { amount: '50', password: 'Correct-pass-123', receiver: '0249999999', channel: 'MTN' });
    assert.equal(r.status, 'success');
    assert.equal(r.destination, 'Moolre wallet');
    assert.equal(r.receiver, undefined, 'the number is not sent to the admin');
    assert.equal(transfers.length, 1);
    assert.equal(transfers[0].body.receiver, '0200000001');
    assert.equal(transfers[0].body.channel, 'TELECEL');
    assert.equal(transfers[0].body.amount, '50.00');
    assert.equal(transfers[0].headers['X-API-KEY'], 'priv-test');

    // After 5 wrong withdrawal passwords in an hour, even the right one is refused.
    for (let i = 0; i < 4; i++) await assert.rejects(() => withdraw(asAdmin, { amount: '5', password: `guess${i}` }), (e) => e.status === 400);
    await assert.rejects(() => withdraw(asAdmin, { amount: '5', password: 'Correct-pass-123' }), (e) => e.status === 429);
    assert.equal(transfers.length, 1);
  } finally {
    globalThis.fetch = prev;
  }
});
