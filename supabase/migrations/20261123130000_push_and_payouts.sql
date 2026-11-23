-- Admin device notifications (Web Push) and the Paystack payouts already seen (so each is announced once).
create table if not exists push_subscriptions (
  id bigint generated always as identity primary key,
  user_id bigint references users(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  topics text[] not null default '{orders,payments,payouts}',
  user_agent text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists paystack_payouts (
  id bigint primary key,                 -- Paystack settlement id
  amount integer not null,
  fees integer not null default 0,
  currency text not null default 'GHS',
  settlement_date date,
  paystack_created_at timestamptz,
  notified_at timestamptz,
  recorded_at timestamptz not null default now()
);
alter table push_subscriptions enable row level security;
alter table paystack_payouts enable row level security;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table push_subscriptions from anon, authenticated;
    revoke all on table paystack_payouts from anon, authenticated;
  end if;
end $$;
