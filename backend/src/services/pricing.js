// Booking rules and price calculation. Pure functions — easy to test.
import { config } from '../config.js';
import { addDays, nightsBetween, todayIso } from '../lib/dates.js';
import { isIsoDate } from '../lib/validate.js';

export class RuleError extends Error {
  constructor(message, field) {
    super(message);
    this.field = field;
  }
}

/** Validates dates/guests against the company's booking rules. Returns the number of nights. */
export function checkStayRules({ checkIn, checkOut, guests, property, now = new Date(), earliest = null, latest = null }) {
  if (!isIsoDate(checkIn)) throw new RuleError('Choose a valid check-in date.', 'check_in');
  if (!isIsoDate(checkOut)) throw new RuleError('Choose a valid check-out date.', 'check_out');
  const nights = nightsBetween(checkIn, checkOut);
  if (nights < config.rules.minNights) throw new RuleError('Check-out must be at least 1 night after check-in.', 'check_out');
  if (nights > config.rules.maxNights) throw new RuleError(`Stays can be at most ${config.rules.maxNights} nights.`, 'check_out');
  const first = earliest || addDays(todayIso(now), config.rules.minAdvanceDays);
  if (checkIn < first) {
    throw new RuleError(first === todayIso(now) ? 'Check-in can be any date from today onwards.' : `Check-in can be any date from ${first} onwards.`, 'check_in');
  }
  // Bookings are open up to the last check-in date; that night's guests check out the next day.
  if (latest && (checkIn > latest || checkOut > addDays(latest, 1))) {
    throw new RuleError(`Bookings are open for check-in until ${latest}.`, checkIn > latest ? 'check_in' : 'check_out');
  }
  const g = Number(guests);
  if (!Number.isInteger(g) || g < 1) throw new RuleError('Choose the number of guests.', 'guests');
  if (g > property.max_guests) throw new RuleError(`This property hosts up to ${property.max_guests} guests.`, 'guests');
  return nights;
}

/**
 * Price for a stay, in pesewas.
 * - 28+ nights with a monthly rate: monthly_rate is the price for 30 nights, pro-rated per night.
 * - 7+ nights with a weekly rate: each full week at weekly_rate, remaining nights at nightly_rate.
 * - Otherwise nightly_rate per night.
 * The cheapest applicable option is used so longer stays never cost more.
 */
export function calculatePrice(property, nights, guests, fees = []) {
  const options = [{ basis: 'nightly', subtotal: property.nightly_rate * nights, label: `${nights} night${nights === 1 ? '' : 's'} at nightly rate` }];
  if (property.weekly_rate && nights >= 7) {
    const weeks = Math.floor(nights / 7);
    const rest = nights % 7;
    options.push({
      basis: 'weekly',
      subtotal: weeks * property.weekly_rate + rest * property.nightly_rate,
      label: `${weeks} week${weeks === 1 ? '' : 's'} at weekly rate${rest ? ` + ${rest} night${rest === 1 ? '' : 's'}` : ''}`,
    });
  }
  if (property.monthly_rate && nights >= 28) {
    options.push({ basis: 'monthly', subtotal: Math.round((property.monthly_rate * nights) / 30), label: `${nights} nights at monthly rate` });
  }
  const best = options.reduce((a, b) => (b.subtotal < a.subtotal ? b : a));
  const lines = fees.map((f) => {
    const qty = f.charge_type === 'per_night' ? nights : f.charge_type === 'per_guest' ? guests : 1;
    return { label: f.label, charge_type: f.charge_type, unit_amount: f.amount, quantity: qty, amount: f.amount * qty };
  });
  const feesTotal = lines.reduce((s, l) => s + l.amount, 0);
  return {
    currency: 'GHS',
    nights,
    guests,
    basis: best.basis,
    basis_label: best.label,
    nightly_rate: property.nightly_rate,
    average_nightly: Math.round(best.subtotal / nights),
    subtotal: best.subtotal,
    fees: lines,
    fees_total: feesTotal,
    total: best.subtotal + feesTotal,
  };
}
