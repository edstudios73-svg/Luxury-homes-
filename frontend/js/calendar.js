// Interactive availability calendar and date-range picker.
// Dates are ISO strings (YYYY-MM-DD). A stay occupies the nights [checkIn, checkOut).
import { addDays, esc, icon, nightsBetween, parseIso, plural, todayIso, toIso } from './utils.js';

const MONTH = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const DOW = ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'];
const LONG = new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

const monthStart = (iso) => `${iso.slice(0, 7)}-01`;
const addMonths = (iso, n) => {
  const d = parseIso(monthStart(iso));
  d.setUTCMonth(d.getUTCMonth() + n);
  return toIso(d);
};

export class RangeCalendar {
  /**
   * @param {HTMLElement} el
   * @param {{minDate?: string, maxDate?: string, unavailable?: Iterable<string>, maxNights?: number,
   *          start?: string|null, end?: string|null, months?: number, readOnly?: boolean,
   *          onChange?: (start: string|null, end: string|null) => void}} opts
   */
  constructor(el, opts = {}) {
    this.el = el;
    this.minDate = opts.minDate || todayIso();
    this.maxDate = opts.maxDate || addDays(todayIso(), 365);
    this.lastCheckIn = opts.lastCheckIn || null;
    this.unavailable = new Set(opts.unavailable || []);
    this.maxNights = opts.maxNights || 30;
    this.start = opts.start || null;
    this.end = opts.end || null;
    this.months = opts.months || (window.matchMedia('(min-width: 640px)').matches ? 2 : 1);
    this.readOnly = Boolean(opts.readOnly);
    this.onChange = opts.onChange || (() => {});
    this.onMonthChange = opts.onMonthChange || null;
    this.view = monthStart(this.start || this.minDate);
    this.hover = null;
    this.el.classList.add('calendar');
    this.el.addEventListener('click', (e) => this.#onClick(e));
    this.el.addEventListener('mouseover', (e) => {
      const d = e.target.closest('[data-date]')?.dataset.date;
      if (d && this.start && !this.end && d !== this.hover) { this.hover = d; this.#paintRange(); }
    });
    this.el.addEventListener('keydown', (e) => this.#onKey(e));
    this.render();
  }

  setUnavailable(dates) {
    this.unavailable = new Set(dates);
    this.render();
  }

  setRange(start, end) {
    this.start = start || null;
    this.end = end || null;
    if (start) this.view = monthStart(start);
    this.render();
  }

  /** The latest valid check-out for the current start: before the next booked night, within max nights. */
  maxEndFor(start) {
    let limit = addDays(start, this.maxNights);
    for (let d = start; d < limit; d = addDays(d, 1)) {
      if (this.unavailable.has(d)) { limit = d; break; }
    }
    return limit > this.maxDate ? this.maxDate : limit;
  }

  #dayState(iso) {
    const selectingEnd = this.start && !this.end;
    if (iso < this.minDate || iso > this.maxDate) return { disabled: true };
    if (selectingEnd && iso > this.start) {
      return { disabled: iso > this.maxEndFor(this.start), unavailable: false };
    }
    // As a check-in date the night must be free and on or before the last check-in date.
    if (this.lastCheckIn && iso > this.lastCheckIn) return { disabled: true };
    return { disabled: this.unavailable.has(iso), unavailable: this.unavailable.has(iso) };
  }

  render() {
    const months = Array.from({ length: this.months }, (_, i) => addMonths(this.view, i));
    const canPrev = this.view > monthStart(this.minDate);
    const canNext = addMonths(this.view, this.months - 1) < monthStart(this.maxDate);
    const today = todayIso();
    this.el.innerHTML = `
      <div class="calendar__head">
        <button type="button" class="calendar__nav" data-nav="-1" ${canPrev ? '' : 'disabled'} aria-label="Previous month">${icon('chevron-left')}</button>
        <span class="visually-hidden" aria-live="polite">${months.map((m) => MONTH.format(parseIso(m))).join(', ')}</span>
        <button type="button" class="calendar__nav" data-nav="1" ${canNext ? '' : 'disabled'} aria-label="Next month">${icon('chevron-right')}</button>
      </div>
      <div class="calendar__months">
        ${months.map((m) => this.#month(m, today)).join('')}
      </div>`;
    this.#paintRange();
  }

  #month(first, today) {
    const d = parseIso(first);
    const offset = (d.getUTCDay() + 6) % 7; // Monday-first
    const days = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
    const cells = [];
    for (let i = 0; i < offset; i++) cells.push('<span></span>');
    for (let day = 1; day <= days; day++) {
      const iso = `${first.slice(0, 8)}${String(day).padStart(2, '0')}`;
      const st = this.#dayState(iso);
      const cls = ['calendar__day', st.unavailable ? 'is-unavailable' : '', iso === today ? 'is-today' : ''].join(' ');
      const label = `${LONG.format(parseIso(iso))}${st.unavailable ? ', unavailable' : ''}`;
      cells.push(`<button type="button" class="${cls}" data-date="${iso}" ${st.disabled || this.readOnly ? 'disabled' : ''} aria-label="${esc(label)}" tabindex="-1">${day}</button>`);
    }
    return `<div class="calendar__month">
      <p class="calendar__title">${MONTH.format(d)}</p>
      <div class="calendar__grid" role="grid">
        ${DOW.map((w) => `<span class="calendar__dow" aria-hidden="true">${w}</span>`).join('')}
        ${cells.join('')}
      </div></div>`;
  }

  #paintRange() {
    const end = this.end || (this.start && this.hover && this.hover > this.start ? this.hover : null);
    let focusable = null;
    this.el.querySelectorAll('[data-date]').forEach((b) => {
      const d = b.dataset.date;
      b.classList.toggle('is-start', d === this.start);
      b.classList.toggle('has-range', d === this.start && Boolean(end));
      b.classList.toggle('is-end', d === end);
      b.classList.toggle('in-range', Boolean(this.start && end && d > this.start && d < end));
      b.setAttribute('aria-pressed', String(d === this.start || d === this.end));
      if (!b.disabled && !focusable) focusable = b;
    });
    const active = this.el.querySelector('.is-start:not([disabled])') || focusable;
    if (active) active.tabIndex = 0;
  }

  #onClick(e) {
    const nav = e.target.closest('[data-nav]');
    if (nav) {
      this.view = addMonths(this.view, Number(nav.dataset.nav) * 1);
      this.render();
      this.onMonthChange?.(this.view);
      return;
    }
    const btn = e.target.closest('[data-date]');
    if (!btn || btn.disabled) return;
    this.select(btn.dataset.date);
  }

  select(iso) {
    if (!this.start || this.end || iso <= this.start) {
      this.start = iso;
      this.end = null;
    } else {
      this.end = iso;
    }
    this.hover = null;
    this.render();
    this.el.querySelector(`[data-date="${iso}"]`)?.focus();
    this.onChange(this.start, this.end);
  }

  clear() {
    this.start = null;
    this.end = null;
    this.render();
    this.onChange(null, null);
  }

  #onKey(e) {
    const btn = e.target.closest('[data-date]');
    if (!btn) return;
    const moves = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 };
    if (!(e.key in moves)) return;
    e.preventDefault();
    const target = addDays(btn.dataset.date, moves[e.key]);
    let el = this.el.querySelector(`[data-date="${target}"]`);
    if (!el && target >= this.minDate && target <= this.maxDate) {
      this.view = addMonths(this.view, moves[e.key] > 0 ? 1 : -1);
      this.render();
      el = this.el.querySelector(`[data-date="${target}"]`);
    }
    el?.focus();
  }
}

/**
 * A popover date-range picker bound to an anchor element.
 * Calls onChange(start, end) whenever the selection changes.
 */
export class DateRangePopover {
  constructor({ anchor, triggers, minDate, maxDate, lastCheckIn, maxNights = 30, unavailable = [], start, end, onChange, onDone }) {
    this.anchor = anchor;
    this.triggers = triggers;
    this.onChange = onChange || (() => {});
    this.onDone = onDone || (() => {});
    this.pop = document.createElement('div');
    this.pop.className = 'popover';
    this.pop.hidden = true;
    this.pop.setAttribute('role', 'dialog');
    this.pop.setAttribute('aria-label', 'Choose dates');
    this.pop.innerHTML = `<div data-cal></div>
      <div class="calendar__foot">
        <span data-summary>Select a check-in date</span>
        <span class="button-row"><button type="button" class="btn btn--outline btn--sm" data-clear>Clear</button><button type="button" class="btn btn--sm" data-done>Done</button></span>
      </div>`;
    anchor.append(this.pop);
    this.calendar = new RangeCalendar(this.pop.querySelector('[data-cal]'), {
      minDate, maxDate, lastCheckIn, maxNights, unavailable, start, end,
      onChange: (s, e) => {
        this.#summary(s, e);
        this.onChange(s, e);
        if (s && e) setTimeout(() => this.close(), 260);
      },
    });
    this.#summary(start, end);
    this.pop.querySelector('[data-clear]').addEventListener('click', () => this.calendar.clear());
    this.pop.querySelector('[data-done]').addEventListener('click', () => this.close());
    triggers.forEach((t) => t.addEventListener('click', (e) => { e.preventDefault(); this.toggle(t); }));
    this.outside = (e) => { if (!this.anchor.contains(e.target)) this.close(); };
    this.esc = (e) => { if (e.key === 'Escape') { this.close(); this.lastTrigger?.focus(); } };
    // Only one popover open at a time.
    document.addEventListener('lh:popover', (e) => { if (e.detail !== this.pop) this.close(); });
  }

  #summary(s, e) {
    const el = this.pop.querySelector('[data-summary]');
    el.textContent = s && e ? plural(nightsBetween(s, e), 'night') : s ? 'Now select a check-out date' : 'Select a check-in date';
  }

  toggle(trigger) { this.pop.hidden ? this.open(trigger) : this.close(); }

  open(trigger) {
    this.lastTrigger = trigger;
    document.dispatchEvent(new CustomEvent('lh:popover', { detail: this.pop }));
    this.pop.hidden = false;
    this.triggers.forEach((t) => t.setAttribute('aria-expanded', 'true'));
    document.addEventListener('pointerdown', this.outside);
    document.addEventListener('keydown', this.esc);
    (this.pop.querySelector('.is-start') || this.pop.querySelector('[data-date]:not([disabled])'))?.focus();
  }

  close() {
    if (this.pop.hidden) return;
    this.pop.hidden = true;
    this.triggers.forEach((t) => t.setAttribute('aria-expanded', 'false'));
    document.removeEventListener('pointerdown', this.outside);
    document.removeEventListener('keydown', this.esc);
    this.onDone(this.calendar.start, this.calendar.end);
  }
}
