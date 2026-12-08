import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createUser } from './helpers.js';
import { config } from '../src/config.js';
import { walletOverview, moolreFeed } from '../src/services/moolre-wallet.js';
import { hashPassword } from '../src/lib/security.js';

test('failed Moolre transactions never show in the admin feed', async () => {
  Object.assign(config.payments.moolre, { apiUser: 'u', publicKey: 'pub', privateKey: 'priv', accountNumber: '100', withdrawPasswordHash: await hashPassword('Aurelia') });
  const admin = { ...(await createUser({ role: 'admin' })), role: 'admin' };
  const ts = new Date().toISOString().replace('T', ' ').slice(0, 19);
  const realFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const u = String(url); if (!u.startsWith('https://api.moolre.com')) return realFetch(url, init);
    const j = (o) => new Response(JSON.stringify(o), { headers: { 'content-type': 'application/json' } });
    const b = JSON.parse(init.body);
    if (u.endsWith('/open/account/status') && b.type === 1) return j({ status: 1, code: 'SW01', data: { balance: 600, accountname: 'Aurelia Residence' } });
    if (u.endsWith('/open/account/status') && b.type === 2) return j({ status: 1, code: 'ST08', data: { transactions: [
      { txstatus: 1, txtype: 1, amount: '500.00', transactionid: 'OK1', externalref: 'AR-OK-1', ts },
      { txstatus: 2, txtype: 2, amount: '600.00', transactionid: 'FAIL1', externalref: '0', ts },      // failed settlement
      { txstatus: 2, txtype: 2, amount: '600.00', transactionid: 'FAIL2', externalref: '0', ts },
    ] } });
    return j({ status: 0 });
  };
  try {
    const d = await walletOverview(admin, true);
    const ids = d.transactions.map((t) => t.id);
    assert.ok(ids.includes('OK1'), 'successful payment shows');
    assert.ok(!ids.includes('FAIL1') && !ids.includes('FAIL2'), 'failed settlements are hidden');
    assert.ok(!d.transactions.some((t) => t.status === 'failed'), 'no failed row anywhere');
    const feed = await moolreFeed(admin, 'Aurelia');
    assert.ok(!feed.items.some((x) => x.id === 'FAIL1' || x.id === 'FAIL2'), 'owner feed also hides failed');
  } finally { globalThis.fetch = realFetch; config.payments.moolre.privateKey = ''; }
});
