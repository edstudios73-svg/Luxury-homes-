// Homepage: a spotlight property, every listing in glass cards, a live map preview that opens the
// map, and the "List your property" offer for homeowners and landlords.
import { $, COMPANY, PROPERTIES, esc, hasPlace, icon, locateMe, observeReveals, priceText, propertyCard, renderShell, savedHere, toast, waLink } from '../core.js';
import { createMap } from '../maps.js';

renderShell();

const CATS = [
  ['', 'All', () => true],
  ['sale', 'For sale', (p) => p.purpose === 'sale'],
  ['rent', 'For rent', (p) => p.purpose === 'rent'],
  ['apartments', 'Apartments', (p) => p.type === 'apartment'],
  ['townhouses', 'Townhouses', (p) => p.type === 'townhouse'],
  ['houses', 'Houses', (p) => p.type === 'house'],
  ['commercial', 'Offices & stores', (p) => p.type === 'commercial'],
  ['soon', 'Coming soon', (p) => p.coming_soon],
];
const params = new URLSearchParams(location.search);
const state = { cat: params.get('cat') || '', q: params.get('q') || '', here: savedHere() };
if (!CATS.some(([k]) => k === state.cat)) state.cat = '';
const visibleCats = CATS.filter(([k, , test]) => !k || PROPERTIES.some(test));
const spotlight = PROPERTIES.find((p) => p.featured && p.photos?.length) || PROPERTIES.find((p) => p.photos?.length);
const onMap = PROPERTIES.filter(hasPlace);

const root = $('#main');
root.innerHTML = `
  <section class="pq-intro">
    <p class="eyebrow">${icon('pin')} Accra, Ghana</p>
    <h1 class="pq-intro__title">Properties<sup id="count"></sup></h1>
    <p class="pq-intro__lede">Homes to buy or rent, apartments and workspaces. Tap one to see every photo, the price, the plans and the way there.</p>
  </section>

  <div class="pq-tools">
    <form class="searchbar pq-search" id="search" role="search" aria-label="Search properties">
      ${icon('search')}
      <label class="visually-hidden" for="q">Search by area or property name</label>
      <input id="q" name="q" type="search" placeholder="Search an area or a property" autocomplete="off" value="${esc(state.q)}">
      <button class="pq-near" type="button" id="near-me" aria-pressed="false">${icon('compass')}<span>Near me</span></button>
    </form>
    <div class="cat-pills pq-cats" id="cats" role="toolbar" aria-label="Show"></div>
  </div>

  <div id="spot"></div>
  <div class="pq-grid reveal-stagger" id="results" aria-live="polite"></div>

  ${onMap.length ? `<a class="pq-mapteaser glass reveal" href="/map" aria-label="Open the map of all properties">
    <div class="pq-mapteaser__map" id="teaser-map" aria-hidden="true"></div>
    <div class="pq-mapteaser__text">
      <p class="eyebrow">${icon('compass')} Live map</p>
      <h2>Every property on the map.</h2>
      <p>See where each one is, how far it is from you, and the fastest way there.</p>
      <span class="btn btn--sm">Open the map ${icon('arrow-right')}</span>
    </div>
  </a>` : ''}

  <section class="pq-offer glass reveal" aria-labelledby="offer-title">
    <div class="pq-offer__head">
      <p class="eyebrow">For homeowners &amp; landlords</p>
      <h2 id="offer-title">Your property, seen by the <em>right people.</em></h2>
      <p class="pq-offer__lede">Renting out an apartment, selling a house, or letting an office? We list it for you, beautifully, and send every enquiry straight to your phone.</p>
    </div>
    <div class="pq-offer__price"><span>GHS</span><strong>300</strong><small>a month, per property</small></div>
    <ul class="pq-offer__list">
      <li>${icon('sparkle')}<div><strong>A page of its own</strong><span>Every photo, the price, floor plans and your brochure, on one beautiful link.</span></div></li>
      <li>${icon('compass')}<div><strong>On the live map</strong><span>Buyers and tenants see where it is and get directions to the door.</span></div></li>
      <li>${icon('whatsapp')}<div><strong>Enquiries to your WhatsApp</strong><span>Viewing requests arrive ready to answer, with name, number and day.</span></div></li>
      <li>${icon('check')}<div><strong>We do the listing</strong><span>Send us the details and photos. We set it up and keep it up to date.</span></div></li>
    </ul>
    <a class="btn btn--lg pq-offer__cta" href="${esc(waLink(`Hello Propertiq, I'd like to list my property (GHS 300 a month).\n\nType (house, apartment, office or store):\nArea:\nFor sale or rent:\nPrice:`))}" target="_blank" rel="noopener">${icon('whatsapp')} List my property</a>
    <p class="pq-offer__small">Or call <a href="tel:+${esc(COMPANY.phone.replace(/\D/g, ''))}">${esc(COMPANY.phone)}</a>. No account or sign-up needed.</p>
  </section>`;

function matches(p) {
  if (!CATS.find(([k]) => k === state.cat)[2](p)) return false;
  if (!state.q) return true;
  const hay = [p.title, p.location?.area, p.location?.city, p.summary, p.type].join(' ').toLowerCase();
  return state.q.toLowerCase().split(/\s+/).every((w) => hay.includes(w));
}

function render() {
  const list = PROPERTIES.filter(matches);
  if (state.here) {
    const d = (p) => (hasPlace(p) ? (p.location.lat - state.here.lat) ** 2 + (p.location.lng - state.here.lng) ** 2 : Infinity);
    list.sort((a, b) => d(a) - d(b));
  }
  const showSpot = !state.cat && !state.q && !state.here && spotlight;
  const rest = showSpot ? list.filter((p) => p !== spotlight) : list;
  $('#count').textContent = list.length;
  $('#cats').innerHTML = visibleCats.map(([k, label, test]) => `<button type="button" class="cat-pill" data-cat="${k}" aria-pressed="${state.cat === k}">${label}<span class="count">${PROPERTIES.filter(test).length}</span></button>`).join('');
  $('#spot').innerHTML = showSpot ? `<div class="pq-spot reveal"><p class="pq-label">${icon('star')} Spotlight</p>${propertyCard(spotlight, { big: true })}</div>` : '';
  $('#results').innerHTML = rest.length ? rest.map((p) => propertyCard(p, { here: state.here })).join('')
    : list.length ? '' : `<div class="pq-empty glass"><h2>Nothing matches yet</h2><p>Try another area, or see everything.</p><button class="btn btn--outline btn--sm" type="button" id="reset">Show all properties</button></div>`;
  const near = $('#near-me');
  near.setAttribute('aria-pressed', String(Boolean(state.here)));
  near.querySelector('span').textContent = state.here ? 'Nearest first' : 'Near me';
  const url = new URL(location.href);
  ['cat', 'q'].forEach((k) => (state[k] ? url.searchParams.set(k, state[k]) : url.searchParams.delete(k)));
  history.replaceState(null, '', url);
  observeReveals(root);
}

$('#cats').addEventListener('click', (e) => {
  const b = e.target.closest('[data-cat]');
  if (!b) return;
  state.cat = b.dataset.cat;
  render();
});
let t;
$('#q').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { state.q = e.target.value.trim(); render(); }, 150); });
$('#search').addEventListener('submit', (e) => { e.preventDefault(); state.q = $('#q').value.trim(); render(); $('#q').blur(); });
root.addEventListener('click', (e) => { if (e.target.closest('#reset')) { state.cat = ''; state.q = ''; $('#q').value = ''; render(); } });
$('#near-me').addEventListener('click', async () => {
  const b = $('#near-me');
  if (state.here) { state.here = null; try { sessionStorage.removeItem('piq-here'); } catch { /* ignore */ } render(); return; }
  b.disabled = true;
  b.querySelector('span').textContent = 'Finding you…';
  try { state.here = await locateMe(); } catch (err) { toast(err.message); }
  b.disabled = false;
  render();
});

render();

// The map preview loads only when it scrolls near, and is a picture: tapping it opens the map page.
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
