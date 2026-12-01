// Homepage: one search bar that understands plain words ("house for sale", "apartment for rent",
// "Tse Addo", "near me"), each property as a large glass showcase, and a live map preview.
import {
  $, $$, PROPERTIES, distanceKm, hasPurpose, propertyCard, distanceText, esc, hasPlace, icon, locateMe, observeReveals, placeLabel,
  priceText, purposeLabel, renderShell, savedHere, specs, stageLabel, toast, typeLabel, urlFor,
} from '../core.js';
import { createMap } from '../maps.js';

renderShell();

const onMap = PROPERTIES.filter(hasPlace);
const areas = [...new Set(PROPERTIES.map((p) => p.location?.area).filter(Boolean))];
const params = new URLSearchParams(location.search);
const state = { q: params.get('q') || '', here: savedHere() };

// ------------------------------------------------------------------ Understanding a search
const WORDS = {
  sale: /\b(sale|buy|buying|purchase|own|sell)\b/,
  rent: /\b(rent|rental|renting|let|lease|to let)\b/,
  apartment: /\b(apartments?|flats?|studios?|condos?|units?)\b/,
  house: /\b(house|houses|home|homes|townhouses?|villas?|duplex)\b/,
  commercial: /\b(offices?|stores?|shops?|commercial|workspaces?)\b/,
  near: /\b(near me|close to me|nearby|around me|closest|nearest)\b/,
};
const FILLER = /\b(a|an|the|in|at|for|to|on|of|with|and|or|me|my|i|want|looking|need|find|show|please|property|properties|place|places|accra|ghana|bed|beds|bedroom|bedrooms|br)\b/g;

function understand(q) {
  const text = q.toLowerCase().trim();
  const f = { purpose: '', types: [], near: WORDS.near.test(text), beds: null, words: [] };
  if (WORDS.sale.test(text)) f.purpose = 'sale';
  if (WORDS.rent.test(text)) f.purpose = f.purpose ? '' : 'rent';
  if (WORDS.apartment.test(text)) f.types.push('apartment');
  if (WORDS.house.test(text)) f.types.push('townhouse', 'house');
  if (WORDS.commercial.test(text)) f.types.push('commercial');
  const beds = /(\d+)\s*-?\s*(bed|beds|bedroom|bedrooms|br)\b/.exec(text);
  if (beds) f.beds = Number(beds[1]);
  f.words = Object.values(WORDS).reduce((t, re) => t.replace(new RegExp(re.source, 'g'), ' '), text)
    .replace(/(\d+)\s*-?\s*(bed|beds|bedroom|bedrooms|br)\b/g, ' ')
    .replace(FILLER, ' ').split(/[^a-z0-9'-]+/).filter((w) => w.length > 1);
  return f;
}
const maxBeds = (p) => (typeof p.bedrooms === 'number' ? p.bedrooms : Math.max(0, ...String(p.bedrooms || '').match(/\d+/g)?.map(Number) || [0]));

function matches(p, f) {
  if (f.purpose && !hasPurpose(p, f.purpose)) return false;
  if (f.types.length && !f.types.includes(p.type)) return false;
  if (f.beds && maxBeds(p) < f.beds) return false;
  if (!f.words.length) return true;
  // Where it is, what it is and what it has. Not the long description or nearby places, so a search
  // for an area finds properties in that area only.
  const hay = [p.title, p.location?.area, p.location?.city, p.location?.region, p.summary, typeLabel(p), ...(p.features || [])].join(' ').toLowerCase();
  return f.words.every((w) => hay.includes(w));
}

function describe(f, n) {
  const kind = f.types.includes('apartment') ? (n === 1 ? 'apartment' : 'apartments') : f.types.includes('commercial') ? 'workspaces' : f.types.length ? (n === 1 ? 'home' : 'homes') : n === 1 ? 'property' : 'properties';
  const bits = [`${n} ${kind}`];
  if (f.purpose) bits.push(f.purpose === 'sale' ? 'for sale' : 'for rent');
  if (f.beds) bits.push(`with ${f.beds}+ bedrooms`);
  if (f.words.length) bits.push(`matching “${f.words.join(' ')}”`);
  if (state.here) bits.push('· nearest first');
  return bits.join(' ');
}

// ------------------------------------------------------------------------------ Page
// Quick searches: the most listed areas come first.
const topAreas = areas.map((a) => [a, PROPERTIES.filter((p) => p.location?.area === a).length]).sort((x, y) => y[1] - x[1]).slice(0, 4).map(([a]) => a);
const SUGGEST = [
  ['Houses for sale', 'house for sale'],
  ['Apartments for rent', 'apartment for rent'],
  ...(PROPERTIES.some((p) => p.type === 'commercial') ? [['Offices', 'office']] : []),
  ...topAreas.map((a) => [a, a]),
  ['With a pool', 'pool'],
  ['Near me', 'near me'],
];

const root = $('#main');
root.innerHTML = `
  <section class="pq-find" aria-label="Search properties">
    <form class="pq-find__bar" id="find" role="search">
      <span class="pq-find__icon">${icon('search')}</span>
      <label class="visually-hidden" for="q">Search for a house or apartment, for sale or rent, or a place</label>
      <input id="q" name="q" type="search" enterkeyhint="search" autocomplete="off" placeholder="Search sale, rent, area or feature" value="${esc(state.q)}">
      <button class="pq-find__clear" type="button" id="clear" aria-label="Clear search" ${state.q ? '' : 'hidden'}>${icon('close')}</button>
      <button class="pq-find__near" type="button" id="near-me" aria-pressed="false" aria-label="Show the nearest first">${icon('compass')}</button>
      <button class="pq-find__go" type="submit">${icon('search')}<span>Search</span></button>
    </form>
    <div class="pq-find__chips" id="chips" role="list">${SUGGEST.map(([l, q]) => `<button type="button" role="listitem" class="pq-find__chip" data-q="${esc(q)}">${esc(l)}</button>`).join('')}</div>
    <p class="pq-find__result" id="result" aria-live="polite"></p>
  </section>

  <div class="pq-shows" id="shows"></div>

  <section class="pq-demo" id="demo-sec" aria-labelledby="demo-title" hidden>
    <div class="pq-demo__head">
      <p class="eyebrow">${icon('sparkle')} Demo properties</p>
      <h2 id="demo-title">More places to explore</h2>
      <p>Sample listings from Goldkey Properties, shown to demonstrate Propertiq. They are not offered for sale or rent through Propertiq.</p>
    </div>
    <div class="pq-grid" id="demo-grid"></div>
  </section>

  ${onMap.length ? `<a class="pq-mapteaser glass reveal" href="/map" aria-label="Open the map of all properties">
    <div class="pq-mapteaser__map" id="teaser-map" aria-hidden="true"></div>
    <div class="pq-mapteaser__text">
      <p class="eyebrow">${icon('compass')} Live map</p>
      <h2>Find the way, <em>right here.</em></h2>
      <p>See every property on the map, how long it takes to get there, and follow the route from where you stand.</p>
      <span class="btn btn--sm">Open the map ${icon('arrow-right')}</span>
    </div>
  </a>` : ''}`;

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

async function render({ fromSearch = false } = {}) {
  const f = understand(state.q);
  // "near me" in the search asks for the visitor's location once.
  if (f.near && !state.here && fromSearch) {
    try { state.here = await locateMe(); } catch (err) { toast(err.message); }
  }
  let list = PROPERTIES.filter((p) => matches(p, f));
  if (state.here) {
    const d = (p) => (hasPlace(p) ? distanceKm(state.here, p.location) : Infinity);
    list = [...list].sort((a, b) => d(a) - d(b));
  }
  // Real listings as large showcases; demo listings as a grid of cards underneath.
  const real = list.filter((p) => !p.demo);
  const demo = list.filter((p) => p.demo);
  $('#demo-sec').hidden = !demo.length;
  $('#demo-grid').innerHTML = demo.map((p) => propertyCard(p, { here: state.here })).join('');
  $('#shows').innerHTML = real.length ? real.map(showcase).join('') : demo.length ? ''
    : `<div class="pq-empty glass"><h2>Nothing matches “${esc(state.q)}” yet</h2><p>Try “for sale”, “for rent”, an area like ${esc(areas.join(' or '))}, or see everything.</p><button class="btn btn--outline btn--sm" type="button" id="reset">Show all properties</button></div>`;
  $('#result').innerHTML = state.q || state.here ? `${esc(describe(f, list.length))}${state.q ? ' <button type="button" class="pq-find__reset" id="reset2">Clear</button>' : ''}` : '';
  $$('.pq-find__chip').forEach((c) => c.setAttribute('aria-pressed', String(c.dataset.q === state.q.toLowerCase())));
  $('#near-me').setAttribute('aria-pressed', String(Boolean(state.here)));
  $('#clear').hidden = !state.q;
  const url = new URL(location.href);
  if (state.q) url.searchParams.set('q', state.q); else url.searchParams.delete('q');
  history.replaceState(null, '', url);
  observeReveals(root);
}

const input = $('#q');
let t;
input.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { state.q = input.value.trim(); render(); }, 160); });
$('#find').addEventListener('submit', (e) => { e.preventDefault(); state.q = input.value.trim(); render({ fromSearch: true }); input.blur(); });
$('#clear').addEventListener('click', () => { input.value = ''; state.q = ''; render(); input.focus(); });
$('#chips').addEventListener('click', (e) => {
  const c = e.target.closest('[data-q]');
  if (!c) return;
  const same = state.q.toLowerCase() === c.dataset.q;
  state.q = same ? '' : c.dataset.q;
  input.value = state.q;
  render({ fromSearch: true });
});
root.addEventListener('click', (e) => {
  if (e.target.closest('#reset, #reset2')) { input.value = ''; state.q = ''; render(); }
});
$('#near-me').addEventListener('click', async () => {
  const b = $('#near-me');
  if (state.here) { state.here = null; try { sessionStorage.removeItem('piq-here'); } catch { /* ignore */ } render(); return; }
  b.disabled = true;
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
