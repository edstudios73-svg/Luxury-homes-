// Paystack payouts ("settlements"): Paystack pays the balance into the business bank or MoMo account
// once a day. We read the schedule from the account's own recent payouts, give each website payment its
// expected payout time, and notify staff when a new payout lands.
import { config } from '../config.js';
import { all, one, run } from '../db/index.js';
import { paystackApi } from '../payments/paystack.js';
import { notifyStaff } from './push.js';

const ghs = (p) => `GHS ${(p / 100).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
// Reading balances and payouts continues while Paystack is on hold, so staff can track money still owed.
// Paystack is unavailable: no more payout checks against it.
export const paystackLive = () => false && Boolean(config.payments.paystackSecretKey);

export async function recentSettlements(perPage = 20) {
  return (await paystackApi(`/settlement?perPage=${perPage}`)).data || [];
}

/** Usual payout time of day (UTC minutes), from the account's recent payouts; 00:50 if there are none. */
export function usualPayoutMinute(settlements) {
  const mins = settlements.map((s) => new Date(s.createdAt)).filter((d) => !Number.isNaN(d.getTime()))
    .map((d) => d.getUTCHours() * 60 + d.getUTCMinutes()).sort((a, b) => a - b);
  return mins.length ? mins[Math.floor(mins.length / 2)] : 50;
}

/** When a payment made at paidAt should reach the account: the next day at the usual payout time. */
export function expectedPayout(paidAt, minute) {
  const d = new Date(paidAt);
  const day = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1));
  return new Date(day.getTime() + minute * 60_000);
}

let lastCheck = 0;
/** Records new payouts and notifies staff. Runs from the maintenance job, at most every 5 minutes. */
export async function checkPayouts({ force = false } = {}) {
  if (!paystackLive() || (!force && Date.now() - lastCheck < 5 * 60_000)) return 0;
  lastCheck = Date.now();
  let list;
  try { list = await recentSettlements(10); } catch (err) { console.error('[payouts] check failed:', err.message); return 0; }
  const firstRun = !(await one('SELECT 1 AS x FROM paystack_payouts LIMIT 1'));
  let fresh = 0;
  for (const s of list.filter((x) => x.status === 'success')) {
    const added = await one(
      `INSERT INTO paystack_payouts (id, amount, fees, currency, settlement_date, paystack_created_at)
       VALUES (:id, :amount, :fees, :currency, :date, :created) ON CONFLICT (id) DO NOTHING RETURNING id`,
      { id: s.id, amount: s.total_amount, fees: s.total_fees || 0, currency: s.currency, date: String(s.settlement_date).slice(0, 10), created: s.createdAt },
    );
    // The first check only records past payouts; it does not notify about them.
    if (added && !firstRun) {
      fresh += 1;
      await notifyStaff('payouts', {
        title: `Paystack paid out ${ghs(s.total_amount)}`,
        body: `Sent to your bank / MoMo account${s.total_fees ? ` after ${ghs(s.total_fees)} fees` : ''}. Check your account.`,
        url: '/admin#money/paystack',
        tag: `payout-${s.id}`,
      });
      await run('UPDATE paystack_payouts SET notified_at = now() WHERE id = :id', { id: s.id });
    }
  }
  return fresh;
}

export async function payoutsSeen() {
  return await all('SELECT * FROM paystack_payouts ORDER BY paystack_created_at DESC LIMIT 20');
}
