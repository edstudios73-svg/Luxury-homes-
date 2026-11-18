// Reusable UI components: property cards, skeletons, toasts, modals, badges, empty states.
import { esc, icon, money, plural, safeUrl } from './utils.js';

/**
 * Property card. `contacts` (company settings) enables Call / Email / WhatsApp actions;
 * without configured contact details the card offers View details / Reserve instead.
 */
export function propertyCard(p, { saved = false, eager = false, contacts = null } = {}) {
  const img = p.cover_image;
  const url = `/properties/${encodeURIComponent(p.slug)}`;
  const c = contacts || {};
  const message = `Hello, I'm interested in ${p.name} (${location.origin}${url}).`;
  const actions = [
    c.contact_phone && `<a class="btn btn--outline" href="tel:${esc(c.contact_phone)}">${icon('phone')} Call</a>`,
    c.contact_email && `<a class="btn btn--outline" href="mailto:${esc(c.contact_email)}?subject=${encodeURIComponent(p.name)}&body=${encodeURIComponent(message)}">${icon('mail')} Email</a>`,
    c.whatsapp_number && `<a class="btn" href="https://wa.me/${esc(String(c.whatsapp_number).replace(/\D/g, ''))}?text=${encodeURIComponent(message)}" target="_blank" rel="noopener">${icon('whatsapp')} WhatsApp</a>`,
  ].filter(Boolean);
  const fallback = [`<a class="btn btn--outline" href="${url}">View details</a>`, `<a class="btn" href="${url}#book">Reserve</a>`];
  return `
  <article class="property-card" data-property-id="${p.id}">
    <div class="property-card__media">
      ${img ? `<img src="${esc(safeUrl(img.url))}" alt="${esc(img.alt)}" loading="${eager ? 'eager' : 'lazy'}" decoding="async" width="800" height="580">` : ''}
      <div class="property-card__tags">
        ${p.is_demo ? '<span class="tag tag--demo" title="Demonstration data, not a real listing">Demo listing</span>' : `<span class="tag">${esc(p.category_label)}</span>`}
        ${p.featured ? '<span class="tag tag--light">Signature</span>' : ''}
      </div>
      <button class="save-btn" type="button" data-save="${p.id}" aria-pressed="${saved}" aria-label="${saved ? 'Remove from saved' : 'Save'} ${esc(p.name)}">${icon('heart')}</button>
    </div>
    <div class="property-card__body">
      <p class="property-card__price"><strong>${money(p.nightly_rate)}</strong><span class="per">/ night</span><span class="mini-pill">Instant book</span></p>
      <h3 class="property-card__title"><a href="${url}">${esc(p.name)}</a></h3>
      <p class="property-card__loc">${icon('pin')} ${esc(p.area)}, ${esc(p.city)}</p>
      <div class="property-card__specs" aria-label="Property facts">
        <span class="mini-pill">${esc(p.property_type)}</span>
        <span>${icon('bed')} ${plural(p.bedrooms, 'Bed')}</span>
        <span>${icon('bath')} ${plural(p.bathrooms, 'Bath')}</span>
        <span>${icon('users')} ${p.max_guests} guests</span>
      </div>
      <div class="property-card__owner">
        <span class="avatar" aria-hidden="true">A</span><span>Aurelia Residence</span>
        <svg class="icon verified" aria-label="Managed by Aurelia Residence" role="img"><use href="/assets/icons/sprite.svg#verified"></use></svg>
        <button class="share-btn" type="button" data-share="${url}" data-title="${esc(p.name)}" aria-label="Share ${esc(p.name)}">${icon('share')}</button>
      </div>
      <div class="property-card__actions">${(actions.length ? actions : fallback).join('')}</div>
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
  setTimeout(() => {
    el.classList.add('is-leaving');
    el.addEventListener('animationend', () => el.remove(), { once: true });
  }, timeout);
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
    wrap.classList.add('is-closing');
    document.removeEventListener('keydown', onKey);
    setTimeout(() => {
      wrap.remove();
      if (!document.querySelector('.modal')) document.body.style.overflow = '';
      previous?.focus?.();
      onClose?.();
    }, 200);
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
