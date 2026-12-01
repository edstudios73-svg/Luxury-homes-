// Writes one page per property (properties/<slug>.html) with that property's own title, description
// and photo in the page head, so a link pasted in WhatsApp, Facebook, X or iMessage shows the
// property itself instead of the general Propertiq preview. Link previews never run JavaScript, so
// these details have to be in the HTML file.
//
// Runs on every Vercel deploy (see vercel.json "buildCommand"). Run it yourself after editing
// js/data.js:   node tools/build-pages.mjs
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const SITE = (process.env.PROPERTIQ_URL || 'https://propertiq-aurelia.vercel.app').replace(/\/$/, '');
const { PROPERTIES } = await import(pathToFileURL(join(ROOT, 'js/data.js')).href);
const template = readFileSync(join(ROOT, 'property.html'), 'utf8');

const attr = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const num = (n) => Number(n).toLocaleString('en-US', { maximumFractionDigits: 0 });
function price(p) {
  if (p.coming_soon) return 'Coming soon';
  const pr = p.price || {};
  if (pr.on_request || !pr.amount) return 'Price on request';
  return `${pr.currency || 'GHS'} ${num(pr.amount)}${pr.period === 'month' ? ' a month' : pr.period === 'year' ? ' a year' : ''}`;
}
const purpose = (p) => ((p.purposes || []).length > 1 ? 'For sale or rent' : p.purpose === 'sale' ? 'For sale' : p.purpose === 'rent' ? 'For rent' : '');
const place = (p) => [p.location?.area, p.location?.city].filter(Boolean).join(', ') || 'Accra';
function clip(text, max) {
  const t = String(text || '').replace(/\s+/g, ' ').trim();
  if (t.length <= max) return t;
  return `${t.slice(0, t.lastIndexOf(' ', max - 1)).replace(/[,;:.]$/, '')}…`;
}

// Remove pages of properties that no longer exist.
const outDir = join(ROOT, 'properties');
mkdirSync(outDir, { recursive: true });
const keep = new Set(PROPERTIES.map((p) => `${p.slug}.html`));
for (const f of readdirSync(outDir)) if (f.endsWith('.html') && !keep.has(f)) rmSync(join(outDir, f));

for (const p of PROPERTIES) {
  const url = `${SITE}/properties/${p.slug}`;
  const ogFile = `/media/${p.slug}/og.jpg`;
  const photo = existsSync(join(ROOT, ogFile)) ? ogFile : p.photos?.[0]?.src;
  // A version tag from the image's content, so apps that remember previews fetch a new card.
  const version = photo && existsSync(join(ROOT, photo)) ? `?v=${createHash('sha1').update(readFileSync(join(ROOT, photo))).digest('hex').slice(0, 8)}` : '';
  const image = photo ? `${SITE}${photo}${version}` : `${SITE}/assets/og.jpg`;
  const isCard = photo === ogFile || !photo;
  const title = `${p.title} · ${place(p)}`;
  const facts = [p.demo ? 'Demo listing' : '', purpose(p), price(p)].filter(Boolean).join(' · ');
  const description = clip(`${facts}. ${p.summary || p.description || `${p.title} in ${place(p)}.`}`, 200);
  const alt = p.photos?.[0]?.alt || p.title;

  const head = `<title>${attr(`${p.title} · Propertiq`)}</title>
  <meta name="description" content="${attr(description)}">
  <link rel="canonical" href="${attr(url)}">
  <meta name="theme-color" content="#050505">
  <meta name="color-scheme" content="dark">
  <meta property="og:type" content="website">
  <meta property="og:site_name" content="Propertiq">
  <meta property="og:locale" content="en_GH">
  <meta property="og:title" content="${attr(title)}">
  <meta property="og:description" content="${attr(description)}">
  <meta property="og:url" content="${attr(url)}">
  <meta property="og:image" content="${attr(image)}">
  <meta property="og:image:secure_url" content="${attr(image)}">
  <meta property="og:image:type" content="image/jpeg">
  ${isCard ? '<meta property="og:image:width" content="1200">\n  <meta property="og:image:height" content="630">\n  ' : ''}<meta property="og:image:alt" content="${attr(alt)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${attr(title)}">
  <meta name="twitter:description" content="${attr(description)}">
  <meta name="twitter:image" content="${attr(image)}">
  <meta name="twitter:image:alt" content="${attr(alt)}">
  ${p.photos?.[0] ? `<link rel="preload" href="${attr(p.photos[0].src)}" as="image" fetchpriority="high">` : ''}`;

  // Replace the general title and preview tags of the template with this property's.
  const html = template
    .replace(/<title>[\s\S]*?<\/title>\s*/, '')
    .replace(/\s*<meta (name|property)="(description|theme-color|color-scheme|og:[^"]+|twitter:[^"]+)"[^>]*>/g, '')
    .replace(/\s*<link rel="canonical"[^>]*>/g, '')
    .replace(/<meta name="viewport"[^>]*>/, (m) => `${m}\n  ${head}`);
  writeFileSync(join(outDir, `${p.slug}.html`), html);
  console.log(`properties/${p.slug}.html  ·  ${title}`);
}
