// Site header: the logo (→ landing page) and a two-item segmented navigation (Residences, Bookings).
// The site intentionally has no footer, menu, saved or profile pages.
import { icon } from './utils.js';

export const brand = `<a class="brand" href="/" aria-label="Aurelia Residence, home"><img class="brand__logo" src="/assets/brand/logo-160.webp" alt="Aurelia Residence" width="378" height="160" decoding="async" fetchpriority="high"></a>`;

const BOOKING_PATHS = ['/bookings', '/booking', '/confirmation', '/payment-callback', '/payment-sandbox'];

export function renderHeader(el) {
  const path = location.pathname;
  const inBookings = BOOKING_PATHS.includes(path);
  const onResidences = path === '/residences' || path.startsWith('/properties/');
  el.className = 'site-header';
  el.innerHTML = `
    <div class="container">
      ${brand}
      <nav class="segnav" aria-label="Main">
        <a href="/residences" ${onResidences ? 'aria-current="page"' : ''}>${icon('home')}<span>Residences</span></a>
        <a href="/bookings" ${inBookings ? 'aria-current="page"' : ''}>${icon('calendar')}<span>Bookings</span></a>
      </nav>
    </div>`;
  const onScroll = () => el.classList.toggle('is-scrolled', window.scrollY > 12);
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });
}
