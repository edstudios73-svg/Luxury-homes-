import { all, one, run } from '../db/index.js';
import { todayIso } from '../lib/dates.js';

export async function getSetting(key, fallback = null) {
  const row = await one('SELECT value FROM settings WHERE key = :key', { key });
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return fallback; }
}

export async function getAllSettings() {
  const out = {};
  for (const r of await all('SELECT key, value FROM settings')) {
    try { out[r.key] = JSON.parse(r.value); } catch { /* skip corrupt row */ }
  }
  return out;
}

export async function setSetting(key, value, userId) {
  await run(
    `INSERT INTO settings (key, value, updated_by, updated_at) VALUES (:key, :value, :u, now())
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    { key, value: JSON.stringify(value), u: userId ?? null },
  );
}

/**
 * Earliest check-in date guests may choose. The owner can open earlier dates (even days already
 * passed) with the earliest_bookable_date setting; otherwise it is today.
 */
export async function earliestCheckInDate(now = new Date()) {
  const today = todayIso(now);
  const s = await getSetting('earliest_bookable_date', null);
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) && s < today ? s : today;
}

/** Last check-in date guests may choose (booking_window_end setting), or null for no limit. */
export async function lastCheckInDate() {
  const s = await getSetting('booking_window_end', null);
  return typeof s === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(s) ? s : null;
}

/** Settings that are safe to expose publicly. */
export async function publicSettings() {
  const s = await getAllSettings();
  return {
    company_name: s.company_name,
    contact_email: s.contact_email,
    contact_phone: s.contact_phone,
    whatsapp_number: s.whatsapp_number,
    office_address: s.office_address,
    office_hours: s.office_hours,
    social_links: s.social_links,
    faqs: s.faqs,
    payment_hold_minutes: s.payment_hold_minutes,
    free_cancellation_hours: s.free_cancellation_hours,
    late_cancellation_refund_percent: s.late_cancellation_refund_percent,
  };
}
