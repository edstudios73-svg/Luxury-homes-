-- Guests can book any check-in date from today onwards, at any time of day.
update settings
set value = replace(value, 'You can book any check-in date from tomorrow onwards.', 'You can book any check-in date from today onwards.')
where key = 'faqs';
