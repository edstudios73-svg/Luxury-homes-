// Payment return page (gateway callback) and the development sandbox checkout.
import { api } from './api.js';
import { initPage } from './app.js';
import { $, esc, icon, money, withLoading } from './utils.js';

initPage();
const q = new URLSearchParams(location.search);
// Paystack appends ?reference=..., Flutterwave ?tx_ref=...; we also send ?reference= ourselves.
const reference = q.get('reference') || q.get('tx_ref') || q.get('trxref');

async function callback() {
  const card = $('#status-card');
  if (!reference) {
    card.innerHTML = `<h1>No payment to confirm</h1><p class="muted">Open your bookings to see the status of your reservations.</p><div class="button-row"><a class="btn" href="/bookings">Bookings</a></div>`;
    return;
  }
  // The gateway may still be processing (e.g. Mobile Money approval), so poll the server for a short while.
  for (let attempt = 0; attempt < 12; attempt++) {
    let result;
    try {
      result = await api.post('/payments/verify', { reference });
    } catch (err) {
      if (attempt === 11 || err.status === 404) return showError(err.message, null);
      await wait(3000);
      continue;
    }
    if (result.booking_status === 'confirmed' || result.booking_status === 'completed') {
      location.replace(result.documents_reference
        ? `/checkout/${encodeURIComponent(result.documents_reference)}`
        : `/confirmation?ref=${encodeURIComponent(result.booking_reference)}`);
      return;
    }
    if (result.status === 'success') {
      // Paid, but the dates could not be confirmed (e.g. hold expired and the dates were taken).
      return showError('Your payment was received, but the reservation had expired and the dates are no longer available. A full refund has been requested automatically and our team will process it.', result.booking_reference);
    }
    if (['failed', 'abandoned'].includes(result.status)) {
      return showError('The payment was not completed. No money was taken for this attempt. You can try again while your reservation is still held.', result.booking_reference, true);
    }
    await wait(3000);
  }
  showError('Your payment is still being processed by the provider. We will confirm your booking automatically once it is verified, and you will see the update under Bookings.', null);
}

function showError(message, bookingRef, canRetry = false) {
  $('#status-card').innerHTML = `
    <div class="status-icon status-icon--error">${icon('alert')}</div>
    <h1>Payment not confirmed</h1>
    <p class="muted">${esc(message)}</p>
    <div class="button-row">
      ${canRetry && bookingRef ? `<a class="btn" href="/booking?ref=${encodeURIComponent(bookingRef)}">Try payment again</a>` : ''}
      <a class="btn btn--outline" href="/bookings${bookingRef ? `?ref=${encodeURIComponent(bookingRef)}` : ''}">Bookings</a>
    </div>`;
}

const wait = (ms) => new Promise((r) => setTimeout(r, ms));

async function sandbox() {
  const body = $('#sandbox-body');
  try {
    const tx = await api.get(`/payments/sandbox/${encodeURIComponent(reference)}`);
    body.innerHTML = `
      <dl class="kv" style="margin-bottom:var(--space-5)"><dt>Booking</dt><dd>${esc(tx.booking_reference)}</dd><dt>Property</dt><dd>${esc(tx.property_name)}</dd><dt>Amount</dt><dd>${money(tx.amount, true)}</dd></dl>
      <p class="muted" style="margin-bottom:var(--space-5)">Choose the outcome the payment provider should report. The server still verifies the result before confirming anything.</p>
      <div class="button-row"><button class="btn" type="button" data-outcome="success">Simulate successful payment</button><button class="btn btn--danger" type="button" data-outcome="failed">Simulate failed payment</button></div>`;
    body.addEventListener('click', (e) => {
      const b = e.target.closest('[data-outcome]');
      if (!b) return;
      withLoading(b, async () => {
        await api.post(`/payments/sandbox/${encodeURIComponent(reference)}`, { outcome: b.dataset.outcome });
        location.href = `/payment-callback?reference=${encodeURIComponent(reference)}`;
      });
    });
  } catch (err) {
    body.innerHTML = `<p class="form-message form-message--error">${esc(err.message)}</p>`;
  }
}

if (location.pathname === '/payment-sandbox') sandbox();
else callback();
