// Administration: one console for bookings, payments and receipts, invoices, residences and analytics.
// Staff/admin only; the server enforces this on /admin and on every API call.
import { api, toQuery } from './api.js';
import { requireLogin } from './app.js';
import { RangeCalendar } from './calendar.js';
import { confirmDialog, emptyState, openModal, statusBadge, toast } from './components.js';
import { renderOgCard } from './og-card.js';
import { printReceipt } from './receipt.js';
import { $, $$, CATEGORY_LABELS, clearFieldErrors, dateRangeLabel, debounce, esc, formatDate, formatDateTime, formatShort, formData, icon, money, plural, safeUrl, showFieldErrors, todayIso, withLoading } from './utils.js';

const user = await requireLogin();
if (user.role === 'customer') { location.replace('/bookings'); await new Promise(() => {}); }
const can = (perm) => user.permissions.includes(perm);
// Paystack is on hold for new payments; its section stays so staff can track money it still owes.
const PAYSTATUS = await api.get('/admin/payment-status').catch(() => ({ paystack_on_hold: true, paystack_connected: true }));
const PAYSTACK = !PAYSTATUS.paystack_on_hold;
const PAYSTACK_TRACK = PAYSTATUS.paystack_connected !== false;
const ONLINE = { moolre: 'Moolre', paystack: 'Paystack' }[PAYSTATUS.online_provider] || '';
// Moolre's wallet page shows as soon as Moolre is set up, even before it takes guest payments.
const MOOLRE = Boolean(PAYSTATUS.moolre_connected);

// ------------------------------------------------------------------ Navigation
// Four tabs on the phone (plus More); the same list as a slim rail on larger screens.
const NAV = [
  { id: 'home', label: 'Home', icon: 'home', tab: true },
  { id: 'bookings', label: 'Bookings', icon: 'calendar', perm: 'bookings.manage', tab: true },
  { id: 'money', label: 'Payments', icon: 'receipt', perm: 'bookings.manage', tab: true },
  { id: 'properties', label: 'Residences', icon: 'building', perm: 'properties.manage', tab: true },
  { id: 'analytics', label: 'Analytics', icon: 'chart', perm: 'reports.view' },
  { id: 'customers', label: 'Guests', icon: 'users', perm: 'customers.manage', more: true },
  { id: 'refunds', label: 'Refunds', icon: 'refresh', perm: 'refunds.process', more: true },
  { id: 'reviews', label: 'Reviews', icon: 'star', perm: 'content.manage', more: true },
  { id: 'messages', label: 'Messages', icon: 'message', perm: 'content.manage', more: true },
  { id: 'staff', label: 'Staff', icon: 'key', perm: 'staff.manage', more: true },
  { id: 'settings', label: 'Settings', icon: 'settings', perm: 'settings.manage', more: true },
].filter((i) => !i.perm || can(i.perm));

const VIEWS = {
  home, bookings, money: moneyView, invoice: invoiceView, properties, analytics,
  customers, refunds, reviews, messages, staff, settings,
};
// Hash aliases kept from the previous console so old links still land somewhere sensible.
const ALIAS = { overview: 'home', payments: 'money', reports: 'analytics' };
const counts = {};

const navLink = (it, cls) => `<a class="${cls}" href="#${it.id}" data-nav="${it.id}">${icon(it.icon)}<span>${esc(it.label)}</span>${counts[it.id] ? `<b class="adm-count">${counts[it.id]}</b>` : ''}</a>`;
function renderNav() {
  $('#adm-nav').innerHTML = NAV.filter((i) => !i.more).map((i) => navLink(i, 'adm-link')).join('')
    + (NAV.some((i) => i.more) ? `<p class="adm-rail__label">More</p>${NAV.filter((i) => i.more).map((i) => navLink(i, 'adm-link')).join('')}` : '');
  const moreCount = NAV.filter((i) => !i.tab).reduce((s, i) => s + (counts[i.id] || 0), 0);
  $('#adm-tabs').innerHTML = NAV.filter((i) => i.tab).map((i) => navLink(i, 'adm-tab')).join('')
    + `<button class="adm-tab" type="button" data-more aria-haspopup="dialog">${icon('grid')}<span>More</span>${moreCount ? '<b class="adm-dot"></b>' : ''}</button>`;
  markCurrent();
}
function markCurrent() {
  const id = currentId();
  $$('[data-nav]').forEach((a) => {
    const on = a.dataset.nav === id || (id === 'invoice' && a.dataset.nav === 'money');
    if (on) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
  });
  const tabbed = NAV.some((i) => i.tab && (i.id === id || (id === 'invoice' && i.id === 'money')));
  $('[data-more]')?.toggleAttribute('aria-current', !tabbed);
}
const setCount = (id, n) => { counts[id] = Number(n) || 0; renderNav(); };

function openMore() {
  const m = openModal({
    title: 'More',
    content: `<nav class="adm-more">${NAV.filter((i) => !i.tab).map((i) => navLink(i, 'adm-more__link')).join('')}
      <button class="adm-more__link" type="button" data-change-password>${icon('key')}<span>Password</span></button>
      <a class="adm-more__link" href="/" target="_blank" rel="noopener">${icon('arrow-up-right')}<span>View website</span></a>
      <button class="adm-more__link" type="button" data-logout>${icon('logout')}<span>Log out</span></button></nav>
      <p class="adm-more__who">${esc(user.full_name)} · ${esc(user.email)}</p>`,
  });
  m.el.classList.add('modal--sheet');
  m.el.addEventListener('click', (e) => { if (e.target.closest('a[href^="#"]')) m.close(); });
}

document.addEventListener('click', async (e) => {
  if (e.target.closest('[data-more]')) return openMore();
  if (e.target.closest('[data-change-password]')) return changePassword();
  if (e.target.closest('[data-reload]')) return location.reload();
  if (e.target.closest('[data-logout]')) { await api.post('/auth/logout').catch(() => {}); location.href = '/'; }
});

function changePassword() {
  document.querySelectorAll('.modal').forEach((x) => x.remove());
  const m = openModal({
    title: 'Change password',
    content: `<form class="form-grid" id="pw-form" novalidate>
      <div class="field"><label for="current_password">Current password</label><input class="input" id="current_password" name="current_password" type="password" autocomplete="current-password" required></div>
      <div class="field"><label for="new_password">New password</label><input class="input" id="new_password" name="new_password" type="password" autocomplete="new-password" minlength="10" required><p class="field-hint">At least 10 characters, with letters and numbers.</p></div>
      <div class="field"><label for="confirm_password">Confirm new password</label><input class="input" id="confirm_password" name="confirm_password" type="password" autocomplete="new-password" required></div>
      <div class="modal__actions"><button class="btn btn--outline" type="button" data-close>Cancel</button><button class="btn" type="submit">Change password</button></div></form>`,
  });
  const form = m.el.querySelector('#pw-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    clearFieldErrors(form);
    const d = formData(form);
    if (d.new_password !== d.confirm_password) return showFieldErrors(form, { confirm_password: 'The passwords do not match.' });
    withLoading(form.querySelector('[type="submit"]'), async () => {
      try {
        await api.post('/auth/change-password', { current_password: d.current_password, new_password: d.new_password });
        m.close(); toast('Password changed. Other devices have been signed out.', 'success');
      } catch (err) { if (err.details) showFieldErrors(form, err.details); toast(err.message, 'error'); }
    });
  });
}

// ------------------------------------------------------------------ Router
const currentId = () => {
  const raw = location.hash.replace(/^#/, '').split('/')[0];
  const id = ALIAS[raw] || raw;
  return VIEWS[id] && (id === 'invoice' || NAV.some((i) => i.id === id)) ? id : 'home';
};
let routeSeq = 0;
async function route() {
  const token = ++routeSeq;
  const live = () => token === routeSeq;
  const view = $('#view');
  // A slower, earlier section must not draw over the one the user moved to.
  const guarded = new Proxy(view, {
    set(target, key, value) { if (live()) target[key] = value; return true; },
    get(target, key) { const v = target[key]; return typeof v === 'function' ? v.bind(target) : v; },
  });
  const id = currentId();
  const rest = location.hash.replace(/^#/, '').split('/').slice(1);
  const arg = rest.length ? decodeURIComponent(rest.join('/')) : null;
  markCurrent();
  document.querySelectorAll('.modal').forEach((m) => m.remove());
  document.body.style.overflow = '';
  view.innerHTML = '<div class="loader" role="status"><span class="spinner" aria-hidden="true"></span><span>Loading…</span></div>';
  try {
    await VIEWS[id]({ view: guarded, arg });
  } catch (err) {
    if (!live()) return;
    view.innerHTML = `<div class="empty"><h3>This section could not be loaded</h3><p>${esc(err.message)}</p><button class="btn btn--outline btn--sm" type="button" data-reload>Reload</button></div>`;
  }
  if (!live()) return;
  if (document.activeElement === document.body) view.focus({ preventScroll: true });
  window.scrollTo({ top: 0 });
}
window.addEventListener('hashchange', route);
const shell = { route };

// ------------------------------------------------------------------ Small building blocks
const head = (title, text = '', actions = '') => `<div class="app-head"><div><h1>${esc(title)}</h1>${text ? `<p>${esc(text)}</p>` : ''}</div>${actions ? `<div class="app-head__actions">${actions}</div>` : ''}</div>`;
const td = (label, content, cls = '') => `<td data-label="${esc(label)}" class="${cls}">${content}</td>`;
const pager = (res, base) => {
  const pages = Math.ceil(res.total / res.page_size);
  if (pages <= 1) return '';
  return `<div class="pagination">
    <a class="btn btn--outline btn--sm" ${res.page <= 1 ? 'aria-disabled="true"' : ''} href="${base(res.page - 1)}">Previous</a>
    <span>${res.page} / ${pages}</span>
    <a class="btn btn--outline btn--sm" ${res.page >= pages ? 'aria-disabled="true"' : ''} href="${base(res.page + 1)}">Next</a></div>`;
};
const hashParams = (arg) => new URLSearchParams(arg && arg.includes('=') ? arg : '');
const monthLabel = (ym) => new Intl.DateTimeFormat('en-GB', { month: 'short', timeZone: 'UTC' }).format(new Date(`${ym}-01T00:00:00Z`));
const kpi = (label, value, note = '') => `<div class="kpi"><p class="kpi__label">${esc(label)}</p><p class="kpi__value">${esc(value)}</p>${note ? `<p class="kpi__note">${esc(note)}</p>` : ''}</div>`;
const section = (title, body, link = '') => `<section class="adm-sec"><div class="adm-sec__head"><h2>${esc(title)}</h2>${link}</div>${body}</section>`;
const statCard = (label, value, _icon, note = '') => kpi(label, value, note);
const local = (phone) => String(phone || '').replace(/^\+233/, '0');
const waNumber = (phone) => String(phone || '').replace(/\D/g, '').replace(/^0/, '233');
const NET = { mtn: 'MTN MoMo', telecel: 'Telecel Cash', at: 'AT Money' };
const methodLabel = (p) => {
  if (p.provider === 'momo_manual') return NET[p.sender_network] || 'Mobile Money';
  if (p.provider === 'bank_transfer') return 'Bank transfer';
  if (p.provider === 'cash') return 'Cash';
  if (p.provider === 'card_terminal') return 'Card';
  if (p.provider === 'moolre') return 'Moolre · Mobile Money';
  return (p.channel || p.provider || '').replace(/_/g, ' ');
};
const docsUrl = (ref) => `${location.origin}/checkout/${encodeURIComponent(ref)}`;

/** One booking as a tappable row: guest and stay on the left, amount and status on the right. */
const bookingRow = (b) => `<button class="row" type="button" data-admin-booking="${esc(b.reference)}">
  <span class="row__main"><strong>${esc(b.guest_name)}</strong><small>${esc(b.property_name)} · ${dateRangeLabel(b.check_in, b.check_out)}</small></span>
  <span class="row__side"><b>${money(b.total_amount)}</b>${statusBadge(b.status, b.status_label)}</span></button>`;
const bookingTable = (rows) => `<div class="rows">${rows.map(bookingRow).join('')}</div>`;

// ======================================================================== Home
async function home({ view }) {
  const [d, awaiting] = await Promise.all([
    api.get('/admin/overview'),
    can('bookings.manage') ? api.get('/admin/payments/awaiting').catch(() => []) : [],
  ]);
  const c = d.counts;
  syncCounts(c);
  const h = new Date().getHours();
  const stay = (b, kind) => `<button class="row" type="button" data-admin-booking="${esc(b.reference)}">
    <span class="row__date"><b>${esc(formatShort(kind === 'in' ? b.check_in : b.check_out).split(' ')[0])}</b><small>${esc(formatShort(kind === 'in' ? b.check_in : b.check_out).split(' ').slice(1).join(' '))}</small></span>
    <span class="row__main"><strong>${esc(b.guest_name)}</strong><small>${kind === 'in' ? 'Check-in' : 'Check-out'} · ${esc(b.property_name)}</small></span>
    <span class="row__side">${icon('chevron-right')}</span></button>`;
  const next = [...d.arrivals.map((b) => ({ b, k: 'in', at: b.check_in })), ...d.departures.map((b) => ({ b, k: 'out', at: b.check_out }))]
    .sort((x, y) => x.at.localeCompare(y.at)).slice(0, 8);
  view.innerHTML = `<div class="adm-page">
    <div class="adm-hello">
      <p class="eyebrow">${esc(new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long' }).format(new Date()))}</p>
      <h1>Good ${h < 12 ? 'morning' : h < 18 ? 'afternoon' : 'evening'}, ${esc(user.full_name.split(' ')[0])}</h1>
    </div>
    <div class="kpis">
      ${kpi('Revenue this month', money(c.month_revenue), 'Verified payments')}
      ${kpi('Bookings this month', c.month_bookings, `${plural(c.total_bookings, 'booking')} in total`)}
      ${kpi('Arrivals today', c.arrivals_today, `${plural(c.upcoming_stays, 'upcoming stay')}`)}
      ${kpi('Paid bookings', c.total_bookings, `${plural(c.completed_bookings, 'completed stay')}`)}
    </div>
    <div class="quick">
      ${can('bookings.manage') ? `<a class="quick__btn" href="#invoice/new">${icon('receipt')}<span>New invoice</span></a>` : ''}
      ${can('properties.manage') ? `<a class="quick__btn" href="#properties/new">${icon('plus')}<span>Add residence</span></a>` : ''}
      ${can('reports.view') && PAYSTACK_TRACK ? `<a class="quick__btn" href="#money/paystack">${icon('card')}<span>Paystack</span></a>` : ''}
      ${can('reports.view') ? `<a class="quick__btn" href="#analytics">${icon('chart')}<span>Analytics</span></a>` : ''}
    </div>
    ${awaiting.length ? section(`To verify · ${awaiting.length}`, `<div class="vcards" id="verify-list">${awaiting.slice(0, 2).map(verifyCard).join('')}</div>`, awaiting.length > 2 ? '<a class="text-btn" href="#money/verify">See all</a>' : '') : ''}
    ${section('Next 7 days', next.length ? `<div class="rows">${next.map((x) => stay(x.b, x.k)).join('')}</div>` : '<p class="adm-none">No check-ins or check-outs this week.</p>')}
    ${section('Latest bookings', d.recent_bookings.length ? bookingTable(d.recent_bookings) : '<p class="adm-none">No bookings yet.</p>', can('bookings.manage') ? '<a class="text-btn" href="#bookings">All</a>' : '')}
  </div>`;
  if (awaiting.length) bindVerify($('#verify-list'), awaiting);
}

function syncCounts(c) {
  counts.money = c.awaiting_verification || 0;
  counts.refunds = c.refunds_requested || 0;
  counts.reviews = c.reviews_pending || 0;
  counts.messages = c.messages_new || 0;
  renderNav();
}

// A payment the guest says they sent: what to look for in the wallet, then approve or reject.
const verifyCard = (r) => {
  const bank = r.provider === 'bank_transfer';
  return `<article class="vcard">
    <div class="vcard__top"><span><strong>${esc(r.guest_name)}</strong><small>${esc(r.property_name)} · ${dateRangeLabel(r.check_in, r.check_out)}</small></span><b>${money(r.amount, true)}</b></div>
    <dl class="vcard__kv">
      <dt>Method</dt><dd>${bank ? `Bank · ${esc(r.sender_network)}` : esc(NET[r.sender_network] || r.sender_network)}</dd>
      <dt>Paid from</dt><dd>${esc(bank ? r.sender_number : local(r.sender_number))}</dd>
      <dt>Reference</dt><dd class="mono">${esc(r.booking_reference)}</dd>
      <dt>Sent</dt><dd>${esc(formatDateTime(r.created_at))}</dd>
    </dl>
    <div class="vcard__act"><button class="btn btn--sm" type="button" data-approve="${r.id}">${icon('check')} Approve</button><button class="btn btn--outline btn--sm" type="button" data-reject="${r.id}">Reject</button></div>
  </article>`;
};

function bindVerify(box, rows) {
  box.onclick = async (e) => {
    const ok = e.target.closest('[data-approve]');
    const no = e.target.closest('[data-reject]');
    if (!ok && !no) return;
    const row = rows.find((r) => String(r.id) === (ok || no).dataset[ok ? 'approve' : 'reject']);
    const from = row.provider === 'bank_transfer' ? row.sender_number : local(row.sender_number);
    if (ok) {
      const yes = await confirmDialog({ title: 'Approve this payment?', text: `Only approve if ${money(row.amount, true)} from ${from} with reference ${row.booking_reference} is in your ${row.provider === 'bank_transfer' ? 'account' : 'wallet'}. The booking is confirmed and the guest receives their confirmation and receipt.`, confirmLabel: 'Approve and confirm' });
      if (!yes) return;
      try { await api.post(`/admin/payments/${row.id}/approve`, {}); toast('Payment approved. The guest has their receipt.', 'success'); route(); } catch (err) { toast(err.message, 'error'); }
    } else {
      const reason = await confirmDialog({ title: 'Reject this payment?', text: 'The guest is told the payment could not be found and can try again while the dates are held.', confirmLabel: 'Reject payment', danger: true, input: { label: 'Reason (sent to the guest)', placeholder: 'No matching payment received' } });
      if (reason === null) return;
      try { await api.post(`/admin/payments/${row.id}/reject`, { reason: reason || 'No matching payment received' }); toast('Payment rejected', 'success'); route(); } catch (err) { toast(err.message, 'error'); }
    }
  };
}

// ======================================================================== Bookings
document.addEventListener('click', (e) => {
  const row = e.target.closest('[data-admin-booking]');
  if (!row || !can('bookings.manage')) return;
  if (row.closest('.selecting')) { row.classList.toggle('is-picked'); row.setAttribute('aria-pressed', String(row.classList.contains('is-picked'))); updatePicked(); return; }
  openAdminBooking(row.dataset.adminBooking);
});

function updatePicked() {
  const bar = $('#pick-bar');
  if (!bar) return;
  const n = $$('.selecting .is-picked').length;
  bar.querySelector('[data-pick-count]').textContent = n ? `${plural(n, 'booking')} selected` : 'Tap bookings to select';
  bar.querySelector('[data-delete-picked]').disabled = !n;
}

async function clearAllBookings() {
  let sum;
  try { sum = await api.get('/admin/booking-summary'); } catch (err) { toast(err.message, 'error'); return; }
  if (!sum.total) { toast('There are no bookings to clear.', 'info'); return; }
  const LABEL = { pending_payment: 'Unpaid', payment_processing: 'Verifying', confirmed: 'Confirmed', completed: 'Completed', cancelled: 'Cancelled', expired: 'Expired' };
  const m = openModal({
    title: 'Clear all bookings',
    content: `<div class="wipe">
      <div class="wipe__hero"><span class="wipe__ring">${icon('trash')}</span>
        <div><p class="wipe__n">${sum.total}</p><p class="wipe__label">${sum.total === 1 ? 'booking' : 'bookings'} will be permanently deleted</p></div></div>
      <div class="wipe__chips">${sum.by_status.map((s) => `<span class="wipe__chip"><b>${s.n}</b> ${esc(LABEL[s.status] || s.status)}</span>`).join('')}</div>
      ${sum.paid ? `<p class="wipe__warn">${icon('alert')}<span><b>${plural(sum.paid, 'booking')} ${sum.paid === 1 ? 'has' : 'have'} a verified payment.</b> Their payment records and receipts are deleted too. Keep your own copies if you need them.</span></p>` : ''}
      <ul class="wipe__keep"><li>${icon('check')} Residences, photos and prices stay</li><li>${icon('check')} Settings, payment accounts and staff stay</li><li>${icon('check')} Invoices stay</li></ul>
      <form id="wipe-form" class="form-grid" novalidate>
        <div class="field"><label for="wipe-confirm">Type <b class="mono">CLEAR ALL</b> to confirm</label><input class="input wipe__input" id="wipe-confirm" name="confirm" autocomplete="off" autocapitalize="characters" spellcheck="false" placeholder="CLEAR ALL"></div>
        <div class="modal__actions"><button class="btn btn--outline" type="button" data-close>Keep bookings</button><button class="btn btn--danger" type="submit" disabled>${icon('trash')} Clear ${sum.total} ${sum.total === 1 ? 'booking' : 'bookings'}</button></div>
      </form></div>`,
  });
  m.el.classList.add('modal--sheet');
  const form = m.el.querySelector('#wipe-form');
  const go = form.querySelector('[type="submit"]');
  form.confirm.addEventListener('input', () => { go.disabled = form.confirm.value.trim().toUpperCase() !== 'CLEAR ALL'; });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (go.disabled) return;
    withLoading(go, async () => {
      try {
        const res = await api.post('/admin/bookings/clear-all', { confirm: 'CLEAR ALL' });
        m.close();
        toast(`All clear. ${plural(res.deleted, 'booking')} deleted.`, 'success');
        await route();
        api.get('/admin/overview').then(({ counts: c }) => syncCounts(c)).catch(() => {});
      } catch (err) { toast(err.message, 'error'); }
    });
  });
}

async function deleteBookingsFlow(body, count) {
  const yes = await confirmDialog({
    title: count === 1 ? 'Delete this booking?' : `Delete ${plural(count, 'booking')}?`,
    text: 'This permanently erases the booking with its payment records, payment link and receipt. Invoices are kept. This cannot be undone.',
    confirmLabel: 'Delete permanently', danger: true,
  });
  if (!yes) return false;
  try {
    const res = body.reference
      ? await api.delete(`/admin/bookings/${encodeURIComponent(body.reference)}`)
      : await api.post('/admin/bookings/delete', body);
    toast(`${plural(res.deleted, 'booking')} deleted`, 'success');
    return true;
  } catch (err) { toast(err.message, 'error'); return false; }
}

// The admin lists paid bookings only; unpaid reservations never appear.
const BOOKING_FILTERS = [
  ['', 'All paid'], ['status=confirmed', 'Confirmed'], ['view=arrivals', 'Arriving'], ['status=completed', 'Completed'], ['status=cancelled', 'Cancelled'],
];

async function bookings({ view, arg }) {
  const p = hashParams(arg);
  const page = Number(p.get('page')) || 1;
  const active = p.get('status') ? `status=${p.get('status')}` : p.get('view') ? `view=${p.get('view')}` : '';
  const withQ = (f) => { const x = new URLSearchParams(f); if (p.get('q')) x.set('q', p.get('q')); return `#bookings/${x}`; };
  view.innerHTML = `<div class="adm-page">
    ${head('Bookings', '', can('bookings.manage') ? `<button class="btn btn--outline btn--sm" type="button" data-select-mode>${icon('check')}<span>Select</span></button><a class="btn btn--outline btn--sm" href="#invoice/new">${icon('receipt')} Invoice</a>` : '')}
    <form class="adm-search" id="booking-search" role="search"><span>${icon('search')}</span><input name="q" type="search" placeholder="Name, phone, email or reference" value="${esc(p.get('q') || '')}" aria-label="Search bookings"></form>
    <div class="seg" role="tablist" aria-label="Filter bookings">${BOOKING_FILTERS.map(([f, l]) => `<a class="seg__item" href="${withQ(f)}" ${f === active ? 'aria-current="true"' : ''}>${l}</a>`).join('')}</div>
    <div id="booking-list"><div class="loader"><span class="spinner"></span></div></div></div>`;
  const form = $('#booking-search');
  const apply = () => { const x = new URLSearchParams(active); if (form.q.value.trim()) x.set('q', form.q.value.trim()); location.hash = `bookings/${x}`; };
  form.q.addEventListener('input', debounce(apply, 450));
  form.addEventListener('submit', (e) => { e.preventDefault(); apply(); });
  const res = await api.get(`/admin/bookings${toQuery({ q: p.get('q'), status: p.get('status'), view: p.get('view'), page })}`);
  const bulk = ['expired', 'cancelled'].includes(p.get('status')) && res.total && can('bookings.manage')
    ? `<button class="btn btn--outline btn--sm btn--danger-text" type="button" data-delete-status="${esc(p.get('status'))}">${icon('trash')} Delete all ${esc(p.get('status'))} (${res.total})</button>` : '';
  view.querySelector('#booking-list').innerHTML = res.items.length
    ? `<div class="adm-listhead"><p class="adm-meta">${plural(res.total, 'booking')}</p>${bulk}</div>${bookingTable(res.items)}${pager(res, (n) => { const x = new URLSearchParams(p); x.set('page', n); return `#bookings/${x}`; })}`
    : emptyState({ title: 'No bookings here', text: 'Try another filter or search.' });
  if (user.role === 'admin' && res.total && !p.get('q') && !view.querySelector('.danger-zone')) {
    const zone = document.createElement('section');
    zone.className = 'danger-zone';
    zone.innerHTML = `<span class="danger-zone__ico">${icon('trash')}</span>
      <div class="danger-zone__text"><p class="danger-zone__eyebrow">Danger zone</p><h3>Clear all bookings</h3><p>Start fresh. Removes every booking with its payment records, payment links and receipts. Residences, settings and invoices stay.</p></div>
      <button class="btn btn--sm btn--danger" type="button" data-clear-all>Clear all</button>`;
    view.querySelector('.adm-page').append(zone);
    zone.querySelector('[data-clear-all]').addEventListener('click', clearAllBookings);
  }
  view.querySelector('[data-delete-status]')?.addEventListener('click', async (e) => {
    if (await deleteBookingsFlow({ status: e.currentTarget.dataset.deleteStatus }, res.total)) route();
  });
  const list = view.querySelector('#booking-list');
  view.querySelector('[data-select-mode]')?.addEventListener('click', (e) => {
    const on = !list.classList.contains('selecting');
    list.classList.toggle('selecting', on);
    e.currentTarget.classList.toggle('is-on', on);
    e.currentTarget.querySelector('span').textContent = on ? 'Done' : 'Select';
    $$('.is-picked', list).forEach((r) => r.classList.toggle('is-picked', false));
    const old = $('#pick-bar');
    if (old) old.outerHTML = '';
    if (!on) return;
    const bar = document.createElement('div');
    bar.id = 'pick-bar';
    bar.className = 'pick-bar';
    bar.innerHTML = `<span data-pick-count>Tap bookings to select</span><button class="btn btn--sm btn--danger" type="button" data-delete-picked disabled>${icon('trash')} Delete</button>`;
    view.querySelector('.adm-page').append(bar);
    bar.querySelector('[data-delete-picked]').addEventListener('click', async () => {
      const refs = $$('.is-picked', list).map((r) => r.dataset.adminBooking);
      if (refs.length && await deleteBookingsFlow({ references: refs }, refs.length)) route();
    });
  });
  if (p.get('q')) { form.q.focus(); form.q.setSelectionRange(form.q.value.length, form.q.value.length); }
}

async function openAdminBooking(reference) {
  const m = openModal({ title: 'Booking', content: '<div class="loader"><span class="spinner"></span></div>' });
  m.el.classList.add('modal--sheet');
  const body = m.el.querySelector('.modal__body');
  try {
    const { booking: b, customer, refunds: refundRows, documents_reference: docs, overlapping = [] } = await api.get(`/admin/bookings/${encodeURIComponent(reference)}`);
    const q = b.price_breakdown;
    const claim = b.payments.find((x) => x.status === 'pending' && ['momo_manual', 'bank_transfer'].includes(x.provider));
    const open = ['pending_payment', 'payment_processing', 'expired'].includes(b.status);
    const paid = ['confirmed', 'completed'].includes(b.status);
    const balance = Math.max(0, b.total_amount - b.amount_paid);
    const share = docs ? `https://wa.me/${waNumber(b.guest_phone)}?text=${encodeURIComponent(`Hello ${b.guest_name}, your booking ${b.reference} at ${b.property.name} is confirmed. Your booking confirmation and payment receipt: ${docsUrl(docs)}`)}` : '';
    body.innerHTML = `<div class="sheet">
      <div class="sheet__status">${statusBadge(b.status, b.status_label)}<span class="mono">${esc(b.reference)}</span></div>
      <div class="sheet__stay">
        <h3>${esc(b.property.name)}</h3>
        <div class="dates"><div><small>Check-in</small><b>${esc(formatShort(b.check_in))}</b><small>${esc(b.property.check_in_time || '')}</small></div>
          <span class="dates__n">${plural(b.nights, 'night')}</span>
          <div><small>Check-out</small><b>${esc(formatShort(b.check_out))}</b><small>${esc(b.property.check_out_time || '')}</small></div></div>
        <p class="small muted">${plural(b.guests, 'guest')} · Booked ${esc(formatDateTime(b.created_at))}</p>
      </div>
      <div class="sheet__card">
        <div class="person"><span><strong>${esc(b.guest_name)}</strong><small>${esc(b.guest_email)}</small><small>${esc(local(b.guest_phone))}${customer && customer.bookings > 1 ? ` · ${plural(customer.bookings, 'booking')}` : ''}</small></span>
          <span class="person__act"><a class="round" href="tel:${esc(b.guest_phone)}" aria-label="Call guest">${icon('phone')}</a><a class="round" href="https://wa.me/${esc(waNumber(b.guest_phone))}" target="_blank" rel="noopener" aria-label="WhatsApp guest">${icon('whatsapp')}</a><a class="round" href="mailto:${esc(b.guest_email)}" aria-label="Email guest">${icon('mail')}</a></span></div>
        ${b.special_requests ? `<p class="note">${esc(b.special_requests)}</p>` : ''}
      </div>
      <div class="sheet__card">
        <div class="lines">
          <div><span>${esc(q.basis_label)}</span><span>${money(q.subtotal, true)}</span></div>
          ${q.fees.map((f) => `<div><span>${esc(f.label)}</span><span>${money(f.amount, true)}</span></div>`).join('')}
          <div class="lines__total"><span>Total</span><span>${money(b.total_amount, true)}</span></div>
          <div><span>Paid</span><span>${money(b.amount_paid, true)}</span></div>
          ${b.amount_refunded ? `<div><span>Refunded</span><span>${money(b.amount_refunded, true)}</span></div>` : ''}
          ${balance && !paid ? `<div class="lines__due"><span>Balance</span><span>${money(balance, true)}</span></div>` : ''}
        </div>
        ${b.payments.filter((x) => x.status !== 'initialized').map((x) => `<p class="pay-line">${statusBadge(x.status)}<span>${esc(methodLabel(x))}${x.sender_number ? ` · ${esc(local(x.sender_number))}` : ''}</span><span>${money(x.amount)}</span></p>`).join('')}
        ${refundRows.map((r) => `<p class="pay-line">${statusBadge(r.status)}<span>Refund · ${esc(r.reason)}</span><span>${money(r.amount)}</span></p>`).join('')}
      </div>
      ${overlapping.length ? `<div class="sheet__card sheet__card--warn"><p class="overlap-h">${icon('calendar')} ${plural(overlapping.length, 'other booking')} on these dates</p>
        ${overlapping.map((o) => `<button class="row row--mini" type="button" data-admin-booking="${esc(o.reference)}"><span class="row__main"><strong>${esc(o.guest_name)}</strong><small>${dateRangeLabel(o.check_in, o.check_out)} · ${money(o.total_amount)}</small></span><span class="row__side">${statusBadge(o.status, o.status_label)}</span></button>`).join('')}
        <p class="small muted">Several clients can reserve the same dates. You decide which booking to accept.</p></div>` : ''}
      <div class="sheet__actions">
        ${open ? `<button class="btn btn--block" type="button" data-accept>${icon('check')} ${claim ? 'Approve payment & send receipt' : 'Accept booking & send receipt'}</button>` : ''}
        ${paid && docs ? `<a class="btn btn--block" href="${esc(docsUrl(docs))}" target="_blank" rel="noopener">${icon('receipt')} Confirmation & receipt</a>
          <div class="two"><a class="btn btn--outline btn--sm" href="${esc(share)}" target="_blank" rel="noopener">${icon('whatsapp')} Send on WhatsApp</a><button class="btn btn--outline btn--sm" type="button" data-copy="${esc(docsUrl(docs))}">${icon('share')} Copy link</button></div>` : ''}
        <div class="two"><a class="btn btn--outline btn--sm" href="#invoice/new/${encodeURIComponent(b.reference)}">${icon('receipt')} Invoice</a>
          ${['pending_payment', 'payment_processing', 'confirmed'].includes(b.status) ? '<button class="btn btn--outline btn--sm btn--danger-text" type="button" data-admin-cancel>Cancel booking</button>' : ''}</div>
        ${refundRows.some((r) => r.status === 'requested') && can('refunds.process') ? '<a class="btn btn--outline btn--sm" href="#refunds">Process refund</a>' : ''}
        <button class="text-btn text-btn--danger" type="button" data-admin-delete>${icon('trash')} Delete booking</button>
      </div></div>`;
    body.querySelector('[data-admin-cancel]')?.addEventListener('click', () => adminCancel(m, b));
    body.querySelector('[data-admin-delete]')?.addEventListener('click', async () => {
      if (await deleteBookingsFlow({ reference: b.reference }, 1)) { m.close(); route(); }
    });
    // Opening another booking on the same dates replaces this sheet.
    body.querySelectorAll('.row--mini').forEach((r) => r.addEventListener('click', () => m.close(), { capture: true }));
    body.querySelector('[data-accept]')?.addEventListener('click', () => acceptDialog(m, b, claim));
    body.querySelector('[data-copy]')?.addEventListener('click', async (e) => {
      try { await navigator.clipboard.writeText(e.currentTarget.dataset.copy); toast('Link copied', 'success'); } catch { toast('Could not copy the link', 'error'); }
    });
  } catch (err) {
    body.innerHTML = `<p class="form-message form-message--error">${esc(err.message)}</p>`;
  }
}

// The money is in: confirm the booking, record the payment, number the receipt and email the guest.
function acceptDialog(parent, b, claim) {
  const methods = [['mtn', 'MTN MoMo'], ['telecel', 'Telecel Cash'], ['at', 'AT Money'], ['bank', 'Bank'], ['cash', 'Cash'], ['card', 'Card']];
  const m = openModal({
    title: claim ? 'Approve payment' : 'Accept booking',
    content: `<form class="form-grid" id="accept-form" novalidate>
      ${claim
        ? `<p class="muted small">The guest reported ${money(claim.amount, true)} by ${esc(methodLabel(claim))}${claim.sender_number ? ` from ${esc(local(claim.sender_number))}` : ''}. Approve once it is in your ${claim.provider === 'bank_transfer' ? 'account' : 'wallet'}.</p>`
        : `<p class="muted small">Record how ${esc(b.guest_name)} paid ${money(b.total_amount, true)}. The booking is confirmed and the guest is emailed their booking confirmation and receipt.</p>
          <fieldset class="pick"><legend>Paid by</legend>${methods.map(([k, l], i) => `<label><input type="radio" name="method" value="${k}" ${i === 0 ? 'checked' : ''}><span>${l}</span></label>`).join('')}</fieldset>
          <div class="field"><label for="received_from">Paid from <span class="muted">(number, account name or note)</span></label><input class="input" id="received_from" name="received_from" maxlength="120" placeholder="024 123 4567"></div>`}
      <div class="field"><label for="notes">Internal note <span class="muted">(optional)</span></label><input class="input" id="notes" name="notes" maxlength="200"></div>
      <div class="modal__actions"><button class="btn btn--outline" type="button" data-close>Back</button><button class="btn" type="submit">${icon('check')} Confirm & send receipt</button></div></form>`,
  });
  const form = m.el.querySelector('#accept-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    withLoading(form.querySelector('[type="submit"]'), async () => {
      try {
        const res = await api.post(`/admin/bookings/${encodeURIComponent(b.reference)}/accept`, formData(form));
        m.close(); parent.close();
        toast('Booking confirmed. The guest has been sent their receipt.', 'success');
        await route();
        openAdminBooking(b.reference);
        return res;
      } catch (err) { if (err.details) showFieldErrors(form, err.details); toast(err.message, 'error'); }
    });
  });
}

function adminCancel(parent, b) {
  const refundable = Math.max(0, b.amount_paid - b.amount_refunded);
  const m = openModal({
    title: `Cancel ${b.reference}`,
    content: `<form class="form-grid" id="cancel-form" novalidate>
      <p class="muted small">${b.status === 'confirmed' ? `Policy refund if the guest cancelled now: ${money(b.cancellation.refund_amount, true)}. Refundable: ${money(refundable, true)}.` : 'This reservation is unpaid. Cancelling releases the dates.'}</p>
      <div class="field"><label for="reason">Reason (shared with the guest)</label><textarea class="textarea" id="reason" name="reason" required minlength="3" maxlength="500" rows="3"></textarea></div>
      ${refundable && can('refunds.process') ? `<div class="field"><label for="refund_amount_ghs">Refund amount (GHS)</label><input class="input" id="refund_amount_ghs" name="refund_amount_ghs" type="number" inputmode="decimal" min="0" max="${refundable / 100}" step="0.01" value="${(b.cancellation.refund_amount / 100).toFixed(2)}"><p class="field-hint">A refund request is created and processed from Refunds.</p></div>` : ''}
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
        m.close(); parent.close(); route();
      } catch (err) { if (err.details) showFieldErrors(form, err.details); toast(err.message, 'error'); }
    });
  });
}

// ======================================================================== Payments, receipts and invoices
async function moneyView({ view, arg }) {
  const [tab0, ...rest] = (arg || '').split('/');
  const showPaystack = can('reports.view') && PAYSTACK_TRACK;
  const tab = [...(showPaystack ? ['paystack'] : []), ...(MOOLRE ? ['moolre'] : []), 'verify', 'records', 'invoices'].includes(tab0) ? tab0 : null;
  const p = hashParams(rest.join('/'));
  const awaiting = await api.get('/admin/payments/awaiting').catch(() => []);
  counts.money = awaiting.length; renderNav();
  const t = tab || (awaiting.length ? 'verify' : MOOLRE ? 'moolre' : showPaystack ? 'paystack' : 'records');
  // Two parts: Paystack (tracking money it still holds) and the current way guests pay.
  const current = [...(MOOLRE ? [['moolre', 'Wallet']] : []), ...(awaiting.length ? [['verify', `To verify · ${awaiting.length}`]] : []), ['records', 'Receipts'], ['invoices', 'Invoices']];
  const curFirst = current[0][0];
  view.innerHTML = `<div class="adm-page">
    ${head('Payments', '', t === 'invoices' ? `<a class="btn btn--sm" href="#invoice/new">${icon('plus')} New invoice</a>` : can('reports.view') && t === 'records' ? `<a class="btn btn--outline btn--sm" href="/api/admin/payments/export.csv" download>${icon('download')} CSV</a>` : '')}
    ${showPaystack ? `<div class="paysplit" role="tablist" aria-label="Payment platform">
      <a class="paysplit__item" href="#money/paystack" ${t === 'paystack' ? 'aria-current="true"' : ''}><b>Paystack</b><small>${PAYSTACK ? 'Online payments' : 'On hold · track money owed'}</small></a>
      <a class="paysplit__item" href="#money/${curFirst}" ${t !== 'paystack' ? 'aria-current="true"' : ''}><b>${MOOLRE ? 'Moolre' : 'Current'}</b><small>${awaiting.length ? `${plural(awaiting.length, 'payment')} to verify` : MOOLRE ? 'Wallet, withdrawals and receipts' : 'MoMo and bank payments'}</small></a></div>` : ''}
    ${t !== 'paystack' ? `<div class="seg seg--fill" role="tablist">${current.map(([k, l]) => `<a class="seg__item" href="#money/${k}" ${k === t ? 'aria-current="true"' : ''}>${l}</a>`).join('')}</div>` : ''}
    <div id="money-body"></div></div>`;
  const box = view.querySelector('#money-body');
  if (t === 'verify') {
    box.innerHTML = awaiting.length
      ? `<p class="adm-meta">Find each amount and reference in your MoMo wallet or bank account, then approve.</p><div class="vcards" id="verify-list">${awaiting.map(verifyCard).join('')}</div>`
      : emptyState({ title: 'All clear', text: 'No payments are waiting to be checked.' });
    if (awaiting.length) bindVerify(box.querySelector('#verify-list'), awaiting);
    return;
  }
  if (t === 'invoices') return invoiceList(box, p);
  if (t === 'paystack') return paystackView(box, p.get('fresh') === '1');
  if (t === 'moolre') return moolreView(box);
  if (!can('reports.view')) { box.innerHTML = emptyState({ title: 'No access', text: 'Payment records need the reports permission.' }); return; }
  box.innerHTML = `<form class="adm-search" id="pay-search" role="search"><span>${icon('search')}</span><input name="q" type="search" placeholder="Guest, booking or receipt" value="${esc(p.get('q') || '')}" aria-label="Search payments"></form><div id="pay-list"><div class="loader"><span class="spinner"></span></div></div>`;
  const form = box.querySelector('#pay-search');
  const apply = () => { location.hash = `money/records/${new URLSearchParams(form.q.value.trim() ? { q: form.q.value.trim() } : {})}`; };
  form.q.addEventListener('input', debounce(apply, 450));
  form.addEventListener('submit', (e) => { e.preventDefault(); apply(); });
  const res = await api.get(`/admin/payments${toQuery({ q: p.get('q'), page: p.get('page') })}`);
  const rows = res.items.filter((r) => r.status !== 'initialized');
  box.querySelector('#pay-list').innerHTML = rows.length ? `<div class="rows">${rows.map((r) => `
    <${r.receipt_number && r.documents_reference ? `a href="${esc(docsUrl(r.documents_reference))}" target="_blank" rel="noopener"` : 'div'} class="row">
      <span class="row__main"><strong>${esc(r.guest_name)}</strong><small>${esc(methodLabel(r))} · ${esc(formatDateTime(r.verified_at || r.created_at))}</small><small class="mono">${esc(r.receipt_number || r.booking_reference)}</small></span>
      <span class="row__side"><b>${money(r.amount)}</b>${statusBadge(r.status)}</span></${r.receipt_number && r.documents_reference ? 'a' : 'div'}>`).join('')}</div>
    ${pager(res, (n) => { const x = new URLSearchParams(p); x.set('page', n); return `#money/records/${x}`; })}`
    : emptyState({ title: 'No payments yet', text: 'Verified payments and their receipts appear here.' });
}

// ---------------------------------------------------------------- Payout countdown
const fmtLeft = (ms) => {
  if (ms <= 0) return 'any moment now';
  const s = Math.floor(ms / 1000);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h ? `${h}h ${String(m).padStart(2, '0')}m ${String(s % 60).padStart(2, '0')}s` : `${m}m ${String(s % 60).padStart(2, '0')}s`;
};
function payoutCard(d) {
  const p = d.payouts;
  if (!p) return '';
  if (!p.next) {
    return `<div class="payout payout--clear"><span class="payout__ico">${icon('check')}</span><div><p class="payout__label">Next payout</p>
      <p class="payout__title">All website payments have been paid out</p><p class="payout__note">Paystack pays out daily at about ${esc(p.usual_time_utc)} GMT.</p></div></div>`;
  }
  const at = new Date(p.next.at);
  // More than 2 hours past the usual payout time: Paystack is late, so say so instead of counting down.
  const late = Date.now() - at > 2 * 3600_000;
  const day = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Accra' }).format(at);
  return `<div class="payout"><div class="payout__top"><p class="payout__label">Next payout to your bank / MoMo</p><span class="payout__est">${late ? 'Overdue' : p.next.status === 'processing' ? 'Due now' : 'Estimated'}</span></div>
    <p class="payout__amount">${money(p.next.amount, true)}</p>
    ${late ? '<p class="payout__clock">Late: not paid out yet</p>' : `<p class="payout__clock" data-payout-at="${esc(p.next.at)}">${esc(fmtLeft(at - Date.now()))}</p>`}
    <p class="payout__note">${late ? 'Expected ' : ''}${esc(day)} GMT · from ${plural(p.next.count, 'payment')} · based on your usual payout time (${esc(p.usual_time_utc)} GMT)</p></div>`;
}
const payoutChip = (po) => (!po ? '<span class="badge badge--success">Paid</span>'
  : po.status === 'paid' ? '<span class="badge badge--success">Paid out</span>'
    : Date.now() - new Date(po.at) > 2 * 3600_000 ? '<span class="badge badge--cancelled">Not paid out yet</span>'
    : `<span class="badge badge--pending" data-payout-at="${esc(po.at)}" data-short>${esc(fmtLeft(new Date(po.at) - Date.now()).replace(/ \d+s$/, ''))}</span>`);
let payoutTimer;
function startPayoutClock(box) {
  clearInterval(payoutTimer);
  payoutTimer = setInterval(() => {
    const els = box.querySelectorAll('[data-payout-at]');
    if (!els.length || !document.body.contains(box)) { clearInterval(payoutTimer); return; }
    els.forEach((el) => {
      const left = new Date(el.dataset.payoutAt) - Date.now();
      el.textContent = el.hasAttribute('data-short') ? `Payout ${fmtLeft(left).replace(/ \d+s$/, '')}` : fmtLeft(left);
    });
  }, 1000);
}

// ---------------------------------------------------------------- Paystack: this website's payments, live
const CHANNEL = { mobile_money: 'Mobile Money', card: 'Card', bank: 'Bank', bank_transfer: 'Bank transfer', ussd: 'USSD', qr: 'QR' };
/** Why a Paystack attempt did not go through, in plain words, from Paystack's own log. */
function attemptReason(x) {
  const steps = x.steps.map((s) => s.message).join(' | ');
  const net = x.network ? x.network.replace(/^Vodafone$/i, 'Telecel') : 'The network';
  if (/resend OTP/i.test(steps) || (/Waiting for customer to submit OTP/i.test(steps) && !/submitted OTP/i.test(steps))) return 'Waited for the one-time code (OTP), then gave up';
  if (/unable to perform transaction/i.test(x.gateway_response)) return `${net} refused the payment`;
  if (/in progress|timed? ?out|pending/i.test(x.gateway_response)) return `${net} did not confirm the payment in time`;
  if (/not approved|declined|insufficient/i.test(x.gateway_response)) return x.gateway_response;
  if (x.channel === 'bank_transfer') return 'Chose bank transfer, did not send it';
  if (x.channel === 'card' && x.status === 'abandoned') return 'Opened card payment, did not finish';
  if (x.channel === 'mobile_money' && x.status === 'abandoned') return 'Started Mobile Money, did not approve';
  if (x.status === 'abandoned') return 'Opened Paystack, did not pay';
  return x.gateway_response || 'Did not go through';
}

async function attemptsView(sec, when) {
  if (!sec) return;
  const body = (html) => { sec.querySelector('.loader, .rows, .empty, .adm-meta')?.remove(); sec.insertAdjacentHTML('beforeend', html); };
  let d;
  try { d = await api.get('/admin/paystack/attempts?days=3'); } catch { body('<p class="adm-meta">Could not load the attempts from Paystack right now.</p>'); return; }
  // Hide attempts whose booking was paid in the end.
  // One row per booking (its latest try), with the number of tries.
  const latest = new Map();
  for (const x of d.items || []) {
    if (x.booking && ['confirmed', 'completed'].includes(x.booking.status)) continue;
    const k = x.booking_reference;
    if (latest.has(k)) latest.get(k).tries += 1; else latest.set(k, { ...x, tries: 1 });
  }
  const open = [...latest.values()];
  if (!open.length) { body('<p class="adm-meta">No failed or unfinished payments.</p>'); return; }
  body(`<div class="rows rows--flat">${open.map((x) => {
    const name = x.booking?.guest_name || x.payer || 'Guest';
    const phone = x.booking?.phone || '';
    return `<div class="row">
      <span class="row__main"><strong>${esc(name)}</strong><small>${esc(attemptReason(x))}${x.tries > 1 ? ` · ${x.tries} tries` : ''}</small><small>${esc(x.booking?.property || x.booking_reference)} · ${esc(when(x.created_at))}</small></span>
      <span class="row__side"><b>${money(x.amount, true)}</b>${phone ? `<span class="person__act"><a class="round" href="https://wa.me/${esc(waNumber(phone))}" target="_blank" rel="noopener" aria-label="WhatsApp ${esc(name)}">${icon('whatsapp')}</a><a class="round" href="tel:${esc(phone.replace(/[^+\d]/g, ''))}" aria-label="Call ${esc(name)}">${icon('phone')}</a></span>` : ''}</span></div>`;
  }).join('')}</div>
  <p class="adm-meta">From Paystack's own records. No money was taken for these. Call the client to help them finish, or ask them to send Mobile Money directly from their booking link.</p>`);
}

async function paystackView(box, fresh = false) {
  box.innerHTML = '<div class="loader"><span class="spinner"></span><span>Fetching from Paystack…</span></div>';
  let d;
  try { d = await api.get(`/admin/paystack${fresh ? '?fresh=1' : ''}`); } catch (err) {
    box.innerHTML = emptyState({ title: 'Paystack could not be reached', text: err.message, action: '<button class="btn btn--sm" type="button" data-pst-retry>Try again</button>' });
    box.querySelector('[data-pst-retry]').addEventListener('click', () => paystackView(box, true));
    return;
  }
  if (!d.connected) { box.innerHTML = emptyState({ title: 'Paystack is not connected', text: 'Add your Paystack key to see the money Paystack holds for you and its payouts.' }); return; }
  const ghs = (p) => money(p, true);
  const bal = (d.balance || []).find((b) => b.currency === 'GHS') || (d.balance || [])[0];
  const when = (iso) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Accra' }).format(new Date(iso));
  const PSTAT = { success: ['success', 'Paid out'], pending: ['pending', 'Pending'], processing: ['pending', 'Processing'], failed: ['cancelled', 'Failed'] };
  const owed = d.payouts?.unsettled || [];
  box.innerHTML = `<div class="pst">
    ${d.on_hold ? `<div class="owed glass">
      <p class="owed__label">Not yet sent to your account</p>
      <p class="owed__amount">${bal ? ghs(bal.amount) : '—'}</p>
      <p class="owed__note">Money Paystack still holds for you (your whole Paystack balance)${d.payouts?.pending_amount ? `, including ${ghs(d.payouts.pending_amount)} from this website` : ''}.${owed.length ? ` ${plural(owed.length, 'payout')} not completed yet: see below.` : ''}</p>
      <p class="owed__hold">${icon('info')}<span>Paystack is paused for new payments. Guests now pay by MoMo or bank transfer under <a href="#money/records">Current</a>. This page tracks the money Paystack still owes you.</span></p></div>` : ''}
    ${owed.length ? `<section class="adm-sec"><div class="adm-sec__head"><h2>Payouts not completed</h2></div><div class="rows rows--flat">${owed.map((s) => `<div class="row">
      <span class="row__main"><strong>${ghs(s.amount)}</strong><small>For ${esc(formatDate(s.date))}${s.at ? ` · started ${esc(when(s.at))}` : ''}</small></span>
      <span class="row__side"><span class="badge badge--${(PSTAT[s.status] || ['pending'])[0]}">${esc((PSTAT[s.status] || [0, s.status])[1])}</span></span></div>`).join('')}</div>
      <p class="adm-meta">If a payout stays pending or failed, contact Paystack support with the payout date and amount.</p></section>` : ''}
    <div class="pst__head"><span class="pst__live ${d.mode === 'live' ? 'is-live' : ''}">${d.mode === 'live' ? 'Live' : 'Test'} · Paystack</span>
      <span class="pst__time">Updated ${esc(when(d.fetched_at))}</span>
      <button class="btn btn--outline btn--sm" type="button" data-pst-refresh>${icon('refresh')} Refresh</button></div>
    <div class="kpis">
      ${kpi('On its way to you', ghs(d.payouts?.pending_amount || 0), `Paystack balance ${bal ? ghs(bal.amount) : '—'}`)}
      ${kpi('Received via website', ghs(d.totals.gross), plural(d.totals.count, 'payment'))}
      ${kpi('This month', ghs(d.totals.month_gross), plural(d.totals.month_count, 'payment'))}
      ${kpi('You keep', ghs(d.totals.net), `After ${ghs(d.totals.fees)} Paystack fees`)}
    </div>
    ${payoutCard(d)}
    <p class="adm-meta">Successful payments made through this website only. Payments from your other apps on the same Paystack account are not included. The balance is your whole Paystack account's balance.</p>
    ${d.items.length ? `<div class="rows" id="pst-list">${d.items.map((x, i) => `<button class="row" type="button" data-tx="${i}">
      <span class="row__main"><strong>${esc(x.payer.name || x.payer.email || 'Guest')}</strong><small>${esc(x.booking?.property || x.booking_reference)} · ${esc(when(x.paid_at))}</small><small>${esc(CHANNEL[x.channel] || x.channel || '')} · ${esc(x.method)}</small></span>
      <span class="row__side"><b>${ghs(x.amount)}</b>${payoutChip(x.payout)}</span></button>`).join('')}</div>`
    : emptyState({ title: 'No website payments yet', text: 'Successful Paystack payments from this website appear here.' })}
    ${d.payouts?.recent?.length ? `<section class="adm-sec"><div class="adm-sec__head"><h2>Recent payouts to your account</h2></div><div class="rows rows--flat">${d.payouts.recent.map((s) => `<div class="row">
      <span class="row__main"><strong>${ghs(s.amount)}</strong><small>${esc(when(s.at))}${s.fees ? ` · ${ghs(s.fees)} fees` : ''}</small></span>
      <span class="row__side"><span class="badge badge--${(PSTAT[s.status] || ['pending'])[0]}">${esc((PSTAT[s.status] || [0, s.status])[1])}</span></span></div>`).join('')}</div>
      <p class="adm-meta">Payouts cover your whole Paystack account, including your other apps.</p></section>` : ''}
    ${d.on_hold ? '' : `<section class="adm-sec" id="pst-attempts"><div class="adm-sec__head"><h2>Didn't go through · last 3 days</h2></div><div class="loader"><span class="spinner"></span><span>Checking Paystack…</span></div></section>`}
  </div>`;
  startPayoutClock(box);
  if (!d.on_hold) attemptsView(box.querySelector('#pst-attempts'), when);
  box.querySelector('[data-pst-refresh]').addEventListener('click', () => paystackView(box, true));
  box.querySelector('#pst-list')?.addEventListener('click', (e) => {
    const r = e.target.closest('[data-tx]');
    if (!r) return;
    const x = d.items[Number(r.dataset.tx)];
    const m = openModal({
      title: 'Paystack payment',
      content: `<div class="sheet">
        <div class="sheet__status"><span class="badge badge--success">Paid</span><span class="mono">${esc(x.reference)}</span></div>
        <div class="sheet__card"><div class="lines">
          <div class="lines__total"><span>Amount paid</span><span>${ghs(x.amount)}</span></div>
          <div><span>Paystack fee</span><span>− ${ghs(x.fees)}</span></div>
          <div><span>You receive</span><span>${ghs(x.net)}</span></div></div></div>
        <div class="sheet__card"><dl class="vcard__kv">
          <dt>Paid by</dt><dd>${esc(x.payer.name || '—')}</dd>
          ${x.payer.email ? `<dt>Email</dt><dd>${esc(x.payer.email)}</dd>` : ''}${x.payer.phone ? `<dt>Phone</dt><dd>${esc(x.payer.phone)}</dd>` : ''}
          <dt>Method</dt><dd>${esc(CHANNEL[x.channel] || x.channel || '')} · ${esc(x.method)}</dd>
          <dt>Date and time</dt><dd>${esc(when(x.paid_at))}</dd>
          <dt>Booking</dt><dd class="mono">${esc(x.booking_reference)}</dd>
          ${x.booking ? `<dt>Residence</dt><dd>${esc(x.booking.property)}</dd><dt>Stay</dt><dd>${dateRangeLabel(x.booking.check_in, x.booking.check_out)}</dd>` : ''}
          <dt>Paystack ID</dt><dd class="mono">${esc(x.id)}</dd>
          <dt>Payout</dt><dd>${x.payout.status === 'paid' ? `Paid out ${esc(when(x.payout.at))}` : `Expected ${esc(when(x.payout.at))}`}</dd></dl></div>
        <div class="sheet__actions">${x.booking ? `<button class="btn btn--block" type="button" data-open-booking="${esc(x.booking_reference)}">${icon('calendar')} Open booking</button>` : ''}</div></div>`,
    });
    m.el.classList.add('modal--sheet');
    m.el.querySelector('[data-open-booking]')?.addEventListener('click', (ev) => { const ref = ev.currentTarget.dataset.openBooking; m.close(); openAdminBooking(ref); });
  });
}

// ---------------------------------------------------------------- Moolre wallet: balance, money in and out, withdrawals
const WSTAT = { success: ['success', 'Sent'], pending: ['pending', 'Processing'], failed: ['cancelled', 'Failed'] };
const TSTAT = { success: ['success', 'Received'], pending: ['pending', 'Pending'], failed: ['cancelled', 'Failed'] };
async function moolreView(box) {
  box.innerHTML = '<div class="loader"><span class="spinner"></span><span>Opening your Moolre wallet…</span></div>';
  let d;
  try { d = await api.get('/admin/moolre'); } catch (err) {
    box.innerHTML = emptyState({ title: 'Moolre could not be reached', text: err.message, action: '<button class="btn btn--sm" type="button" data-mo-retry>Try again</button>' });
    box.querySelector('[data-mo-retry]').addEventListener('click', () => moolreView(box));
    return;
  }
  if (!d.connected) { box.innerHTML = emptyState({ title: 'Moolre is not connected', text: 'Add your Moolre username, keys and wallet number to take payments and track your wallet here.' }); return; }
  const when = (iso) => (iso ? new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Accra' }).format(new Date(iso)) : '');
  const ghs = (p) => money(p, true);
  const badge = (map, s) => `<span class="badge badge--${(map[s] || ['pending'])[0]}">${esc((map[s] || [0, s])[1])}</span>`;
  box.innerHTML = `<div class="mo">
    <div class="mo-card">
      <div class="mo-card__top"><span class="mo-card__brand">Moolre</span><span class="mo-card__name">${esc(d.account?.name || 'Wallet')}</span></div>
      <p class="mo-card__label">Available balance</p>
      <p class="mo-card__amount">${d.account ? ghs(d.account.balance) : '—'}</p>
      <div class="mo-card__stats"><div><span>Received this month</span><b>${ghs(d.totals.in_month)}</b><small>${plural(d.totals.in_count, 'payment')}</small></div>
        <div><span>Withdrawn this month</span><b>${ghs(d.totals.out_month)}</b></div></div>
      ${d.can_withdraw ? `<button class="btn btn--block mo-card__btn" type="button" data-withdraw>${icon('download')} Withdraw to Mobile Money</button>` : ''}
    </div>
    ${d.error ? `<p class="note note--warn">${icon('alert')}<span>Moolre: ${esc(d.error)}</span></p>` : ''}
    ${!d.statement && !d.error ? `<p class="adm-meta">Guest payments work. To see your balance and history here and to withdraw, add your Moolre private key.</p>` : ''}
    ${d.withdrawals.length ? section('Withdrawals', `<div class="rows rows--flat">${d.withdrawals.map((w) => `<div class="row">
      <span class="row__main"><strong>${esc(w.receiver_name || w.receiver)}</strong><small>${esc(w.network)} · ${esc(w.receiver)} · ${esc(when(w.at))}</small>${w.status === 'failed' && w.message ? `<small>${esc(w.message)}</small>` : ''}</span>
      <span class="row__side"><b>− ${ghs(w.amount)}</b>${badge(WSTAT, w.status)}</span></div>`).join('')}</div>`) : ''}
    ${section('Money in and out · last 60 days', d.transactions.length ? `<div class="rows rows--flat">${d.transactions.map((t) => `<div class="row">
      <span class="row__main"><strong>${esc(t.type === 'out' ? `To ${t.payee || 'Mobile Money'}` : t.booking ? t.booking.guest_name : (t.payer ? `From ${t.payer.replace(/^233/, '0')}` : 'Payment'))}</strong>
        <small>${esc([t.booking ? `${t.booking.property} · ${t.booking.booking}` : '', when(t.at)].filter(Boolean).join(' · '))}</small></span>
      <span class="row__side"><b class="${t.type === 'out' ? '' : 'mo-in'}">${t.type === 'out' ? '−' : '+'} ${ghs(t.amount)}</b>${badge(t.type === 'out' ? WSTAT : TSTAT, t.status)}</span></div>`).join('')}</div>`
      : emptyState({ title: d.statement ? 'No transactions yet' : 'History needs the private key', text: d.statement ? 'Guest payments and withdrawals appear here.' : 'Add your Moolre private key to see the wallet history.' }))}
  </div>`;
  box.querySelector('[data-withdraw]')?.addEventListener('click', () => withdrawSheet(d, () => moolreView(box)));
}

function withdrawSheet(d, done) {
  const NETS = [['MTN', 'MTN MoMo', '/assets/brand/pay/mtn-momo.webp'], ['TELECEL', 'Telecel Cash', '/assets/brand/pay/telecel-cash.webp'], ['AT', 'AT Money', '']];
  const m = openModal({ title: 'Withdraw to Mobile Money', content: '<div id="wd"></div>' });
  m.el.classList.add('modal--sheet');
  const root = m.el.querySelector('#wd');
  let draft = { channel: 'MTN', receiver: '', amount: '', note: '' };
  const step1 = (error = '') => {
    root.innerHTML = `<form class="wd" novalidate>
      <p class="wd__bal">Available <b>${d.account ? money(d.account.balance, true) : '—'}</b></p>
      <div class="field"><label for="wd-amount">Amount (GHS)</label><input class="input wd__amount" id="wd-amount" name="amount" inputmode="decimal" placeholder="0.00" value="${esc(draft.amount)}" required>
        ${d.account ? `<button class="text-btn" type="button" data-all>Withdraw everything</button>` : ''}</div>
      <div class="field"><span class="label">Send to</span><div class="wd__nets">${NETS.map(([k, l, img]) => `<label class="wd__net"><input type="radio" name="channel" value="${k}" ${draft.channel === k ? 'checked' : ''}><span>${img ? `<img src="${img}" alt="">` : '<i>AT</i>'}${l}</span></label>`).join('')}</div></div>
      <div class="field"><label for="wd-number">Mobile Money number</label><input class="input" id="wd-number" name="receiver" inputmode="tel" autocomplete="tel" placeholder="024 123 4567" value="${esc(draft.receiver)}" required></div>
      <div class="field"><label for="wd-note">Note (optional)</label><input class="input" id="wd-note" name="note" maxlength="60" placeholder="e.g. December rent" value="${esc(draft.note)}"></div>
      ${error ? `<p class="note note--error">${icon('alert')}<span>${esc(error)}</span></p>` : ''}
      <button class="btn btn--lg btn--block" type="submit">Continue</button></form>`;
    const f = root.querySelector('form');
    f.querySelector('[data-all]')?.addEventListener('click', () => { f.amount.value = (d.account.balance / 100).toFixed(2); });
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      draft = { channel: f.channel.value, receiver: f.receiver.value.trim(), amount: f.amount.value.trim(), note: f.note.value.trim() };
      const amt = Number(draft.amount);
      if (!(amt >= 1)) return step1('Enter an amount of at least GHS 1.00.');
      if (d.account && amt * 100 > d.account.balance) return step1(`You have ${money(d.account.balance, true)} available.`);
      withLoading(f.querySelector('[type=submit]'), async () => {
        try { step2(await api.post('/admin/moolre/check', { channel: draft.channel, receiver: draft.receiver })); } catch (err) { step1(err.message); }
      });
    });
  };
  const step2 = (dest, error = '') => {
    root.innerHTML = `<form class="wd" novalidate>
      <div class="wd__confirm"><p>You are sending</p><strong>GHS ${esc(Number(draft.amount).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 }))}</strong>
        <p>to</p><b>${esc(dest.name)}</b><span>${esc(dest.network)} · ${esc(dest.receiver)}</span></div>
      <p class="adm-meta">Check the name. Money sent to the wrong person cannot be pulled back.</p>
      <div class="field"><label for="wd-pass">Your admin password</label><input class="input" id="wd-pass" name="password" type="password" autocomplete="current-password" required></div>
      ${error ? `<p class="note note--error">${icon('alert')}<span>${esc(error)}</span></p>` : ''}
      <div class="button-row"><button class="btn btn--outline" type="button" data-back>Back</button><button class="btn" type="submit">Send money</button></div></form>`;
    const f = root.querySelector('form');
    f.querySelector('[data-back]').addEventListener('click', () => step1());
    f.password.focus();
    f.addEventListener('submit', (e) => {
      e.preventDefault();
      withLoading(f.querySelector('[type=submit]'), async () => {
        try {
          const r = await api.post('/admin/moolre/withdraw', { ...draft, password: f.password.value });
          step3(r);
        } catch (err) { step2(dest, err.message); }
      });
    });
  };
  const step3 = (r) => {
    const ok = r.status === 'success';
    const failed = r.status === 'failed';
    root.innerHTML = `<div class="wd__done ${failed ? 'is-failed' : ''}">
      <span class="wd__ico">${icon(failed ? 'alert' : 'check')}</span>
      <h3>${ok ? 'Money sent' : failed ? 'Not sent' : 'On its way'}</h3>
      <p>${ok ? `${money(r.amount, true)} is on its way to ${esc(r.receiver_name || r.receiver)} (${esc(r.network)} ${esc(r.receiver)}).`
        : failed ? esc(r.message || 'Moolre could not send this money. Your balance was not reduced.')
          : `Moolre is processing ${money(r.amount, true)} to ${esc(r.receiver_name || r.receiver)}. This page updates when it lands.`}</p>
      <button class="btn btn--block" type="button" data-close-wd>Done</button></div>`;
    root.querySelector('[data-close-wd]').addEventListener('click', () => { m.close(); done(); });
  };
  step1();
}

const INV_STATUS = { draft: 'Draft', issued: 'Unpaid', paid: 'Paid', void: 'Void' };
const invBadge = (s) => `<span class="badge badge--${s === 'paid' ? 'success' : s === 'issued' ? 'pending' : s === 'void' ? 'cancelled' : 'draft'}">${INV_STATUS[s] || s}</span>`;

async function invoiceList(box, p) {
  box.innerHTML = `<form class="adm-search" id="inv-search" role="search"><span>${icon('search')}</span><input name="q" type="search" placeholder="Client, number or booking" value="${esc(p.get('q') || '')}" aria-label="Search invoices"></form><div id="inv-list"><div class="loader"><span class="spinner"></span></div></div>`;
  const form = box.querySelector('#inv-search');
  const apply = () => { location.hash = `money/invoices/${new URLSearchParams(form.q.value.trim() ? { q: form.q.value.trim() } : {})}`; };
  form.q.addEventListener('input', debounce(apply, 450));
  form.addEventListener('submit', (e) => { e.preventDefault(); apply(); });
  const rows = await api.get(`/admin/invoices${toQuery({ q: p.get('q') })}`);
  box.querySelector('#inv-list').innerHTML = rows.length ? `<div class="rows">${rows.map((r) => `<a class="row" href="#invoice/${r.id}">
      <span class="row__main"><strong>${esc(r.client_name)}</strong><small class="mono">${esc(r.number)} · ${esc(formatDate(String(r.issue_date).slice(0, 10)))}</small></span>
      <span class="row__side"><b>${money(r.total)}</b>${invBadge(r.status)}</span></a>`).join('')}</div>`
    : emptyState({ title: 'No invoices yet', text: 'Create an invoice for a booking, an event or any extra service.', action: '<a class="btn btn--sm" href="#invoice/new">New invoice</a>' });
}

// ---------------------------------------------------------------- Invoice: view, print, create and edit
const invoiceDoc = (inv, business) => `<article class="rc rc--invoice ${inv.status === 'paid' ? 'rc--paid' : 'rc--pending'}" aria-label="Invoice">
  <div class="rc-head">
    <div><img src="/assets/brand/logo-dark-160.png" alt="Aurelia Residence" width="378" height="160"><p class="muted2">${esc(business.name)} · Accra, Ghana</p>${business.phone ? `<p class="muted2">${esc(business.phone)}</p>` : ''}${business.email ? `<p class="muted2">${esc(business.email)}</p>` : ''}</div>
    <div class="rc-title"><h2>Invoice</h2><p class="muted2">${esc(inv.number)}</p><p class="muted2">Issued ${esc(formatDate(String(inv.issue_date).slice(0, 10)))}</p>${inv.due_date ? `<p class="muted2">Due ${esc(formatDate(String(inv.due_date).slice(0, 10)))}</p>` : ''}</div>
  </div>
  <dl class="rc-kv">
    <dt>Billed to</dt><dd>${esc(inv.client_name)}</dd>
    ${inv.client_phone ? `<dt>Phone</dt><dd>${esc(inv.client_phone)}</dd>` : ''}
    ${inv.client_email ? `<dt>Email</dt><dd>${esc(inv.client_email)}</dd>` : ''}
    ${inv.booking_reference ? `<dt>Booking ref</dt><dd>${esc(inv.booking_reference)}</dd>` : ''}
  </dl>
  <div class="inv-lines">
    <div class="inv-lines__head"><span>Description</span><span>Qty</span><span>Amount</span></div>
    ${inv.items.map((it) => `<div><span>${esc(it.description)}<small>${money(it.unit_amount, true)} each</small></span><span>${esc(it.quantity)}</span><span>${money(Math.round(it.quantity * it.unit_amount), true)}</span></div>`).join('')}
  </div>
  <div class="rc-total"><span><span class="muted2">${inv.status === 'paid' ? 'Total paid' : 'Total due'}</span></span><strong>${money(inv.total, true)}</strong>${inv.status === 'paid' || inv.status === 'void' ? `<span class="rc-stamp">${INV_STATUS[inv.status]}</span>` : ''}</div>
  ${inv.notes ? `<p class="rc-note">${esc(inv.notes)}</p>` : ''}
</article>`;

let businessCache;
const business = async () => (businessCache ||= await api.get('/settings').then((s) => ({ name: s.company_name || 'Aurelia Residence', phone: s.contact_phone || '', email: s.contact_email || '' })).catch(() => ({ name: 'Aurelia Residence', phone: '', email: '' })));

async function invoiceView({ view, arg }) {
  const [first, second] = (arg || 'new').split('/');
  if (first === 'new') return invoiceEditor(view, null, second || null);
  const [inv, biz] = await Promise.all([api.get(`/admin/invoices/${encodeURIComponent(first)}`), business()]);
  if (second === 'edit') return invoiceEditor(view, inv, null);
  const wa = inv.client_phone ? `https://wa.me/${waNumber(inv.client_phone)}?text=${encodeURIComponent(`Hello ${inv.client_name}, here is invoice ${inv.number} from ${biz.name}: total ${money(inv.total, true)}${inv.status === 'paid' ? ' (paid)' : ''}.`)}` : '';
  view.innerHTML = `<div class="adm-page adm-page--doc">
    ${head(inv.number, '', `<a class="btn btn--outline btn--sm" href="#money/invoices">${icon('arrow-left')} Invoices</a>`)}
    <div class="doc-block">${invoiceDoc(inv, biz)}
      <div class="doc-actions">
        <button class="btn btn--sm" type="button" data-print>${icon('download')} Download PDF</button>
        ${inv.client_email ? `<button class="btn btn--outline btn--sm" type="button" data-email>${icon('mail')} Email</button>` : ''}
        ${wa ? `<a class="btn btn--outline btn--sm" href="${esc(wa)}" target="_blank" rel="noopener">${icon('whatsapp')} WhatsApp</a>` : ''}
        <a class="btn btn--outline btn--sm" href="#invoice/${inv.id}/edit">${icon('edit')} Edit</a>
        ${inv.status !== 'paid' && inv.status !== 'void' ? '<button class="btn btn--outline btn--sm" type="button" data-paid>' + icon('check') + ' Mark paid</button>' : ''}
      </div></div></div>`;
  view.querySelector('[data-print]').addEventListener('click', (e) => printReceipt(e.currentTarget));
  view.querySelector('[data-email]')?.addEventListener('click', (e) => withLoading(e.currentTarget, async () => {
    try { await api.post(`/admin/invoices/${inv.id}/email`, {}); toast(`Invoice sent to ${inv.client_email}`, 'success'); } catch (err) { toast(err.message, 'error'); }
  }));
  view.querySelector('[data-paid]')?.addEventListener('click', (e) => withLoading(e.currentTarget, async () => {
    try {
      await api.put(`/admin/invoices/${inv.id}`, { ...inv, status: 'paid', items: inv.items.map((it) => ({ description: it.description, quantity: it.quantity, unit_ghs: it.unit_amount / 100 })), issue_date: String(inv.issue_date).slice(0, 10), due_date: inv.due_date ? String(inv.due_date).slice(0, 10) : '' });
      toast('Invoice marked as paid', 'success'); route();
    } catch (err) { toast(err.message, 'error'); }
  }));
}

async function invoiceEditor(view, inv, bookingRef) {
  let seed = inv;
  if (!inv && bookingRef) {
    const { booking: b } = await api.get(`/admin/bookings/${encodeURIComponent(bookingRef)}`);
    const q = b.price_breakdown;
    seed = {
      client_name: b.guest_name, client_email: b.guest_email, client_phone: local(b.guest_phone), booking_reference: b.reference,
      notes: `${b.property.name} · ${dateRangeLabel(b.check_in, b.check_out)} · ${plural(b.guests, 'guest')}`,
      status: ['confirmed', 'completed'].includes(b.status) ? 'paid' : 'issued',
      items: [{ description: `${b.property.name}: ${q.basis_label}`, quantity: 1, unit_amount: q.subtotal }, ...q.fees.map((f) => ({ description: f.label, quantity: 1, unit_amount: f.amount }))],
    };
  }
  const s = seed || { items: [{ description: '', quantity: 1, unit_amount: 0 }], status: 'issued' };
  const v = (k) => esc(s[k] ?? '');
  const ghs = (p) => (p ? String(p / 100) : '');
  view.innerHTML = `<div class="adm-page">
    ${head(inv ? `Edit ${inv.number}` : 'New invoice', '', `<a class="btn btn--outline btn--sm" href="${inv ? `#invoice/${inv.id}` : '#money/invoices'}">${icon('arrow-left')} Back</a>`)}
    <form class="inv-form" id="inv-form" novalidate>
      <section class="adm-card"><h2>Client</h2>
        <div class="field"><label for="client_name">Name</label><input class="input" id="client_name" name="client_name" required maxlength="120" value="${v('client_name')}" autocomplete="off"></div>
        <div class="grid2"><div class="field"><label for="client_phone">Phone</label><input class="input" id="client_phone" name="client_phone" type="tel" maxlength="30" value="${v('client_phone')}"></div>
        <div class="field"><label for="client_email">Email</label><input class="input" id="client_email" name="client_email" type="email" maxlength="254" value="${v('client_email')}"></div></div>
        <div class="field"><label for="booking_reference">Booking reference <span class="muted">(optional)</span></label><input class="input" id="booking_reference" name="booking_reference" maxlength="40" value="${v('booking_reference')}" ${inv ? 'disabled' : ''}></div>
      </section>
      <section class="adm-card"><h2>Items</h2>
        <div class="inv-item__head" aria-hidden="true"><span>Description</span><span>Qty</span><span>Price (GHS)</span></div>
        <div id="inv-items" class="inv-items"></div>
        <button class="btn btn--outline btn--sm" type="button" id="add-item">${icon('plus')} Add line</button>
        <div class="inv-sum"><span>Total</span><strong id="inv-total">GHS 0</strong></div>
      </section>
      <section class="adm-card"><h2>Details</h2>
        <div class="grid2"><div class="field"><label for="issue_date">Issue date</label><input class="input" id="issue_date" name="issue_date" type="date" value="${esc(s.issue_date ? String(s.issue_date).slice(0, 10) : todayIso())}"></div>
        <div class="field"><label for="due_date">Due date</label><input class="input" id="due_date" name="due_date" type="date" value="${esc(s.due_date ? String(s.due_date).slice(0, 10) : '')}"></div></div>
        <fieldset class="pick"><legend>Status</legend>${['issued', 'paid', 'draft', 'void'].map((k) => `<label><input type="radio" name="status" value="${k}" ${s.status === k ? 'checked' : ''}><span>${INV_STATUS[k]}</span></label>`).join('')}</fieldset>
        <div class="field"><label for="notes">Notes <span class="muted">(printed on the invoice)</span></label><textarea class="textarea" id="notes" name="notes" rows="3" maxlength="2000">${v('notes')}</textarea></div>
      </section>
      <div class="adm-save"><button class="btn btn--block" type="submit">${inv ? 'Save invoice' : 'Create invoice'}</button></div>
    </form></div>`;
  const list = view.querySelector('#inv-items');
  const total = () => {
    const sum = $$('.inv-item', list).reduce((t, r) => t + Math.round((Number($('[data-k="quantity"]', r).value) || 0) * Math.round((Number($('[data-k="unit_ghs"]', r).value) || 0) * 100)), 0);
    view.querySelector('#inv-total').textContent = money(sum, true);
  };
  const addItem = (it = {}) => {
    const row = document.createElement('div');
    row.className = 'inv-item';
    row.innerHTML = `<input class="input" data-k="description" maxlength="200" placeholder="Description" aria-label="Description" value="${esc(it.description || '')}">
      <input class="input" data-k="quantity" type="number" inputmode="decimal" min="0" step="any" aria-label="Quantity" value="${esc(it.quantity ?? 1)}">
      <input class="input" data-k="unit_ghs" type="number" inputmode="decimal" min="0" step="0.01" placeholder="0.00" aria-label="Unit price in GHS" value="${esc(ghs(it.unit_amount))}">
      <button class="btn btn--ghost btn--icon" type="button" data-remove aria-label="Remove line">${icon('trash')}</button>`;
    list.append(row);
    total();
  };
  (s.items?.length ? s.items : [{}]).forEach(addItem);
  view.querySelector('#add-item').addEventListener('click', () => { addItem(); $$('.inv-item [data-k="description"]', list).at(-1).focus(); });
  list.addEventListener('input', total);
  list.addEventListener('click', (e) => { if (e.target.closest('[data-remove]')) { e.target.closest('.inv-item').remove(); total(); } });
  const form = view.querySelector('#inv-form');
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    clearFieldErrors(form);
    const d = formData(form);
    const payload = { ...d, items: $$('.inv-item', list).map((r) => Object.fromEntries($$('[data-k]', r).map((i) => [i.dataset.k, i.value.trim()]))) };
    withLoading(form.querySelector('[type="submit"]'), async () => {
      try {
        const saved = inv ? await api.put(`/admin/invoices/${inv.id}`, payload) : await api.post('/admin/invoices', payload);
        toast(inv ? 'Invoice saved' : `Invoice ${saved.number} created`, 'success');
        location.hash = `invoice/${saved.id}`;
      } catch (err) { if (err.details) showFieldErrors(form, err.details); toast(err.message, 'error'); }
    });
  });
}

// ======================================================================== Residences
async function properties(ctx) {
  if (ctx.arg === 'new') return newResidence(ctx.view);
  if (/^\d+$/.test(ctx.arg || '')) return propertyEditor(ctx);
  if (ctx.arg === 'order') return reorderResidences(ctx.view);
  const p = hashParams(ctx.arg);
  const filters = [['', 'All'], ['published', 'Live'], ['draft', 'Drafts'], ['unpublished', 'Hidden'], ['archived', 'Archived']];
  ctx.view.innerHTML = `<div class="adm-page">${head('Residences', '', `<a class="btn btn--outline btn--sm" href="#properties/order">${icon('grid')} Reorder</a><a class="btn btn--sm" href="#properties/new">${icon('plus')} Add</a>`)}
    <div class="seg" role="tablist">${filters.map(([k, l]) => `<a class="seg__item" href="#properties/${k ? `status=${k}` : ''}" ${(p.get('status') || '') === k ? 'aria-current="true"' : ''}>${l}</a>`).join('')}</div>
    <div id="prop-list"><div class="loader"><span class="spinner"></span></div></div></div>`;
  const rows = await api.get(`/admin/properties${toQuery({ status: p.get('status') })}`);
  ctx.view.querySelector('#prop-list').innerHTML = rows.length ? `<div class="homes">${rows.map((r) => `<a class="home" href="#properties/${r.id}">
      <span class="home__img">${r.cover ? `<img src="${esc(safeUrl(r.cover))}" alt="" loading="lazy" decoding="async">` : ''}</span>
      <span class="home__body"><strong>${esc(r.name)}</strong><small>${esc(r.area)}, ${esc(r.city)}</small>
        <span class="home__meta"><b>${money(r.nightly_rate)}</b><small>/ night</small>${statusBadge(r.status, r.status === 'published' ? 'Live' : undefined)}</span>
        <small>${plural(r.upcoming, 'upcoming stay')}</small></span>
      <span class="home__go">${icon('edit')}</span></a>`).join('')}</div>`
    : emptyState({ title: 'No residences here', text: 'Add a residence to start taking bookings.', action: '<a class="btn btn--sm" href="#properties/new">Add residence</a>' });
}

/** The order residences show on the website: move them up or down, then save. */
async function reorderResidences(view) {
  view.innerHTML = `<div class="adm-page">${head('Website order', 'The first residence shows first on the website and on the home page.', '<a class="btn btn--outline btn--sm" href="#properties">Cancel</a>')}
    <div id="ord-list"><div class="loader"><span class="spinner"></span></div></div></div>`;
  let list = await api.get('/admin/properties/order');
  const saved = JSON.stringify(list.map((r) => r.id));
  const box = view.querySelector('#ord-list');
  const paint = () => {
    const dirty = JSON.stringify(list.map((r) => r.id)) !== saved;
    box.innerHTML = `<ol class="ord">${list.map((r, i) => `<li class="ord__item">
        <span class="ord__n">${i + 1}</span>
        <span class="ord__img">${r.cover ? `<img src="${esc(safeUrl(r.cover))}" alt="" loading="lazy" decoding="async">` : ''}</span>
        <span class="ord__body"><strong>${esc(r.name)}</strong><small>${esc(r.area || r.city || '')}${r.status === 'published' ? '' : ` · ${esc(r.status === 'unpublished' ? 'Hidden' : r.status === 'draft' ? 'Draft' : r.status)}`}</small>
          <span class="ord__jump">${i ? `<button type="button" class="text-btn" data-top="${i}">Move to top</button>` : ''}${i < list.length - 1 ? `<button type="button" class="text-btn" data-bottom="${i}">Move to bottom</button>` : ''}</span></span>
        <span class="ord__btns"><button type="button" class="round" data-up="${i}" aria-label="Move ${esc(r.name)} up" ${i ? '' : 'disabled'}>${icon('chevron-down', 'icon--up')}</button>
          <button type="button" class="round" data-down="${i}" aria-label="Move ${esc(r.name)} down" ${i < list.length - 1 ? '' : 'disabled'}>${icon('chevron-down')}</button></span></li>`).join('')}</ol>
      <div class="ord__bar"><button class="btn btn--block" type="button" id="ord-save" ${dirty ? '' : 'disabled'}>${dirty ? 'Save order' : 'Order saved'}</button></div>`;
  };
  const move = (from, to) => { const [x] = list.splice(from, 1); list.splice(to, 0, x); paint(); };
  box.addEventListener('click', async (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.up) move(+b.dataset.up, +b.dataset.up - 1);
    else if (b.dataset.down) move(+b.dataset.down, +b.dataset.down + 1);
    else if (b.dataset.top) move(+b.dataset.top, 0);
    else if (b.dataset.bottom) move(+b.dataset.bottom, list.length - 1);
    else if (b.id === 'ord-save') {
      b.disabled = true; b.textContent = 'Saving…';
      try {
        await api.put('/admin/properties/order', { ids: list.map((r) => r.id) });
        toast('Order saved. The website shows it within a few minutes.');
        location.hash = 'properties';
      } catch (err) { toast(err.message, 'error'); b.disabled = false; b.textContent = 'Save order'; }
    }
  });
  paint();
}

// ======================================================================== Analytics
async function analytics({ view, arg }) {
  const p = hashParams(arg);
  const r = await api.get(`/admin/reports${toQuery({ from: p.get('from'), to: p.get('to') })}`);
  const net = r.totals.gross - r.totals.refunded;
  const maxRev = Math.max(1, ...r.revenue.map((m) => m.gross - m.refunded));
  const maxVal = Math.max(1, ...r.properties.map((x) => x.booked_value));
  view.innerHTML = `<div class="adm-page">${head('Analytics', `${formatDate(r.from)} – ${formatDate(r.to)}`)}
    <form class="range" id="report-range"><input class="input" type="date" name="from" aria-label="From" value="${esc(r.from)}"><span>to</span><input class="input" type="date" name="to" aria-label="To" value="${esc(r.to)}"><button class="btn btn--sm" type="submit">Apply</button></form>
    <div class="kpis">
      ${kpi('Net revenue', money(net), r.totals.refunded ? `${money(r.totals.refunded)} refunded` : 'Verified payments')}
      ${kpi('Bookings', r.totals.bookings, 'By check-in date')}
      ${kpi('Nights booked', r.totals.nights)}
      ${kpi('Occupancy', `${r.totals.occupancy}%`, `${plural(r.properties.length, 'residence')}`)}
    </div>
    ${section('Revenue by month', r.revenue.length ? `<div class="vbars" role="img" aria-label="Net revenue by month">${r.revenue.map((m) => `<div class="vbar"><span class="vbar__track"><span class="vbar__fill" style="height:${Math.max(3, Math.round(((m.gross - m.refunded) / maxRev) * 100))}%"></span></span><small>${esc(monthLabel(m.month))}</small><b>${esc(money(m.gross - m.refunded).replace('GH₵', '').replace('GHS', '').trim())}</b></div>`).join('')}</div>` : '<p class="adm-none">No verified payments in this period.</p>')}
    ${section('Residences', r.properties.length ? `<div class="hbars">${r.properties.map((x) => `<div class="hbar"><div class="hbar__top"><span>${esc(x.name)}</span><b>${money(x.booked_value)}</b></div>
      <span class="hbar__track"><span style="width:${Math.round((x.booked_value / maxVal) * 100)}%"></span></span><small>${plural(x.bookings, 'booking')} · ${plural(x.booked_nights, 'night')} · ${x.occupancy}% occupancy</small></div>`).join('')}</div>` : '<p class="adm-none">No active residences.</p>')}
    <div class="adm-cols">
      ${section('Payment methods', r.channels.length ? `<div class="rows rows--flat">${r.channels.map((c) => `<div class="row"><span class="row__main"><strong>${esc(c.channel.replace(/_/g, ' ').replace(/^\w/, (x) => x.toUpperCase()))}</strong><small>${plural(c.n, 'payment')}</small></span><span class="row__side"><b>${money(c.amount)}</b></span></div>`).join('')}</div>` : '<p class="adm-none">No payments yet.</p>')}
      ${section('Booking outcomes', r.status_breakdown.length ? `<div class="rows rows--flat">${r.status_breakdown.map((s) => `<div class="row"><span class="row__main">${statusBadge(s.status)}</span><span class="row__side"><b>${s.n}</b></span></div>`).join('')}</div>` : '<p class="adm-none">No bookings in this period.</p>')}
    </div></div>`;
  view.querySelector('#report-range').addEventListener('submit', (e) => { e.preventDefault(); location.hash = `analytics/${new URLSearchParams(formData(e.target))}`; });
}

// ---------------------------------------------------------------- Link-preview card
/** Draws the branded 1200×630 card for a residence and stores it as its link preview. */
async function refreshOgCard(p, cover) {
  const src = cover || (p.images || []).find((i) => i.is_cover)?.url || p.images?.[0]?.url;
  if (!src) throw new Error('Add a cover photo first.');
  const file = await renderOgCard(p, src);
  return (await api.upload(`/admin/properties/${p.id}/og-card`, file)).og_image_url;
}

// ---------------------------------------------------------------- Add a residence (simple, one page)
const HOUSE_RULES = 'No smoking indoors\nNo parties or events\nQuiet hours from 10 pm to 7 am\nGuests must present a valid ID at check-in\nPets are not allowed';

/** Phone photos can be huge: scale to at most 2000 px and re-encode as JPEG before upload. */
async function shrinkImage(file, max = 2000) {
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, max / Math.max(bmp.width, bmp.height));
    if (scale === 1 && file.size < 2_500_000 && /jpeg|webp/.test(file.type)) return file;
    const c = document.createElement('canvas');
    c.width = Math.round(bmp.width * scale);
    c.height = Math.round(bmp.height * scale);
    c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
    const blob = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.86));
    return blob ? new File([blob], `${file.name.replace(/\.[^.]+$/, '')}.jpg`, { type: 'image/jpeg' }) : file;
  } catch { return file; }
}

const summaryFrom = (text) => {
  const t = text.replace(/\s+/g, ' ').trim();
  const stop = t.search(/[.!?](\s|$)/);
  const first = stop > 30 ? t.slice(0, stop + 1) : t;
  return first.length <= 280 ? first : `${first.slice(0, 277).replace(/\s+\S*$/, '')}…`;
};

async function newResidence(view) {
  const amenities = await api.get('/admin/amenities');
  let cover = null;
  const photos = [];
  const stepper = (name, label, ico, value, min, max) => `<div class="nr-step">
      <span class="nr-step__ico">${icon(ico)}</span><span class="nr-step__label">${label}</span>
      <div class="nr-step__ctl"><button type="button" data-step="-1" aria-label="Fewer ${label.toLowerCase()}">${icon('minus')}</button>
        <input name="${name}" type="number" inputmode="numeric" min="${min}" max="${max}" value="${value}" aria-label="${label}">
        <button type="button" data-step="1" aria-label="More ${label.toLowerCase()}">${icon('plus')}</button></div></div>`;
  const sec = (n, title, hint, body) => `<section class="nr-sec"><div class="nr-sec__head"><span class="nr-sec__n">${String(n).padStart(2, '0')}</span><div><h2>${title}</h2>${hint ? `<p>${hint}</p>` : ''}</div></div>${body}</section>`;

  view.innerHTML = `<div class="adm-page nr">
    ${head('Add a residence', 'Nine quick sections. You can fine-tune anything later.', `<a class="btn btn--outline btn--sm" href="#properties">${icon('arrow-left')} Back</a>`)}
    <form id="nr-form" class="nr-form" novalidate>
      ${sec(1, 'Property name', '', `<div class="field"><input class="input nr-big" id="nr-name" name="name" maxlength="120" placeholder="e.g. The Onyx Residence" required></div>`)}
      ${sec(2, 'Property category', '', `<fieldset class="pick nr-cats">${Object.entries(CATEGORY_LABELS).map(([k, l], i) => `<label><input type="radio" name="category" value="${k}" ${i === 0 ? 'checked' : ''}><span>${esc(l.replace(/s$/, ''))}</span></label>`).join('')}</fieldset>`)}
      ${sec(3, 'Location', 'The neighbourhood and city guests will see.', `<div class="grid2">
        <div class="field"><label for="nr-area">Neighbourhood</label><input class="input" id="nr-area" name="area" maxlength="80" placeholder="East Legon" required></div>
        <div class="field"><label for="nr-city">City / town</label><input class="input" id="nr-city" name="city" maxlength="80" value="Accra" required></div></div>
        <div class="field"><label for="nr-address">Street address <span class="muted">(optional, shown only after a booking is confirmed)</span></label><input class="input" id="nr-address" name="address_line" maxlength="200"></div>`)}
      ${sec(4, 'Short description', 'A few sentences about the space and what makes it special.', `<div class="field"><textarea class="textarea" id="nr-desc" name="description" rows="5" maxlength="2000" placeholder="A bright two-bedroom apartment in a secure gated estate, minutes from Accra Mall…"></textarea><p class="field-hint"><span id="nr-count">0</span> characters · at least 40</p></div>`)}
      ${sec(5, 'Rooms and guests', '', `<div class="nr-steps">
        ${stepper('bedrooms', 'Bedrooms', 'bed', 1, 0, 30)}${stepper('bathrooms', 'Bathrooms', 'bath', 1, 0, 30)}
        ${stepper('living_areas', 'Sitting areas', 'sofa', 1, 0, 20)}${stepper('max_guests', 'Guests', 'users', 2, 1, 50)}</div>`)}
      ${sec(6, 'Price', 'All prices are per night.', `<div class="field"><div class="nr-price"><span class="nr-price__cur">GHS</span><input class="input" id="nr-price" name="nightly_rate_ghs" type="number" inputmode="decimal" min="1" step="1" placeholder="1200" required><span class="nr-price__per">per night</span></div></div>`)}
      ${sec(7, 'Amenities', 'Tap to include or leave out.', `<div class="chips nr-amen">${amenities.map((a) => `<label class="chip"><input type="checkbox" name="amenity" value="${esc(a.code)}" checked><span>${icon(a.icon || 'check')} ${esc(a.name)}</span></label>`).join('')}</div>`)}
      ${sec(8, 'Cover image', 'The main photo on the residence card and page.', `<label class="nr-cover" id="nr-cover"><input type="file" accept="image/*" class="visually-hidden" id="nr-cover-input">
        <span class="nr-cover__empty">${icon('upload')}<strong>Choose cover photo</strong><small>Landscape works best</small></span></label>`)}
      ${sec(9, 'Main images', 'Rooms, kitchen, bathrooms, views. Add as many as you like.', `<div class="nr-photos" id="nr-photos"></div>
        <label class="nr-add"><input type="file" accept="image/*" multiple class="visually-hidden" id="nr-photos-input">${icon('plus')}<span>Add photos</span></label>`)}
      <div class="nr-save">
        <label class="nr-pub"><input type="checkbox" name="publish" checked><span class="nr-pub__sw"></span><span>Publish on the website now</span></label>
        <button class="btn btn--block" type="submit">${icon('check')} Add residence</button>
      </div>
    </form></div>`;

  const form = view.querySelector('#nr-form');
  // A field's error goes away as soon as it is edited.
  form.addEventListener('input', (e) => {
    const field = e.target.closest('.field');
    if (!field?.classList.contains('has-error')) return;
    field.classList.toggle('has-error', false);
    e.target.removeAttribute('aria-invalid');
    field.querySelectorAll('.field-error').forEach((x) => { x.textContent = ''; x.hidden = true; });
  });
  const desc = form.querySelector('#nr-desc');
  desc.addEventListener('input', () => { view.querySelector('#nr-count').textContent = desc.value.trim().length; });
  form.addEventListener('click', (e) => {
    const b = e.target.closest('[data-step]');
    if (!b) return;
    const input = b.parentElement.querySelector('input');
    input.value = Math.min(Number(input.max), Math.max(Number(input.min), (Number(input.value) || 0) + Number(b.dataset.step)));
  });

  const coverBox = view.querySelector('#nr-cover');
  view.querySelector('#nr-cover-input').addEventListener('change', (e) => {
    const f = e.target.files[0];
    if (!f) return;
    cover = f;
    coverBox.classList.add('has-img');
    let img = coverBox.querySelector('.nr-cover__img');
    if (!img) { img = document.createElement('img'); img.className = 'nr-cover__img'; img.alt = ''; coverBox.append(img); }
    img.src = URL.createObjectURL(f);
    coverBox.classList.remove('is-missing');
    let tag = coverBox.querySelector('.nr-cover__tag');
    if (!tag) { tag = document.createElement('span'); tag.className = 'nr-cover__tag'; coverBox.append(tag); }
    tag.innerHTML = `${icon('edit')} Change`;
  });

  const grid = view.querySelector('#nr-photos');
  const paintPhotos = () => {
    grid.innerHTML = photos.map((f, i) => `<figure class="nr-ph"><img src="${f.url}" alt=""><button type="button" data-drop="${i}" aria-label="Take out this photo">${icon('close')}</button></figure>`).join('');
  };
  view.querySelector('#nr-photos-input').addEventListener('change', (e) => {
    for (const f of e.target.files) photos.push(Object.assign(f, { url: URL.createObjectURL(f) }));
    e.target.value = '';
    paintPhotos();
  });
  grid.addEventListener('click', (e) => {
    const b = e.target.closest('[data-drop]');
    if (!b) return;
    photos.splice(Number(b.dataset.drop), 1);
    paintPhotos();
  });

  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearFieldErrors(form);
    const d = formData(form);
    const publish = form.publish.checked;
    const errs = {};
    if ((d.name || '').trim().length < 3) errs.name = 'Enter the property name.';
    if ((d.area || '').trim().length < 2) errs.area = 'Enter the neighbourhood.';
    if ((d.city || '').trim().length < 2) errs.city = 'Enter the city or town.';
    if ((d.description || '').trim().length < 40) errs.description = 'Write at least 40 characters.';
    if (!(Number(d.nightly_rate_ghs) > 0)) errs.nightly_rate_ghs = 'Enter the price per night.';
    if (!cover) errs.cover = 'Choose a cover photo.';
    if (Object.keys(errs).length) {
      showFieldErrors(form, errs);
      if (errs.cover) coverBox.classList.add('is-missing');
      toast(Object.values(errs)[0], 'error');
      form.querySelector('[aria-invalid="true"], .is-missing')?.scrollIntoView({ block: 'center' });
      return;
    }
    coverBox.classList.remove('is-missing');
    const payload = {
      name: d.name.trim(), category: d.category, area: d.area.trim(), city: d.city.trim(), region: '', address_line: (d.address_line || '').trim(),
      description: d.description.trim(), summary: summaryFrom(d.description),
      bedrooms: d.bedrooms, bathrooms: d.bathrooms, living_areas: d.living_areas, max_guests: d.max_guests,
      nightly_rate_ghs: d.nightly_rate_ghs, amenities: $$('input[name="amenity"]:checked', form).map((i) => i.value),
      house_rules: HOUSE_RULES, check_in_time: '14:00', check_out_time: '11:00', featured: false, fees: [],
    };
    const total = 1 + photos.length;
    const m = openModal({
      title: 'Adding residence',
      content: `<div class="nr-prog"><div class="nr-prog__bar"><span id="nr-bar"></span></div><ul class="nr-prog__list">
        <li data-s="save">${icon('check')} Saving details</li><li data-s="cover">${icon('check')} Uploading cover photo</li>
        <li data-s="photos">${icon('check')} Uploading photos <b id="nr-n">0/${photos.length}</b></li><li data-s="card">${icon('check')} Creating link preview</li>${publish ? `<li data-s="pub">${icon('check')} Publishing</li>` : ''}</ul></div>`,
    });
    m.el.querySelector('.modal__close')?.setAttribute('hidden', '');
    const mark = (s, state = 'done') => m.el.querySelector(`[data-s="${s}"]`)?.setAttribute('data-state', state);
    let done = 0;
    const bump = () => { done += 1; m.el.querySelector('#nr-bar').style.width = `${Math.round((done / (total + 1)) * 100)}%`; };
    let saved;
    try {
      mark('save', 'busy');
      saved = await api.post('/admin/properties', payload);
      mark('save'); bump();
      mark('cover', 'busy');
      await api.upload(`/admin/properties/${saved.id}/images?alt=${encodeURIComponent(`${saved.name}, cover photo`)}`, await shrinkImage(cover));
      mark('cover'); bump();
      mark('photos', 'busy');
      let failed = 0;
      for (const [i, f] of photos.entries()) {
        try { await api.upload(`/admin/properties/${saved.id}/images?alt=${encodeURIComponent(`${saved.name}, photo ${i + 2}`)}`, await shrinkImage(f)); } catch { failed += 1; }
        m.el.querySelector('#nr-n').textContent = `${i + 1}/${photos.length}`;
        bump();
      }
      mark('photos', failed ? 'warn' : 'done');
      mark('card', 'busy');
      try { await refreshOgCard(saved, cover); mark('card'); } catch { mark('card', 'warn'); }
      if (publish) { mark('pub', 'busy'); await api.post(`/admin/properties/${saved.id}/status`, { status: 'published' }); mark('pub'); }
      m.el.querySelector('#nr-bar').style.width = '100%';
      m.el.querySelector('.modal__body').insertAdjacentHTML('beforeend', `<div class="nr-done">
        <p class="nr-done__h">${icon('check')} ${esc(saved.name)} ${publish ? 'is live' : 'is saved as a draft'}</p>
        ${failed ? `<p class="small muted">${plural(failed, 'photo')} could not be uploaded. You can add them from the residence page.</p>` : ''}
        <div class="two">${publish ? `<a class="btn btn--sm" href="/properties/${esc(saved.slug)}" target="_blank" rel="noopener">${icon('eye')} View live</a>` : ''}<a class="btn btn--outline btn--sm" href="#properties/${saved.id}" data-close>${icon('edit')} Edit details</a></div>
        <a class="text-btn" href="#properties/new" data-again>${icon('plus')} Add another residence</a></div>`);
      m.el.querySelector('[data-again]').addEventListener('click', (ev) => { ev.preventDefault(); m.close(); route(); });
      m.el.querySelector('.modal__close')?.removeAttribute('hidden');
    } catch (err) {
      m.close();
      if (err.details) showFieldErrors(form, err.details);
      toast(saved ? `${saved.name} was saved, but: ${err.message}` : err.message, 'error');
      if (saved) location.hash = `properties/${saved.id}`;
    }
  });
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
      <label class="dropzone" id="dropzone">${icon('upload')}<span><strong>Choose photos</strong> or drop them here</span><input type="file" id="photo-input" accept="image/*" multiple class="visually-hidden"></label>
      <div id="upload-progress" aria-live="polite" class="small muted"></div>
      <div class="photo-grid" id="photo-grid"></div>
    </section>
    <section class="editor-section glass og-sec" style="margin-top:var(--space-5)"><h2>Link preview</h2>
      <p class="muted">What people see when this residence's link is shared on WhatsApp, Facebook or X. It updates when you save changes.</p>
      <div class="og-frame"><img id="og-img" alt="Link preview card" src="${esc(safeUrl(p.og_image_url || `/assets/og/${p.slug}.jpg`))}"><span class="og-none" id="og-none">No branded card yet</span></div>
      <div class="button-row"><button class="btn btn--sm" type="button" id="og-refresh">${icon('refresh')} Refresh link preview</button>${p.status === 'published' ? `<a class="btn btn--outline btn--sm" href="https://wa.me/?text=${encodeURIComponent(`${location.origin}/properties/${p.slug}`)}" target="_blank" rel="noopener">${icon('whatsapp')} Share on WhatsApp</a>` : ''}</div>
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
        // Keep the link preview in step with the new name, price and rooms.
        if (!isNew) refreshOgCard(saved).then((url) => { const img = $('#og-img'); if (img) { img.src = url; img.hidden = false; } }).catch(() => {});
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
  const ogImg = $('#og-img');
  ogImg.addEventListener('error', () => { ogImg.hidden = true; $('#og-none').hidden = false; });
  ogImg.addEventListener('load', () => { $('#og-none').hidden = true; });
  $('#og-refresh').addEventListener('click', (e) => withLoading(e.currentTarget, async () => {
    try {
      const fresh = await api.get(`/admin/properties/${p.id}`);
      ogImg.src = await refreshOgCard(fresh);
      ogImg.hidden = false;
      toast('Link preview updated', 'success');
    } catch (err) { toast(err.message, 'error'); }
  }));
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
    const list = [...files].filter((f) => /^image\//.test(f.type));
    if (!list.length) return toast('Choose photos (JPEG, PNG, WebP or HEIC).', 'error');
    for (let i = 0; i < list.length; i++) {
      const f = await shrinkImage(list[i]);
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
    <section class="editor-section glass ntf" id="ntf"><h2>Notifications</h2>
      <p class="muted">Get an alert on this phone or computer, even when the admin is closed.</p>
      <div class="ntf__row"><div><strong id="ntf-state">Checking…</strong><small id="ntf-hint"></small></div>
        <label class="nr-pub"><input type="checkbox" id="ntf-on"><span class="nr-pub__sw"></span></label></div>
      <div class="ntf__topics">
        <label class="check"><input type="checkbox" value="orders" checked> <span><b>New paid bookings</b><small>Guest, residence, dates and amount</small></span></label>
        ${ONLINE ? `<label class="check"><input type="checkbox" value="payments" checked> <span><b>${esc(ONLINE)} payments received</b><small>Who paid, how much and how</small></span></label>` : ''}
        ${PAYSTACK_TRACK ? '<label class="check"><input type="checkbox" value="payouts" checked> <span><b>Paystack payouts to your bank / MoMo</b><small>When Paystack sends the money it holds to your account</small></span></label>' : ''}
      </div>
      <div class="button-row"><button class="btn btn--outline btn--sm" type="button" id="ntf-test" disabled>${icon('bell')} Send a test notification</button></div>
    </section>
    <form class="editor" id="settings-form" novalidate>
      <section class="editor-section glass"><h2>Contact details</h2><p class="muted">Shown in the footer and on the contact page. Leave a field empty to hide it.</p>
        <div class="form-row form-row--2"><div class="field"><label for="company_name">Company name</label><input class="input" id="company_name" name="company_name" required value="${esc(s.company_name)}"></div>
        <div class="field"><label for="contact_email">Email</label><input class="input" id="contact_email" name="contact_email" type="email" value="${esc(s.contact_email)}"></div></div>
        <div class="form-row form-row--2"><div class="field"><label for="contact_phone">Phone</label><input class="input" id="contact_phone" name="contact_phone" type="tel" value="${esc(s.contact_phone)}"></div>
        <div class="field"><label for="whatsapp_number">WhatsApp number</label><input class="input" id="whatsapp_number" name="whatsapp_number" type="tel" placeholder="+233…" value="${esc(s.whatsapp_number)}"></div></div>
        <div class="form-row form-row--2"><div class="field"><label for="office_address">Office address</label><input class="input" id="office_address" name="office_address" value="${esc(s.office_address)}"></div>
        <div class="field"><label for="office_hours">Office hours</label><input class="input" id="office_hours" name="office_hours" placeholder="Mon–Sat, 8 am – 6 pm" value="${esc(s.office_hours)}"></div></div>
      </section>
      <section class="editor-section glass"><h2>Payment accounts</h2><p class="muted">Where guests send their money. Shown on the checkout page with the booking reference.</p>
        <div class="form-row form-row--3"><div class="field"><label for="momo-name">MoMo wallet name</label><input class="input" id="momo-name" name="momo_payee.name" value="${esc(s.momo_payee?.name || '')}"></div>
        <div class="field"><label for="momo-number">MoMo number</label><input class="input" id="momo-number" name="momo_payee.number" type="tel" value="${esc(String(s.momo_payee?.number || '').replace(/^\+233/, '0'))}"></div>
        <div class="field"><label for="momo-network">Network</label><input class="input" id="momo-network" name="momo_payee.network" placeholder="Telecel Cash" value="${esc(s.momo_payee?.network || '')}"></div></div>
        <p class="small muted" style="margin-top:4px">Second Mobile Money wallet (optional; leave the number empty to hide it)</p>
        <div class="form-row form-row--3"><div class="field"><label for="momo2-name">MoMo wallet name</label><input class="input" id="momo2-name" name="momo_payee_2.name" value="${esc(s.momo_payee_2?.name || '')}"></div>
        <div class="field"><label for="momo2-number">MoMo number</label><input class="input" id="momo2-number" name="momo_payee_2.number" type="tel" value="${esc(String(s.momo_payee_2?.number || '').replace(/^\+233/, '0'))}"></div>
        <div class="field"><label for="momo2-network">Network</label><input class="input" id="momo2-network" name="momo_payee_2.network" placeholder="MTN MoMo" value="${esc(s.momo_payee_2?.network || '')}"></div></div>
        <div class="form-row form-row--2"><div class="field"><label for="bank-name">Bank</label><input class="input" id="bank-name" name="bank_payee.bank_name" placeholder="GCB Bank" value="${esc(s.bank_payee?.bank_name || '')}"></div>
        <div class="field"><label for="bank-account-name">Account name</label><input class="input" id="bank-account-name" name="bank_payee.account_name" value="${esc(s.bank_payee?.account_name || '')}"></div></div>
        <div class="form-row form-row--2"><div class="field"><label for="bank-number">Account number</label><input class="input" id="bank-number" name="bank_payee.account_number" inputmode="numeric" value="${esc(s.bank_payee?.account_number || '')}"><p class="field-hint">Leave empty to hide bank transfer.</p></div>
        <div class="field"><label for="bank-branch">Branch <span class="muted">(optional)</span></label><input class="input" id="bank-branch" name="bank_payee.branch" value="${esc(s.bank_payee?.branch || '')}"></div></div>
      </section>
      <section class="editor-section glass"><h2>Social media</h2>
        <div class="form-row form-row--2">${['instagram', 'facebook', 'x', 'tiktok', 'linkedin'].map((k) => `<div class="field"><label for="social-${k}">${k === 'x' ? 'X (Twitter)' : k[0].toUpperCase() + k.slice(1)}</label><input class="input" id="social-${k}" name="social_links.${k}" type="url" placeholder="https://" value="${esc(s.social_links?.[k] || '')}"></div>`).join('')}</div>
      </section>
      <section class="editor-section glass"><h2>Booking policy</h2>
        <div class="form-row form-row--3"><div class="field"><label for="payment_hold_minutes">Payment deadline (minutes)</label><input class="input" id="payment_hold_minutes" name="payment_hold_minutes" type="number" min="10" max="10080" value="${esc(s.payment_hold_minutes)}"><p class="field-hint">How long unpaid reservations hold dates. 1440 = 24 hours, 2880 = 48 hours.</p></div>
        <div class="field"><label for="free_cancellation_hours">Free cancellation (hours before check-in)</label><input class="input" id="free_cancellation_hours" name="free_cancellation_hours" type="number" min="0" max="720" value="${esc(s.free_cancellation_hours)}"></div>
        <div class="field"><label for="late_cancellation_refund_percent">Late cancellation refund (%)</label><input class="input" id="late_cancellation_refund_percent" name="late_cancellation_refund_percent" type="number" min="0" max="100" value="${esc(s.late_cancellation_refund_percent)}"></div></div>
      </section>
      <section class="editor-section glass bw"><h2>Booking dates</h2><p class="muted">Which dates guests can pick on every residence's calendar.</p>
        <div class="bw__now" id="bw-now"></div>
        <div class="form-row form-row--2">
          <div class="field"><label for="earliest_bookable_date">Open bookings from</label><input class="input" id="earliest_bookable_date" name="earliest_bookable_date" type="date" value="${esc(s.earliest_bookable_date || '')}"><p class="field-hint">Leave empty to always start from today. Past days then close by themselves each night.</p></div>
          <div class="field"><label for="booking_window_end">Last check-in date</label><input class="input" id="booking_window_end" name="booking_window_end" type="date" value="${esc(s.booking_window_end || '')}"><p class="field-hint">Guests checking in on this date check out the next day. Leave empty for no end date.</p></div>
        </div>
        <p class="small muted">Fixed rules: stays of 1 to 30 nights.</p>
      </section>
      <section class="editor-section glass"><h2>Frequently asked questions</h2><div id="faq-rows" style="display:grid;gap:var(--space-3)"></div><div><button class="btn btn--outline btn--sm" type="button" id="add-faq">${icon('plus')} Add question</button></div></section>
      <div class="sticky-actions glass"><span class="small muted">Changes apply immediately on the website.</span><button class="btn" type="submit">Save settings</button></div>
    </form></div>`;
  initNotifications();
  // Plain-language summary of the booking dates, updated as the fields change.
  const bwNow = $('#bw-now');
  const fmt = (iso) => new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`));
  const paintWindow = () => {
    const today = todayIso();
    const from = $('#earliest_bookable_date').value;
    const to = $('#booking_window_end').value;
    const start = from && from < today ? from : today;
    bwNow.innerHTML = to && to < start
      ? `${icon('alert')}<span>The last check-in date is before the opening date, so nothing can be booked.</span>`
      : `${icon('calendar')}<span>Guests can check in from <b>${fmt(start)}</b>${from && from < today ? '' : ' (today, moves forward each day)'} ${to ? `to <b>${fmt(to)}</b>` : 'with no end date'}.</span>`;
    bwNow.classList.toggle('is-warn', Boolean(to && to < start));
  };
  ['#earliest_bookable_date', '#booking_window_end'].forEach((sel) => $(sel).addEventListener('input', paintWindow));
  paintWindow();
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
      if (k.startsWith('social_links.')) payload.social_links[k.split('.')[1]] = v;
      else if (k.startsWith('momo_payee.') || k.startsWith('momo_payee_2.') || k.startsWith('bank_payee.')) { const [o, f] = k.split('.'); (payload[o] ||= {})[f] = v; } else payload[k] = v;
    }
    withLoading(form.querySelector('[type="submit"]'), async () => {
      try { await api.put('/admin/settings', payload); toast('Settings saved', 'success'); } catch (err) { if (err.details) showFieldErrors(form, err.details); toast(err.message, 'error'); }
    });
  });
}

// ---------------------------------------------------------------- Notifications on this device (Web Push)
const b64ToBytes = (b64) => {
  const pad = '='.repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from([...raw].map((c) => c.charCodeAt(0)));
};

async function initNotifications() {
  const state = $('#ntf-state');
  const hint = $('#ntf-hint');
  const toggle = $('#ntf-on');
  const test = $('#ntf-test');
  const boxes = $$('.ntf__topics input');
  const topics = () => boxes.filter((b) => b.checked).map((b) => b.value);
  const ios = /iphone|ipad|ipod/i.test(navigator.userAgent);
  const standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone;
  const supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
  const show = (on, text, sub = '') => { toggle.checked = on; state.textContent = text; hint.textContent = sub; test.disabled = !on; };
  if (!supported) {
    toggle.disabled = true;
    show(false, 'Not available in this browser', ios && !standalone
      ? 'On iPhone: tap Share → Add to Home Screen, open "Aurelia Admin" from your home screen, then turn this on.'
      : 'Use Chrome, Edge, Firefox or Safari (on iPhone, from the Home Screen app).');
    return;
  }
  const cfg = await api.get('/admin/push').catch(() => ({ configured: false }));
  if (!cfg.configured) { toggle.disabled = true; show(false, 'Not set up on the server yet'); return; }
  const reg = await navigator.serviceWorker.register('/js/admin-sw.js', { scope: '/js/' });
  let sub = await reg.pushManager.getSubscription();
  if (sub) {
    const st = await api.post('/admin/push/status', { endpoint: sub.endpoint }).catch(() => ({ subscribed: false }));
    if (st.subscribed) { boxes.forEach((b) => { b.checked = st.topics.includes(b.value); }); show(true, 'On for this device', 'You can choose what to be told about below.'); } else show(false, 'Off for this device');
  } else show(false, Notification.permission === 'denied' ? 'Blocked in this browser' : 'Off for this device', Notification.permission === 'denied' ? 'Allow notifications for this site in your browser settings, then try again.' : '');

  const save = async () => {
    if (!sub) return;
    const res = await api.post('/admin/push/subscribe', { subscription: sub.toJSON(), topics: topics() });
    boxes.forEach((b) => { b.checked = res.topics.includes(b.value); });
  };
  toggle.addEventListener('change', async () => {
    toggle.disabled = true;
    try {
      if (toggle.checked) {
        const perm = await Notification.requestPermission();
        if (perm !== 'granted') { show(false, 'Permission not given', 'Allow notifications when your browser asks, or in its settings.'); return; }
        sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(cfg.public_key) });
        await save();
        show(true, 'On for this device', 'You will get alerts even when the admin is closed.');
        toast('Notifications are on for this device', 'success');
      } else {
        if (sub) { await api.post('/admin/push/unsubscribe', { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe().catch(() => {}); sub = null; }
        show(false, 'Off for this device');
      }
    } catch (err) { toast(err.message || 'Notifications could not be turned on', 'error'); show(Boolean(sub), sub ? 'On for this device' : 'Off for this device'); } finally { toggle.disabled = false; }
  });
  boxes.forEach((b) => b.addEventListener('change', () => save().then(() => toast('Notification choices saved', 'success')).catch((err) => toast(err.message, 'error'))));
  test.addEventListener('click', () => withLoading(test, async () => {
    try { await api.post('/admin/push/test', { endpoint: sub?.endpoint }); toast('Test sent. It should appear in a few seconds.', 'success'); } catch (err) { toast(err.message, 'error'); }
  }));
}

// ======================================================================== Start
renderNav();
await route();
if (currentId() !== 'home') api.get('/admin/overview').then(({ counts: c }) => syncCounts(c)).catch(() => {});
