// Guest bookings remembered on this device (no account needed).
// Each entry holds the booking reference and its private access key, which the server issued when
// the guest reserved (or after a reference + email lookup). Contact details are remembered to save
// typing next time. Everything stays in this browser's localStorage.
const BOOKINGS_KEY = 'aurelia.bookings.v1';
const GUEST_KEY = 'aurelia.guest.v1';

const read = (k, fallback) => {
  try { return JSON.parse(localStorage.getItem(k)) ?? fallback; } catch { return fallback; }
};
const write = (k, v) => {
  try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or disabled */ }
};

/** All saved bookings, newest first: [{ ref, key, savedAt }] */
export const savedBookings = () => read(BOOKINGS_KEY, []);

export function saveBooking(ref, key) {
  if (!ref || !key) return;
  const list = savedBookings().filter((b) => b.ref !== ref);
  list.unshift({ ref, key, savedAt: Date.now() });
  write(BOOKINGS_KEY, list.slice(0, 50));
}

export const keyFor = (ref) => savedBookings().find((b) => b.ref === ref)?.key || null;

export function forgetBooking(ref) {
  write(BOOKINGS_KEY, savedBookings().filter((b) => b.ref !== ref));
}

export const guestDetails = () => read(GUEST_KEY, {});
export const rememberGuest = ({ guest_name, guest_email, guest_phone }) => write(GUEST_KEY, { guest_name, guest_email, guest_phone });

/**
 * Picks up ?ref=…&key=… from a booking link (emails, confirmation page), saves it on this device
 * and removes the key from the address bar so it isn't shared by accident.
 */
export function captureBookingLink() {
  const url = new URL(location.href);
  const ref = url.searchParams.get('ref');
  const key = url.searchParams.get('key');
  if (ref && key) {
    saveBooking(ref, key);
    url.searchParams.delete('key');
    history.replaceState(null, '', url);
  }
  return ref;
}

/** Shareable private link for a booking (used on the confirmation page). */
export const bookingLink = (ref, key) => `${location.origin}/bookings?ref=${encodeURIComponent(ref)}&key=${encodeURIComponent(key)}`;
