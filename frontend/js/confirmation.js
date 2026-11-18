// Booking confirmation. Only shows "confirmed" when the server says the booking is confirmed.
import { api } from './api.js';
import { initPage } from './app.js';
import { statusBadge, toast } from './components.js';
import { bookingLink, captureBookingLink, keyFor } from './guest-bookings.js';
import { $, esc, formatWeekday, icon, money, plural } from './utils.js';

initPage();

async function load() {
  const ref = captureBookingLink() || new URLSearchParams(location.search).get('ref');
  const key = ref && keyFor(ref);
  const card = $('#confirmation-card');
  if (!ref) {
    card.innerHTML = '<h1>No booking selected</h1><div class="button-row"><a class="btn" href="/bookings">Bookings</a></div>';
    return;
  }
  try {
    if (!key) throw new Error('This booking is not saved on this device. Open Bookings and find it with your reference and email.');
    const { booking: b } = await api.get(`/bookings/${encodeURIComponent(ref)}?key=${encodeURIComponent(key)}`);
    const confirmed = b.status === 'confirmed' || b.status === 'completed';
    card.innerHTML = `
      <div class="status-icon ${confirmed ? 'status-icon--success' : ''}">${icon(confirmed ? 'check' : 'clock')}</div>
      <div>
        <h1>${confirmed ? 'Your booking is confirmed' : 'Your booking is not confirmed yet'}</h1>
        <p class="muted" style="margin-top:var(--space-2)">${confirmed
          ? `We have verified your payment. A confirmation has been sent to ${esc(b.guest_email)}.`
          : `Current status: ${esc(b.status_label)}. ${b.can_pay ? 'Complete payment to confirm it.' : ''}`}</p>
      </div>
      <dl class="kv">
        <dt>Booking reference</dt><dd class="ref-code">${esc(b.reference)}</dd>
        <dt>Status</dt><dd>${statusBadge(b.status, b.status_label)}</dd>
        <dt>Property</dt><dd>${esc(b.property.name)}</dd>
        <dt>Location</dt><dd>${esc(b.property.area)}, ${esc(b.property.city)}</dd>
        ${b.property.address_line ? `<dt>Address</dt><dd>${esc(b.property.address_line)}</dd>` : ''}
        <dt>Check-in</dt><dd>${formatWeekday(b.check_in)}, from ${esc(b.property.check_in_time)}</dd>
        <dt>Check-out</dt><dd>${formatWeekday(b.check_out)}, by ${esc(b.property.check_out_time)}</dd>
        <dt>Guests</dt><dd>${plural(b.guests, 'guest')}</dd>
        <dt>Amount paid</dt><dd><strong>${money(b.amount_paid, true)}</strong></dd>
        <dt>Payment</dt><dd>${esc(b.payment_status)}</dd>
      </dl>
      <div class="private-link">
        <p class="small muted">Your private booking link. Anyone with it can view and manage this booking, so keep it to yourself.</p>
        <div class="private-link__row"><input class="input" id="private-link" readonly value="${esc(bookingLink(b.reference, key))}" aria-label="Private booking link"><button class="btn btn--outline btn--sm" type="button" id="copy-link">Copy</button></div>
      </div>
      <div class="button-row">
        ${!confirmed && b.can_pay ? `<a class="btn" href="/booking?ref=${encodeURIComponent(b.reference)}">Complete payment</a>` : ''}
        <a class="btn ${confirmed ? '' : 'btn--outline'}" href="/bookings?ref=${encodeURIComponent(b.reference)}">Manage booking</a>
        <button class="btn btn--outline" type="button" id="print-btn">Print</button>
      </div>`;
    $('#print-btn').addEventListener('click', () => window.print());
    $('#copy-link').addEventListener('click', async () => {
      try { await navigator.clipboard.writeText($('#private-link').value); toast('Link copied', 'success'); }
      catch { $('#private-link').select(); }
    });
  } catch (err) {
    card.innerHTML = `<h1>Booking not found</h1><p class="muted">${esc(err.message)}</p><div class="button-row"><a class="btn" href="/bookings">Bookings</a></div>`;
  }
}
load();
