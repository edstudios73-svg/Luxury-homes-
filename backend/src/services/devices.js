// Tracks the devices that sign in to the admin, so the owner can see them and which one is primary.
import { all, run } from '../db/index.js';
import { getSetting } from './settings.js';

// A short, friendly label from the browser's user-agent.
export function deviceLabel(ua = '') {
  const s = String(ua);
  const os = /iPhone/.test(s) ? 'iPhone' : /iPad/.test(s) ? 'iPad' : /Android/.test(s) ? 'Android phone'
    : /Windows/.test(s) ? 'Windows PC' : /Macintosh|Mac OS/.test(s) ? 'Mac' : /Linux/.test(s) ? 'Linux' : 'Device';
  const br = /Edg\//.test(s) ? 'Edge' : /OPR\/|Opera/.test(s) ? 'Opera' : /SamsungBrowser/.test(s) ? 'Samsung Internet'
    : /Chrome\//.test(s) ? 'Chrome' : /Firefox\//.test(s) ? 'Firefox' : /Safari\//.test(s) ? 'Safari' : '';
  return br ? `${os} · ${br}` : os;
}

/** Note that this device is active now (cheap upsert). Safe to call on every admin landing. */
export async function touchDevice(ctx) {
  const id = String(ctx.req.headers['x-device'] || '').slice(0, 80);
  if (!id || id.length < 8) return;
  await run(
    `INSERT INTO admin_devices (device_id, user_id, user_name, user_agent, last_seen)
     VALUES (:id, :u, :name, :ua, now())
     ON CONFLICT (device_id) DO UPDATE SET user_id = excluded.user_id, user_name = excluded.user_name,
       user_agent = COALESCE(NULLIF(excluded.user_agent, ''), admin_devices.user_agent), last_seen = now()`,
    { id, u: ctx.user?.id ?? null, name: ctx.user?.full_name || '', ua: String(ctx.req.headers['user-agent'] || '').slice(0, 300) },
  ).catch(() => {});
}

/** The device list for the owner: primary first, then the rest by most recently active. */
export async function listDevices(ctx) {
  const primary = await getSetting('primary_device', null);
  const me = String(ctx.req.headers['x-device'] || '');
  const rows = await all('SELECT * FROM admin_devices ORDER BY last_seen DESC');
  const notified = new Set((await all('SELECT device_id FROM push_subscriptions WHERE device_id IS NOT NULL')).map((r) => r.device_id));
  const items = rows.map((r) => ({
    device_id: r.device_id,
    label: deviceLabel(r.user_agent), user: r.user_name || '', last_seen: r.last_seen, first_seen: r.first_seen,
    is_primary: Boolean(primary) && r.device_id === primary,
    is_this_device: r.device_id === me,
    notifications_on: notified.has(r.device_id),
  }));
  items.sort((a, b) => (b.is_primary - a.is_primary) || (new Date(b.last_seen) - new Date(a.last_seen)));
  return {
    primary_set: Boolean(primary),
    total: items.length,
    primary_count: items.filter((x) => x.is_primary).length,
    secondary_count: items.filter((x) => !x.is_primary).length,
    items,
  };
}

/** Remove a device record and its push subscription (owner only). */
export async function forgetDevice(deviceId) {
  const id = String(deviceId || '');
  await run('DELETE FROM push_subscriptions WHERE device_id = :id', { id }).catch(() => {});
  await run('DELETE FROM admin_devices WHERE device_id = :id', { id }).catch(() => {});
  // If it was the primary device, clear that setting too.
  const primary = await getSetting('primary_device', null);
  if (primary === id) await run("DELETE FROM settings WHERE key = 'primary_device'").catch(() => {});
  return { forgotten: id };
}
