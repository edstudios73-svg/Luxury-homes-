// Reusable UI components: property cards, skeletons, toasts, modals, badges, empty states.
import { esc, icon, money, plural, safeUrl } from './utils.js';

// Site photos (/assets/images/library|residences/...) ship as WebP plus a 720px phone copy in sm/.
const SITE_PHOTO = /^(\/assets\/images\/(?:library|residences\/[\w-]+)\/)([\w.-]+)\.jpg$/;

// Uploaded property photos (Supabase Storage, served full-size) are resized and converted to WebP on
// the fly by Netlify's Image CDN, so cards and galleries download small images instead of 1–3 MB JPEGs.
const nfImage = (url, w) => `/.netlify/images?url=${encodeURIComponent(url)}&w=${w}&fm=webp&q=72&fit=cover`;
const isRemote = (url) => /^https?:\/\//i.test(url);

/** Lighter source for a photo: WebP for site photos, a resized Netlify image for uploads. */
export function photoUrl(url, { small = false } = {}) {
  const safe = safeUrl(url);
  const m = safe.match(SITE_PHOTO);
  if (m) return `${m[1]}${small ? 'sm/' : ''}${m[2]}.webp`;
  if (isRemote(safe)) return nfImage(safe, small ? 480 : 960);
  return safe;
}

/** srcset attribute (phone + full size) for a site photo or an uploaded photo, or '' otherwise. */
export function photoSrcset(url, sizes = '100vw') {
  const safe = safeUrl(url);
  if (SITE_PHOTO.test(safe)) return ` srcset="${esc(photoUrl(safe, { small: true }))} 800w, ${esc(photoUrl(safe))} 1400w" sizes="${sizes}"`;
  if (isRemote(safe)) return ` srcset="${esc(nfImage(safe, 480))} 480w, ${esc(nfImage(safe, 960))} 960w, ${esc(nfImage(safe, 1400))} 1400w" sizes="${sizes}"`;
  return '';
}

/** <img> using the WebP and phone-sized variants when they exist. */
export function responsiveImg(img, { eager = false, sizes = '100vw', cls = '' } = {}) {
  return `<img class="${cls}" src="${esc(photoUrl(img.url))}"${photoSrcset(img.url, sizes)} alt="${esc(img.alt)}" loading="${eager ? 'eager' : 'lazy'}" fetchpriority="${eager ? 'high' : 'low'}" decoding="async" width="800" height="580">`;
}

/** Property card: photo, price, name, location, specs and two actions (view, reserve). */
export function propertyCard(p, { eager = false } = {}) {
  const img = p.cover_image;
  const url = `/properties/${encodeURIComponent(p.slug)}`;
  return `
  <article class="property-card" data-property-id="${p.id}">
    <div class="property-card__media">
      ${img ? responsiveImg(img, { eager, sizes: '(min-width: 1180px) 25vw, (min-width: 640px) 50vw, 100vw' }) : ''}
      <div class="property-card__tags">
        ${p.is_demo ? '<span class="tag tag--demo" title="Demonstration data, not a real listing">Demo listing</span>' : `<span class="tag">${esc(p.category_label)}</span>`}
        ${p.featured ? '<span class="tag tag--light">Signature</span>' : ''}
      </div>
      <button class="save-btn" type="button" data-share="${url}" data-title="${esc(p.name)}" aria-label="Share ${esc(p.name)}">${icon('share')}</button>
    </div>
    <div class="property-card__body">
      <p class="property-card__price"><strong>${money(p.nightly_rate)}</strong><span class="per">/ night</span>${p.is_demo ? '' : '<span class="mini-pill">Instant book</span>'}</p>
      <h3 class="property-card__title"><a href="${url}">${esc(p.name)}</a></h3>
      <p class="property-card__loc">${icon('pin')} ${esc(p.area)}, ${esc(p.city)}</p>
      <div class="property-card__specs" aria-label="Property facts">
        <span>${icon('bed')} ${plural(p.bedrooms, 'Bed')}</span>
        <span>${icon('bath')} ${plural(p.bathrooms, 'Bath')}</span>
        <span>${icon('users')} ${p.max_guests} guests</span>
      </div>
      <div class="property-card__actions">
        <a class="btn btn--outline" href="${url}">View residence</a>
        ${p.is_demo ? '' : `<a class="btn" href="${url}#book">Reserve</a>`}
      </div>
    </div>
  </article>`;
}

export const skeletonCards = (n = 3) =>
  Array.from({ length: n }, () => `
    <div class="skeleton-card" aria-hidden="true">
      <div class="skeleton skeleton--media"></div>
      <div class="skeleton skeleton--line w-40" style="height:20px;margin-top:var(--space-4)"></div>
      <div class="skeleton skeleton--line"></div>
      <div class="skeleton skeleton--line w-60"></div>
      <div class="skeleton skeleton--line w-40"></div>
    </div>`).join('');

export const loader = (label = 'Loading') => `<div class="loader" role="status"><span class="spinner" aria-hidden="true"></span><span>${esc(label)}…</span></div>`;

export function emptyState({ title, text, action = '' }) {
  return `<div class="empty"><h3>${esc(title)}</h3><p>${esc(text)}</p>${action}</div>`;
}

export function statusBadge(status, label) {
  const text = label || String(status).replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
  return `<span class="badge badge--${esc(status)}">${esc(text)}</span>`;
}

export function stars(n) {
  return `<span class="stars" aria-label="${n} out of 5 stars">${Array.from({ length: 5 }, (_, i) => icon('star', i < n ? 'icon--fill' : '')).join('')}</span>`;
}

// ------------------------------------------------------------------ Toasts
let stack;
export function toast(message, type = 'info', timeout = 4500) {
  if (!stack) {
    stack = document.createElement('div');
    stack.className = 'toast-stack';
    stack.setAttribute('role', 'status');
    stack.setAttribute('aria-live', 'polite');
    document.body.append(stack);
  }
  const el = document.createElement('div');
  el.className = `toast toast--${type}`;
  el.innerHTML = `${icon(type === 'error' ? 'alert' : type === 'success' ? 'check' : 'info')}<span>${esc(message)}</span>`;
  stack.append(el);
  setTimeout(() => el.remove(), timeout);
}

// ------------------------------------------------------------------ Modal
/**
 * Opens an accessible modal. `content` is trusted HTML built with esc().
 * Returns { el, close }. Focus is trapped and restored on close.
 */
export function openModal({ title, content, wide = false, onClose } = {}) {
  const previous = document.activeElement;
  const wrap = document.createElement('div');
  wrap.className = 'modal';
  wrap.innerHTML = `
    <div class="modal__backdrop" data-close></div>
    <div class="modal__panel glass ${wide ? 'modal__panel--wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="modal-title">
      <button class="btn btn--ghost btn--icon modal__close" type="button" data-close aria-label="Close">${icon('close')}</button>
      <h2 class="modal__title" id="modal-title">${esc(title)}</h2>
      <div class="modal__body">${content}</div>
    </div>`;
  document.body.append(wrap);
  document.body.style.overflow = 'hidden';
  const panel = wrap.querySelector('.modal__panel');
  const focusables = () => [...panel.querySelectorAll('a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])')];
  (focusables()[1] || focusables()[0])?.focus();

  function close() {
    document.removeEventListener('keydown', onKey);
    wrap.remove();
    if (!document.querySelector('.modal')) document.body.style.overflow = '';
    previous?.focus?.();
    onClose?.();
  }
  function onKey(e) {
    if (e.key === 'Escape') close();
    if (e.key === 'Tab') {
      const f = focusables();
      if (!f.length) return;
      if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f.at(-1).focus(); }
      else if (!e.shiftKey && document.activeElement === f.at(-1)) { e.preventDefault(); f[0].focus(); }
    }
  }
  document.addEventListener('keydown', onKey);
  wrap.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
  return { el: wrap, panel, close };
}

/** Promise-based confirmation dialog. */
export function confirmDialog({ title, text, confirmLabel = 'Confirm', danger = false, input = null }) {
  return new Promise((resolve) => {
    let settled = false;
    const m = openModal({
      title,
      content: `<p class="muted">${esc(text)}</p>
        ${input ? `<div class="field" style="margin-top:var(--space-5)"><label for="confirm-input">${esc(input.label)}</label><textarea class="textarea" id="confirm-input" rows="3" maxlength="500" placeholder="${esc(input.placeholder || '')}"></textarea></div>` : ''}
        <div class="modal__actions">
          <button class="btn btn--outline" type="button" data-close>Keep it</button>
          <button class="btn ${danger ? 'btn--danger' : ''}" type="button" data-confirm>${esc(confirmLabel)}</button>
        </div>`,
      onClose: () => { if (!settled) resolve(null); },
    });
    m.el.querySelector('[data-confirm]').addEventListener('click', () => {
      settled = true;
      const value = input ? m.el.querySelector('#confirm-input').value.trim() : true;
      m.close();
      resolve(value === '' && input ? '' : value);
    });
  });
}
