// Site header, menu sheet, mobile bottom navigation and footer.
import { esc, icon, safeUrl } from './utils.js';

const LINKS = [
  ['/', 'Residences'],
  ['/?category=luxury_apartment,serviced_apartment', 'Apartments'],
  ['/?category=modern_house,luxury_home', 'Houses'],
  ['/about', 'About'],
  ['/contact', 'Contact'],
];

export const brand = `<a class="brand" href="/" aria-label="Aurelia Residence, home">
  <span class="brand__mark" aria-hidden="true">A</span>
  <span class="brand__name">Aurelia<em>Residence</em></span></a>`;

function isCurrent(href) {
  const url = new URL(href, location.origin);
  const path = location.pathname === '/properties' ? '/' : location.pathname;
  if (url.pathname !== path) return false;
  if (url.pathname !== '/') return true;
  return (url.searchParams.get('category') || '') === (new URLSearchParams(location.search).get('category') || '');
}

export const whatsappHref = (number, text = '') => `https://wa.me/${String(number).replace(/\D/g, '')}${text ? `?text=${encodeURIComponent(text)}` : ''}`;

export function renderHeader(el) {
  el.className = 'site-header';
  el.innerHTML = `
    <div class="container">
      ${brand}
      <nav class="nav" aria-label="Main">
        <ul class="nav__list" role="list">
          ${LINKS.map(([href, label]) => `<li><a class="nav__link" href="${href}" ${isCurrent(href) ? 'aria-current="page"' : ''}>${label}</a></li>`).join('')}
        </ul>
      </nav>
      <div class="header-actions">
        <a class="btn btn--sm header-cta" href="/contact" data-header-cta>Contact us</a>
        <a class="icon-btn" href="/login" data-account-link aria-label="Log in">${icon('user')}</a>
        <button class="icon-btn header-menu menu-toggle-btn" type="button" aria-expanded="false" aria-controls="mobile-menu" aria-label="Open menu">${icon('menu')}</button>
      </div>
    </div>`;

  // The menu sheet lives outside the header: the header's backdrop-filter would otherwise
  // become the containing block for the fixed-position sheet.
  document.getElementById('mobile-menu')?.remove();
  const menu = document.createElement('div');
  menu.className = 'mobile-menu';
  menu.id = 'mobile-menu';
  menu.setAttribute('aria-label', 'Menu');
  menu.innerHTML = `<div class="mobile-menu__inner">
      <ul class="mobile-menu__list" role="list">
        ${LINKS.map(([href, label]) => `<li><a href="${href}" ${isCurrent(href) ? 'aria-current="page"' : ''}>${label}</a></li>`).join('')}
      </ul>
      <div class="mobile-menu__meta">
        <a href="/dashboard#bookings">My bookings</a><a href="/dashboard#saved">Saved</a>
        <a href="/privacy">Privacy</a><a href="/terms">Terms</a><a href="/cancellation-policy">Cancellation policy</a>
      </div></div>`;
  el.after(menu);

  // Bottom navigation for phones (an app-style tab bar)
  document.querySelector('.bottom-nav')?.remove();
  const bottom = document.createElement('nav');
  bottom.className = 'bottom-nav';
  bottom.setAttribute('aria-label', 'Quick navigation');
  const onHome = location.pathname === '/' || location.pathname === '/properties';
  const tabs = [['/', 'Home', 'home'], ['/dashboard#saved', 'Saved', 'heart'], ['/dashboard#bookings', 'Bookings', 'calendar'], ['/dashboard#profile', 'Profile', 'user']];
  bottom.innerHTML = tabs.map(([href, label, ic]) => `<a href="${href}" ${href === '/' && onHome ? 'aria-current="page"' : ''}><span class="bn-icon">${icon(ic)}</span>${label}</a>`).join('');
  document.body.append(bottom);
  document.body.classList.add('has-bottom-nav');

  const onScroll = () => el.classList.toggle('is-scrolled', window.scrollY > 24);
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });

  const toggle = el.querySelector('.menu-toggle-btn');
  const setOpen = (open) => {
    document.body.classList.toggle('menu-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    toggle.innerHTML = icon(open ? 'close' : 'menu');
    menu.toggleAttribute('inert', !open);
  };
  setOpen(false);
  toggle.addEventListener('click', () => setOpen(!document.body.classList.contains('menu-open')));
  menu.addEventListener('click', (e) => { if (e.target.closest('a')) setOpen(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('menu-open')) { setOpen(false); toggle.focus(); } });
}

export function updateAccountLinks(user) {
  document.querySelectorAll('[data-account-link]').forEach((a) => {
    const isStaff = user && (user.role === 'staff' || user.role === 'admin');
    a.href = !user ? '/login' : isStaff ? '/admin' : '/dashboard';
    a.setAttribute('aria-label', !user ? 'Log in' : isStaff ? 'Administration' : 'My account');
  });
}

/** Header call-to-action: WhatsApp when the company has configured a number. */
export function updateHeaderCta(settings) {
  const cta = document.querySelector('[data-header-cta]');
  if (cta && settings?.whatsapp_number) {
    cta.href = whatsappHref(settings.whatsapp_number);
    cta.target = '_blank';
    cta.rel = 'noopener';
    cta.textContent = 'WhatsApp us';
  }
}

export function renderFooter(el, settings = {}) {
  const year = new Date().getFullYear();
  const s = settings || {};
  const social = Object.entries(s.social_links || {}).filter(([, url]) => safeUrl(url));
  const contact = [
    s.contact_phone && `<li><a href="tel:${esc(s.contact_phone)}">${esc(s.contact_phone)}</a></li>`,
    s.contact_email && `<li><a href="mailto:${esc(s.contact_email)}">${esc(s.contact_email)}</a></li>`,
    s.whatsapp_number && `<li><a href="${esc(whatsappHref(s.whatsapp_number))}" rel="noopener" target="_blank">WhatsApp</a></li>`,
    s.office_address && `<li class="muted">${esc(s.office_address)}</li>`,
  ].filter(Boolean);
  el.className = 'site-footer';
  el.innerHTML = `
    <div class="container">
      <div class="footer-grid">
        <div class="footer-brand">
          ${brand}
          <p>Short stays in residences owned and managed by Aurelia Residence in Ghana.</p>
          ${social.length ? `<div class="socials">${social.map(([k, url]) => `<a href="${esc(url)}" target="_blank" rel="noopener" aria-label="${esc(k)}">${icon(k)}</a>`).join('')}</div>` : ''}
        </div>
        <div class="footer-col">
          <h4>Explore</h4>
          <ul>
            <li><a href="/">All residences</a></li>
            <li><a href="/about">About us</a></li>
            <li><a href="/contact">Contact &amp; FAQs</a></li>
            <li><a href="/dashboard">My bookings</a></li>
          </ul>
        </div>
        <div class="footer-col">
          <h4>Stay types</h4>
          <ul>
            <li><a href="/?category=luxury_apartment">Luxury apartments</a></li>
            <li><a href="/?category=serviced_apartment">Serviced apartments</a></li>
            <li><a href="/?category=modern_house">Modern houses</a></li>
            <li><a href="/?category=luxury_home">Luxury homes</a></li>
          </ul>
        </div>
        <div class="footer-col">
          <h4>Contact</h4>
          <ul>${contact.length ? contact.join('') : '<li class="muted">Contact details will be published here soon. Use the <a class="link" href="/contact">contact form</a> in the meantime.</li>'}</ul>
        </div>
      </div>
      <div class="footer-bottom">
        <p>© ${year} ${esc(s.company_name || 'Aurelia Residence')}. All rights reserved.</p>
        <nav aria-label="Legal">
          <a href="/privacy">Privacy policy</a>
          <a href="/terms">Terms and conditions</a>
          <a href="/cancellation-policy">Cancellation policy</a>
        </nav>
      </div>
    </div>`;
}
