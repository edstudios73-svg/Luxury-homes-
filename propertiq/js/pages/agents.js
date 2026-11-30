// Agents & companies: who lists on Propertiq, what they do, where, and how to reach them.
import { $, COMPANY, PROPERTIES, esc, icon, initials, observeReveals, renderShell, telLink, waLink } from '../core.js';

renderShell();

// Every listing names its company with listed_by; listings without it belong to the main company.
const companies = [COMPANY, ...PROPERTIES.map((p) => p.listed_by).filter(Boolean)]
  .filter((c, i, all) => all.findIndex((x) => x.name === c.name) === i);
const byName = (name) => PROPERTIES.filter((p) => (p.listed_by?.name || COMPANY.name) === name);

const root = $('#main');
root.innerHTML = `
  <div class="catalogue__head pq-head">
    <div><p class="catalogue__place">${icon('users')}<span>Accra, Ghana</span></p><h1 class="catalogue__title">Agents &amp; companies<sup>${companies.length}</sup></h1>
    <p class="lede pq-lede">Property agents, real estate developers and companies in Accra, with their contacts, websites and listings.</p></div>
  </div>
  <form class="searchbar pq-search" id="search" role="search">${icon('search')}<label class="visually-hidden" for="aq">Search by name or area</label><input id="aq" type="search" placeholder="Search by name or area" autocomplete="off"></form>
  <div class="pq-agents reveal-stagger" id="agents"></div>
  <section class="pq-join glass glass--card reveal">
    <div><h2>List your properties on Propertiq</h2><p class="muted">Agents, companies, developers and home owners can show their properties across Accra.</p></div>
    <a class="btn" href="/profile">${icon('plus')} List with Propertiq</a>
  </section>`;

function card(c) {
  const list = byName(c.name);
  const live = list.filter((p) => !p.coming_soon && (p.purpose === 'sale' || p.purpose === 'rent')).length;
  const site = c.website ? c.website.replace(/^https?:\/\//, '').replace(/\/$/, '') : '';
  return `<article class="pq-agent glass glass--card">
    <header class="pq-agent__head"><span class="avatar avatar--lg">${esc(initials(c.name))}</span>
      <div><h2>${esc(c.name)} ${icon('verified', 'verified')}</h2>${c.tagline ? `<p class="pq-agent__tag">${esc(c.tagline)}</p>` : ''}
      ${c.kinds?.length ? `<p class="small muted">${c.kinds.map((k) => k[0].toUpperCase() + k.slice(1)).join(' · ')}</p>` : ''}</div></header>
    ${c.about ? `<p class="pq-agent__about">${esc(c.about)}</p>` : ''}
    <dl class="pq-agent__stats">
      <div><dt>Properties</dt><dd>${list.length}</dd></div>
      <div><dt>For sale or rent</dt><dd>${live}</dd></div>
      ${c.experience ? `<div><dt>Experience</dt><dd>${esc(c.experience.replace(/^Close to (\d+) years$/i, '~$1 yrs'))}</dd></div>` : ''}
    </dl>
    ${c.services?.length ? `<ul class="pq-tags">${c.services.map((s) => `<li class="mini-pill">${esc(s)}</li>`).join('')}</ul>` : ''}
    ${c.areas?.length ? `<p class="small"><strong>Areas:</strong> ${esc(c.areas.join(', '))}</p>` : ''}
    ${c.location ? `<p class="small muted">${icon('pin')} ${esc(c.location)}</p>` : ''}
    <p class="pq-agent__links">${site ? `<a class="text-btn" href="${esc(c.website)}" target="_blank" rel="noopener">${icon('arrow-up-right')} ${esc(site)}</a>` : ''}${c.email ? `<a class="text-btn" href="mailto:${esc(c.email)}">${icon('mail')} Email ${esc(c.name)}</a>` : ''}</p>
    <div class="pq-row">
      <a class="btn btn--outline btn--sm" href="${telLink(c.phone)}">${icon('phone')} Call</a>
      <a class="btn btn--outline btn--sm" href="${esc(waLink(`Hello ${c.name}, I found you on Propertiq.`, c.whatsapp || c.phone))}" target="_blank" rel="noopener">${icon('whatsapp')} WhatsApp</a>
      <a class="btn btn--sm" href="/?by=${encodeURIComponent(c.name)}">See their ${list.length} ${list.length === 1 ? 'property' : 'properties'}</a>
    </div>
  </article>`;
}

function render(q = '') {
  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const list = companies.filter((c) => {
    const hay = [c.name, c.tagline, c.location, ...(c.areas || []), ...(c.services || [])].join(' ').toLowerCase();
    return words.every((w) => hay.includes(w));
  });
  $('#agents').innerHTML = list.length ? list.map(card).join('') : '<div class="pq-empty glass glass--card"><p>No agents or companies match. Try another name or area.</p></div>';
  observeReveals(root);
}
$('#aq').addEventListener('input', (e) => render(e.target.value));
$('#search').addEventListener('submit', (e) => e.preventDefault());
render();
