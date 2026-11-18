// Booking confirmation. Only shows "confirmed" when the server says the booking is confirmed.
import { api } from './api.js';
import { initPage, requireLogin } from './app.js';
import { statusBadge } from './components.js';
import { $, esc, formatWeekday, icon, money, plural } from './utils.js';

initPage();

async function load() {
  await requireLogin();
  const ref = new URLSearchParams(location.search).get('ref');
  const card = $('#confirmation-card');
  if (!ref) {
    card.innerHTML = '<h1>No booking selected</h1><div class="button-row"><a class="btn" href="/dashboard">My bookings</a></div>';
    return;
  }
  try {
    const { booking: b } = await api.get(`/bookings/${encodeURIComponent(ref)}`);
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
      <div class="button-row">
        ${!confirmed && b.can_pay ? `<a class="btn" href="/booking?ref=${encodeURIComponent(b.reference)}">Complete payment</a>` : ''}
        <a class="btn ${confirmed ? '' : 'btn--outline'}" href="/dashboard?booking=${encodeURIComponent(b.reference)}">Manage booking</a>
        <button class="btn btn--outline" type="button" id="print-btn">Print</button>
      </div>`;
    $('#print-btn').addEventListener('click', () => window.print());
  } catch (err) {
    card.innerHTML = `<h1>Booking not found</h1><p class="muted">${esc(err.message)}</p><div class="button-row"><a class="btn" href="/dashboard">My bookings</a></div>`;
  }
}
load();
