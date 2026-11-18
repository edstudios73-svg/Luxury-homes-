// Site header, mobile menu and footer. Rendered once per page into placeholders.
import { esc, icon, safeUrl } from './utils.js';

const LINKS = [
  ['/', 'Home'],
  ['/properties', 'Explore Properties'],
  ['/about', 'About Us'],
  ['/contact', 'Contact'],
];

const brand = `<a class="brand" href="/" aria-label="Luxury Homes, home">
  <svg class="brand__mark" viewBox="0 0 32 32" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true"><path d="M5 27V12l11-7 11 7v15"/><path d="M11 27V16h10v11"/><path d="M2 27h28"/></svg>
  <span class="brand__name">Luxury Homes</span></a>`;

function isCurrent(href) {
  const p = location.pathname;
  return href === '/' ? p === '/' : p === href || p.startsWith(`${href}/`);
}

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
        <a class="nav__link account-link" href="/login" data-account-link>Login</a>
        <a class="btn btn--sm" href="/properties">Book Now</a>
        <button class="menu-toggle" type="button" aria-expanded="false" aria-controls="mobile-menu" aria-label="Open menu"><span></span></button>
      </div>
    </div>
`;

  // The mobile menu lives outside the header: the header's backdrop-filter would otherwise
  // become the containing block for the fixed-position sheet.
  const menuWrap = document.createElement('div');
  menuWrap.innerHTML = `
    <div class="mobile-menu" id="mobile-menu" aria-label="Menu">
      <ul class="mobile-menu__list" role="list">
        ${LINKS.map(([href, label]) => `<li><a href="${href}" ${isCurrent(href) ? 'aria-current="page"' : ''}>${label}</a></li>`).join('')}
        <li><a href="/login" data-account-link>Login</a></li>
      </ul>
      <div class="mobile-menu__actions">
        <a class="btn btn--lg btn--block" href="/properties">Book Now</a>
      </div>
    </div>`;
  document.getElementById('mobile-menu')?.remove();
  el.after(menuWrap.firstElementChild);

  // Frosted header on scroll
  const onScroll = () => el.classList.toggle('is-scrolled', window.scrollY > 24);
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });

  // Mobile menu
  const toggle = el.querySelector('.menu-toggle');
  const menu = document.getElementById('mobile-menu');
  const setOpen = (open) => {
    document.body.classList.toggle('menu-open', open);
    toggle.setAttribute('aria-expanded', String(open));
    toggle.setAttribute('aria-label', open ? 'Close menu' : 'Open menu');
    menu.toggleAttribute('inert', !open);
  };
  setOpen(false);
  toggle.addEventListener('click', () => setOpen(!document.body.classList.contains('menu-open')));
  menu.addEventListener('click', (e) => { if (e.target.closest('a')) setOpen(false); });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && document.body.classList.contains('menu-open')) { setOpen(false); toggle.focus(); } });
  window.matchMedia('(min-width: 1180px)').addEventListener('change', (mq) => { if (mq.matches) setOpen(false); });
}

export function updateAccountLinks(user) {
  document.querySelectorAll('[data-account-link]').forEach((a) => {
    if (!user) { a.textContent = 'Login'; a.href = `/login`; return; }
    const isStaff = user.role === 'staff' || user.role === 'admin';
    a.textContent = isStaff ? 'Admin' : 'My account';
    a.href = isStaff ? '/admin' : '/dashboard';
  });
}

export function renderFooter(el, settings = {}) {
  const year = new Date().getFullYear();
  const s = settings || {};
  const social = Object.entries(s.social_links || {}).filter(([, url]) => safeUrl(url));
  const contact = [
    s.contact_phone && `<li><a href="tel:${esc(s.contact_phone)}">${esc(s.contact_phone)}</a></li>`,
    s.contact_email && `<li><a href="mailto:${esc(s.contact_email)}">${esc(s.contact_email)}</a></li>`,
    s.whatsapp_number && `<li><a href="https://wa.me/${esc(s.whatsapp_number.replace(/\D/g, ''))}" rel="noopener" target="_blank">WhatsApp</a></li>`,
    s.office_address && `<li class="muted">${esc(s.office_address)}</li>`,
  ].filter(Boolean);
  el.className = 'site-footer';
  el.innerHTML = `
    <div class="container">
      <div class="footer-grid">
        <div class="footer-brand">
          ${brand}
          <p>Short stays in homes and apartments owned and managed by Luxury Homes in Ghana.</p>
          ${social.length ? `<div class="socials">${social.map(([k, url]) => `<a href="${esc(url)}" target="_blank" rel="noopener" aria-label="${esc(k)}">${icon(k)}</a>`).join('')}</div>` : ''}
        </div>
        <div class="footer-col">
          <h4>Explore</h4>
          <ul>
            <li><a href="/properties">All properties</a></li>
            <li><a href="/about">About us</a></li>
            <li><a href="/contact">Contact &amp; FAQs</a></li>
            <li><a href="/dashboard">My bookings</a></li>
          </ul>
        </div>
        <div class="footer-col">
          <h4>Stay types</h4>
          <ul>
            <li><a href="/properties?category=luxury_apartment">Luxury apartments</a></li>
            <li><a href="/properties?category=serviced_apartment">Serviced apartments</a></li>
            <li><a href="/properties?category=modern_house">Modern houses</a></li>
            <li><a href="/properties?category=luxury_home">Luxury homes</a></li>
          </ul>
        </div>
        <div class="footer-col">
          <h4>Contact</h4>
          <ul>${contact.length ? contact.join('') : '<li class="muted">Contact details will be published here soon. Use the <a class="link" href="/contact">contact form</a> in the meantime.</li>'}</ul>
        </div>
      </div>
      <div class="footer-bottom">
        <p>© ${year} ${esc(s.company_name || 'Luxury Homes')}. All rights reserved.</p>
        <nav aria-label="Legal">
          <a href="/privacy">Privacy policy</a>
          <a href="/terms">Terms and conditions</a>
          <a href="/cancellation-policy">Cancellation policy</a>
        </nav>
      </div>
    </div>`;
}
