// DEMONSTRATION DATA, clearly labelled (is_demo = true, shown as "Demo listing" on the site).
// These are NOT real Aurelia Residence properties and cannot be booked. Three are kept as showcases
// alongside the real residences; remove them any time with: npm run seed:demo:remove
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
  }
];

const RULES = 'No smoking indoors\nNo parties or events\nQuiet hours from 10 pm to 7 am\nGuests must present a valid ID at check-in\nPets are not allowed';


/** Inserts the demo residences that do not exist yet. Returns how many were created. */
export async function seedDemo() {
let created = 0;
await transaction(async () => {
  for (const d of DEMO) {
    const slug = slugify(d.name);
    if ((await all('SELECT 1 AS x FROM properties WHERE slug = :slug', { slug })).length) continue;
    const description = `${d.summary}\n\nThis is demonstration content used while the website is being built. It shows how a property page presents its space, amenities and pricing. It is not a real Aurelia Residence listing and cannot be booked.\n\nThe ${d.bedrooms}-bedroom layout sleeps up to ${d.max_guests} guests across ${d.living_areas} living area${d.living_areas > 1 ? 's' : ''}.`;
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
