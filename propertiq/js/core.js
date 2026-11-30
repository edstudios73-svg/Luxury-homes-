// Shared helpers for every Propertiq page: the header, the mobile tab bar, property cards, prices,
// contact links (call, WhatsApp, email), distances, and the "Book a viewing" form.
import { COMPANY, PROPERTIES } from './data.js';

export { COMPANY, PROPERTIES };

export const $ = (sel, root = document) => root.querySelector(sel);
export const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
export const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
export const icon = (name, cls = '') => `<svg class="icon ${cls}" aria-hidden="true" focusable="false"><use href="/assets/icons/sprite.svg#${name}"></use></svg>`;

const digits = (phone) => String(phone || '').replace(/\D/g, '');
export const SITE = location.origin;
export const urlFor = (p) => `/properties/${p.slug}`;

// --------------------------------------------------------------------------- Labels
const TYPE = { townhouse: 'Townhouse', apartment: 'Apartment', house: 'House', commercial: 'Offices & stores', land: 'Land' };
const STAGE = { off_plan: 'Off-plan', under_construction: 'Under construction', ready: 'Ready to move in', completed: 'Completed' };
export const typeLabel = (p) => TYPE[p.type] || '';
export const stageLabel = (p) => (p.coming_soon ? 'Coming soon' : STAGE[p.stage] || '');
export const purposeLabel = (p) => (p.purpose === 'sale' ? 'For sale' : p.purpose === 'rent' ? 'For rent' : '');
export const placeLabel = (p) => [p.location?.area, p.location?.city].filter(Boolean).join(', ') || p.location?.city || 'Accra';
export const company = (p) => (p.listed_by ? p.listed_by : COMPANY);

// ---------------------------------------------------------------------------- Prices
const num = (n) => Number(n).toLocaleString('en-GH', { maximumFractionDigits: 0 });
export function priceText(p, { short = false } = {}) {
  if (p.coming_soon) return 'Coming soon';
  const pr = p.price || {};
  if (pr.on_request || !pr.amount) return 'Price on request';
  const amount = short ? shortNum(pr.amount) : num(pr.amount);
  const per = pr.period === 'month' ? (short ? '/mo' : '/month') : pr.period === 'year' ? (short ? '/yr' : '/year') : '';
  return `${pr.currency || 'GHS'} ${amount}${per}`;
}
function shortNum(n) {
  if (n >= 1e6) return `${+(n / 1e6).toFixed(2)}M`;
  if (n >= 1e3) return `${+(n / 1e3).toFixed(1)}k`;
  return String(n);
}
export const money = (amount, currency) => `${currency} ${num(amount)}`;

// ------------------------------------------------------------------------- Key facts
export function specs(p) {
  const out = [];
  if (typeLabel(p)) out.push(['building', typeLabel(p)]);
  if (p.bedrooms != null && p.bedrooms !== '') {
    const b = p.bedrooms;
    out.push(['bed', typeof b === 'number' ? `${b} ${b === 1 ? 'Bed' : 'Beds'}` : `${b} Beds`]);
  }
  if (p.bathrooms) out.push(['bath', `${p.bathrooms} ${p.bathrooms === 1 ? 'Bath' : 'Baths'}`]);
  if (p.size) out.push(['expand', p.size.min === p.size.max || !p.size.max ? `${p.size.min} m²` : `${p.size.min}–${p.size.max} m²`]);
  return out;
}

// --------------------------------------------------------------------------- Contact
export function waLink(text, phone = COMPANY.whatsapp || COMPANY.phone) {
  return `https://wa.me/${digits(phone)}${text ? `?text=${encodeURIComponent(text)}` : ''}`;
}
export const telLink = (phone = COMPANY.phone) => `tel:+${digits(phone)}`;
export const mailLink = (subject, body, email = COMPANY.email) => `mailto:${email}?subject=${encodeURIComponent(subject)}${body ? `&body=${encodeURIComponent(body)}` : ''}`;
export const askText = (p) => p.coming_soon
  ? `Hello, please tell me about "${p.title}" (${SITE}${urlFor(p)}).`
  : `Hello, I'm interested in "${p.title}" (${SITE}${urlFor(p)}). Is it still available?`;

export function contactButtons(p, { compact = true } = {}) {
  const c = company(p);
  return `<a class="btn btn--ghost btn--sm" href="${telLink(c.phone)}">${icon('phone')}${compact ? '<span>Call</span>' : 'Call'}</a>
    <a class="btn btn--ghost btn--sm" href="${esc(mailLink(p.title, `Hello, I'm interested in "${p.title}" (${SITE}${urlFor(p)}).`, c.email))}">${icon('mail')}<span>Email</span></a>
    <a class="btn btn--sm" href="${esc(waLink(askText(p), c.whatsapp || c.phone))}" target="_blank" rel="noopener">${icon('whatsapp')}<span>WhatsApp</span></a>`;
}

// ------------------------------------------------------------------------- Distances
export function distanceKm(a, b) {
  const R = 6371;
  const rad = (d) => (d * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
export const distanceText = (km) => (km < 1 ? `${Math.round(km * 1000)} m away` : `${km < 10 ? km.toFixed(1) : Math.round(km)} km away`);
export const hasPlace = (p) => Number.isFinite(p.location?.lat) && Number.isFinite(p.location?.lng);

const HERE_KEY = 'piq-here';
/** The visitor's position, kept for the session so every page can show distances. */
export function savedHere() {
  try { const v = JSON.parse(sessionStorage.getItem(HERE_KEY)); return v && Number.isFinite(v.lat) ? v : null; } catch { return null; }
}
export function locateMe() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) { reject(new Error('Your browser cannot share your location.')); return; }
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const here = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        try { sessionStorage.setItem(HERE_KEY, JSON.stringify(here)); } catch { /* private mode */ }
        resolve(here);
      },
      (err) => reject(new Error(err.code === 1 ? 'Location is turned off for this site. Allow it in your browser to see distances.' : 'We could not find your location. Try again.')),
      { enableHighAccuracy: false, timeout: 12000, maximumAge: 300000 },
    );
  });
}
export const directionsUrl = (p, from) => `https://www.google.com/maps/dir/?api=1${from ? `&origin=${from.lat},${from.lng}` : ''}&destination=${p.location.lat},${p.location.lng}`;

// ------------------------------------------------------------------------------ Cards
export function propertyCard(p, { here = null } = {}) {
  const photo = p.photos?.[0];
  const tags = !p.coming_soon && stageLabel(p) ? `<span class="tag">${esc(stageLabel(p))}</span>` : '';
  const dist = here && hasPlace(p) ? `<span class="pq-dist">${icon('compass')}${esc(distanceText(distanceKm(here, p.location)))}</span>` : '';
  const c = company(p);
  return `<article class="property-card pq-card${p.coming_soon ? ' pq-card--soon' : ''}">
    <div class="property-card__media">
      ${photo ? `<img src="${esc(photo.thumb || photo.src)}" alt="${esc(photo.alt || p.title)}" loading="lazy" decoding="async">`
        : `<div class="pq-mono" aria-hidden="true"><span>${esc(p.title.charAt(0))}</span></div>`}
      <div class="property-card__tags">${tags}</div>
    </div>
    <div class="property-card__body">
      <div class="property-card__price"><strong>${esc(priceText(p))}</strong>${purposeLabel(p) ? `<span class="mini-pill">${purposeLabel(p)}</span>` : ''}${dist}</div>
      <h3 class="property-card__title"><a href="${urlFor(p)}">${esc(p.title)}</a></h3>
      <p class="property-card__loc">${icon('pin')}<span>${esc(p.location ? placeLabel(p) : (p.summary || 'Accra'))}</span></p>
      ${specs(p).length ? `<div class="property-card__specs">${specs(p).map(([i, t]) => `<span>${icon(i)}${esc(t)}</span>`).join('')}</div>` : ''}
      <div class="property-card__owner"><span class="avatar">${esc(initials(c.name))}</span><span>${esc(c.name)}</span>${icon('verified', 'verified')}</div>
      <div class="property-card__actions">${contactButtons(p)}</div>
    </div>
  </article>`;
}
export const initials = (name) => String(name || '').split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join('').toUpperCase();

// ------------------------------------------------------------------- Header and tabs
const NAV = [
  ['/', 'Properties', 'home', (u) => u.pathname === '/' && !u.searchParams.get('cat') || u.pathname.startsWith('/properties/')],
  ['/?cat=sale', 'For sale', 'tag', (u) => u.pathname === '/' && u.searchParams.get('cat') === 'sale'],
  ['/?cat=rent', 'For rent', 'key', (u) => u.pathname === '/' && u.searchParams.get('cat') === 'rent'],
  ['/map', 'Map', 'compass', (u) => u.pathname === '/map'],
  ['/agents', 'Agents & companies', 'users', (u) => u.pathname === '/agents'],
];
const TABS = [['/', 'Home', 'home', ['/', '/properties/']], ['/map', 'Map', 'compass', ['/map']], ['/agents', 'Agents', 'users', ['/agents']], ['/profile', 'Profile', 'user', ['/profile']]];

export function renderShell() {
  const u = new URL(location.href);
  const header = document.querySelector('[data-site-header]');
  if (header) {
    header.className = 'site-header pq-header';
    header.innerHTML = `<div class="container">
      <a class="brand" href="/" aria-label="Propertiq, home"><img class="brand__logo pq-logo" src="/assets/brand/propertiq-logo.webp" alt="Propertiq" decoding="async" fetchpriority="high"></a>
      <nav class="segnav pq-nav" aria-label="Main">${NAV.map(([href, label, ic, on]) => `<a href="${href}" ${on(u) ? 'aria-current="page"' : ''}>${icon(ic)}<span>${label}</span></a>`).join('')}</nav>
      <div class="pq-header__actions">
        <a class="round-btn" href="${esc(waLink())}" target="_blank" rel="noopener" aria-label="WhatsApp us">${icon('whatsapp')}</a>
        <a class="round-btn pq-desktop" href="/profile" aria-label="Profile: sign in or list a property" ${u.pathname === '/profile' ? 'aria-current="page"' : ''}>${icon('user')}</a>
        <a class="round-btn" href="${telLink()}" aria-label="Call us">${icon('phone')}</a>
      </div>
    </div>`;
    const onScroll = () => header.classList.toggle('is-scrolled', window.scrollY > 12);
    onScroll();
    window.addEventListener('scroll', onScroll, { passive: true });
  }
  const tabs = document.querySelector('[data-tabbar]');
  if (tabs) {
    tabs.className = 'pq-tabbar';
    tabs.setAttribute('aria-label', 'Sections');
    tabs.innerHTML = TABS.map(([href, label, ic, paths]) => {
      const on = paths.some((p) => (p === '/' ? u.pathname === '/' : u.pathname.startsWith(p)));
      return `<a href="${href}" ${on ? 'aria-current="page"' : ''}>${icon(ic)}<span>${label}</span></a>`;
    }).join('');
  }
  const foot = document.querySelector('[data-site-footer]');
  if (foot) {
    foot.className = 'pq-footer';
    foot.innerHTML = `<div class="container">
      <img src="/assets/brand/propertiq-logo.webp" alt="Propertiq" class="pq-footer__logo" loading="lazy">
      <p>Homes, apartments, offices and stores in Accra, with prices, floor plans, brochures and full galleries.</p>
      <p class="pq-footer__contact"><a href="${telLink()}">${esc(COMPANY.phone)}</a> · <a href="mailto:${esc(COMPANY.email)}">${esc(COMPANY.email)}</a></p>
      <p class="pq-footer__contact">${esc(COMPANY.location)}</p>
      <nav class="pq-footer__nav" aria-label="Footer"><a href="/">Properties</a><a href="/map">Map</a><a href="/agents">Agents & companies</a><a href="/profile">List a property</a></nav>
      <p class="pq-footer__small">© ${new Date().getFullYear()} Propertiq. Map data © OpenStreetMap contributors.</p>
    </div>`;
  }
}

// ------------------------------------------------------------------------ Small UI
export function toast(message) {
  let el = document.querySelector('.pq-toast');
  if (!el) { el = document.createElement('div'); el.className = 'toast pq-toast'; el.setAttribute('role', 'status'); document.body.append(el); }
  el.textContent = message;
  el.classList.add('is-on');
  clearTimeout(el._t);
  el._t = setTimeout(() => el.classList.remove('is-on'), 3200);
}

export async function share(p) {
  const url = `${SITE}${urlFor(p)}`;
  if (navigator.share) { try { await navigator.share({ title: p.title, text: p.summary || p.title, url }); return; } catch { return; } }
  try { await navigator.clipboard.writeText(url); toast('Link copied.'); } catch { prompt('Copy this link', url); }
}

/** A dialog in Aurelia's glass style. Returns {el, close}. */
export function openDialog({ title, body, wide = false }) {
  const wrap = document.createElement('div');
  wrap.className = 'pq-dialog';
  wrap.innerHTML = `<div class="pq-dialog__backdrop" data-close></div>
    <div class="pq-dialog__panel glass${wide ? ' pq-dialog__panel--wide' : ''}" role="dialog" aria-modal="true" aria-labelledby="pq-dialog-title">
      <div class="pq-dialog__head"><h2 id="pq-dialog-title">${esc(title)}</h2><button class="round-btn" type="button" data-close aria-label="Close">${icon('close')}</button></div>
      <div class="pq-dialog__body">${body}</div>
    </div>`;
  const last = document.activeElement;
  document.body.append(wrap);
  document.body.style.overflow = 'hidden';
  const close = () => { wrap.remove(); document.body.style.overflow = ''; document.removeEventListener('keydown', onKey); last?.focus?.(); };
  const onKey = (e) => { if (e.key === 'Escape') close(); };
  document.addEventListener('keydown', onKey);
  wrap.addEventListener('click', (e) => { if (e.target.closest('[data-close]')) close(); });
  requestAnimationFrame(() => (wrap.querySelector('input, select, textarea, button:not([data-close])') || wrap.querySelector('[data-close]'))?.focus());
  return { el: wrap, close };
}

/** "Book a viewing": collects a few details and sends them on WhatsApp (or email). Nothing is stored. */
export function bookViewing(p) {
  const c = company(p);
  const today = new Date().toISOString().slice(0, 10);
  const d = openDialog({
    title: 'Book a viewing',
    body: `<p class="muted pq-dialog__lede">${esc(p.title)} · ${esc(placeLabel(p))}. ${esc(c.name)} will confirm the time with you.</p>
      <form class="pq-form" id="viewing-form" novalidate>
        <div class="field"><label class="label" for="v-name">Your name</label><input class="input" id="v-name" name="name" autocomplete="name" required></div>
        <div class="field"><label class="label" for="v-phone">Phone or WhatsApp number</label><input class="input" id="v-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="024 123 4567" required></div>
        <div class="pq-form__row">
          <div class="field"><label class="label" for="v-date">Preferred day</label><input class="input" id="v-date" name="date" type="date" min="${today}" required></div>
          <div class="field"><label class="label" for="v-time">Time</label><select class="select input" id="v-time" name="time"><option>Morning</option><option>Afternoon</option><option>Evening</option></select></div>
        </div>
        <div class="field"><label class="label" for="v-note">Anything else? <span class="muted">(optional)</span></label><textarea class="textarea input" id="v-note" name="note" rows="3" placeholder="For example: the unit type you want, or questions about payment"></textarea></div>
        <p class="pq-form__error" id="v-error" role="alert"></p>
        <button class="btn btn--lg btn--block" type="submit">${icon('whatsapp')} Send on WhatsApp</button>
        <button class="btn btn--outline btn--block" type="button" id="v-email">${icon('mail')} Send by email instead</button>
      </form>`,
  });
  const form = d.el.querySelector('#viewing-form');
  const message = () => {
    const f = Object.fromEntries(new FormData(form));
    const day = f.date ? new Intl.DateTimeFormat('en-GB', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(`${f.date}T12:00:00`)) : '';
    return `Hello ${c.name}, I'd like to book a viewing of "${p.title}" (${SITE}${urlFor(p)}).\n\nName: ${f.name}\nPhone: ${f.phone}\nPreferred: ${day}, ${f.time}${f.note ? `\n\n${f.note}` : ''}`;
  };
  const valid = () => {
    const f = Object.fromEntries(new FormData(form));
    const err = !f.name.trim() ? 'Enter your name.' : digits(f.phone).length < 9 ? 'Enter a phone number we can reach you on.' : !f.date ? 'Choose a day for the viewing.' : '';
    d.el.querySelector('#v-error').textContent = err;
    return !err;
  };
  form.addEventListener('input', () => { d.el.querySelector('#v-error').textContent = ''; });
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    if (!valid()) return;
    window.open(waLink(message(), c.whatsapp || c.phone), '_blank', 'noopener');
    d.close();
    toast('WhatsApp opened with your request. Press send to book.');
  });
  d.el.querySelector('#v-email').addEventListener('click', () => {
    if (!valid()) return;
    location.href = mailLink(`Viewing request: ${p.title}`, message(), c.email);
    d.close();
  });
}

/** Reveals elements as they scroll into view (Aurelia's motion). */
export function observeReveals(root = document) {
  const els = $$('.reveal, .reveal-stagger', root);
  if (!('IntersectionObserver' in window)) { els.forEach((e) => e.classList.add('is-visible')); return; }
  const io = new IntersectionObserver((entries) => entries.forEach((en) => { if (en.isIntersecting) { en.target.classList.add('is-visible'); io.unobserve(en.target); } }), { rootMargin: '0px 0px -8% 0px' });
  els.forEach((e) => io.observe(e));
}
