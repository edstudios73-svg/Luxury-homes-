// Formatting and DOM helpers.

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
/** Escape any untrusted text before inserting it into HTML templates. */
export const esc = (value) => String(value ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

/** Safe URL for src/href attributes: only same-origin paths or https URLs. */
export function safeUrl(url) {
  const s = String(url || '');
  if (s.startsWith('/') && !s.startsWith('//')) return s;
  if (/^https:\/\//.test(s)) return s;
  try { return new URL(s).origin === location.origin ? s : ''; } catch { return ''; }
}

export const icon = (name, cls = '') => `<svg class="icon ${cls}" aria-hidden="true" focusable="false"><use href="/assets/icons/sprite.svg#${name}"></use></svg>`;

const cedi = new Intl.NumberFormat('en-GH', { style: 'currency', currency: 'GHS', currencyDisplay: 'code', minimumFractionDigits: 0, maximumFractionDigits: 2 });
const cediExact = new Intl.NumberFormat('en-GH', { style: 'currency', currency: 'GHS', currencyDisplay: 'code', minimumFractionDigits: 2, maximumFractionDigits: 2 });
/** Amounts from the API are integer pesewas. */
export const money = (pesewas, exact = false) => (exact ? cediExact : cedi).format((Number(pesewas) || 0) / 100).replace(/ /g, ' ');

const dateFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });
const shortFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const weekdayFmt = new Intl.DateTimeFormat('en-GB', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const dateTimeFmt = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'Africa/Accra' });
export const parseIso = (iso) => new Date(`${iso}T00:00:00Z`);
export const formatDate = (iso) => (iso ? dateFmt.format(parseIso(iso.slice(0, 10))) : '');
export const formatShort = (iso) => (iso ? shortFmt.format(parseIso(iso)) : '');
export const formatWeekday = (iso) => (iso ? weekdayFmt.format(parseIso(iso)) : '');
/** Server timestamps are UTC 'YYYY-MM-DD HH:MM:SS' or ISO strings. */
export const formatDateTime = (ts) => {
  if (!ts) return '';
  const d = new Date(ts.includes('T') ? ts : `${ts.replace(' ', 'T')}Z`);
  return Number.isNaN(d.getTime()) ? '' : dateTimeFmt.format(d);
};
export const toIso = (d) => d.toISOString().slice(0, 10);
export const addDays = (iso, n) => toIso(new Date(parseIso(iso).getTime() + n * 86_400_000));
export const nightsBetween = (a, b) => Math.round((parseIso(b) - parseIso(a)) / 86_400_000);
export const todayIso = () => toIso(new Date());
export const isIsoDate = (v) => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(parseIso(v).getTime());
export const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export function dateRangeLabel(a, b) {
  if (!a) return '';
  if (!b) return formatShort(a);
  const sameYear = a.slice(0, 4) === b.slice(0, 4);
  return `${sameYear ? formatShort(a) : formatDate(a)} – ${formatDate(b)}`;
}

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];

export function debounce(fn, ms = 250) {
  let t;
  return (...args) => {
    clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export const params = () => new URLSearchParams(location.search);

/** Show server-side field errors next to inputs (matched by name). */
export function showFieldErrors(form, details) {
  clearFieldErrors(form);
  if (!details) return;
  let first = null;
  for (const [name, message] of Object.entries(details)) {
    const input = form.querySelector(`[name="${CSS.escape(name)}"]`);
    const field = input?.closest('.field');
    if (!field) continue;
    field.classList.add('has-error');
    input.setAttribute('aria-invalid', 'true');
    const el = document.createElement('p');
    el.className = 'field-error';
    el.id = `${input.id || name}-error`;
    el.textContent = message;
    input.setAttribute('aria-describedby', el.id);
    field.append(el);
    first ??= input;
  }
  first?.focus();
}

export function clearFieldErrors(form) {
  form.querySelectorAll('.field.has-error').forEach((f) => f.classList.remove('has-error'));
  form.querySelectorAll('.field-error').forEach((e) => e.remove());
  form.querySelectorAll('[aria-invalid]').forEach((i) => i.removeAttribute('aria-invalid'));
}

export function formData(form) {
  const out = {};
  for (const [k, v] of new FormData(form).entries()) out[k] = typeof v === 'string' ? v.trim() : v;
  return out;
}

/** Puts a button into a loading state while an async action runs. */
export async function withLoading(button, fn) {
  if (!button) return fn();
  button.classList.add('is-loading');
  button.disabled = true;
  const spinner = document.createElement('span');
  spinner.className = 'spinner';
  spinner.setAttribute('aria-hidden', 'true');
  button.append(spinner);
  button.setAttribute('aria-busy', 'true');
  try {
    return await fn();
  } finally {
    button.classList.remove('is-loading');
    button.disabled = false;
    button.removeAttribute('aria-busy');
    spinner.remove();
  }
}

export const CATEGORY_LABELS = {
  luxury_apartment: 'Luxury Apartments',
  serviced_apartment: 'Serviced Apartments',
  modern_house: 'Modern Houses',
  luxury_home: 'Luxury Homes',
};
