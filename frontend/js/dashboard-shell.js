// Shared dashboard shell: sidebar navigation, mobile drawer and a small hash router.
import { api } from './api.js';
import { esc, icon } from './utils.js';

/**
 * @param {{items: {id: string, label: string, icon: string, count?: number, section?: string}[],
 *          user: object, views: Record<string, (ctx: {view: HTMLElement, arg: string|null}) => any>, fallback: string}} opts
 */
export function createShell({ items, user, views, fallback }) {
  const nav = document.getElementById('sidebar-nav');
  const sidebar = document.getElementById('sidebar');
  const backdrop = document.getElementById('sidebar-backdrop');
  const toggle = document.getElementById('sidebar-toggle');
  const view = document.getElementById('view');

  const renderNav = () => {
    let lastSection = null;
    nav.innerHTML = items.map((it) => {
      const label = it.section && it.section !== lastSection ? `<p class="sidebar__label">${esc(it.section)}</p>` : '';
      lastSection = it.section ?? lastSection;
      return `${label}<a class="sidebar__link" href="#${it.id}" data-nav="${it.id}">${icon(it.icon)}<span>${esc(it.label)}</span>${it.count ? `<span class="sidebar__count">${it.count}</span>` : ''}</a>`;
    }).join('');
  };
  renderNav();

  document.getElementById('sidebar-user').innerHTML = `
    <div><strong>${esc(user.full_name)}</strong><br><span>${esc(user.email)}</span></div>
    <div class="button-row">
      <a class="btn btn--outline btn--sm" href="/">Website</a>
      <button class="btn btn--outline btn--sm" type="button" data-logout>${icon('logout')} Log out</button>
    </div>`;

  const setOpen = (open) => {
    sidebar.classList.toggle('is-open', open);
    backdrop.classList.toggle('is-open', open);
    toggle.setAttribute('aria-expanded', String(open));
  };
  toggle.addEventListener('click', () => setOpen(!sidebar.classList.contains('is-open')));
  backdrop.addEventListener('click', () => setOpen(false));
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') setOpen(false); });

  document.addEventListener('click', async (e) => {
    if (e.target.closest('[data-reload]')) return location.reload();
    if (!e.target.closest('[data-logout]')) return;
    await api.post('/auth/logout').catch(() => {});
    location.href = '/';
  });

  let routeSeq = 0;
  async function route() {
    // Only the latest navigation may draw: a slower, earlier section must not overwrite it.
    const token = ++routeSeq;
    const live = () => token === routeSeq;
    const guarded = new Proxy(view, {
      set(target, key, value) { if (live()) target[key] = value; return true; },
      get(target, key) { const v = target[key]; return typeof v === 'function' ? v.bind(target) : v; },
    });
    const [id, ...rest] = location.hash.replace(/^#/, '').split('/');
    const name = views[id] ? id : fallback;
    const arg = rest.length ? decodeURIComponent(rest.join('/')) : null;
    document.querySelectorAll('[data-nav], [data-tab]').forEach((a) => {
      const match = (a.dataset.nav || a.dataset.tab) === name;
      if (match) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
    });
    setOpen(false);
    view.innerHTML = '<div class="loader" role="status"><span class="spinner" aria-hidden="true"></span><span>Loading…</span></div>';
    try {
      await views[name]({ view: guarded, arg });
      if (!live()) return;
      view.firstElementChild?.classList.add('view');
    } catch (err) {
      if (!live()) return;
      view.innerHTML = `<div class="empty"><h3>This section could not be loaded</h3><p>${esc(err.message)}</p><button class="btn btn--outline" type="button" data-reload>Reload</button></div>`;
    }
    if (document.activeElement === document.body || sidebar.contains(document.activeElement)) view.focus({ preventScroll: true });
    window.scrollTo({ top: 0 });
  }
  window.addEventListener('hashchange', route);

  return {
    route,
    setCount(id, count) {
      const item = items.find((i) => i.id === id);
      if (!item) return;
      item.count = count;
      renderNav();
      const current = location.hash.slice(1).split('/')[0] || fallback;
      nav.querySelector(`[data-nav="${current}"]`)?.setAttribute('aria-current', 'page');
    },
  };
}

export function statCard(label, value, iconName, note = '') {
  return `<div class="stat glass glass--card">
    <p class="stat__label">${icon(iconName)} ${esc(label)}</p>
    <p class="stat__value">${esc(value)}</p>
    ${note ? `<p class="stat__note">${esc(note)}</p>` : ''}
  </div>`;
}
