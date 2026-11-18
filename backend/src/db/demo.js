// DEMONSTRATION DATA, clearly labelled (is_demo = true, shown as "Demo listing" on the site).
// These are NOT real Aurelia Residence properties. Remove them before launch: npm run seed:demo:remove
// No reviews or testimonials are generated — those only come from real guests.
import { all, one, run, transaction } from './index.js';
import { slugify } from '../lib/validate.js';

const IMG = (id) => `/assets/images/library/${id}.jpg`;

const DEMO = [
  {
    name: 'Glasshouse Residence', category: 'luxury_home', city: 'Accra', area: 'East Legon', region: 'Greater Accra',
    bedrooms: 5, bathrooms: 5, living_areas: 3, max_guests: 10, nightly: 8500, weekly: 54000, monthly: 210000, featured: 1,
    summary: 'A five-bedroom glass and timber home with a private pool and garden.',
    images: ['1600585154340-be6161a56a0c', '1600607687939-ce8a6c25118c', '1600607687644-c7171b42498f', '1600566752355-35792bedcfea', '1484154218962-a197022b5858'],
    amenities: ['wifi', 'air_conditioning', 'backup_power', 'water_storage', 'kitchen', 'parking', 'pool', 'security', 'housekeeping', 'smart_tv', 'garden'],
    fees: [{ label: 'Cleaning fee', amount: 60000, charge_type: 'per_stay' }],
  },
  {
    name: 'The Linear House', category: 'modern_house', city: 'Accra', area: 'Airport Residential', region: 'Greater Accra',
    bedrooms: 4, bathrooms: 4, living_areas: 2, max_guests: 8, nightly: 6200, weekly: 39000, monthly: null, featured: 1,
    summary: 'Clean-lined four-bedroom house with an infinity pool and open-plan living.',
    images: ['1580587771525-78b9dba3b914', '1600210492486-724fe5c67fb0', '1631049307264-da0ec9d70304', '1600566752355-35792bedcfea'],
    amenities: ['wifi', 'air_conditioning', 'backup_power', 'water_storage', 'kitchen', 'parking', 'pool', 'security', 'workspace', 'washer'],
    fees: [{ label: 'Cleaning fee', amount: 45000, charge_type: 'per_stay' }],
  },
  {
    name: 'Cantonments Sky Suite', category: 'luxury_apartment', city: 'Accra', area: 'Cantonments', region: 'Greater Accra',
    bedrooms: 2, bathrooms: 2, living_areas: 1, max_guests: 4, nightly: 3200, weekly: 20500, monthly: 78000, featured: 1,
    summary: 'High-floor two-bedroom apartment with floor-to-ceiling windows and a city view.',
    images: ['1618221195710-dd6b41faaea6', '1600607687644-c7171b42498f', '1484154218962-a197022b5858', '1600566752355-35792bedcfea'],
    amenities: ['wifi', 'air_conditioning', 'backup_power', 'kitchen', 'parking', 'gym', 'security', 'elevator', 'smart_tv', 'balcony'],
    fees: [{ label: 'Cleaning fee', amount: 25000, charge_type: 'per_stay' }],
  },
  {
    name: 'Labone Serviced Studio', category: 'serviced_apartment', city: 'Accra', area: 'Labone', region: 'Greater Accra',
    bedrooms: 1, bathrooms: 1, living_areas: 1, max_guests: 2, nightly: 1650, weekly: 10500, monthly: 39000, featured: 0,
    summary: 'A calm one-bedroom serviced apartment with daily housekeeping and a dedicated workspace.',
    images: ['1586023492125-27b2c045efd7', '1505693416388-ac5ce068fe85', '1484154218962-a197022b5858'],
    amenities: ['wifi', 'air_conditioning', 'backup_power', 'kitchen', 'security', 'housekeeping', 'workspace', 'smart_tv', 'elevator'],
    fees: [],
  },
  {
    name: 'Courtyard Villa', category: 'luxury_home', city: 'Accra', area: 'Trasacco Valley', region: 'Greater Accra',
    bedrooms: 6, bathrooms: 6, living_areas: 3, max_guests: 12, nightly: 9800, weekly: 62000, monthly: null, featured: 1,
    summary: 'Six-bedroom villa arranged around a courtyard pool, made for family gatherings.',
    images: ['1613490493576-7fde63acd811', '1600596542815-ffad4c1539a9', '1600210492486-724fe5c67fb0', '1631049307264-da0ec9d70304'],
    amenities: ['wifi', 'air_conditioning', 'backup_power', 'water_storage', 'kitchen', 'parking', 'pool', 'security', 'housekeeping', 'garden', 'washer'],
    fees: [{ label: 'Cleaning fee', amount: 80000, charge_type: 'per_stay' }],
  },
  {
    name: 'Airport City Executive Apartment', category: 'serviced_apartment', city: 'Accra', area: 'Airport Residential', region: 'Greater Accra',
    bedrooms: 2, bathrooms: 2, living_areas: 1, max_guests: 3, nightly: 2400, weekly: 15500, monthly: 58000, featured: 0,
    summary: 'Two-bedroom serviced apartment minutes from the airport, with a fitness room and concierge.',
    images: ['1560448204-e02f11c3d0e2', '1617806118233-18e1de247200', '1615874959474-d609969a20ed'],
    amenities: ['wifi', 'air_conditioning', 'backup_power', 'kitchen', 'parking', 'gym', 'security', 'housekeeping', 'elevator', 'workspace'],
    fees: [],
  },
  {
    name: 'Timber Frame House', category: 'modern_house', city: 'Kumasi', area: 'Ahodwo', region: 'Ashanti',
    bedrooms: 3, bathrooms: 3, living_areas: 2, max_guests: 6, nightly: 3900, weekly: 25000, monthly: null, featured: 0,
    summary: 'Three-bedroom contemporary house with timber cladding and a landscaped lawn.',
    images: ['1600047509807-ba8f99d2cdde', '1600566753190-17f0baa2a6c3', '1554995207-c18c203602cb', '1505693416388-ac5ce068fe85'],
    amenities: ['wifi', 'air_conditioning', 'backup_power', 'water_storage', 'kitchen', 'parking', 'security', 'garden', 'washer'],
    fees: [{ label: 'Cleaning fee', amount: 30000, charge_type: 'per_stay' }],
  },
  {
    name: 'Ridge Garden Apartment', category: 'luxury_apartment', city: 'Accra', area: 'Cantonments', region: 'Greater Accra',
    bedrooms: 3, bathrooms: 3, living_areas: 1, max_guests: 6, nightly: 4100, weekly: 26000, monthly: 99000, featured: 0,
    summary: 'Three-bedroom apartment opening onto a shared garden and pool deck.',
    images: ['1600573472550-8090b5e0745e', '1493809842364-78817add7ffb', '1502672260266-1c1ef2d93688', '1522708323590-d24dbb6b0267'],
    amenities: ['wifi', 'air_conditioning', 'backup_power', 'kitchen', 'parking', 'pool', 'security', 'balcony', 'smart_tv'],
    fees: [{ label: 'Cleaning fee', amount: 30000, charge_type: 'per_stay' }],
  },
];

const RULES = 'No smoking indoors\nNo parties or events\nQuiet hours from 10 pm to 7 am\nGuests must present a valid ID at check-in\nPets are not allowed';


/** Inserts the demo residences that do not exist yet. Returns how many were created. */
export async function seedDemo() {
let created = 0;
await transaction(async () => {
  for (const d of DEMO) {
    const slug = slugify(d.name);
    if ((await all('SELECT 1 AS x FROM properties WHERE slug = :slug', { slug })).length) continue;
    const description = `${d.summary}\n\nThis is demonstration content used while the website is being built. It shows how a property page presents its space, amenities and pricing. It is not a real Aurelia Residence listing and cannot be booked once the company's real inventory is published.\n\nThe ${d.bedrooms}-bedroom layout sleeps up to ${d.max_guests} guests across ${d.living_areas} living area${d.living_areas > 1 ? 's' : ''}.`;
    const { lastInsertRowid } = await run(
      `INSERT INTO properties (slug, name, category, summary, description, city, area, region, address_line, bedrooms, bathrooms, living_areas,
         max_guests, nightly_rate, weekly_rate, monthly_rate, house_rules, status, featured, is_demo)
       VALUES (:slug, :name, :category, :summary, :description, :city, :area, :region, 'Demonstration listing — no real address', :bedrooms, :bathrooms,
         :living_areas, :max_guests, :nightly, :weekly, :monthly, :rules, 'published', :featured, true)
       RETURNING id`,
      { ...d, slug, description, nightly: d.nightly * 100, weekly: d.weekly ? d.weekly * 100 : null, monthly: d.monthly ? d.monthly * 100 : null, rules: RULES },
    );
    const id = Number(lastInsertRowid);
    for (const [i, img] of d.images.entries()) await run('INSERT INTO property_images (property_id, url, alt, sort_order, is_cover) VALUES (:id, :url, :alt, :i, :cover)', {
      id, url: IMG(img), alt: `${d.name} — photo ${i + 1}`, i, cover: i === 0,
    });
    for (const code of d.amenities) await run('INSERT INTO property_amenities (property_id, amenity_id) SELECT :id, id FROM amenities WHERE code = :code ON CONFLICT DO NOTHING', { id, code });
    for (const f of d.fees) await run('INSERT INTO property_fees (property_id, label, amount, charge_type) VALUES (:id, :label, :amount, :charge_type)', { id, ...f });
    created++;
  }
});
  return created;
}

/** Seeds demo residences only when the catalogue is completely empty (fresh database). */
export async function seedDemoIfEmpty() {
  const { n } = await one('SELECT COUNT(*) AS n FROM properties');
  return n === 0 ? seedDemo() : 0;
}

/** Removes demo residences; any with booking history are archived instead to keep records intact. */
export async function removeDemo() {
  const ids = (await all('SELECT id FROM properties WHERE is_demo')).map((r) => r.id);
  await transaction(async () => {
    for (const id of ids) {
      const hasBookings = (await all('SELECT 1 AS x FROM bookings WHERE property_id = :id LIMIT 1', { id })).length;
      if (hasBookings) await run("UPDATE properties SET status = 'archived' WHERE id = :id", { id });
      else await run('DELETE FROM properties WHERE id = :id', { id });
    }
  });
  return ids.length;
}
