// Listings: category pills, search by area or name, distances from the visitor, and property cards.
import { $, PROPERTIES, esc, icon, locateMe, observeReveals, propertyCard, renderShell, savedHere, toast } from '../core.js';

renderShell();

const CATS = [
  ['', 'All', () => true],
  ['sale', 'For sale', (p) => p.purpose === 'sale'],
  ['rent', 'For rent', (p) => p.purpose === 'rent'],
  ['townhouses', 'Townhouses', (p) => p.type === 'townhouse'],
  ['houses', 'Houses', (p) => p.type === 'house'],
  ['apartments', 'Apartments', (p) => p.type === 'apartment'],
  ['commercial', 'Offices & stores', (p) => p.type === 'commercial'],
  ['soon', 'Coming soon', (p) => p.coming_soon],
];

const params = new URLSearchParams(location.search);
const state = { cat: params.get('cat') || '', q: params.get('q') || '', by: params.get('by') || '', here: savedHere() };
if (!CATS.some(([k]) => k === state.cat)) state.cat = '';

const root = $('#main');
root.innerHTML = `
  <div class="catalogue__head pq-head">
    <div>
      <p class="catalogue__place">${icon('pin')}<span>Accra, Ghana</span></p>
      <h1 class="catalogue__title" id="list-title">Properties<sup id="count"></sup></h1>
    </div>
    <button class="btn btn--ghost btn--sm" type="button" id="near-me" aria-pressed="false">${icon('compass')}<span>Show distances from me</span></button>
  </div>
  <form class="searchbar pq-search" id="search" role="search" aria-label="Search properties">
    ${icon('search')}
    <label class="visually-hidden" for="q">Search by area or property name</label>
    <input id="q" name="q" type="search" placeholder="Search by area or property name" autocomplete="off" value="${esc(state.q)}">
    <button class="round-btn" type="button" id="clear-q" aria-label="Clear search" ${state.q ? '' : 'hidden'}>${icon('close')}</button>
  </form>
  <div class="cat-pills pq-cats" id="cats" role="toolbar" aria-label="Categories"></div>
  <p class="pq-by" id="by" hidden></p>
  <div class="property-grid pq-grid reveal-stagger" id="results" aria-live="polite"></div>`;

const visibleCats = CATS.filter(([k, , test]) => !k || PROPERTIES.some(test));

function matches(p) {
  const test = CATS.find(([k]) => k === state.cat)[2];
  if (!test(p)) return false;
  if (state.by && (p.listed_by?.name || 'Resilience Estate Ltd') !== state.by) return false;
  if (state.q) {
    const hay = [p.title, p.location?.area, p.location?.city, p.location?.region, p.summary, p.type].join(' ').toLowerCase();
    if (!state.q.toLowerCase().split(/\s+/).every((w) => hay.includes(w))) return false;
  }
  return true;
}

function render() {
  const list = PROPERTIES.filter(matches);
  // Nearest first once the visitor shares a location; listings without a place keep their order at the end.
  if (state.here) {
    const d = (p) => (p.location?.lat != null ? (p.location.lat - state.here.lat) ** 2 + (p.location.lng - state.here.lng) ** 2 : Infinity);
    list.sort((a, b) => d(a) - d(b));
  }
  $('#count').textContent = list.length;
  $('#cats').innerHTML = visibleCats.map(([k, label, test]) => {
    const n = PROPERTIES.filter((p) => test(p) && (!state.by || (p.listed_by?.name || 'Resilience Estate Ltd') === state.by)).length;
    return `<button type="button" class="cat-pill" data-cat="${k}" aria-pressed="${state.cat === k}">${label}<span class="count">${n}</span></button>`;
  }).join('');
  const by = $('#by');
  by.hidden = !state.by;
  if (state.by) by.innerHTML = `Listed by <strong>${esc(state.by)}</strong> <a class="text-btn" href="/">Show all</a>`;
  $('#results').innerHTML = list.length ? list.map((p) => propertyCard(p, { here: state.here })).join('')
    : `<div class="pq-empty glass glass--card"><h2>No properties match</h2><p class="muted">Try another area, or clear the search.</p><button class="btn btn--outline btn--sm" type="button" id="reset">Clear filters</button></div>`;
  $('#near-me').setAttribute('aria-pressed', String(Boolean(state.here)));
  $('#near-me span').textContent = state.here ? 'Sorted by distance from you' : 'Show distances from me';
  const url = new URL(location.href);
  ['cat', 'q'].forEach((k) => (state[k] ? url.searchParams.set(k, state[k]) : url.searchParams.delete(k)));
  history.replaceState(null, '', url);
  document.title = `${state.cat ? `${CATS.find(([k]) => k === state.cat)[1]} · ` : ''}Propertiq — Properties in Accra`;
  observeReveals(root);
}

$('#cats').addEventListener('click', (e) => {
  const b = e.target.closest('[data-cat]');
  if (!b) return;
  state.cat = b.dataset.cat;
  render();
  // The header highlights For sale / For rent from the address.
  renderShell();
});
let t;
$('#q').addEventListener('input', (e) => {
  clearTimeout(t);
  $('#clear-q').hidden = !e.target.value;
  t = setTimeout(() => { state.q = e.target.value.trim(); render(); }, 150);
});
$('#search').addEventListener('submit', (e) => { e.preventDefault(); state.q = $('#q').value.trim(); render(); $('#q').blur(); });
$('#clear-q').addEventListener('click', () => { $('#q').value = ''; $('#clear-q').hidden = true; state.q = ''; render(); $('#q').focus(); });
root.addEventListener('click', (e) => {
  if (e.target.closest('#reset')) { state.cat = ''; state.q = ''; state.by = ''; $('#q').value = ''; render(); }
});
$('#near-me').addEventListener('click', async () => {
  const b = $('#near-me');
  if (state.here) { state.here = null; try { sessionStorage.removeItem('piq-here'); } catch { /* ignore */ } render(); return; }
  b.disabled = true;
  $('#near-me span').textContent = 'Finding you…';
  try { state.here = await locateMe(); } catch (err) { toast(err.message); }
  b.disabled = false;
  render();
});

render();
