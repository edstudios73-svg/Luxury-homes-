// Maps: MapLibre (self-hosted in /js/vendor) with three views.
//   Map       — OpenFreeMap "dark" vector style, to match the Aurelia look
//   Satellite — Esri World Imagery
//   Hybrid    — Esri World Imagery with road and place labels
// No API keys are needed. Markers show the neighbourhood, never the exact plot.

let loading;
/** Loads MapLibre once, the first time a map is needed. */
export function loadMapLibre() {
  if (window.maplibregl) return Promise.resolve(window.maplibregl);
  if (!loading) {
    loading = new Promise((resolve, reject) => {
      const css = document.createElement('link');
      css.rel = 'stylesheet';
      css.href = '/js/vendor/maplibre-gl.css';
      document.head.append(css);
      const s = document.createElement('script');
      s.src = '/js/vendor/maplibre-gl.js';
      s.onload = () => resolve(window.maplibregl);
      s.onerror = () => { loading = null; reject(new Error('The map could not load. Check your connection and try again.')); };
      document.head.append(s);
    });
  }
  return loading;
}

const ESRI = 'https://server.arcgisonline.com/ArcGIS/rest/services';
const ESRI_ATTR = 'Imagery © Esri, Maxar, Earthstar Geographics, and the GIS User Community';
const raster = (url, attribution) => ({ type: 'raster', tiles: [url], tileSize: 256, maxzoom: 19, attribution });

function imageryStyle(labels) {
  const sources = { imagery: raster(`${ESRI}/World_Imagery/MapServer/tile/{z}/{y}/{x}`, ESRI_ATTR) };
  const layers = [{ id: 'imagery', type: 'raster', source: 'imagery' }];
  if (labels) {
    sources.roads = raster(`${ESRI}/Reference/World_Transportation/MapServer/tile/{z}/{y}/{x}`, '');
    sources.places = raster(`${ESRI}/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}`, '');
    layers.push({ id: 'roads', type: 'raster', source: 'roads' }, { id: 'places', type: 'raster', source: 'places' });
  }
  return { version: 8, sources, layers };
}

export const BASES = {
  map: { label: 'Map', style: () => 'https://tiles.openfreemap.org/styles/dark' },
  satellite: { label: 'Satellite', style: () => imageryStyle(false) },
  hybrid: { label: 'Hybrid', style: () => imageryStyle(true) },
};
const BASE_KEY = 'piq-base';
export const savedBase = () => { try { return BASES[localStorage.getItem(BASE_KEY)] ? localStorage.getItem(BASE_KEY) : 'hybrid'; } catch { return 'hybrid'; } };

/**
 * Creates a map. `onStyle` runs after every style load, so layers added there survive a change of view.
 * Returns { map, setBase }.
 */
export async function createMap(container, { center, zoom = 12, base = savedBase(), interactive = true, cooperative = false, onStyle } = {}) {
  const ml = await loadMapLibre();
  const map = new ml.Map({
    container,
    style: BASES[base].style(),
    center: [center.lng, center.lat],
    zoom,
    attributionControl: { compact: true, customAttribution: 'Data from <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a>' },
    interactive,
    cooperativeGestures: cooperative,
    dragRotate: false,
    pitchWithRotate: false,
    maxZoom: 18.5,
  });
  map.touchZoomRotate?.disableRotation();
  if (interactive) map.addControl(new ml.NavigationControl({ showCompass: false }), 'bottom-right');
  if (onStyle) map.on('style.load', () => onStyle(map));
  // Start with the map credits folded into the (i) button, so they don't cover a small map.
  map.once('load', () => container.querySelector('.maplibregl-ctrl-attrib')?.classList.remove('maplibregl-compact-show'));
  let current = base;
  const setBase = (key) => {
    if (!BASES[key] || key === current) return;
    current = key;
    try { localStorage.setItem(BASE_KEY, key); } catch { /* private mode */ }
    map.setStyle(BASES[key].style());
  };
  return { map, setBase, ml, base: () => current };
}

/** A soft circle (in metres) marking the neighbourhood. Call from onStyle. */
export function addAreaCircle(map, { lat, lng }, radiusM = 650) {
  const pts = [];
  const steps = 64;
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    const dLat = (radiusM / 111320) * Math.sin(a);
    const dLng = (radiusM / (111320 * Math.cos((lat * Math.PI) / 180))) * Math.cos(a);
    pts.push([lng + dLng, lat + dLat]);
  }
  const data = { type: 'Feature', geometry: { type: 'Polygon', coordinates: [pts] } };
  if (map.getSource('area')) { map.getSource('area').setData(data); return; }
  map.addSource('area', { type: 'geojson', data });
  map.addLayer({ id: 'area-fill', type: 'fill', source: 'area', paint: { 'fill-color': '#c9b38a', 'fill-opacity': 0.18 } });
  map.addLayer({ id: 'area-line', type: 'line', source: 'area', paint: { 'line-color': '#c9b38a', 'line-width': 2, 'line-dasharray': [2, 1.5] } });
}

/** The view switcher (Hybrid · Satellite · Map) in Aurelia's segmented style. */
export function baseSwitcher(current) {
  return `<div class="segnav pq-bases" role="radiogroup" aria-label="Map view">${['hybrid', 'satellite', 'map'].map((k) => `<a href="#" role="radio" data-base="${k}" aria-checked="${k === current}" ${k === current ? 'aria-current="page"' : ''}>${BASES[k].label}</a>`).join('')}</div>`;
}
export function bindSwitcher(root, setBase) {
  root.addEventListener('click', (e) => {
    const b = e.target.closest('[data-base]');
    if (!b) return;
    e.preventDefault();
    setBase(b.dataset.base);
    root.querySelectorAll('[data-base]').forEach((x) => {
      const on = x === b;
      x.setAttribute('aria-checked', String(on));
      if (on) x.setAttribute('aria-current', 'page'); else x.removeAttribute('aria-current');
    });
  });
}
