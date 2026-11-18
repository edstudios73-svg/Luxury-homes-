// Generates the brand images from the live design (real fonts, logo and residence photos):
//   - frontend/assets/images/og-image.jpg      site-wide social preview (1200 × 630)
//   - frontend/assets/og/<slug>.jpg            one preview per published, non-demo residence
//   - frontend/assets/icons/*                  favicon, app and touch icons from the logo's house mark
//
// Usage (needs Playwright and a running local server):  node scripts/generate-brand-assets.mjs http://localhost:4100
// Re-run after changing a residence's name, photos or nightly rate so its link preview stays accurate.
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const BASE = (process.argv[2] || 'http://localhost:4100').replace(/\/$/, '');
const root = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const assets = path.join(root, 'frontend', 'assets');
fs.mkdirSync(path.join(assets, 'og'), { recursive: true });

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const ghs = (pesewas) => `GHS ${(pesewas / 100).toLocaleString('en-GB')}`;
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

const BASE_CSS = `
  @font-face { font-family: Bodoni; src: url(${BASE}/assets/fonts/bodoni-moda.woff2) format("woff2"); font-weight: 400 700; }
  @font-face { font-family: Manrope; src: url(${BASE}/assets/fonts/manrope.woff2) format("woff2"); font-weight: 300 800; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 1200px; height: 630px; overflow: hidden; background: #050505; color: #f5f5f5; font-family: Manrope, sans-serif; }
  .serif { font-family: Bodoni, serif; font-weight: 400; letter-spacing: -0.02em; }
  .eyebrow { font-size: 15px; letter-spacing: 0.24em; text-transform: uppercase; color: #c9b38a; font-weight: 700; }
  .pill { display: inline-flex; align-items: center; height: 40px; padding: 0 18px; border-radius: 999px; font-size: 17px; font-weight: 600;
          background: linear-gradient(160deg, rgba(255,255,255,.14), rgba(255,255,255,.04)); border: 1px solid rgba(255,255,255,.22);
          box-shadow: inset 0 1px 0 rgba(255,255,255,.2); backdrop-filter: blur(20px); }
  .pill--solid { background: #fff; color: #050505; border-color: #fff; }
`;

function siteCard(items) {
  const [a, b, c] = items.map((p) => `${BASE}${p.cover_image.url}`);
  return `<!doctype html><html><head><style>${BASE_CSS}
    body { position: relative; }
    .lamp { position: absolute; width: 760px; height: 760px; border-radius: 50%; left: -260px; top: -320px;
            background: radial-gradient(closest-side, rgba(255,255,255,.12), transparent); }
    .left { position: absolute; left: 72px; top: 64px; bottom: 64px; width: 560px; display: flex; flex-direction: column; justify-content: space-between; z-index: 2; }
    .logo { height: 70px; width: auto; align-self: flex-start; }
    h1 { font-size: 76px; line-height: .98; margin: 14px 0 18px; }
    h1 em { font-style: italic; color: #c9b38a; }
    .sub { font-size: 22px; line-height: 1.45; color: #a1a1aa; max-width: 500px; }
    .row { display: flex; gap: 10px; flex-wrap: wrap; }
    .photos { position: absolute; right: 0; top: 0; bottom: 0; width: 540px; display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr; gap: 12px; padding: 24px 24px 24px 0; }
    .photos div { border-radius: 22px; background-size: cover; background-position: center; box-shadow: inset 0 0 0 1px rgba(255,255,255,.18); }
    .photos div:first-child { grid-row: span 2; }
    .fade { position: absolute; right: 340px; top: 0; bottom: 0; width: 260px; background: linear-gradient(90deg, #050505, rgba(5,5,5,0)); z-index: 1; }
  </style></head><body>
    <div class="lamp"></div>
    <div class="photos"><div style="background-image:url(${a})"></div><div style="background-image:url(${b})"></div><div style="background-image:url(${c})"></div></div>
    <div class="fade"></div>
    <div class="left">
      <img class="logo" src="${BASE}/assets/brand/logo.png" alt="">
      <div>
        <p class="eyebrow">Luxury short stays · Accra &amp; Aburi</p>
        <h1 class="serif">Stay somewhere <em>extraordinary.</em></h1>
        <p class="sub">Penthouses, suites and villas in Accra and the green hills of Aburi. Reserve in minutes, no account needed.</p>
      </div>
      <div class="row"><span class="pill pill--solid">Book instantly</span><span class="pill">Mobile Money or card</span><span class="pill">GHS pricing</span></div>
    </div>
  </body></html>`;
}

function residenceCard(p) {
  return `<!doctype html><html><head><style>${BASE_CSS}
    .bg { position: absolute; inset: 0; background: url(${BASE}${p.cover_image.url}) center/cover; }
    .shade { position: absolute; inset: 0; background: linear-gradient(90deg, rgba(5,5,5,.94) 0%, rgba(5,5,5,.78) 40%, rgba(5,5,5,.15) 75%, rgba(5,5,5,.05) 100%),
             linear-gradient(0deg, rgba(5,5,5,.6), transparent 40%); }
    .content { position: absolute; left: 72px; top: 60px; bottom: 60px; width: 640px; display: flex; flex-direction: column; justify-content: space-between; }
    .logo { height: 58px; width: auto; align-self: flex-start; }
    h1 { font-size: 84px; line-height: .96; margin: 14px 0 14px; }
    .loc { font-size: 24px; color: rgba(245,245,245,.85); }
    .facts { display: flex; gap: 10px; flex-wrap: wrap; }
    .price { display: flex; align-items: baseline; gap: 10px; margin-bottom: 18px; }
    .price strong { font-size: 44px; font-weight: 800; letter-spacing: -0.02em; color: #fff; }
    .price span { font-size: 20px; color: #a1a1aa; }
  </style></head><body>
    <div class="bg"></div><div class="shade"></div>
    <div class="content">
      <img class="logo" src="${BASE}/assets/brand/logo.png" alt="">
      <div>
        <p class="eyebrow">${esc(p.category_label)} · ${esc(p.city === 'Accra' ? 'Accra' : p.area)}</p>
        <h1 class="serif">${esc(p.name)}</h1>
        <p class="loc">${esc(p.area)}, ${esc(p.city)}</p>
      </div>
      <div>
        <div class="price"><strong>${ghs(p.nightly_rate)}</strong><span>per night</span></div>
        <div class="facts"><span class="pill pill--solid">Book instantly</span><span class="pill">${plural(p.bedrooms, 'bedroom')}</span><span class="pill">${plural(p.bathrooms, 'bath')}</span><span class="pill">Sleeps ${p.max_guests}</span></div>
      </div>
    </div>
  </body></html>`;
}

// The logo's house outline (champagne, rounded caps) around a white "A", on near-black.
function iconHtml(size, { rounded }) {
  return `<!doctype html><html><head><style>${BASE_CSS}
    html, body { width: ${size}px; height: ${size}px; background: transparent; }
    .tile { width: ${size}px; height: ${size}px; border-radius: ${rounded ? size * 0.22 : 0}px; background: radial-gradient(circle at 30% 20%, #1c1c1c, #050505 70%); position: relative; overflow: hidden; }
    svg { position: absolute; inset: 0; width: 100%; height: 100%; }
  </style></head><body><div class="tile">
    <svg viewBox="0 0 512 512">
      <path d="M392 214 L270 120 Q256 109 242 120 L104 226 Q92 236 104 246 L132 246 L132 384 Q132 404 152 404 L300 404"
            fill="none" stroke="#c9b38a" stroke-width="30" stroke-linecap="round" stroke-linejoin="round"/>
      <text x="300" y="398" text-anchor="middle" font-family="Manrope" font-weight="800" font-size="250" fill="#ffffff" letter-spacing="-6">A</text>
    </svg>
  </div></body></html>`;
}

const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
await page.goto(`${BASE}/api/settings`); // same origin as the fonts, so they load
async function shoot(html, file, { width = 1200, height = 630, type = 'jpeg', transparent = false } = {}) {
  await page.setViewportSize({ width, height });
  await page.setContent(html, { waitUntil: 'networkidle' });
  await page.evaluate(async () => {
    await Promise.all([document.fonts.load('400 40px Bodoni'), document.fonts.load('800 40px Manrope'), document.fonts.load('600 40px Manrope')]);
    await document.fonts.ready;
  });
  await page.screenshot({ path: file, type, ...(type === 'jpeg' ? { quality: 88 } : {}), omitBackground: transparent });
  console.log('wrote', path.relative(root, file));
}

const res = await fetch(`${BASE}/api/properties?pageSize=30`).then((r) => r.json());
const real = res.items.filter((p) => !p.is_demo && p.cover_image);
const pick = (slug) => real.find((p) => p.slug === slug);
const trio = [pick('the-obsidian-villa'), pick('glasshouse-residence'), pick('the-platinum-penthouse')].filter(Boolean);
while (trio.length < 3 && real[trio.length]) trio.push(real[trio.length]);
await shoot(siteCard(trio), path.join(assets, 'images', 'og-image.jpg'));
for (const p of real) await shoot(residenceCard(p), path.join(assets, 'og', `${p.slug}.jpg`));

for (const [size, name, rounded] of [[512, 'icon-512.png', true], [192, 'icon-192.png', true], [180, 'apple-touch-icon.png', false], [64, 'favicon-64.png', true], [32, 'favicon-32.png', true]]) {
  await shoot(iconHtml(size, { rounded }), path.join(assets, 'icons', name), { width: size, height: size, type: 'png', transparent: true });
}
await browser.close();
