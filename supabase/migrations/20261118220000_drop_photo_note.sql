-- Owner's request: remove the "Photos are representative." line from the three descriptions.
update properties
set description = rtrim(replace(description, E'\n\nPhotos are representative.', '')), updated_at = now()
where slug in ('glasshouse-residence', 'the-linear-house', 'cantonments-sky-suite');

insert into schema_migrations (version) values ('20261118220000_drop_photo_note') on conflict do nothing;
