// Profile: "List with Propertiq" for agents, companies, developers and home owners.
// There is no database, so the request is sent to the Propertiq team on WhatsApp or by email,
// and they add the listings.
import { $, $$, COMPANY, esc, icon, mailLink, renderShell, toast, waLink } from '../core.js';

renderShell();

const ROLES = [
  ['agent', 'Agent', 'user', 'You help people buy, rent or let property.'],
  ['company', 'Company', 'building', 'An estate or property-management company.'],
  ['developer', 'Developer', 'layers', 'You build homes, apartments, offices or stores.'],
  ['owner', 'Homeowner', 'home', 'You own a property to sell or let.'],
];
const start = new URLSearchParams(location.search).get('role');

const root = $('#main');
root.innerHTML = `
  <section class="pq-profile">
    <p class="eyebrow">Propertiq for professionals</p>
    <h1 class="pq-profile__title">List with Propertiq</h1>
    <p class="lede">One place to show your properties across Accra: photos, prices, floor plans, brochures and the map.</p>

    <form class="pq-form glass glass--card" id="list-form" novalidate>
      <fieldset class="pq-roles"><legend class="label">I am a…</legend>
        ${ROLES.map(([k, l, ic, d]) => `<label class="pq-role"><input type="radio" name="role" value="${k}" ${k === (ROLES.some(([r]) => r === start) ? start : 'agent') ? 'checked' : ''}><span>${icon(ic)}<strong>${l}</strong><small>${d}</small></span></label>`).join('')}
      </fieldset>
      <div class="pq-form__row">
        <div class="field"><label class="label" for="f-name">Your name</label><input class="input" id="f-name" name="name" autocomplete="name" required></div>
        <div class="field" id="company-field"><label class="label" for="f-company">Company name</label><input class="input" id="f-company" name="company" autocomplete="organization"></div>
      </div>
      <div class="pq-form__row">
        <div class="field"><label class="label" for="f-phone">Phone or WhatsApp</label><input class="input" id="f-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="024 123 4567" required></div>
        <div class="field"><label class="label" for="f-email">Email</label><input class="input" id="f-email" name="email" type="email" autocomplete="email" placeholder="you@example.com"></div>
      </div>
      <div class="pq-form__row">
        <div class="field"><label class="label" for="f-areas">Areas you cover</label><input class="input" id="f-areas" name="areas" placeholder="For example: East Legon, Airport, Spintex"></div>
        <div class="field"><label class="label" for="f-count">How many properties?</label><select class="select input" id="f-count" name="count"><option>1</option><option>2 to 5</option><option>6 to 20</option><option>More than 20</option></select></div>
      </div>
      <div class="field"><label class="label" for="f-note">Tell us about them <span class="muted">(optional)</span></label><textarea class="textarea input" id="f-note" name="note" rows="3" placeholder="For sale or rent, type, price range, and a link to photos if you have one"></textarea></div>
      <p class="pq-form__error" id="f-error" role="alert"></p>
      <div class="pq-form__actions">
        <button class="btn btn--lg" type="submit">${icon('whatsapp')} Send on WhatsApp</button>
        <button class="btn btn--outline btn--lg" type="button" id="by-email">${icon('mail')} Send by email</button>
      </div>
      <p class="small muted">The Propertiq team replies within a working day and adds your listings for you.</p>
    </form>

    <div class="pq-looking glass glass--card">
      ${icon('search')}<div><strong>Just looking for a home?</strong><p class="muted small">You don't need an account. Browse properties, open the map, or contact an agent directly.</p></div>
      <a class="btn btn--outline btn--sm" href="/">Browse properties</a>
    </div>
    <p class="small muted pq-profile__contact">Questions? Call <a class="link" href="tel:+${esc(COMPANY.phone.replace(/\D/g, ''))}">${esc(COMPANY.phone)}</a> or email <a class="link" href="mailto:${esc(COMPANY.email)}">${esc(COMPANY.email)}</a>.</p>
  </section>`;

const form = $('#list-form');
const role = () => form.querySelector('input[name="role"]:checked').value;
const roleName = () => ROLES.find(([k]) => k === role())[1];
const syncCompany = () => { $('#company-field').hidden = role() === 'owner'; };
$$('input[name="role"]', form).forEach((i) => i.addEventListener('change', syncCompany));
syncCompany();

function message() {
  const f = Object.fromEntries(new FormData(form));
  return [
    `Hello Propertiq, I'd like to list with you as ${/^[AEIOU]/i.test(roleName()) ? 'an' : 'a'} ${roleName().toLowerCase()}.`,
    '',
    `Name: ${f.name}`,
    f.company && role() !== 'owner' ? `Company: ${f.company}` : '',
    `Phone: ${f.phone}`,
    f.email ? `Email: ${f.email}` : '',
    f.areas ? `Areas: ${f.areas}` : '',
    `Properties: ${f.count}`,
    f.note ? `\n${f.note}` : '',
  ].filter((l) => l !== '').join('\n');
}
function valid() {
  const f = Object.fromEntries(new FormData(form));
  const err = !f.name.trim() ? 'Enter your name.'
    : String(f.phone).replace(/\D/g, '').length < 9 ? 'Enter a phone number we can reach you on.'
      : f.email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email) ? 'Check the email address.' : '';
  $('#f-error').textContent = err;
  return !err;
}
form.addEventListener('input', () => { $('#f-error').textContent = ''; });
form.addEventListener('submit', (e) => {
  e.preventDefault();
  if (!valid()) return;
  window.open(waLink(message()), '_blank', 'noopener');
  toast('WhatsApp opened with your details. Press send.');
});
$('#by-email').addEventListener('click', () => {
  if (!valid()) return;
  location.href = mailLink(`List with Propertiq: ${$('#f-name').value.trim()}`, message());
});
