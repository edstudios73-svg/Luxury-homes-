// Administration dashboard (staff/admin only — enforced by the server on every API call and on /admin itself).
import { api, toQuery } from './api.js';
import { requireLogin } from './app.js';
import { RangeCalendar } from './calendar.js';
import { confirmDialog, emptyState, openModal, statusBadge, toast } from './components.js';
import { createShell, statCard } from './dashboard-shell.js';
import { $, $$, CATEGORY_LABELS, clearFieldErrors, dateRangeLabel, debounce, esc, formatDate, formatDateTime, formData, icon, money, plural, safeUrl, showFieldErrors, todayIso, withLoading } from './utils.js';

const user = await requireLogin();
if (user.role === 'customer') { location.replace('/bookings'); await new Promise(() => {}); }
const can = (perm) => user.permissions.includes(perm);

const ALL_ITEMS = [
  { id: 'overview', label: 'Overview', icon: 'grid', section: 'Operations' },
  { id: 'bookings', label: 'Bookings', icon: 'calendar', perm: 'bookings.manage' },
  { id: 'properties', label: 'Properties', icon: 'building', perm: 'properties.manage' },
  { id: 'refunds', label: 'Refunds', icon: 'refresh', perm: 'refunds.process' },
  { id: 'customers', label: 'Guests', icon: 'users', perm: 'customers.manage' },
  { id: 'reviews', label: 'Reviews', icon: 'star', perm: 'content.manage', section: 'Content' },
  { id: 'messages', label: 'Messages', icon: 'message', perm: 'content.manage' },
  { id: 'payments', label: 'Payments', icon: 'card', perm: 'reports.view', section: 'Finance' },
  { id: 'reports', label: 'Reports', icon: 'chart', perm: 'reports.view' },
  { id: 'staff', label: 'Staff & access', icon: 'key', perm: 'staff.manage', section: 'Administration' },
  { id: 'settings', label: 'Settings', icon: 'settings', perm: 'settings.manage' },
];
const items = ALL_ITEMS.filter((i) => !i.perm || can(i.perm));

const shell = createShell({
  user,
  fallback: 'overview',
  items,
  views: Object.fromEntries(items.map((i) => [i.id, VIEWS()[i.id]])),
});

function VIEWS() {
  return { overview, bookings, properties, refunds, customers, reviews, messages, payments, reports, staff, settings };
}

const head = (title, text = '', actions = '') => `<div class="app-head"><div><h1>${esc(title)}</h1>${text ? `<p>${esc(text)}</p>` : ''}</div>${actions ? `<div class="app-head__actions">${actions}</div>` : ''}</div>`;
const td = (label, content, cls = '') => `<td data-label="${esc(label)}" class="${cls}">${content}</td>`;
const pager = (res, base) => {
  const pages = Math.ceil(res.total / res.page_size);
  if (pages <= 1) return '';
  return `<div class="pagination">
    <a class="btn btn--outline btn--sm" ${res.page <= 1 ? 'aria-disabled="true"' : ''} href="${base(res.page - 1)}">Previous</a>
    <span>Page ${res.page} of ${pages}</span>
    <a class="btn btn--outline btn--sm" ${res.page >= pages ? 'aria-disabled="true"' : ''} href="${base(res.page + 1)}">Next</a></div>`;
};
const hashParams = (arg) => new URLSearchParams(arg && arg.includes('=') ? arg : '');

// ======================================================================== Overview
async function overview({ view }) {
  const d = await api.get('/admin/overview');
  const c = d.counts;
  const maxRev = Math.max(1, ...d.revenue_by_month.map((m) => m.revenue));
  const alerts = [
    c.awaiting_verification && can('bookings.manage') && `<a class="alert-chip" href="#payments">${icon('phone')} ${plural(c.awaiting_verification, 'payment')} to verify</a>`,
    c.pending_payments && can('bookings.manage') && `<a class="alert-chip" href="#bookings/status=pending_payment">${icon('clock')} ${plural(c.pending_payments, 'reservation')} awaiting payment</a>`,
    c.refunds_requested && can('refunds.process') && `<a class="alert-chip" href="#refunds">${icon('refresh')} ${plural(c.refunds_requested, 'refund')} to process</a>`,
    c.reviews_pending && can('content.manage') && `<a class="alert-chip" href="#reviews">${icon('star')} ${plural(c.reviews_pending, 'review')} to moderate</a>`,
    c.messages_new && can('content.manage') && `<a class="alert-chip" href="#messages">${icon('message')} ${plural(c.messages_new, 'new message')}</a>`,
  ].filter(Boolean);
  const stayRow = (b, kind) => `<div class="list__row"><span>${esc(b.guest_name)}<small>${esc(b.property_name)}, ${plural(b.guests, 'guest')}, ${esc(b.reference)}</small></span><span class="small">${formatDate(kind === 'in' ? b.check_in : b.check_out)}</span></div>`;
  view.innerHTML = `<div>
    ${head(`Good ${new Date().getHours() < 12 ? 'morning' : new Date().getHours() < 18 ? 'afternoon' : 'evening'}, ${user.full_name.split(' ')[0]}.`, 'Here is how Aurelia Residence is doing today.', can('properties.manage') ? '<a class="btn btn--sm" href="#properties/new">Add property</a>' : '')}
    ${alerts.length ? `<div class="alert-row">${alerts.join('')}</div>` : ''}
    <div class="stat-grid stat-grid--7">
      ${statCard('Total properties', c.total_properties, 'building')}
      ${statCard('Active listings', c.active_properties, 'eye')}
      ${statCard('Total bookings', c.total_bookings, 'calendar')}
      ${statCard('Upcoming stays', c.upcoming_stays, 'key')}
      ${statCard('Completed', c.completed_bookings, 'check')}
      ${statCard('Pending payment', c.pending_payments, 'clock')}
      ${statCard('Booking revenue', money(c.total_revenue), 'card', 'Net of refunds')}
    </div>
    <div class="panel-grid panel-grid--2">
      <section class="panel glass"><div class="panel__head"><h2>Revenue, last 6 months</h2>${can('reports.view') ? '<a class="text-btn" href="#reports">Reports</a>' : ''}</div>
        ${d.revenue_by_month.length ? `<div class="bars" role="img" aria-label="Monthly revenue">${d.revenue_by_month.map((m) => `<div class="bar"><span class="bar__value">${money(m.revenue)}</span><span class="bar__track"><span class="bar__fill" style="height:${Math.round((m.revenue / maxRev) * 100)}%"></span></span><span class="bar__label">${esc(monthLabel(m.month))}</span></div>`).join('')}</div>` : '<p class="muted">No verified payments in this period yet.</p>'}
      </section>
      <section class="panel glass"><div class="panel__head"><h2>Next 7 days</h2></div>
        <h4>Check-ins</h4>${d.arrivals.length ? `<div class="list">${d.arrivals.map((b) => stayRow(b, 'in')).join('')}</div>` : '<p class="muted small">No arrivals.</p>'}
        <h4>Check-outs</h4>${d.departures.length ? `<div class="list">${d.departures.map((b) => stayRow(b, 'out')).join('')}</div>` : '<p class="muted small">No departures.</p>'}
      </section>
    </div>
    <section class="panel glass" style="margin-top:var(--space-4)"><div class="panel__head"><h2>Recent bookings</h2>${can('bookings.manage') ? '<a class="text-btn" href="#bookings">All bookings</a>' : ''}</div>
      ${d.recent_bookings.length ? bookingTable(d.recent_bookings) : '<p class="muted">No bookings yet.</p>'}
    </section></div>`;
}

const monthLabel = (ym) => new Intl.DateTimeFormat('en-GB', { month: 'short', year: '2-digit', timeZone: 'UTC' }).format(new Date(`${ym}-01T00:00:00Z`));

function bookingTable(rows) {
  return `<div class="table-wrap"><table class="table table--cards"><thead><tr><th>Reference</th><th>Guest</th><th>Property</th><th>Dates</th><th>Status</th><th class="num">Total</th></tr></thead><tbody>
    ${rows.map((b) => `<tr class="is-clickable" data-admin-booking="${esc(b.reference)}" tabindex="0">
      ${td('Reference', `<strong>${esc(b.reference)}</strong>`)}${td('Guest', `${esc(b.guest_name)}<br><span class="small muted">${esc(b.guest_phone)}</span>`)}
      ${td('Property', esc(b.property_name))}${td('Dates', `${dateRangeLabel(b.check_in, b.check_out)}<br><span class="small muted">${plural(b.nights, 'night')}, ${plural(b.guests, 'guest')}</span>`)}
      ${td('Status', statusBadge(b.status, b.status_label))}${td('Total', money(b.total_amount), 'num')}</tr>`).join('')}
  </tbody></table></div>`;
}

// ======================================================================== Bookings
document.addEventListener('click', (e) => {
  const row = e.target.closest('[data-admin-booking]');
  if (row && can('bookings.manage')) openAdminBooking(row.dataset.adminBooking);
});
document.addEventListener('keydown', (e) => {
  const row = e.target.closest?.('[data-admin-booking]');
  if (row && e.key === 'Enter' && can('bookings.manage')) openAdminBooking(row.dataset.adminBooking);
});

async function bookings({ view, arg }) {
  const p = hashParams(arg);
  const page = Number(p.get('page')) || 1;
  view.innerHTML = `<div>${head('Bookings', 'Search by reference, guest name, email or phone.')}
    <form class="toolbar" id="booking-filters">
      <input class="input" name="q" type="search" placeholder="Search bookings" value="${esc(p.get('q') || '')}" aria-label="Search bookings">
      <select class="select" name="status" aria-label="Status">
        <option value="">All statuses</option>
        ${['pending_payment', 'payment_processing', 'confirmed', 'completed', 'cancelled', 'expired'].map((s) => `<option value="${s}" ${p.get('status') === s ? 'selected' : ''}>${s.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase())}</option>`).join('')}
      </select>
      <select class="select" name="view" aria-label="View">
        <option value="">Newest first</option>
        <option value="arrivals" ${p.get('view') === 'arrivals' ? 'selected' : ''}>Upcoming check-ins</option>
        <option value="departures" ${p.get('view') === 'departures' ? 'selected' : ''}>Upcoming check-outs</option>
      </select>
    </form>
    <div id="booking-table"><div class="loader"><span class="spinner"></span></div></div></div>`;
  const form = $('#booking-filters');
  const apply = () => { const d = formData(form); location.hash = `bookings/${new URLSearchParams(Object.entries(d).filter(([, v]) => v)).toString()}`; };
  form.addEventListener('change', apply);
  form.q.addEventListener('input', debounce(apply, 450));
  form.addEventListener('submit', (e) => { e.preventDefault(); apply(); });
  const res = await api.get(`/admin/bookings${toQuery({ q: p.get('q'), status: p.get('status'), view: p.get('view'), page })}`);
  $('#booking-table').innerHTML = res.items.length ? bookingTable(res.items) + pager(res, (n) => { const x = new URLSearchParams(p); x.set('page', n); return `#bookings/${x}`; }) : emptyState({ title: 'No bookings found', text: 'Try a different search or status.' });
  if (p.get('q')) { form.q.focus(); form.q.setSelectionRange(form.q.value.length, form.q.value.length); }
}

async function openAdminBooking(reference) {
  const m = openModal({ title: `Booking ${reference}`, wide: true, content: '<div class="loader"><span class="spinner"></span></div>' });
  const body = m.el.querySelector('.modal__body');
  try {
    const { booking: b, customer, refunds: refundRows } = await api.get(`/admin/bookings/${encodeURIComponent(reference)}`);
    const q = b.price_breakdown;
    body.innerHTML = `<div style="display:grid;gap:var(--space-5)">
      <p>${statusBadge(b.status, b.status_label)} ${b.property.is_demo ? '<span class="tag tag--demo">Demo listing</span>' : ''}</p>
      <div class="panel-grid panel-grid--halves" style="margin:0">
        <div><h4 style="margin-bottom:var(--space-3)">Stay</h4><dl class="kv">
          <dt>Property</dt><dd>${esc(b.property.name)}</dd>
          <dt>Dates</dt><dd>${dateRangeLabel(b.check_in, b.check_out)}</dd>
          <dt>Nights</dt><dd>${b.nights}</dd><dt>Guests</dt><dd>${b.guests}</dd>
          <dt>Created</dt><dd>${formatDateTime(b.created_at)}</dd>
          ${b.payment_deadline ? `<dt>Payment deadline</dt><dd>${formatDateTime(b.payment_deadline)}</dd>` : ''}
          ${b.confirmed_at ? `<dt>Confirmed</dt><dd>${formatDateTime(b.confirmed_at)}</dd>` : ''}
          ${b.cancelled_at ? `<dt>Cancelled</dt><dd>${formatDateTime(b.cancelled_at)}</dd>` : ''}
        </dl>${b.special_requests ? `<p class="form-message form-message--info" style="margin-top:var(--space-3)">${esc(b.special_requests)}</p>` : ''}
        ${b.cancellation_reason ? `<p class="small muted" style="margin-top:var(--space-3)">Reason: ${esc(b.cancellation_reason)}</p>` : ''}</div>
        <div><h4 style="margin-bottom:var(--space-3)">Guest</h4><dl class="kv">
          <dt>Name</dt><dd>${esc(b.guest_name)}</dd>
          <dt>Email</dt><dd><a class="link" href="mailto:${esc(b.guest_email)}">${esc(b.guest_email)}</a></dd>
          <dt>Phone</dt><dd><a class="link" href="tel:${esc(b.guest_phone)}">${esc(b.guest_phone)}</a></dd>
          <dt>History</dt><dd>${customer ? `${plural(customer.bookings, 'booking')}, ${plural(customer.stays || 0, 'stay')}` : '—'}</dd>
        </dl></div>
      </div>
      <div><h4 style="margin-bottom:var(--space-3)">Payment</h4>
        <div class="line-items">
          <div><span>${esc(q.basis_label)}</span><span>${money(q.subtotal)}</span></div>
          ${q.fees.map((f) => `<div><span>${esc(f.label)}</span><span>${money(f.amount)}</span></div>`).join('')}
          <div class="total"><span>Total</span><span>${money(b.total_amount, true)}</span></div>
          <div><span>Paid</span><span>${money(b.amount_paid, true)}</span></div>
          <div><span>Refunded</span><span>${money(b.amount_refunded, true)}</span></div>
        </div>
        ${b.payments.length ? `<div class="table-wrap" style="margin-top:var(--space-4)"><table class="table"><thead><tr><th>Reference</th><th>Provider</th><th>Channel</th><th>Status</th><th class="num">Amount</th></tr></thead><tbody>${b.payments.map((pm) => `<tr><td>${esc(pm.reference)}<br><span class="small muted">${formatDateTime(pm.created_at)}</span></td><td>${esc(pm.provider)}</td><td>${esc(pm.channel || '—')}</td><td>${statusBadge(pm.status)}</td><td class="num">${money(pm.amount)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="small muted" style="margin-top:var(--space-3)">No payment attempts yet.</p>'}
        ${refundRows.length ? `<h4 style="margin:var(--space-4) 0 var(--space-2)">Refunds</h4><div class="list">${refundRows.map((r) => `<div class="list__row"><span>${money(r.amount, true)}<small>${esc(r.reason)}</small></span>${statusBadge(r.status)}</div>`).join('')}</div>` : ''}
      </div>
      <div class="modal__actions" style="justify-content:flex-start">
        ${['pending_payment', 'payment_processing', 'confirmed'].includes(b.status) ? '<button class="btn btn--danger" type="button" data-admin-cancel>Cancel booking</button>' : ''}
        ${refundRows.some((r) => r.status === 'requested') && can('refunds.process') ? '<a class="btn" href="#refunds" data-close>Process refund</a>' : ''}
      </div></div>`;
    body.querySelector('[data-admin-cancel]')?.addEventListener('click', () => adminCancel(m, b));
  } catch (err) {
    body.innerHTML = `<p class="form-message form-message--error">${esc(err.message)}</p>`;
  }
}

function adminCancel(parent, b) {
  const refundable = Math.max(0, b.amount_paid - b.amount_refunded);
  const m = openModal({
    title: `Cancel ${b.reference}`,
    content: `<form class="form-grid" id="cancel-form" novalidate>
      <p class="muted">${b.status === 'confirmed' ? `Policy refund if the guest cancelled now: ${money(b.cancellation.refund_amount, true)}. Amount refundable: ${money(refundable, true)}.` : 'This reservation is unpaid. Cancelling releases the dates.'}</p>
      <div class="field"><label for="reason">Reason (shared with the guest)</label><textarea class="textarea" id="reason" name="reason" required minlength="3" maxlength="500"></textarea></div>
      ${refundable && can('refunds.process') ? `<div class="field"><label for="refund_amount_ghs">Refund amount (GHS)</label><input class="input" id="refund_amount_ghs" name="refund_amount_ghs" type="number" min="0" max="${refundable / 100}" step="0.01" value="${(b.cancellation.refund_amount / 100).toFixed(2)}"><p class="field-hint">A refund request is created and must then be processed from Refunds.</p></div>` : ''}
      <div class="modal__actions"><button class="btn btn--outline" type="button" data-close>Keep booking</button><button class="btn btn--danger" type="submit">Cancel booking</button></div></form>`,
  });
  const form = m.el.querySelector('#cancel-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    clearFieldErrors(form);
    withLoading(form.querySelector('[type="submit"]'), async () => {
      try {
        const res = await api.post(`/admin/bookings/${encodeURIComponent(b.reference)}/cancel`, formData(form));
        toast(res.refund_amount ? `Cancelled. Refund of ${money(res.refund_amount)} requested.` : 'Booking cancelled.', 'success');
        m.close(); parent.close(); shell.route();
      } catch (err) { if (err.details) showFieldErrors(form, err.details); toast(err.message, 'error'); }
    });
  });
}

// ======================================================================== Properties
async function properties(ctx) {
  if (ctx.arg === 'new' || /^\d+$/.test(ctx.arg || '')) return propertyEditor(ctx);
  const p = hashParams(ctx.arg);
  ctx.view.innerHTML = `<div>${head('Properties', 'Only properties owned or managed by Aurelia Residence. Published listings appear on the website.', '<a class="btn btn--sm" href="#properties/new">' + icon('plus') + ' Add property</a>')}
    <form class="toolbar" id="prop-filters"><input class="input" name="q" type="search" placeholder="Search by name or area" value="${esc(p.get('q') || '')}" aria-label="Search properties">
      <select class="select" name="status" aria-label="Status"><option value="">All (excluding archived)</option>${['published', 'draft', 'unpublished', 'archived'].map((s) => `<option value="${s}" ${p.get('status') === s ? 'selected' : ''}>${s[0].toUpperCase() + s.slice(1)}</option>`).join('')}</select></form>
    <div id="prop-list"><div class="loader"><span class="spinner"></span></div></div></div>`;
  const form = $('#prop-filters');
  const apply = () => { location.hash = `properties/${new URLSearchParams(Object.entries(formData(form)).filter(([, v]) => v))}`; };
  form.addEventListener('change', apply);
  form.q.addEventListener('input', debounce(apply, 450));
  form.addEventListener('submit', (e) => { e.preventDefault(); apply(); });
  const rows = await api.get(`/admin/properties${toQuery({ q: p.get('q'), status: p.get('status') })}`);
  $('#prop-list').innerHTML = rows.length ? `<div class="table-wrap"><table class="table table--cards"><thead><tr><th>Property</th><th>Type</th><th>Status</th><th class="num">Nightly</th><th class="num">Upcoming</th><th></th></tr></thead><tbody>
    ${rows.map((r) => `<tr>
      ${td('Property', `<div style="display:flex;gap:var(--space-3);align-items:center">${r.cover ? `<img src="${esc(safeUrl(r.cover))}" alt="" style="width:56px;height:42px;object-fit:cover;border-radius:4px">` : ''}<div><strong>${esc(r.name)}</strong>${r.is_demo ? ' <span class="tag tag--demo">Demo</span>' : ''}<br><span class="small muted">${esc(r.area)}, ${esc(r.city)}</span></div></div>`)}
      ${td('Type', esc(CATEGORY_LABELS[r.category]))}${td('Status', statusBadge(r.status))}
      ${td('Nightly', money(r.nightly_rate), 'num')}${td('Upcoming', r.upcoming, 'num')}
      ${td('', `<a class="btn btn--outline btn--sm" href="#properties/${r.id}">${icon('edit')} Edit</a>`, 'num')}</tr>`).join('')}
    </tbody></table></div>` : emptyState({ title: 'No properties yet', text: 'Add the first property to start taking bookings.', action: '<a class="btn" href="#properties/new">Add property</a>' });
}

async function propertyEditor({ view, arg }) {
  const isNew = arg === 'new';
  const [amenities, p] = await Promise.all([api.get('/admin/amenities'), isNew ? null : api.get(`/admin/properties/${arg}`)]);
  const v = (k, d = '') => esc(p?.[k] ?? d);
  const ghs = (k) => (p?.[k] != null ? (p[k] / 100).toFixed(2).replace(/\.00$/, '') : '');
  view.innerHTML = `<div>
    ${head(isNew ? 'Add property' : p.name, isNew ? 'Save the details first, then add photographs and publish.' : `${CATEGORY_LABELS[p.category]} in ${p.area}, ${p.city}`,
      `<a class="btn btn--outline btn--sm" href="#properties">Back to properties</a>${!isNew && p.status === 'published' ? `<a class="btn btn--outline btn--sm" href="/properties/${esc(p.slug)}" target="_blank">${icon('eye')} View live</a>` : ''}`)}
    ${p?.is_demo ? '<p class="demo-notice" style="margin-bottom:var(--space-5)">' + icon('info') + ' This is demonstration data. Remove demo data before launch with <code>npm run seed:demo:remove</code>.</p>' : ''}
    <form class="editor" id="property-form" novalidate>
      <section class="editor-section glass"><h2>Basics</h2>
        <div class="form-row form-row--2"><div class="field"><label for="name">Property name</label><input class="input" id="name" name="name" required maxlength="120" value="${v('name')}"></div>
        <div class="field"><label for="category">Category</label><select class="select" id="category" name="category">${Object.entries(CATEGORY_LABELS).map(([k, l]) => `<option value="${k}" ${p?.category === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div></div>
        <div class="field"><label for="summary">Short summary</label><input class="input" id="summary" name="summary" maxlength="280" value="${v('summary')}"><p class="field-hint">One sentence shown on property cards and search results.</p></div>
        <div class="field"><label for="description">Description</label><textarea class="textarea" id="description" name="description" rows="8" maxlength="8000">${v('description')}</textarea></div>
        <label class="check"><input type="checkbox" name="featured" ${p?.featured ? 'checked' : ''}> <span>Feature on the homepage</span></label>
      </section>
      <section class="editor-section glass"><h2>Location</h2>
        <div class="form-row form-row--3"><div class="field"><label for="city">City</label><input class="input" id="city" name="city" required value="${v('city')}"></div>
        <div class="field"><label for="area">Neighbourhood</label><input class="input" id="area" name="area" required value="${v('area')}"></div>
        <div class="field"><label for="region">Region</label><input class="input" id="region" name="region" value="${v('region')}"></div></div>
        <div class="field"><label for="address_line">Street address</label><input class="input" id="address_line" name="address_line" maxlength="200" value="${v('address_line')}"><p class="field-hint">Shared with guests only after their booking is confirmed.</p></div>
        <div class="form-row form-row--2"><div class="field"><label for="latitude">Latitude (optional)</label><input class="input" id="latitude" name="latitude" type="number" step="any" value="${v('latitude')}"></div>
        <div class="field"><label for="longitude">Longitude (optional)</label><input class="input" id="longitude" name="longitude" type="number" step="any" value="${v('longitude')}"></div></div>
      </section>
      <section class="editor-section glass"><h2>Space and capacity</h2>
        <div class="form-row--4"><div class="field"><label for="bedrooms">Bedrooms</label><input class="input" id="bedrooms" name="bedrooms" type="number" min="0" max="30" required value="${v('bedrooms', 1)}"></div>
        <div class="field"><label for="bathrooms">Bathrooms</label><input class="input" id="bathrooms" name="bathrooms" type="number" min="0" max="30" required value="${v('bathrooms', 1)}"></div>
        <div class="field"><label for="living_areas">Living areas</label><input class="input" id="living_areas" name="living_areas" type="number" min="0" max="20" required value="${v('living_areas', 1)}"></div>
        <div class="field"><label for="max_guests">Guest capacity</label><input class="input" id="max_guests" name="max_guests" type="number" min="1" max="50" required value="${v('max_guests', 2)}"></div></div>
        <div class="form-row form-row--2"><div class="field"><label for="check_in_time">Check-in from</label><input class="input" id="check_in_time" name="check_in_time" type="time" required value="${v('check_in_time', '14:00')}"></div>
        <div class="field"><label for="check_out_time">Check-out by</label><input class="input" id="check_out_time" name="check_out_time" type="time" required value="${v('check_out_time', '11:00')}"></div></div>
      </section>
      <section class="editor-section glass"><h2>Pricing (GHS)</h2><p class="muted">The weekly rate is the price for 7 nights; the monthly rate is the price for 30 nights and applies from 28 nights. Guests always get the lowest applicable price.</p>
        <div class="form-row form-row--3"><div class="field"><label for="nightly_rate_ghs">Nightly rate</label><input class="input" id="nightly_rate_ghs" name="nightly_rate_ghs" type="number" min="1" step="0.01" required value="${ghs('nightly_rate')}"></div>
        <div class="field"><label for="weekly_rate_ghs">Weekly rate (optional)</label><input class="input" id="weekly_rate_ghs" name="weekly_rate_ghs" type="number" min="1" step="0.01" value="${ghs('weekly_rate')}"></div>
        <div class="field"><label for="monthly_rate_ghs">Monthly rate (optional)</label><input class="input" id="monthly_rate_ghs" name="monthly_rate_ghs" type="number" min="1" step="0.01" value="${ghs('monthly_rate')}"></div></div>
        <div><h4 style="margin-bottom:var(--space-3)">Additional fees</h4><div id="fee-rows" style="display:grid;gap:var(--space-3)"></div>
        <button class="btn btn--outline btn--sm" type="button" id="add-fee" style="margin-top:var(--space-3)">${icon('plus')} Add fee</button></div>
      </section>
      <section class="editor-section glass"><h2>Amenities</h2>
        <div class="chips" id="amenity-list">${amenities.map((a) => `<label class="chip"><input type="checkbox" name="amenity" value="${esc(a.code)}" ${p?.amenities?.includes(a.code) ? 'checked' : ''}><span>${esc(a.name)}</span></label>`).join('')}</div>
        <div class="toolbar" style="margin:0"><input class="input" id="new-amenity" placeholder="Add another amenity" maxlength="60" aria-label="New amenity name"><button class="btn btn--outline btn--sm" type="button" id="add-amenity">Add</button></div>
      </section>
      <section class="editor-section glass"><h2>House rules</h2>
        <div class="field"><label for="house_rules">One rule per line</label><textarea class="textarea" id="house_rules" name="house_rules" rows="5" maxlength="4000">${v('house_rules')}</textarea></div>
      </section>
      <div class="sticky-actions glass"><span class="small muted">${isNew ? 'New properties are saved as drafts.' : `Status: ${p.status}`}</span><button class="btn" type="submit">${isNew ? 'Save and continue' : 'Save changes'}</button></div>
    </form>
    ${isNew ? '' : `
    <section class="editor-section glass" style="margin-top:var(--space-5)" id="photos"><h2>Photographs</h2><p class="muted">JPEG, PNG or WebP up to 8 MB each. The first photo marked as cover appears on cards. Write short alt text describing each photo.</p>
      <label class="dropzone" id="dropzone">${icon('upload')}<span><strong>Choose photos</strong> or drop them here</span><input type="file" id="photo-input" accept="image/jpeg,image/png,image/webp" multiple class="visually-hidden"></label>
      <div id="upload-progress" aria-live="polite" class="small muted"></div>
      <div class="photo-grid" id="photo-grid"></div>
    </section>
    <section class="editor-section glass" style="margin-top:var(--space-5)"><h2>Availability</h2><p class="muted">Close dates for maintenance or owner use. Booked and closed nights appear crossed out.</p>
      <div class="panel-grid panel-grid--halves" style="margin:0">
        <div style="overflow-x:auto"><div id="admin-calendar"></div></div>
        <div style="display:grid;gap:var(--space-4);align-content:start">
          <form class="form-grid" id="block-form" novalidate>
            <p class="small muted" id="block-hint">Select a date range on the calendar to close it.</p>
            <input type="hidden" name="start_date"><input type="hidden" name="end_date">
            <div class="field"><label for="block-reason">Reason (internal)</label><input class="input" id="block-reason" name="reason" maxlength="200" placeholder="Maintenance"></div>
            <div><button class="btn btn--sm" type="submit" disabled id="block-submit">Close selected dates</button></div>
          </form>
          <div><h4 style="margin-bottom:var(--space-2)">Closed dates</h4><div class="list" id="block-list"></div></div>
          <div><h4 style="margin-bottom:var(--space-2)">Upcoming bookings</h4><div class="list" id="calendar-bookings"></div></div>
        </div>
      </div>
    </section>
    <section class="editor-section glass" style="margin-top:var(--space-5)"><h2>Publishing</h2>
      <p class="muted">Published listings are visible and bookable. Unpublished listings are hidden but keep their bookings. Archived listings are kept for records.</p>
      <div class="button-row" id="status-actions">
        ${p.status !== 'published' ? '<button class="btn" type="button" data-status="published">Publish</button>' : '<button class="btn btn--outline" type="button" data-status="unpublished">Unpublish</button>'}
        ${p.status !== 'archived' ? '<button class="btn btn--outline" type="button" data-status="archived">Archive</button>' : ''}
        ${p.bookings_count === 0 ? '<button class="btn btn--danger" type="button" id="delete-property">Delete permanently</button>' : ''}
      </div>
    </section>`}
  </div>`;

  // Fees
  const feeRows = $('#fee-rows');
  const addFee = (f = {}) => {
    const row = document.createElement('div');
    row.className = 'fee-row';
    row.innerHTML = `<div class="field"><label>Fee name</label><input class="input" data-fee="label" maxlength="80" value="${esc(f.label || '')}" placeholder="Cleaning fee"></div>
      <div class="field"><label>Amount (GHS)</label><input class="input" data-fee="amount_ghs" type="number" min="0" step="0.01" value="${f.amount != null ? f.amount / 100 : ''}"></div>
      <div class="field"><label>Charged</label><select class="select" data-fee="charge_type">${[['per_stay', 'Per stay'], ['per_night', 'Per night'], ['per_guest', 'Per guest']].map(([k, l]) => `<option value="${k}" ${f.charge_type === k ? 'selected' : ''}>${l}</option>`).join('')}</select></div>
      <button class="btn btn--ghost btn--icon" type="button" aria-label="Remove fee" data-remove-fee>${icon('trash')}</button>`;
    feeRows.append(row);
  };
  (p?.fees || []).forEach(addFee);
  $('#add-fee').addEventListener('click', () => addFee());
  feeRows.addEventListener('click', (e) => e.target.closest('[data-remove-fee]')?.closest('.fee-row').remove());

  $('#add-amenity').addEventListener('click', async () => {
    const name = $('#new-amenity').value.trim();
    if (!name) return;
    try {
      const checked = $$('input[name="amenity"]:checked').map((i) => i.value);
      const list = await api.post('/admin/amenities', { name });
      $('#amenity-list').innerHTML = list.map((a) => `<label class="chip"><input type="checkbox" name="amenity" value="${esc(a.code)}" ${checked.includes(a.code) || a.name === name ? 'checked' : ''}><span>${esc(a.name)}</span></label>`).join('');
      $('#new-amenity').value = '';
    } catch (err) { toast(err.message, 'error'); }
  });

  const form = $('#property-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    clearFieldErrors(form);
    const d = formData(form);
    const payload = {
      ...d,
      featured: form.featured.checked,
      amenities: $$('input[name="amenity"]:checked').map((i) => i.value),
      fees: $$('.fee-row').map((r) => Object.fromEntries($$('[data-fee]', r).map((i) => [i.dataset.fee, i.value.trim()]))).filter((f) => f.label || f.amount_ghs),
    };
    delete payload.amenity;
    withLoading(form.querySelector('[type="submit"]'), async () => {
      try {
        const saved = isNew ? await api.post('/admin/properties', payload) : await api.put(`/admin/properties/${p.id}`, payload);
        toast(isNew ? 'Property saved as a draft. Add photographs next.' : 'Changes saved', 'success');
        if (isNew) location.hash = `properties/${saved.id}`;
      } catch (err) {
        if (err.details) showFieldErrors(form, err.details);
        toast(err.message, 'error');
      }
    });
  });

  if (isNew) return;
  initPhotos(p);
  initAvailability(p);
  $('#status-actions').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-status]');
    if (!b) return;
    const status = b.dataset.status;
    if (status === 'archived' && !(await confirmDialog({ title: 'Archive this property?', text: 'It will be hidden from the website and from the property list. Booking history is kept.', confirmLabel: 'Archive' }))) return;
    withLoading(b, async () => {
      try {
        await api.post(`/admin/properties/${p.id}/status`, { status });
        toast(`Property ${status}`, 'success');
        shell.route();
      } catch (err) { toast(err.message, 'error'); }
    });
  });
  $('#delete-property')?.addEventListener('click', async () => {
    if (!(await confirmDialog({ title: 'Delete this property permanently?', text: 'This removes the listing and its photos. This cannot be undone.', confirmLabel: 'Delete', danger: true }))) return;
    try { await api.delete(`/admin/properties/${p.id}`); toast('Property deleted', 'success'); location.hash = 'properties'; } catch (err) { toast(err.message, 'error'); }
  });
}

function initPhotos(p) {
  let images = p.images;
  const grid = $('#photo-grid');
  const paint = () => {
    grid.innerHTML = images.length ? images.map((img, i) => `<figure class="photo ${img.is_cover ? 'is-cover' : ''}" data-img="${img.id}">
      <img src="${esc(safeUrl(img.url))}" alt="${esc(img.alt)}">
      ${img.is_cover ? '<span class="tag photo__cover">Cover</span>' : ''}
      <figcaption class="photo__bar">
        <button type="button" data-act="left" aria-label="Move earlier" ${i === 0 ? 'disabled' : ''}>${icon('chevron-left')}</button>
        <button type="button" data-act="right" aria-label="Move later" ${i === images.length - 1 ? 'disabled' : ''}>${icon('chevron-right')}</button>
        <button type="button" data-act="cover" aria-label="Set as cover">${icon('star')}</button>
        <button type="button" data-act="alt" aria-label="Edit description">${icon('edit')}</button>
        <button type="button" data-act="delete" aria-label="Delete photo">${icon('trash')}</button>
      </figcaption></figure>`).join('') : '<p class="muted">No photographs yet. Listings need at least one photo to be published.</p>';
  };
  paint();
  const update = async (body) => { images = await api.put(`/admin/properties/${p.id}/images`, body); paint(); };
  grid.addEventListener('click', async (e) => {
    const btn = e.target.closest('[data-act]');
    if (!btn) return;
    const id = Number(btn.closest('[data-img]').dataset.img);
    const idx = images.findIndex((i) => i.id === id);
    try {
      if (btn.dataset.act === 'left' || btn.dataset.act === 'right') {
        const order = images.map((i) => i.id);
        const j = idx + (btn.dataset.act === 'left' ? -1 : 1);
        [order[idx], order[j]] = [order[j], order[idx]];
        await update({ order });
      } else if (btn.dataset.act === 'cover') {
        await update({ cover_id: id });
      } else if (btn.dataset.act === 'alt') {
        const alt = await confirmDialog({ title: 'Photo description', text: 'Describe what the photo shows, for screen-reader users.', confirmLabel: 'Save', input: { label: 'Description', placeholder: images[idx].alt } });
        if (alt) await update({ alts: { [id]: alt } });
      } else if (btn.dataset.act === 'delete') {
        if (!(await confirmDialog({ title: 'Delete this photo?', text: 'It will be removed from the listing.', confirmLabel: 'Delete', danger: true }))) return;
        images = await api.delete(`/admin/properties/${p.id}/images/${id}`);
        paint();
      }
    } catch (err) { toast(err.message, 'error'); }
  });

  const input = $('#photo-input');
  const progress = $('#upload-progress');
  const upload = async (files) => {
    const list = [...files].filter((f) => /^image\/(jpeg|png|webp)$/.test(f.type));
    if (!list.length) return toast('Choose JPEG, PNG or WebP images.', 'error');
    for (let i = 0; i < list.length; i++) {
      const f = list[i];
      if (f.size > 8 * 1024 * 1024) { toast(`${f.name} is larger than 8 MB`, 'error'); continue; }
      progress.textContent = `Uploading ${i + 1} of ${list.length}: ${f.name}`;
      try {
        images = await api.upload(`/admin/properties/${p.id}/images?alt=${encodeURIComponent(`${p.name} — photo`)}`, f);
        paint();
      } catch (err) { toast(`${f.name}: ${err.message}`, 'error'); }
    }
    progress.textContent = '';
    input.value = '';
  };
  input.addEventListener('change', () => upload(input.files));
  const dz = $('#dropzone');
  dz.addEventListener('dragover', (e) => { e.preventDefault(); dz.classList.add('is-over'); });
  dz.addEventListener('dragleave', () => dz.classList.remove('is-over'));
  dz.addEventListener('drop', (e) => { e.preventDefault(); dz.classList.remove('is-over'); upload(e.dataTransfer.files); });
}

async function initAvailability(p) {
  const form = $('#block-form');
  const bookingsList = await api.get(`/admin/properties/${p.id}/calendar`);
  const blockedNights = (blocks) => {
    const set = new Set();
    for (const r of [...blocks.map((b) => ({ check_in: b.start_date, check_out: b.end_date })), ...bookingsList.filter((b) => b.status !== 'completed')]) {
      for (let d = r.check_in; d < r.check_out; d = new Date(Date.parse(`${d}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)) set.add(d);
    }
    return set;
  };
  const cal = new RangeCalendar($('#admin-calendar'), {
    minDate: todayIso(), maxNights: 365, unavailable: blockedNights(p.blocks), months: 1,
    onChange: (s, e) => {
      form.start_date.value = s || '';
      form.end_date.value = e || '';
      $('#block-submit').disabled = !(s && e);
      $('#block-hint').textContent = s && e ? `Close ${dateRangeLabel(s, e)} (${plural(Math.round((Date.parse(e) - Date.parse(s)) / 86_400_000), 'night')})` : 'Select a date range on the calendar to close it.';
    },
  });
  const paintBlocks = (blocks) => {
    $('#block-list').innerHTML = blocks.length ? blocks.map((b) => `<div class="list__row"><span>${dateRangeLabel(b.start_date, b.end_date)}<small>${esc(b.reason || 'No reason given')}</small></span><button class="btn btn--ghost btn--sm" type="button" data-unblock="${b.id}">Reopen</button></div>`).join('') : '<p class="small muted">No closed dates.</p>';
    cal.setUnavailable(blockedNights(blocks));
  };
  paintBlocks(p.blocks);
  $('#calendar-bookings').innerHTML = bookingsList.filter((b) => b.status !== 'completed').slice(0, 8).map((b) => `<div class="list__row"><span>${esc(b.guest_name)}<small>${esc(b.reference)}</small></span><span class="small">${dateRangeLabel(b.check_in, b.check_out)} ${statusBadge(b.status)}</span></div>`).join('') || '<p class="small muted">No upcoming bookings.</p>';
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    withLoading($('#block-submit'), async () => {
      try {
        const updated = await api.post(`/admin/properties/${p.id}/blocks`, formData(form));
        cal.clear();
        form.reason.value = '';
        paintBlocks(updated.blocks);
        toast('Dates closed', 'success');
      } catch (err) { toast(err.message, 'error'); }
    });
  });
  $('#block-list').addEventListener('click', async (e) => {
    const b = e.target.closest('[data-unblock]');
    if (!b) return;
    try { const updated = await api.delete(`/admin/properties/${p.id}/blocks/${b.dataset.unblock}`); paintBlocks(updated.blocks); toast('Dates reopened', 'success'); } catch (err) { toast(err.message, 'error'); }
  });
}

// ======================================================================== Refunds
async function refunds({ view }) {
  const rows = await api.get('/admin/refunds');
  view.innerHTML = `<div>${head('Refunds', 'Approve to pay out through the payment provider, or mark as refunded if you returned the money another way.')}
    ${rows.length ? `<div class="table-wrap"><table class="table table--cards"><thead><tr><th>Booking</th><th>Reason</th><th>Payment</th><th>Status</th><th class="num">Amount</th><th></th></tr></thead><tbody>
    ${rows.map((r) => `<tr>${td('Booking', `<strong>${esc(r.booking_reference)}</strong><br><span class="small muted">${esc(r.guest_name)}, ${formatDateTime(r.created_at)}</span>`)}
      ${td('Reason', `${esc(r.reason)}${r.notes ? `<br><span class="small muted">${esc(r.notes)}</span>` : ''}`)}${td('Payment', `${esc(r.provider)}${r.channel ? `, ${esc(r.channel)}` : ''}`)}
      ${td('Status', statusBadge(r.status))}${td('Amount', money(r.amount, true), 'num')}
      ${td('', ['requested', 'failed'].includes(r.status) ? `<div class="button-row" style="justify-content:flex-end"><button class="btn btn--sm" type="button" data-refund="${r.id}" data-action="approve">Refund via provider</button><button class="btn btn--outline btn--sm" type="button" data-refund="${r.id}" data-action="mark_completed">Mark refunded</button><button class="btn btn--danger btn--sm" type="button" data-refund="${r.id}" data-action="reject">Reject</button></div>` : '', 'num')}</tr>`).join('')}
    </tbody></table></div>` : emptyState({ title: 'No refunds', text: 'Refund requests from cancellations appear here.' })}</div>`;
  view.firstElementChild.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-refund]');
    if (!b) return;
    const action = b.dataset.action;
    const labels = { approve: ['Refund through the payment provider?', 'The amount is returned to the guest’s original payment method.', 'Refund now'], mark_completed: ['Mark as refunded?', 'Use this only if the money was returned outside the payment provider.', 'Mark refunded'], reject: ['Reject this refund?', 'The guest will not receive this refund.', 'Reject'] };
    const notes = await confirmDialog({ title: labels[action][0], text: labels[action][1], confirmLabel: labels[action][2], danger: action === 'reject', input: { label: 'Internal note (optional)' } });
    if (notes === null) return;
    withLoading(b, async () => {
      try { await api.post(`/admin/refunds/${b.dataset.refund}/process`, { action, notes }); toast('Refund updated', 'success'); shell.route(); } catch (err) { toast(err.message, 'error'); }
    });
  });
}

// ======================================================================== Payments
async function payments({ view, arg }) {
  const p = hashParams(arg);
  const filters = { q: p.get('q'), status: p.get('status'), from: p.get('from'), to: p.get('to') };
  view.innerHTML = `<div>${head('Payments', 'All payment attempts and their verification status.', `<a class="btn btn--outline btn--sm" href="/api/admin/payments/export.csv${toQuery(filters)}" download>${icon('download')} Export CSV</a>`)}
    <form class="toolbar" id="pay-filters"><input class="input" type="search" name="q" placeholder="Reference or guest" value="${esc(p.get('q') || '')}" aria-label="Search payments">
      <select class="select" name="status" aria-label="Status"><option value="">All statuses</option>${['success', 'pending', 'initialized', 'failed', 'abandoned', 'refunded', 'partially_refunded'].map((s) => `<option value="${s}" ${p.get('status') === s ? 'selected' : ''}>${s.replace(/_/g, ' ')}</option>`).join('')}</select>
      <input class="input" type="date" name="from" value="${esc(p.get('from') || '')}" aria-label="From date"><input class="input" type="date" name="to" value="${esc(p.get('to') || '')}" aria-label="To date"></form>
    ${can('bookings.manage') ? '<div id="momo-verify"></div>' : ''}
    <div id="pay-table"><div class="loader"><span class="spinner"></span></div></div></div>`;
  if (can('bookings.manage')) momoVerifyPanel();
  const form = $('#pay-filters');
  const apply = () => { location.hash = `payments/${new URLSearchParams(Object.entries(formData(form)).filter(([, x]) => x))}`; };
  form.addEventListener('change', apply);
  form.addEventListener('submit', (e) => { e.preventDefault(); apply(); });
  const res = await api.get(`/admin/payments${toQuery({ ...filters, page: p.get('page') })}`);
  $('#pay-table').innerHTML = res.items.length ? `<div class="table-wrap"><table class="table table--cards"><thead><tr><th>Date</th><th>Payment reference</th><th>Booking</th><th>Provider</th><th>Status</th><th class="num">Amount</th><th class="num">Refunded</th></tr></thead><tbody>
    ${res.items.map((r) => `<tr>${td('Date', formatDateTime(r.created_at))}${td('Payment reference', `${esc(r.reference)}${r.provider_transaction_id ? `<br><span class="small muted">Gateway ID ${esc(r.provider_transaction_id)}</span>` : ''}`)}
      ${td('Booking', `<a class="link" href="#bookings/q=${encodeURIComponent(r.booking_reference)}">${esc(r.booking_reference)}</a><br><span class="small muted">${esc(r.guest_name)}</span>`)}
      ${td('Provider', `${esc(r.provider)}${r.channel ? `<br><span class="small muted">${esc(r.channel)}</span>` : ''}`)}${td('Status', statusBadge(r.status))}
      ${td('Amount', money(r.amount, true), 'num')}${td('Refunded', r.amount_refunded ? money(r.amount_refunded, true) : '—', 'num')}</tr>`).join('')}
    </tbody></table></div>${pager(res, (n) => { const x = new URLSearchParams(p); x.set('page', n); return `#payments/${x}`; })}` : emptyState({ title: 'No payments found', text: 'Payments appear here once guests start checking out.' });
}

// Mobile Money sent straight to the business wallet: check the wallet, then approve or reject.
async function momoVerifyPanel() {
  const box = $('#momo-verify');
  if (!box) return;
  const rows = await api.get('/admin/payments/awaiting').catch(() => []);
  if (!rows.length) { box.innerHTML = ''; return; }
  const NET = { mtn: 'MTN MoMo', telecel: 'Telecel Cash', at: 'AT Money' };
  box.innerHTML = `<div class="glass glass--pad" style="margin-bottom:var(--space-5);display:grid;gap:var(--space-3)">
    <div><h2 style="font-size:var(--step-2)">Payments to verify</h2><p class="small muted">Look in your Mobile Money wallet or bank account for the amount and booking reference below, then approve it to confirm the booking, or reject it.</p></div>
    <div class="table-wrap"><table class="table table--cards"><thead><tr><th>Received</th><th>Guest and booking</th><th>Method</th><th>Paid from</th><th>Look for reference</th><th class="num">Amount</th><th></th></tr></thead><tbody>
    ${rows.map((r) => {
      const bank = r.provider === 'bank_transfer';
      return `<tr>${td('Received', formatDateTime(r.created_at))}
      ${td('Guest and booking', `<strong>${esc(r.guest_name)}</strong><br><span class="small muted">${esc(r.property_name)}</span>`)}
      ${td('Method', bank ? `Bank transfer<br><span class="small muted">${esc(r.sender_network)}</span>` : esc(NET[r.sender_network] || r.sender_network))}
      ${td('Paid from', `<strong>${esc(bank ? r.sender_number : (r.sender_number || '').replace(/^\+233/, '0'))}</strong>`)}
      ${td('Look for reference', `<strong>${esc(r.booking_reference)}</strong>`)}
      ${td('Amount', `<strong>${money(r.amount, true)}</strong>`, 'num')}
      ${td('', `<div class="button-row" style="justify-content:flex-end"><button class="btn btn--sm" type="button" data-approve="${r.id}">Approve</button><button class="btn btn--outline btn--sm" type="button" data-reject="${r.id}">Reject</button></div>`)}</tr>`;
    }).join('')}
    </tbody></table></div></div>`;
  box.onclick = async (e) => {
    const ok = e.target.closest('[data-approve]');
    const no = e.target.closest('[data-reject]');
    if (ok) {
      const row = rows.find((r) => String(r.id) === ok.dataset.approve);
      const confirmed = await confirmDialog({ title: 'Approve this payment?', text: `Only approve if ${money(row.amount, true)} from ${row.provider === 'bank_transfer' ? row.sender_number : (row.sender_number || '').replace(/^\+233/, '0')} (reference ${row.booking_reference}) is in your ${row.provider === 'bank_transfer' ? 'account' : 'wallet'}. The booking will be confirmed and the guest gets their confirmation and receipt.`, confirmLabel: 'Approve and confirm' });
      if (!confirmed) return;
      try { await api.post(`/admin/payments/${row.id}/approve`, {}); toast('Payment approved. Booking confirmed.', 'success'); shell.route(); } catch (err) { toast(err.message, 'error'); }
    }
    if (no) {
      const row = rows.find((r) => String(r.id) === no.dataset.reject);
      const reason = await confirmDialog({ title: 'Reject this payment?', text: 'The guest will be told the payment could not be verified and can try again while the dates are held.', confirmLabel: 'Reject payment', danger: true, input: { label: 'Reason (sent to the guest)', placeholder: 'For example: no matching payment received' } });
      if (reason === null) return;
      try { await api.post(`/admin/payments/${row.id}/reject`, { reason: reason || 'No matching payment received' }); toast('Payment rejected', 'success'); shell.route(); } catch (err) { toast(err.message, 'error'); }
    }
  };
}

// ======================================================================== Reports
async function reports({ view, arg }) {
  const p = hashParams(arg);
  const r = await api.get(`/admin/reports${toQuery({ from: p.get('from'), to: p.get('to') })}`);
  const maxRev = Math.max(1, ...r.revenue.map((m) => m.gross - m.refunded));
  view.innerHTML = `<div>${head('Reports', `Performance from ${formatDate(r.from)} to ${formatDate(r.to)}.`)}
    <form class="toolbar" id="report-range"><label class="small muted report-label" for="r-from">From</label><input class="input" type="date" id="r-from" name="from" aria-label="From date" value="${esc(r.from)}"><label class="small muted report-label" for="r-to">To</label><input class="input" type="date" id="r-to" name="to" aria-label="To date" value="${esc(r.to)}"><button class="btn btn--sm" type="submit">Update</button></form>
    <div class="stat-grid">
      ${statCard('Net revenue', money(r.totals.gross - r.totals.refunded), 'card', `${money(r.totals.gross)} gross, ${money(r.totals.refunded)} refunded`)}
      ${statCard('Bookings', r.totals.bookings, 'calendar', 'By check-in date')}
      ${statCard('Nights booked', r.totals.nights, 'bed')}
      ${statCard('Occupancy', `${r.totals.occupancy}%`, 'chart', `Across ${plural(r.properties.length, 'listing')}, ${r.days} days`)}
    </div>
    <div class="panel-grid panel-grid--2">
      <section class="panel glass"><div class="panel__head"><h2>Monthly revenue</h2></div>
        ${r.revenue.length ? `<div class="bars" role="img" aria-label="Net revenue by month">${r.revenue.map((m) => `<div class="bar"><span class="bar__value">${money(m.gross - m.refunded)}</span><span class="bar__track"><span class="bar__fill" style="height:${Math.round(((m.gross - m.refunded) / maxRev) * 100)}%"></span></span><span class="bar__label">${esc(monthLabel(m.month))}</span></div>`).join('')}</div>` : '<p class="muted">No verified payments in this period.</p>'}
      </section>
      <section class="panel glass"><div class="panel__head"><h2>Payments by channel</h2></div>
        ${r.channels.length ? `<div class="list">${r.channels.map((c) => `<div class="list__row"><span>${esc(c.channel.replace(/_/g, ' '))}<small>${plural(c.n, 'payment')}</small></span><strong>${money(c.amount)}</strong></div>`).join('')}</div>` : '<p class="muted">No payments yet.</p>'}
        <h4>Booking outcomes</h4>
        ${r.status_breakdown.length ? `<div class="list">${r.status_breakdown.map((s) => `<div class="list__row">${statusBadge(s.status)}<strong>${s.n}</strong></div>`).join('')}</div>` : '<p class="muted small">No bookings in this period.</p>'}
      </section>
    </div>
    <section class="panel glass" style="margin-top:var(--space-4)"><div class="panel__head"><h2>Property performance</h2></div>
      ${r.properties.length ? `<div class="table-wrap"><table class="table table--cards"><thead><tr><th>Property</th><th class="num">Bookings</th><th class="num">Nights</th><th>Occupancy</th><th class="num">Booked value</th></tr></thead><tbody>
        ${r.properties.map((x) => `<tr>${td('Property', `${esc(x.name)}<br><span class="small muted">${esc(x.area)}</span>`)}${td('Bookings', x.bookings, 'num')}${td('Nights', x.booked_nights, 'num')}
          ${td('Occupancy', `<div style="display:flex;align-items:center;gap:var(--space-3)"><span class="meter" style="flex:1"><span style="width:${Math.min(100, x.occupancy)}%"></span></span><span class="small">${x.occupancy}%</span></div>`)}${td('Booked value', money(x.booked_value), 'num')}</tr>`).join('')}
      </tbody></table></div>` : '<p class="muted">No active properties.</p>'}
    </section>
    <section class="panel glass" style="margin-top:var(--space-4)"><div class="panel__head"><h2>Monthly performance</h2></div>
      ${r.monthly.length ? `<div class="table-wrap"><table class="table table--cards"><thead><tr><th>Month</th><th class="num">Bookings</th><th class="num">Nights</th><th class="num">Cancelled</th><th class="num">Expired</th><th class="num">Booked value</th></tr></thead><tbody>
        ${r.monthly.map((m) => `<tr>${td('Month', esc(monthLabel(m.month)))}${td('Bookings', m.bookings, 'num')}${td('Nights', m.nights, 'num')}${td('Cancelled', m.cancelled, 'num')}${td('Expired', m.expired, 'num')}${td('Booked value', money(m.booked_value), 'num')}</tr>`).join('')}
      </tbody></table></div>` : '<p class="muted">No bookings in this period.</p>'}
    </section></div>`;
  $('#report-range').addEventListener('submit', (e) => { e.preventDefault(); location.hash = `reports/${new URLSearchParams(formData(e.target))}`; });
}

// ======================================================================== Customers
async function customers({ view, arg }) {
  const p = hashParams(arg);
  view.innerHTML = `<div>${head('Guests', 'Everyone who has booked, grouped by email. Guests book without an account.')}
    <form class="toolbar" id="cust-filters"><input class="input" type="search" name="q" placeholder="Name, email or phone" value="${esc(p.get('q') || '')}" aria-label="Search customers"></form>
    <div id="cust-table"><div class="loader"><span class="spinner"></span></div></div></div>`;
  const form = $('#cust-filters');
  const apply = () => { location.hash = `customers/${new URLSearchParams(Object.entries(formData(form)).filter(([, x]) => x))}`; };
  form.q.addEventListener('input', debounce(apply, 450));
  form.addEventListener('submit', (e) => { e.preventDefault(); apply(); });
  const res = await api.get(`/admin/customers${toQuery({ q: p.get('q'), page: p.get('page') })}`);
  $('#cust-table').innerHTML = res.items.length ? `<div class="table-wrap"><table class="table table--cards"><thead><tr><th>Guest</th><th>Phone</th><th>Last booking</th><th class="num">Stays</th><th class="num">Bookings</th><th class="num">Lifetime value</th></tr></thead><tbody>
    ${res.items.map((c) => `<tr class="is-clickable" data-customer="${esc(c.email)}" tabindex="0">${td('Guest', `<strong>${esc(c.full_name)}</strong><br><span class="small muted">${esc(c.email)}</span>`)}
      ${td('Phone', esc(c.phone || '—'))}${td('Last booking', formatDate(c.last_booking_at))}${td('Stays', c.stays || 0, 'num')}${td('Bookings', c.bookings, 'num')}${td('Lifetime value', money(c.lifetime_value), 'num')}</tr>`).join('')}
    </tbody></table></div>${pager(res, (n) => { const x = new URLSearchParams(p); x.set('page', n); return `#customers/${x}`; })}` : emptyState({ title: 'No customers found', text: p.get('q') ? 'Try another search.' : 'Guests appear here after their first reservation.' });
  if (p.get('q')) form.q.focus();
  $('#cust-table').addEventListener('click', (e) => { const r = e.target.closest('[data-customer]'); if (r) openCustomer(r.dataset.customer); });
  $('#cust-table').addEventListener('keydown', (e) => { const r = e.target.closest('[data-customer]'); if (r && e.key === 'Enter') openCustomer(r.dataset.customer); });
}

async function openCustomer(email) {
  const m = openModal({ title: 'Guest', wide: true, content: '<div class="loader"><span class="spinner"></span></div>' });
  const body = m.el.querySelector('.modal__body');
  const { customer: c, bookings: rows } = await api.get(`/admin/customers/${encodeURIComponent(email)}`);
  m.el.querySelector('.modal__title').textContent = c.full_name;
  body.innerHTML = `<div style="display:grid;gap:var(--space-5)">
    <dl class="kv"><dt>Email</dt><dd><a class="link" href="mailto:${esc(c.email)}">${esc(c.email)}</a></dd><dt>Phone</dt><dd>${esc(c.phone || '—')}</dd><dt>First booking</dt><dd>${formatDate(c.created_at)}</dd><dt>Last booking</dt><dd>${formatDateTime(c.last_booking_at)}</dd><dt>Stays</dt><dd>${c.stays || 0}</dd><dt>Lifetime value</dt><dd>${money(c.lifetime_value, true)}</dd></dl>
    <div><h4 style="margin-bottom:var(--space-3)">Booking history</h4>${rows.length ? bookingTable(rows) : '<p class="muted">No bookings.</p>'}</div></div>`;
}

// ======================================================================== Reviews & messages
async function reviews({ view }) {
  const rows = await api.get('/admin/reviews');
  view.innerHTML = `<div>${head('Reviews', 'Guests can review completed stays. Approved reviews appear on the property page; featured ones also appear on the homepage.')}
    ${rows.length ? `<div style="display:grid;gap:var(--space-3)">${rows.map((r) => `<article class="panel glass">
      <div class="panel__head"><div><strong>${esc(r.full_name)}</strong> <span class="muted small">on ${esc(r.property_name)}, ${esc(r.booking_reference)}</span></div><div class="button-row">${statusBadge(r.status)}${r.featured ? '<span class="badge">Featured</span>' : ''}</div></div>
      <p><span class="stars" aria-label="${r.rating} of 5">${'★'.repeat(r.rating)}${'☆'.repeat(5 - r.rating)}</span></p>
      <p>${esc(r.comment)}</p>
      <div class="button-row">
        ${r.status !== 'approved' ? `<button class="btn btn--sm" type="button" data-review="${r.id}" data-status="approved">Approve</button>` : ''}
        ${r.status === 'approved' ? `<button class="btn btn--outline btn--sm" type="button" data-review="${r.id}" data-status="approved" data-featured="${!r.featured}">${r.featured ? 'Remove from homepage' : 'Feature on homepage'}</button>` : ''}
        ${r.status !== 'rejected' ? `<button class="btn btn--danger btn--sm" type="button" data-review="${r.id}" data-status="rejected">Reject</button>` : ''}
      </div></article>`).join('')}</div>` : emptyState({ title: 'No reviews yet', text: 'Reviews submitted by guests after completed stays will appear here for moderation.' })}</div>`;
  view.firstElementChild.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-review]');
    if (!b) return;
    try { await api.post(`/admin/reviews/${b.dataset.review}`, { status: b.dataset.status, featured: b.dataset.featured === 'true' }); toast('Review updated', 'success'); shell.route(); } catch (err) { toast(err.message, 'error'); }
  });
}

async function messages({ view }) {
  const rows = await api.get('/admin/messages');
  view.innerHTML = `<div>${head('Messages', 'Messages sent through the contact form.')}
    ${rows.length ? `<div style="display:grid;gap:var(--space-3)">${rows.map((m) => `<article class="panel glass">
      <div class="panel__head"><div><strong>${esc(m.subject)}</strong><p class="small muted">${esc(m.name)}, ${esc(m.email)}${m.phone ? `, ${esc(m.phone)}` : ''}, ${formatDateTime(m.created_at)}</p></div>${statusBadge(m.status)}</div>
      <p style="white-space:pre-line">${esc(m.message)}</p>
      <div class="button-row"><a class="btn btn--sm" href="mailto:${esc(m.email)}?subject=${encodeURIComponent(`Re: ${m.subject}`)}">Reply by email</a>
        <button class="btn btn--outline btn--sm" type="button" data-message="${m.id}" data-status="${m.status === 'new' ? 'handled' : 'new'}">${m.status === 'new' ? 'Mark as handled' : 'Mark as new'}</button></div>
    </article>`).join('')}</div>` : emptyState({ title: 'No messages', text: 'Contact form messages will appear here.' })}</div>`;
  view.firstElementChild.addEventListener('click', async (e) => {
    const b = e.target.closest('[data-message]');
    if (!b) return;
    try { await api.post(`/admin/messages/${b.dataset.message}`, { status: b.dataset.status }); shell.route(); } catch (err) { toast(err.message, 'error'); }
  });
}

// ======================================================================== Staff
async function staff({ view }) {
  const data = await api.get('/admin/staff');
  const permList = (selected = [], disabled = false) => `<div class="perm-list">${Object.entries(data.permissions).map(([k, label]) => `<label class="check"><input type="checkbox" name="permissions" value="${k}" ${selected.includes(k) ? 'checked' : ''} ${disabled ? 'disabled' : ''}><span>${esc(label)}</span></label>`).join('')}</div>`;
  view.innerHTML = `<div>${head('Staff & access', 'Administrators have every permission. Staff only get the permissions you assign.', '<button class="btn btn--sm" type="button" id="add-staff">' + icon('plus') + ' Add staff member</button>')}
    <div class="table-wrap"><table class="table table--cards"><thead><tr><th>Name</th><th>Role</th><th>Permissions</th><th>Status</th><th>Last login</th><th></th></tr></thead><tbody>
      ${data.items.map((s) => `<tr>${td('Name', `<strong>${esc(s.full_name)}</strong><br><span class="small muted">${esc(s.email)}</span>`)}${td('Role', s.role === 'admin' ? 'Administrator' : 'Staff')}
        ${td('Permissions', s.role === 'admin' ? 'All' : s.permissions.length ? esc(s.permissions.map((x) => x.split('.')[0]).join(', ')) : 'None')}
        ${td('Status', statusBadge(s.status))}${td('Last login', s.last_login_at ? formatDateTime(s.last_login_at) : 'Never')}
        ${td('', s.id === user.id ? '<span class="small muted">You</span>' : `<button class="btn btn--outline btn--sm" type="button" data-staff="${s.id}">Manage</button>`, 'num')}</tr>`).join('')}
    </tbody></table></div></div>`;

  $('#add-staff').addEventListener('click', () => {
    const m = openModal({
      title: 'Add staff member', wide: true,
      content: `<form class="form-grid" id="staff-form" novalidate>
        <div class="form-row form-row--2"><div class="field"><label for="s-name">Full name</label><input class="input" id="s-name" name="full_name" required></div><div class="field"><label for="s-email">Email</label><input class="input" id="s-email" name="email" type="email" required></div></div>
        <div class="form-row form-row--2"><div class="field"><label for="s-phone">Phone (optional)</label><input class="input" id="s-phone" name="phone" type="tel"></div><div class="field"><label for="s-password">Temporary password</label><input class="input" id="s-password" name="password" type="text" required minlength="10" autocomplete="off"><p class="field-hint">Share it privately. They should change it after first login.</p></div></div>
        ${user.role === 'admin' ? '<div class="field"><label for="s-role">Role</label><select class="select" id="s-role" name="role"><option value="staff">Staff</option><option value="admin">Administrator (all permissions)</option></select></div>' : '<input type="hidden" name="role" value="staff">'}
        <fieldset class="field" style="border:0;padding:0"><legend class="label" style="margin-bottom:var(--space-3)">Permissions for staff</legend>${permList(['bookings.manage'])}</fieldset>
        <div class="modal__actions"><button class="btn btn--outline" type="button" data-close>Cancel</button><button class="btn" type="submit">Create account</button></div></form>`,
    });
    const form = m.el.querySelector('#staff-form');
    form.addEventListener('submit', (e) => {
      e.preventDefault();
      clearFieldErrors(form);
      const d = formData(form);
      d.permissions = $$('input[name="permissions"]:checked', form).map((i) => i.value);
      withLoading(form.querySelector('[type="submit"]'), async () => {
        try { await api.post('/admin/staff', d); toast('Staff account created', 'success'); m.close(); shell.route(); } catch (err) { if (err.details) showFieldErrors(form, err.details); toast(err.message, 'error'); }
      });
    });
  });

  view.firstElementChild.addEventListener('click', (e) => {
    const b = e.target.closest('[data-staff]');
    if (!b) return;
    const s = data.items.find((x) => x.id === Number(b.dataset.staff));
    const m = openModal({
      title: s.full_name, wide: true,
      content: `<form class="form-grid" id="staff-edit" novalidate>
        <p class="muted">${esc(s.email)}, ${s.role === 'admin' ? 'administrator' : 'staff'}</p>
        ${s.role === 'staff' ? `<fieldset class="field" style="border:0;padding:0"><legend class="label" style="margin-bottom:var(--space-3)">Permissions</legend>${permList(s.permissions)}</fieldset>` : '<p class="small muted">Administrators have every permission.</p>'}
        <div class="field"><label for="se-status">Account status</label><select class="select" id="se-status" name="status"><option value="active" ${s.status === 'active' ? 'selected' : ''}>Active</option><option value="suspended" ${s.status === 'suspended' ? 'selected' : ''}>Suspended (cannot log in)</option></select></div>
        <div class="modal__actions"><button class="btn btn--outline" type="button" data-close>Cancel</button><button class="btn" type="submit">Save</button></div></form>`,
    });
    const form = m.el.querySelector('#staff-edit');
    form.addEventListener('submit', (ev) => {
      ev.preventDefault();
      withLoading(form.querySelector('[type="submit"]'), async () => {
        try { await api.put(`/admin/staff/${s.id}`, { status: form.status.value, permissions: $$('input[name="permissions"]:checked', form).map((i) => i.value) }); toast('Access updated', 'success'); m.close(); shell.route(); } catch (err) { toast(err.message, 'error'); }
      });
    });
  });
}

// ======================================================================== Settings
async function settings({ view }) {
  const s = await api.get('/admin/settings');
  view.innerHTML = `<div>${head('Settings', 'Company details shown on the website, and booking policy.')}
    <form class="editor" id="settings-form" novalidate>
      <section class="editor-section glass"><h2>Contact details</h2><p class="muted">Shown in the footer and on the contact page. Leave a field empty to hide it.</p>
        <div class="form-row form-row--2"><div class="field"><label for="company_name">Company name</label><input class="input" id="company_name" name="company_name" required value="${esc(s.company_name)}"></div>
        <div class="field"><label for="contact_email">Email</label><input class="input" id="contact_email" name="contact_email" type="email" value="${esc(s.contact_email)}"></div></div>
        <div class="form-row form-row--2"><div class="field"><label for="contact_phone">Phone</label><input class="input" id="contact_phone" name="contact_phone" type="tel" value="${esc(s.contact_phone)}"></div>
        <div class="field"><label for="whatsapp_number">WhatsApp number</label><input class="input" id="whatsapp_number" name="whatsapp_number" type="tel" placeholder="+233…" value="${esc(s.whatsapp_number)}"></div></div>
        <div class="form-row form-row--2"><div class="field"><label for="office_address">Office address</label><input class="input" id="office_address" name="office_address" value="${esc(s.office_address)}"></div>
        <div class="field"><label for="office_hours">Office hours</label><input class="input" id="office_hours" name="office_hours" placeholder="Mon–Sat, 8 am – 6 pm" value="${esc(s.office_hours)}"></div></div>
      </section>
      <section class="editor-section glass"><h2>Social media</h2>
        <div class="form-row form-row--2">${['instagram', 'facebook', 'x', 'tiktok', 'linkedin'].map((k) => `<div class="field"><label for="social-${k}">${k === 'x' ? 'X (Twitter)' : k[0].toUpperCase() + k.slice(1)}</label><input class="input" id="social-${k}" name="social_links.${k}" type="url" placeholder="https://" value="${esc(s.social_links?.[k] || '')}"></div>`).join('')}</div>
      </section>
      <section class="editor-section glass"><h2>Booking policy</h2>
        <div class="form-row form-row--3"><div class="field"><label for="payment_hold_minutes">Payment deadline (minutes)</label><input class="input" id="payment_hold_minutes" name="payment_hold_minutes" type="number" min="10" max="1440" value="${esc(s.payment_hold_minutes)}"><p class="field-hint">How long unpaid reservations hold dates.</p></div>
        <div class="field"><label for="free_cancellation_hours">Free cancellation (hours before check-in)</label><input class="input" id="free_cancellation_hours" name="free_cancellation_hours" type="number" min="0" max="720" value="${esc(s.free_cancellation_hours)}"></div>
        <div class="field"><label for="late_cancellation_refund_percent">Late cancellation refund (%)</label><input class="input" id="late_cancellation_refund_percent" name="late_cancellation_refund_percent" type="number" min="0" max="100" value="${esc(s.late_cancellation_refund_percent)}"></div></div>
        <p class="small muted">Fixed rules: stays of 1 to 30 nights, booked at least 24 hours before check-in.</p>
      </section>
      <section class="editor-section glass"><h2>Frequently asked questions</h2><div id="faq-rows" style="display:grid;gap:var(--space-3)"></div><div><button class="btn btn--outline btn--sm" type="button" id="add-faq">${icon('plus')} Add question</button></div></section>
      <div class="sticky-actions glass"><span class="small muted">Changes apply immediately on the website.</span><button class="btn" type="submit">Save settings</button></div>
    </form></div>`;
  const faqRows = $('#faq-rows');
  const addFaq = (f = { q: '', a: '' }) => {
    const row = document.createElement('div');
    row.className = 'fee-row';
    row.style.gridTemplateColumns = '1fr auto';
    row.innerHTML = `<div style="display:grid;gap:var(--space-3)"><input class="input" data-faq="q" placeholder="Question" maxlength="200" value="${esc(f.q)}" aria-label="Question"><textarea class="textarea" data-faq="a" rows="2" placeholder="Answer" maxlength="2000" aria-label="Answer">${esc(f.a)}</textarea></div><button class="btn btn--ghost btn--icon" type="button" aria-label="Remove question" data-remove-faq>${icon('trash')}</button>`;
    faqRows.append(row);
  };
  (s.faqs || []).forEach(addFaq);
  $('#add-faq').addEventListener('click', () => addFaq());
  faqRows.addEventListener('click', (e) => e.target.closest('[data-remove-faq]')?.closest('.fee-row').remove());
  const form = $('#settings-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    clearFieldErrors(form);
    const d = formData(form);
    const payload = { social_links: {}, faqs: $$('.fee-row', faqRows).map((r) => ({ q: $('[data-faq="q"]', r).value, a: $('[data-faq="a"]', r).value })) };
    for (const [k, v] of Object.entries(d)) {
      if (k.startsWith('social_links.')) payload.social_links[k.split('.')[1]] = v; else payload[k] = v;
    }
    withLoading(form.querySelector('[type="submit"]'), async () => {
      try { await api.put('/admin/settings', payload); toast('Settings saved', 'success'); } catch (err) { if (err.details) showFieldErrors(form, err.details); toast(err.message, 'error'); }
    });
  });
}

// ======================================================================== Start
await shell.route();
api.get('/admin/overview').then(({ counts }) => {
  if (can('refunds.process')) shell.setCount('refunds', counts.refunds_requested);
  if (can('content.manage')) { shell.setCount('reviews', counts.reviews_pending); shell.setCount('messages', counts.messages_new); }
}).catch(() => {});
