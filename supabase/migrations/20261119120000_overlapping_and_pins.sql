-- Owner's choice: several guests may book the same residence for the same dates.
-- Each residence has allow_overlapping (on for all current residences). When it is off, the
-- original guarantee applies: holds and confirmed stays can never overlap. Owner date blocks
-- (availability_blocks) are always respected.
alter table properties add column if not exists allow_overlapping boolean not null default true;
update properties set allow_overlapping = true;

-- The exclusion constraint cannot read a per-residence setting, so the trigger below now enforces
-- the guarantee (for confirmed stays as well as holds) on residences with overlapping turned off.
alter table bookings drop constraint if exists bookings_no_overlapping_confirmed;

create or replace function bookings_prevent_overlap() returns trigger
language plpgsql set search_path = public as $$
declare
  shared boolean;
begin
  if new.status not in ('pending_payment', 'payment_processing', 'confirmed') then
    return new;
  end if;
  if tg_op = 'UPDATE'
     and old.status in ('pending_payment', 'payment_processing', 'confirmed')
     and new.check_in = old.check_in and new.check_out = old.check_out and new.property_id = old.property_id then
    return new;
  end if;
  perform pg_advisory_xact_lock(new.property_id);
  if exists (
    select 1 from availability_blocks a
    where a.property_id = new.property_id and a.start_date < new.check_out and a.end_date > new.check_in
  ) then
    raise exception 'BOOKING_CONFLICT' using errcode = 'P0001';
  end if;
  select allow_overlapping into shared from properties where id = new.property_id;
  if coalesce(shared, false) then
    return new;
  end if;
  if exists (
    select 1 from bookings b
    where b.id <> new.id
      and b.property_id = new.property_id
      and b.check_in < new.check_out and b.check_out > new.check_in
      and (
        b.status = 'confirmed'
        or (b.status = 'pending_payment' and b.hold_expires_at > now())
        or (b.status = 'payment_processing' and b.hold_expires_at + interval '15 minutes' > now())
      )
  ) then
    raise exception 'BOOKING_CONFLICT' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- Pin order: lower numbers lead the catalogue. The Halo Studio first, then Glasshouse Residence.
alter table properties add column if not exists pin_order integer;
update properties set pin_order = null;
update properties set pin_order = 1, pinned = true where slug = 'the-halo-studio';
update properties set pin_order = 2, pinned = true where slug = 'glasshouse-residence';

insert into schema_migrations (version) values ('20261119120000_overlapping_and_pins') on conflict do nothing;
