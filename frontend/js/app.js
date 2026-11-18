// Shared page bootstrap: layout, session state, saved properties, motion and interactions.
import { api } from './api.js';
import { toast } from './components.js';
import { renderFooter, renderHeader, updateAccountLinks, updateHeaderCta } from './navigation.js';

let sessionPromise;
/** Current user (or null). Cached per page load. */
export function getSession() {
  sessionPromise ??= api.get('/auth/session').then((r) => r.user).catch(() => null);
  return sessionPromise;
}

let settingsPromise;
export function getSettings() {
  settingsPromise ??= api.get('/settings').catch(() => ({}));
  return settingsPromise;
}

// ------------------------------------------------------------ Saved properties
let savedIds = null;
async function loadSaved() {
  const user = await getSession();
  if (!user) return new Set();
  savedIds ??= new Set(await api.get('/me/saved/ids').catch(() => []));
  return savedIds;
}

/** Sync heart buttons inside root with the user's saved list. */
export async function applySaved(root = document) {
  const ids = await loadSaved();
  root.querySelectorAll('[data-save]').forEach((btn) => btn.setAttribute('aria-pressed', String(ids.has(Number(btn.dataset.save)))));
}

document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-save]');
  if (!btn) return;
  e.preventDefault();
  const user = await getSession();
  if (!user) {
    location.href = `/login?next=${encodeURIComponent(location.pathname + location.search)}`;
    return;
  }
  const id = Number(btn.dataset.save);
  const saving = btn.getAttribute('aria-pressed') !== 'true';
  btn.setAttribute('aria-pressed', String(saving));
  try {
    if (saving) await api.post(`/me/saved/${id}`);
    else await api.delete(`/me/saved/${id}`);
    const ids = await loadSaved();
    saving ? ids.add(id) : ids.delete(id);
    document.querySelectorAll(`[data-save="${id}"]`).forEach((b) => b.setAttribute('aria-pressed', String(saving)));
    toast(saving ? 'Saved to your list' : 'Removed from your saved list', 'success', 2500);
    document.dispatchEvent(new CustomEvent('saved:change', { detail: { id, saved: saving } }));
  } catch (err) {
    btn.setAttribute('aria-pressed', String(!saving));
    toast(err.message, 'error');
  }
});

// ------------------------------------------------------------ Share
document.addEventListener('click', async (e) => {
  const btn = e.target.closest('[data-share]');
  if (!btn) return;
  e.preventDefault();
  const url = new URL(btn.dataset.share, location.origin).href;
  const title = btn.dataset.title || document.title;
  try {
    if (navigator.share) await navigator.share({ title, url });
    else { await navigator.clipboard.writeText(url); toast('Link copied', 'success', 2000); }
  } catch { /* share sheet dismissed */ }
});

// ------------------------------------------------------------ Motion
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

let revealObserver;
/** Reveal elements with .reveal / .reveal-stagger once, as they scroll into view. */
export function observeReveals(root = document) {
  const items = root.querySelectorAll('.reveal:not(.is-visible), .reveal-stagger:not(.is-visible)');
  if (reduceMotion || !('IntersectionObserver' in window)) {
    items.forEach((el) => el.classList.add('is-visible'));
    return;
  }
  revealObserver ??= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        revealObserver.unobserve(entry.target);
      }
    }
  }, { rootMargin: '0px 0px -8% 0px', threshold: 0.08 });
  items.forEach((el) => revealObserver.observe(el));
}

// Pointer-follow light on interactive glass (fine pointers only).
if (window.matchMedia('(pointer: fine)').matches && !reduceMotion) {
  document.addEventListener('pointermove', (e) => {
    const el = e.target.closest?.('.glass--interactive');
    if (!el) return;
    const r = el.getBoundingClientRect();
    el.style.setProperty('--mx', `${e.clientX - r.left}px`);
    el.style.setProperty('--my', `${e.clientY - r.top}px`);
  }, { passive: true });
}

// Page transitions: browsers with cross-document View Transitions use CSS; others get a quick fade.
const supportsViewTransitions = 'onpagereveal' in window || CSS.supports?.('view-transition-name', 'none') && 'PageRevealEvent' in window;
if (!supportsViewTransitions && !reduceMotion) {
  document.documentElement.classList.add('page-enter');
  document.addEventListener('click', (e) => {
    const a = e.target.closest('a[href]');
    if (!a || e.defaultPrevented || e.metaKey || e.ctrlKey || e.shiftKey || a.target === '_blank' || a.hasAttribute('download')) return;
    const url = new URL(a.href, location.href);
    if (url.origin !== location.origin || url.pathname.startsWith('/api/') || (url.pathname === location.pathname && url.hash)) return;
    e.preventDefault();
    document.body.classList.add('is-leaving');
    setTimeout(() => { location.href = url.href; }, 200);
  });
  window.addEventListener('pageshow', () => document.body.classList.remove('is-leaving'));
}

// ------------------------------------------------------------ Bootstrap
export async function initPage({ footer = true } = {}) {
  const header = document.querySelector('[data-site-header]');
  if (header) renderHeader(header);
  const footerEl = document.querySelector('[data-site-footer]');
  getSession().then(updateAccountLinks);
  getSettings().then((s) => {
    updateHeaderCta(s);
    if (footer && footerEl) renderFooter(footerEl, s);
  });
  observeReveals();
}

/** Redirects to login if there is no session; resolves with the user otherwise. */
export async function requireLogin() {
  const user = await getSession();
  if (!user) {
    location.replace(`/login?next=${encodeURIComponent(location.pathname + location.search)}`);
    return new Promise(() => {});
  }
  return user;
}
