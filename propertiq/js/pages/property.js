// Property page: gallery, key facts, overview, amenities, payment plan, floor plans, brochure,
// location (map, distance, directions), and the panel to book a viewing or contact the agent.
import {
  $, $$, PROPERTIES, bookViewing, company, distanceKm, distanceText, esc, hasPlace, icon,
  initials, money, observeReveals, placeLabel, priceText, propertyCard, purposeLabel, renderShell,
  savedHere, share, stageLabel, telLink, typeLabel, urlFor, waLink, askText, SITE,
} from '../core.js';
import { addAreaCircle, createMap } from '../maps.js';

renderShell();
const root = $('#main');
const slug = decodeURIComponent(location.pathname.split('/').filter(Boolean)[1] || '');
const p = PROPERTIES.find((x) => x.slug === slug);

if (!p) notFound(); else render(p);

function notFound() {
  document.title = 'Property not found · Propertiq';
  root.innerHTML = `<div class="container pq-notfound"><h1>We couldn't find that property</h1><p class="lede">It may have been sold, let, or taken down.</p><a class="btn" href="/">See all properties</a></div>`;
}

function mosaic(photos) {
  const n = photos.length;
  if (!n) return '';
  const shown = photos.slice(0, 4);
  const cls = n === 1 ? 'pd-mosaic--1' : n === 2 ? 'pd-mosaic--2' : n === 3 ? 'pd-mosaic--3' : '';
  return `<div class="pd-mosaic ${cls}">${shown.map((im, i) => {
    const more = i === shown.length - 1 && n > 4 ? `<span class="pd-mosaic__more"><span>${n - 3}+</span>Images</span>` : '';
    return `<button type="button" data-photo="${i}" aria-label="${more ? `View all ${n} photos` : `Open photo ${i + 1} of ${n}`}"><img src="${esc(im.thumb || im.src)}" alt="${esc(im.alt || '')}" loading="lazy" decoding="async">${more}</button>`;
  }).join('')}</div>`;
}

function paymentPlan(p) {
  if (p.purpose !== 'sale' || !p.price?.amount || p.coming_soon) return '';
  return `<section class="pd-section" id="payment" aria-labelledby="payment-title">
    <h2 id="payment-title">Payment plan</h2>
    <div class="pq-plan glass glass--card">
      <div class="pq-plan__controls">
        <div><p class="label">Deposit</p><div class="chips" data-plan="deposit">${[10, 20, 30, 40, 50].map((v) => `<label class="chip"><input type="radio" name="deposit" value="${v}" ${v === 30 ? 'checked' : ''}><span>${v}%</span></label>`).join('')}</div></div>
        <div><p class="label">Balance spread over</p><div class="chips" data-plan="months">${[6, 12, 18, 24, 36].map((v) => `<label class="chip"><input type="radio" name="months" value="${v}" ${v === 12 ? 'checked' : ''}><span>${v} months</span></label>`).join('')}</div></div>
      </div>
      <div class="pq-plan__out" id="plan-out" aria-live="polite"></div>
      <a class="btn btn--outline btn--block" id="plan-ask" target="_blank" rel="noopener" href="#">${icon('whatsapp')} Ask about payment terms</a>
      <p class="small muted">A guide only: equal monthly payments with no interest added. Ask us for the actual payment terms.</p>
    </div>
  </section>`;
}

function render(p) {
  const photos = p.photos || [];
  const cover = photos[0];
  const c = company(p);
  document.title = `${p.title} · Propertiq`;
  document.querySelector('meta[name="description"]')?.setAttribute('content', p.summary || `${p.title}, ${placeLabel(p)}.`);

  const sections = [
    ['about-property', 'Overview'],
    p.features?.length && ['amenities', 'Amenities'],
    p.purpose === 'sale' && p.price?.amount && !p.coming_soon && ['payment', 'Payment plan'],
    p.floorplans?.length && ['plans', 'Floor plans'],
    p.brochure && ['brochure', 'Brochure'],
    hasPlace(p) && ['location', 'Location'],
  ].filter(Boolean);
  const facts = [
    typeof p.bedrooms === 'number' ? ['bed', p.bedrooms, p.bedrooms === 1 ? 'Bed' : 'Beds'] : p.bedrooms ? ['bed', p.bedrooms, 'Beds'] : null,
    p.bathrooms ? ['bath', p.bathrooms, p.bathrooms === 1 ? 'Bath' : 'Baths'] : null,
    p.units ? ['building', parseInt(p.units, 10) || p.units, 'Units'] : null,
    p.size ? ['expand', p.size.max && p.size.max !== p.size.min ? `${p.size.min}–${p.size.max}` : p.size.min, 'm²'] : null,
  ].filter(Boolean);
  // Similar places first: real listings before demos, then the same kind of property.
  const related = PROPERTIES.filter((x) => x.slug !== p.slug && x.photos?.length)
    .sort((a, b) => (Boolean(a.demo) - Boolean(b.demo)) || ((a.type !== p.type) - (b.type !== p.type)))
    .slice(0, 3);
  let body = String(p.description || p.summary || '');
  if (p.summary && body.startsWith(p.summary) && body.length > p.summary.length + 20) body = body.slice(p.summary.length).trim();
  const desc = body.split(/\n{2,}/).map((t) => `<p>${esc(t)}</p>`).join('');

  root.innerHTML = `
    <section class="pd-hero pq-hero${cover ? '' : ' pq-hero--plain'}" aria-label="${esc(p.title)}">
      ${cover ? `<img class="pd-hero__img" src="${esc(cover.src)}" alt="${esc(cover.alt || p.title)}" fetchpriority="high" decoding="async">` : `<div class="pq-mono pq-mono--hero" aria-hidden="true"><span>${esc(p.title.charAt(0))}</span></div>`}
      <div class="pd-hero__bar">
        <a class="round-btn" href="/homes" id="back-btn" aria-label="Back to properties">${icon('chevron-left')}</a>
        <a href="/homes" aria-label="Propertiq, all properties"><img class="pq-hero-logo" src="/assets/brand/propertiq-logo.webp" alt="Propertiq"></a>
        <div class="group"><button class="pq-sharepill" type="button" data-share aria-label="Share this property">${icon('share')}<span>Share</span></button></div>
      </div>
      <div class="pd-hero__tags">
        ${p.renders && cover ? '<span class="tag">Artist\'s impression</span>' : ''}
        ${stageLabel(p) ? `<span class="tag">${esc(stageLabel(p))}</span>` : ''}
      </div>
      <div class="pd-hero__content">
        <h1 class="pd-hero__title">${esc(p.title)}</h1>
        <div class="pd-hero__row">
          <p class="pd-hero__loc">${icon('pin')}<span>${esc(p.location ? placeLabel(p) : p.summary || 'Accra')}</span></p>
          <p class="pd-hero__price"><strong>${esc(priceText(p))}</strong><span>${esc(purposeLabel(p))}</span></p>
        </div>
      </div>
    </section>

    ${facts.length ? `<div class="pd-stats-wrap"><div class="pd-stats" aria-label="Key facts">${facts.map(([i, v, l]) => `<div class="pd-stat"><span class="pd-stat__value">${icon(i)} ${esc(v)}</span><span class="pd-stat__label">${esc(l)}</span></div>`).join('')}</div></div>` : ''}

    <nav class="pd-tabs" aria-label="Sections"><div class="pd-tabs__inner" id="pd-tabs">
      ${sections.map(([id, label], i) => `<button class="pd-tab" type="button" data-target="${id}" aria-current="${i === 0}">${label}</button>`).join('')}
    </div></nav>

    <div class="pd-layout">
      <div class="pd-main">
        <section class="pd-section" id="about-property" aria-label="Overview">
          ${mosaic(photos)}
          <div class="pd-about">
            <h3>About property</h3>
            ${p.summary ? `<p class="pq-summary">${esc(p.summary)}</p>` : ''}
            ${p.coming_soon ? `<p class="muted">Details for ${esc(p.title)} are coming soon. Ask ${esc(c.name)} to be the first to hear about prices and availability.</p>` : `<div class="pd-desc is-clamped pq-desc" id="pd-desc">${desc}</div>
            <button class="see-more" type="button" id="see-more" hidden aria-expanded="false" aria-controls="pd-desc">See more</button>`}
            ${p.demo ? `<div class="pq-demonote">${icon('info')}<div><strong>Demo listing</strong><p>${esc(p.title)} is developed by ${esc(p.developer || 'another company')} and is shown here to demonstrate Propertiq. It is not offered for sale or rent through Propertiq.${p.source_url ? ` <a href="${esc(p.source_url)}" target="_blank" rel="noopener">See it on the developer's website</a>.` : ''}</p></div></div>` : ''}
            ${p.details?.length ? `<dl class="pq-facts">${p.details.map(([k, v]) => `<div><dt>${esc(k)}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>` : ''}
            ${p.unit_types?.length ? `<div class="pq-units">${p.unit_types.map((u) => `<div class="pq-unit glass glass--card"><strong>${esc(u.name)}</strong><span>${esc(u.size.min)}–${esc(u.size.max)} m²</span></div>`).join('')}</div>` : ''}
            ${p.developer ? `<p class="pd-meta">${esc([stageLabel(p), typeLabel(p)].filter(Boolean).join(' · '))}${stageLabel(p) || typeLabel(p) ? ' · ' : ''}Developer: ${esc(p.developer)}</p>` : ''}
          </div>
        </section>

        ${p.features?.length ? `<section class="pd-section" id="amenities" aria-labelledby="amenities-title">
          <h2 id="amenities-title">Amenities</h2>
          <ul class="pd-checks pq-checks">${p.features.map((t) => `<li>${icon('check')} ${esc(t)}</li>`).join('')}</ul>
        </section>` : ''}

        ${paymentPlan(p)}

        ${p.floorplans?.length ? `<section class="pd-section" id="plans" aria-labelledby="plans-title">
          <h2 id="plans-title">Floor plans</h2>
          <div class="pq-plans">${p.floorplans.map((f, i) => `<figure class="pq-planfig glass glass--card"><button type="button" data-plan-img="${i}" aria-label="Enlarge: ${esc(f.label)}"><img src="${esc(f.src)}" alt="${esc(f.label)}" loading="lazy" decoding="async"></button><figcaption>${esc(f.label)}</figcaption></figure>`).join('')}</div>
        </section>` : ''}

        ${p.brochure ? `<section class="pd-section" id="brochure" aria-labelledby="brochure-title">
          <h2 id="brochure-title">Brochure</h2>
          <a class="pq-brochure glass glass--card" href="${esc(p.brochure.src)}" target="_blank" rel="noopener">
            <span class="pq-brochure__pages">${(p.brochure.pages || []).slice(0, 2).map((src) => `<img src="${esc(src)}" alt="" loading="lazy" decoding="async">`).join('')}</span>
            <span class="pq-brochure__text"><strong>${esc(p.brochure.label || `${p.title} brochure`)}</strong><small>PDF</small></span>
          </a>
          <div class="pq-row"><a class="btn btn--outline btn--sm" href="${esc(p.brochure.src)}" target="_blank" rel="noopener">${icon('eye')} Open</a><a class="btn btn--outline btn--sm" href="${esc(p.brochure.src)}" download>${icon('download')} Download</a></div>
        </section>` : ''}

        ${hasPlace(p) ? `<section class="pd-section" id="location" aria-labelledby="location-title">
          <h2 id="location-title">Location &amp; directions</h2>
          <div class="pq-locmap glass">
            <a class="pq-locmap__open" href="/map?p=${esc(p.slug)}" aria-label="Open ${esc(placeLabel(p))} on the full map"><div id="loc-map" class="pq-map" role="img" aria-label="Map of ${esc(placeLabel(p))}"></div></a>
            <div class="pq-locmap__bar">
              <p><strong>${esc(placeLabel(p))}</strong><span id="far-out">${savedHere() ? esc(distanceText(distanceKm(savedHere(), p.location))) + ' from you' : 'Tap Get directions for the time and route'}</span></p>
              <div class="pq-row">
                <a class="btn btn--sm" href="/map?p=${esc(p.slug)}&amp;directions=1">${icon('compass')} Get directions</a>
                <a class="btn btn--ghost btn--sm" href="/map?p=${esc(p.slug)}">${icon('expand')} Full map</a>
              </div>
            </div>
          </div>
          <p class="muted small" style="margin-top:0.7rem">The circle marks the neighbourhood. The exact address is shared when you arrange a viewing.</p>
          ${p.nearby?.length ? `<ul class="rules-list pq-nearby">${p.nearby.map((n) => `<li>${icon('pin')} ${esc(n)}</li>`).join('')}</ul>` : ''}
          ${p.website ? `<div class="pq-row"><a class="btn btn--outline btn--sm" href="${esc(p.website)}" target="_blank" rel="noopener">${icon('arrow-up-right')} The development's website</a></div>` : ''}
        </section>` : ''}
      </div>

      <aside class="details-aside pq-aside" aria-label="Contact">
        <div class="booking-panel glass pq-panel">
          <p class="pq-panel__kicker">${esc(p.demo ? `Demo listing · ${purposeLabel(p)}` : p.coming_soon ? 'New development' : [purposeLabel(p), stageLabel(p)].filter(Boolean).join(' · ') || 'Property')}</p>
          <p class="pq-panel__price">${esc(priceText(p))}</p>
          <div class="pq-panel__agent"><span class="avatar">${esc(initials(c.name))}</span><span>Listed by <strong>${esc(c.name)}</strong></span>${icon('verified', 'verified')}</div>
          <p class="small muted">Ask a question, get the payment terms or book a visit.</p>
          <button class="btn btn--lg btn--block" type="button" data-viewing>${icon('calendar')} Book a viewing</button>
          <a class="btn btn--outline btn--block" href="${telLink(c.phone)}">${icon('phone')} Call ${esc(c.name)}</a>
          <a class="btn btn--ghost btn--block" href="${esc(waLink(askText(p), c.whatsapp || c.phone))}" target="_blank" rel="noopener">${icon('whatsapp')} Ask a question on WhatsApp</a>
          <div class="pq-row pq-row--tight">
            ${p.brochure ? `<a class="text-btn" href="${esc(p.brochure.src)}" target="_blank" rel="noopener">${icon('download')} Brochure</a>` : ''}
            <button class="text-btn" type="button" data-share>${icon('share')} Share</button>
            <button class="text-btn" type="button" id="print-btn">${icon('receipt')} Print details</button>
          </div>
          <p class="pq-panel__contact small muted">${esc(c.phone)} · ${esc(c.email)}</p>
        </div>
      </aside>
    </div>

    ${related.length ? `<section class="pd-related" aria-labelledby="related-title">
      <h2 id="related-title">Other properties</h2>
      <div class="pq-grid reveal-stagger">${related.map((r) => propertyCard(r, { here: savedHere() })).join('')}</div>
    </section>` : ''}

    <div class="pd-actionbar">
      <div class="pd-actionbar__price"><strong>${esc(priceText(p, { short: true }))}</strong><small>${esc(p.coming_soon ? 'New development' : purposeLabel(p) || stageLabel(p))}</small></div>
      <a class="btn btn--outline btn--icon" href="${esc(waLink(askText(p), c.whatsapp || c.phone))}" target="_blank" rel="noopener" aria-label="Ask on WhatsApp">${icon('whatsapp')}</a>
      ${hasPlace(p) ? `<a class="btn btn--outline btn--icon" href="/map?p=${esc(p.slug)}&amp;directions=1" aria-label="Get directions">${icon('compass')}</a>` : ''}
      <button class="btn" type="button" data-viewing>Book a viewing</button>
    </div>

    <div class="lightbox" id="lightbox" hidden role="dialog" aria-modal="true" aria-label="Photos">
      <div class="lightbox__bar"><span id="lightbox-count"></span><span id="lightbox-cap" class="muted"></span><button class="round-btn" type="button" data-lb-close aria-label="Close">${icon('close')}</button></div>
      <div class="lightbox__stage" id="lightbox-stage"><img id="lightbox-img" alt="">
        <button class="round-btn lightbox__prev" type="button" data-lb-prev aria-label="Previous">${icon('chevron-left')}</button>
        <button class="round-btn lightbox__next" type="button" data-lb-next aria-label="Next">${icon('chevron-right')}</button></div>
      <div class="lightbox__thumbs" id="lightbox-thumbs"></div>
    </div>`;

  $$('[data-viewing]').forEach((b) => b.addEventListener('click', () => bookViewing(p)));
  $$('[data-share]').forEach((b) => b.addEventListener('click', () => share(p)));
  $('#back-btn').addEventListener('click', (e) => {
    const fromSite = document.referrer && new URL(document.referrer).origin === location.origin;
    if (fromSite && history.length > 1) { e.preventDefault(); history.back(); }
  });
  $('#print-btn').addEventListener('click', () => window.print());
  initAbout();
  initTabs();
  initGallery(photos, $('.pd-hero__img'), '[data-photo]', 'photo');
  if (p.floorplans?.length) initGallery(p.floorplans.map((f) => ({ src: f.src, alt: f.label, caption: f.label })), null, '[data-plan-img]', 'planImg');
  if ($('#plan-out')) initPlan(p);
  if (hasPlace(p)) initLocation(p);
  observeReveals(root);
}

function initAbout() {
  const desc = $('#pd-desc');
  const btn = $('#see-more');
  if (!desc) return;
  requestAnimationFrame(() => { if (desc.scrollHeight > desc.clientHeight + 2) btn.hidden = false; });
  btn.addEventListener('click', () => {
    const open = desc.classList.toggle('is-clamped') === false;
    btn.textContent = open ? 'See less' : 'See more';
    btn.setAttribute('aria-expanded', String(open));
  });
}

function initTabs() {
  const tabs = $('#pd-tabs');
  const setActive = (id) => {
    $$('.pd-tab', tabs).forEach((t) => t.setAttribute('aria-current', String(t.dataset.target === id)));
    const a = tabs.querySelector(`[data-target="${id}"]`);
    if (a) tabs.scrollTo({ left: a.offsetLeft - tabs.clientWidth / 2 + a.clientWidth / 2, behavior: 'smooth' });
  };
  tabs.addEventListener('click', (e) => {
    const t = e.target.closest('[data-target]');
    if (!t) return;
    const el = document.getElementById(t.dataset.target);
    const offset = (document.querySelector('.pd-tabs')?.offsetHeight || 0) + 12;
    window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - offset, behavior: 'smooth' });
    setActive(t.dataset.target);
  });
  const io = new IntersectionObserver((entries) => {
    const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
    if (vis) setActive(vis.target.id);
  }, { rootMargin: '-30% 0px -60% 0px' });
  $$('.pd-section').forEach((s) => io.observe(s));
}

// One lightbox, used for photos and for floor plans.
let lbOwner = null;
function initGallery(items, heroImg, selector, key) {
  if (!items.length) return;
  const lb = $('#lightbox');
  const img = $('#lightbox-img');
  const thumbs = $('#lightbox-thumbs');
  let index = 0;
  let lastFocus;
  const show = (i) => {
    index = (i + items.length) % items.length;
    img.src = items[index].src;
    img.alt = items[index].alt || '';
    $('#lightbox-count').textContent = `${index + 1} / ${items.length}`;
    $('#lightbox-cap').textContent = items[index].caption || '';
    $$('[data-thumb]', thumbs).forEach((b, j) => b.setAttribute('aria-current', String(j === index)));
    thumbs.querySelector(`[data-thumb="${index}"]`)?.scrollIntoView({ block: 'nearest', inline: 'center' });
  };
  const open = (i) => {
    lbOwner = { show: (j) => show(j), next: () => show(index + 1), prev: () => show(index - 1) };
    thumbs.innerHTML = items.map((im, j) => `<button type="button" data-thumb="${j}" aria-label="Image ${j + 1}"><img src="${esc(im.thumb || im.src)}" alt="" decoding="async"></button>`).join('');
    lastFocus = document.activeElement;
    lb.hidden = false;
    document.body.style.overflow = 'hidden';
    show(i);
    lb.querySelector('[data-lb-close]').focus();
    lb._close = () => { lb.hidden = true; document.body.style.overflow = ''; lastFocus?.focus(); };
  };
  root.addEventListener('click', (e) => { const b = e.target.closest(selector); if (b) open(Number(b.dataset[key])); });
  heroImg?.addEventListener('click', () => open(0));
  if (lb._bound) return;
  lb._bound = true;
  lb.addEventListener('click', (e) => {
    if (e.target.closest('[data-lb-close]')) lb._close();
    else if (e.target.closest('[data-lb-prev]')) lbOwner?.prev();
    else if (e.target.closest('[data-lb-next]')) lbOwner?.next();
    else if (e.target.closest('[data-thumb]')) lbOwner?.show(Number(e.target.closest('[data-thumb]').dataset.thumb));
  });
  document.addEventListener('keydown', (e) => {
    if (lb.hidden) return;
    if (e.key === 'Escape') lb._close();
    if (e.key === 'ArrowLeft') lbOwner?.prev();
    if (e.key === 'ArrowRight') lbOwner?.next();
  });
  let startX = null;
  const stage = $('#lightbox-stage');
  stage.addEventListener('touchstart', (e) => { startX = e.touches[0].clientX; }, { passive: true });
  stage.addEventListener('touchend', (e) => {
    if (startX == null) return;
    const dx = e.changedTouches[0].clientX - startX;
    if (Math.abs(dx) > 40) (dx < 0 ? lbOwner?.next() : lbOwner?.prev());
    startX = null;
  });
}

function initPlan(p) {
  const total = p.price.amount;
  const cur = p.price.currency || 'GHS';
  const update = () => {
    const dep = Number($('input[name="deposit"]:checked').value);
    const months = Number($('input[name="months"]:checked').value);
    const deposit = Math.round((total * dep) / 100);
    const balance = total - deposit;
    const monthly = Math.round(balance / months);
    $('#plan-out').innerHTML = `
      <p class="pq-plan__headline">Deposit ${dep}% · Balance over ${months} months</p>
      <p class="pq-plan__monthly"><strong>${esc(money(monthly, cur))}</strong> a month</p>
      <dl class="pq-plan__lines"><div><dt>Deposit</dt><dd>${esc(money(deposit, cur))}</dd></div><div><dt>Balance</dt><dd>${esc(money(balance, cur))}</dd></div><div class="is-total"><dt>Total</dt><dd>${esc(money(total, cur))}</dd></div></dl>`;
    const c = company(p);
    $('#plan-ask').href = waLink(`Hello, about "${p.title}" (${SITE}${urlFor(p)}): could I pay a ${dep}% deposit (${money(deposit, cur)}) and the balance over ${months} months? What payment terms do you offer?`, c.whatsapp || c.phone);
  };
  $$('.pq-plan input').forEach((i) => i.addEventListener('change', update));
  update();
}

async function initLocation(p) {
  const holder = $('#loc-map');
  let started = false;
  const start = async () => {
    if (started) return;
    started = true;
    try {
      const { map, ml } = await createMap(holder, { center: p.location, zoom: 13.6, base: 'map', interactive: false, onStyle: (m) => addAreaCircle(m, p.location) });
      const el = document.createElement('div');
      el.className = 'pq-pin';
      el.innerHTML = `<span>${esc(priceText(p, { short: true }))}</span>`;
      new ml.Marker({ element: el, anchor: 'bottom' }).setLngLat([p.location.lng, p.location.lat]).addTo(map);
    } catch (err) {
      holder.innerHTML = `<p class="pq-map__error">${esc(err.message)}</p>`;
    }
  };
  // The map loads when the section comes near the screen, so the page opens fast.
  const io = new IntersectionObserver((en) => { if (en.some((e) => e.isIntersecting)) { io.disconnect(); start(); } }, { rootMargin: '400px' });
  io.observe(holder);

  // Distance appears once the visitor has shared a location anywhere on the site.

}

