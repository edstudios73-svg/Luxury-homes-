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

// ------------------------------------------------------------ Static layout
// The site is intentionally static: no scroll reveals, page fades or motion effects.
// Kept so existing callers work: content marked .reveal is simply shown at once.
export function observeReveals(root = document) {
  root.querySelectorAll('.reveal:not(.is-visible), .reveal-stagger:not(.is-visible)').forEach((el) => el.classList.add('is-visible'));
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
