-- Bookings open for any dates from today onwards on every residence (no last check-in date),
-- so long stays over New Year (e.g. 28 December to 7 January) can be booked.
delete from settings where key = 'booking_window_end';
