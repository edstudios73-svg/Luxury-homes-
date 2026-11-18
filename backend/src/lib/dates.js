// Date utilities. Ghana uses GMT (UTC+0) all year, so UTC arithmetic matches local time.
const DAY = 86_400_000;

export const parseDate = (iso) => new Date(`${iso}T00:00:00Z`);
export const toIsoDate = (d) => d.toISOString().slice(0, 10);
export const addDays = (iso, n) => toIsoDate(new Date(parseDate(iso).getTime() + n * DAY));
export const nightsBetween = (checkIn, checkOut) => Math.round((parseDate(checkOut) - parseDate(checkIn)) / DAY);
export const todayIso = (now = new Date()) => toIsoDate(now);

/** The moment a guest can check in, e.g. 2026-12-01 + '14:00'. */
export function checkInMoment(checkIn, time = '14:00') {
  return new Date(`${checkIn}T${time}:00Z`);
}

/** Every night (as ISO date) in [start, end). */
export function eachNight(start, end) {
  const out = [];
  for (let d = start; d < end; d = addDays(d, 1)) out.push(d);
  return out;
}
