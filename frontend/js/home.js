// Homepage: the residence catalogue — search, dates, guests, stay-type pills, filters and cards.
import { api, toQuery } from './api.js';
import { initPage, observeReveals } from './app.js';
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
let categories = [];
let lastTotal = null; // total for the "All" pill when no filters are active

const grid = $('#property-grid');
const form = $('#filters-form');

// ------------------------------------------------------------------ Search, dates, guests
const destInput = $('#f-destination');
destInput.value = state.destination;
destinationField(destInput);
$('#search-form').addEventListener('submit', (e) => { e.preventDefault(); state.destination = destInput.value.trim(); refresh(); });
destInput.addEventListener('change', () => { state.destination = destInput.value.trim(); refresh(); });
destInput.addEventListener('search', () => { if (!destInput.value) { state.destination = ''; refresh(); } });

const datesLabel = $('[data-dates-label]');
const paintDates = () => {
  const set = state.check_in && state.check_out;
  datesLabel.textContent = set ? dateRangeLabel(state.check_in, state.check_out) : 'Any dates';
  datesLabel.classList.toggle('is-placeholder', !set);
};
paintDates();
const dates = new DateRangePopover({
  anchor: $('#dates-anchor'),
  triggers: [$('#dates-btn')],
  minDate: earliestCheckIn(),
  start: state.check_in,
  end: state.check_out,
  onChange: (s, e) => { state.check_in = s; state.check_out = e; paintDates(); },
  onDone: (s, e) => { if ((s && e) || (!s && !e)) refresh(); },
});
dates.pop.classList.add('popover--right');

const guestsLabel = $('[data-guests-label]');
const guests = guestPicker({
  anchor: $('#guests-anchor'), trigger: $('#guests-btn'), valueEl: guestsLabel,
  initial: state.guests || 1, className: 'popover--right',
  onChange: (g) => { state.guests = g; debouncedRefresh(); },
});
if (!state.guests) guestsLabel.textContent = 'Any guests';

// ------------------------------------------------------------------ Stay-type pills
function renderPills(total) {
  const selected = state.category.join(',');
  const pills = [{ key: '', label: 'All', count: total }, ...categories.map((c) => ({ key: c.key, label: c.label, count: c.count }))];
  $('#cat-pills').innerHTML = pills.map((p) => `<button class="cat-pill" type="button" data-cat="${esc(p.key)}" aria-pressed="${p.key === selected}">${esc(p.label)} <span class="count">${p.count}</span></button>`).join('');
}
$('#cat-pills').addEventListener('click', (e) => {
  const b = e.target.closest('[data-cat]');
  if (!b) return;
  state.category = b.dataset.cat ? [b.dataset.cat] : [];
  writeForm();
  refresh();
});

// ------------------------------------------------------------------ Filters drawer
const drawer = $('#filters-drawer');
function writeForm() {
  form.sort.value = state.sort;
  form.price_min.value = state.price_min;
  form.price_max.value = state.price_max;
  $$('input[name="bedrooms"]', form).forEach((i) => { i.checked = i.value === state.bedrooms; });
  $$('input[name="bathrooms"]', form).forEach((i) => { i.checked = i.value === state.bathrooms; });
  $$('input[name="amenities"]', form).forEach((i) => { i.checked = state.amenities.includes(i.value); });
}
function readForm() {
  state.sort = form.sort.value;
  state.price_min = form.price_min.value;
  state.price_max = form.price_max.value;
  state.bedrooms = $('input[name="bedrooms"]:checked', form)?.value || '';
  state.bathrooms = $('input[name="bathrooms"]:checked', form)?.value || '';
  state.amenities = $$('input[name="amenities"]:checked', form).map((i) => i.value);
}
const openDrawer = () => { writeForm(); drawer.hidden = false; document.body.style.overflow = 'hidden'; drawer.querySelector('[data-close-drawer].icon-btn').focus(); };
const closeDrawer = () => { drawer.hidden = true; document.body.style.overflow = ''; $('#open-filters').focus(); };
$('#open-filters').addEventListener('click', openDrawer);
drawer.addEventListener('click', (e) => { if (e.target.closest('[data-close-drawer]')) closeDrawer(); });
drawer.addEventListener('keydown', (e) => { if (e.key === 'Escape') closeDrawer(); });
form.addEventListener('submit', (e) => { e.preventDefault(); readForm(); closeDrawer(); refresh(); });
$('#clear-filters').addEventListener('click', () => {
  Object.assign(state, { price_min: '', price_max: '', bedrooms: '', bathrooms: '', amenities: [], sort: 'recommended' });
  writeForm();
});

async function loadAmenities() {
  const list = await api.get('/amenities').catch(() => []);
  amenityNames = Object.fromEntries(list.map((a) => [a.code, a.name]));
  $('#amenity-chips').innerHTML = list.map((a) => `<label class="chip"><input type="checkbox" name="amenities" value="${esc(a.code)}"><span>${esc(a.name)}</span></label>`).join('');
}

// ------------------------------------------------------------------ Results
function query() {
  const dated = state.check_in && state.check_out;
  return {
    destination: state.destination, check_in: dated ? state.check_in : '', check_out: dated ? state.check_out : '',
    guests: state.guests || '', price_min: state.price_min, price_max: state.price_max, category: state.category,
    bedrooms: state.bedrooms, bathrooms: state.bathrooms, amenities: state.amenities, sort: state.sort === 'recommended' ? '' : state.sort,
  };
}

function renderActive() {
  const chips = [];
  const add = (label, clear) => chips.push({ label, clear });
  if (state.destination) add(`“${state.destination}”`, () => { state.destination = ''; destInput.value = ''; });
  if (state.check_in && state.check_out) add(dateRangeLabel(state.check_in, state.check_out), () => { state.check_in = null; state.check_out = null; dates.calendar.setRange(null, null); paintDates(); });
  if (state.guests) add(plural(state.guests, 'guest'), () => { state.guests = null; guests.set(1); guestsLabel.textContent = 'Any guests'; });
  if (state.category.length > 1) add(state.category.map((c) => CATEGORY_LABELS[c]).join(' and '), () => { state.category = []; });
  if (state.price_min) add(`From GHS ${state.price_min}`, () => { state.price_min = ''; });
  if (state.price_max) add(`Up to GHS ${state.price_max}`, () => { state.price_max = ''; });
  if (state.bedrooms) add(`${state.bedrooms}+ bedrooms`, () => { state.bedrooms = ''; });
  if (state.bathrooms) add(`${state.bathrooms}+ bathrooms`, () => { state.bathrooms = ''; });
  state.amenities.forEach((a) => add(amenityNames[a] || a, () => { state.amenities = state.amenities.filter((x) => x !== a); }));
  const el = $('#active-filters');
  el.innerHTML = chips.map((c, i) => `<button type="button" data-chip="${i}" aria-label="Remove ${esc(c.label)}">${esc(c.label)} ${icon('close')}</button>`).join('');
  el.onclick = (e) => {
    const b = e.target.closest('[data-chip]');
    if (!b) return;
    chips[Number(b.dataset.chip)].clear();
    refresh();
  };
  const n = [state.price_min, state.price_max, state.bedrooms, state.bathrooms].filter(Boolean).length + state.amenities.length + (state.sort !== 'recommended' ? 1 : 0);
  $('#filter-count').hidden = !n;
  $('#filter-count').textContent = n;
}

async function load({ append = false } = {}) {
  const q = query();
  history.replaceState(null, '', `${location.pathname}${toQuery(q)}`);
  renderActive();
  if (!append) {
    grid.setAttribute('aria-busy', 'true');
    grid.innerHTML = skeletonCards(6);
    $('#pagination').innerHTML = '';
  }
  try {
    const res = await api.get(`/properties${toQuery({ ...q, page, pageSize: PAGE_SIZE })}`);
    $('#total-count').textContent = res.total;
    lastTotal = state.category.length || state.destination || state.check_in || state.guests ? null : res.total;
    if (categories.length) renderPills(lastTotal ?? categories.reduce((s, c) => s + c.count, 0));
    const html = res.items.map((p, i) => propertyCard(p, { eager: !append && i < 3 })).join('');
    if (append) grid.insertAdjacentHTML('beforeend', html);
    else grid.innerHTML = html || emptyState({
      title: 'No residences match this search',
      text: state.check_in ? 'Try different dates, fewer filters or another neighbourhood.' : 'Try removing a filter or searching another neighbourhood.',
      action: '<a class="btn btn--outline" href="/">Show all residences</a>',
    });
    $('#pagination').innerHTML = res.has_more
      ? `<button class="btn btn--outline" type="button" id="load-more">Show more residences</button><span>${grid.querySelectorAll('.property-card').length} of ${res.total}</span>`
      : '';
    $('#load-more')?.addEventListener('click', (e) => { e.currentTarget.disabled = true; page += 1; load({ append: true }); });
  } catch (err) {
    grid.innerHTML = emptyState({ title: 'Residences could not be loaded', text: err.message, action: '<a class="btn btn--outline" href="/">Try again</a>' });
  } finally {
    grid.setAttribute('aria-busy', 'false');
    observeReveals();
  }
}

function refresh() { page = 1; load(); }
const debouncedRefresh = debounce(refresh, 350);

// "Accra and Kumasi, Ghana" — from the live inventory, never invented.
async function loadPlace() {
  const dests = await api.get('/destinations').catch(() => []);
  const cities = [...new Set(dests.map((d) => d.city))];
  if (cities.length) $('#place span').textContent = `${cities.length > 1 ? `${cities.slice(0, -1).join(', ')} and ${cities.at(-1)}` : cities[0]}, Ghana`;
}

// Listings load first; category pills, amenities and the location line fill in alongside.
writeForm();
refresh();
api.get('/categories').then((cats) => {
  categories = cats;
  renderPills(lastTotal ?? cats.reduce((s, c) => s + c.count, 0));
}).catch(() => {});
loadAmenities().then(writeForm);
loadPlace();
