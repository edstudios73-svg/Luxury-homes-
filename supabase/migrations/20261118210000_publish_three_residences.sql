-- The three former demo residences are real, bookable listings (owner's instruction).
-- Same photos and rooms; proper descriptions replace the placeholder text, the area becomes the
-- address shown after confirmation, and the demo flag is cleared so they can be quoted and booked.
-- Rate stays GHS 2,000 per night. The owner will replace the photos and details later.

update properties set
  is_demo = false,
  status = 'published',
  address_line = 'East Legon, Accra',
  summary = 'A five-bedroom glass and timber home in East Legon with a private pool and garden.',
  description = 'A five-bedroom glass and timber home in the heart of East Legon, made for families and groups who want space without compromise.

Floor-to-ceiling glass opens three living areas onto a private garden and swimming pool. Every bedroom has its own bathroom, and the kitchen is fully equipped for long lunches and slow dinners.

Restaurants, cafés and shopping are a short drive away, and the airport is close by.

Photos are representative.',
  updated_at = now()
where slug = 'glasshouse-residence';

update properties set
  is_demo = false,
  status = 'published',
  address_line = 'Airport Residential, Accra',
  summary = 'A clean-lined four-bedroom house in Airport Residential with an infinity pool and open-plan living.',
  description = 'A clean-lined four-bedroom house in Airport Residential, minutes from the airport and the city''s business district.

Open-plan living and dining spaces flow out to an infinity pool, with two lounges for quiet evenings or entertaining. Four en-suite bedrooms sleep up to eight guests in comfort.

An easy base for business trips, family visits and celebrations alike.

Photos are representative.',
  updated_at = now()
where slug = 'the-linear-house';

update properties set
  is_demo = false,
  status = 'published',
  address_line = 'Cantonments, Accra',
  summary = 'A high-floor two-bedroom apartment in Cantonments with floor-to-ceiling windows and city views.',
  description = 'A high-floor two-bedroom apartment in Cantonments, one of Accra''s most sought-after neighbourhoods.

Floor-to-ceiling windows fill the living room with light and frame views across the city. Both bedrooms have their own bathrooms, and the kitchen is fully equipped for longer stays.

Embassies, restaurants and Oxford Street in Osu are a short drive away.

Photos are representative.',
  updated_at = now()
where slug = 'cantonments-sky-suite';

-- Same nine amenities as every other residence.
insert into property_amenities (property_id, amenity_id)
select p.id, a.id from properties p cross join amenities a
where p.slug in ('glasshouse-residence', 'the-linear-house', 'cantonments-sky-suite')
on conflict do nothing;

insert into schema_migrations (version) values ('20261118210000_publish_three_residences') on conflict do nothing;
