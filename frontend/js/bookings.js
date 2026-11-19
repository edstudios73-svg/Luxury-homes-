// Bookings: no account needed. Shows the bookings saved on this device, finds any booking by
// reference + email, and manages a stay (pay, cancel, review) with its private access key.
import { api } from './api.js';
import { getSettings, initPage } from './app.js';
import { captureBookingLink, forgetBooking, guestDetails, keyFor, saveBooking, savedBookings } from './guest-bookings.js';
import { confirmDialog, emptyState, openModal, photoUrl, statusBadge, toast } from './components.js';
import { $, clearFieldErrors, dateRangeLabel, esc, formatDateTime, formatWeekday, formData, icon, money, plural, safeUrl, showFieldErrors, todayIso, withLoading } from './utils.js';

const holdText = (min) => (min % 60 === 0 && min >= 120 ? `${min / 60} hours` : min === 60 ? '1 hour' : `${min} minutes`);

initPage();

const root = $('#bk-root');
const GROUPS = [
  ['upcoming', 'Upcoming', (b) => b.status === 'confirmed' && b.check_out >= todayIso()],
  ['pending', 'Awaiting payment', (b) => ['pending_payment', 'payment_processing'].includes(b.status)],
  ['past', 'Past stays', (b) => b.status === 'completed' || (b.status === 'confirmed' && b.check_out < todayIso())],
  ['cancelled', 'Cancelled', (b) => ['cancelled', 'expired'].includes(b.status)],
  ['all', 'All', () => true],
];
let bookings = [];
let active = null;

// ------------------------------------------------------------------ Tickets
function ticket(b) {
  const img = b.property?.cover_image;
  const deadline = b.can_pay && b.payment_deadline ? new Date(b.payment_deadline) : null;
  return `<article class="ticket">
    <div class="ticket__media">
      ${img ? `<img src="${esc(photoUrl(img.url, { small: true }))}" alt="" decoding="async">` : ''}
      <span class="ticket__status">${statusBadge(b.status, b.status_label)}</span>
    </div>
    <div class="ticket__body">
      <div class="ticket__top">
        <h3>${esc(b.property?.name || 'Residence')}</h3>
        <p class="ticket__loc">${icon('pin')} ${esc(b.property?.area || '')}, ${esc(b.property?.city || '')}</p>
      </div>
      <div class="ticket__dates">
        <div><span>Check-in</span><strong>${formatWeekday(b.check_in)}</strong></div>
        <span class="ticket__line" aria-hidden="true"><i></i>${plural(b.nights, 'night')}<i></i></span>
        <div><span>Check-out</span><strong>${formatWeekday(b.check_out)}</strong></div>
      </div>
      <div class="ticket__meta">
        <span>${plural(b.guests, 'guest')}</span>
        <span>Ref ${esc(b.reference)}</span>
        <strong>${money(b.total_amount)}</strong>
      </div>
      ${deadline ? `<p class="ticket__deadline">${icon('clock')} Pay by ${formatDateTime(b.payment_deadline)} to keep these dates</p>` : ''}
      <div class="ticket__actions">
        ${b.can_pay ? `<a class="btn" href="/booking?ref=${encodeURIComponent(b.reference)}">Pay ${money(b.total_amount)}</a>` : ''}
        ${['confirmed', 'completed'].includes(b.status) ? `<a class="btn btn--outline" href="/confirmation?ref=${encodeURIComponent(b.reference)}">Confirmation</a>` : ''}
        <button class="btn btn--outline" type="button" data-booking="${esc(b.reference)}">Details</button>
        <button class="text-btn ticket__forget" type="button" data-forget="${esc(b.reference)}" aria-label="Remove ${esc(b.reference)} from this device">Remove</button>
      </div>
    </div>
  </article>`;
}

function renderList() {
  const counts = Object.fromEntries(GROUPS.map(([k, , f]) => [k, bookings.filter(f).length]));
  if (!active) active = counts.pending ? 'pending' : counts.upcoming ? 'upcoming' : 'all';
  const [, , filter] = GROUPS.find(([k]) => k === active);
  const list = bookings.filter(filter);
  $('#bk-pills').innerHTML = GROUPS.map(([k, label]) => `<button class="cat-pill" type="button" data-group="${k}" aria-pressed="${k === active}">${label} <span class="count">${counts[k]}</span></button>`).join('');
  $('#bk-list').innerHTML = list.length
    ? list.map(ticket).join('')
    : emptyState({
      title: bookings.length ? 'Nothing here' : 'No bookings yet',
      text: bookings.length ? 'You have no bookings with this status.' : 'Choose a residence, pick your dates and reserve in a few minutes.',
      action: '<a class="btn" href="/residences">Find a residence</a>',
    });
}

async function renderPage() {
  const settings = await getSettings().catch(() => ({}));
  $('#bk-actions').innerHTML = `<a class="btn" href="/residences">${icon('plus')} New booking</a>`;
  const guest = guestDetails();
  root.innerHTML = `
    <div class="bk-layout">
      <section class="bk-main">
        <div class="cat-pills" id="bk-pills" role="group" aria-label="Booking status"></div>
        <div class="bk-list" id="bk-list"><div class="loader" role="status"><span class="spinner" aria-hidden="true"></span><span>Loading your bookings…</span></div></div>
      </section>
      <aside class="bk-side">
        <form class="bk-find glass glass--strong" id="find-form" novalidate>
          <p class="eyebrow">No account needed</p>
          <h2>Find your booking</h2>
          <p class="muted small">Booked on another device? Enter your reference and the email you booked with.</p>
          <div class="field"><label for="f-ref">Booking reference</label><input class="input" id="f-ref" name="reference" placeholder="AR-XXXX-XXXX" autocomplete="off" autocapitalize="characters" required maxlength="20"></div>
          <div class="field"><label for="f-email">Email</label><input class="input" id="f-email" name="email" type="email" autocomplete="email" required value="${esc(guest.guest_email || '')}"></div>
          <button class="btn btn--block" type="submit">Find booking</button>
        </form>
        <ol class="bk-steps glass" role="list">
          <li><span>1</span><div><strong>Choose a residence</strong><p>Pick your dates and guests on any residence page.</p></div></li>
          <li><span>2</span><div><strong>Reserve instantly</strong><p>No sign-up. Your dates are held for ${esc(holdText(settings.payment_hold_minutes || 30))} while you pay.</p></div></li>
          <li><span>3</span><div><strong>Pay and you're confirmed</strong><p>Mobile Money or card, in Ghanaian Cedis.</p></div></li>
        </ol>
      </aside>
    </div>`;
  $('#bk-pills').addEventListener('click', (e) => {
    const b = e.target.closest('[data-group]');
    if (!b) return;
    active = b.dataset.group;
    renderList();
  });
  const form = $('#find-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    clearFieldErrors(form);
    withLoading(form.querySelector('[type="submit"]'), async () => {
      try {
        const d = formData(form);
        const { booking, key } = await api.post('/bookings/lookup', { reference: d.reference.trim().toUpperCase(), email: d.email.trim() });
        saveBooking(booking.reference, key);
        form.reset();
        toast('Booking found and saved on this device', 'success');
        await reload();
        openBooking(booking.reference);
      } catch (err) { if (err.details) showFieldErrors(form, err.details); else toast(err.message, 'error'); }
    });
  });
  await reload();
}

const fetchBooking = (ref, key = keyFor(ref)) => api.get(`/bookings/${encodeURIComponent(ref)}?key=${encodeURIComponent(key)}`).then((r) => r.booking);

async function reload() {
  const saved = savedBookings();
  const results = await Promise.allSettled(saved.map((s) => fetchBooking(s.ref, s.key)));
  results.forEach((r, i) => { if (r.status === 'rejected' && r.reason?.status === 404) forgetBooking(saved[i].ref); });
  bookings = results.filter((r) => r.status === 'fulfilled').map((r) => r.value);
  $('#bk-count').textContent = bookings.length || '';
  renderList();
}

// ------------------------------------------------------------------ Booking details
document.addEventListener('click', (e) => {
  const item = e.target.closest('[data-booking]');
  if (item) openBooking(item.dataset.booking);
  const forget = e.target.closest('[data-forget]');
  if (forget) confirmDialog({ title: 'Remove from this device?', text: 'The booking stays active. You can find it again with your reference and email.', confirmLabel: 'Remove' })
    .then((ok) => { if (ok) { forgetBooking(forget.dataset.forget); reload(); } });
});

async function openBooking(reference) {
  const m = openModal({ title: `Booking ${reference}`, content: '<div class="loader"><span class="spinner"></span></div>', wide: true });
  try {
    const b = await fetchBooking(reference);
    m.el.querySelector('.modal__body').innerHTML = detail(b);
    bindActions(m, b);
  } catch (err) {
    m.el.querySelector('.modal__body').innerHTML = `<p class="form-message form-message--error">${esc(err.message)}</p>`;
  }
}

function detail(b) {
  const p = b.property;
  const q = b.price_breakdown;
  return `<div style="display:grid;gap:var(--space-5)">
    <div class="summary-property">
      ${p.cover_image ? `<img src="${esc(photoUrl(p.cover_image.url, { small: true }))}" alt="">` : '<span></span>'}
      <div><h3>${esc(p.name)}</h3><p class="small muted">${esc(p.area)}, ${esc(p.city)}</p><p style="margin-top:6px">${statusBadge(b.status, b.status_label)}</p></div>
    </div>
    <dl class="kv">
      <dt>Reference</dt><dd><strong>${esc(b.reference)}</strong></dd>
      <dt>Check-in</dt><dd>${formatWeekday(b.check_in)}, from ${esc(p.check_in_time)}</dd>
      <dt>Check-out</dt><dd>${formatWeekday(b.check_out)}, by ${esc(p.check_out_time)}</dd>
      <dt>Guests</dt><dd>${b.guests}</dd>
      ${p.address_line ? `<dt>Address</dt><dd>${esc(p.address_line)}</dd>` : ''}
      <dt>Booked on</dt><dd>${formatDateTime(b.created_at)}</dd>
    </dl>
    <div class="line-items">
      <div><span>${esc(q.basis_label)}</span><span>${money(q.subtotal)}</span></div>
      ${q.fees.map((f) => `<div><span>${esc(f.label)}</span><span>${money(f.amount)}</span></div>`).join('')}
      <div class="total"><span>Total</span><span>${money(b.total_amount, true)}</span></div>
      <div><span>Paid</span><span>${money(b.amount_paid, true)}</span></div>
      ${b.amount_refunded ? `<div><span>Refunded</span><span>${money(b.amount_refunded, true)}</span></div>` : ''}
      <div><span>Payment</span><span>${esc(b.payment_status)}</span></div>
    </div>
    ${b.cancellation_reason ? `<p class="form-message form-message--info">${esc(b.cancellation_reason)}</p>` : ''}
    ${b.refunds.length ? `<div><h4 style="margin-bottom:var(--space-2)">Refunds</h4><div class="list">${b.refunds.map((r) => `<div class="list__row"><span>${money(r.amount, true)}<small>${formatDateTime(r.created_at)}</small></span>${statusBadge(r.status)}</div>`).join('')}</div></div>` : ''}
    ${b.review ? `<p class="form-message form-message--info">You rated this stay ${b.review.rating}/5.${b.review.status === 'pending' ? ' Your review is awaiting moderation.' : ''}</p>` : ''}
    <div class="modal__actions" style="justify-content:flex-start">
      ${b.can_pay ? `<a class="btn" href="/booking?ref=${encodeURIComponent(b.reference)}">Pay now</a>` : ''}
      ${b.can_review ? '<button class="btn" type="button" data-review>Leave a review</button>' : ''}
      <a class="btn btn--outline" href="/properties/${esc(p.slug)}">View residence</a>
      ${b.cancellation.allowed ? '<button class="btn btn--danger" type="button" data-cancel>Cancel booking</button>' : ''}
    </div>
    <p class="small muted">Cancellations follow our <a class="link" href="/cancellation-policy">cancellation policy</a>.</p>
  </div>`;
}

function bindActions(m, b) {
  m.el.querySelector('[data-cancel]')?.addEventListener('click', async () => {
    const reason = await confirmDialog({
      title: 'Cancel this booking?',
      text: `${b.cancellation.message} ${b.cancellation.refund_amount ? `Refund due: ${money(b.cancellation.refund_amount, true)}.` : ''}`,
      confirmLabel: 'Cancel booking', danger: true,
      input: { label: 'Reason (optional)', placeholder: 'Let us know why you are cancelling' },
    });
    if (reason === null) return;
    try {
      const res = await api.post(`/bookings/${encodeURIComponent(b.reference)}/cancel`, { reason, key: keyFor(b.reference) });
      toast(res.refund_amount ? `Booking cancelled. Refund of ${money(res.refund_amount)} requested.` : 'Booking cancelled.', 'success');
      m.close();
      reload();
    } catch (err) { toast(err.message, 'error'); }
  });
  m.el.querySelector('[data-review]')?.addEventListener('click', () => { m.close(); openReview(b); });
}

function openReview(b) {
  const m = openModal({
    title: `Review your stay at ${b.property.name}`,
    content: `<form class="form-grid" id="review-form" novalidate>
      <fieldset class="field" style="border:0;padding:0"><legend class="label">Rating</legend>
        <div class="chips">${[5, 4, 3, 2, 1].map((n) => `<label class="chip"><input type="radio" name="rating" value="${n}" ${n === 5 ? 'checked' : ''}><span>${n} ${n === 1 ? 'star' : 'stars'}</span></label>`).join('')}</div></fieldset>
      <div class="field"><label for="comment">Your review</label><textarea class="textarea" id="comment" name="comment" required minlength="10" maxlength="2000"></textarea><p class="field-hint">Reviews are published after a quick check by our team.</p></div>
      <div class="modal__actions"><button class="btn btn--outline" type="button" data-close>Cancel</button><button class="btn" type="submit">Submit review</button></div>
    </form>`,
  });
  const form = m.el.querySelector('#review-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    clearFieldErrors(form);
    withLoading(form.querySelector('[type="submit"]'), async () => {
      try {
        const d = formData(form);
        await api.post(`/bookings/${encodeURIComponent(b.reference)}/review`, { rating: Number(d.rating), comment: d.comment, key: keyFor(b.reference) });
        toast('Thank you. Your review was submitted.', 'success');
        m.close();
        reload();
      } catch (err) { if (err.details) showFieldErrors(form, err.details); else toast(err.message, 'error'); }
    });
  });
}

// ------------------------------------------------------------------ Start
const deep = captureBookingLink();
await renderPage();
if (deep && keyFor(deep)) openBooking(deep);
