// Staff notifications on phones and computers (Web Push). Each admin device subscribes in
// Settings → Notifications and chooses topics: orders (new paid bookings), payments (Paystack
// payments received) and payouts (Paystack paying the balance into the bank or MoMo account).
import webpush from 'web-push';
import { config } from '../config.js';
import { all, one, run } from '../db/index.js';
import { getSetting } from './settings.js';

export const TOPICS = ['orders', 'payments', 'payouts'];

let ready = false;
function setup() {
  if (ready) return true;
  if (!config.push.publicKey || !config.push.privateKey) return false;
  webpush.setVapidDetails(config.push.subject, config.push.publicKey, config.push.privateKey);
  ready = true;
  return true;
}

export const pushConfigured = () => Boolean(config.push.publicKey && config.push.privateKey);

/** Sends a notification to every device subscribed to the topic. Never throws. */
export async function notifyStaff(topic, { title, body, url = '/admin', tag }) {
  try {
    if (!setup()) return 0;
    const primary = await getSetting('primary_device', null);
    // When the owner has chosen one device, only that device is notified.
    const subs = primary
      ? await all('SELECT * FROM push_subscriptions WHERE :topic = ANY(topics) AND device_id = :d', { topic, d: primary })
      : await all('SELECT * FROM push_subscriptions WHERE :topic = ANY(topics)', { topic });
    const payload = JSON.stringify({ title, body, url, tag: tag || topic });
    let sent = 0;
    await Promise.all(subs.map(async (s) => {
      try {
        await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, payload, { TTL: 24 * 3600, timeout: 8000 });
        sent += 1;
      } catch (err) {
        // The browser unsubscribed or the subscription expired: forget it.
        if (err.statusCode === 404 || err.statusCode === 410) await run('DELETE FROM push_subscriptions WHERE id = :id', { id: s.id }).catch(() => {});
        else console.error('[push] send failed:', err.statusCode || '', err.message);
      }
    }));
    return sent;
  } catch (err) {
    console.error('[push] notify failed:', err.message);
    return 0;
  }
}

export async function saveSubscription(userId, sub, topics, deviceId = null) {
  const clean = TOPICS.filter((t) => topics.includes(t));
  await run(
    `INSERT INTO push_subscriptions (user_id, endpoint, p256dh, auth, topics, user_agent, device_id)
     VALUES (:u, :endpoint, :p256dh, :auth, :topics, :ua, :dev)
     ON CONFLICT (endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth,
       topics = excluded.topics, user_agent = excluded.user_agent, device_id = excluded.device_id, updated_at = now()`,
    { u: userId, endpoint: sub.endpoint, p256dh: sub.keys.p256dh, auth: sub.keys.auth, topics: clean, ua: sub.userAgent || '', dev: deviceId },
  );
  return clean;
}

export async function subscriptionFor(endpoint) {
  return await one('SELECT topics, created_at FROM push_subscriptions WHERE endpoint = :e', { e: endpoint });
}

export async function removeSubscription(endpoint) {
  await run('DELETE FROM push_subscriptions WHERE endpoint = :e', { e: endpoint });
}

/** A test notification to one device. */
export async function sendTest(endpoint) {
  if (!setup()) throw new Error('Notifications are not set up on the server.');
  const s = await one('SELECT * FROM push_subscriptions WHERE endpoint = :e', { e: endpoint });
  if (!s) throw new Error('This device is not subscribed.');
  await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } },
    JSON.stringify({ title: 'Aurelia notifications are on', body: 'You will be notified about new bookings and payments.', url: '/admin', tag: 'test' }),
    { TTL: 600, timeout: 8000 });
}

/** Make one device the only one that receives push: drop every other device's subscription. */
export async function keepOnlyDevice(deviceId) {
  if (!deviceId) return 0;
  const r = await run('DELETE FROM push_subscriptions WHERE device_id IS DISTINCT FROM :d', { d: deviceId });
  return r.changes || 0;
}
