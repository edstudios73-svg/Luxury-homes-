-- New residence: The Amber Residence, a two-bedroom apartment in a gated estate in East Legon.
insert into properties (slug, name, category, summary, description, city, area, region, address_line, bedrooms, bathrooms,
  living_areas, max_guests, nightly_rate, house_rules, status, featured, is_demo, allow_overlapping)
values ('the-amber-residence', 'The Amber Residence', 'luxury_apartment',
  'A bright two-bedroom apartment in a secure gated estate in East Legon, minutes from Accra Mall.',
  'Modern luxury and everyday comfort in the heart of East Legon. This two-bedroom apartment in a peaceful, secure gated estate is made for business travellers, couples, families and weekend getaways, and is just minutes from Accra Mall.

An open-plan kitchen with a breakfast bar and pendant lights flows into a bright living room with a cognac leather sofa, polished floors and a wall-mounted Smart TV.

The bedrooms are calm and spacious, with a velvet headboard set against a softly lit slatted wall, luxurious bedding and air conditioning. The marble bathroom has a glass walk-in rain shower.

With a fully equipped kitchen, high-speed Wi-Fi and secure parking, it is the perfect balance of comfort, privacy and premium hospitality for any stay in Accra.',
  'Accra', 'East Legon', 'Greater Accra', 'Gated estate, East Legon, minutes from Accra Mall', 2, 2, 1, 4, 80000,
  'No smoking indoors
No parties or events
Quiet hours from 10 pm to 7 am
Guests must present a valid ID at check-in
Pets are not allowed',
  'published', true, false, true)
on conflict (slug) do nothing;

insert into property_images (property_id, url, alt, sort_order, is_cover)
select p.id, v.url, v.alt, v.sort_order, v.is_cover from properties p, (values
  ('/assets/images/residences/the-amber-residence/01.jpg', 'Open-plan kitchen with breakfast bar, pendant lights and living room beyond', 0, true),
  ('/assets/images/residences/the-amber-residence/02.jpg', 'Bedroom with velvet headboard and lit slatted feature wall', 1, false),
  ('/assets/images/residences/the-amber-residence/03.jpg', 'Marble bathroom with glass walk-in rain shower', 2, false)
) as v(url, alt, sort_order, is_cover)
where p.slug = 'the-amber-residence' and not exists (select 1 from property_images i where i.property_id = p.id);

insert into property_amenities (property_id, amenity_id)
select p.id, a.id from properties p cross join amenities a where p.slug = 'the-amber-residence'
on conflict do nothing;

insert into schema_migrations (version) values ('20261119170000_amber_residence') on conflict do nothing;
