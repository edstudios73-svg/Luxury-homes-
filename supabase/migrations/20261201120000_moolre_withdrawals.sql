-- Money sent out of the Moolre wallet from the admin (to the owner's Mobile Money or bank).
create table if not exists moolre_withdrawals (
  id bigint generated always as identity primary key,
  reference text not null unique,          -- our externalref: retrying never pays twice
  amount integer not null check (amount > 0),  -- pesewas
  fee integer not null default 0,
  channel text not null,                   -- MTN, TELECEL, AT
  receiver text not null,
  receiver_name text not null default '',
  note text not null default '',
  status text not null default 'pending' check (status in ('pending', 'success', 'failed')),
  moolre_transaction_id text,
  gateway_message text,
  created_by bigint references users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists moolre_withdrawals_created_idx on moolre_withdrawals (created_at desc);
alter table moolre_withdrawals enable row level security;
do $$ begin
  if exists (select 1 from pg_roles where rolname = 'anon') then
    revoke all on table moolre_withdrawals from anon, authenticated;
  end if;
end $$;
