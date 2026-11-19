-- Unpaid reservations hold their dates for 48 hours (2,880 minutes) while the guest pays.
insert into settings (key, value) values ('payment_hold_minutes', '2880')
on conflict (key) do update set value = excluded.value;
