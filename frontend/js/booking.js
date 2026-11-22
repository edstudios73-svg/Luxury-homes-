// Checkout (no account needed): guest details → reservation (temporary hold + reference + private
// access key, saved on this device) → payment via the server.
// The browser never marks anything as paid; it only starts payment and later asks the server to verify.
import { api } from './api.js';
import { initPage } from './app.js';
import { emptyState, photoUrl } from './components.js';
import { captureBookingLink, guestDetails, keyFor, rememberGuest, saveBooking } from './guest-bookings.js';
import { printReceipt, receiptActions, receiptHtml } from './receipt.js';
import { $, clearFieldErrors, dateRangeLabel, esc, formData, icon, isIsoDate, money, plural, safeUrl, showFieldErrors, withLoading } from './utils.js';

initPage();

const q = new URLSearchParams(location.search);
const main = $('#checkout-main');
const summary = $('#checkout-summary');
let countdown;

function setStep(step) {
  const order = ['details', 'reserved', 'payment', 'confirmed'];
  document.querySelectorAll('[data-step]').forEach((li) => {
    const i = order.indexOf(li.dataset.step);
    li.toggleAttribute('aria-current', li.dataset.step === step);
    if (li.dataset.step === step) li.setAttribute('aria-current', 'step');
    li.classList.toggle('is-done', i < order.indexOf(step));
    li.querySelector('.steps__dot').innerHTML = i < order.indexOf(step) ? icon('check') : String(i + 1);
  });
}

const dayParts = (iso) => {
  const d = new Date(`${iso}T00:00:00`);
  return {
    day: d.toLocaleDateString('en-GB', { day: '2-digit' }),
    month: d.toLocaleDateString('en-GB', { month: 'short' }).toUpperCase(),
    weekday: d.toLocaleDateString('en-GB', { weekday: 'short' }),
  };
};
const nightsBetween = (a, b) => Math.round((new Date(`${b}T00:00:00`) - new Date(`${a}T00:00:00`)) / 864e5);

/** The "stay pass": photo header, a large date block, a perforated tear line and the price. */
function renderSummary(property, stay, quote) {
  const img = property.cover_image || property.images?.[0];
  const a = dayParts(stay.check_in);
  const b = dayParts(stay.check_out);
  const nights = nightsBetween(stay.check_in, stay.check_out);
  summary.innerHTML = `
    <div class="stay-pass__media">
      ${img ? `<img src="${esc(photoUrl(img.url, { small: true }))}" alt="" decoding="async">` : ''}
      <div class="stay-pass__title">
        <p class="eyebrow">Your stay</p>
        <h2>${esc(property.name)}</h2>
        <p>${icon('pin')} ${esc(property.area)}, ${esc(property.city)}</p>
      </div>
    </div>
    <div class="stay-pass__dates">
      <div><span class="eyebrow">Check-in</span><strong>${a.day}<small>${a.month}</small></strong><span>${a.weekday}${property.check_in_time ? ` · from ${esc(property.check_in_time)}` : ''}</span></div>
      <div class="stay-pass__nights" aria-hidden="true"><i></i><span>${plural(nights, 'night')}</span><i></i></div>
      <div><span class="eyebrow">Check-out</span><strong>${b.day}<small>${b.month}</small></strong><span>${b.weekday}${property.check_out_time ? ` · by ${esc(property.check_out_time)}` : ''}</span></div>
    </div>
    <p class="stay-pass__guests"><span class="stay-pass__who">${icon('users')} ${plural(stay.guests, 'guest')}</span><span>${icon('bolt')} Instant booking</span></p>
    <div class="stay-pass__tear" aria-hidden="true"></div>
    <div class="line-items stay-pass__price">
      <div><span>${esc(quote.basis_label)}</span><span>${money(quote.subtotal)}</span></div>
      ${quote.fees.map((f) => `<div><span>${esc(f.label)}${f.quantity > 1 ? ` × ${f.quantity}` : ''}</span><span>${money(f.amount)}</span></div>`).join('')}
      <div class="total"><span>Total</span><span>${money(quote.total, true)}</span></div>
    </div>
    <p class="stay-pass__foot">${icon('shield')} Secure payment in Ghanaian Cedis · Mobile Money or card</p>`;
}

// ------------------------------------------------------------- New reservation
async function startNew() {
  const guest = guestDetails();
  const slug = q.get('property');
  const stay = { check_in: q.get('check_in'), check_out: q.get('check_out'), guests: Number(q.get('guests')) || 1 };
  if (!slug || !isIsoDate(stay.check_in) || !isIsoDate(stay.check_out)) {
    main.innerHTML = emptyState({ title: 'Choose a residence and dates first', text: 'Open any residence, pick your dates and guests, then tap Reserve.', action: '<a class="btn" href="/residences">Browse residences</a>' });
    summary.hidden = true;
    return;
  }
  let property;
  let quote;
  try {
    ({ property } = await api.get(`/properties/${encodeURIComponent(slug)}`));
    quote = await api.post(`/properties/${encodeURIComponent(slug)}/quote`, stay);
  } catch (err) {
    main.innerHTML = emptyState({ title: 'These dates cannot be booked', text: err.message, action: `<a class="btn" href="/properties/${esc(slug)}">Choose other dates</a>` });
    summary.hidden = true;
    return;
  }
  renderSummary(property, stay, quote);

  main.innerHTML = `
    <header class="checkout-head">
      <p class="eyebrow">Step 1 of 3 · No account needed</p>
      <h1>Who's checking in?</h1>
      <p class="muted">We use these details for your confirmation and check-in, nothing else.</p>
    </header>
    <form class="form-grid checkout-form glass" id="guest-form" novalidate>
      <div class="field"><label for="guest_name">Full name</label><input class="input" id="guest_name" name="guest_name" autocomplete="name" required maxlength="120" value="${esc(guest.guest_name || '')}"></div>
      <div class="form-row form-row--2">
        <div class="field"><label for="guest_email">Email</label><input class="input" id="guest_email" name="guest_email" type="email" autocomplete="email" required value="${esc(guest.guest_email || '')}"></div>
        <div class="field"><label for="guest_phone">Phone number</label><input class="input" id="guest_phone" name="guest_phone" type="tel" autocomplete="tel" required placeholder="+233 20 000 0000" value="${esc(guest.guest_phone || '')}"></div>
      </div>
      <div class="field"><label for="special_requests">Special requests <span class="muted">(optional)</span></label><textarea class="textarea" id="special_requests" name="special_requests" maxlength="1000" placeholder="Arrival time, accessibility needs, anything we should know"></textarea></div>
      <div class="field">
        <label class="check"><input type="checkbox" name="accept_policies" required> <span>I agree to the <a class="link" href="/terms" target="_blank">terms and conditions</a>, the house rules and the <a class="link" href="/cancellation-policy" target="_blank">cancellation policy</a>.</span></label>
      </div>
      <div id="form-message" aria-live="assertive"></div>
      <button class="btn btn--lg btn--block" type="submit" id="reserve-submit">Reserve and continue ${icon('arrow-right')}</button>
      <ul class="trust-row" role="list">
        <li>${icon('shield')} Secure checkout</li>
        <li>${icon('clock')} Dates held while you pay</li>
        <li>${icon('card')} Mobile Money or card</li>
      </ul>
    </form>`;

  const form = $('#guest-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    clearFieldErrors(form);
    $('#form-message').innerHTML = '';
    const data = formData(form);
    if (!form.accept_policies.checked) {
      showFieldErrors(form, { accept_policies: 'Please accept the terms and cancellation policy to continue.' });
      return;
    }
    withLoading($('#reserve-submit'), async () => {
      try {
        const { booking, key } = await api.post('/bookings', {
          property: slug, check_in: stay.check_in, check_out: stay.check_out, guests: stay.guests,
          guest_name: data.guest_name, guest_email: data.guest_email, guest_phone: data.guest_phone,
          special_requests: data.special_requests, accept_policies: true,
        });
        saveBooking(booking.reference, key);
        rememberGuest(data);
        history.replaceState(null, '', `/booking?ref=${encodeURIComponent(booking.reference)}`);
        renderReserved(booking, key);
      } catch (err) {
        if (err.details) showFieldErrors(form, err.details);
        $('#form-message').innerHTML = `<p class="form-message form-message--error">${esc(err.message)}</p>`;
      }
    });
  });
}

// ------------------------------------------------------------- Reservation acknowledgement + payment
function renderReserved(booking, key) {
  setStep(booking.status === 'confirmed' ? 'confirmed' : 'reserved');
  const p = booking.property;
  renderSummary(p, booking, booking.price_breakdown);
  if (booking.status === 'confirmed' || booking.status === 'completed') {
    location.replace(`/confirmation?ref=${encodeURIComponent(booking.reference)}`);
    return;
  }
  if (!booking.can_pay) {
    main.innerHTML = emptyState({
      title: booking.status === 'expired' ? 'This reservation has expired' : `This reservation is ${booking.status_label.toLowerCase()}`,
      text: 'The payment deadline passed or the reservation was cancelled, so the dates were released. You can make a new reservation if they are still free.',
      action: `<a class="btn" href="/properties/${esc(p.slug)}">Check availability again</a>`,
    });
    return;
  }
  main.innerHTML = `
    <header class="checkout-head">
      <p class="eyebrow">Step 2 of 3 · Dates held</p>
      <h1>Your dates are held.</h1>
      <p class="muted">Complete payment to confirm ${esc(p.name)}. We release the dates automatically if the timer runs out.</p>
    </header>
    <div class="glass checkout-form reserved-card">
      <div class="hold-ring" role="timer" aria-label="Time left to pay">
        <svg viewBox="0 0 120 120" aria-hidden="true"><circle class="hold-ring__track" cx="60" cy="60" r="54"/><circle class="hold-ring__bar" id="hold-bar" cx="60" cy="60" r="54" pathLength="100"/></svg>
        <div><strong id="hold-left">--:--</strong><span>to pay</span></div>
      </div>
      <div class="ref-stub"><span class="eyebrow">Booking reference</span><strong>${esc(booking.reference)}</strong></div>
      <dl class="kv">
        <dt>Status</dt><dd>${esc(booking.status_label)}</dd>
        <dt>Dates</dt><dd>${dateRangeLabel(booking.check_in, booking.check_out)}</dd>
        <dt>Amount due</dt><dd><strong>${money(booking.total_amount, true)}</strong></dd>
      </dl>
      <div id="pay-message" aria-live="assertive"></div>
      <button class="btn btn--lg btn--block" type="button" id="pay-btn">${icon('card')} Continue to payment · ${money(booking.total_amount)}</button>
      <p class="small muted">Pay securely by Mobile Money or card. Your booking confirmation and receipt appear as soon as the payment goes through.</p>
      <p class="small muted">This booking is saved on this device under <a class="link" href="/bookings">Bookings</a>. Keep your reference: with your email it opens the booking on any device.</p>
    </div>`;
  // The guest gets a receipt straight away, marked "Pending payment" until the payment is verified.
  main.insertAdjacentHTML('beforeend', `<section class="receipt-block" aria-labelledby="rc-title">
    <header><div><p class="eyebrow">Your receipt</p><h2 id="rc-title">Saved for your records</h2></div></header>
    ${receiptHtml({
      status: 'pending', bookingReference: booking.reference, issuedAt: booking.created_at, guestName: booking.guest_name,
      guests: booking.guests, property: p, checkIn: booking.check_in, checkOut: booking.check_out, nights: booking.nights,
      total: booking.total_amount, paid: booking.amount_paid, breakdown: booking.price_breakdown,
    })}
    ${receiptActions()}
  </section>`);
  main.querySelector('[data-print-receipt]').addEventListener('click', printReceipt);
  startCountdown(new Date(booking.payment_deadline), new Date(booking.created_at));
  $('#pay-btn').addEventListener('click', (e) => withLoading(e.currentTarget, async () => {
    $('#pay-message').innerHTML = '';
    try {
      setStep('payment');
      const res = await api.post('/payments/sessions', { booking_reference: booking.reference, key });
      location.href = res.url;
      await new Promise(() => {}); // keep the button busy while navigating
    } catch (err) {
      setStep('reserved');
      $('#pay-message').innerHTML = `<p class="form-message form-message--error">${esc(err.message)}</p>`;
    }
  }));
}

function startCountdown(deadline, start) {
  clearInterval(countdown);
  const el = $('#hold-left');
  const bar = $('#hold-bar');
  const total = Math.max(60_000, deadline - start);
  const tick = () => {
    const ms = deadline - Date.now();
    bar?.style.setProperty('stroke-dashoffset', String(100 - Math.max(0, Math.min(100, (ms / total) * 100))));
    bar?.classList.toggle('is-low', ms < 5 * 60_000);
    if (ms <= 0) {
      clearInterval(countdown);
      el.textContent = '0:00';
      $('#pay-btn')?.setAttribute('disabled', '');
      $('#pay-message').innerHTML = '<p class="form-message form-message--error">The payment deadline has passed and these dates have been released.</p>';
      return;
    }
    const h = Math.floor(ms / 3_600_000);
    const m = Math.floor((ms % 3_600_000) / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    el.textContent = h ? `${h}h ${String(m).padStart(2, '0')}m` : `${m}:${String(s).padStart(2, '0')}`;
    el.classList.toggle('is-long', h > 0);
  };
  tick();
  countdown = setInterval(tick, 1000);
}

async function resume(ref) {
  const key = keyFor(ref);
  try {
    if (!key) throw new Error('This booking is not saved on this device. Open it from Bookings with your reference and email.');
    const { booking } = await api.get(`/bookings/${encodeURIComponent(ref)}?key=${encodeURIComponent(key)}`);
    renderReserved(booking, key);
  } catch (err) {
    main.innerHTML = emptyState({ title: 'Booking not found', text: err.message, action: '<a class="btn" href="/bookings">Go to Bookings</a>' });
    summary.hidden = true;
  }
}

const ref = captureBookingLink() || q.get('ref');
if (ref) resume(ref);
else startNew();
