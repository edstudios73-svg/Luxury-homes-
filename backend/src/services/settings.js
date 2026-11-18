import { all, one, run } from '../db/index.js';

export function getSetting(key, fallback = null) {
  const row = one('SELECT value FROM settings WHERE key = :key', { key });
  if (!row) return fallback;
  try { return JSON.parse(row.value); } catch { return fallback; }
}

export function getAllSettings() {
  const out = {};
  for (const r of all('SELECT key, value FROM settings')) {
    try { out[r.key] = JSON.parse(r.value); } catch { /* skip corrupt row */ }
  }
  return out;
}

export function setSetting(key, value, userId) {
  run(
    `INSERT INTO settings (key, value, updated_by, updated_at) VALUES (:key, :value, :u, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at`,
    { key, value: JSON.stringify(value), u: userId ?? null },
  );
}

/** Settings that are safe to expose publicly. */
export function publicSettings() {
  const s = getAllSettings();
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
