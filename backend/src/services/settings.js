import { all, one, run } from '../db/index.js';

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
