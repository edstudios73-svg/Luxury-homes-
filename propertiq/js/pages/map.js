// Map, in the style of a ride app: a full-screen dark map with price pins, property cards you swipe
// through at the bottom, and "Get directions": the road route from where you are, drawn on the map,
// with the time, distance and arrival time, by car or on foot. "Start" turns the page into live
// navigation with turn-by-turn instructions, so visitors never have to leave for another app.
import {
  $, $$, PROPERTIES, distanceKm, distanceText, esc, hasPlace, icon, placeLabel, priceText, savedHere,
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
    <button class="pq-live-badge pq-float" type="button" id="live-badge" hidden aria-label="Turn off live location"><i></i>Live</button>
    <div class="pq-styles pq-float" role="group" aria-label="Map style">
      <button type="button" data-style="map" aria-pressed="true">Dark</button><button type="button" data-style="satellite" aria-pressed="false">Satellite</button>
    </div>
  </div>
  <div class="pq-sheet" id="sheet">
    <div class="pq-sheet__bar">
      <span class="pq-sheet__count pq-float"><b>${ON_MAP.length}</b> ${ON_MAP.length === 1 ? 'property' : 'properties'}<span class="pq-phone-only"> · swipe to explore</span></span>
      <button class="pq-sheet__locate pq-float" type="button" id="locate">${icon('compass')} Live location</button>
    </div>
    <div class="pq-rides" id="rides">${ON_MAP.map(rideCard).join('')}</div>
    <section class="pq-route pq-float" id="route" hidden aria-live="polite"></section>
  </div>
  <div class="pq-ctrls" id="ctrls" aria-label="Map controls">
    <div class="pq-ctrls__zoom pq-float"><button type="button" data-zoom="1" aria-label="Zoom in">${icon('plus')}</button><button type="button" data-zoom="-1" aria-label="Zoom out">${icon('minus')}</button></div>
    <button class="pq-ctrls__me pq-float" type="button" id="live-btn" aria-label="Show my live location" aria-pressed="false"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.5 3.5 3.8 10.3c-.8.3-.7 1.5.1 1.7l6.6 1.5 1.5 6.6c.2.8 1.4.9 1.7.1z" fill="currentColor"/></svg></button>
  </div>
  <div class="pq-navtop pq-float" id="navtop" hidden aria-live="polite"></div>
  <div class="pq-navbar pq-float" id="navbar" hidden></div>`;

// The pin shows the price, or a short name when the price is on request.
function pinLabel(p) {
  if (p.price?.amount) return priceText(p, { short: true });
  const name = p.title.replace(/^The /, '').replace(/,.*$/, '');
  return name.length > 16 ? `${name.slice(0, 15)}…` : name;
}

function rideCard(p) {
  const photo = p.photos?.[0];
  const facts = specs(p).filter(([i]) => i !== 'building').map(([, t]) => t).join(' · ');
  return `<article class="pq-ride pq-float" data-slug="${esc(p.slug)}">
    <a class="pq-ride__img" href="${urlFor(p)}" aria-label="Open ${esc(p.title)}">${photo ? `<img src="${esc(photo.thumb || photo.src)}" alt="" loading="lazy" decoding="async">` : `<span class="pq-mono pq-mono--sm"><span>${esc(p.title.charAt(0))}</span></span>`}</a>
    <div class="pq-ride__body">
      <h2 class="pq-ride__title">${esc(p.title)}</h2>
      <p class="pq-ride__meta">${esc(placeLabel(p))}${typeLabel(p) ? ` · ${esc(typeLabel(p))}` : ''}</p>
      ${facts ? `<p class="pq-ride__meta">${esc(facts)}</p>` : ''}
      <p class="pq-ride__price">${esc(priceText(p))}${p.demo ? ' <span class="pq-chip pq-chip--demo pq-chip--xs">Demo</span>' : ''}</p>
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
      center: { lat: 5.62, lng: -0.19 },
      zoom: 9.6,
      base: 'map',
      onStyle: (m) => { addRouteLayers(m); if (lastRoute) drawRoute(lastRoute, { animate: false }); },
    });
    for (const p of ON_MAP) {
      const el = document.createElement('button');
      el.type = 'button';
      el.className = 'pq-pin';
      el.setAttribute('aria-label', `${p.title}, ${priceText(p)}`);
      const thumb = p.photos?.[0]?.thumb || p.photos?.[0]?.src;
      el.innerHTML = `<span class="pq-pin__in" style="animation-delay:${(ON_MAP.indexOf(p) * 0.14 + 0.5).toFixed(2)}s">${thumb ? `<img src="${esc(thumb)}" alt="">` : ''}${esc(pinLabel(p))}</span>`;
      el.addEventListener('click', (e) => { e.stopPropagation(); select(p.slug, { scroll: true }); });
      pins.set(p.slug, new api.ml.Marker({ element: el, anchor: 'bottom' }).setLngLat([p.location.lng, p.location.lat]).addTo(api.map));
    }
    if (state.here) showMe(state.here);
    void first;
    const compact = () => $('#map').classList.toggle('is-far', api.map.getZoom() < 13.6);
    api.map.on('zoom', compact);
    api.map.once('load', () => {
      compact();
      fitAll({ duration: params.get('directions') === '1' ? 0 : 2200 });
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

function fitAll({ duration = 0 } = {}) {
  if (!api || !ON_MAP.length) return;
  const b = new api.ml.LngLatBounds();
  ON_MAP.forEach((p) => b.extend([p.location.lng, p.location.lat]));
  if (state.here && distanceKm(state.here, ON_MAP[0].location) < 60) b.extend([state.here.lng, state.here.lat]);
  api.map.fitBounds(b, { padding: padding(), maxZoom: 13.4, duration, essential: true });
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

function showMe(here, { accuracy = null, heading = null } = {}) {
  if (!api) return;
  if (!meMarker) {
    const el = document.createElement('div');
    el.className = 'pq-me';
    el.setAttribute('aria-label', 'You are here');
    el.innerHTML = '<i class="pq-me__cone"></i><b class="pq-me__dot"></b>';
    meMarker = new api.ml.Marker({ element: el }).setLngLat([here.lng, here.lat]).addTo(api.map);
  } else glide(meMarker, here);
  const cone = meMarker.getElement().querySelector('.pq-me__cone');
  if (heading != null && !Number.isNaN(heading)) { cone.style.transform = `rotate(${heading}deg)`; cone.classList.add('is-on'); }
  if (accuracy != null) setAccuracy(here, accuracy);
}
// Moves a marker smoothly instead of jumping.
function glide(marker, to, ms = 800) {
  const from = marker.getLngLat();
  const t0 = performance.now();
  cancelAnimationFrame(marker._glide);
  const step = (now) => {
    const k = Math.min(1, (now - t0) / ms);
    const e = 1 - (1 - k) ** 3;
    marker.setLngLat([from.lng + (to.lng - from.lng) * e, from.lat + (to.lat - from.lat) * e]);
    if (k < 1) marker._glide = requestAnimationFrame(step);
  };
  marker._glide = requestAnimationFrame(step);
}
// A soft blue circle showing how precise the location is.
let lastAccuracy = null;
function setAccuracy(here, metresR) {
  lastAccuracy = { here, metresR };
  const m = api?.map;
  if (!m?.getSource('acc')) return;
  const r = Math.max(8, Math.min(metresR, 400));
  const pts = [];
  for (let k = 0; k <= 48; k++) {
    const a = (k / 48) * 2 * Math.PI;
    pts.push([here.lng + (r / (111320 * Math.cos((here.lat * Math.PI) / 180))) * Math.cos(a), here.lat + (r / 110540) * Math.sin(a)]);
  }
  m.getSource('acc').setData({ type: 'Feature', geometry: { type: 'Polygon', coordinates: [pts] }, properties: {} });
}

// ------------------------------------------------------------------- Live location
// Like a ride app: one tap shows the blue dot moving with you and the map following it. Moving the
// map stops the following; tapping the button again brings you back. "Live" at the top turns it off.
const live = { watch: null, follow: true };
async function startLive() {
  const here = await getMyLocation();
  if (!here) { toast('Location is not allowed. Tap again and choose Allow.'); return; }
  state.here = here;
  showMe(here);
  fillEtas();
  live.follow = true;
  api?.map.flyTo({ center: [here.lng, here.lat], zoom: Math.max(api.map.getZoom(), 14.5), duration: 1400, padding: padding() });
  if (live.watch == null) {
    live.watch = navigator.geolocation.watchPosition((pos) => {
      const h = { lat: pos.coords.latitude, lng: pos.coords.longitude };
      state.here = h;
      showMe(h, { accuracy: pos.coords.accuracy, heading: pos.coords.heading });
      if (live.follow && !nav.on && !state.routing) api?.map.easeTo({ center: [h.lng, h.lat], duration: 800, padding: padding() });
    }, () => {}, { enableHighAccuracy: true, maximumAge: 3000, timeout: 20000 });
  }
  setLiveUi(true);
}
function stopLive() {
  if (live.watch != null) navigator.geolocation.clearWatch(live.watch);
  live.watch = null;
  setLiveUi(false);
}
function setLiveUi(on) {
  $('#live-badge').hidden = !on;
  $('#live-btn').setAttribute('aria-pressed', String(on));
  $('#live-btn').classList.toggle('is-follow', on && live.follow);
  $('#locate').innerHTML = `${icon('compass')} ${on ? 'Live location on' : 'Live location'}`;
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
  if (!m.getSource('acc')) m.addSource('acc', { type: 'geojson', data: empty });
  if (!m.getLayer('acc-fill')) m.addLayer({ id: 'acc-fill', type: 'fill', source: 'acc', paint: { 'fill-color': '#4c9bff', 'fill-opacity': 0.12 } });
  if (!m.getLayer('acc-line')) m.addLayer({ id: 'acc-line', type: 'line', source: 'acc', paint: { 'line-color': '#4c9bff', 'line-opacity': 0.4, 'line-width': 1 } });
  if (lastAccuracy) setTimeout(() => setAccuracy(lastAccuracy.here, lastAccuracy.metresR));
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
  const path = `${from.lng},${from.lat};${to.lng},${to.lat}?overview=${overview ? 'full' : 'false'}&geometries=geojson${overview ? '&steps=true' : ''}`;
  const urls = mode === 'walk'
    ? [`https://routing.openstreetmap.de/routed-foot/route/v1/driving/${path}`]
    : [`https://routing.openstreetmap.de/routed-car/route/v1/driving/${path}`, `https://router.project-osrm.org/route/v1/driving/${path}`];
  let lastErr;
  for (const url of urls) {
    try {
      const res = await fetch(url, { signal: AbortSignal.timeout(12000) });
      const d = await res.json();
      if (d.code !== 'Ok' || !d.routes?.length) throw new Error('No road route between these places.');
      const leg = d.routes[0].legs?.[0];
      const r = { duration: d.routes[0].duration, distance: d.routes[0].distance, geometry: d.routes[0].geometry, steps: leg?.steps || [] };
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
  if (state.from) route(p); else useMyLocation(p, { fromTap: false });
}

function renderRoute(p, r = null, msg = '') {
  const photo = p.photos?.[0];
  const t = r ? timeText(r.duration) : null;
  const box = $('#route');
  box.hidden = false;
  box.classList.toggle('is-min', Boolean(state.routeMin));
  box.innerHTML = `
    <button class="pq-route__grab" type="button" data-toggle-route aria-label="${state.routeMin ? 'Open directions' : 'Shrink directions'}"><i></i></button>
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
    <div id="loc-help"></div>
    <div class="pq-route__go">
      <button class="btn btn--lg" type="button" data-start-nav ${r ? '' : 'disabled'}>${icon('arrow-up-right')} Start</button>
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
    fitRoute(r);
  } catch (err) {
    renderRoute(p, null, state.from?.mine && distanceKm(state.from, p.location) > 80
      ? 'You seem to be far from Accra. Pick a starting point in Accra instead.'
      : `${err.message} Try another starting point.`);
  }
}

function fitRoute(r = lastRoute, duration = 900) {
  if (!r || !api) return;
  const b = new api.ml.LngLatBounds();
  r.geometry.coordinates.forEach((c) => b.extend(c));
  api.map.fitBounds(b, { padding: padding(), maxZoom: 15.5, duration });
}
function toggleRoutePanel(min = !state.routeMin) {
  state.routeMin = min;
  const box = $('#route');
  box.classList.toggle('is-min', min);
  box.querySelector('[data-toggle-route]')?.setAttribute('aria-label', min ? 'Open directions' : 'Shrink directions');
  setTimeout(() => fitRoute(lastRoute, 600), 320);
}

function showDest(p) {
  destMarker?.remove();
  const el = document.createElement('div');
  el.className = 'pq-dest';
  const photo = p.photos?.[0]?.thumb || p.photos?.[0]?.src;
  el.innerHTML = `<span class="pq-dest__in"><span class="pq-dest__ring"></span><span class="pq-dest__pic">${photo ? `<img src="${esc(photo)}" alt="">` : `<b>${esc(p.title.charAt(0))}</b>`}</span></span>`;
  el.setAttribute('aria-label', p.title);
  destMarker = new api.ml.Marker({ element: el, anchor: 'bottom' }).setLngLat([p.location.lng, p.location.lat]).addTo(api.map);
  pins.forEach((m, s2) => { m.getElement().style.visibility = s2 === p.slug ? 'hidden' : ''; });
  if (!api.map.getSource('area')) addAreaCircle(api.map, p.location, 450);
}

// ------------------------------------------------------------------ Location access
// Browsers show their own "Allow location?" prompt the first time. Once someone has blocked it, the
// browser will not ask again, so we explain how to turn it back on for their phone.
async function permission() {
  try { return (await navigator.permissions.query({ name: 'geolocation' })).state; } catch { return 'prompt'; }
}
function device() {
  const ua = navigator.userAgent;
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios';
  if (/Android/i.test(ua)) return 'android';
  return 'desktop';
}
function locationHelp(kind) {
  const box = $('#loc-help');
  if (!box) return;
  if (!kind) { box.innerHTML = ''; return; }
  if (kind === 'off') {
    box.innerHTML = `<div class="pq-lochelp"><p class="pq-lochelp__title">${icon('compass')} Start from where you are</p>
      <p class="pq-lochelp__text">Tap below and choose <b>Allow</b> when your phone asks. We use your location only to guide you; it is never saved.</p>
      <button class="btn btn--block" type="button" data-allow-location>${icon('compass')} Turn on location</button></div>`;
    return;
  }
  const steps = {
    ios: ['Open <b>Settings</b> → <b>Privacy &amp; Security</b> → <b>Location Services</b> and turn it on.', 'In that list, open your browser (for example <b>Safari Websites</b>) and choose <b>Ask</b> or <b>While Using the App</b>.'],
    android: ['Turn on <b>Location</b> from the quick settings at the top of the screen.', 'Tap the <b>lock icon</b> next to the address → <b>Permissions</b> → <b>Location</b> → <b>Allow</b>.'],
    desktop: ['Click the <b>lock icon</b> at the left of the address bar.', 'Set <b>Location</b> to <b>Allow</b>.'],
  }[device()];
  box.innerHTML = `<div class="pq-lochelp is-blocked">
      <p class="pq-lochelp__title">${icon('compass')} ${kind === 'blocked' ? 'Location wasn\'t allowed' : 'We couldn\'t find you just now'}</p>
      <p class="pq-lochelp__text">${kind === 'blocked' ? 'Tap <b>Try again</b> and choose <b>Allow</b> when your phone asks.' : 'Make sure location (GPS) is on, then tap <b>Try again</b>.'}</p>
      <button class="btn btn--block" type="button" data-allow-location>${icon('refresh')} Try again</button>
      ${kind === 'blocked' ? `<details class="pq-lochelp__more"><summary>Still not working?</summary>
        <p class="pq-lochelp__text">If your phone doesn't ask, location is switched off for your browser:</p>
        <ol class="pq-lochelp__steps">${steps.map((t) => `<li>${t}</li>`).join('')}</ol></details>` : ''}
      <p class="pq-lochelp__text">Or start from one of the places above.</p></div>`;
}
/** Asks for the visitor's position (the browser shows its prompt). Resolves to {lat,lng} or null. */
async function getMyLocation() {
  if (!('geolocation' in navigator)) { locationHelp('unavailable'); return null; }
  return new Promise((resolve) => {
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const here = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        try { sessionStorage.setItem('piq-here', JSON.stringify(here)); } catch { /* private mode */ }
        locationHelp(null);
        resolve(here);
      },
      (err) => { locationHelp(err.code === 1 ? 'blocked' : 'unavailable'); resolve(null); },
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 30000 },
    );
  });
}

async function useMyLocation(p, { fromTap = true } = {}) {
  state.from = null;
  renderRoute(p);
  // Opened from a link (no tap yet): phones only show the "Allow location?" pop-up after a tap, so
  // offer one button. Once location is already allowed, go straight ahead.
  if (!fromTap && (await permission()) !== 'granted') {
    locationHelp('off');
    $('#route .pq-route__time span').textContent = 'Turn on location to begin';
    return false;
  }
  $('#route .pq-route__time span').textContent = 'Allow location when your phone asks…';
  const here = await getMyLocation();
  if (!here) { $('#route .pq-route__time span').textContent = 'Location not allowed yet'; return false; }
  state.here = here;
  state.from = { ...here, label: 'Your location', mine: true };
  showMe(here);
  fillEtas();
  await route(p);
  return true;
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
  if (e.target.closest('[data-toggle-route]')) { toggleRoutePanel(); return; }
  if (e.target.closest('[data-allow-location]')) { const q = ON_MAP.find((x) => x.slug === state.selected); if (q) useMyLocation(q); return; }
  if (e.target.closest('[data-start-nav]')) { startNav(); return; }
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
$('#locate').addEventListener('click', () => (live.watch == null ? startLive() : stopLive()));
$('#live-badge').addEventListener('click', stopLive);
$('#live-btn').addEventListener('click', () => {
  if (live.watch == null) { startLive(); return; }
  // Already live: bring the map back to you (and keep following).
  live.follow = true;
  setLiveUi(true);
  if (nav.on) { nav.follow = true; if (nav.at) onPosition({ coords: { latitude: nav.at.lat, longitude: nav.at.lng, heading: null, speed: 0 } }); return; }
  if (state.here) api?.map.flyTo({ center: [state.here.lng, state.here.lat], zoom: Math.max(api.map.getZoom(), 15), duration: 900, padding: padding() });
});
// Zoom in and out, also while navigating (the chosen zoom is kept).
$('#ctrls').addEventListener('click', (e) => {
  const z = e.target.closest('[data-zoom]');
  if (!z || !api) return;
  const target = Math.max(3, Math.min(19, api.map.getZoom() + Number(z.dataset.zoom)));
  if (nav.on) nav.zoom = target;
  api.map.easeTo({ zoom: target, duration: 350 });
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

// ------------------------------------------------------------------- Live navigation
// "Start" follows the visitor as they move: the map turns with them, the part of the route already
// travelled fades, the next turn is shown at the top, and the time left at the bottom. Going off the
// route finds a new one. Everything stays on this page.
const nav = { on: false, watch: null, p: null, route: null, cum: [], total: 0, stepAt: [], follow: true, off: 0, lastReroute: 0, wake: null, arrived: false, at: null };
const metres = (a, b) => distanceKm({ lat: a[1], lng: a[0] }, { lat: b[1], lng: b[0] }) * 1000;

function prepare(r) {
  const c = r.geometry.coordinates;
  nav.route = r;
  nav.cum = [0];
  for (let i = 1; i < c.length; i++) nav.cum.push(nav.cum[i - 1] + metres(c[i - 1], c[i]));
  nav.total = nav.cum[nav.cum.length - 1] || 1;
  let acc = 0;
  nav.stepAt = (r.steps || []).map((st) => { const at = acc; acc += st.distance; return at; });
}
// Where the visitor is along the route: distance from it, and how far along it they are.
function project(pos) {
  const c = nav.route.geometry.coordinates;
  const kx = 111320 * Math.cos((pos.lat * Math.PI) / 180);
  const ky = 110540;
  let best = { d: Infinity, along: 0 };
  for (let i = 0; i < c.length - 1; i++) {
    const ax = (c[i][0] - pos.lng) * kx; const ay = (c[i][1] - pos.lat) * ky;
    const bx = (c[i + 1][0] - pos.lng) * kx; const by = (c[i + 1][1] - pos.lat) * ky;
    const dx = bx - ax; const dy = by - ay;
    const len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    const d = Math.hypot(ax + t * dx, ay + t * dy);
    if (d < best.d) best = { d, along: nav.cum[i] + t * (nav.cum[i + 1] - nav.cum[i]) };
  }
  return best;
}
function pointAlong(m) {
  const c = nav.route.geometry.coordinates;
  for (let i = 1; i < c.length; i++) if (nav.cum[i] >= m) { const seg = nav.cum[i] - nav.cum[i - 1] || 1; const r = (m - nav.cum[i - 1]) / seg; return [c[i - 1][0] + (c[i][0] - c[i - 1][0]) * r, c[i - 1][1] + (c[i][1] - c[i - 1][1]) * r]; }
  return c[c.length - 1];
}
function bearing(a, b) {
  const toR = (d) => (d * Math.PI) / 180;
  const y = Math.sin(toR(b[0] - a[0])) * Math.cos(toR(b[1]));
  const x = Math.cos(toR(a[1])) * Math.sin(toR(b[1])) - Math.sin(toR(a[1])) * Math.cos(toR(b[1])) * Math.cos(toR(b[0] - a[0]));
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

const TURN = { straight: 0, 'slight right': 40, right: 90, 'sharp right': 135, uturn: 180, 'sharp left': -135, left: -90, 'slight left': -40 };
function instruction(st, p) {
  const m = st.maneuver || {};
  const road = st.name ? `onto ${st.name}` : '';
  const mod = m.modifier || 'straight';
  switch (m.type) {
    case 'depart': return st.name ? `Head along ${st.name}` : 'Start along the road';
    case 'arrive': return `Arrive at ${p.title}`;
    case 'roundabout': case 'rotary': case 'roundabout turn': return `At the roundabout, take the ${['', '1st', '2nd', '3rd', '4th', '5th'][m.exit] || 'next'} exit ${road}`.trim();
    case 'merge': return `Merge ${road}`.trim();
    case 'on ramp': return `Take the ramp ${road}`.trim();
    case 'off ramp': return `Take the exit ${road}`.trim();
    case 'fork': return `Keep ${mod.replace('slight ', '')} ${road}`.trim();
    case 'end of road': return `At the end of the road, turn ${mod.replace('slight ', '')} ${road}`.trim();
    case 'continue': case 'new name': return mod === 'straight' ? `Continue ${road || 'straight'}`.trim() : `Keep ${mod} ${road}`.trim();
    default: return mod === 'straight' ? `Continue ${road || 'straight'}`.trim() : `Turn ${mod} ${road}`.trim();
  }
}
const arrowFor = (st) => {
  const m = st?.maneuver || {};
  if (m.type === 'arrive') { const ph = nav.p?.photos?.[0]?.thumb; return `<span class="pq-turn pq-turn--end">${ph ? `<img src="${esc(ph)}" alt="">` : icon('home')}</span>`; }
  if (['roundabout', 'rotary', 'roundabout turn'].includes(m.type)) return `<span class="pq-turn">${icon('refresh')}</span>`;
  return `<span class="pq-turn"><svg viewBox="0 0 24 24" aria-hidden="true" style="transform:rotate(${TURN[m.modifier || 'straight'] ?? 0}deg)"><path d="M12 20V5M5.5 11.5 12 5l6.5 6.5" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"/></svg></span>`;
};
// While navigating: gold ahead of the visitor, grey behind.
const navGradient = (frac) => (frac <= 0.001
  ? ['step', ['line-progress'], GOLD, 1, GOLD]
  : ['step', ['line-progress'], 'rgba(150,150,150,0.5)', Math.min(0.999, frac), GOLD]);

function renderNav(info) {
  const top = $('#navtop');
  const bar = $('#navbar');
  const p = nav.p;
  if (nav.arrived) {
    top.innerHTML = `<div class="pq-navtop__row">${arrowFor({ maneuver: { type: 'arrive' } })}<div><p class="pq-navtop__dist">You have arrived</p><p class="pq-navtop__text">${esc(p.title)} · ${esc(placeLabel(p))}</p></div></div>`;
    bar.innerHTML = `<div class="pq-navbar__eta"><strong>Arrived</strong><span>Enjoy your viewing</span></div>
      <div class="pq-navbar__btns"><a class="btn" href="${urlFor(p)}">View property</a><button class="btn btn--ghost" type="button" data-end-nav>End</button></div>`;
    return;
  }
  const t = timeText(info.remainS);
  top.innerHTML = `<div class="pq-navtop__row">${arrowFor(info.step)}<div><p class="pq-navtop__dist">${esc(info.toNext < 30 ? 'Now' : `In ${kmText(info.toNext)}`)}</p><p class="pq-navtop__text">${esc(instruction(info.step, p))}</p></div></div>
    ${info.then ? `<p class="pq-navtop__then">Then ${esc(instruction(info.then, p).replace(/^./, (c) => c.toLowerCase()))}</p>` : ''}`;
  bar.innerHTML = `<div class="pq-navbar__eta"><strong>${esc(t.big)}<small>${esc(t.unit)}</small></strong><span>${esc(kmText(info.remainM))} · arrive ${esc(arrival(info.remainS))}</span></div>
    <div class="pq-navbar__btns">${nav.follow ? '' : `<button class="btn btn--ghost" type="button" data-recentre>${icon('compass')} Re-centre</button>`}<button class="btn btn--danger-solid" type="button" data-end-nav>End</button></div>`;
}

async function onPosition(pos) {
  if (!nav.on || !nav.route) return;
  const here = { lat: pos.coords.latitude, lng: pos.coords.longitude };
  nav.at = here;
  nav.lastFix = Date.now();
  state.here = here;
  showMe(here, { accuracy: pos.coords.accuracy ?? null, heading: pos.coords.heading ?? null });
  const pr = project(here);
  // Off the route twice in a row: find a new route from here.
  if (pr.d > (state.mode === 'walk' ? 35 : 55)) nav.off += 1; else nav.off = 0;
  if (nav.off >= 2 && Date.now() - nav.lastReroute > 12000) {
    nav.lastReroute = Date.now();
    nav.off = 0;
    try {
      const r = await fetchRoute(here, nav.p.location, state.mode);
      prepare(r);
      drawRoute(r, { animate: false });
      if (api.map.getLayer('route-line')) api.map.setPaintProperty('route-line', 'line-gradient', navGradient(0));
      cancelAnimationFrame(cometRaf);
      api.map.getSource('comet')?.setData({ type: 'FeatureCollection', features: [] });
      toast('New route found.');
    } catch { /* keep the old route */ }
    return;
  }
  const remainM = Math.max(0, nav.total - pr.along);
  const remainS = (nav.route.duration * remainM) / nav.total;
  if (distanceKm(here, nav.p.location) * 1000 < 40 || remainM < 25) {
    nav.arrived = true;
    renderNav();
    stopWatching();
    return;
  }
  const steps = nav.route.steps || [];
  let idx = nav.stepAt.findIndex((at, i) => i > 0 && at > pr.along + 3);
  if (idx < 0) idx = steps.length - 1;
  const info = { remainM, remainS, step: steps[idx] || { maneuver: { type: 'arrive' } }, then: steps[idx + 1] && steps[idx + 1].maneuver?.type !== 'arrive' ? steps[idx + 1] : null, toNext: Math.max(0, (nav.stepAt[idx] ?? nav.total) - pr.along) };
  if (api.map.getLayer('route-line')) api.map.setPaintProperty('route-line', 'line-gradient', navGradient(pr.along / nav.total));
  if (nav.follow) {
    const heading = pos.coords.heading != null && !Number.isNaN(pos.coords.heading) && (pos.coords.speed || 0) > 1.5 ? pos.coords.heading : bearing([here.lng, here.lat], pointAlong(pr.along + 40));
    const navH = $('#navtop').offsetHeight || 90;
    const barH = $('#navbar').offsetHeight || 90;
    api.map.easeTo({ center: [here.lng, here.lat], zoom: nav.zoom ?? (state.mode === 'walk' ? 17.2 : 16.4), pitch: 55, bearing: heading, padding: { top: navH + 40, bottom: barH + 160, left: 30, right: 30 }, duration: 900 });
  }
  renderNav(info);
}

function stopWatching() {
  if (nav.watch != null) navigator.geolocation.clearWatch(nav.watch);
  nav.watch = null;
  nav.wake?.release?.().catch(() => {});
  nav.wake = null;
}

async function startNav() {
  const p = ON_MAP.find((x) => x.slug === state.selected);
  if (!p) return;
  // Navigation needs the visitor's real position, not a landmark.
  if (!state.from?.mine || !lastRoute) {
    const ok = await useMyLocation(p);
    if (!ok || !lastRoute) return;
  }
  nav.on = true;
  nav.zoom = null;
  nav.p = p;
  nav.arrived = false;
  nav.follow = true;
  nav.off = 0;
  prepare(lastRoute);
  cancelAnimationFrame(cometRaf);
  cancelAnimationFrame(traceRaf);
  nav.lastFix = Date.now();
  if (api.map.getLayer('route-line')) api.map.setPaintProperty('route-line', 'line-gradient', navGradient(0));
  api.map.getSource('comet')?.setData({ type: 'FeatureCollection', features: [] });
  root.classList.add('is-nav');
  $('#navtop').hidden = false;
  $('#navbar').hidden = false;
  try { nav.wake = await navigator.wakeLock?.request('screen'); } catch { /* not supported */ }
  if (state.here) onPosition({ coords: { latitude: state.here.lat, longitude: state.here.lng, heading: null, speed: 0 } });
  nav.watch = navigator.geolocation.watchPosition(onPosition, (err) => {
    if (err.code === 1) { endNav(); locationHelp('blocked'); } else if (Date.now() - (nav.lastFix || 0) > 15000) toast('Looking for your GPS signal…');
  }, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
}

function endNav() {
  stopWatching();
  nav.on = false;
  root.classList.remove('is-nav');
  $('#navtop').hidden = true;
  $('#navbar').hidden = true;
  if (api?.map.getLayer('route-line')) api.map.setPaintProperty('route-line', 'line-gradient', traceGradient(1));
  api?.map.easeTo({ pitch: 0, bearing: 0, duration: 700 });
  const p = ON_MAP.find((x) => x.slug === state.selected);
  if (p && state.here) { state.from = { ...state.here, label: 'Your location', mine: true }; route(p); }
}

root.addEventListener('click', (e) => {
  if (e.target.closest('[data-end-nav]')) { endNav(); return; }
  if (e.target.closest('[data-recentre]')) { nav.follow = true; if (nav.at) onPosition({ coords: { latitude: nav.at.lat, longitude: nav.at.lng, heading: null, speed: 0 } }); }
});
// Moving the map by hand pauses following until "Re-centre".
function watchDrag() {
  if (!api) { setTimeout(watchDrag, 300); return; }
  api.map.on('dragstart', () => { if (nav.on && !nav.arrived) { nav.follow = false; const b = $('#navbar .pq-navbar__btns'); if (b && !b.querySelector('[data-recentre]')) b.insertAdjacentHTML('afterbegin', `<button class="btn btn--ghost" type="button" data-recentre>${icon('compass')} Re-centre</button>`); } });
}
watchDrag();

// Swipe the handle (or the top of the panel) down to shrink it, up to open it.
let swipeY = null;
$('#route').addEventListener('touchstart', (e) => { if (e.target.closest('.pq-route__grab, .pq-route__head')) swipeY = e.touches[0].clientY; }, { passive: true });
$('#route').addEventListener('touchend', (e) => {
  if (swipeY == null) return;
  const dy = e.changedTouches[0].clientY - swipeY;
  swipeY = null;
  if (dy > 30 && !state.routeMin) toggleRoutePanel(true);
  else if (dy < -30 && state.routeMin) toggleRoutePanel(false);
}, { passive: true });
// Moving the map by hand stops live following until the location button is tapped.
function watchUserMoves() {
  if (!api) { setTimeout(watchUserMoves, 300); return; }
  api.map.on('dragstart', () => { if (live.watch != null) { live.follow = false; setLiveUi(true); } });
  api.map.on('zoomend', (e) => { if (nav.on && e.originalEvent) nav.zoom = api.map.getZoom(); });
}
watchUserMoves();

start();
fillEtas();
