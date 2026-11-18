-- Guest checkout: guests book without an account. A booking is accessed with its reference plus a
-- private access key (derived on the server), or by reference + email from the Bookings page.
alter table bookings alter column user_id drop not null;
alter table reviews alter column user_id drop not null;
create index if not exists bookings_guest_email_idx on bookings (lower(guest_email));

insert into schema_migrations (version) values ('20261118150000_guest_checkout') on conflict do nothing;
