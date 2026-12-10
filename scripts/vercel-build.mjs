// Builds the static site for Vercel into ./public:
// pages become clean URLs (/bookings → bookings.html); each page's stylesheets are bundled into one
// file and its JS modules are served from a versioned folder (/v/<hash>/), so both can be cached
// forever at the edge and in the browser; module preloads remove the import waterfall.
// The API is served by the serverless function in /api (see vercel.json).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const src = path.join(root, 'frontend');
const out = path.join(root, 'public');

fs.rmSync(out, { recursive: true, force: true });
fs.mkdirSync(out, { recursive: true });
for (const dir of ['assets', 'css', 'js']) fs.cpSync(path.join(src, dir), path.join(out, dir), { recursive: true });

// ------------------------------------------------------------- Versioned CSS + JS
const sha = (text) => crypto.createHash('sha256').update(text).digest('hex').slice(0, 10);
const jsDir = path.join(src, 'js');
const cssDir = path.join(src, 'css');
const jsFiles = fs.readdirSync(jsDir).filter((f) => f.endsWith('.js')).sort();
const version = sha(jsFiles.map((f) => fs.readFileSync(path.join(jsDir, f), 'utf8')).join('\n')
  + fs.readdirSync(cssDir).sort().map((f) => fs.readFileSync(path.join(cssDir, f), 'utf8')).join('\n'));
const vRoot = `/v/${version}`;
fs.cpSync(jsDir, path.join(out, 'v', version, 'js'), { recursive: true });

const importsOf = (file) => [...fs.readFileSync(path.join(jsDir, file), 'utf8').matchAll(/^\s*import\s+(?:[^'"]*?\sfrom\s+)?['"]\.\/([\w.-]+\.js)['"]/gm)].map((m) => m[1]);
function graph(entry, seen = new Set()) {
  for (const dep of importsOf(entry)) if (!seen.has(dep)) { seen.add(dep); graph(dep, seen); }
  return seen;
}
const cssBundles = new Map();
function optimise(html) {
  // 1. Consecutive local stylesheets → one bundle.
  const links = [...html.matchAll(/^[ \t]*<link rel="stylesheet" href="\/css\/([\w.-]+\.css)">\n/gm)];
  if (links.length) {
    const files = links.map((m) => m[1]);
    const body = files.map((f) => `/* ${f} */\n${fs.readFileSync(path.join(cssDir, f), 'utf8')}`).join('\n');
    const name = `site.${sha(body)}.css`;
    if (!cssBundles.has(name)) {
      cssBundles.set(name, body);
      fs.mkdirSync(path.join(out, 'v', version), { recursive: true });
      fs.writeFileSync(path.join(out, 'v', version, name), body);
    }
    html = html.replace(links[0][0], `  <link rel="stylesheet" href="${vRoot}/${name}">\n`);
    for (const m of links.slice(1)) html = html.replace(m[0], '');
  }
  // 2. Entry module → versioned path, plus modulepreload for its whole import graph.
  const entry = html.match(/<script type="module" src="\/js\/([\w.-]+\.js)"><\/script>/);
  if (entry) {
    html = html.replace(entry[0], `<script type="module" src="${vRoot}/js/${entry[1]}"></script>`);
    const preloads = [entry[1], ...graph(entry[1])].map((f) => `  <link rel="modulepreload" href="${vRoot}/js/${f}">`).join('\n');
    html = html.replace('</head>', `${preloads}\n</head>`);
  }
  return html;
}

// Page file → served filename. The development payment sandbox is never published.
const pages = {
  'index.html': 'index.html',
  'property-details.html': 'property-details.html',
  'bookings.html': 'bookings.html',
  'booking.html': 'booking.html',
  'checkout.html': 'checkout.html',
  'confirmation.html': 'confirmation.html',
  'payment-callback.html': 'payment-callback.html',
  'login.html': 'login.html',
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
const siteUrl = (process.env.APP_URL
  || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : '')
  || process.env.URL            // Netlify: the site's primary URL
  || process.env.DEPLOY_PRIME_URL // Netlify: this deploy's URL
  || '').replace(/\/$/, '');
if (!siteUrl) console.warn('APP_URL is not set: social previews will use relative URLs.');
for (const [from, to] of Object.entries(pages)) {
  const raw = fs.readFileSync(path.join(src, 'pages', from), 'utf8');
  fs.writeFileSync(path.join(out, to), optimise(raw).replaceAll('__SITE_URL__', siteUrl));
}
// The residence page is rendered by the API function from frontend/pages (for per-residence social
// previews). On Vercel's build machine, point it at the same versioned bundles; the original
// /css and /js files stay published too, so the page works either way.
if (process.env.VERCEL) {
  for (const name of ['property-details.html', 'residences.html']) {
    const file = path.join(src, 'pages', name);
    fs.writeFileSync(file, optimise(fs.readFileSync(file, 'utf8')));
  }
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
fs.copyFileSync(path.join(src, 'assets', 'icons', 'favicon.ico'), path.join(out, 'favicon.ico'));
fs.writeFileSync(path.join(out, 'robots.txt'), 'User-agent: *\nDisallow: /admin\nDisallow: /bookings\nDisallow: /api/\n');
console.log(`Built static site into ${path.relative(root, out)}/ (${Object.keys(pages).length} pages, version ${version}, ${cssBundles.size} CSS bundles)`);
