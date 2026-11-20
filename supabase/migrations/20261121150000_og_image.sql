-- Branded link-preview card (1200×630 JPEG) drawn in the admin when a residence is added or refreshed.
alter table properties add column if not exists og_image_url text;
