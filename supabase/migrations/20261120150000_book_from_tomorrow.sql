-- Guests can book any check-in date from tomorrow onwards (was: at least 24 hours before check-in).
update settings
set value = replace(value, 'Bookings must be made at least 24 hours before check-in.', 'You can book any check-in date from tomorrow onwards.')
where key = 'faqs';
