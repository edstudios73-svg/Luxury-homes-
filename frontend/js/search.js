// Search controls shared by the homepage hero and the listing page.
import { api } from './api.js';
import { DateRangePopover } from './calendar.js';
import { addDays, esc, formatWeekday, icon, plural } from './utils.js';

/** Earliest check-in that satisfies the 24-hour advance rule (default check-in time 14:00 GMT). */
export function earliestCheckIn() {
  const soon = new Date(Date.now() + 24 * 3600_000);
  const iso = soon.toISOString().slice(0, 10);
  return new Date(`${iso}T14:00:00Z`) < soon ? addDays(iso, 1) : iso;
}

let destinations;
export const loadDestinations = () => (destinations ??= api.get('/destinations').catch(() => []));

/** Destination text field with suggestions drawn from the live inventory. */
export function destinationField(input) {
  const wrap = input.closest('[data-suggest-anchor]') || input.parentElement;
  const list = document.createElement('div');
  list.className = 'suggest popover';
  list.id = `${input.id}-list`;
  list.hidden = true;
  list.setAttribute('role', 'listbox');
  wrap.append(list);
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-autocomplete', 'list');
  input.setAttribute('aria-controls', list.id);
  input.setAttribute('aria-expanded', 'false');
  input.setAttribute('autocomplete', 'off');
  let active = -1;

  const show = async () => {
    const all = await loadDestinations();
    const q = input.value.trim().toLowerCase();
    const items = all.filter((d) => !q || `${d.area} ${d.city}`.toLowerCase().includes(q)).slice(0, 6);
    const cities = [...new Set(all.map((d) => d.city))].filter((c) => !q || c.toLowerCase().includes(q));
    const rows = [
      ...cities.map((c) => ({ value: c, label: c, meta: 'All neighbourhoods' })),
      ...items.map((d) => ({ value: d.area, label: `${d.area}, ${d.city}`, meta: plural(d.properties, 'property', 'properties') })),
    ];
    if (!rows.length) { list.hidden = true; input.setAttribute('aria-expanded', 'false'); return; }
    active = -1;
    list.innerHTML = rows.map((r, i) => `<button type="button" role="option" id="${list.id}-${i}" data-value="${esc(r.value)}" aria-selected="false"><span>${esc(r.label)}</span><small>${esc(r.meta)}</small></button>`).join('');
    list.hidden = false;
    input.setAttribute('aria-expanded', 'true');
  };
  const hide = () => { list.hidden = true; input.setAttribute('aria-expanded', 'false'); input.removeAttribute('aria-activedescendant'); };
  input.addEventListener('focus', show);
  input.addEventListener('input', show);
  input.addEventListener('keydown', (e) => {
    const opts = [...list.querySelectorAll('[role="option"]')];
    if (list.hidden || !opts.length) return;
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      active = (active + (e.key === 'ArrowDown' ? 1 : -1) + opts.length) % opts.length;
      opts.forEach((o, i) => o.setAttribute('aria-selected', String(i === active)));
      input.setAttribute('aria-activedescendant', opts[active].id);
    } else if (e.key === 'Enter' && active >= 0) {
      e.preventDefault();
      input.value = opts[active].dataset.value;
      hide();
    } else if (e.key === 'Escape') hide();
  });
  list.addEventListener('pointerdown', (e) => {
    const opt = e.target.closest('[data-value]');
    if (!opt) return;
    e.preventDefault();
    input.value = opt.dataset.value;
    hide();
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  input.addEventListener('blur', () => setTimeout(hide, 120));
}

/** Guests popover with a stepper. */
export function guestPicker({ anchor, trigger, valueEl, initial = 1, max = 16, onChange = () => {}, className = '' }) {
  let guests = Math.min(max, Math.max(1, Number(initial) || 1));
  const pop = document.createElement('div');
  pop.className = `popover ${className}`;
  pop.hidden = true;
  pop.setAttribute('role', 'dialog');
  pop.setAttribute('aria-label', 'Guests');
  pop.innerHTML = `<div class="guest-row"><div><strong>Guests</strong><p class="small muted">Including children</p></div>
    <div class="stepper"><button type="button" data-step="-1" aria-label="Fewer guests">${icon('minus')}</button><output aria-live="polite"></output><button type="button" data-step="1" aria-label="More guests">${icon('plus')}</button></div></div>`;
  anchor.append(pop);
  const out = pop.querySelector('output');
  const paint = () => {
    out.textContent = guests;
    valueEl.textContent = plural(guests, 'guest');
    valueEl.classList.remove('is-placeholder');
    pop.querySelector('[data-step="-1"]').disabled = guests <= 1;
    pop.querySelector('[data-step="1"]').disabled = guests >= max;
  };
  paint();
  pop.addEventListener('click', (e) => {
    const b = e.target.closest('[data-step]');
    if (!b) return;
    guests += Number(b.dataset.step);
    paint();
    onChange(guests);
  });
  const outside = (e) => { if (!anchor.contains(e.target)) close(); };
  const close = () => { pop.hidden = true; trigger.setAttribute('aria-expanded', 'false'); document.removeEventListener('pointerdown', outside); };
  trigger.setAttribute('aria-haspopup', 'dialog');
  trigger.setAttribute('aria-expanded', 'false');
  trigger.addEventListener('click', (e) => {
    e.preventDefault();
    if (!pop.hidden) return close();
    document.dispatchEvent(new CustomEvent('lh:popover', { detail: pop }));
    pop.hidden = false;
    trigger.setAttribute('aria-expanded', 'true');
    document.addEventListener('pointerdown', outside);
    pop.querySelector('[data-step="1"]').focus();
  });
  pop.addEventListener('keydown', (e) => { if (e.key === 'Escape') { close(); trigger.focus(); } });
  document.addEventListener('lh:popover', (e) => { if (e.detail !== pop && !pop.hidden) close(); });
  return { get value() { return guests; }, set(n) { guests = n; paint(); } };
}

/** Wires the homepage hero search pane. */
export function initHeroSearch(form) {
  const state = { check_in: null, check_out: null, guests: 2 };
  destinationField(form.querySelector('#search-destination'));
  const inBtn = form.querySelector('[data-checkin]');
  const outBtn = form.querySelector('[data-checkout]');
  const paintDates = () => {
    inBtn.querySelector('.search-pane__value').textContent = state.check_in ? formatWeekday(state.check_in) : 'Add date';
    outBtn.querySelector('.search-pane__value').textContent = state.check_out ? formatWeekday(state.check_out) : 'Add date';
    inBtn.querySelector('.search-pane__value').classList.toggle('is-placeholder', !state.check_in);
    outBtn.querySelector('.search-pane__value').classList.toggle('is-placeholder', !state.check_out);
  };
  const dates = new DateRangePopover({
    anchor: form,
    triggers: [inBtn, outBtn],
    minDate: earliestCheckIn(),
    onChange: (s, e) => { state.check_in = s; state.check_out = e; paintDates(); },
  });
  if (window.matchMedia('(min-width: 900px)').matches) dates.pop.classList.add('popover--up');
  paintDates();
  const guestsBtn = form.querySelector('[data-guests]');
  guestPicker({ anchor: form, trigger: guestsBtn, valueEl: guestsBtn.querySelector('.search-pane__value'), initial: state.guests, onChange: (g) => { state.guests = g; }, className: window.matchMedia('(min-width: 900px)').matches ? 'popover--up popover--right' : '' });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    const q = new URLSearchParams();
    const dest = form.querySelector('#search-destination').value.trim();
    if (dest) q.set('destination', dest);
    if (state.check_in && state.check_out) { q.set('check_in', state.check_in); q.set('check_out', state.check_out); }
    q.set('guests', state.guests);
    location.href = `/properties?${q}`;
  });
}

