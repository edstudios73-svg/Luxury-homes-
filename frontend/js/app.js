// Shared page bootstrap: header, session state, sharing, motion and interactions.
import { api } from './api.js';
import { toast } from './components.js';
import { renderHeader } from './navigation.js';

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
export function initPage() {
  const header = document.querySelector('[data-site-header]');
  if (header) renderHeader(header);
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
