-- Every browser/device that signs in to the admin, so the owner can see and manage them.
-- device_id matches the X-Device id the browser sends (and push_subscriptions.device_id).
create table if not exists admin_devices (
  device_id text primary key,
  user_id bigint references users(id) on delete set null,
  user_name text not null default '',
  user_agent text not null default '',
  first_seen timestamptz not null default now(),
  last_seen timestamptz not null default now()
);
