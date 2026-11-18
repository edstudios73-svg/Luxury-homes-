// Builds the static site for Vercel into ./public:
// pages become clean URLs (/bookings → bookings.html), and assets, CSS and JS are copied as-is.
// The API is served by the serverless function in /api (see vercel.json).
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const src = path.join(root, 'frontend');
const out = path.join(root, 'public');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const dir of ['assets', 'css', 'js']) fs.cpSync(path.join(src, dir), path.join(out, dir), { recursive: true });

// Page file → served filename. The development payment sandbox is never published.
const pages = {
  'index.html': 'index.html',
  'property-details.html': 'property-details.html',
  'bookings.html': 'bookings.html',
  'booking.html': 'booking.html',
  'confirmation.html': 'confirmation.html',
  'payment-callback.html': 'payment-callback.html',
  'login.html': 'login.html',
  'register.html': 'register.html',
  'forgot-password.html': 'forgot-password.html',
  'reset-password.html': 'reset-password.html',
  'verify-email.html': 'verify-email.html',
  'privacy.html': 'privacy.html',
  'terms.html': 'terms.html',
  'cancellation-policy.html': 'cancellation-policy.html',
  'admin-dashboard.html': 'admin.html',
  '404.html': '404.html',
};
// Absolute URLs for canonical links and social previews (Open Graph / Twitter cards).
const siteUrl = (process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '')).replace(/\/$/, '');
if (!siteUrl) console.warn('APP_URL is not set: social previews will use relative URLs.');
for (const [from, to] of Object.entries(pages)) {
  const html = fs.readFileSync(path.join(src, 'pages', from), 'utf8').replaceAll('__SITE_URL__', siteUrl);
  fs.writeFileSync(path.join(out, to), html);
}
fs.writeFileSync(path.join(out, 'site.webmanifest'), JSON.stringify({
  name: 'Aurelia Residence',
  short_name: 'Aurelia',
  description: 'Luxury short stays in Ghana. Book instantly.',
  start_url: '/',
  display: 'standalone',
  background_color: '#050505',
  theme_color: '#050505',
  icons: [
    { src: '/assets/icons/icon-192.png', sizes: '192x192', type: 'image/png' },
    { src: '/assets/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' },
  ],
}, null, 2));
fs.copyFileSync(path.join(src, 'assets', 'icons', 'favicon.svg'), path.join(out, 'favicon.svg'));
fs.writeFileSync(path.join(out, 'robots.txt'), 'User-agent: *\nDisallow: /admin\nDisallow: /bookings\nDisallow: /api/\n');
console.log(`Built static site into ${path.relative(root, out)}/ (${Object.keys(pages).length} pages)`);
