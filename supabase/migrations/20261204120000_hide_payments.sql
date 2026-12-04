-- Lets the owner hide a payment so it stops counting in revenue, balances and lists.
-- It is reversible (hidden_at is cleared to restore) and the row is never deleted, so an
-- audit trail remains. Hidden payments do not change the booking's confirmed status.
alter table payments add column if not exists hidden_at timestamptz;
alter table payments add column if not exists hidden_by bigint references users(id) on delete set null;
create index if not exists payments_hidden_idx on payments (hidden_at) where hidden_at is not null;
