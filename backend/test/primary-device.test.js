import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createUser, run, all } from './helpers.js';
import { saveSubscription, keepOnlyDevice } from '../src/services/push.js';
import { setSetting, getSetting } from '../src/services/settings.js';

const sub = (id) => ({ endpoint: `https://push.example/${id}`, keys: { p256dh: 'p'.repeat(20), auth: 'a'.repeat(16) } });

test('primary device: keepOnlyDevice removes every other device subscription', async () => {
  const u = await createUser({ role: 'admin' });
  await saveSubscription(u.id, sub('a'), ['orders'], 'device-A');
  await saveSubscription(u.id, sub('b'), ['orders'], 'device-B');
  await saveSubscription(u.id, sub('c'), ['orders'], 'device-C');
  assert.equal((await all('SELECT 1 FROM push_subscriptions')).length, 3);
  const removed = await keepOnlyDevice('device-A');
  assert.equal(removed, 2);
  const left = await all('SELECT device_id FROM push_subscriptions');
  assert.deepEqual(left.map((r) => r.device_id), ['device-A']);
});

test('primary device setting stores and clears', async () => {
  const u = await createUser({ role: 'admin' });
  await setSetting('primary_device', 'device-A', u.id);
  assert.equal(await getSetting('primary_device', null), 'device-A');
  await setSetting('primary_device', null, u.id);
  assert.equal(await getSetting('primary_device', null), null);
});
