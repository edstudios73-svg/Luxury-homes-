-- Aurelia Residence — initial schema (PostgreSQL / Supabase).
--
-- The Node.js server is the only client of these tables. It connects with the database
-- connection string (server-side only). Row Level Security is enabled on every table with
-- no policies, so the public (anon / publishable) keys cannot read or write any of this data.
--
-- Money is integer pesewas (1 GHS = 100 pesewas). Stays are half-open ranges [check_in, check_out).
-- Ghana uses GMT all year, so UTC timestamps match local time.

-- btree_gist lets the exclusion constraint combine "same property" with "overlapping dates".
do $$
begin
  if exists (select 1 from pg_namespace where nspname = 'extensions') then
    create extension if not exists btree_gist with schema extensions;
  else
    create extension if not exists btree_gist;
  end if;
end $$;

create table if not exists schema_migrations (
  version text primary key,
  applied_at timestamptz not null default now()
);

-- ------------------------------------------------------------------ Accounts
create table if not exists users (
  id bigint generated always as identity primary key,
  email text not null,
  password_hash text not null,
  full_name text not null,
  phone text,
  role text not null default 'customer' check (role in ('customer', 'staff', 'admin')),
  status text not null default 'active' check (status in ('active', 'suspended')),
  email_verified_at timestamptz,
  last_login_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists users_email_key on users (lower(email));

create table if not exists staff_permissions (
  user_id bigint not null references users(id) on delete cascade,
  permission text not null,
  primary key (user_id, permission)
);

create table if not exists sessions (
  id text primary key,                 -- sha256 of the session token; the raw token only lives in the cookie
  user_id bigint not null references users(id) on delete cascade,
  ip text,
  user_agent text,
  created_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  expires_at timestamptz not null
);
create index if not exists sessions_user_idx on sessions (user_id);

create table if not exists auth_tokens (
  id bigint generated always as identity primary key,
  user_id bigint not null references users(id) on delete cascade,
  purpose text not null check (purpose in ('verify_email', 'reset_password')),
  token_hash text not null unique,
  expires_at timestamptz not null,
  used_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists auth_tokens_user_idx on auth_tokens (user_id);

-- ----------------------------------------------------------------- Inventory
create table if not exists properties (
  id bigint generated always as identity primary key,
  slug text not null unique,
  name text not null,
  category text not null check (category in ('luxury_apartment', 'serviced_apartment', 'modern_house', 'luxury_home')),
  summary text not null default '',
  description text not null default '',
  city text not null,
  area text not null,
  region text not null default '',
  address_line text not null default '',      -- shared with guests only after confirmation
  latitude double precision,
  longitude double precision,
  bedrooms integer not null check (bedrooms >= 0),
  bathrooms integer not null check (bathrooms >= 0),
  living_areas integer not null default 1 check (living_areas >= 0),
  max_guests integer not null check (max_guests >= 1),
  nightly_rate integer not null check (nightly_rate > 0),
  weekly_rate integer check (weekly_rate is null or weekly_rate > 0),    -- total for 7 nights
  monthly_rate integer check (monthly_rate is null or monthly_rate > 0), -- total for 30 nights
  house_rules text not null default '',        -- one rule per line
  check_in_time text not null default '14:00' check (check_in_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  check_out_time text not null default '11:00' check (check_out_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  status text not null default 'draft' check (status in ('draft', 'published', 'unpublished', 'archived')),
  featured boolean not null default false,
  is_demo boolean not null default false,
  created_by bigint references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists properties_status_idx on properties (status);
create index if not exists properties_area_idx on properties (city, area);

create table if not exists property_images (
  id bigint generated always as identity primary key,
  property_id bigint not null references properties(id) on delete cascade,
  url text not null,
  alt text not null default '',
  sort_order integer not null default 0,
  is_cover boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists property_images_property_idx on property_images (property_id, sort_order);

create table if not exists amenities (
  id bigint generated always as identity primary key,
  code text not null unique,
  name text not null,
  icon text not null default 'check'
);

create table if not exists property_amenities (
  property_id bigint not null references properties(id) on delete cascade,
  amenity_id bigint not null references amenities(id) on delete cascade,
  primary key (property_id, amenity_id)
);
create index if not exists property_amenities_amenity_idx on property_amenities (amenity_id);

create table if not exists property_fees (
  id bigint generated always as identity primary key,
  property_id bigint not null references properties(id) on delete cascade,
  label text not null,
  amount integer not null check (amount >= 0),
  charge_type text not null check (charge_type in ('per_stay', 'per_night', 'per_guest'))
);
create index if not exists property_fees_property_idx on property_fees (property_id);

-- Dates closed by administrators (maintenance, owner use, ...). [start_date, end_date)
create table if not exists availability_blocks (
  id bigint generated always as identity primary key,
  property_id bigint not null references properties(id) on delete cascade,
  start_date date not null,
  end_date date not null,
  reason text not null default '',
  created_by bigint references users(id),
  created_at timestamptz not null default now(),
  check (end_date > start_date)
);
create index if not exists availability_blocks_property_idx on availability_blocks (property_id, start_date, end_date);

-- ------------------------------------------------------------------ Bookings
create table if not exists bookings (
  id bigint generated always as identity primary key,
  reference text not null unique,
  user_id bigint not null references users(id),
  property_id bigint not null references properties(id),
  check_in date not null,
  check_out date not null,
  nights integer not null check (nights between 1 and 30),
  guests integer not null check (guests >= 1),
  guest_name text not null,
  guest_email text not null,
  guest_phone text not null,
  special_requests text not null default '',
  status text not null check (status in ('pending_payment', 'payment_processing', 'confirmed', 'expired', 'cancelled', 'completed')),
  currency text not null default 'GHS',
  subtotal integer not null,
  fees_total integer not null default 0,
  total_amount integer not null,
  price_breakdown text not null,             -- JSON snapshot of the quote at booking time
  hold_expires_at timestamptz not null,
  confirmed_at timestamptz,
  cancelled_at timestamptz,
  cancelled_by bigint references users(id),
  cancellation_reason text,
  expired_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (check_out > check_in),
  -- Hard guarantee: two confirmed stays can never overlap, whatever the application does.
  constraint bookings_no_overlapping_confirmed exclude using gist (
    property_id with =,
    daterange(check_in, check_out, '[)') with &&
  ) where (status = 'confirmed')
);
create index if not exists bookings_property_dates_idx on bookings (property_id, check_in, check_out);
create index if not exists bookings_user_idx on bookings (user_id, created_at);
create index if not exists bookings_status_idx on bookings (status, hold_expires_at);

-- Holds (unpaid reservations) also occupy dates until their payment deadline, which depends on
-- the current time and so cannot be an exclusion constraint. This trigger enforces it, taking a
-- per-property advisory lock so concurrent reservations for the same property are serialised.
-- The 15-minute grace for payments in progress must match config.rules.processingGraceMinutes.
create or replace function bookings_prevent_overlap() returns trigger
language plpgsql set search_path = public as $$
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
    select 1 from bookings b
    where b.id <> new.id
      and b.property_id = new.property_id
      and b.check_in < new.check_out and b.check_out > new.check_in
      and (
        b.status = 'confirmed'
        or (b.status = 'pending_payment' and b.hold_expires_at > now())
        or (b.status = 'payment_processing' and b.hold_expires_at + interval '15 minutes' > now())
      )
  ) or exists (
    select 1 from availability_blocks a
    where a.property_id = new.property_id and a.start_date < new.check_out and a.end_date > new.check_in
  ) then
    raise exception 'BOOKING_CONFLICT' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists bookings_prevent_overlap on bookings;
create trigger bookings_prevent_overlap
  before insert or update of status, check_in, check_out, property_id on bookings
  for each row execute function bookings_prevent_overlap();

-- ------------------------------------------------------------------ Payments
create table if not exists payments (
  id bigint generated always as identity primary key,
  booking_id bigint not null references bookings(id),
  provider text not null,
  reference text not null unique,             -- our transaction reference sent to the gateway
  provider_transaction_id text,
  amount integer not null,
  currency text not null default 'GHS',
  channel text,
  status text not null default 'initialized'
    check (status in ('initialized', 'pending', 'success', 'failed', 'abandoned', 'refunded', 'partially_refunded')),
  amount_refunded integer not null default 0,
  gateway_response text,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists payments_booking_idx on payments (booking_id);

create table if not exists refunds (
  id bigint generated always as identity primary key,
  booking_id bigint not null references bookings(id),
  payment_id bigint not null references payments(id),
  amount integer not null check (amount > 0),
  reason text not null default '',
  status text not null default 'requested' check (status in ('requested', 'processing', 'completed', 'failed', 'rejected')),
  provider_refund_id text,
  notes text not null default '',
  requested_by bigint references users(id),
  processed_by bigint references users(id),
  created_at timestamptz not null default now(),
  processed_at timestamptz
);
create index if not exists refunds_booking_idx on refunds (booking_id);
create index if not exists refunds_payment_idx on refunds (payment_id);

-- Webhook log, used for idempotency and auditing.
create table if not exists payment_events (
  id bigint generated always as identity primary key,
  provider text not null,
  event_type text not null,
  reference text,
  payload text not null,
  signature_valid boolean not null,
  received_at timestamptz not null default now(),
  processed_at timestamptz,
  error text
);

-- Used only by the development payment sandbox (refused in production).
create table if not exists sandbox_transactions (
  reference text primary key,
  amount integer not null,
  outcome text not null default 'pending' check (outcome in ('pending', 'success', 'failed')),
  created_at timestamptz not null default now()
);

-- ------------------------------------------------------------------- Content
create table if not exists reviews (
  id bigint generated always as identity primary key,
  booking_id bigint not null unique references bookings(id),
  user_id bigint not null references users(id),
  property_id bigint not null references properties(id),
  rating integer not null check (rating between 1 and 5),
  comment text not null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  featured boolean not null default false,   -- approved + featured reviews can be shown as testimonials
  moderated_by bigint references users(id),
  moderated_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists reviews_property_idx on reviews (property_id, status);

create table if not exists saved_properties (
  user_id bigint not null references users(id) on delete cascade,
  property_id bigint not null references properties(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, property_id)
);

create table if not exists notifications (
  id bigint generated always as identity primary key,
  user_id bigint not null references users(id) on delete cascade,
  type text not null,
  title text not null,
  body text not null,
  link text,
  read_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists notifications_user_idx on notifications (user_id, created_at);

create table if not exists contact_messages (
  id bigint generated always as identity primary key,
  name text not null,
  email text not null,
  phone text not null default '',
  subject text not null,
  message text not null,
  status text not null default 'new' check (status in ('new', 'handled')),
  created_at timestamptz not null default now()
);

create table if not exists settings (
  key text primary key,
  value text not null,                         -- JSON
  updated_by bigint references users(id),
  updated_at timestamptz not null default now()
);

create table if not exists email_outbox (
  id bigint generated always as identity primary key,
  to_email text not null,
  subject text not null,
  body_text text not null,
  status text not null default 'queued' check (status in ('queued', 'sent', 'failed', 'logged')),
  error text,
  created_at timestamptz not null default now(),
  sent_at timestamptz
);

create table if not exists audit_log (
  id bigint generated always as identity primary key,
  user_id bigint references users(id),
  action text not null,
  entity text not null,
  entity_id text,
  details text,
  created_at timestamptz not null default now()
);

-- ------------------------------------------------- Lock down the Supabase API
-- Only the server (connecting with the database URL) may use these tables. Enabling RLS with
-- no policies means requests made with the anon/publishable keys see nothing.
do $$
declare t text;
begin
  foreach t in array array[
    'schema_migrations', 'users', 'staff_permissions', 'sessions', 'auth_tokens', 'properties', 'property_images',
    'amenities', 'property_amenities', 'property_fees', 'availability_blocks', 'bookings', 'payments', 'refunds',
    'payment_events', 'sandbox_transactions', 'reviews', 'saved_properties', 'notifications', 'contact_messages',
    'settings', 'email_outbox', 'audit_log'
  ] loop
    execute format('alter table %I enable row level security', t);
    if exists (select 1 from pg_roles where rolname = 'anon') then
      execute format('revoke all on table %I from anon, authenticated', t);
    end if;
  end loop;
end $$;

-- ------------------------------------------------ Storage bucket for photographs
-- Public-read bucket for property photos (uploads happen server-side with the secret key).
do $$
begin
  if exists (select 1 from information_schema.schemata where schema_name = 'storage') then
    begin
      insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
      values ('property-images', 'property-images', true, 8388608, array['image/jpeg', 'image/png', 'image/webp'])
      on conflict (id) do nothing;
    exception when others then
      -- Not fatal: the server also creates the bucket through the Storage API on first upload.
      raise notice 'Skipping storage bucket creation: %', sqlerrm;
    end;
  end if;
end $$;

-- Record this migration so the server does not re-apply it (safe either way: it is idempotent).
insert into schema_migrations (version) values ('20261118120000_initial_schema') on conflict do nothing;
