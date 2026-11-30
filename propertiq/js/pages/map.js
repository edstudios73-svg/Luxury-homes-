// Map, in the style of a ride app: a full-screen dark map with price pins, property cards you swipe
// through at the bottom, and "Get directions": the road route from where you are, drawn on the map,
// with the time, distance and arrival time, by car or on foot.
import {
  $, $$, PROPERTIES, distanceKm, distanceText, esc, hasPlace, icon, locateMe, placeLabel, priceText, savedHere,
  specs, toast, typeLabel, urlFor,
} from '../core.js';
import { addAreaCircle, createMap } from '../maps.js';

const ON_MAP = PROPERTIES.filter(hasPlace);
const params = new URLSearchParams(location.search);
const START_POINTS = [
  { id: 'airport', label: 'Kotoka Airport', lat: 5.6052, lng: -0.1668 },
  { id: 'mall', label: 'Accra Mall', lat: 5.6213, lng: -0.1735 },
  { id: 'circle', label: 'Circle', lat: 5.5700, lng: -0.2170 },
  { id: 'osu', label: 'Osu', lat: 5.5560, lng: -0.1820 },
];
const state = {
  selected: ON_MAP.some((p) => p.slug === params.get('p')) ? params.get('p') : ON_MAP[0]?.slug,
  here: savedHere(),
  from: null, // { lat, lng, label, mine }
  mode: 'car',
  routing: false,
  base: 'map',
};
const etas = new Map(); // slug → minutes by car from the visitor

const root = $('#main');
root.innerHTML = `
  <div class="pq-uber__map" id="map"></div>
  <div class="pq-uber__top">
    <a class="round-btn pq-float" href="/homes" aria-label="Back to all properties">${icon('chevron-left')}</a>
    <a class="pq-uber__brand pq-float" href="/homes" aria-label="Propertiq, all properties"><img src="/assets/brand/propertiq-logo.webp" alt="Propertiq"><span>${ON_MAP.length} on the map · Accra</span></a>
    <span class="pq-uber__spacer"></span>
    <div class="pq-styles pq-float" role="group" aria-label="Map style">
      <button type="button" data-style="map" aria-pressed="true">Dark</button><button type="button" data-style="satellite" aria-pressed="false">Satellite</button>
    </div>
  </div>
  <div class="pq-sheet" id="sheet">
    <div class="pq-sheet__bar">
      <span class="pq-sheet__count pq-float"><b>${ON_MAP.length}</b> ${ON_MAP.length === 1 ? 'property' : 'properties'}<span class="pq-phone-only"> · swipe to explore</span></span>
      <button class="pq-sheet__locate pq-float" type="button" id="locate">${icon('compass')} Where am I?</button>
    </div>
    <div class="pq-rides" id="rides">${ON_MAP.map(rideCard).join('')}</div>
    <section class="pq-route pq-float" id="route" hidden aria-live="polite"></section>
  </div>`;

function rideCard(p) {
  const photo = p.photos?.[0];
  const facts = specs(p).filter(([i]) => i !== 'building').map(([, t]) => t).join(' · ');
  return `<article class="pq-ride pq-float" data-slug="${esc(p.slug)}">
    <a class="pq-ride__img" href="${urlFor(p)}" aria-label="Open ${esc(p.title)}">${photo ? `<img src="${esc(photo.thumb || photo.src)}" alt="" loading="lazy" decoding="async">` : `<span class="pq-mono pq-mono--sm"><span>${esc(p.title.charAt(0))}</span></span>`}</a>
    <div class="pq-ride__body">
      <h2 class="pq-ride__title">${esc(p.title)}</h2>
      <p class="pq-ride__meta">${esc(placeLabel(p))}${typeLabel(p) ? ` · ${esc(typeLabel(p))}` : ''}</p>
      ${facts ? `<p class="pq-ride__meta">${esc(facts)}</p>` : ''}
      <p class="pq-ride__price">${esc(priceText(p))}</p>
      <p class="pq-ride__eta" data-eta="${esc(p.slug)}"></p>
      <div class="pq-ride__actions">
        <button class="btn" type="button" data-go="${esc(p.slug)}">${icon('compass')} Get directions</button>
        <a class="btn btn--ghost" href="${urlFor(p)}">View</a>
      </div>
    </div>
  </article>`;
}

// ---------------------------------------------------------------------------- Map
let api;
const pins = new Map();
let meMarker;
let destMarker;

async function start() {
  try {
    const first = ON_MAP.find((p) => p.slug === state.selected) || ON_MAP[0];
    api = await createMap($('#map'), {
      center: first ? first.location : { lat: 5.6, lng: -0.18 },
      zoom: 12.4,
      base: 'map',
      onStyle: (m) => { addRouteLayers(m); if (lastRoute) drawRoute(lastRoute, { animate: false }); },
    });
    for (const p of ON_MAP) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'pq-pin';
      el.setAttribute('aria-label', `${p.title}, ${priceText(p)}`);
      el.innerHTML = `<span>${esc(priceText(p, { short: true }).replace('Price on request', 'On request'))}</span>`;
      el.addEventListener('click', (e) => { e.stopPropagation(); select(p.slug, { scroll: true }); });
      pins.set(p.slug, new api.ml.Marker({ element: el, anchor: 'bottom' }).setLngLat([p.location.lng, p.location.lat]).addTo(api.map));
    }
    if (state.here) showMe(state.here);
    api.map.once('load', () => {
      fitAll();
      select(state.selected, { scroll: true, fly: false });
      if (params.get('directions') === '1' && state.selected) openRoute(state.selected);
    });
  } catch (err) {
    $('#map').innerHTML = `<p class="pq-map__error">${esc(err.message)}</p>`;
  }
}

const wide = () => matchMedia('(min-width: 900px)').matches;
// Room for the floating panels, so a route or a pin never ends up hidden behind them.
const padding = () => {
  if (wide()) return { top: 90, bottom: 60, left: 440, right: 70 };
  const sheet = $('#sheet');
  const covered = sheet ? sheet.getBoundingClientRect().height : 250;
  return { top: 80, bottom: Math.min(covered + 30, window.innerHeight - 200), left: 40, right: 40 };
};

function fitAll() {
  if (!api || !ON_MAP.length) return;
  const b = new api.ml.LngLatBounds();
  ON_MAP.forEach((p) => b.extend([p.location.lng, p.location.lat]));
  if (state.here && distanceKm(state.here, ON_MAP[0].location) < 60) b.extend([state.here.lng, state.here.lat]);
  api.map.fitBounds(b, { padding: padding(), maxZoom: 13.4, duration: 0 });
}

function select(slug, { scroll = false, fly = true } = {}) {
  if (!slug) return;
  state.selected = slug;
  pins.forEach((m, s) => m.getElement().classList.toggle('is-on', s === slug));
  $$('.pq-ride').forEach((c) => c.classList.toggle('is-on', c.dataset.slug === slug));
  if (scroll) $(`.pq-ride[data-slug="${CSS.escape(slug)}"]`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest', inline: 'center' });
  const p = ON_MAP.find((x) => x.slug === slug);
  if (fly && api && p && !state.routing) api.map.easeTo({ center: [p.location.lng, p.location.lat], zoom: Math.max(api.map.getZoom(), 12.8), padding: padding(), duration: 700 });
  const url = new URL(location.href);
  url.searchParams.set('p', slug);
  if (!state.routing) url.searchParams.delete('directions');
  history.replaceState(null, '', url);
}

function showMe(here) {
  if (!api) return;
  const el = document.createElement('div');
  el.className = 'pq-me';
  el.setAttribute('aria-label', 'You are here');
  meMarker?.remove();
  meMarker = new api.ml.Marker({ element: el }).setLngLat([here.lng, here.lat]).addTo(api.map);
}

// ------------------------------------------------------------------- Route drawing
const GOLD = '#d8c29a';
let lastRoute = null;
let traceRaf = 0;
let cometRaf = 0;

function addRouteLayers(m) {
  const empty = { type: 'FeatureCollection', features: [] };
  if (!m.getSource('route')) m.addSource('route', { type: 'geojson', data: empty, lineMetrics: true });
  if (!m.getSource('comet')) m.addSource('comet', { type: 'geojson', data: empty });
  if (!m.getLayer('route-glow')) m.addLayer({ id: 'route-glow', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': GOLD, 'line-width': 16, 'line-blur': 10, 'line-opacity': 0.35 } });
  if (!m.getLayer('route-casing')) m.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#0a0a0a', 'line-width': 9, 'line-opacity': 0.75 } });
  if (!m.getLayer('route-line')) m.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-width': 5, 'line-gradient': traceGradient(1) } });
  if (!m.getLayer('comet-glow')) m.addLayer({ id: 'comet-glow', type: 'circle', source: 'comet', paint: { 'circle-radius': 13, 'circle-color': '#fff6e2', 'circle-blur': 1, 'circle-opacity': 0.75 } });
  if (!m.getLayer('comet')) m.addLayer({ id: 'comet', type: 'circle', source: 'comet', paint: { 'circle-radius': 4.5, 'circle-color': '#ffffff' } });
}
// The line fades from the visitor's blue into gold, and is revealed up to `t` (0…1).
function traceGradient(t) {
  const end = Math.max(0.0001, Math.min(1, t));
  if (end >= 1) return ['interpolate', ['linear'], ['line-progress'], 0, '#7fb6ff', 0.25, GOLD, 1, GOLD];
  return ['step', ['line-progress'], ['interpolate', ['linear'], ['line-progress'], 0, '#7fb6ff', 0.25, GOLD, 1, GOLD], end, 'rgba(0,0,0,0)'];
}

function drawRoute(route, { animate = true } = {}) {
  lastRoute = route;
  const m = api.map;
  cancelAnimationFrame(traceRaf);
  cancelAnimationFrame(cometRaf);
  if (!m.getSource('route') || !m.getLayer('route-line')) return; // drawn again once the style has loaded
  m.getSource('route').setData({ type: 'Feature', geometry: route.geometry, properties: {} });
  m.setPaintProperty('route-line', 'line-dasharray', state.mode === 'walk' ? [0.1, 1.8] : null);
  const coords = route.geometry.coordinates;
  // Trace: the line draws itself from the start to the door.
  const t0 = performance.now();
  const dur = animate ? 1400 : 0;
  const trace = (now) => {
    const t = dur ? Math.min(1, (now - t0) / dur) : 1;
    const eased = 1 - (1 - t) ** 3;
    // While the map style reloads (Dark ↔ Satellite) the layers are briefly gone: skip that frame.
    if (!m.getLayer('route-line')) { traceRaf = requestAnimationFrame(trace); return; }
    m.setPaintProperty('route-line', 'line-gradient', traceGradient(eased));
    const head = pointAt(coords, eased);
    m.getSource('comet')?.setData({ type: 'Feature', geometry: { type: 'Point', coordinates: head }, properties: {} });
    if (t < 1) traceRaf = requestAnimationFrame(trace); else runComet(coords);
  };
  traceRaf = requestAnimationFrame(trace);
}
// After drawing, a light keeps travelling along the route, like a car on its way.
function runComet(coords) {
  const t0 = performance.now();
  const loop = (now) => {
    const t = ((now - t0) / 4200) % 1;
    api.map.getSource('comet')?.setData({ type: 'Feature', geometry: { type: 'Point', coordinates: pointAt(coords, t) }, properties: {} });
    cometRaf = requestAnimationFrame(loop);
  };
  if (!matchMedia('(prefers-reduced-motion: reduce)').matches) cometRaf = requestAnimationFrame(loop);
}
// The point a fraction `f` of the way along a line.
function pointAt(coords, f) {
  if (coords.length < 2) return coords[0];
  const seg = [];
  let total = 0;
  for (let i = 1; i < coords.length; i++) {
    const d = Math.hypot(coords[i][0] - coords[i - 1][0], coords[i][1] - coords[i - 1][1]);
    seg.push(d);
    total += d;
  }
  let target = f * total;
  for (let i = 0; i < seg.length; i++) {
    if (target <= seg[i]) {
      const r = seg[i] ? target / seg[i] : 0;
      return [coords[i][0] + (coords[i + 1][0] - coords[i][0]) * r, coords[i][1] + (coords[i + 1][1] - coords[i][1]) * r];
    }
    target -= seg[i];
  }
  return coords[coords.length - 1];
}
function clearRoute() {
  cancelAnimationFrame(traceRaf);
  cancelAnimationFrame(cometRaf);
  lastRoute = null;
  const empty = { type: 'FeatureCollection', features: [] };
  api?.map.getSource('route')?.setData(empty);
  api?.map.getSource('comet')?.setData(empty);
  destMarker?.remove();
  pins.forEach((m) => { m.getElement().style.visibility = ''; });
  if (api?.map.getLayer('area-fill')) { api.map.removeLayer('area-fill'); api.map.removeLayer('area-line'); api.map.removeSource('area'); }
}

// ------------------------------------------------------------------------ Routing
const cache = new Map();
async function fetchRoute(from, to, mode, { overview = true } = {}) {
  const key = `${mode}|${from.lat.toFixed(4)},${from.lng.toFixed(4)}|${to.lat},${to.lng}|${overview}`;
  if (cache.has(key)) return cache.get(key);
  const path = `${from.lng},${from.lat};${to.lng},${to.lat}?overview=${overview ? 'full' : 'false'}&geometries=geojson`;
  const urls = mode === 'walk'
    ? [`https://routing.openstreetmap.de/routed-foot/route/v1/driving/${path}`]
    : [`https://routing.openstreetmap.de/routed-car/route/v1/driving/${path}`, `https://router.project-osrm.org/route/v1/driving/${path}`];
  let lastErr;
  for (const url of urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
      const d = await res.json();
      if (d.code !== 'Ok' || !d.routes?.length) throw new Error('No road route between these places.');
      const r = { duration: d.routes[0].duration, distance: d.routes[0].distance, geometry: d.routes[0].geometry };
      cache.set(key, r);
      return r;
    } catch (err) { lastErr = err; }
  }
  throw lastErr || new Error('Directions are not available right now.');
}
const minutes = (s) => Math.max(1, Math.round(s / 60));
const timeText = (s) => { const m = minutes(s); return m < 60 ? { big: String(m), unit: 'min' } : { big: `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}`, unit: '' }; };
const kmText = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(m < 10000 ? 1 : 0)} km`);
const arrival = (s) => new Intl.DateTimeFormat('en-GB', { hour: '2-digit', minute: '2-digit' }).format(new Date(Date.now() + s * 1000));
const gmaps = (p, from, mode) => `https://www.google.com/maps/dir/?api=1${from ? `&origin=${from.lat},${from.lng}` : ''}&destination=${p.location.lat},${p.location.lng}&travelmode=${mode === 'walk' ? 'walking' : 'driving'}`;

// Drive times on every card, once we know where the visitor is.
async function fillEtas() {
  if (!state.here) return;
  for (const p of ON_MAP) {
    const el = $(`[data-eta="${CSS.escape(p.slug)}"]`);
    if (!el) continue;
    el.innerHTML = `${icon('compass')} ${esc(distanceText(distanceKm(state.here, p.location)))}`;
    try {
      const r = await fetchRoute(state.here, p.location, 'car', { overview: false });
      etas.set(p.slug, r.duration);
      el.innerHTML = `${icon('compass')} ~${minutes(r.duration)} min drive · ${esc(kmText(r.distance))}`;
    } catch { /* keep the straight-line distance */ }
  }
}

// ---------------------------------------------------------------- Directions panel
function openRoute(slug) {
  const p = ON_MAP.find((x) => x.slug === slug);
  if (!p) return;
  select(slug, { fly: false });
  state.routing = true;
  $('#sheet').classList.add('is-routing');
  const url = new URL(location.href);
  url.searchParams.set('directions', '1');
  history.replaceState(null, '', url);
  if (!state.from) state.from = state.here ? { ...state.here, label: 'Your location', mine: true } : null;
  renderRoute(p);
  if (state.from) route(p); else useMyLocation(p);
}

function renderRoute(p, r = null, msg = '') {
  const photo = p.photos?.[0];
  const t = r ? timeText(r.duration) : null;
  const box = $('#route');
  box.hidden = false;
  box.innerHTML = `
    <div class="pq-route__head">
      ${photo ? `<img src="${esc(photo.thumb || photo.src)}" alt="">` : `<span class="pq-mono pq-mono--sm"><span>${esc(p.title.charAt(0))}</span></span>`}
      <div class="pq-route__to"><small>Directions to</small><strong>${esc(p.title)}</strong></div>
      <button class="round-btn pq-route__close" type="button" data-close-route aria-label="Close directions">${icon('close')}</button>
    </div>
    <div class="pq-route__eta${r ? '' : ' is-loading'}">
      <div class="pq-route__time"><strong>${r ? esc(t.big) : '–'}</strong><span>${r ? esc(t.unit) : state.from ? 'Finding the best route…' : 'Choose where you start'}</span></div>
      <div class="pq-route__dist">${r ? `<b>${esc(kmText(r.distance))}</b><span>Arrive about ${esc(arrival(r.duration))}</span>` : ''}</div>
    </div>
    <div class="pq-route__modes" role="group" aria-label="Travel by">
      <button type="button" data-mode="car" aria-pressed="${state.mode === 'car'}">${icon('car')} Drive</button>
      <button type="button" data-mode="walk" aria-pressed="${state.mode === 'walk'}">${icon('users')} Walk</button>
    </div>
    <div class="pq-route__from">
      <p class="pq-route__from-line"><i></i>From <strong>${esc(state.from?.label || '…')}</strong></p>
      <div class="pq-route__starts">
        <button type="button" data-start="me" aria-pressed="${Boolean(state.from?.mine)}">${icon('compass')} My location</button>
        ${START_POINTS.map((s) => `<button type="button" data-start="${s.id}" aria-pressed="${state.from?.id === s.id}">${esc(s.label)}</button>`).join('')}
      </div>
    </div>
    <p class="pq-route__msg">${esc(msg)}</p>
    <div class="pq-route__go">
      <a class="btn btn--lg" href="${esc(gmaps(p, state.from, state.mode))}" target="_blank" rel="noopener">${icon('arrow-up-right')} Start in Google Maps</a>
      <a class="btn btn--lg btn--ghost" href="${urlFor(p)}" aria-label="Open ${esc(p.title)}">${icon('home')}</a>
    </div>
    <p class="pq-route__note">${state.mode === 'car' ? 'Drive times are without traffic. Allow extra time at rush hour.' : 'Walking times are estimates.'} The pin marks the neighbourhood; the exact address comes with your viewing.</p>`;
}

async function route(p) {
  if (!state.from) return;
  renderRoute(p);
  try {
    const r = await fetchRoute(state.from, p.location, state.mode);
    if (state.selected !== p.slug || !state.routing) return;
    renderRoute(p, r);
    showDest(p);
    drawRoute(r);
    const b = new api.ml.LngLatBounds();
    r.geometry.coordinates.forEach((c) => b.extend(c));
    api.map.fitBounds(b, { padding: padding(), maxZoom: 15.5, duration: 900 });
  } catch (err) {
    renderRoute(p, null, state.from?.mine && distanceKm(state.from, p.location) > 80
      ? 'You seem to be far from Accra. Pick a starting point in Accra instead.'
      : `${err.message} Try another starting point.`);
  }
}

function showDest(p) {
  destMarker?.remove();
  const el = document.createElement('div');
  el.className = 'pq-dest';
  el.innerHTML = icon('home');
  destMarker = new api.ml.Marker({ element: el, anchor: 'bottom' }).setLngLat([p.location.lng, p.location.lat]).addTo(api.map);
  pins.forEach((m, s) => { m.getElement().style.visibility = s === p.slug ? 'hidden' : ''; });
  if (!api.map.getSource('area')) addAreaCircle(api.map, p.location, 450);
}

async function useMyLocation(p) {
  renderRoute(p, null, '');
  $('#route .pq-route__time span').textContent = 'Finding where you are…';
  try {
    state.here = await locateMe();
    state.from = { ...state.here, label: 'Your location', mine: true };
    showMe(state.here);
    fillEtas();
    route(p);
  } catch (err) {
    state.from = null;
    renderRoute(p, null, `${err.message} Or start from one of these places:`);
  }
}

function closeRoute() {
  state.routing = false;
  $('#sheet').classList.remove('is-routing');
  $('#route').hidden = true;
  clearRoute();
  select(state.selected, { scroll: true });
}

// ------------------------------------------------------------------------- Events
root.addEventListener('click', (e) => {
  const go = e.target.closest('[data-go]');
  if (go) { openRoute(go.dataset.go); return; }
  if (e.target.closest('[data-close-route]')) { closeRoute(); return; }
  const p = ON_MAP.find((x) => x.slug === state.selected);
  const mode = e.target.closest('[data-mode]');
  if (mode && p) { state.mode = mode.dataset.mode; if (state.from) route(p); else renderRoute(p); return; }
  const startBtn = e.target.closest('[data-start]');
  if (startBtn && p) {
    if (startBtn.dataset.start === 'me') { useMyLocation(p); return; }
    const s = START_POINTS.find((x) => x.id === startBtn.dataset.start);
    state.from = { ...s, mine: false };
    route(p);
    return;
  }
  const style = e.target.closest('[data-style]');
  if (style && api) {
    $$('[data-style]').forEach((b) => b.setAttribute('aria-pressed', String(b === style)));
    api.setBase(style.dataset.style === 'satellite' ? 'hybrid' : 'map');
    return;
  }
  const card = e.target.closest('.pq-ride');
  if (card && !e.target.closest('a, button')) select(card.dataset.slug);
});
$('#locate').addEventListener('click', async () => {
  try {
    state.here = await locateMe();
    showMe(state.here);
    api?.map.flyTo({ center: [state.here.lng, state.here.lat], zoom: 13, padding: padding() });
    fillEtas();
  } catch (err) { toast(err.message); }
});
// Swiping the cards moves the map to the property in the middle (phones).
const rides = $('#rides');
let swipeT;
rides.addEventListener('scroll', () => {
  if (wide() || state.routing) return;
  clearTimeout(swipeT);
  swipeT = setTimeout(() => {
    const mid = rides.scrollLeft + rides.clientWidth / 2;
    let best = null;
    let bestD = Infinity;
    $$('.pq-ride', rides).forEach((c) => { const d = Math.abs(c.offsetLeft + c.offsetWidth / 2 - mid); if (d < bestD) { bestD = d; best = c; } });
    if (best && best.dataset.slug !== state.selected) select(best.dataset.slug);
  }, 120);
}, { passive: true });

start();
fillEtas();
