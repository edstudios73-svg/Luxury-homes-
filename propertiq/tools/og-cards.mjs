// Designs the link-preview card for each property (media/<slug>/og.jpg, 1200×630): the property's
// photo, darkened on the left, with the Propertiq logo, a gold label, the name in Bodoni, the area,
// the price, small glass chips and two more photos. WhatsApp, Facebook, X and iMessage show it when a
// property link is shared.
//
// Needs Playwright (a headless browser):   node tools/og-cards.mjs
// Run it after adding a property, then commit the new og.jpg files.
import { createRequire } from 'node:module';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const { chromium } = require('playwright');
const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const { PROPERTIES } = await import(pathToFileURL(join(ROOT, 'js/data.js')).href);
const file = (p) => pathToFileURL(join(ROOT, p)).href;
const esc = (v) => String(v ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

const STAGE = { off_plan: 'Off-plan', under_construction: 'Under construction', ready: 'Ready to move in', completed: 'Completed' };
const TYPE = { townhouse: 'Townhouse', apartment: 'Apartment', house: 'House', commercial: 'Offices & stores' };
function price(p) {
  const pr = p.price || {};
  if (pr.on_request || !pr.amount) return { big: 'Price on request', small: '' };
  return { big: `${pr.currency || 'GHS'} ${Number(pr.amount).toLocaleString('en-US')}`, small: pr.period === 'month' ? 'per month' : pr.period === 'year' ? 'per year' : '' };
}
function chips(p) {
  const out = [];
  if (p.demo) out.push('Demo');
  if ((p.purposes || []).length > 1) out.push('Sale or rent'); else if (p.purpose) out.push(p.purpose === 'sale' ? 'For sale' : 'For rent');
  if (typeof p.bedrooms === 'number') out.push(`${p.bedrooms} beds`); else if (p.bedrooms) out.push(`${p.bedrooms} beds`);
  if (p.bathrooms) out.push(`${p.bathrooms} baths`);
  if (p.units) out.push(`${parseInt(p.units, 10) || p.units} units`);
  else if (p.size) out.push(p.size.max && p.size.max !== p.size.min ? `${p.size.min}–${p.size.max} m²` : `${Number(p.size.min).toLocaleString('en-US')} m²`);
  return out.slice(0, p.demo ? 5 : 4);
}
// Two more photos for the corner: interiors or the pool if there are any, otherwise the next views.
function extras(p) {
  const rest = (p.photos || []).slice(1);
  const nice = rest.filter((x) => /interior|pool|living|kitchen|lounge/i.test(`${x.src} ${x.alt} ${x.caption}`));
  return [...nice, ...rest].filter((x, i, a) => a.indexOf(x) === i).slice(0, 2);
}

function card(p) {
  const hero = p.photos[0];
  const pr = price(p);
  const label = [STAGE[p.stage], TYPE[p.type], p.location?.area].filter(Boolean).join(' · ');
  // "The Resilience, Tse Addo" → "The Resilience": the area is already on the line below.
  const area = p.location?.area || '';
  const name = area && p.title.toLowerCase().endsWith(`, ${area.toLowerCase()}`) ? p.title.slice(0, -(area.length + 2)) : p.title;
  return `<!doctype html><html><head><meta charset="utf-8"><style>
  @font-face { font-family: Bodoni; src: url("${file('assets/fonts/bodoni-moda.woff2')}") format("woff2"); font-weight: 400 700; }
  @font-face { font-family: Bodoni; src: url("${file('assets/fonts/bodoni-moda-italic.woff2')}") format("woff2"); font-style: italic; }
  @font-face { font-family: Manrope; src: url("${file('assets/fonts/manrope.woff2')}") format("woff2"); font-weight: 300 800; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { width: 1200px; height: 630px; overflow: hidden; background: #050505; }
  .card { position: relative; width: 1200px; height: 630px; overflow: hidden; font-family: Manrope, sans-serif; color: #fff; }
  .bg { position: absolute; inset: 0; background: url("${file(hero.src)}") center 42% / cover no-repeat; transform: scale(1.03); }
  .shade { position: absolute; inset: 0; background:
      linear-gradient(90deg, rgba(5,5,5,0.97) 0%, rgba(5,5,5,0.9) 30%, rgba(5,5,5,0.55) 52%, rgba(5,5,5,0.08) 75%, rgba(5,5,5,0) 100%),
      linear-gradient(0deg, rgba(5,5,5,0.75) 0%, rgba(5,5,5,0) 38%),
      radial-gradient(600px 420px at 0% 100%, rgba(201,179,138,0.22), transparent 70%); }
  .content { position: absolute; left: 64px; top: 56px; bottom: 56px; width: 640px; display: flex; flex-direction: column; }
  .logo { height: 40px; width: auto; align-self: flex-start; }
  .label { margin-top: 44px; font-size: 15px; font-weight: 700; letter-spacing: 0.22em; text-transform: uppercase; color: #c9b38a; }
  h1 { margin-top: 16px; font-family: Bodoni, serif; font-weight: 400; font-size: ${name.length > 26 ? 62 : 72}px; max-width: 600px; line-height: 0.98; letter-spacing: -0.02em; }
  .loc { margin-top: 18px; display: flex; align-items: center; gap: 10px; font-size: 21px; color: rgba(245,245,245,0.78); }
  .loc svg { width: 20px; height: 20px; }
  .bottom { margin-top: auto; }
  .price { display: flex; align-items: baseline; gap: 12px; }
  .price strong { font-size: 46px; font-weight: 800; letter-spacing: -0.02em; }
  .price span { font-size: 20px; color: rgba(245,245,245,0.7); }
  .chips { margin-top: 20px; display: flex; gap: 10px; flex-wrap: wrap; }
  .chip { padding: 10px 18px; border-radius: 999px; font-size: 17px; font-weight: 600; color: #fff;
    background: linear-gradient(160deg, rgba(255,255,255,0.2), rgba(255,255,255,0.06)); border: 1px solid rgba(255,255,255,0.24); backdrop-filter: blur(14px); }
  .chip:first-child { background: #fff; color: #050505; border-color: transparent; }
  .thumbs { position: absolute; right: 48px; bottom: 48px; display: flex; gap: 14px; padding: 10px; border-radius: 26px;
    background: linear-gradient(160deg, rgba(255,255,255,0.22), rgba(255,255,255,0.06)); border: 1px solid rgba(255,255,255,0.26); backdrop-filter: blur(18px); box-shadow: 0 30px 60px -20px rgba(0,0,0,0.8); }
  .thumbs img { width: 150px; height: 112px; object-fit: cover; border-radius: 17px; display: block; }
  .tag { position: absolute; right: 48px; top: 48px; display: flex; align-items: center; gap: 9px; padding: 11px 18px; border-radius: 999px; font-size: 16px; font-weight: 700;
    background: rgba(5,5,5,0.55); border: 1px solid rgba(201,179,138,0.55); color: #e6d3ae; backdrop-filter: blur(14px); }
  .tag i { width: 9px; height: 9px; border-radius: 50%; background: #c9b38a; box-shadow: 0 0 0 5px rgba(201,179,138,0.25); }
  </style></head><body><div class="card">
    <div class="bg"></div><div class="shade"></div>
    <div class="tag"><i></i>${p.demo && p.developer ? `Demo · by ${esc(p.developer)}` : 'Live directions to the door'}</div>
    <div class="content">
      <img class="logo" src="${file('assets/brand/propertiq-logo.webp')}" alt="">
      <p class="label">${esc(label)}</p>
      <h1>${esc(name)}</h1>
      <p class="loc"><svg viewBox="0 0 24 24" fill="none" stroke="#c9b38a" stroke-width="1.8"><path d="M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21Z"/><circle cx="12" cy="9.5" r="2.5"/></svg>${esc([p.location?.area, p.location?.city].filter(Boolean).join(', '))}</p>
      <div class="bottom">
        <p class="price"><strong>${esc(pr.big)}</strong>${pr.small ? `<span>${esc(pr.small)}</span>` : ''}</p>
        <div class="chips">${chips(p).map((c) => `<span class="chip">${esc(c)}</span>`).join('')}</div>
      </div>
    </div>
    ${extras(p).length ? `<div class="thumbs">${extras(p).map((x) => `<img src="${file(x.src)}" alt="">`).join('')}</div>` : ''}
  </div></body></html>`;
}

const tmp = mkdtempSync(join(tmpdir(), 'propertiq-og-'));
const browser = await chromium.launch();
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, deviceScaleFactor: 1 });
for (const p of PROPERTIES.filter((x) => x.photos?.length)) {
  // Opened from a file (not setContent) so the page may load the local photos, logo and fonts.
  const html = join(tmp, `${p.slug}.html`);
  writeFileSync(html, card(p));
  await page.goto(pathToFileURL(html).href, { waitUntil: 'load' });
  await page.evaluate(() => document.fonts.ready);
  await page.waitForTimeout(300);
  const out = join(ROOT, 'media', p.slug, 'og.jpg');
  await page.screenshot({ path: out, type: 'jpeg', quality: 86 });
  console.log(`media/${p.slug}/og.jpg`);
}
await browser.close();
