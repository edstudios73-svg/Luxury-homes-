-- Guests can choose any check-in date in November and December 2026, including days already passed.
insert into settings (key, value) values ('earliest_bookable_date', '"2026-11-01"')
on conflict (key) do update set value = excluded.value;
