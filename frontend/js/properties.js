// Explore Properties: search, filters (sidebar on desktop, drawer on mobile), sorting and "load more".
import { api, toQuery } from './api.js';
import { applySaved, initPage } from './app.js';
import { DateRangePopover } from './calendar.js';
import { emptyState, propertyCard, skeletonCards } from './components.js';
import { destinationField, earliestCheckIn, guestPicker } from './search.js';
import { $, $$, CATEGORY_LABELS, dateRangeLabel, debounce, esc, icon, isIsoDate, plural } from './utils.js';

initPage();

const PAGE_SIZE = 9;
const url = new URLSearchParams(location.search);
const state = {
  destination: url.get('destination') || '',
  check_in: isIsoDate(url.get('check_in')) ? url.get('check_in') : null,
  check_out: isIsoDate(url.get('check_out')) ? url.get('check_out') : null,
  guests: Number(url.get('guests')) || null,
  price_min: url.get('price_min') || '',
  price_max: url.get('price_max') || '',
  category: (url.get('category') || '').split(',').filter(Boolean),
  bedrooms: url.get('bedrooms') || '',
  bathrooms: url.get('bathrooms') || '',
  amenities: (url.get('amenities') || '').split(',').filter(Boolean),
  sort: url.get('sort') || 'recommended',
};
let page = 1;
let amenityNames = {};

const grid = $('#property-grid');
const filtersForm = $('#filters-form');

// ---------------------------------------------------------------- Search bar
const destInput = $('#f-destination');
destInput.value = state.destination;
destinationField(destInput);

const datesLabel = $('[data-dates-label]');
const paintDates = () => {
  datesLabel.textContent = state.check_in && state.check_out ? dateRangeLabel(state.check_in, state.check_out) : 'Any dates';
  datesLabel.classList.toggle('is-placeholder', !(state.check_in && state.check_out));
};
paintDates();
new DateRangePopover({
  anchor: $('#dates-anchor'),
  triggers: [$('#dates-btn')],
  minDate: earliestCheckIn(),
  start: state.check_in,
  end: state.check_out,
  onChange: (s, e) => { state.check_in = s; state.check_out = e; paintDates(); },
  onDone: (s, e) => { if ((s && e) || (!s && !e)) refresh(); },
});

const guestsLabel = $('[data-guests-label]');
const guests = guestPicker({
  anchor: $('#guests-anchor'),
  trigger: $('#guests-btn'),
  valueEl: guestsLabel,
  initial: state.guests || 1,
  onChange: (g) => { state.guests = g; debouncedRefresh(); },
  className: 'popover--right',
});
if (!state.guests) { guestsLabel.textContent = 'Any guests'; }

$('#search-form').addEventListener('submit', (e) => {
  e.preventDefault();
  state.destination = destInput.value.trim();
  refresh();
});
destInput.addEventListener('change', () => { state.destination = destInput.value.trim(); refresh(); });

const sortSelect = $('#sort');
sortSelect.value = state.sort;
sortSelect.addEventListener('change', () => { state.sort = sortSelect.value; refresh(); });

// ---------------------------------------------------------------- Filters
async function loadAmenities() {
  const list = await api.get('/amenities').catch(() => []);
  amenityNames = Object.fromEntries(list.map((a) => [a.code, a.name]));
  $('#amenity-chips').innerHTML = list.map((a) => `<label class="chip"><input type="checkbox" name="amenities" value="${esc(a.code)}" ${state.amenities.includes(a.code) ? 'checked' : ''}><span>${esc(a.name)}</span></label>`).join('');
}

function writeFiltersToForm() {
  filtersForm.price_min.value = state.price_min;
  filtersForm.price_max.value = state.price_max;
  $$('input[name="category"]', filtersForm).forEach((i) => { i.checked = state.category.includes(i.value); });
  $$('input[name="bedrooms"]', filtersForm).forEach((i) => { i.checked = i.value === state.bedrooms; });
  $$('input[name="bathrooms"]', filtersForm).forEach((i) => { i.checked = i.value === state.bathrooms; });
  $$('input[name="amenities"]', filtersForm).forEach((i) => { i.checked = state.amenities.includes(i.value); });
}

function readFiltersFromForm() {
  state.price_min = filtersForm.price_min.value;
  state.price_max = filtersForm.price_max.value;
  state.category = $$('input[name="category"]:checked', filtersForm).map((i) => i.value);
  state.bedrooms = $('input[name="bedrooms"]:checked', filtersForm)?.value || '';
  state.bathrooms = $('input[name="bathrooms"]:checked', filtersForm)?.value || '';
  state.amenities = $$('input[name="amenities"]:checked', filtersForm).map((i) => i.value);
}

const drawer = $('#filters-drawer');
const isDesktop = () => window.matchMedia('(min-width: 1180px)').matches;
filtersForm.addEventListener('change', () => {
  if (isDesktop()) { readFiltersFromForm(); debouncedRefresh(); }
});
filtersForm.addEventListener('input', (e) => {
  if (isDesktop() && e.target.type === 'number') { readFiltersFromForm(); debouncedRefresh(); }
});
$('#clear-filters').addEventListener('click', () => {
  Object.assign(state, { price_min: '', price_max: '', category: [], bedrooms: '', bathrooms: '', amenities: [] });
  writeFiltersToForm();
  if (isDesktop()) refresh();
});

// Mobile: the same form is moved into a bottom-sheet drawer.
function openDrawer() {
  $('#drawer-slot').append(filtersForm);
  $('#apply-filters').hidden = false;
  drawer.hidden = false;
  document.body.style.overflow = 'hidden';
  drawer.querySelector('[data-close-drawer].btn').focus();
}
function closeDrawer() {
  drawer.hidden = true;
  document.body.style.overflow = '';
  $('#apply-filters').hidden = true;
  $('#filters-slot').append(filtersForm);
  $('#open-filters').focus();
}
$('#open-filters').addEventListener('click', openDrawer);
drawer.addEventListener('click', (e) => { if (e.target.closest('[data-close-drawer]')) { writeFiltersToForm(); closeDrawer(); } });
drawer.addEventListener('keydown', (e) => { if (e.key === 'Escape') { writeFiltersToForm(); closeDrawer(); } });
$('#apply-filters').addEventListener('click', () => { readFiltersFromForm(); closeDrawer(); refresh(); });

// ---------------------------------------------------------------- Results
function queryParams() {
  return {
    destination: state.destination,
    check_in: state.check_in && state.check_out ? state.check_in : '',
    check_out: state.check_in && state.check_out ? state.check_out : '',
    guests: state.guests || '',
    price_min: state.price_min,
    price_max: state.price_max,
    category: state.category,
    bedrooms: state.bedrooms,
    bathrooms: state.bathrooms,
    amenities: state.amenities,
    sort: state.sort === 'recommended' ? '' : state.sort,
  };
}

function renderActiveFilters() {
  const chips = [];
  const add = (label, clear) => chips.push({ label, clear });
  if (state.destination) add(state.destination, () => { state.destination = ''; destInput.value = ''; });
  if (state.check_in && state.check_out) add(dateRangeLabel(state.check_in, state.check_out), () => { state.check_in = null; state.check_out = null; paintDates(); });
  if (state.guests) add(plural(state.guests, 'guest'), () => { state.guests = null; guests.set(1); guestsLabel.textContent = 'Any guests'; });
  if (state.price_min) add(`From GHS ${state.price_min}`, () => { state.price_min = ''; });
  if (state.price_max) add(`Up to GHS ${state.price_max}`, () => { state.price_max = ''; });
  state.category.forEach((c) => add(CATEGORY_LABELS[c] || c, () => { state.category = state.category.filter((x) => x !== c); }));
  if (state.bedrooms) add(`${state.bedrooms}+ bedrooms`, () => { state.bedrooms = ''; });
  if (state.bathrooms) add(`${state.bathrooms}+ bathrooms`, () => { state.bathrooms = ''; });
  state.amenities.forEach((a) => add(amenityNames[a] || a, () => { state.amenities = state.amenities.filter((x) => x !== a); }));
  const el = $('#active-filters');
  el.innerHTML = chips.map((c, i) => `<button type="button" data-chip="${i}" aria-label="Remove filter ${esc(c.label)}">${esc(c.label)} ${icon('close')}</button>`).join('');
  el.onclick = (e) => {
    const b = e.target.closest('[data-chip]');
    if (!b) return;
    chips[Number(b.dataset.chip)].clear();
    writeFiltersToForm();
    refresh();
  };
  const filterCount = [state.price_min, state.price_max, state.bedrooms, state.bathrooms].filter(Boolean).length + state.category.length + state.amenities.length;
  const countEl = $('#filter-count');
  countEl.hidden = !filterCount;
  countEl.textContent = filterCount;
}

async function load({ append = false } = {}) {
  const q = queryParams();
  history.replaceState(null, '', `/properties${toQuery(q)}`);
  renderActiveFilters();
  if (!append) {
    grid.setAttribute('aria-busy', 'true');
    grid.innerHTML = skeletonCards(6);
    $('#pagination').innerHTML = '';
  }
  try {
    const res = await api.get(`/properties${toQuery({ ...q, page, pageSize: PAGE_SIZE })}`);
    $('#result-count').textContent = res.total;
    $('#result-label').textContent = `${res.total === 1 ? 'home' : 'homes'}${state.check_in && state.check_out ? ' available for your dates' : ''}`;
    const html = res.items.map((p) => propertyCard(p)).join('');
    if (append) grid.insertAdjacentHTML('beforeend', html);
    else grid.innerHTML = html || emptyState({
      title: 'No homes match this search',
      text: state.check_in ? 'Try different dates, fewer filters or another neighbourhood.' : 'Try removing some filters or searching another neighbourhood.',
      action: '<button class="btn btn--outline" type="button" id="reset-all">Clear search and filters</button>',
    });
    $('#reset-all')?.addEventListener('click', () => { location.href = '/properties'; });
    $('#pagination').innerHTML = res.has_more
      ? `<span>Showing ${grid.querySelectorAll('.property-card').length} of ${res.total}</span><button class="btn btn--outline" type="button" id="load-more">Load more homes</button>`
      : res.total > PAGE_SIZE ? `<span>Showing all ${res.total} homes</span>` : '';
    $('#load-more')?.addEventListener('click', (e) => { e.currentTarget.disabled = true; page += 1; load({ append: true }); });
    applySaved(grid);
  } catch (err) {
    grid.innerHTML = emptyState({ title: 'Properties could not be loaded', text: err.message, action: '<button class="btn btn--outline" type="button" id="retry">Try again</button>' });
    $('#retry')?.addEventListener('click', () => refresh());
  } finally {
    grid.setAttribute('aria-busy', 'false');
  }
}

function refresh() {
  page = 1;
  load();
}
const debouncedRefresh = debounce(refresh, 350);

loadAmenities().then(() => { writeFiltersToForm(); refresh(); });
