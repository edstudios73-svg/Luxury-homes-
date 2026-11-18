// Checkout: guest details → reservation (temporary hold + reference) → payment via the server.
// The browser never marks anything as paid; it only starts payment and later asks the server to verify.
import { api } from './api.js';
import { initPage, requireLogin } from './app.js';
import { emptyState, toast } from './components.js';
import { $, clearFieldErrors, dateRangeLabel, esc, formatWeekday, formData, icon, isIsoDate, money, plural, safeUrl, showFieldErrors, withLoading } from './utils.js';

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
  });
}

function renderSummary(property, stay, quote) {
  const img = property.cover_image || property.images?.[0];
  summary.innerHTML = `
    <div class="summary-property">
      ${img ? `<img src="${esc(safeUrl(img.url))}" alt="">` : '<span></span>'}
      <div><h3>${esc(property.name)}</h3><p class="small muted">${esc(property.area)}, ${esc(property.city)}</p>
      ${property.is_demo ? '<p class="small" style="color:var(--warning)">Demo listing</p>' : ''}</div>
    </div>
    <dl class="kv">
      <dt>Check-in</dt><dd>${formatWeekday(stay.check_in)}${property.check_in_time ? `, from ${esc(property.check_in_time)}` : ''}</dd>
      <dt>Check-out</dt><dd>${formatWeekday(stay.check_out)}${property.check_out_time ? `, by ${esc(property.check_out_time)}` : ''}</dd>
      <dt>Guests</dt><dd>${plural(stay.guests, 'guest')}</dd>
    </dl>
    <div class="line-items">
      <div><span>${esc(quote.basis_label)}</span><span>${money(quote.subtotal)}</span></div>
      ${quote.fees.map((f) => `<div><span>${esc(f.label)}${f.quantity > 1 ? ` × ${f.quantity}` : ''}</span><span>${money(f.amount)}</span></div>`).join('')}
      <div class="total"><span>Total</span><span>${money(quote.total, true)}</span></div>
    </div>
    <p class="small muted">Prices in Ghanaian Cedis (GHS). Pay with Mobile Money or card.</p>`;
}

// ------------------------------------------------------------- New reservation
async function startNew(user) {
  const slug = q.get('property');
  const stay = { check_in: q.get('check_in'), check_out: q.get('check_out'), guests: Number(q.get('guests')) || 1 };
  if (!slug || !isIsoDate(stay.check_in) || !isIsoDate(stay.check_out)) {
    main.innerHTML = emptyState({ title: 'Choose a property and dates first', text: 'Start from a property page to select your dates and guests.', action: '<a class="btn" href="/properties">Explore properties</a>' });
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

  const verifyNotice = user.email_verified ? '' : `
    <div class="form-message form-message--info" id="verify-notice">
      <p><strong>Verify your email to reserve.</strong> We sent a link to ${esc(user.email)}. Open it, then return to this page.</p>
      <p style="margin-top:var(--space-3)" class="button-row"><button class="btn btn--outline btn--sm" type="button" id="resend-verify">Resend email</button><button class="btn btn--sm" type="button" id="recheck-verify">I've verified</button></p>
    </div>`;

  main.innerHTML = `
    <h1 style="font-size:var(--step-4);margin-bottom:var(--space-3)">Your details</h1>
    <p class="muted" style="margin-bottom:var(--space-6)">We use these details for your booking confirmation and check-in.</p>
    ${verifyNotice}
    <form class="form-grid" id="guest-form" novalidate style="margin-top:var(--space-5)">
      <div class="field"><label for="guest_name">Full name</label><input class="input" id="guest_name" name="guest_name" autocomplete="name" required maxlength="120" value="${esc(user.full_name)}"></div>
      <div class="form-row form-row--2">
        <div class="field"><label for="guest_email">Email</label><input class="input" id="guest_email" name="guest_email" type="email" autocomplete="email" required value="${esc(user.email)}"></div>
        <div class="field"><label for="guest_phone">Phone number</label><input class="input" id="guest_phone" name="guest_phone" type="tel" autocomplete="tel" required placeholder="+233 20 000 0000" value="${esc(user.phone || '')}"></div>
      </div>
      <div class="field"><label for="special_requests">Special requests <span class="muted">(optional)</span></label><textarea class="textarea" id="special_requests" name="special_requests" maxlength="1000" placeholder="Arrival time, accessibility needs, anything we should know"></textarea></div>
      <div class="field">
        <label class="check"><input type="checkbox" name="accept_policies" required> <span>I agree to the <a class="link" href="/terms" target="_blank">terms and conditions</a>, the house rules and the <a class="link" href="/cancellation-policy" target="_blank">cancellation policy</a>.</span></label>
      </div>
      <div id="form-message" aria-live="assertive"></div>
      <button class="btn btn--lg btn--block" type="submit" id="reserve-submit" ${user.email_verified ? '' : 'disabled'}>Reserve now and continue to payment</button>
      <p class="small muted">Your dates are held for a limited time after you reserve. Unpaid reservations are released automatically.</p>
    </form>`;

  $('#resend-verify')?.addEventListener('click', (e) => withLoading(e.currentTarget, async () => {
    try { await api.post('/auth/resend-verification'); toast('Verification email sent', 'success'); } catch (err) { toast(err.message, 'error'); }
  }));
  $('#recheck-verify')?.addEventListener('click', () => location.reload());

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
        const { booking } = await api.post('/bookings', {
          property: slug, check_in: stay.check_in, check_out: stay.check_out, guests: stay.guests,
          guest_name: data.guest_name, guest_email: data.guest_email, guest_phone: data.guest_phone,
          special_requests: data.special_requests, accept_policies: true,
        });
        history.replaceState(null, '', `/booking?ref=${encodeURIComponent(booking.reference)}`);
        renderReserved(booking);
      } catch (err) {
        if (err.details) showFieldErrors(form, err.details);
        $('#form-message').innerHTML = `<p class="form-message form-message--error">${esc(err.message)}</p>`;
      }
    });
  });
}

// ------------------------------------------------------------- Reservation acknowledgement + payment
function renderReserved(booking) {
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
    <div class="glass glass--pad" style="display:grid;gap:var(--space-5)">
      <div class="status-icon status-icon--success">${icon('check')}</div>
      <div>
        <h1 style="font-size:var(--step-4)">Reservation received</h1>
        <p class="muted" style="margin-top:var(--space-2)">Your dates at ${esc(p.name)} are held. Complete payment to confirm the booking.</p>
      </div>
      <dl class="kv">
        <dt>Booking reference</dt><dd class="ref-code">${esc(booking.reference)}</dd>
        <dt>Status</dt><dd>${esc(booking.status_label)}</dd>
        <dt>Dates</dt><dd>${dateRangeLabel(booking.check_in, booking.check_out)}</dd>
        <dt>Amount due</dt><dd><strong>${money(booking.total_amount, true)}</strong></dd>
      </dl>
      <div class="hold-timer" role="timer">${icon('clock')}<span>Pay within <strong id="hold-left">--:--</strong> to keep these dates.</span></div>
      <div id="pay-message" aria-live="assertive"></div>
      <button class="btn btn--lg btn--block" type="button" id="pay-btn">${icon('card')} Pay ${money(booking.total_amount)} securely</button>
      <p class="small muted">You will be redirected to our payment provider to pay with Mobile Money or card. We confirm your booking only after the provider verifies the payment.</p>
      <p class="small"><a class="link" href="/dashboard?booking=${encodeURIComponent(booking.reference)}">View in my bookings</a></p>
    </div>`;
  startCountdown(new Date(booking.payment_deadline));
  $('#pay-btn').addEventListener('click', (e) => withLoading(e.currentTarget, async () => {
    $('#pay-message').innerHTML = '';
    try {
      setStep('payment');
      const res = await api.post('/payments/initialize', { booking_reference: booking.reference });
      const target = safeUrl(res.authorization_url);
      if (!target) throw new Error('The payment provider returned an invalid address.');
      location.href = target;
      await new Promise(() => {}); // keep the button busy while navigating
    } catch (err) {
      setStep('reserved');
      $('#pay-message').innerHTML = `<p class="form-message form-message--error">${esc(err.message)}</p>`;
    }
  }));
}

function startCountdown(deadline) {
  clearInterval(countdown);
  const el = $('#hold-left');
  const tick = () => {
    const ms = deadline - Date.now();
    if (ms <= 0) {
      clearInterval(countdown);
      el.textContent = '0:00';
      $('#pay-btn')?.setAttribute('disabled', '');
      $('#pay-message').innerHTML = '<p class="form-message form-message--error">The payment deadline has passed and these dates have been released.</p>';
      return;
    }
    const m = Math.floor(ms / 60000);
    const s = Math.floor((ms % 60000) / 1000);
    el.textContent = `${m}:${String(s).padStart(2, '0')}`;
  };
  tick();
  countdown = setInterval(tick, 1000);
}

async function resume(ref) {
  try {
    const { booking } = await api.get(`/bookings/${encodeURIComponent(ref)}`);
    renderReserved(booking);
  } catch (err) {
    main.innerHTML = emptyState({ title: 'Booking not found', text: err.message, action: '<a class="btn" href="/dashboard">Go to my bookings</a>' });
    summary.hidden = true;
  }
}

const user = await requireLogin();
if (q.get('ref')) resume(q.get('ref'));
else startNew(user);
