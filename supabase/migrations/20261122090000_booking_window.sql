-- Booking window: check-in from today (rolls forward each day) up to 31 December 2026.
delete from settings where key = 'earliest_bookable_date';
insert into settings (key, value) values ('booking_window_end', '"2026-12-31"')
on conflict (key) do update set value = excluded.value;
