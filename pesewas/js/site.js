// PESEWAS: budget finder → a ready WhatsApp message; gentle reveal on scroll.
const WA = '233546410150';
const BUDGETS = {
  'Short stay': { per: 'per night', options: ['Under GHS 1,000', 'GHS 1,000 – 2,000', 'GHS 2,000 – 4,000', 'GHS 4,000+'] },
  'Long let': { per: 'per month', options: ['Under GHS 10,000', 'GHS 10,000 – 20,000', 'GHS 20,000 – 40,000', 'GHS 40,000+'] },
};

const form = document.getElementById('finder');
const budgets = document.getElementById('budgets');
const per = form.querySelector('[data-per]');

function drawBudgets() {
  const stay = form.stay.value;
  const b = BUDGETS[stay];
  per.textContent = b.per;
  budgets.innerHTML = b.options.map((o, i) => `<label class="chip"><input type="radio" name="budget" value="${o}" ${i === 1 ? 'checked' : ''}><span>${o}</span></label>`).join('');
}
form.querySelectorAll('input[name="stay"]').forEach((r) => r.addEventListener('change', drawBudgets));
drawBudgets();

function message() {
  const f = new FormData(form);
  const stay = f.get('stay');
  const other = String(f.get('budget_other') || '').trim();
  const budget = other || f.get('budget');
  const areas = f.getAll('area');
  const date = f.get('date');
  const name = String(f.get('name') || '').trim();
  const when = date ? new Date(`${date}T12:00:00`).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' }) : 'flexible';
  return [
    `Hello PESEWAS${name ? `, I'm ${name}` : ''}. I'm looking for an apartment:`,
    `• ${stay}`,
    `• Budget: ${budget} ${BUDGETS[stay].per}`,
    `• Bedrooms: ${f.get('beds')}`,
    `• Area: ${areas.length ? areas.join(', ') : 'Anywhere good'}`,
    `• Move-in: ${when}`,
  ].join('\n');
}

form.addEventListener('submit', (e) => {
  e.preventDefault();
  window.open(`https://wa.me/${WA}?text=${encodeURIComponent(message())}`, '_blank', 'noopener');
});
// The email link carries the same details.
form.querySelector('[data-mail]').addEventListener('click', (e) => {
  e.currentTarget.href = `mailto:jessieowusurepairs@gmail.com?subject=${encodeURIComponent('Apartment request')}&body=${encodeURIComponent(message())}`;
});

document.querySelector('[data-year]').textContent = new Date().getFullYear();

// Reveal sections as they scroll into view.
const io = 'IntersectionObserver' in window ? new IntersectionObserver((entries) => {
  entries.forEach((en) => { if (en.isIntersecting) { en.target.classList.add('is-in'); io.unobserve(en.target); } });
}, { threshold: 0.12 }) : null;
document.querySelectorAll('.reveal').forEach((el, i) => {
  el.style.transitionDelay = `${Math.min(i % 4, 3) * 80}ms`;
  if (io) io.observe(el); else el.classList.add('is-in');
});
