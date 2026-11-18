// Homepage: featured inventory, categories, destinations and guest reviews — all from the API.
import { api } from './api.js';
import { applySaved, initPage, observeReveals } from './app.js';
import { emptyState, propertyCard, skeletonCards, stars } from './components.js';
import { initHeroSearch } from './search.js';
import { esc, icon, money, plural, safeUrl } from './utils.js';

initPage();
initHeroSearch(document.querySelector('.search-pane'));

const FALLBACK_CATEGORY_IMAGES = {
  luxury_apartment: '/assets/images/library/1600607687939-ce8a6c25118c.jpg',
  serviced_apartment: '/assets/images/library/1631049307264-da0ec9d70304.jpg',
  modern_house: '/assets/images/library/1600047509807-ba8f99d2cdde.jpg',
  luxury_home: '/assets/images/library/1613490493576-7fde63acd811.jpg',
};

async function loadFeatured() {
  const grid = document.getElementById('featured-grid');
  grid.innerHTML = skeletonCards(3);
  try {
    const items = await api.get('/properties/featured');
    grid.innerHTML = items.length
      ? items.slice(0, 6).map((p, i) => propertyCard(p, { eager: i < 2 })).join('')
      : emptyState({ title: 'New homes are on the way', text: 'Our first properties are being prepared. Check back soon or contact us to be notified.', action: '<a class="btn btn--outline" href="/contact">Contact us</a>' });
    grid.classList.add('reveal-stagger');
    applySaved(grid);
  } catch {
    grid.innerHTML = emptyState({ title: 'Properties could not be loaded', text: 'Refresh the page to try again.' });
  } finally {
    grid.setAttribute('aria-busy', 'false');
    observeReveals();
  }
}

async function loadCategories() {
  const grid = document.getElementById('category-grid');
  const cats = await api.get('/categories').catch(() => []);
  grid.innerHTML = cats.map((c) => `
    <a class="category-card" href="/properties?category=${esc(c.key)}">
      <img src="${esc(safeUrl(c.cover_image) || FALLBACK_CATEGORY_IMAGES[c.key])}" alt="" loading="lazy" decoding="async">
      <div class="category-card__body">
        <div><h3>${esc(c.label)}</h3><p>${c.count ? plural(c.count, 'property', 'properties') + ' available' : 'Coming soon'}</p></div>
        <span class="circle-arrow" aria-hidden="true">${icon('arrow-up-right')}</span>
      </div>
    </a>`).join('');
  observeReveals();
}

async function loadDestinations() {
  const items = await api.get('/destinations').catch(() => []);
  if (!items.length) return;
  document.getElementById('destinations-section').hidden = false;
  document.getElementById('destination-grid').innerHTML = items.slice(0, 7).map((d) => `
    <a class="destination-card" href="/properties?destination=${encodeURIComponent(d.area)}">
      ${d.cover_image ? `<img src="${esc(safeUrl(d.cover_image))}" alt="" loading="lazy" decoding="async">` : ''}
      <div class="destination-card__pane glass glass--card">
        <div><h3>${esc(d.area)}</h3><p>${plural(d.properties, 'property', 'properties')} in ${esc(d.city)}, from ${money(d.from_rate)}</p></div>
        <span class="circle-arrow" aria-hidden="true">${icon('arrow-up-right')}</span>
      </div>
    </a>`).join('');
  observeReveals();
}

async function loadTestimonials() {
  const items = await api.get('/testimonials').catch(() => []);
  if (!items.length) return; // Only genuine, approved guest reviews are shown — never placeholders.
  document.getElementById('testimonials-section').hidden = false;
  document.getElementById('testimonials').innerHTML = items.slice(0, 3).map((t) => `
    <figure class="testimonial glass">
      ${stars(t.rating)}
      <blockquote>“${esc(t.comment)}”</blockquote>
      <figcaption><span>${esc(t.author)}</span><span>${esc(t.property_name)}, ${esc(t.area)}</span></figcaption>
    </figure>`).join('');
  observeReveals();
}

loadFeatured();
loadCategories();
loadDestinations();
loadTestimonials();
