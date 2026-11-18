-- Branded checkout: payment sessions (unguessable /checkout/<reference> links), direct Mobile Money
-- transfers to the business wallet with staff verification, and numbered receipts.

create table if not exists payment_sessions (
  id bigint generated always as identity primary key,
  reference text not null unique,                       -- unguessable, used in /checkout/<reference>
  booking_id bigint not null references bookings(id) on delete cascade,
  amount integer not null check (amount > 0),           -- pesewas, fixed by the server
  currency text not null default 'GHS',
  description text not null default '',
  status text not null default 'open' check (status in ('open', 'submitted', 'paid', 'expired', 'cancelled')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists payment_sessions_booking_idx on payment_sessions (booking_id);
alter table payment_sessions enable row level security;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table payment_sessions from anon, authenticated;
  end if;
end $$;

-- Details the guest gives after sending Mobile Money directly to the business wallet.
alter table payments add column if not exists session_id bigint references payment_sessions(id);
alter table payments add column if not exists sender_network text;
alter table payments add column if not exists sender_number text;
alter table payments add column if not exists receipt_number text unique;
alter table payments add column if not exists verified_by bigint references users(id);
-- The same Mobile Money transaction ID can only be claimed once.
create unique index if not exists payments_manual_txn_unique
  on payments (provider, lower(provider_transaction_id))
  where provider = 'momo_manual' and provider_transaction_id is not null and status <> 'failed';

create sequence if not exists receipt_number_seq;

-- Business Mobile Money wallet that receives payments (editable in admin settings).
insert into settings (key, value) values
  ('momo_payee', '{"name": "ANDY ASHIRIFI GOGO", "number": "+233506192590", "network": "Telecel Cash"}')
on conflict (key) do nothing;

insert into schema_migrations (version) values ('20261119090000_checkout_sessions') on conflict do nothing;
