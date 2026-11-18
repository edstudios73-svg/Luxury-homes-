// About, contact, legal and 404 pages. Company details come from editable settings — never hard-coded.
import { api } from './api.js';
import { getSettings, initPage } from './app.js';
import { $, clearFieldErrors, esc, formData, icon, safeUrl, showFieldErrors, withLoading } from './utils.js';

initPage();

getSettings().then((s) => {
  // Live policy numbers in legal pages
  document.querySelectorAll('[data-setting]').forEach((el) => {
    const v = s[el.dataset.setting];
    if (v !== undefined && v !== null && v !== '') el.textContent = v;
  });

  const details = $('#contact-details');
  if (details) {
    const rows = [];
    if (s.contact_phone) rows.push(`<div class="contact-method">${icon('phone')}<div><span>Phone</span><a href="tel:${esc(s.contact_phone)}">${esc(s.contact_phone)}</a></div></div>`);
    if (s.whatsapp_number) rows.push(`<div class="contact-method">${icon('whatsapp')}<div><span>WhatsApp</span><a href="https://wa.me/${esc(s.whatsapp_number.replace(/\D/g, ''))}" target="_blank" rel="noopener">Chat on WhatsApp</a></div></div>`);
    if (s.contact_email) rows.push(`<div class="contact-method">${icon('mail')}<div><span>Email</span><a href="mailto:${esc(s.contact_email)}">${esc(s.contact_email)}</a></div></div>`);
    if (s.office_address) rows.push(`<div class="contact-method">${icon('pin')}<div><span>Office</span><p>${esc(s.office_address)}</p></div></div>`);
    if (s.office_hours) rows.push(`<div class="contact-method">${icon('clock')}<div><span>Hours</span><p>${esc(s.office_hours)}</p></div></div>`);
    const social = Object.entries(s.social_links || {}).filter(([, u]) => safeUrl(u));
    details.innerHTML = `<h2 style="font-size:var(--step-3)">Contact details</h2>
      ${rows.length ? rows.join('') : '<p class="muted">Our phone, email and WhatsApp details will be published here shortly. Use the form to reach us in the meantime.</p>'}
      ${social.length ? `<div class="socials">${social.map(([k, u]) => `<a href="${esc(u)}" target="_blank" rel="noopener" aria-label="${esc(k)}">${icon(k)}</a>`).join('')}</div>` : ''}`;
  }

  const faq = $('#faq');
  if (faq) {
    faq.innerHTML = (s.faqs || []).map((f) => `<details><summary>${esc(f.q)} ${icon('plus')}</summary><p>${esc(f.a)}</p></details>`).join('') || '<p class="muted">No questions yet.</p>';
  }
});

const form = $('#contact-form');
if (form) {
  const subject = new URLSearchParams(location.search).get('subject');
  if (subject) form.subject.value = subject.slice(0, 150);
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    clearFieldErrors(form);
    $('#form-message').innerHTML = '';
    withLoading(form.querySelector('[type="submit"]'), async () => {
      try {
        await api.post('/contact', formData(form));
        form.reset();
        $('#form-message').innerHTML = '<p class="form-message form-message--success">Message sent. We will reply by email as soon as possible.</p>';
      } catch (err) {
        if (err.details) showFieldErrors(form, err.details);
        $('#form-message').innerHTML = `<p class="form-message form-message--error">${esc(err.message)}</p>`;
      }
    });
  });
}
