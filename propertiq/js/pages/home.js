// Homepage: an editorial intro, each property as a large glass showcase, a live map preview
// that opens the map, and an invitation for owners to list with Propertiq.
import {
  $, $$, PROPERTIES, distanceKm, distanceText, esc, hasPlace, icon, locateMe, observeReveals, placeLabel,
  priceText, purposeLabel, renderShell, savedHere, specs, stageLabel, toast, typeLabel, urlFor, waLink,
} from '../core.js';
import { createMap } from '../maps.js';

renderShell();

const FILTERS = [['', 'All'], ['sale', 'For sale'], ['rent', 'For rent']].filter(([k]) => !k || PROPERTIES.some((p) => p.purpose === k));
const state = { purpose: '', here: savedHere() };
const onMap = PROPERTIES.filter(hasPlace);
const areas = [...new Set(PROPERTIES.map((p) => p.location?.area).filter(Boolean))];

const root = $('#main');
root.innerHTML = `
  <section class="pq-hero2">
    <p class="eyebrow">${icon('pin')} Accra · Curated properties</p>
    <h1 class="pq-hero2__title">Exceptional places,<br><em>in Accra.</em></h1>
    <p class="pq-hero2__lede">Hand-picked homes and apartments to buy or rent. Every photo, honest prices, floor plans, and the way there from wherever you are.</p>
    <ul class="pq-hero2__stats" aria-label="At a glance">
      <li><strong>${PROPERTIES.length}</strong><span>${PROPERTIES.length === 1 ? 'Property' : 'Properties'}</span></li>
      <li><strong>${areas.length}</strong><span>${areas.length === 1 ? 'Area' : 'Areas'}</span></li>
      <li><strong>Live</strong><span>Directions</span></li>
    </ul>
  </section>

  <div class="pq-bar" id="bar">
    <div class="pq-seg" role="group" aria-label="Show">${FILTERS.map(([k, l]) => `<button type="button" data-purpose="${k}" aria-pressed="${state.purpose === k}">${l}</button>`).join('')}</div>
    <button class="pq-near" type="button" id="near-me" aria-pressed="false">${icon('compass')}<span>Near me</span></button>
  </div>

  <div class="pq-shows" id="shows"></div>

  ${onMap.length ? `<a class="pq-mapteaser glass reveal" href="/map" aria-label="Open the map of all properties">
    <div class="pq-mapteaser__map" id="teaser-map" aria-hidden="true"></div>
    <div class="pq-mapteaser__text">
      <p class="eyebrow">${icon('compass')} Live map</p>
      <h2>Find the way, <em>right here.</em></h2>
      <p>See every property on the map, how long it takes to get there, and follow the route from where you stand.</p>
      <span class="btn btn--sm">Open the map ${icon('arrow-right')}</span>
    </div>
  </a>` : ''}

  <section class="pq-owners glass reveal" aria-labelledby="owners-title">
    <div class="pq-owners__head">
      <p class="eyebrow">For homeowners &amp; landlords</p>
      <h2 id="owners-title">Your property, seen by the <em>right people.</em></h2>
      <p class="pq-owners__lede">Selling a house, renting out an apartment or letting an office? We present it beautifully and send every enquiry straight to your phone.</p>
      <a class="btn pq-owners__cta" href="${esc(waLink("Hello Propertiq, I'd like to list my property.\n\nType (house, apartment, office or store):\nArea:\nFor sale or rent:"))}" target="_blank" rel="noopener">${icon('whatsapp')} Talk to us about listing</a>
    </div>
    <ul class="pq-owners__list">
      <li>${icon('sparkle')}<strong>A page of its own</strong><span>Photos, price, floor plans and brochure on one beautiful link.</span></li>
      <li>${icon('compass')}<strong>On the live map</strong><span>Visitors see where it is and get directions to the door.</span></li>
      <li>${icon('whatsapp')}<strong>Enquiries on WhatsApp</strong><span>Viewing requests arrive ready to answer.</span></li>
      <li>${icon('check')}<strong>We do the work</strong><span>We set it up and keep it up to date for you.</span></li>
    </ul>
  </section>`;

function showcase(p, i) {
  const photo = p.photos?.[0];
  const more = (p.photos || []).slice(1, 3);
  const facts = specs(p).map(([ic, t]) => `<span>${icon(ic)}${esc(t)}</span>`).join('');
  const dist = state.here && hasPlace(p) ? `<span class="pq-dist">${icon('compass')}${esc(distanceText(distanceKm(state.here, p.location)))}</span>` : '';
  return `<article class="pq-show${i % 2 ? ' pq-show--flip' : ''} reveal">
    <a class="pq-show__media" href="${urlFor(p)}" aria-label="${esc(p.title)}">
      ${photo ? `<img src="${esc(photo.src)}" alt="${esc(photo.alt || p.title)}" ${i === 0 ? 'fetchpriority="high"' : 'loading="lazy"'} decoding="async">` : ''}
      <span class="pq-show__chips">${purposeLabel(p) ? `<span class="pq-chip pq-chip--light">${purposeLabel(p)}</span>` : ''}${stageLabel(p) ? `<span class="pq-chip">${esc(stageLabel(p))}</span>` : ''}</span>
      ${more.length ? `<span class="pq-show__thumbs" aria-hidden="true">${more.map((m) => `<img src="${esc(m.thumb || m.src)}" alt="" loading="lazy" decoding="async">`).join('')}<b>${p.photos.length} photos</b></span>` : ''}
    </a>
    <div class="pq-show__panel">
      <p class="pq-show__num">${String(i + 1).padStart(2, '0')}</p>
      <h2 class="pq-show__title"><a href="${urlFor(p)}">${esc(p.title)}</a></h2>
      <p class="pq-show__loc">${icon('pin')}<span>${esc(placeLabel(p))}</span>${dist}</p>
      ${p.summary ? `<p class="pq-show__sum">${esc(p.summary)}</p>` : ''}
      ${facts ? `<p class="pq-show__facts">${facts}</p>` : ''}
      <div class="pq-show__foot">
        <p class="pq-show__price"><small>${esc(purposeLabel(p) || typeLabel(p))}</small><strong>${esc(priceText(p))}</strong></p>
        <div class="pq-show__actions">
          ${hasPlace(p) ? `<a class="btn btn--ghost btn--sm" href="/map?p=${esc(p.slug)}&amp;directions=1">${icon('compass')} Directions</a>` : ''}
          <a class="btn btn--sm" href="${urlFor(p)}">View property ${icon('arrow-right')}</a>
        </div>
      </div>
    </div>
  </article>`;
}

function render() {
  let list = PROPERTIES.filter((p) => !state.purpose || p.purpose === state.purpose);
  if (state.here) {
    const d = (p) => (hasPlace(p) ? distanceKm(state.here, p.location) : Infinity);
    list = [...list].sort((a, b) => d(a) - d(b));
  }
  $('#shows').innerHTML = list.map(showcase).join('') || '<div class="pq-empty glass"><h2>Nothing here yet</h2><p>New properties are added regularly.</p></div>';
  $$('[data-purpose]').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.purpose === state.purpose)));
  const near = $('#near-me');
  near.setAttribute('aria-pressed', String(Boolean(state.here)));
  near.querySelector('span').textContent = state.here ? 'Nearest first' : 'Near me';
  observeReveals(root);
}

$('#bar').addEventListener('click', async (e) => {
  const f = e.target.closest('[data-purpose]');
  if (f) { state.purpose = f.dataset.purpose; render(); return; }
  if (!e.target.closest('#near-me')) return;
  const b = $('#near-me');
  if (state.here) { state.here = null; try { sessionStorage.removeItem('piq-here'); } catch { /* ignore */ } render(); return; }
  b.disabled = true;
  b.querySelector('span').textContent = 'Finding you…';
  try { state.here = await locateMe(); } catch (err) { toast(err.message); }
  b.disabled = false;
  render();
});
render();

// The map preview loads when it scrolls near. It is a picture: tapping it opens the map page.
const teaser = $('#teaser-map');
if (teaser) {
  const io = new IntersectionObserver(async (en) => {
    if (!en.some((e) => e.isIntersecting)) return;
    io.disconnect();
    try {
      // Keep the pins clear of the text: text sits at the bottom on phones and on the left on wide screens.
      const phone = !matchMedia('(min-width: 640px)').matches;
      const { map, ml } = await createMap(teaser, { center: phone ? { lat: 5.545, lng: -0.168 } : { lat: 5.585, lng: -0.235 }, zoom: phone ? 11.2 : 11.6, base: 'map', interactive: false });
      onMap.forEach((p) => {
        const el = document.createElement('div');
        el.className = 'pq-pin';
        el.innerHTML = `<span>${esc(priceText(p, { short: true }).replace('Price on request', 'On request'))}</span>`;
        new ml.Marker({ element: el, anchor: 'bottom' }).setLngLat([p.location.lng, p.location.lat]).addTo(map);
      });
    } catch { teaser.classList.add('is-off'); }
  }, { rootMargin: '300px' });
  io.observe(teaser);
}
