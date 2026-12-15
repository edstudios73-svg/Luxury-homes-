// HTML pages with absolute social-preview URLs, and per-residence previews (title, summary,
// cover photo, price, structured data) so a shared residence link shows that residence.
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';
import { one } from '../db/index.js';
import { CATALOGUE_PAGE_SIZE, CATEGORIES, defaultCatalogue, findPublishedBySlug, propertyPayload } from '../services/properties.js';

const pagesDir = path.join(config.frontendRoot, 'pages');
const cache = new Map();

// On runtimes without a readable filesystem (e.g. Cloudflare Workers), the page templates are bundled
// at build time and seeded into the cache up front, so pageHtml() never calls fs.readFileSync.
export function primePages(map) {
  for (const [file, raw] of Object.entries(map || {})) cache.set(file, raw);
}

const escAttr = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const absolute = (url, site) => (/^https?:\/\//.test(url) ? url : `${site}${url.startsWith('/') ? '' : '/'}${url}`);

// Site photos ship as WebP with an 800px phone copy (see components.js photoUrl/photoSrcset).
const SITE_PHOTO = /^(\/assets\/images\/(?:library|residences\/[\w-]+)\/)([\w.-]+)\.jpg$/;
const CARD_SIZES = '(min-width: 1180px) 25vw, (min-width: 640px) 50vw, 100vw';
function imagePreload(url, sizes) {
  const m = SITE_PHOTO.exec(url || '');
  if (!m) return url ? `  <link rel="preload" as="image" href="${escAttr(url)}" fetchpriority="high">\n` : '';
  return `  <link rel="preload" as="image" type="image/webp" imagesrcset="${m[1]}sm/${m[2]}.webp 800w, ${m[1]}${m[2]}.webp 1400w" imagesizes="${sizes}" fetchpriority="high">\n`;
}
/** Embeds data for the page script as inert JSON (allowed by the CSP; never executed). */
const dataBlock = (id, data) => `  <script type="application/json" id="${id}">${JSON.stringify(data).replace(/</g, '\\u003c')}</script>\n`;

/**
 * The residences list with its first page of results already inside, plus preloads for the first
 * photos, so cards and images appear without waiting for a separate API round trip.
 */
export async function residencesPageHtml(siteUrl = config.appUrl) {
  const html = pageHtml('residences.html', siteUrl);
  if (!config.databaseUrl) return html;
  try {
    const catalogue = await defaultCatalogue();
    const preloads = catalogue.items.slice(0, 4).map((c) => imagePreload(c.cover_image?.url, CARD_SIZES)).join('');
    return html.replace('</head>', `${preloads}</head>`).replace('</body>', `${dataBlock('initial-catalogue', { page_size: CATALOGUE_PAGE_SIZE, ...catalogue })}</body>`);
  } catch (err) {
    console.error('[page-meta] catalogue', err.message);
    return html;
  }
}

/** Reads a page from frontend/pages and fills in the site URL used by canonical and Open Graph tags. */
export function pageHtml(file, siteUrl = config.appUrl) {
  let raw = cache.get(file);
  if (raw === undefined) {
    // On Cloudflare Workers the cache is primed from the bundle, so this fs fallback is never hit;
    // guard it anyway so an unexpected miss degrades instead of throwing.
    try { raw = fs.readFileSync(path.join(pagesDir, file), 'utf8'); } catch { raw = ''; }
    if (config.isProduction && raw) cache.set(file, raw);
  }
  return raw.replaceAll('__SITE_URL__', siteUrl);
}

function setMeta(html, attr, key, value) {
  const re = new RegExp(`(<meta ${attr}="${key.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}" content=")[^"]*(")`);
  return html.replace(re, `$1${escAttr(value)}$2`);
}

/** The residence page with that residence's own title, description, image and JSON-LD. */
export async function propertyPageHtml(slug, siteUrl = config.appUrl) {
  const html = pageHtml('property-details.html', siteUrl);
  if (!config.databaseUrl || !/^[a-z0-9-]{1,100}$/.test(slug)) return html;
  let p;
  try {
    p = await one(
      `SELECT p.*, (SELECT url FROM property_images i WHERE i.property_id = p.id ORDER BY is_cover DESC, sort_order, id LIMIT 1) AS cover_url,
              (SELECT alt FROM property_images i WHERE i.property_id = p.id ORDER BY is_cover DESC, sort_order, id LIMIT 1) AS cover_alt
       FROM properties p WHERE p.slug = :slug AND p.status = 'published'`,
      { slug },
    );
  } catch (err) {
    console.error('[page-meta]', err.message);
    return html;
  }
  if (!p) return html;

  const price = `GHS ${(p.nightly_rate / 100).toLocaleString('en-GH', { maximumFractionDigits: 0 })}`;
  const kind = CATEGORIES[p.category]?.singular || 'Residence';
  const title = `${p.name}, ${p.area} — Aurelia Residence`;
  const description = `${p.summary || `${kind} in ${p.area}, ${p.city}.`} ${p.bedrooms} bedroom${p.bedrooms === 1 ? '' : 's'}, sleeps ${p.max_guests}. From ${price} per night. Book instantly.`.trim();
  const url = `${siteUrl}/properties/${p.slug}`;
  const card = path.join(config.frontendRoot, 'assets', 'og', `${p.slug}.jpg`);
  let hasCard = false;
  try { hasCard = fs.existsSync(card); } catch { hasCard = false; }
  // Card order: the admin-drawn card (newest), the hand-made card, then the plain cover photo.
  const branded = Boolean(p.og_image_url) || hasCard;
  const image = p.og_image_url ? absolute(p.og_image_url, siteUrl)
    : hasCard ? `${siteUrl}/assets/og/${p.slug}.jpg` : p.cover_url ? absolute(p.cover_url, siteUrl) : `${siteUrl}/assets/images/og-image.jpg`;
  const alt = branded ? `${p.name}, ${p.area} — from ${price} per night at Aurelia Residence` : p.cover_alt || p.name;

  let out = html.replace(/<title>[^<]*<\/title>/, `<title>${escAttr(title)}</title>`);
  out = setMeta(out, 'name', 'description', description);
  for (const [attr, key, value] of [
    ['property', 'og:type', 'website'], ['property', 'og:title', title], ['property', 'og:description', description],
    ['property', 'og:url', url], ['property', 'og:image', image], ['property', 'og:image:secure_url', image],
    ['property', 'og:image:alt', alt], ['name', 'twitter:title', title], ['name', 'twitter:description', description],
    ['name', 'twitter:image', image], ['name', 'twitter:image:alt', alt],
  ]) out = setMeta(out, attr, key, value);
  out = out.replace(/<link rel="canonical" href="[^"]*">/, `<link rel="canonical" href="${escAttr(url)}">`);
  // Branded cards are 1200×630 JPEGs; raw cover photos are not, so drop the fixed dimensions for those.
  if (!branded) out = out.replace(/\s*<meta property="og:image:(width|height|type)" content="[^"]*">/g, '');

  const jsonLd = {
    '@context': 'https://schema.org',
    '@type': p.category.includes('apartment') ? 'Apartment' : 'House',
    name: p.name,
    description: p.summary || p.description.slice(0, 300),
    url,
    image,
    numberOfRooms: p.bedrooms,
    numberOfBedrooms: p.bedrooms,
    numberOfBathroomsTotal: p.bathrooms,
    occupancy: { '@type': 'QuantitativeValue', maxValue: p.max_guests },
    address: { '@type': 'PostalAddress', addressLocality: `${p.area}, ${p.city}`, addressRegion: p.region || undefined, addressCountry: 'GH' },
    offers: { '@type': 'Offer', price: (p.nightly_rate / 100).toFixed(2), priceCurrency: 'GHS', availability: 'https://schema.org/InStock', url },
    provider: { '@type': 'Organization', name: 'Aurelia Residence', url: siteUrl },
  };
  const ld = `  <script type="application/ld+json">${JSON.stringify(jsonLd).replace(/</g, '\\u003c')}</script>\n`;
  out = out.replace('</head>', `${imagePreload(p.cover_url, '100vw')}${ld}</head>`);
  // The page script renders straight from this instead of fetching it again.
  try {
    const payload = await propertyPayload(await findPublishedBySlug(p.slug));
    out = out.replace('</body>', `${dataBlock('initial-property', payload)}</body>`);
  } catch (err) {
    console.error('[page-meta] property payload', err.message);
  }
  return out;
}

/** Web app manifest for "Add to home screen". */
export function webManifest() {
  return JSON.stringify({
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
  }, null, 2);
}
