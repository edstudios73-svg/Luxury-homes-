-- The Linear House: the owner's bedroom photo becomes the cover; the existing photos follow it.
update property_images set is_cover = false
where property_id = (select id from properties where slug = 'the-linear-house');

insert into property_images (property_id, url, alt, sort_order, is_cover)
select p.id, '/assets/images/residences/the-linear-house/01.jpg',
       'Bedroom with timber bed, warm cove lighting and floor-to-ceiling curtains', -1, true
from properties p
where p.slug = 'the-linear-house'
  and not exists (select 1 from property_images i where i.property_id = p.id and i.url = '/assets/images/residences/the-linear-house/01.jpg');

update property_images set is_cover = true
where url = '/assets/images/residences/the-linear-house/01.jpg';

insert into schema_migrations (version) values ('20261119200000_linear_house_cover') on conflict do nothing;
