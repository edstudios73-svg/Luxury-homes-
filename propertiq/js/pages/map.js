// Map: every property with a place, as price markers on a map of Accra, with the office,
// filters, search, three map views, a list beside the map (or a Map / List switch on phones),
// and directions.
import {
  $, $$, COMPANY, PROPERTIES, directionsUrl, distanceKm, distanceText, esc, hasPlace, icon, locateMe, placeLabel,
  priceText, purposeLabel, renderShell, savedHere, specs, toast, typeLabel, urlFor,
} from '../core.js';
import { baseSwitcher, bindSwitcher, createMap, savedBase } from '../maps.js';

renderShell();

const params = new URLSearchParams(location.search);
const ON_MAP = PROPERTIES.filter(hasPlace);
const state = { purpose: '', type: '', q: '', selected: params.get('p') || '', here: savedHere(), view: 'map' };
const TYPES = [...new Set(ON_MAP.map((p) => p.type).filter(Boolean))];

const root = $('#main');
root.innerHTML = `
  <aside class="pq-mapx__panel glass" id="panel" aria-label="Properties on the map">
    <div class="pq-mapx__head">
      <div><p class="catalogue__place">${icon('pin')}<span>Greater Accra</span></p><h1 class="pq-mapx__title">Accra</h1><p class="muted small" id="map-count"></p></div>
      <button class="btn btn--ghost btn--sm" type="button" id="filters-btn" aria-expanded="false" aria-controls="filters">${icon('filter')} Filters</button>
    </div>
    <form class="searchbar pq-search" id="map-search" role="search">${icon('search')}<label class="visually-hidden" for="mq">Search the map</label><input id="mq" type="search" placeholder="Search the map" autocomplete="off"></form>
    <div class="pq-filters" id="filters" hidden>
      <p class="label">Looking to</p>
      <div class="chips">${[['', 'Buy or rent'], ['sale', 'Buy'], ['rent', 'Rent']].map(([v, l]) => `<label class="chip"><input type="radio" name="purpose" value="${v}" ${v === '' ? 'checked' : ''}><span>${l}</span></label>`).join('')}</div>
      <p class="label">Type</p>
      <div class="chips"><label class="chip"><input type="radio" name="type" value="" checked><span>Any</span></label>${TYPES.map((t) => `<label class="chip"><input type="radio" name="type" value="${t}"><span>${esc(typeLabel({ type: t }))}</span></label>`).join('')}</div>
    </div>
    <ol class="pq-maplist" id="map-list"></ol>
    <p class="pq-mapx__note small muted">${icon('info')} Markers show the neighbourhood, not the exact plot.</p>
  </aside>
  <section class="pq-mapx__map" aria-label="Map">
    <div id="map" class="pq-map pq-map--full"></div>
    <div class="pq-mapx__tools">
      <div id="bases"></div>
      <button class="round-btn pq-locate" type="button" id="locate" aria-label="Show where I am">${icon('compass')}</button>
    </div>
    <div class="pq-mapcard" id="map-card" hidden></div>
  </section>
  <div class="segnav pq-mapx__toggle" role="tablist" aria-label="Show">
    <a href="#" data-view="map" aria-current="page">${icon('compass')}<span>Map</span></a><a href="#" data-view="list">${icon('grid')}<span>List</span></a>
  </div>`;

const visible = () => ON_MAP.filter((p) => {
  if (state.purpose && p.purpose !== state.purpose) return false;
  if (state.type && p.type !== state.type) return false;
  if (state.q) {
    const hay = [p.title, p.location.area, p.location.city, p.type, p.summary].join(' ').toLowerCase();
    if (!state.q.toLowerCase().split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  return true;
});

function miniCard(p, { full = false } = {}) {
  const photo = p.photos?.[0];
  const dist = state.here ? `<span class="pq-dist">${icon('compass')}${esc(distanceText(distanceKm(state.here, p.location)))}</span>` : '';
  return `${photo ? `<img src="${esc(photo.thumb || photo.src)}" alt="" loading="lazy" decoding="async">` : `<span class="pq-mono pq-mono--sm"><span>${esc(p.title.charAt(0))}</span></span>`}
    <span class="pq-mini__body">
      <strong class="pq-mini__title">${esc(p.title)}</strong>
      <small>${esc(placeLabel(p))}${typeLabel(p) ? ` · ${esc(typeLabel(p))}` : ''}</small>
      <small class="pq-mini__specs">${specs(p).filter(([i]) => i !== 'building').map(([, t]) => esc(t)).join(' · ')}</small>
      <span class="pq-mini__price"><b>${esc(priceText(p))}</b>${purposeLabel(p) ? `<span class="mini-pill">${purposeLabel(p)}</span>` : ''}${dist}</span>
      ${full ? `<span class="pq-row pq-row--tight"><a class="btn btn--sm" href="${urlFor(p)}">View property</a><a class="btn btn--outline btn--sm" href="#" data-directions="${esc(p.slug)}">${icon('arrow-up-right')} Get directions</a></span>` : ''}
    </span>`;
}

function renderList() {
  const list = visible();
  $('#map-count').textContent = `${list.length} ${list.length === 1 ? 'property' : 'properties'} on the map`;
  $('#map-list').innerHTML = list.length ? list.map((p) => `<li><button type="button" class="pq-mini${p.slug === state.selected ? ' is-on' : ''}" data-slug="${esc(p.slug)}">${miniCard(p)}</button></li>`).join('')
    : `<li class="pq-empty"><p>No properties match.</p><button class="btn btn--outline btn--sm" type="button" id="clear-filters">Clear filters</button></li>`;
}

let mapApi;
const markers = new Map();

function renderMarkers() {
  if (!mapApi) return;
  const { ml, map } = mapApi;
  const show = new Set(visible().map((p) => p.slug));
  for (const p of ON_MAP) {
    let m = markers.get(p.slug);
    if (!m) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'pq-pin';
      el.setAttribute('aria-label', `${p.title}, ${priceText(p)}`);
      el.innerHTML = `<span>${esc(priceText(p, { short: true }).replace('Price on request', 'On request'))}</span>`;
      el.addEventListener('click', (e) => { e.stopPropagation(); select(p.slug, { fly: false }); });
      m = new ml.Marker({ element: el, anchor: 'bottom' }).setLngLat([p.location.lng, p.location.lat]);
      markers.set(p.slug, m);
    }
    m.getElement().classList.toggle('is-on', p.slug === state.selected);
    if (show.has(p.slug)) m.addTo(map); else m.remove();
  }
}

function select(slug, { fly = true } = {}) {
  state.selected = slug;
  const p = ON_MAP.find((x) => x.slug === slug);
  renderList();
  renderMarkers();
  const card = $('#map-card');
  if (!p) { card.hidden = true; return; }
  card.hidden = false;
  card.innerHTML = `<button class="round-btn pq-mapcard__close" type="button" data-close-card aria-label="Close">${icon('close')}</button><div class="pq-mini pq-mini--card">${miniCard(p, { full: true })}</div>`;
  if (fly && mapApi) mapApi.map.flyTo({ center: [p.location.lng, p.location.lat], zoom: Math.max(mapApi.map.getZoom(), 13.2), duration: 900 });
  $(`[data-slug="${CSS.escape(slug)}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  const url = new URL(location.href);
  url.searchParams.set('p', slug);
  url.searchParams.delete('directions');
  history.replaceState(null, '', url);
}

function fitAll() {
  const list = visible();
  if (!mapApi || !list.length) return;
  const b = new mapApi.ml.LngLatBounds();
  list.forEach((p) => b.extend([p.location.lng, p.location.lat]));
  if (COMPANY.office) b.extend([COMPANY.office.lng, COMPANY.office.lat]);
  const wide = matchMedia('(min-width: 900px)').matches;
  mapApi.map.fitBounds(b, { padding: wide ? { top: 90, bottom: 90, left: 440, right: 90 } : { top: 140, bottom: 200, left: 50, right: 50 }, maxZoom: 13.5, duration: 0 });
}

async function startMap() {
  try {
    const center = { lat: 5.6, lng: -0.18 };
    mapApi = await createMap($('#map'), { center, zoom: 11.6, base: savedBase() });
    $('#bases').innerHTML = baseSwitcher(mapApi.base());
    bindSwitcher($('#bases'), mapApi.setBase);
    if (COMPANY.office) {
      const el = document.createElement('div');
      el.className = 'pq-pin pq-pin--office';
      el.innerHTML = `<span>${icon('building')} Our office</span>`;
      el.title = COMPANY.location;
      new mapApi.ml.Marker({ element: el, anchor: 'bottom' }).setLngLat([COMPANY.office.lng, COMPANY.office.lat]).addTo(mapApi.map);
    }
    if (state.here) addHere();
    renderMarkers();
    if (state.selected && ON_MAP.some((p) => p.slug === state.selected)) {
      const p = ON_MAP.find((x) => x.slug === state.selected);
      mapApi.map.jumpTo({ center: [p.location.lng, p.location.lat], zoom: 13.2 });
      select(state.selected, { fly: false });
      if (params.get('directions') === '1') $('#map-card [data-directions]')?.focus();
    } else fitAll();
    mapApi.map.on('click', () => { if (state.selected) { state.selected = ''; $('#map-card').hidden = true; renderList(); renderMarkers(); } });
  } catch (err) {
    $('#map').innerHTML = `<p class="pq-map__error">${esc(err.message)}</p>`;
  }
}

let hereMarker;
function addHere() {
  if (!mapApi || !state.here) return;
  const el = document.createElement('div');
  el.className = 'pq-here';
  el.setAttribute('aria-label', 'You are here');
  hereMarker?.remove();
  hereMarker = new mapApi.ml.Marker({ element: el }).setLngLat([state.here.lng, state.here.lat]).addTo(mapApi.map);
}

// ------------------------------------------------------------------------------ Events
root.addEventListener('click', async (e) => {
  const item = e.target.closest('[data-slug]');
  if (item) { select(item.dataset.slug); if (state.view === 'list') setView('map'); return; }
  if (e.target.closest('[data-close-card]')) { state.selected = ''; $('#map-card').hidden = true; renderList(); renderMarkers(); return; }
  const dir = e.target.closest('[data-directions]');
  if (dir) {
    e.preventDefault();
    const p = ON_MAP.find((x) => x.slug === dir.dataset.directions);
    window.open(directionsUrl(p, state.here), '_blank', 'noopener');
    return;
  }
  if (e.target.closest('#clear-filters')) {
    state.purpose = ''; state.type = ''; state.q = ''; $('#mq').value = '';
    $$('#filters input[value=""]').forEach((i) => { i.checked = true; });
    renderList(); renderMarkers(); fitAll();
  }
  const v = e.target.closest('.pq-mapx__toggle [data-view]');
  if (v) { e.preventDefault(); setView(v.dataset.view); }
});
$('#filters').addEventListener('change', (e) => {
  state[e.target.name] = e.target.value;
  renderList(); renderMarkers(); fitAll();
});
$('#filters-btn').addEventListener('click', () => {
  const f = $('#filters');
  f.hidden = !f.hidden;
  $('#filters-btn').setAttribute('aria-expanded', String(!f.hidden));
});
let t;
$('#mq').addEventListener('input', (e) => { clearTimeout(t); t = setTimeout(() => { state.q = e.target.value.trim(); renderList(); renderMarkers(); }, 150); });
$('#map-search').addEventListener('submit', (e) => { e.preventDefault(); $('#mq').blur(); fitAll(); });
$('#locate').addEventListener('click', async () => {
  try {
    state.here = await locateMe();
    addHere();
    renderList();
    mapApi?.map.flyTo({ center: [state.here.lng, state.here.lat], zoom: 12.5 });
  } catch (err) { toast(err.message); }
});

function setView(view) {
  state.view = view;
  root.dataset.view = view;
  $$('.pq-mapx__toggle [data-view]').forEach((a) => (a.dataset.view === view ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  if (view === 'map') mapApi?.map.resize();
}

root.dataset.view = 'map';
renderList();
startMap();
