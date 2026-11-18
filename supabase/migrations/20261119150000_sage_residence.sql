-- New residence: The Sage Residence, a two-bedroom apartment in a gated estate in East Legon.
insert into properties (slug, name, category, summary, description, city, area, region, address_line, bedrooms, bathrooms,
  living_areas, max_guests, nightly_rate, house_rules, status, featured, is_demo, allow_overlapping)
values ('the-sage-residence', 'The Sage Residence', 'luxury_apartment',
  'A stylish two-bedroom apartment in a secure gated estate in East Legon, minutes from Accra Mall.',
  'A stylish blend of modern luxury and everyday comfort in the heart of East Legon. This beautifully designed two-bedroom apartment is perfect for business travellers, couples, families and weekend getaways.

Set in a peaceful, secure gated estate just minutes from Accra Mall, it pairs premium finishes with a warm, relaxing atmosphere: sage-green sofas beneath soft cove lighting, timber feature walls, a marble kitchen island with pendant lights and a library nook with bar seating.

Both bedrooms are calm, spacious retreats with luxurious beds, air conditioning and Smart TVs. The fully equipped kitchen, high-speed Wi-Fi and secure parking make longer stays effortless.

Whether you are in Accra for business, leisure or a family getaway, this is the perfect balance of comfort, privacy and premium hospitality.',
  'Accra', 'East Legon', 'Greater Accra', 'Gated estate, East Legon, minutes from Accra Mall', 2, 2, 1, 4, 120000,
  'No smoking indoors
No parties or events
Quiet hours from 10 pm to 7 am
Guests must present a valid ID at check-in
Pets are not allowed',
  'published', true, false, true)
on conflict (slug) do nothing;

insert into property_images (property_id, url, alt, sort_order, is_cover)
select p.id, v.url, v.alt, v.sort_order, v.is_cover from properties p, (values
  ('/assets/images/residences/the-sage-residence/01.jpg', 'Living room with sage sofas, green curtains and a sculpted coffee table', 0, true),
  ('/assets/images/residences/the-sage-residence/02.jpg', 'Lounge with timber-panelled TV wall and view through to the bar', 1, false),
  ('/assets/images/residences/the-sage-residence/03.jpg', 'Open-plan living room, library nook and kitchen', 2, false),
  ('/assets/images/residences/the-sage-residence/04.jpg', 'Living room seen through the indoor plants', 3, false),
  ('/assets/images/residences/the-sage-residence/05.jpg', 'Timber feature wall with wall-mounted TV', 4, false),
  ('/assets/images/residences/the-sage-residence/06.jpg', 'Marble kitchen island with pendant lights', 5, false),
  ('/assets/images/residences/the-sage-residence/07.jpg', 'Kitchen island and dining seats facing the TV wall', 6, false),
  ('/assets/images/residences/the-sage-residence/08.jpg', 'Fully equipped kitchen with marble backsplash', 7, false),
  ('/assets/images/residences/the-sage-residence/09.jpg', 'Library nook with bookcase and bar stools', 8, false),
  ('/assets/images/residences/the-sage-residence/10.jpg', 'Bookcase and artwork in the reading corner', 9, false),
  ('/assets/images/residences/the-sage-residence/11.jpg', 'Master bedroom with timber bed and floor-to-ceiling curtains', 10, false),
  ('/assets/images/residences/the-sage-residence/12.jpg', 'Second bedroom with timber panelling and smart TV', 11, false),
  ('/assets/images/residences/the-sage-residence/13.jpg', 'Bedroom with charcoal bed and grey curtains', 12, false),
  ('/assets/images/residences/the-sage-residence/14.jpg', 'Bedroom with air conditioning and concrete-finish walls', 13, false),
  ('/assets/images/residences/the-sage-residence/15.jpg', 'Bedroom with smart TV and full-length mirror', 14, false),
  ('/assets/images/residences/the-sage-residence/16.jpg', 'Bathroom with black vessel basin and round mirror', 15, false),
  ('/assets/images/residences/the-sage-residence/17.jpg', 'Bedroom corner with plant and grey curtains', 16, false)
) as v(url, alt, sort_order, is_cover)
where p.slug = 'the-sage-residence' and not exists (select 1 from property_images i where i.property_id = p.id);

insert into property_amenities (property_id, amenity_id)
select p.id, a.id from properties p cross join amenities a where p.slug = 'the-sage-residence'
on conflict do nothing;

insert into schema_migrations (version) values ('20261119150000_sage_residence') on conflict do nothing;
