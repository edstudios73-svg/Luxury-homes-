-- Pinned residences always lead the catalogue (ahead of featured ones).
alter table properties add column if not exists pinned boolean not null default false;
create index if not exists properties_pinned_idx on properties (pinned desc, featured desc, created_at desc) where status = 'published';

-- Glasshouse Residence is in Aburi (Eastern Region) and pinned to the top.
update properties set
  pinned = true,
  featured = true,
  area = 'Aburi',
  city = 'Eastern Region',
  region = 'Eastern',
  address_line = 'Aburi, Eastern Region',
  summary = 'A five-bedroom glass and timber home in the green hills of Aburi, with a private pool and garden.',
  description = 'A five-bedroom glass and timber home in the cool, green hills of Aburi, made for families and groups who want space, fresh air and quiet.

Floor-to-ceiling glass opens three living areas onto a private garden and swimming pool. Every bedroom has its own bathroom, and the kitchen is fully equipped for long lunches and slow dinners.

The Aburi Botanical Gardens and the hill villages are close by, and Accra is an easy drive away.',
  updated_at = now()
where slug = 'glasshouse-residence';

-- Guest capacity between 4 and 6, by size.
update properties set max_guests = 4, updated_at = now() where slug in ('the-platinum-penthouse', 'the-ivory-suite', 'the-halo-studio');
update properties set max_guests = 5, updated_at = now() where slug = 'cantonments-sky-suite';
update properties set max_guests = 6, updated_at = now() where slug in ('the-obsidian-villa', 'glasshouse-residence', 'the-linear-house');

update properties set description = replace(description, 'sleep up to eight guests in comfort', 'sleep up to six guests in comfort')
where slug = 'the-linear-house';

insert into schema_migrations (version) values ('20261118230000_pin_aburi_guests') on conflict do nothing;
