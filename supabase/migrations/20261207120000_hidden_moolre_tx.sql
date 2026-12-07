-- Lets the owner hide an exact row from the Moolre "money in and out" feed (received or sent), by
-- Moolre's own transaction id. Reversible; the row is only hidden from what the admin shows and counts.
create table if not exists hidden_moolre_tx (
  transaction_id text primary key,
  kind text not null default 'in',       -- 'in' (received) or 'out' (sent)
  amount integer not null default 0,      -- pesewas, for reference
  reference text,                         -- the payment reference, when known
  hidden_by bigint references users(id) on delete set null,
  hidden_at timestamptz not null default now()
);
