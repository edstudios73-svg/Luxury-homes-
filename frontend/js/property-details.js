// Property details: gallery + fullscreen viewer, information, availability calendar and booking panel.
import { api, ApiError } from './api.js';
import { applySaved, initPage, observeReveals } from './app.js';
import { DateRangePopover, RangeCalendar } from './calendar.js';
import { emptyState, propertyCard, stars, toast } from './components.js';
import { earliestCheckIn, guestPicker } from './search.js';
import { $, dateRangeLabel, esc, formatWeekday, icon, isIsoDate, money, plural, safeUrl } from './utils.js';

initPage();

const slug = location.pathname.split('/').filter(Boolean)[1];
const root = $('#details-root');
const q = new URLSearchParams(location.search);
const state = {
  check_in: isIsoDate(q.get('check_in')) ? q.get('check_in') : null,
  check_out: isIsoDate(q.get('check_out')) ? q.get('check_out') : null,
  guests: Number(q.get('guests')) || 1,
  quote: null,
};
let property;
let availability;

async function load() {
  try {
    const [{ property: p, related }, avail, reviews] = await Promise.all([
      api.get(`/properties/${encodeURIComponent(slug)}`),
      api.get(`/properties/${encodeURIComponent(slug)}/availability?months=6`),
      api.get(`/properties/${encodeURIComponent(slug)}/reviews`).catch(() => ({ count: 0, items: [] })),
    ]);
    property = p;
    availability = avail;
    state.guests = Math.min(state.guests, p.max_guests);
    document.title = `${p.name} — Aurelia Residence`;
    render(p, related, reviews);
  } catch (err) {
    root.innerHTML = `<div class="page-top"><h1 class="visually-hidden">Property unavailable</h1>${emptyState({
      title: err instanceof ApiError && err.status === 404 ? 'This property is not available' : 'This property could not be loaded',
      text: err instanceof ApiError && err.status === 404 ? 'It may have been unpublished. Browse our other homes instead.' : err.message,
      action: '<a class="btn" href="/properties">Explore properties</a>',
    })}</div>`;
  }
}

function render(p, related, reviews) {
  const images = p.images.length ? p.images : [];
  root.innerHTML = `
    <div class="details-head">
      <nav class="breadcrumbs" aria-label="Breadcrumb"><a href="/">Home</a><span aria-hidden="true">/</span><a href="/properties">Properties</a><span aria-hidden="true">/</span><span aria-current="page">${esc(p.name)}</span></nav>
      <div class="details-head__row">
        <div>
          ${p.is_demo ? '<p class="demo-notice" style="margin-bottom:var(--space-4)">' + icon('info') + ' Demonstration listing used during development. Not a real property.</p>' : ''}
          <h1>${esc(p.name)}</h1>
          <div class="details-head__meta">
            <span>${icon('pin')} ${esc(p.area)}, ${esc(p.city)}${p.region ? `, ${esc(p.region)}` : ''}</span>
            <span>${icon('home')} ${esc(p.category_label)}</span>
            ${reviews.count ? `<span>${stars(Math.round(reviews.average))} ${reviews.average} from ${plural(reviews.count, 'review')}</span>` : ''}
          </div>
        </div>
        <div class="button-row">
          <button class="btn btn--ghost btn--sm" type="button" data-save="${p.id}" aria-pressed="false">${icon('heart')} <span>Save</span></button>
          <button class="btn btn--ghost btn--sm" type="button" id="share-btn">${icon('arrow-up-right')} Share</button>
        </div>
      </div>
    </div>

    <div class="gallery" id="gallery">
      ${images.map((img, i) => `<button class="gallery__item" type="button" data-photo="${i}" aria-label="Open photo ${i + 1} of ${images.length}"><img src="${esc(safeUrl(img.url))}" alt="${esc(img.alt)}" ${i === 0 ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async"></button>`).join('')}
    </div>
    ${images.length > 1 ? `<div style="display:flex;justify-content:flex-end;margin-top:var(--space-3)"><button class="btn btn--ghost btn--sm" type="button" data-photo="0">${icon('grid')} View all ${images.length} photos</button></div>` : ''}

    <div class="details-layout">
      <div class="details-main">
        <section aria-labelledby="overview-title">
          <h2 id="overview-title" class="visually-hidden">Overview</h2>
          <div class="spec-grid">
            <div class="spec">${icon('bed')}<strong>${p.bedrooms}</strong><span>${p.bedrooms === 1 ? 'Bedroom' : 'Bedrooms'}</span></div>
            <div class="spec">${icon('bath')}<strong>${p.bathrooms}</strong><span>${p.bathrooms === 1 ? 'Bathroom' : 'Bathrooms'}</span></div>
            <div class="spec">${icon('sofa')}<strong>${p.living_areas}</strong><span>${p.living_areas === 1 ? 'Living area' : 'Living areas'}</span></div>
            <div class="spec">${icon('users')}<strong>${p.max_guests}</strong><span>Guests maximum</span></div>
          </div>
        </section>
        <section aria-labelledby="about-title">
          <h2 id="about-title">About this ${esc(p.property_type.toLowerCase())}</h2>
          <p class="description">${esc(p.description)}</p>
        </section>
        ${p.amenities.length ? `<section aria-labelledby="amenities-title">
          <h2 id="amenities-title">Amenities</h2>
          <ul class="icon-list icon-list--2">${p.amenities.map((a) => `<li>${icon(a.icon)} ${esc(a.name)}</li>`).join('')}</ul>
        </section>` : ''}
        <section aria-labelledby="rates-title">
          <h2 id="rates-title">Rates</h2>
          <div class="rate-table">
            <div><span>Nightly rate</span><strong>${money(p.nightly_rate)}</strong></div>
            ${p.weekly_rate ? `<div><span>Weekly rate (7 nights)</span><strong>${money(p.weekly_rate)}</strong></div>` : ''}
            ${p.monthly_rate ? `<div><span>Monthly rate (30 nights, applies from 28 nights)</span><strong>${money(p.monthly_rate)}</strong></div>` : ''}
            ${p.fees.map((f) => `<div><span>${esc(f.label)} ${f.charge_type === 'per_night' ? '(per night)' : f.charge_type === 'per_guest' ? '(per guest)' : '(per stay)'}</span><strong>${money(f.amount)}</strong></div>`).join('')}
          </div>
          <p class="small muted" style="margin-top:var(--space-3)">Prices are in Ghanaian Cedis. The lowest applicable rate is used automatically for longer stays.</p>
        </section>
        <section aria-labelledby="availability-title">
          <h2 id="availability-title">Availability</h2>
          <p class="muted" style="margin-bottom:var(--space-5)">Select your dates on the calendar. Stays are 1 to 30 nights and must start at least 24 hours from now.</p>
          <div class="details-calendar glass glass--card"><div id="inline-calendar"></div>
            <div class="calendar__foot"><div class="calendar__legend"><span><i class="legend-available"></i>Available</span><span><i class="legend-unavailable"></i>Booked</span><span><i class="legend-selected"></i>Your dates</span></div>
            <button class="btn btn--outline btn--sm" type="button" id="inline-clear">Clear dates</button></div>
          </div>
        </section>
        <section aria-labelledby="rules-title">
          <h2 id="rules-title">House rules</h2>
          <ul class="rules-list">
            <li>${icon('clock')} Check-in from ${esc(p.check_in_time)}, check-out by ${esc(p.check_out_time)}</li>
            ${p.house_rules.map((r) => `<li>${icon('check')} ${esc(r)}</li>`).join('')}
          </ul>
          <p class="small muted" style="margin-top:var(--space-4)">Read the <a class="link" href="/cancellation-policy">cancellation policy</a> before booking.</p>
        </section>
        ${reviews.count ? `<section aria-labelledby="reviews-title">
          <h2 id="reviews-title">Guest reviews</h2>
          <div class="testimonials">${reviews.items.slice(0, 6).map((r) => `<figure class="testimonial glass glass--card">${stars(r.rating)}<blockquote style="font-size:var(--step-1)">${esc(r.comment)}</blockquote><figcaption><span>${esc(r.author)}</span></figcaption></figure>`).join('')}</div>
        </section>` : ''}
        ${p.latitude != null && p.longitude != null ? `<section aria-labelledby="location-title"><h2 id="location-title">Location</h2><p class="muted">${esc(p.area)}, ${esc(p.city)}. The exact address is shared once your booking is confirmed.</p><p style="margin-top:var(--space-4)"><a class="text-btn" target="_blank" rel="noopener" href="https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${p.latitude},${p.longitude}`)}">Open area in Google Maps ${icon('arrow-up-right')}</a></p></section>` : ''}
      </div>

      <aside class="details-aside" id="book" aria-label="Booking">
        <form class="booking-panel glass" id="booking-panel" novalidate>
          <p class="booking-panel__price"><strong>${money(p.nightly_rate)}</strong> <span>/ night</span></p>
          <div class="booking-fields" id="booking-fields">
            <button type="button" data-in aria-haspopup="dialog"><span class="label">Check-in</span><span class="value" data-in-value></span></button>
            <button type="button" data-out aria-haspopup="dialog"><span class="label">Check-out</span><span class="value" data-out-value></span></button>
            <button type="button" data-guests><span class="label">Guests</span><span class="value" data-guests-value></span></button>
          </div>
          <div id="quote" aria-live="polite"></div>
          <button class="btn btn--lg btn--block" type="submit" id="reserve-btn">Reserve Now</button>
          <p class="booking-note">Instant booking. Your dates are held while you complete payment.</p>
        </form>
      </aside>
    </div>

    ${related.length ? `<section class="section section--tight" aria-labelledby="related-title" style="padding-bottom:0">
      <div class="section-head reveal"><h2 id="related-title">You may also like</h2></div>
      <div class="property-grid reveal-stagger">${related.map((r) => propertyCard(r)).join('')}</div>
    </section>` : ''}`;

  initGallery(images);
  initBooking(p);
  applySaved(root);
  observeReveals();
  $('#share-btn').addEventListener('click', async () => {
    const shareUrl = location.origin + location.pathname;
    if (navigator.share) navigator.share({ title: p.name, url: shareUrl }).catch(() => {});
    else { await navigator.clipboard?.writeText(shareUrl); toast('Link copied', 'success', 2000); }
  });
}

// ---------------------------------------------------------------- Gallery + lightbox
function initGallery(images) {
  const lb = $('#lightbox');
  const img = $('#lightbox-img');
  const thumbs = $('#lightbox-thumbs');
  let index = 0;
  let lastFocus;
  thumbs.innerHTML = images.map((im, i) => `<button type="button" data-thumb="${i}" aria-label="Photo ${i + 1}"><img src="${esc(safeUrl(im.url))}" alt="" loading="lazy"></button>`).join('');
  const show = (i) => {
    index = (i + images.length) % images.length;
    img.src = safeUrl(images[index].url);
    img.alt = images[index].alt;
    $('#lightbox-count').textContent = `${index + 1} / ${images.length}`;
    thumbs.querySelectorAll('[data-thumb]').forEach((b, j) => b.setAttribute('aria-current', String(j === index)));
    thumbs.querySelector(`[data-thumb="${index}"]`)?.scrollIntoView({ block: 'nearest', inline: 'center' });
  };
  const open = (i) => { lastFocus = document.activeElement; lb.hidden = false; document.body.style.overflow = 'hidden'; show(i); lb.querySelector('[data-lb-close]').focus(); };
  const close = () => { lb.hidden = true; document.body.style.overflow = ''; lastFocus?.focus(); };
  root.addEventListener('click', (e) => { const b = e.target.closest('[data-photo]'); if (b) open(Number(b.dataset.photo)); });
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

// ---------------------------------------------------------------- Booking panel
function initBooking(p) {
  const minDate = availability.earliest_check_in || earliestCheckIn();
  const valid = (d) => d && d >= minDate && !availability.unavailable.includes(d);
  if (!valid(state.check_in) || !state.check_out || state.check_out <= state.check_in) { state.check_in = null; state.check_out = null; }

  const inline = new RangeCalendar($('#inline-calendar'), {
    minDate, unavailable: availability.unavailable, maxNights: availability.max_nights, maxDate: availability.to,
    start: state.check_in, end: state.check_out,
    onChange: (s, e) => setDates(s, e, 'inline'),
  });
  const popover = new DateRangePopover({
    anchor: $('#booking-fields'),
    triggers: [$('[data-in]'), $('[data-out]')],
    minDate, unavailable: availability.unavailable, maxNights: availability.max_nights,
    start: state.check_in, end: state.check_out,
    onChange: (s, e) => setDates(s, e, 'popover'),
  });
  popover.pop.classList.add('popover--right');
  popover.calendar.maxDate = availability.to;
  $('#inline-clear').addEventListener('click', () => inline.clear());

  guestPicker({
    anchor: $('#booking-fields'), trigger: $('[data-guests]'), valueEl: $('[data-guests-value]'),
    initial: state.guests, max: p.max_guests, className: 'popover--right',
    onChange: (g) => { state.guests = g; updateQuote(); },
  });

  function setDates(s, e, source) {
    state.check_in = s;
    state.check_out = e;
    if (source !== 'inline') inline.setRange(s, e);
    if (source !== 'popover') popover.calendar.setRange(s, e);
    paint();
    updateQuote();
  }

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
    // Mobile sticky bar
    $('[data-mobile-price]').textContent = money(p.nightly_rate);
    $('[data-mobile-dates]').textContent = state.check_in && state.check_out ? dateRangeLabel(state.check_in, state.check_out) : 'Add dates for the total';
    $('[data-mobile-reserve]').textContent = state.check_in && state.check_out ? 'Reserve Now' : 'Check availability';
  }

  let quoteSeq = 0;
  async function updateQuote() {
    const box = $('#quote');
    state.quote = null;
    if (!state.check_in || !state.check_out) {
      box.innerHTML = '';
      return;
    }
    const seq = ++quoteSeq;
    box.innerHTML = '<div class="line-items"><div class="skeleton" style="height:14px"></div><div class="skeleton" style="height:14px;width:70%"></div></div>';
    try {
      const quote = await api.post(`/properties/${encodeURIComponent(slug)}/quote`, { check_in: state.check_in, check_out: state.check_out, guests: state.guests });
      if (seq !== quoteSeq) return;
      state.quote = quote;
      box.innerHTML = `<div class="line-items">
        <div><span>${esc(quote.basis_label)}</span><span>${money(quote.subtotal)}</span></div>
        ${quote.basis !== 'nightly' ? `<div><span>Average per night</span><span>${money(quote.average_nightly)}</span></div>` : ''}
        ${quote.fees.map((f) => `<div><span>${esc(f.label)}${f.quantity > 1 ? ` × ${f.quantity}` : ''}</span><span>${money(f.amount)}</span></div>`).join('')}
        <div class="total"><span>Total (${plural(quote.nights, 'night')})</span><span>${money(quote.total, true)}</span></div>
      </div>`;
      $('[data-mobile-dates]').textContent = `${money(quote.total)} total, ${dateRangeLabel(state.check_in, state.check_out)}`;
    } catch (err) {
      if (seq !== quoteSeq) return;
      box.innerHTML = `<p class="form-message form-message--error">${esc(err.message)}</p>`;
    }
  }

  $('#booking-panel').addEventListener('submit', (e) => {
    e.preventDefault();
    if (!state.check_in || !state.check_out) { popover.open($('[data-in]')); return; }
    if (!state.quote) return;
    const next = `/booking?property=${encodeURIComponent(slug)}&check_in=${state.check_in}&check_out=${state.check_out}&guests=${state.guests}`;
    location.href = next;
  });

  // Mobile sticky booking bar: visible once the panel scrolls out of view.
  const bar = $('#mobile-book-bar');
  document.body.classList.add('has-book-bar');
  const io = new IntersectionObserver(([entry]) => {
    const show = !entry.isIntersecting;
    bar.classList.toggle('is-visible', show);
    bar.setAttribute('aria-hidden', String(!show));
    bar.querySelector('button').tabIndex = show ? 0 : -1;
  });
  io.observe($('#booking-panel'));
  $('[data-mobile-reserve]').addEventListener('click', () => {
    if (state.check_in && state.check_out && state.quote) $('#booking-panel').requestSubmit();
    else $('#book').scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  paint();
  updateQuote();
}

load();
