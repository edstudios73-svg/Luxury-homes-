-- General invoices: issued by staff for a booking or for anything else (events, extra services, long stays).
create sequence if not exists invoice_number_seq;
create table if not exists invoices (
  id bigint generated always as identity primary key,
  number text not null unique,                          -- INV-2026-0001
  booking_id bigint references bookings(id) on delete set null,
  client_name text not null,
  client_email text not null default '',
  client_phone text not null default '',
  items jsonb not null default '[]'::jsonb,             -- [{description, quantity, unit_amount}] in pesewas
  total integer not null default 0 check (total >= 0),
  currency text not null default 'GHS',
  notes text not null default '',
  status text not null default 'issued' check (status in ('draft', 'issued', 'paid', 'void')),
  issue_date date not null default current_date,
  due_date date,
  paid_at timestamptz,
  created_by bigint references users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists invoices_created_idx on invoices (created_at desc);
create index if not exists invoices_booking_idx on invoices (booking_id);
alter table invoices enable row level security;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table invoices from anon, authenticated;
  end if;
end $$;
