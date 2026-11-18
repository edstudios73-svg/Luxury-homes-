-- The company's real residences (photos in frontend/assets/images/residences/), the owner's amenity
-- list shared by all of them, and the demo catalogue trimmed to three clearly labelled showcases.
-- Rates are per night (per day) in pesewas. Safe to re-run: every insert is idempotent.

insert into amenities (code, name, icon) values
  ('kitchen', 'Full kitchen with Bosch oven, stove and fridge', 'pan'),
  ('cooking_basics', 'Cooking basics, dishes and silverware', 'pan'),
  ('small_appliances', 'Blender, kettle and microwave', 'bolt'),
  ('dining_table', 'Dining table for four, with wine glasses', 'sofa'),
  ('cable_tv', 'Cable TV', 'tv'),
  ('wifi', 'Free high-speed Wi-Fi', 'wifi'),
  ('workspace', 'Dedicated workspace', 'desk'),
  ('air_conditioning', 'Air conditioning and heating', 'snow'),
  ('washer', 'In-unit washer and drying rack', 'washer'),
  ('hair_dryer', 'Hair dryer and hot water', 'drop'),
  ('essentials', 'Bed linen, towels and a full essentials kit', 'sparkle'),
  ('balcony', 'Private patio or balcony with sun loungers', 'sun'),
  ('pool', 'Swimming pool with lounge', 'waves'),
  ('gym', 'Gym in the building', 'dumbbell'),
  ('mini_golf', 'Mini golf', 'leaf'),
  ('parking', 'Free parking on the premises', 'car'),
  ('elevator', 'Step-free lift (132 cm deep, 81 cm doorway)', 'elevator'),
  ('supermarket', 'Supermarket downstairs', 'tag'),
  ('restaurant', 'Restaurant in the building', 'building')
on conflict (code) do update set name = excluded.name, icon = excluded.icon;

-- Demo residences: keep three showcases; archive any others that have booking history, delete the rest.
update properties set status = 'archived', featured = false
  where is_demo and slug not in ('the-linear-house', 'glasshouse-residence', 'cantonments-sky-suite') and exists (select 1 from bookings b where b.property_id = properties.id);
delete from properties
  where is_demo and slug not in ('the-linear-house', 'glasshouse-residence', 'cantonments-sky-suite') and not exists (select 1 from bookings b where b.property_id = properties.id);
update properties set featured = false where is_demo;

insert into properties (slug, name, category, summary, description, city, area, region, address_line, bedrooms, bathrooms,
  living_areas, max_guests, nightly_rate, house_rules, status, featured, is_demo)
values ('the-platinum-penthouse', 'The Platinum Penthouse', 'luxury_apartment', 'A penthouse in the heart of Osu with a sculpted living room, a bathtub in the master suite and a private balcony.',
  'Welcome to the Platinum Penthouse, where luxury meets sophistication in the heart of Osu.

The spacious living room is made for both slow evenings and entertaining, lit by soft cove lighting and finished with a guest washroom for added convenience. The master bedroom is a private retreat with an indulgent freestanding bathtub, while the elegant washroom adds a walk-in rain shower.

Step out onto the private balcony for open views across the city, then head up to the rooftop terrace, with its lounge seating and pool table, as the lights come on.

You are moments from Joy Breakfast and the restaurants, cafés and nightlife of Osu.',
  'Accra', 'Osu', 'Greater Accra', 'Osu, near Joy Breakfast', 1, 2, 1, 2, 90000,
  'No smoking indoors
No parties or events
Quiet hours from 10 pm to 7 am
Guests must present a valid ID at check-in
Pets are not allowed', 'published', true, false)
on conflict (slug) do nothing;

insert into property_images (property_id, url, alt, sort_order, is_cover)
select p.id, v.url, v.alt, v.sort_order, v.is_cover from properties p, (values
  ('/assets/images/residences/the-platinum-penthouse/01.jpg', 'Penthouse living room with sectional sofa and cove lighting', 0, true),
  ('/assets/images/residences/the-platinum-penthouse/02.jpg', 'Open-plan living room and kitchen', 1, false),
  ('/assets/images/residences/the-platinum-penthouse/03.jpg', 'Living area with large TV', 2, false),
  ('/assets/images/residences/the-platinum-penthouse/04.jpg', 'Fully equipped kitchen', 3, false),
  ('/assets/images/residences/the-platinum-penthouse/05.jpg', 'Master bedroom with freestanding bathtub', 4, false),
  ('/assets/images/residences/the-platinum-penthouse/06.jpg', 'Master bedroom', 5, false),
  ('/assets/images/residences/the-platinum-penthouse/07.jpg', 'Freestanding bathtub with city views at night', 6, false),
  ('/assets/images/residences/the-platinum-penthouse/08.jpg', 'Master suite with bathtub and full-height curtains', 7, false),
  ('/assets/images/residences/the-platinum-penthouse/09.jpg', 'Washroom with walk-in shower', 8, false),
  ('/assets/images/residences/the-platinum-penthouse/10.jpg', 'Walk-in rain shower', 9, false),
  ('/assets/images/residences/the-platinum-penthouse/11.jpg', 'Rooftop terrace with pool table', 10, false),
  ('/assets/images/residences/the-platinum-penthouse/12.jpg', 'Outdoor lounge', 11, false),
  ('/assets/images/residences/the-platinum-penthouse/13.jpg', 'The building at night', 12, false)
) as v(url, alt, sort_order, is_cover)
where p.slug = 'the-platinum-penthouse' and not exists (select 1 from property_images i where i.property_id = p.id);

insert into properties (slug, name, category, summary, description, city, area, region, address_line, bedrooms, bathrooms,
  living_areas, max_guests, nightly_rate, house_rules, status, featured, is_demo)
values ('the-ivory-suite', 'The Ivory Suite', 'luxury_apartment', 'An ultra-modern one-bedroom in East Legon with marble floors, a bathtub suite, pool and gym, less than ten minutes from the airport.',
  'An ultra-modern one-bedroom residence in East Legon, close to the Frozen Cabana area, with restaurants and shops within walking distance.

Marble floors, walnut panelling and floor-to-ceiling windows set the tone. The open-plan living and dining space flows into a full kitchen, and the bedroom suite has a sitting area, generous wardrobe space and a bathroom with a freestanding bathtub.

The unit is air conditioned, with your own washing machine and dryer and all the essentials of a full kitchen. Downstairs you will find a swimming pool, a shared gym and free parking.

Less than ten minutes from the airport, yet calm and serene: the ideal base for business trips and weekend escapes.',
  'Accra', 'East Legon', 'Greater Accra', 'East Legon, near Ivy Apartments and the Frozen Cabana area', 1, 1, 1, 2, 80000,
  'No smoking indoors
No parties or events
Quiet hours from 10 pm to 7 am
Guests must present a valid ID at check-in
Pets are not allowed', 'published', true, false)
on conflict (slug) do nothing;

insert into property_images (property_id, url, alt, sort_order, is_cover)
select p.id, v.url, v.alt, v.sort_order, v.is_cover from properties p, (values
  ('/assets/images/residences/the-ivory-suite/01.jpg', 'Living room with curved sofa, marble floors and floor-to-ceiling windows', 0, true),
  ('/assets/images/residences/the-ivory-suite/02.jpg', 'Open-plan living and dining area', 1, false),
  ('/assets/images/residences/the-ivory-suite/03.jpg', 'Lounge with wall-mounted TV and walnut panelling', 2, false),
  ('/assets/images/residences/the-ivory-suite/04.jpg', 'Swimming pool with sun loungers', 3, false),
  ('/assets/images/residences/the-ivory-suite/05.jpg', 'Bedroom with king bed and velvet armchair', 4, false),
  ('/assets/images/residences/the-ivory-suite/06.jpg', 'Bedroom with sitting area and air conditioning', 5, false),
  ('/assets/images/residences/the-ivory-suite/07.jpg', 'Bathroom with freestanding bathtub', 6, false),
  ('/assets/images/residences/the-ivory-suite/08.jpg', 'Walk-in wardrobe leading to the bathroom', 7, false),
  ('/assets/images/residences/the-ivory-suite/09.jpg', 'Hallway with marble floors', 8, false),
  ('/assets/images/residences/the-ivory-suite/10.jpg', 'Guest washroom', 9, false)
) as v(url, alt, sort_order, is_cover)
where p.slug = 'the-ivory-suite' and not exists (select 1 from property_images i where i.property_id = p.id);

insert into properties (slug, name, category, summary, description, city, area, region, address_line, bedrooms, bathrooms,
  living_areas, max_guests, nightly_rate, house_rules, status, featured, is_demo)
values ('the-obsidian-villa', 'The Obsidian Villa', 'luxury_home', 'A dramatic three-bedroom villa in East Trassaco: dark, sculptural interiors, a floating staircase, an indoor garden and a swimming pool.',
  'Enjoy a private and relaxed living experience in this three-bedroom villa, set within the serene surroundings of East Trassaco.

Inside, deep charcoal walls, warm timber and amber pendant lights create a moody, gallery-like atmosphere. A floating staircase rises over an indoor garden, glass walls open the lounge to the planting outside, and the bedrooms are calm, generous retreats; one has its own freestanding bathtub.

Designed for comfort and convenience, the villa offers generous indoor spaces, a welcoming atmosphere and a swimming pool for leisurely moments.

Whether you are planning a short retreat or a longer stay, the villa is a striking place to call home in Accra.',
  'Accra', 'East Trassaco', 'Greater Accra', 'Near Jayce Museum, Nii Afotey Brutu Avenue, East Trassaco', 3, 3, 1, 6, 200000,
  'No smoking indoors
No parties or events
Quiet hours from 10 pm to 7 am
Guests must present a valid ID at check-in
Pets are not allowed', 'published', true, false)
on conflict (slug) do nothing;

insert into property_images (property_id, url, alt, sort_order, is_cover)
select p.id, v.url, v.alt, v.sort_order, v.is_cover from properties p, (values
  ('/assets/images/residences/the-obsidian-villa/01.jpg', 'Villa entrance with lit steps and tropical planting', 0, true),
  ('/assets/images/residences/the-obsidian-villa/02.jpg', 'Living room with sculptural furniture and garden views', 1, false),
  ('/assets/images/residences/the-obsidian-villa/03.jpg', 'Lounge opening onto the garden through glass walls', 2, false),
  ('/assets/images/residences/the-obsidian-villa/04.jpg', 'Bedroom with king bed and woven pendant light', 3, false),
  ('/assets/images/residences/the-obsidian-villa/05.jpg', 'Bedroom suite', 4, false),
  ('/assets/images/residences/the-obsidian-villa/06.jpg', 'Open-plan living area', 5, false),
  ('/assets/images/residences/the-obsidian-villa/07.jpg', 'Kitchen with under-cabinet lighting', 6, false),
  ('/assets/images/residences/the-obsidian-villa/08.jpg', 'Floating staircase and indoor garden', 7, false),
  ('/assets/images/residences/the-obsidian-villa/09.jpg', 'Staircase with amber pendant lights', 8, false),
  ('/assets/images/residences/the-obsidian-villa/10.jpg', 'Bedroom reading corner', 9, false),
  ('/assets/images/residences/the-obsidian-villa/11.jpg', 'Freestanding bathtub', 10, false)
) as v(url, alt, sort_order, is_cover)
where p.slug = 'the-obsidian-villa' and not exists (select 1 from property_images i where i.property_id = p.id);

insert into properties (slug, name, category, summary, description, city, area, region, address_line, bedrooms, bathrooms,
  living_areas, max_guests, nightly_rate, house_rules, status, featured, is_demo)
values ('the-halo-studio', 'The Halo Studio', 'serviced_apartment', 'A sleek studio at Ivy Apartments, East Legon: halo chandelier, curved lounge, kitchenette and a glass walk-in shower.',
  'A sleek, light-filled studio at Ivy Apartments in East Legon, designed for effortless stays.

A halo chandelier crowns the room, above a king bed and a curved lounge that faces a lit feature wall with TV. The kitchenette has a hob, microwave, kettle and fridge, and the bathroom has a frameless walk-in shower.

Everything is within reach: the building''s pool, gym and parking, plus the cafés and restaurants of East Legon a short drive away.

Perfect for solo travellers and couples who want style without compromise.',
  'Accra', 'East Legon', 'Greater Accra', 'Ivy Apartments, East Legon', 1, 1, 1, 2, 60000,
  'No smoking indoors
No parties or events
Quiet hours from 10 pm to 7 am
Guests must present a valid ID at check-in
Pets are not allowed', 'published', true, false)
on conflict (slug) do nothing;

insert into property_images (property_id, url, alt, sort_order, is_cover)
select p.id, v.url, v.alt, v.sort_order, v.is_cover from properties p, (values
  ('/assets/images/residences/the-halo-studio/01.jpg', 'King bed and curved lounge under the halo chandelier', 0, true),
  ('/assets/images/residences/the-halo-studio/02.jpg', 'Studio lounge with curved sofa and lit feature TV wall', 1, false),
  ('/assets/images/residences/the-halo-studio/03.jpg', 'Kitchenette with hob, microwave and fridge', 2, false),
  ('/assets/images/residences/the-halo-studio/04.jpg', 'Bathroom with glass walk-in shower', 3, false)
) as v(url, alt, sort_order, is_cover)
where p.slug = 'the-halo-studio' and not exists (select 1 from property_images i where i.property_id = p.id);

insert into property_amenities (property_id, amenity_id)
select p.id, a.id from properties p cross join amenities a
where p.slug in ('the-platinum-penthouse', 'the-ivory-suite', 'the-obsidian-villa', 'the-halo-studio') and a.code in ('kitchen', 'cooking_basics', 'small_appliances', 'dining_table', 'cable_tv', 'wifi', 'workspace', 'air_conditioning', 'washer', 'hair_dryer', 'essentials', 'balcony', 'pool', 'gym', 'mini_golf', 'parking', 'elevator', 'supermarket', 'restaurant')
on conflict do nothing;

insert into schema_migrations (version) values ('20261118180000_real_residences') on conflict do nothing;
