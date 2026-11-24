// Property details (mobile first): immersive photo header, stats card, sticky section tabs,
// photo mosaic + fullscreen viewer, amenities, rates, availability, rules, and booking
// (bottom sheet on phones, sticky panel on desktop).
import { api, ApiError } from './api.js';
import { getSettings, initPage, observeReveals } from './app.js';
import { DateRangePopover, RangeCalendar } from './calendar.js';
import { emptyState, photoSrcset, photoUrl, propertyCard, stars } from './components.js';
import { earliestCheckIn } from './search.js';
import { $, $$, dateRangeLabel, esc, formatWeekday, icon, isIsoDate, money, plural, safeUrl } from './utils.js';

initPage();

const slug = location.pathname.split('/').filter(Boolean)[1];
const root = $('#details-root');
const q = new URLSearchParams(location.search);
const isDesktop = () => window.matchMedia('(min-width: 1000px)').matches;
const state = {
  check_in: isIsoDate(q.get('check_in')) ? q.get('check_in') : null,
  check_out: isIsoDate(q.get('check_out')) ? q.get('check_out') : null,
  guests: Number(q.get('guests')) || 1,
  quote: null,
};
let availability;
let settings = {};

async function load() {
  try {
    // The server embeds the residence in the page (see propertyPageHtml), so only live data is fetched.
    let embedded = null;
    try { embedded = JSON.parse(document.getElementById('initial-property')?.textContent || 'null'); } catch { /* fetch instead */ }
    if (embedded?.property?.slug !== slug) embedded = null;
    const [{ property: p, related }, avail, reviews, s] = await Promise.all([
      embedded || api.get(`/properties/${encodeURIComponent(slug)}`),
      api.get(`/properties/${encodeURIComponent(slug)}/availability?months=12`),
      api.get(`/properties/${encodeURIComponent(slug)}/reviews`).catch(() => ({ count: 0, items: [] })),
      getSettings(),
    ]);
    availability = avail;
    settings = s || {};
    state.guests = Math.min(Math.max(1, state.guests), p.max_guests);
    document.title = `${p.name} — Aurelia Residence`;
    render(p, related, reviews);
  } catch (err) {
    const missing = err instanceof ApiError && err.status === 404;
    document.body.classList.remove('page-details');
    root.innerHTML = `<div class="container page-top"><h1 class="visually-hidden">Residence unavailable</h1>${emptyState({
      title: missing ? 'This residence is not available' : 'This residence could not be loaded',
      text: missing ? 'It may have been unpublished. Browse our other residences instead.' : err.message,
      action: '<a class="btn" href="/residences">Browse residences</a>',
    })}</div>`;
  }
}

const highlights = (p) => [
  `Check-in from ${p.check_in_time}, check-out by ${p.check_out_time}`,
  `Sleeps up to ${p.max_guests} guests`,
  'Stays from 1 to 30 nights',
  'Instant booking with secure payment',
  'Exact address shared after confirmation',
  'Managed directly by Aurelia Residence',
];

function enquireLink(p) {
  const msg = `Hello, I'd like to ask about ${p.name} (${location.origin}/properties/${p.slug}).`;
  if (settings.whatsapp_number) return { href: `https://wa.me/${settings.whatsapp_number.replace(/\D/g, '')}?text=${encodeURIComponent(msg)}`, external: true };
  if (settings.contact_email) return { href: `mailto:${settings.contact_email}?subject=${encodeURIComponent(p.name)}&body=${encodeURIComponent(msg)}`, external: false };
  return null;
}

function mosaic(images) {
  const n = images.length;
  if (!n) return '';
  const shown = images.slice(0, 4);
  const cls = n === 1 ? 'pd-mosaic--1' : n === 2 ? 'pd-mosaic--2' : n === 3 ? 'pd-mosaic--3' : '';
  return `<div class="pd-mosaic ${cls}">${shown.map((img, i) => {
    const more = i === shown.length - 1 && n > 4 ? `<span class="pd-mosaic__more"><span>${n - 3}+</span>Images</span>` : '';
    return `<button type="button" data-photo="${i}" aria-label="${more ? `View all ${n} photos` : `Open photo ${i + 1} of ${n}`}"><img src="${esc(photoUrl(img.url))}"${photoSrcset(img.url, i === 0 ? '(min-width: 1000px) 40vw, 100vw' : '(min-width: 1000px) 20vw, 50vw')} alt="${esc(img.alt)}" decoding="async">${more}</button>`;
  }).join('')}</div>`;
}

function render(p, related, reviews) {
  const images = p.images;
  const cover = images[0];
  const enquire = enquireLink(p);
  const sections = [
    ['overview', 'Overview'],
    p.amenities.length && ['amenities', 'Amenities'],
    ['rates', 'Rates'],
    ['availability', 'Availability'],
    ['rules', 'House rules'],
    reviews.count && ['reviews', 'Reviews'],
    p.latitude != null && p.longitude != null && ['location', 'Location'],
  ].filter(Boolean);

  root.innerHTML = `
    <section class="pd-hero" aria-label="${esc(p.name)}">
      ${cover ? `<img class="pd-hero__img" src="${esc(photoUrl(cover.url))}"${photoSrcset(cover.url)} alt="${esc(cover.alt)}" fetchpriority="high" decoding="async">` : ''}
      <div class="pd-hero__bar">
        <button class="round-btn" type="button" id="back-btn" aria-label="Back">${icon('chevron-left')}</button>
        <div class="group">
          <button class="round-btn" type="button" data-share="/properties/${esc(p.slug)}" data-title="${esc(p.name)}" aria-label="Share">${icon('share')}</button>
        </div>
      </div>
      <div class="pd-hero__tags">
        ${p.is_demo ? '<span class="tag tag--demo" title="Demonstration data, not a real listing">Demo listing</span>' : `<span class="tag">${esc(p.category_label)}</span>`}
        <span class="desktop-only" style="display:flex;gap:var(--space-2)">
          <button class="tag" type="button" data-share="/properties/${esc(p.slug)}" data-title="${esc(p.name)}">${icon('share')} Share</button>
        </span>
      </div>
      <div class="pd-hero__content">
        <h1 class="pd-hero__title">${esc(p.name)}</h1>
        <div class="pd-hero__row">
          <p class="pd-hero__loc">${icon('pin')}<span>${esc(p.area)},<br>${esc(p.city)}</span></p>
          <p class="pd-hero__price"><strong>${money(p.nightly_rate)}</strong><span>per night</span></p>
        </div>
      </div>
    </section>

    <div class="pd-stats-wrap"><div class="pd-stats" aria-label="Key facts">
      <div class="pd-stat"><span class="pd-stat__value">${icon('bed')} ${p.bedrooms}</span><span class="pd-stat__label">${p.bedrooms === 1 ? 'Bed' : 'Beds'}</span></div>
      <div class="pd-stat"><span class="pd-stat__value">${icon('bath')} ${p.bathrooms}</span><span class="pd-stat__label">${p.bathrooms === 1 ? 'Bath' : 'Baths'}</span></div>
      <div class="pd-stat"><span class="pd-stat__value">${icon('users')} ${p.max_guests}</span><span class="pd-stat__label">Guests</span></div>
      <div class="pd-stat pd-stat--extra"><span class="pd-stat__value">${icon('sofa')} ${p.living_areas}</span><span class="pd-stat__label">${p.living_areas === 1 ? 'Living area' : 'Living areas'}</span></div>
    </div></div>

    <nav class="pd-tabs" aria-label="Sections"><div class="pd-tabs__inner" id="pd-tabs">
      ${sections.map(([id, label], i) => `<button class="pd-tab" type="button" data-target="${id}" aria-current="${i === 0}">${label}</button>`).join('')}
    </div></nav>

    <div class="pd-layout">
      <div class="pd-main">
        <section class="pd-section" id="overview" aria-label="Overview">
          ${mosaic(images)}
          <div class="pd-about">
            <h3>About this residence</h3>
            <p class="pd-desc is-clamped" id="pd-desc">${esc(p.description || p.summary)}</p>
            <button class="see-more" type="button" id="see-more" hidden aria-expanded="false" aria-controls="pd-desc">See more</button>
            <p class="pd-meta">${esc(p.category_label)} in ${esc(p.area)}, ${esc(p.city)}. Managed by Aurelia Residence <svg class="icon verified" aria-hidden="true"><use href="/assets/icons/sprite.svg#verified"></use></svg>${p.is_demo ? ' <span style="color:var(--warning)">Demonstration listing, not a real property.</span>' : ''}</p>
          </div>
        </section>

        ${p.amenities.length ? `<section class="pd-section" id="amenities" aria-labelledby="amenities-title">
          <h2 id="amenities-title">Amenities</h2>
          <div class="pd-amenities">${p.amenities.map((a) => `<div class="pd-amenity">${icon(a.icon)}<span>${esc(a.name)}</span></div>`).join('')}</div>
          <ul class="pd-checks">${highlights(p).map((t) => `<li>${icon('check')} ${esc(t)}</li>`).join('')}</ul>
        </section>` : ''}

        <section class="pd-section" id="rates" aria-labelledby="rates-title">
          <h2 id="rates-title">Rates</h2>
          <p class="lede-sm">Prices in Ghanaian Cedis. Longer stays automatically get the lowest applicable rate.</p>
          <div class="rate-table">
            <div><span>Nightly</span><strong>${money(p.nightly_rate)}</strong></div>
            ${p.weekly_rate ? `<div><span>Weekly, 7 nights</span><strong>${money(p.weekly_rate)}</strong></div>` : ''}
            ${p.monthly_rate ? `<div><span>Monthly, from 28 nights</span><strong>${money(p.monthly_rate)}</strong></div>` : ''}
            ${p.fees.map((f) => `<div><span>${esc(f.label)}, ${f.charge_type === 'per_night' ? 'per night' : f.charge_type === 'per_guest' ? 'per guest' : 'per stay'}</span><strong>${money(f.amount)}</strong></div>`).join('')}
          </div>
        </section>

        <section class="pd-section" id="availability" aria-labelledby="availability-title">
          <h2 id="availability-title">Availability</h2>
          <p class="lede-sm">Stays are 1 to 30 nights. Book for any date, starting today.</p>
          <div class="details-calendar glass glass--card"><div id="inline-calendar"></div>
            <div class="calendar__foot"><div class="calendar__legend"><span><i class="legend-available"></i>Available</span><span><i class="legend-unavailable"></i>Booked</span><span><i class="legend-selected"></i>Your dates</span></div>
            <button class="btn btn--outline btn--sm" type="button" id="inline-clear">Clear</button></div>
          </div>
        </section>

        <section class="pd-section" id="rules" aria-labelledby="rules-title">
          <h2 id="rules-title">House rules</h2>
          <ul class="rules-list">
            <li>${icon('clock')} Check-in from ${esc(p.check_in_time)}, check-out by ${esc(p.check_out_time)}</li>
            ${p.house_rules.map((r) => `<li>${icon('check')} ${esc(r)}</li>`).join('')}
          </ul>
          <p class="small muted" style="margin-top:var(--space-4)">Read the <a class="link" href="/cancellation-policy">cancellation policy</a> before booking.</p>
        </section>

        ${reviews.count ? `<section class="pd-section" id="reviews" aria-labelledby="reviews-title">
          <h2 id="reviews-title">Guest reviews</h2>
          <p class="lede-sm">${stars(Math.round(reviews.average))} ${reviews.average} from ${plural(reviews.count, 'review')}</p>
          <div style="display:grid;gap:var(--space-3)">${reviews.items.slice(0, 6).map((r) => `<figure class="testimonial glass glass--card" style="padding:var(--space-5)">${stars(r.rating)}<blockquote style="font-size:var(--step-1)">${esc(r.comment)}</blockquote><figcaption><span>${esc(r.author)}</span></figcaption></figure>`).join('')}</div>
        </section>` : ''}

        ${p.latitude != null && p.longitude != null ? `<section class="pd-section" id="location" aria-labelledby="location-title">
          <h2 id="location-title">Location</h2>
          <p class="muted">${esc(p.area)}, ${esc(p.city)}. The exact address is shared once your booking is confirmed.</p>
          <p style="margin-top:var(--space-4)"><a class="text-btn" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.latitude},${p.longitude}`)}">Open the area in Google Maps ${icon('arrow-up-right')}</a></p>
        </section>` : ''}
      </div>

      <aside class="details-aside" id="book" aria-label="Reserve">
        <div class="details-aside__backdrop" data-close-sheet></div>
        <form class="booking-panel glass" id="booking-panel" novalidate aria-labelledby="sheet-title">
          <div class="sheet-head sheet-only"><h2 id="sheet-title">Reserve your stay</h2><button class="icon-btn" type="button" data-close-sheet aria-label="Close">${icon('close')}</button></div>
          <p class="booking-panel__price desktop-only"><strong>${money(p.nightly_rate)}</strong> <span>/ night</span></p>
          <div class="booking-fields" id="booking-fields">
            <button type="button" data-in aria-haspopup="dialog"><span class="label">Check-in</span><span class="value" data-in-value></span></button>
            <button type="button" data-out aria-haspopup="dialog"><span class="label">Check-out</span><span class="value" data-out-value></span></button>
          </div>
          <div class="sheet-calendar sheet-only"><div id="sheet-calendar" class="sheet-cal"></div></div>
          <div class="guest-line">
            <span><span class="label muted">Guests</span><span data-guests-value></span></span>
            <div class="stepper"><button type="button" data-guest-step="-1" aria-label="Fewer guests">${icon('minus')}</button><output aria-live="polite" data-guests-out></output><button type="button" data-guest-step="1" aria-label="More guests">${icon('plus')}</button></div>
          </div>
          <div id="quote" aria-live="polite"></div>
          <button class="btn btn--lg btn--block" type="submit" id="reserve-btn">Reserve now</button>
          <p class="booking-note">Instant booking. Your dates are held while you complete payment.</p>
        </form>
      </aside>
    </div>

    ${related.length ? `<section class="pd-related" aria-labelledby="related-title">
      <h2 id="related-title">You may also like</h2>
      <div class="property-grid reveal-stagger">${related.map((r) => propertyCard(r)).join('')}</div>
    </section>` : ''}

    <div class="pd-actionbar" id="pd-actionbar">
      <div class="pd-actionbar__price"><strong data-bar-price></strong><small data-bar-note>Add dates for the total</small></div>
      ${enquire ? `<a class="btn btn--outline" href="${esc(enquire.href)}" ${enquire.external ? 'target="_blank" rel="noopener"' : ''}>Enquire</a>` : ''}
      <button class="btn" type="button" id="open-sheet">Reserve</button>
    </div>`;

  $('#back-btn').addEventListener('click', () => {
    const fromSite = document.referrer && new URL(document.referrer).origin === location.origin;
    if (fromSite && history.length > 1) history.back(); else location.href = '/residences';
  });
  initAbout();
  initTabs();
  initGallery(images);
  initBooking(p);
  if (p.is_demo) {
    // Demonstration listings are showcases only: the server refuses quotes and reservations for them.
    const btn = $('#reserve-btn');
    btn.disabled = true;
    btn.textContent = 'Showcase only, not bookable';
    $('.booking-note').textContent = 'This is a demonstration listing. Browse our residences to book.';
    $('#open-sheet').textContent = 'Showcase';
  }
  observeReveals();
}

function initAbout() {
  const desc = $('#pd-desc');
  const btn = $('#see-more');
  requestAnimationFrame(() => { if (desc.scrollHeight > desc.clientHeight + 2) btn.hidden = false; });
  btn.addEventListener('click', () => {
    const open = desc.classList.toggle('is-clamped') === false;
    btn.textContent = open ? 'See less' : 'See more';
    btn.setAttribute('aria-expanded', String(open));
  });
}

// Tabs scroll to sections and follow the reader's position.
function initTabs() {
  const tabs = $('#pd-tabs');
  const setActive = (id) => {
    $$('.pd-tab', tabs).forEach((t) => t.setAttribute('aria-current', String(t.dataset.target === id)));
    const active = tabs.querySelector(`[data-target="${id}"]`);
    if (active) tabs.scrollTo({ left: active.offsetLeft - tabs.clientWidth / 2 + active.clientWidth / 2, behavior: 'smooth' });
  };
  tabs.addEventListener('click', (e) => {
    const t = e.target.closest('[data-target]');
    if (!t) return;
    document.getElementById(t.dataset.target)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
    setActive(t.dataset.target);
  });
  const io = new IntersectionObserver((entries) => {
    entries.filter((e) => e.isIntersecting).forEach((e) => setActive(e.target.id));
  }, { rootMargin: '-35% 0px -60% 0px' });
  $$('.pd-section').forEach((s) => io.observe(s));
}

// ---------------------------------------------------------------- Fullscreen gallery
function initGallery(images) {
  const lb = $('#lightbox');
  const img = $('#lightbox-img');
  const thumbs = $('#lightbox-thumbs');
  let index = 0;
  let lastFocus;
  // Thumbnails are built the first time the gallery opens, so they don't download with the page.
  const buildThumbs = () => {
    if (thumbs.childElementCount) return;
    thumbs.innerHTML = images.map((im, i) => `<button type="button" data-thumb="${i}" aria-label="Photo ${i + 1}"><img src="${esc(photoUrl(im.url, { small: true }))}" alt="" decoding="async"></button>`).join('');
  };
  const show = (i) => {
    index = (i + images.length) % images.length;
    img.src = photoUrl(images[index].url);
    img.alt = images[index].alt;
    $('#lightbox-count').textContent = `${index + 1} / ${images.length}`;
    thumbs.querySelectorAll('[data-thumb]').forEach((b, j) => b.setAttribute('aria-current', String(j === index)));
    thumbs.querySelector(`[data-thumb="${index}"]`)?.scrollIntoView({ block: 'nearest', inline: 'center' });
  };
  const open = (i) => { buildThumbs(); lastFocus = document.activeElement; lb.hidden = false; document.body.style.overflow = 'hidden'; show(i); lb.querySelector('[data-lb-close]').focus(); };
  const close = () => { lb.hidden = true; document.body.style.overflow = ''; lastFocus?.focus(); };
  root.addEventListener('click', (e) => { const b = e.target.closest('[data-photo]'); if (b) open(Number(b.dataset.photo)); });
  root.querySelector('.pd-hero__img')?.addEventListener('click', () => open(0));
  lb.addEventListener('click', (e) => {
    if (e.target.closest('[data-lb-close]')) close();
    else if (e.target.closest('[data-lb-prev]')) show(index - 1);
    else if (e.target.closest('[data-lb-next]')) show(index + 1);
    else if (e.target.closest('[data-thumb]')) show(Number(e.target.closest('[data-thumb]').dataset.thumb));
  });
  document.addEventListener('keydown', (e) => {
    if (lb.hidden) return;
    if (e.key === 'Escape') close();
    if (e.key === 'ArrowLeft') show(index - 1);
    if (e.key === 'ArrowRight') show(index + 1);
  });
  let startX = null;
  const stage = $('#lightbox-stage');
  stage.addEventListener('touchstart', (e) => { startX = e.touches[0].clientX; }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    if (startX == null) return;
    const dx = e.changedTouches[0].clientX - startX;
    if (Math.abs(dx) > 40) show(index + (dx < 0 ? 1 : -1));
    startX = null;
  });
}

// ---------------------------------------------------------------- Booking
function initBooking(p) {
  const minDate = availability.earliest_check_in || earliestCheckIn();
  const blocked = new Set(availability.unavailable);
  const lastIn = availability.last_check_in || null;
  if (!state.check_in || state.check_in < minDate || (lastIn && state.check_in > lastIn) || blocked.has(state.check_in) || !state.check_out || state.check_out <= state.check_in) {
    state.check_in = null;
    state.check_out = null;
  }
  const calOpts = { minDate, lastCheckIn: lastIn, unavailable: availability.unavailable, maxNights: availability.max_nights, maxDate: availability.to, start: state.check_in, end: state.check_out };
  const inline = new RangeCalendar($('#inline-calendar'), { ...calOpts, onChange: (s, e) => setDates(s, e, 'inline') });
  const sheet = new RangeCalendar($('#sheet-calendar'), { ...calOpts, months: 1, onChange: (s, e) => setDates(s, e, 'sheet') });
  const popover = new DateRangePopover({
    anchor: $('#booking-fields'), triggers: [$('[data-in]'), $('[data-out]')],
    ...calOpts, onChange: (s, e) => setDates(s, e, 'popover'),
  });
  popover.pop.classList.add('popover--right');
  popover.calendar.maxDate = availability.to;
  $('#inline-clear').addEventListener('click', () => inline.clear());

  function setDates(s, e, source) {
    state.check_in = s;
    state.check_out = e;
    if (source !== 'inline') inline.setRange(s, e);
    if (source !== 'sheet') sheet.setRange(s, e);
    if (source !== 'popover') popover.calendar.setRange(s, e);
    paint();
    updateQuote();
  }

  const paintGuests = () => {
    $('[data-guests-value]').textContent = plural(state.guests, 'guest');
    $('[data-guests-out]').textContent = state.guests;
    $('[data-guest-step="-1"]').disabled = state.guests <= 1;
    $('[data-guest-step="1"]').disabled = state.guests >= p.max_guests;
  };
  $('#booking-panel').addEventListener('click', (e) => {
    const b = e.target.closest('[data-guest-step]');
    if (!b) return;
    state.guests += Number(b.dataset.guestStep);
    paintGuests();
    paint();
    updateQuote();
  });

  const nightlyLabel = `${money(p.nightly_rate)} <span class="muted small" style="font-weight:400">/ night</span>`;
  function paint() {
    const inEl = $('[data-in-value]');
    const outEl = $('[data-out-value]');
    inEl.textContent = state.check_in ? formatWeekday(state.check_in) : 'Add date';
    outEl.textContent = state.check_out ? formatWeekday(state.check_out) : 'Add date';
    inEl.classList.toggle('is-placeholder', !state.check_in);
    outEl.classList.toggle('is-placeholder', !state.check_out);
    const url = new URL(location.href);
    ['check_in', 'check_out'].forEach((k) => (state[k] ? url.searchParams.set(k, state[k]) : url.searchParams.delete(k)));
    url.searchParams.set('guests', state.guests);
    history.replaceState(null, '', url);
    $('[data-bar-note]').textContent = state.check_in && state.check_out ? dateRangeLabel(state.check_in, state.check_out) : 'Add dates for the total';
  }

  let seq = 0;
  async function updateQuote() {
    const box = $('#quote');
    state.quote = null;
    $('[data-bar-price]').innerHTML = nightlyLabel;
    if (!state.check_in || !state.check_out) { box.innerHTML = ''; return; }
    const mine = ++seq;
    box.innerHTML = '<div class="line-items"><div class="skeleton" style="height:14px"></div><div class="skeleton" style="height:14px;width:70%"></div></div>';
    try {
      const quote = await api.post(`/properties/${encodeURIComponent(slug)}/quote`, { check_in: state.check_in, check_out: state.check_out, guests: state.guests });
      if (mine !== seq) return;
      state.quote = quote;
      box.innerHTML = `<div class="line-items">
        <div><span>${esc(quote.basis_label)}</span><span>${money(quote.subtotal)}</span></div>
        ${quote.basis !== 'nightly' ? `<div><span>Average per night</span><span>${money(quote.average_nightly)}</span></div>` : ''}
        ${quote.fees.map((f) => `<div><span>${esc(f.label)}${f.quantity > 1 ? ` × ${f.quantity}` : ''}</span><span>${money(f.amount)}</span></div>`).join('')}
        <div class="total"><span>Total, ${plural(quote.nights, 'night')}</span><span>${money(quote.total, true)}</span></div>
      </div>`;
      $('[data-bar-price]').innerHTML = `${money(quote.total)} <span class="muted small" style="font-weight:400">total</span>`;
    } catch (err) {
      if (mine !== seq) return;
      box.innerHTML = `<p class="form-message form-message--error">${esc(err.message)}</p>`;
    }
  }

  // Phones: the booking panel is a bottom sheet opened from the action bar.
  const aside = $('#book');
  let lastFocus;
  const openSheet = () => {
    if (isDesktop()) { $('#booking-panel').scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    lastFocus = document.activeElement;
    aside.classList.add('is-open');
    document.body.style.overflow = 'hidden';
    aside.querySelector('.icon-btn[data-close-sheet]').focus();
  };
  const closeSheet = () => {
    if (!aside.classList.contains('is-open')) return;
    aside.classList.remove('is-open');
    document.body.style.overflow = '';
    lastFocus?.focus();
  };
  $('#open-sheet').addEventListener('click', openSheet);
  aside.addEventListener('click', (e) => { if (e.target.closest('[data-close-sheet]')) closeSheet(); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeSheet(); });
  window.matchMedia('(min-width: 1000px)').addEventListener('change', (mq) => { if (mq.matches) closeSheet(); });

  $('#booking-panel').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!state.check_in || !state.check_out) {
      if (isDesktop()) popover.open($('[data-in]'));
      else $('#quote').innerHTML = '<p class="form-message form-message--info">Choose your check-in and check-out dates on the calendar.</p>';
      return;
    }
    if (!state.quote) return;
    location.href = `/booking?property=${encodeURIComponent(slug)}&check_in=${state.check_in}&check_out=${state.check_out}&guests=${state.guests}`;
  });

  paintGuests();
  paint();
  updateQuote();
  if (location.hash === '#book') setTimeout(openSheet, 300);
}

load();
