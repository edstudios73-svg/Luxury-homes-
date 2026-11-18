// Customer dashboard: overview, bookings, booking details, saved homes, notifications and profile.
import { api } from './api.js';
import { requireLogin } from './app.js';
import { confirmDialog, emptyState, openModal, propertyCard, statusBadge, toast } from './components.js';
import { createShell, statCard } from './dashboard-shell.js';
import { $, clearFieldErrors, dateRangeLabel, esc, formatDateTime, formatWeekday, formData, icon, money, plural, safeUrl, showFieldErrors, withLoading } from './utils.js';

const user = await requireLogin();
if (user.role !== 'customer') {
  // Staff accounts use the admin dashboard.
  location.replace('/admin');
  await new Promise(() => {});
}

const shell = createShell({
  user,
  fallback: 'overview',
  items: [
    { id: 'overview', label: 'Overview', icon: 'home' },
    { id: 'bookings', label: 'My bookings', icon: 'calendar' },
    { id: 'saved', label: 'Saved properties', icon: 'heart' },
    { id: 'notifications', label: 'Notifications', icon: 'bell' },
    { id: 'profile', label: 'Profile', icon: 'user' },
    { id: 'explore', label: 'Explore properties', icon: 'search', section: 'Website' },
  ],
  views: {
    overview: renderOverview,
    bookings: renderBookings,
    saved: renderSaved,
    notifications: renderNotifications,
    profile: renderProfile,
    explore: () => { location.href = '/properties'; },
  },
});

// ---------------------------------------------------------------- Shared bits
function bookingItem(b) {
  const img = b.property?.cover_image;
  return `<button class="booking-item glass glass--card" type="button" data-booking="${esc(b.reference)}">
    ${img ? `<img src="${esc(safeUrl(img.url))}" alt="" loading="lazy">` : '<span></span>'}
    <span class="booking-item__body">
      <span class="booking-item__top"><h3>${esc(b.property?.name || 'Property')}</h3>${statusBadge(b.status, b.status_label)}</span>
      <span class="booking-item__meta"><span>${dateRangeLabel(b.check_in, b.check_out)}</span><span>${plural(b.nights, 'night')}</span><span>${plural(b.guests, 'guest')}</span><span>${money(b.total_amount)}</span></span>
      <span class="booking-item__meta"><span>Ref ${esc(b.reference)}</span>${b.can_pay ? `<span style="color:var(--warning)">Pay by ${formatDateTime(b.payment_deadline)}</span>` : ''}</span>
    </span>
  </button>`;
}

document.addEventListener('click', (e) => {
  const item = e.target.closest('[data-booking]');
  if (item) openBooking(item.dataset.booking);
});

async function openBooking(reference) {
  const m = openModal({ title: `Booking ${reference}`, content: '<div class="loader"><span class="spinner"></span></div>', wide: true });
  try {
    const { booking: b } = await api.get(`/me/bookings/${encodeURIComponent(reference)}`);
    m.el.querySelector('.modal__body').innerHTML = bookingDetail(b);
    bindBookingActions(m, b);
  } catch (err) {
    m.el.querySelector('.modal__body').innerHTML = `<p class="form-message form-message--error">${esc(err.message)}</p>`;
  }
}

function bookingDetail(b) {
  const p = b.property;
  const q = b.price_breakdown;
  return `
    <div style="display:grid;gap:var(--space-5)">
      <div class="summary-property">
        ${p.cover_image ? `<img src="${esc(safeUrl(p.cover_image.url))}" alt="">` : '<span></span>'}
        <div><h3>${esc(p.name)}</h3><p class="small muted">${esc(p.area)}, ${esc(p.city)}</p><p style="margin-top:6px">${statusBadge(b.status, b.status_label)}</p></div>
      </div>
      <div class="panel-grid panel-grid--halves" style="margin:0">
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
          <div><span>Amount paid</span><span>${money(b.amount_paid, true)}</span></div>
          ${b.amount_refunded ? `<div><span>Refunded</span><span>${money(b.amount_refunded, true)}</span></div>` : ''}
          <div><span>Payment status</span><span>${esc(b.payment_status)}</span></div>
        </div>
      </div>
      ${b.can_pay ? `<div class="hold-timer">${icon('clock')}<span>Complete payment by <strong>${formatDateTime(b.payment_deadline)}</strong> or the dates will be released.</span></div>` : ''}
      ${b.cancellation_reason ? `<p class="form-message form-message--info">${esc(b.cancellation_reason)}</p>` : ''}
      ${b.refunds.length ? `<div><h4 style="margin-bottom:var(--space-2)">Refunds</h4><div class="list">${b.refunds.map((r) => `<div class="list__row"><span>${money(r.amount, true)}<small>${formatDateTime(r.created_at)}</small></span>${statusBadge(r.status)}</div>`).join('')}</div></div>` : ''}
      ${b.payments.length ? `<details><summary class="small muted" style="cursor:pointer">Payment history (${b.payments.length})</summary><div class="list" style="margin-top:var(--space-3)">${b.payments.map((pm) => `<div class="list__row"><span>${esc(pm.reference)}<small>${formatDateTime(pm.created_at)}${pm.channel ? `, ${esc(pm.channel)}` : ''}</small></span><span>${money(pm.amount)} ${statusBadge(pm.status)}</span></div>`).join('')}</div></details>` : ''}
      ${b.review ? `<div class="form-message form-message--info">You rated this stay ${b.review.rating}/5. ${b.review.status === 'pending' ? 'Your review is awaiting moderation.' : ''}</div>` : ''}
      <div class="modal__actions" style="justify-content:flex-start">
        ${b.can_pay ? `<a class="btn" href="/booking?ref=${encodeURIComponent(b.reference)}">Pay now</a>` : ''}
        ${b.status === 'confirmed' || b.status === 'completed' ? `<a class="btn btn--outline" href="/confirmation?ref=${encodeURIComponent(b.reference)}">View confirmation</a>` : ''}
        ${b.can_review ? '<button class="btn" type="button" data-review>Leave a review</button>' : ''}
        <a class="btn btn--outline" href="/properties/${esc(p.slug)}">View property</a>
        ${b.cancellation.allowed ? '<button class="btn btn--danger" type="button" data-cancel>Cancel booking</button>' : ''}
      </div>
    </div>`;
}

function bindBookingActions(m, b) {
  m.el.querySelector('[data-cancel]')?.addEventListener('click', async () => {
    const reason = await confirmDialog({
      title: 'Cancel this booking?',
      text: `${b.cancellation.message} ${b.cancellation.refund_amount ? `Refund due: ${money(b.cancellation.refund_amount, true)}.` : ''}`,
      confirmLabel: 'Cancel booking',
      danger: true,
      input: { label: 'Reason (optional)', placeholder: 'Let us know why you are cancelling' },
    });
    if (reason === null) return;
    try {
      const res = await api.post(`/me/bookings/${encodeURIComponent(b.reference)}/cancel`, { reason });
      toast(res.refund_amount ? `Booking cancelled. Refund of ${money(res.refund_amount)} requested.` : 'Booking cancelled.', 'success');
      m.close();
      shell.route();
    } catch (err) { toast(err.message, 'error'); }
  });
  m.el.querySelector('[data-review]')?.addEventListener('click', () => {
    m.close();
    setTimeout(() => openReview(b), 220);
  });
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
      } catch (err) {
        if (err.details) showFieldErrors(form, err.details); else toast(err.message, 'error');
      }
    });
  });
}

// ---------------------------------------------------------------- Views
async function renderOverview({ view }) {
  const data = await api.get('/me/overview');
  const s = data.stats;
  const first = user.full_name.split(' ')[0];
  view.innerHTML = `<div>
    <div class="app-head"><div><h1>Welcome, ${esc(first)}.</h1><p>Your stays and reservations at a glance.</p></div>
      <div class="app-head__actions"><a class="btn" href="/properties">Book a stay</a></div></div>
    ${user.email_verified ? '' : `<div class="form-message form-message--info" style="margin-bottom:var(--space-5)"><strong>Verify your email to make reservations.</strong> We sent a link to ${esc(user.email)}. <button class="text-btn" type="button" id="resend">Resend email</button></div>`}
    <div class="stat-grid">
      ${statCard('Upcoming stays', s.upcoming, 'calendar')}
      ${statCard('Awaiting payment', s.pending, 'clock')}
      ${statCard('Completed stays', s.completed, 'check')}
      ${statCard('Nights booked', s.nights, 'bed')}
    </div>
    <div class="panel-grid panel-grid--2">
      <section class="panel glass" aria-labelledby="up-title">
        <div class="panel__head"><h2 id="up-title">Upcoming</h2><a class="text-btn" href="#bookings">All bookings</a></div>
        ${data.upcoming.length ? `<div class="booking-list">${data.upcoming.map(bookingItem).join('')}</div>` : emptyState({ title: 'No upcoming stays', text: 'When you reserve a home, it will appear here.', action: '<a class="btn btn--outline" href="/properties">Explore properties</a>' })}
      </section>
      <section class="panel glass" aria-labelledby="recent-title">
        <div class="panel__head"><h2 id="recent-title">Recent activity</h2></div>
        ${data.recent.length ? `<div class="list">${data.recent.map((b) => `<button class="list__row" type="button" data-booking="${esc(b.reference)}" style="width:100%;text-align:left"><span>${esc(b.property?.name)}<small>${esc(b.reference)}, ${dateRangeLabel(b.check_in, b.check_out)}</small></span>${statusBadge(b.status, b.status_label)}</button>`).join('')}</div>` : '<p class="muted">No bookings yet.</p>'}
      </section>
    </div></div>`;
  $('#resend')?.addEventListener('click', async () => {
    try { await api.post('/auth/resend-verification'); toast('Verification email sent', 'success'); } catch (err) { toast(err.message, 'error'); }
  });
}

const BOOKING_TABS = [['', 'All'], ['upcoming', 'Upcoming'], ['pending', 'Pending payment'], ['confirmed', 'Confirmed'], ['completed', 'Completed'], ['cancelled', 'Cancelled']];
async function renderBookings({ view, arg }) {
  const status = BOOKING_TABS.some(([k]) => k === arg) ? arg : '';
  view.innerHTML = `<div>
    <div class="app-head"><div><h1>My bookings</h1><p>Select a booking to see its details, pay or cancel.</p></div></div>
    <div class="tabs" role="tablist" aria-label="Booking status" style="margin-bottom:var(--space-5)">
      ${BOOKING_TABS.map(([k, l]) => `<a class="tab" role="tab" href="#bookings${k ? `/${k}` : ''}" aria-selected="${k === status}">${l}</a>`).join('')}
    </div>
    <div id="booking-results"><div class="loader"><span class="spinner"></span></div></div></div>`;
  const res = await api.get(`/me/bookings?pageSize=50${status ? `&status=${status}` : ''}`);
  $('#booking-results').innerHTML = res.items.length
    ? `<div class="booking-list">${res.items.map(bookingItem).join('')}</div>`
    : emptyState({ title: 'Nothing here yet', text: status ? 'No bookings with this status.' : 'You have not made any bookings yet.', action: '<a class="btn btn--outline" href="/properties">Explore properties</a>' });
}

async function renderSaved({ view }) {
  const items = await api.get('/me/saved');
  view.innerHTML = `<div>
    <div class="app-head"><div><h1>Saved properties</h1><p>Homes you have saved for later.</p></div></div>
    ${items.length ? `<div class="property-grid" id="saved-grid">${items.map((p) => propertyCard(p, { saved: true })).join('')}</div>` : emptyState({ title: 'No saved homes yet', text: 'Tap the heart on any property to save it here.', action: '<a class="btn btn--outline" href="/properties">Explore properties</a>' })}
  </div>`;
}
document.addEventListener('saved:change', (e) => {
  if (!e.detail.saved && location.hash.startsWith('#saved')) document.querySelector(`#saved-grid [data-property-id="${e.detail.id}"]`)?.remove();
});

async function renderNotifications({ view }) {
  const data = await api.get('/me/notifications');
  view.innerHTML = `<div>
    <div class="app-head"><div><h1>Notifications</h1><p>Booking updates and important messages.</p></div>
      ${data.unread ? '<div class="app-head__actions"><button class="btn btn--outline btn--sm" type="button" id="mark-read">Mark all as read</button></div>' : ''}</div>
    ${data.items.length ? `<div style="display:grid;gap:var(--space-2)">${data.items.map((n) => `
      <article class="notification ${n.read_at ? '' : 'is-unread'}">
        <span class="notification__dot" aria-hidden="true"></span>
        <div><h3>${esc(n.title)}</h3><p>${esc(n.body)}</p>${n.link ? `<p style="margin-top:6px"><a class="link small" href="${esc(safeUrl(n.link))}">View</a></p>` : ''}</div>
        <time datetime="${esc(n.created_at)}">${formatDateTime(n.created_at)}</time>
      </article>`).join('')}</div>` : emptyState({ title: 'You are all caught up', text: 'Booking updates will appear here.' })}
  </div>`;
  $('#mark-read')?.addEventListener('click', async () => {
    await api.post('/me/notifications/read', {});
    refreshUnread();
    shell.route();
  });
}

async function renderProfile({ view }) {
  const me = (await api.get('/me')).user;
  view.innerHTML = `<div>
    <div class="app-head"><div><h1>Profile</h1><p>Your personal details and password.</p></div></div>
    <div class="panel-grid panel-grid--halves" style="margin-top:0">
      <form class="panel glass form-grid" id="profile-form" novalidate>
        <h2 style="font-size:var(--step-2)">Personal details</h2>
        <div class="field"><label for="full_name">Full name</label><input class="input" id="full_name" name="full_name" required maxlength="120" value="${esc(me.full_name)}" autocomplete="name"></div>
        <div class="field"><label for="email">Email</label><input class="input" id="email" value="${esc(me.email)}" disabled><p class="field-hint">${me.email_verified ? 'Verified' : 'Not verified yet'}. Contact us to change your email address.</p></div>
        <div class="field"><label for="phone">Phone number</label><input class="input" id="phone" name="phone" type="tel" required value="${esc(me.phone || '')}" autocomplete="tel"></div>
        <div><button class="btn" type="submit">Save details</button></div>
      </form>
      <form class="panel glass form-grid" id="password-form" novalidate>
        <h2 style="font-size:var(--step-2)">Change password</h2>
        <div class="field"><label for="current_password">Current password</label><input class="input" id="current_password" name="current_password" type="password" autocomplete="current-password" required></div>
        <div class="field"><label for="new_password">New password</label><input class="input" id="new_password" name="new_password" type="password" autocomplete="new-password" required minlength="10"><p class="field-hint">At least 10 characters, with letters and numbers. Other devices will be signed out.</p></div>
        <div><button class="btn" type="submit">Update password</button></div>
      </form>
    </div>
    <div style="margin-top:var(--space-6)"><button class="btn btn--outline" type="button" data-logout>${icon('logout')} Log out</button></div>
  </div>`;
  const bind = (form, path, onDone) => form.addEventListener('submit', (e) => {
    e.preventDefault();
    clearFieldErrors(form);
    withLoading(form.querySelector('[type="submit"]'), async () => {
      try { await api[path.method](path.url, formData(form)); onDone(); } catch (err) { if (err.details) showFieldErrors(form, err.details); toast(err.message, 'error'); }
    });
  });
  bind($('#profile-form'), { method: 'put', url: '/me' }, () => toast('Details saved', 'success'));
  bind($('#password-form'), { method: 'post', url: '/me/password' }, () => { $('#password-form').reset(); toast('Password updated', 'success'); });
}

async function refreshUnread() {
  const data = await api.get('/me/notifications').catch(() => null);
  if (!data) return;
  shell.setCount('notifications', data.unread);
  document.querySelector('[data-tab="notifications"] .dot')?.remove();
  if (data.unread) document.querySelector('[data-tab="notifications"]')?.insertAdjacentHTML('beforeend', '<span class="dot" aria-label="Unread"></span>');
}

await shell.route();
refreshUnread();
const deepLink = new URLSearchParams(location.search).get('booking');
if (deepLink) openBooking(deepLink);
