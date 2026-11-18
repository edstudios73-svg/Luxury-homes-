// Login, registration, email verification and password reset pages.
import { api } from './api.js';
import { getSession, initPage } from './app.js';
import { $, $$, clearFieldErrors, esc, formData, icon, showFieldErrors, withLoading } from './utils.js';

initPage();

const page = $('[data-auth-page]')?.dataset.authPage;
const q = new URLSearchParams(location.search);

/** Only allow same-site relative redirects after login (prevents open redirects). */
function safeNext(fallback) {
  const next = q.get('next') || '';
  return next.startsWith('/') && !next.startsWith('//') && !next.startsWith('/\\') ? next : fallback;
}

// Carry ?next= between login and register links.
$$('[data-keep-next]').forEach((a) => { if (q.get('next')) a.href += `?next=${encodeURIComponent(safeNext('/'))}`; });

// Show / hide password
document.addEventListener('click', (e) => {
  const btn = e.target.closest('[data-toggle-password]');
  if (!btn) return;
  const input = btn.parentElement.querySelector('input');
  const show = input.type === 'password';
  input.type = show ? 'text' : 'password';
  btn.setAttribute('aria-label', show ? 'Hide password' : 'Show password');
  btn.innerHTML = icon(show ? 'eye-off' : 'eye');
});

const form = $('#auth-form');
const message = (html, type = 'error') => { $('#form-message').innerHTML = html ? `<p class="form-message form-message--${type}">${html}</p>` : ''; };

function bindForm(handler) {
  form.addEventListener('submit', (e) => {
    e.preventDefault();
    clearFieldErrors(form);
    message('');
    withLoading(form.querySelector('[type="submit"]'), async () => {
      try {
        await handler(formData(form));
      } catch (err) {
        if (err.details) showFieldErrors(form, err.details);
        message(esc(err.message));
      }
    });
  });
}

const destinationFor = (user) => safeNext(user.role === 'customer' ? '/bookings' : '/admin');

if (page === 'login') {
  getSession().then((u) => { if (u) location.replace(destinationFor(u)); });
  bindForm(async (data) => {
    const { user } = await api.post('/auth/login', { email: data.email, password: data.password });
    location.href = destinationFor(user);
  });
}

if (page === 'register') {
  bindForm(async (data) => {
    const { user } = await api.post('/auth/register', data);
    form.innerHTML = `<div class="form-message form-message--success"><p><strong>Account created.</strong> ${user.email_verified ? 'You can now reserve your stay.' : `We sent a verification link to ${esc(data.email)}. Verify your email to make reservations.`}</p></div>
      <a class="btn btn--lg btn--block" href="${esc(safeNext('/bookings'))}">Continue</a>`;
  });
}

if (page === 'forgot-password') {
  bindForm(async (data) => {
    await api.post('/auth/forgot-password', { email: data.email });
    form.innerHTML = `<p class="form-message form-message--success">If an account exists for ${esc(data.email)}, a reset link is on its way. The link expires in 1 hour.</p>`;
  });
}

if (page === 'reset-password') {
  const token = q.get('token');
  if (!token) message('This reset link is incomplete. Request a new one from the <a class="link" href="/forgot-password">reset page</a>.');
  bindForm(async (data) => {
    await api.post('/auth/reset-password', { token, password: data.password });
    form.innerHTML = `<p class="form-message form-message--success">Your password has been changed.</p><a class="btn btn--lg btn--block" href="/login">Log in</a>`;
  });
}

if (page === 'verify-email') {
  const el = $('#verify-state');
  const token = q.get('token');
  (async () => {
    try {
      if (!token) throw new Error('This verification link is incomplete.');
      await api.post('/auth/verify-email', { token });
      el.innerHTML = `<div class="status-icon status-icon--success">${icon('check')}</div><h1 style="margin-top:var(--space-5)">Email verified</h1><p class="lede">You can now make reservations.</p><div class="button-row" style="margin-top:var(--space-5)"><a class="btn" href="/">Browse residences</a><a class="btn btn--outline" href="/bookings">My bookings</a></div>`;
    } catch (err) {
      el.innerHTML = `<div class="status-icon status-icon--error">${icon('alert')}</div><h1 style="margin-top:var(--space-5)">Link not valid</h1><p class="lede">${esc(err.message)}</p><div class="button-row" style="margin-top:var(--space-5)"><a class="btn" href="/bookings">My bookings</a></div>`;
    }
  })();
}
