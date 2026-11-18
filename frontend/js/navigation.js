// Site header: the wordmark and a two-item segmented navigation (Home, Bookings).
// The site intentionally has no footer, menu, saved or profile pages.
import { icon } from './utils.js';

export const brand = `<a class="brand" href="/" aria-label="Aurelia Residence, home">
  <span class="brand__mark" aria-hidden="true">A</span>
  <span class="brand__name">Aurelia<em>Residence</em></span></a>`;

const BOOKING_PATHS = ['/bookings', '/booking', '/confirmation', '/payment-callback', '/payment-sandbox', '/login', '/register', '/forgot-password', '/reset-password', '/verify-email'];

export function renderHeader(el) {
  const path = location.pathname;
  const inBookings = BOOKING_PATHS.includes(path);
  const onHome = path === '/' || path === '/properties' || path.startsWith('/properties/');
  el.className = 'site-header';
  el.innerHTML = `
    <div class="container">
      ${brand}
      <nav class="segnav" aria-label="Main">
        <a href="/" ${onHome ? 'aria-current="page"' : ''}>${icon('home')}<span>Home</span></a>
        <a href="/bookings" ${inBookings ? 'aria-current="page"' : ''}>${icon('calendar')}<span>Bookings</span></a>
      </nav>
    </div>`;
  const onScroll = () => el.classList.toggle('is-scrolled', window.scrollY > 12);
  onScroll();
  window.addEventListener('scroll', onScroll, { passive: true });
}
