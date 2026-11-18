// Bookings: where guests sign in, start a stay, and manage reservations (pay, cancel, review).
import { api } from './api.js';
import { getSession, getSettings, initPage } from './app.js';
import { confirmDialog, emptyState, openModal, statusBadge, toast } from './components.js';
import { $, clearFieldErrors, dateRangeLabel, esc, formatDateTime, formatWeekday, formData, icon, money, plural, safeUrl, showFieldErrors, todayIso, withLoading } from './utils.js';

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

// ------------------------------------------------------------------ Signed out
async function renderSignedOut() {
  const s = await getSettings();
  $('#bk-actions').innerHTML = '<a class="btn btn--outline" href="/">Browse residences</a>';
  root.innerHTML = `
    <div class="bk-welcome glass">
      <div class="bk-welcome__intro">
        <h2>Sign in to reserve and manage your stays.</h2>
        <p class="muted">Your account keeps every reservation, payment and receipt in one place.</p>
        <div class="button-row">
          <a class="btn btn--lg" href="/login?next=/bookings">Log in</a>
          <a class="btn btn--outline btn--lg" href="/register?next=/bookings">Create an account</a>
        </div>
      </div>
      <ol class="bk-steps" role="list">
        <li><span>1</span><div><strong>Choose a residence</strong><p>Pick your dates and guests on any residence page.</p></div></li>
        <li><span>2</span><div><strong>Reserve instantly</strong><p>Your dates are held for ${esc(s.payment_hold_minutes || 30)} minutes while you pay.</p></div></li>
        <li><span>3</span><div><strong>Pay and you're confirmed</strong><p>Mobile Money or card, in Ghanaian Cedis.</p></div></li>
      </ol>
    </div>`;
}

// ------------------------------------------------------------------ Signed in
function ticket(b) {
  const img = b.property?.cover_image;
  const deadline = b.can_pay && b.payment_deadline ? new Date(b.payment_deadline) : null;
  return `<article class="ticket">
    <div class="ticket__media">
      ${img ? `<img src="${esc(safeUrl(img.url))}" alt="" loading="lazy">` : ''}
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
      action: '<a class="btn" href="/">Find a residence</a>',
    });
}

async function renderSignedIn(user) {
  $('#bk-actions').innerHTML = `<a class="btn" href="/">${icon('plus')} New booking</a><button class="btn btn--outline" type="button" id="logout">Log out</button>`;
  $('#bk-sub span').textContent = `Signed in as ${user.full_name}`;
  $('#logout').addEventListener('click', async () => { await api.post('/auth/logout').catch(() => {}); location.reload(); });
  root.innerHTML = `
    ${user.email_verified ? '' : `<div class="form-message form-message--info bk-verify"><span><strong>Verify your email to reserve.</strong> We sent a link to ${esc(user.email)}.</span> <button class="text-btn" type="button" id="resend">Resend email</button></div>`}
    <div class="cat-pills" id="bk-pills" role="group" aria-label="Booking status"></div>
    <div class="bk-list" id="bk-list"></div>`;
  $('#resend')?.addEventListener('click', async () => {
    try { await api.post('/auth/resend-verification'); toast('Verification email sent', 'success'); } catch (err) { toast(err.message, 'error'); }
  });
  $('#bk-pills').addEventListener('click', (e) => {
    const b = e.target.closest('[data-group]');
    if (!b) return;
    active = b.dataset.group;
    renderList();
  });
  await reload();
}

async function reload() {
  const res = await api.get('/me/bookings?pageSize=50');
  bookings = res.items;
  $('#bk-count').textContent = res.total || '';
  renderList();
}

// ------------------------------------------------------------------ Booking details
document.addEventListener('click', (e) => {
  const item = e.target.closest('[data-booking]');
  if (item) openBooking(item.dataset.booking);
});

async function openBooking(reference) {
  const m = openModal({ title: `Booking ${reference}`, content: '<div class="loader"><span class="spinner"></span></div>', wide: true });
  try {
    const { booking: b } = await api.get(`/me/bookings/${encodeURIComponent(reference)}`);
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
      ${p.cover_image ? `<img src="${esc(safeUrl(p.cover_image.url))}" alt="">` : '<span></span>'}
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
      const res = await api.post(`/me/bookings/${encodeURIComponent(b.reference)}/cancel`, { reason });
      toast(res.refund_amount ? `Booking cancelled. Refund of ${money(res.refund_amount)} requested.` : 'Booking cancelled.', 'success');
      m.close();
      reload();
    } catch (err) { toast(err.message, 'error'); }
  });
  m.el.querySelector('[data-review]')?.addEventListener('click', () => { m.close(); setTimeout(() => openReview(b), 220); });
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
        await api.post(`/me/bookings/${encodeURIComponent(b.reference)}/review`, { rating: Number(d.rating), comment: d.comment });
        toast('Thank you. Your review was submitted.', 'success');
        m.close();
        reload();
      } catch (err) { if (err.details) showFieldErrors(form, err.details); else toast(err.message, 'error'); }
    });
  });
}

// ------------------------------------------------------------------ Start
const user = await getSession();
if (!user) await renderSignedOut();
else if (user.role !== 'customer') location.replace('/admin');
else {
  await renderSignedIn(user);
  const deep = new URLSearchParams(location.search).get('booking');
  if (deep) openBooking(deep);
}
