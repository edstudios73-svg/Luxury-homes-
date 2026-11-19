import assert from 'node:assert/strict';
import { test } from 'node:test';
import './helpers.js';
import { calculatePrice, checkStayRules, RuleError } from '../src/services/pricing.js';

const property = { nightly_rate: 100_000, weekly_rate: 600_000, monthly_rate: 2_100_000, max_guests: 4, check_in_time: '14:00' };
const iso = (days) => new Date(Date.now() + days * 864e5).toISOString().slice(0, 10);

test('nightly pricing for short stays', () => {
  const q = calculatePrice(property, 3, 2);
  assert.equal(q.basis, 'nightly');
  assert.equal(q.total, 300_000);
});

test('weekly rate applies from 7 nights, remaining nights at nightly rate', () => {
  const q = calculatePrice(property, 9, 2);
  assert.equal(q.basis, 'weekly');
  assert.equal(q.subtotal, 600_000 + 2 * 100_000);
});

test('monthly rate is pro-rated from 28 nights and the cheapest option wins', () => {
  const q = calculatePrice(property, 30, 2);
  assert.equal(q.basis, 'monthly');
  assert.equal(q.subtotal, 2_100_000);
  const expensiveMonthly = calculatePrice({ ...property, monthly_rate: 9_000_000 }, 28, 2);
  assert.equal(expensiveMonthly.basis, 'weekly');
});

test('fees are charged per stay, per night and per guest', () => {
  const q = calculatePrice(property, 3, 2, [
    { label: 'Cleaning', amount: 5_000, charge_type: 'per_stay' },
    { label: 'Levy', amount: 1_000, charge_type: 'per_night' },
    { label: 'Linen', amount: 500, charge_type: 'per_guest' },
  ]);
  assert.equal(q.fees_total, 5_000 + 3_000 + 1_000);
  assert.equal(q.total, 300_000 + 9_000);
});

test('stay rules: minimum 1 night, maximum 30 nights', () => {
  assert.throws(() => checkStayRules({ checkIn: iso(5), checkOut: iso(5), guests: 1, property }), RuleError);
  assert.throws(() => checkStayRules({ checkIn: iso(5), checkOut: iso(36), guests: 1, property }), /at most 30 nights/);
  assert.equal(checkStayRules({ checkIn: iso(5), checkOut: iso(35), guests: 1, property }), 30);
});

test('stay rules: check-in can be any date from tomorrow', () => {
  const now = new Date('2026-06-10T18:00:00Z'); // evening: tomorrow's 14:00 check-in is under 24 hours away
  assert.throws(() => checkStayRules({ checkIn: '2026-06-10', checkOut: '2026-06-11', guests: 1, property, now }), /tomorrow/);
  assert.throws(() => checkStayRules({ checkIn: '2026-06-09', checkOut: '2026-06-11', guests: 1, property, now }), /tomorrow/);
  assert.equal(checkStayRules({ checkIn: '2026-06-11', checkOut: '2026-06-12', guests: 1, property, now }), 1);
  assert.equal(checkStayRules({ checkIn: '2026-06-12', checkOut: '2026-06-13', guests: 1, property, now }), 1);
});

test('stay rules: guest capacity is enforced', () => {
  assert.throws(() => checkStayRules({ checkIn: iso(5), checkOut: iso(6), guests: 5, property }), /up to 4 guests/);
  assert.throws(() => checkStayRules({ checkIn: iso(5), checkOut: iso(6), guests: 0, property }), RuleError);
});

test('stay rules: invalid dates are rejected', () => {
  assert.throws(() => checkStayRules({ checkIn: '2026-02-30', checkOut: '2026-03-02', guests: 1, property }), RuleError);
});
