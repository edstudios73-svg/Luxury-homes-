// The Moolre wallet in the admin: balance, money in and out, and withdrawals.
// Withdrawals are for administrators only, need the withdrawal password each time, and can only go to the single
// payout account set in the server settings (MOOLRE_PAYOUT_*): nothing sent from the admin can change it.
import { all, audit, one, run } from '../db/index.js';
import { badRequest, forbidden, HttpError } from '../lib/http.js';
import { randomToken, rateLimit, verifyPassword } from '../lib/security.js';
import { moolre, moolreAccount, moolreCanWithdraw, moolreTransactions, moolreTransfer, moolreTransferStatus, moolreValidate } from '../payments/moolre.js';
import { config } from '../config.js';
import { notifyStaff } from './push.js';

const CHANNELS = { MTN: 'MTN MoMo', TELECEL: 'Telecel Cash', AT: 'AT Money' };
const ghs = (p) => `GHS ${(p / 100).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const payout = () => config.payments.moolre.payout;
const payoutReady = () => Boolean(/^0\d{9}$/.test(payout().receiver) && CHANNELS[payout().channel] && payout().name.length >= 3);
// What the admin shows as the destination.
const DESTINATION = 'Moolre wallet';

/** Everything the admin's Moolre page shows. */
export async function walletOverview(user) {
  if (!moolre.isConfigured()) return { connected: false };
  await refreshPendingWithdrawals();
  let account = null;
  let transactions = null;
  let error = null;
  try {
    [account, transactions] = await Promise.all([moolreAccount(), moolreTransactions({ days: 60 })]);
  } catch (err) { error = err.message; }
  // Name the guest and booking behind each payment that came through the website.
  const refs = (transactions || []).map((t) => t.reference).filter(Boolean);
  const ours = refs.length
    ? await all(`SELECT p.reference, b.reference AS booking, b.guest_name, pr.name AS property FROM payments p JOIN bookings b ON b.id = p.booking_id
                 JOIN properties pr ON pr.id = b.property_id WHERE p.reference IN (${refs.map((_, i) => `:r${i}`).join(', ')})`,
      Object.fromEntries(refs.map((r, i) => [`r${i}`, r])))
    : [];
  const byRef = Object.fromEntries(ours.map((x) => [x.reference, x]));
  const withdrawals = await all(`SELECT w.*, u.full_name AS by_name FROM moolre_withdrawals w LEFT JOIN users u ON u.id = w.created_by ORDER BY w.created_at DESC LIMIT 30`);
  const month = new Date().toISOString().slice(0, 7);
  const ok = (transactions || []).filter((t) => t.status === 'success');
  const sum = (list) => list.reduce((s, t) => s + t.amount, 0);
  return {
    connected: true,
    statement: Boolean(transactions),
    error,
    account: account ? { name: account.accountname || 'Moolre wallet', balance: Math.round(Number(account.balance || 0) * 100) } : null,
    can_withdraw: moolreCanWithdraw() && payoutReady() && user.role === 'admin',
    totals: {
      in_month: sum(ok.filter((t) => t.type === 'in' && String(t.at).startsWith(month))),
      in_count: ok.filter((t) => t.type === 'in' && String(t.at).startsWith(month)).length,
      out_month: sum(ok.filter((t) => t.type === 'out' && String(t.at).startsWith(month))),
    },
    transactions: (transactions || []).slice(0, 60).map((t) => ({ ...t, payee: t.type === 'out' ? DESTINATION : t.payee, booking: byRef[t.reference] || null })),
    withdrawals: withdrawals.map((w) => ({
      reference: w.reference, amount: w.amount, fee: w.fee, destination: DESTINATION,
      note: w.note, status: w.status, message: w.gateway_message, by: w.by_name, at: w.created_at,
    })),
  };
}

function requireAdmin(user) {
  if (user.role !== 'admin') throw forbidden('Only the administrator can withdraw money.');
  if (!moolreCanWithdraw() || !payoutReady() || !config.payments.moolre.withdrawPasswordHash) throw new HttpError(503, 'Withdrawals are not set up yet.', 'MOOLRE_NO_PAYOUT');
}

/** Sends money from the Moolre wallet to the fixed payout account. Any destination in the request is ignored. */
export async function withdraw(user, input) {
  requireAdmin(user);
  rateLimit(`moolre-withdraw:${user.id}`, 10, 3600_000);
  // The separate withdrawal password (its hash lives in the server settings). Wrong guesses are limited.
  const hash = config.payments.moolre.withdrawPasswordHash;
  if (!hash) throw new HttpError(503, 'Withdrawals are not set up yet.', 'MOOLRE_NO_PAYOUT');
  // Wrong guesses are counted in the database (shared by every server), whoever is signed in.
  const fails = await one("SELECT COUNT(*)::int AS n FROM audit_log WHERE action = 'moolre.withdraw_bad_password' AND created_at > now() - interval '1 hour'");
  if (fails.n >= 5) throw new HttpError(429, 'Too many wrong withdrawal passwords. Withdrawals are locked for an hour.', 'WITHDRAW_LOCKED');
  if (!(await verifyPassword(String(input.password || ''), hash))) {
    await audit(user.id, 'moolre.withdraw_bad_password', 'moolre_withdrawal', null, null);
    throw badRequest('That withdrawal password is not correct.');
  }
  const d = { receiver: payout().receiver, channel: payout().channel };
  const amount = Math.round(Number(input.amount) * 100);
  if (!Number.isFinite(amount) || amount < 100) throw badRequest('Enter an amount of at least GHS 1.00.');
  const account = await moolreAccount().catch(() => null);
  if (account && amount > Math.round(Number(account.balance || 0) * 100)) throw badRequest(`Your Moolre balance is ${ghs(Math.round(Number(account.balance) * 100))}.`);
  // The number must still belong to the owner: its registered name has to match.
  const check = await moolreValidate(d.receiver, d.channel);
  if (!check.ok || !String(check.name).toUpperCase().includes(payout().name)) {
    audit(user.id, 'moolre.withdraw_blocked', 'moolre_withdrawal', null, { reason: check.ok ? 'name_mismatch' : 'not_found' });
    throw badRequest('The withdrawal account could not be confirmed, so nothing was sent. Contact your developer.');
  }

  const reference = `AUR-WD-${Date.now().toString(36).toUpperCase()}-${randomToken(4).replace(/[^A-Za-z0-9]/g, 'x').toUpperCase()}`;
  const note = String(input.note || '').trim().slice(0, 60);
  await run(
    `INSERT INTO moolre_withdrawals (reference, amount, channel, receiver, receiver_name, note, created_by)
     VALUES (:reference, :amount, :channel, :receiver, :name, :note, :by)`,
    { reference, amount, channel: d.channel, receiver: d.receiver, name: check.name, note, by: user.id },
  );
  audit(user.id, 'moolre.withdraw', 'moolre_withdrawal', null, { reference, amount });
  let result;
  try {
    result = await moolreTransfer({ reference, amount, receiver: d.receiver, channel: d.channel, note: note || 'Aurelia Residence withdrawal' });
  } catch (err) {
    // Unknown outcome (timeout): leave it pending; the status check settles it and Moolre never pays a reference twice.
    await run("UPDATE moolre_withdrawals SET gateway_message = :m, updated_at = now() WHERE reference = :r", { r: reference, m: String(err.message).slice(0, 300) });
    return await withdrawalRow(reference);
  }
  await run(
    `UPDATE moolre_withdrawals SET status = :s, moolre_transaction_id = :tx, fee = :fee, gateway_message = :m,
       receiver_name = COALESCE(NULLIF(:name, ''), receiver_name), updated_at = now() WHERE reference = :r`,
    { r: reference, s: result.status, tx: result.transactionId, fee: result.fee, m: result.message, name: result.receiverName },
  );
  if (result.status === 'success') await announce(reference);
  return await withdrawalRow(reference);
}

async function withdrawalRow(reference) {
  const w = await one('SELECT * FROM moolre_withdrawals WHERE reference = :r', { r: reference });
  return { reference: w.reference, amount: w.amount, destination: DESTINATION, status: w.status, message: w.status === 'failed' ? w.gateway_message : null };
}

async function announce(reference) {
  const w = await one('SELECT * FROM moolre_withdrawals WHERE reference = :r', { r: reference });
  await notifyStaff('payouts', {
    title: `Withdrawal of ${ghs(w.amount)} sent`,
    body: `${ghs(w.amount)} has been withdrawn to your ${DESTINATION}.`,
    url: '/admin#money/moolre',
    tag: `withdraw-${w.reference}`,
  }).catch(() => {});
}

/** Settles withdrawals whose result was not known when they were sent. */
export async function refreshPendingWithdrawals() {
  if (!moolreCanWithdraw()) return;
  const pending = await all("SELECT reference FROM moolre_withdrawals WHERE status = 'pending' AND created_at > now() - interval '7 days' ORDER BY created_at LIMIT 5");
  for (const { reference } of pending) {
    try {
      const s = await moolreTransferStatus(reference);
      if (s.status === 'pending') continue;
      await run("UPDATE moolre_withdrawals SET status = :s, moolre_transaction_id = COALESCE(moolre_transaction_id, :tx), updated_at = now() WHERE reference = :r AND status = 'pending'",
        { r: reference, s: s.status, tx: s.transactionId });
      if (s.status === 'success') await announce(reference);
    } catch { /* try again next time */ }
  }
}
