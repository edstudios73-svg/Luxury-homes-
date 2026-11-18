// Property queries and serialisation.
import { config } from '../config.js';
import { all, one } from '../db/index.js';
import { addDays, eachNight, todayIso } from '../lib/dates.js';

export const CATEGORIES = {
  luxury_apartment: { label: 'Luxury Apartments', singular: 'Luxury apartment', type: 'Apartment' },
  serviced_apartment: { label: 'Serviced Apartments', singular: 'Serviced apartment', type: 'Apartment' },
  modern_house: { label: 'Modern Houses', singular: 'Modern house', type: 'House' },
  luxury_home: { label: 'Luxury Homes', singular: 'Luxury home', type: 'House' },
};

// SQL fragment: does booking alias `b` currently occupy its dates?
export const ACTIVE_BOOKING_SQL = `(
  b.status = 'confirmed'
  OR (b.status = 'pending_payment' AND b.hold_expires_at > now())
  OR (b.status = 'payment_processing' AND (b.hold_expires_at + interval '${config.rules.processingGraceMinutes} minutes') > now())
)`;

export async function imagesFor(propertyId) {
  return await all('SELECT id, url, alt, is_cover, sort_order FROM property_images WHERE property_id = :propertyId ORDER BY is_cover DESC, sort_order, id', { propertyId });
}

export async function amenitiesFor(propertyId) {
  return await all(
    `SELECT a.id, a.code, a.name, a.icon FROM property_amenities pa JOIN amenities a ON a.id = pa.amenity_id
     WHERE pa.property_id = :propertyId ORDER BY a.name`,
    { propertyId },
  );
}

export async function feesFor(propertyId) {
  return await all('SELECT id, label, amount, charge_type FROM property_fees WHERE property_id = :propertyId ORDER BY id', { propertyId });
}

/**
 * SELECT list + join that loads each property's cover photo in the same query, so listings need a
 * single round trip instead of one extra query per card.
 */
export const CARD_FROM = `properties p
  LEFT JOIN LATERAL (SELECT url AS cover_url, alt AS cover_alt FROM property_images i
    WHERE i.property_id = p.id ORDER BY i.is_cover DESC, i.sort_order, i.id LIMIT 1) c ON true`;

/** Card-sized representation used in listings. */
export async function toCard(p) {
  const cover = p.cover_url !== undefined
    ? (p.cover_url ? { url: p.cover_url, alt: p.cover_alt } : null)
    : await one('SELECT url, alt FROM property_images WHERE property_id = :id ORDER BY is_cover DESC, sort_order, id LIMIT 1', { id: p.id });
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    category: p.category,
    category_label: CATEGORIES[p.category]?.singular,
    property_type: CATEGORIES[p.category]?.type,
    city: p.city,
    area: p.area,
    bedrooms: p.bedrooms,
    bathrooms: p.bathrooms,
    max_guests: p.max_guests,
    nightly_rate: p.nightly_rate,
    summary: p.summary,
    featured: Boolean(p.featured),
    is_demo: Boolean(p.is_demo),
    cover_image: cover ? { url: cover.url, alt: cover.alt || p.name } : null,
  };
}

/** Full public representation. The street address is withheld until a booking is confirmed. */
export async function toDetail(p) {
  // Independent lookups run in parallel.
  const [card, images, amenities, fees] = await Promise.all([toCard(p), imagesFor(p.id), amenitiesFor(p.id), feesFor(p.id)]);
  return {
    ...card,
    description: p.description,
    region: p.region,
    latitude: p.latitude,
    longitude: p.longitude,
    living_areas: p.living_areas,
    weekly_rate: p.weekly_rate,
    monthly_rate: p.monthly_rate,
    house_rules: p.house_rules.split('\n').map((r) => r.trim()).filter(Boolean),
    check_in_time: p.check_in_time,
    check_out_time: p.check_out_time,
    images: images.map((i) => ({ url: i.url, alt: i.alt || p.name })),
    amenities,
    fees,
  };
}

export async function findPublishedBySlug(slug) {
  return await one("SELECT * FROM properties WHERE slug = :slug AND status = 'published'", { slug });
}

/** GET /properties/:slug payload: the residence plus up to three related cards. */
export async function propertyPayload(p) {
  const related = await all(
    `SELECT p.*, c.cover_url, c.cover_alt FROM ${CARD_FROM} WHERE p.status = 'published' AND p.id <> :id AND (p.category = :c OR p.city = :city)
     ORDER BY (p.pin_order IS NULL), p.pin_order, p.featured DESC LIMIT 3`,
    { id: p.id, c: p.category, city: p.city },
  );
  return { property: await toDetail(p), related: await Promise.all(related.map(toCard)) };
}

export const CATALOGUE_PAGE_SIZE = 9;
/** The unfiltered first page of the catalogue, shaped exactly like GET /properties. */
export async function defaultCatalogue() {
  const filters = { destination: '', guests: null, bedrooms: null, bathrooms: null, priceMin: null, priceMax: null, categories: [], amenities: [], sort: 'recommended' };
  const result = await searchProperties(filters, { offset: 0, size: CATALOGUE_PAGE_SIZE });
  return { ...result, page: 1, page_size: CATALOGUE_PAGE_SIZE, has_more: result.items.length < result.total };
}

const SORTS = {
  recommended: '(p.pin_order IS NULL), p.pin_order, p.pinned DESC, p.featured DESC, p.created_at DESC, p.id',
  price_asc: 'p.nightly_rate ASC',
  price_desc: 'p.nightly_rate DESC',
  newest: 'p.created_at DESC',
  guests_desc: 'p.max_guests DESC, p.nightly_rate ASC',
};

export async function searchProperties(filters, { offset = 0, size = 12 } = {}) {
  const where = ["p.status = 'published'"];
  const params = {};
  if (filters.destination) {
    where.push('(p.city ILIKE :dest OR p.area ILIKE :dest OR p.region ILIKE :dest OR p.name ILIKE :dest)');
    params.dest = `%${filters.destination.replace(/[%_]/g, '')}%`;
  }
  if (filters.guests) { where.push('p.max_guests >= :guests'); params.guests = filters.guests; }
  if (filters.bedrooms) { where.push('p.bedrooms >= :bedrooms'); params.bedrooms = filters.bedrooms; }
  if (filters.bathrooms) { where.push('p.bathrooms >= :bathrooms'); params.bathrooms = filters.bathrooms; }
  if (filters.priceMin != null) { where.push('p.nightly_rate >= :priceMin'); params.priceMin = filters.priceMin; }
  if (filters.priceMax != null) { where.push('p.nightly_rate <= :priceMax'); params.priceMax = filters.priceMax; }
  if (filters.categories?.length) {
    const keys = filters.categories.filter((c) => CATEGORIES[c]);
    if (keys.length) {
      where.push(`p.category IN (${keys.map((_, i) => `:cat${i}`).join(',')})`);
      keys.forEach((c, i) => { params[`cat${i}`] = c; });
    }
  }
  if (filters.amenities?.length) {
    filters.amenities.slice(0, 20).forEach((code, i) => {
      where.push(`EXISTS (SELECT 1 FROM property_amenities pa JOIN amenities a ON a.id = pa.amenity_id WHERE pa.property_id = p.id AND a.code = :am${i})`);
      params[`am${i}`] = code;
    });
  }
  if (filters.checkIn && filters.checkOut) {
    // Residences that accept overlapping bookings stay available whatever else is booked.
    where.push(`(p.allow_overlapping OR NOT EXISTS (SELECT 1 FROM bookings b WHERE b.property_id = p.id AND b.check_in < :checkOut AND b.check_out > :checkIn AND ${ACTIVE_BOOKING_SQL}))`);
    where.push('NOT EXISTS (SELECT 1 FROM availability_blocks a WHERE a.property_id = p.id AND a.start_date < :checkOut AND a.end_date > :checkIn)');
    params.checkIn = filters.checkIn;
    params.checkOut = filters.checkOut;
  }
  const whereSql = where.join(' AND ');
  // One query returns the page of cards, their cover photos and the total count.
  const rows = await all(
    `SELECT p.*, c.cover_url, c.cover_alt, COUNT(*) OVER () AS total_count FROM ${CARD_FROM}
     WHERE ${whereSql} ORDER BY ${SORTS[filters.sort] || SORTS.recommended} LIMIT :size OFFSET :offset`,
    { ...params, size, offset },
  );
  const total = rows.length ? rows[0].total_count : offset ? (await one(`SELECT COUNT(*) AS n FROM properties p WHERE ${whereSql}`, params)).n : 0;
  return { total, items: await Promise.all(rows.map(toCard)) };
}

/** Nights (ISO dates) that cannot be booked between from and to. */
export async function unavailableNights(propertyId, from, to, { excludeBookingId = null } = {}) {
  const set = new Set();
  // Other guests' bookings only occupy nights on residences that do not accept overlapping bookings.
  const bookings = await all(
    `SELECT b.check_in, b.check_out FROM bookings b JOIN properties pr ON pr.id = b.property_id
     WHERE b.property_id = :propertyId AND NOT pr.allow_overlapping AND b.check_in < :to AND b.check_out > :from
       AND b.id IS DISTINCT FROM :exclude AND ${ACTIVE_BOOKING_SQL}`,
    { propertyId, from, to, exclude: excludeBookingId },
  );
  const blocks = await all(
    'SELECT start_date AS check_in, end_date AS check_out FROM availability_blocks WHERE property_id = :propertyId AND start_date < :to AND end_date > :from',
    { propertyId, from, to },
  );
  for (const r of [...bookings, ...blocks]) {
    for (const night of eachNight(r.check_in < from ? from : r.check_in, r.check_out > to ? to : r.check_out)) set.add(night);
  }
  return [...set].sort();
}

export async function availabilityWindow(property, from, months = 3) {
  const start = from && from > todayIso() ? from : todayIso();
  const end = addDays(start, Math.min(months, 12) * 31);
  // Earliest check-in date respecting the 24-hour advance rule.
  const earliest = new Date(Date.now() + config.rules.minAdvanceHours * 3_600_000);
  let earliestIso = earliest.toISOString().slice(0, 10);
  if (new Date(`${earliestIso}T${property.check_in_time}:00Z`) < earliest) earliestIso = addDays(earliestIso, 1);
  return {
    from: start,
    to: end,
    unavailable: await unavailableNights(property.id, start, end),
    earliest_check_in: earliestIso,
    min_nights: config.rules.minNights,
    max_nights: config.rules.maxNights,
  };
}
