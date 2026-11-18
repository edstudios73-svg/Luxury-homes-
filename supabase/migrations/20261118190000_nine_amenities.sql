-- Amenities trimmed to the nine essentials, with short names. Every other amenity is removed
-- (property links go with it via ON DELETE CASCADE), and all residences list the same nine.
insert into amenities (code, name, icon) values
  ('wifi', 'Free Wi-Fi', 'wifi'),
  ('air_conditioning', 'Air conditioning', 'snow'),
  ('kitchen', 'Full kitchen', 'pan'),
  ('washer', 'In-unit washer', 'washer'),
  ('pool', 'Swimming pool', 'waves'),
  ('gym', 'Gym', 'dumbbell'),
  ('parking', 'Free parking', 'car'),
  ('cable_tv', 'Cable TV', 'tv'),
  ('essentials', 'Linen and towels', 'sparkle')
on conflict (code) do update set name = excluded.name, icon = excluded.icon;

delete from amenities
where code not in ('wifi', 'air_conditioning', 'kitchen', 'washer', 'pool', 'gym', 'parking', 'cable_tv', 'essentials');

insert into property_amenities (property_id, amenity_id)
select p.id, a.id from properties p cross join amenities a
where p.status <> 'archived'
on conflict do nothing;

insert into schema_migrations (version) values ('20261118190000_nine_amenities') on conflict do nothing;
