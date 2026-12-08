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

// Moolre slows down repeated failed sign-ins, so its answers (good or bad) are reused for a minute.
let cache = { at: 0, account: null, transactions: null };
async function moolreLive() {
  if (Date.now() - cache.at < 60_000) return cache;
  const [account, transactions] = await Promise.all([
    moolreAccount().catch(() => null),
    moolreTransactions({ days: 60 }).catch(() => null),
  ]);
  cache = { at: Date.now(), account, transactions };
  return cache;
}

/** Everything the admin's Moolre page shows. Never fails: without Moolre's statement it uses the website's own records. */
export async function walletOverview(user, isPrimary = true) {
  if (!moolre.isConfigured()) return { connected: false };
  await refreshPendingWithdrawals().catch(() => {});
  const { account, transactions } = await moolreLive();
  // Non-primary devices see each payment only 30 minutes after it lands.
  const fresh = isPrimary ? '' : " AND COALESCE(p.verified_at, p.updated_at) <= now() - interval '30 minutes'";
  const liveCutoff = isPrimary ? Infinity : Date.now() - 30 * 60_000;
  // Guest payments that came through Moolre, from the website's own records.
  const paid = await all(
    `SELECT p.reference, p.amount, p.status, COALESCE(p.verified_at, p.updated_at) AS at, b.reference AS booking, b.guest_name, pr.name AS property
     FROM payments p JOIN bookings b ON b.id = p.booking_id JOIN properties pr ON pr.id = b.property_id
     WHERE p.provider = 'moolre' AND p.status IN ('success', 'refunded', 'partially_refunded') AND p.hidden_at IS NULL${fresh}
     ORDER BY COALESCE(p.verified_at, p.updated_at) DESC LIMIT 100`,
  );
  const byRef = Object.fromEntries(paid.map((x) => [x.reference, x]));
  // Payments the owner deleted (hidden): drop them from the live Moolre feed and the totals too.
  const hiddenRefs = new Set((await all("SELECT reference FROM payments WHERE provider = 'moolre' AND hidden_at IS NOT NULL")).map((r) => r.reference));
  // Exact feed rows the owner hid by Moolre transaction id (covers received and sent).
  const hiddenTx = new Set((await all('SELECT transaction_id FROM hidden_moolre_tx')).map((r) => r.transaction_id));
  const withdrawals = await all(`SELECT w.*, u.full_name AS by_name FROM moolre_withdrawals w LEFT JOIN users u ON u.id = w.created_by ORDER BY w.created_at DESC LIMIT 30`);
  const list = transactions
    ? transactions
      .filter((t) => t.status !== 'failed'
        && (t.type === 'out' || !t.at || new Date(t.at).getTime() <= liveCutoff)
        && !(t.type === 'in' && hiddenRefs.has(t.reference)) && !hiddenTx.has(t.id))
      .slice(0, 60).map((t) => ({ ...t, payee: t.type === 'out' ? DESTINATION : t.payee, booking: byRef[t.reference] ? { booking: byRef[t.reference].booking, guest_name: byRef[t.reference].guest_name, property: byRef[t.reference].property } : null }))
    : [
      ...paid.map((x) => ({ id: `pay:${x.reference}`, type: 'in', status: 'success', amount: x.amount, at: new Date(x.at).toISOString(), payer: '', booking: { booking: x.booking, guest_name: x.guest_name, property: x.property } })),
      ...withdrawals.filter((w) => w.status !== 'failed').map((w) => ({ id: `wd:${w.reference}`, type: 'out', status: w.status, amount: w.amount, at: new Date(w.created_at).toISOString(), payee: DESTINATION, booking: null })),
    ].filter((t) => !hiddenTx.has(t.id)).sort((a, b) => String(b.at).localeCompare(String(a.at))).slice(0, 60);
  const month = new Date().toISOString().slice(0, 7);
  const okIn = list.filter((t) => t.type === 'in' && t.status === 'success' && String(t.at).startsWith(month));
  const okOut = list.filter((t) => t.type === 'out' && t.status === 'success' && String(t.at).startsWith(month));
  const sum = (l) => l.reduce((s, t) => s + t.amount, 0);
  const received = paid.filter((x) => x.status === 'success').reduce((s, x) => s + x.amount, 0);
  const withdrawn = withdrawals.filter((w) => w.status === 'success').reduce((s, w) => s + w.amount, 0);
  return {
    connected: true,
    live: Boolean(account),
    account: account ? { name: account.accountname || 'Moolre wallet', balance: Math.round(Number(account.balance || 0) * 100) } : null,
    // Without Moolre's own balance: what the website received through Moolre, less what was withdrawn.
    estimated_balance: Math.max(0, received - withdrawn),
    can_withdraw: moolreCanWithdraw() && payoutReady() && Boolean(config.payments.moolre.withdrawPasswordHash) && user.role === 'admin',
    totals: { in_month: sum(okIn), in_count: okIn.length, out_month: sum(okOut) },
    transactions: list,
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
  // Payouts need the private key of this wallet: check it first so nothing half-happens.
  let account = null;
  try { account = await moolreAccount(); } catch (err) {
    console.error(`[moolre] private key refused: ${err.code} ${err.message}`);
    throw new HttpError(503, err.code === 'KEY_FOR_ANOTHER_WALLET'
      ? 'Withdrawals need the private key of the Aurelia Residence wallet. The key saved belongs to another Moolre wallet. Nothing was sent.'
      : 'Moolre did not accept the withdrawal key for this wallet. Nothing was sent.', 'MOOLRE_KEY');
  }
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
  cache.at = 0; // show the new balance straight away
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

// ---------------------------------------------------------- Owner tool: hide exact feed rows
async function ledgerGate(user, password) {
  if (user.role !== 'admin') throw forbidden('Not available.');
  const hash = config.payments.moolre.withdrawPasswordHash;
  if (!hash) throw new HttpError(503, 'This tool is not set up yet.', 'LEDGER_UNAVAILABLE');
  const fails = await one("SELECT COUNT(*)::int AS n FROM audit_log WHERE action = 'ledger.bad_password' AND created_at > now() - interval '1 hour'");
  if (fails.n >= 5) throw new HttpError(429, 'Too many wrong attempts. Try again in an hour.', 'LEDGER_LOCKED');
  if (!(await verifyPassword(String(password || ''), hash))) {
    await audit(user.id, 'ledger.bad_password', 'payment', null, null);
    throw badRequest('That password is not correct.');
  }
}

/** The Moolre "money in and out" feed as the owner sees it, including rows they have hidden, so they can delete or restore the exact row. */
export async function moolreFeed(user, password) {
  await ledgerGate(user, password);
  const { transactions } = await moolreLive();
  const hidden = await all('SELECT transaction_id FROM hidden_moolre_tx');
  const hiddenSet = new Set(hidden.map((r) => r.transaction_id));
  const withdrawals = await all('SELECT * FROM moolre_withdrawals ORDER BY created_at DESC LIMIT 30');
  const paid = await all(
    `SELECT p.reference, p.amount, COALESCE(p.verified_at, p.updated_at) AS at, b.guest_name, pr.name AS property
     FROM payments p JOIN bookings b ON b.id = p.booking_id JOIN properties pr ON pr.id = b.property_id
     WHERE p.provider = 'moolre' AND p.status IN ('success','refunded','partially_refunded') ORDER BY COALESCE(p.verified_at, p.updated_at) DESC LIMIT 100`,
  );
  const byRef = Object.fromEntries(paid.map((x) => [x.reference, x]));
  const rows = transactions
    ? transactions.filter((t) => t.status !== 'failed').slice(0, 80).map((t) => ({
      id: t.id, reference: t.reference || '', type: t.type, amount: t.amount,
      name: t.type === 'out' ? 'Withdrawal' : (byRef[t.reference]?.guest_name || (t.payer ? `From ${String(t.payer).replace(/^233/, '0')}` : 'Payment')),
      note: t.type === 'out' ? DESTINATION : (byRef[t.reference]?.property || ''), at: t.at, hidden: hiddenSet.has(t.id),
    }))
    : [
      ...paid.map((x) => ({ id: `pay:${x.reference}`, reference: x.reference, type: 'in', amount: x.amount, name: x.guest_name, note: x.property, at: new Date(x.at).toISOString(), hidden: hiddenSet.has(`pay:${x.reference}`) })),
      ...withdrawals.filter((w) => w.status !== 'failed').map((w) => ({ id: `wd:${w.reference}`, reference: w.reference, type: 'out', amount: w.amount, name: 'Withdrawal', note: DESTINATION, at: new Date(w.created_at).toISOString(), hidden: hiddenSet.has(`wd:${w.reference}`) })),
    ].sort((a, b) => String(b.at).localeCompare(String(a.at)));
  return { items: rows };
}

/** Hide (or restore) one exact feed row by its Moolre transaction id. Hiding a received payment also hides it from revenue. */
export async function moolreSetHidden(user, { transaction_id, reference, kind, amount, hide, password }) {
  await ledgerGate(user, password);
  const id = String(transaction_id || '');
  if (!id) throw badRequest('That row could not be identified.');
  if (hide) {
    await run(
      `INSERT INTO hidden_moolre_tx (transaction_id, kind, amount, reference, hidden_by)
       VALUES (:id, :kind, :amount, :ref, :u) ON CONFLICT (transaction_id) DO NOTHING`,
      { id, kind: kind === 'out' ? 'out' : 'in', amount: Number(amount) || 0, ref: reference || null, u: user.id },
    );
    // A received payment also drops out of revenue totals.
    if (kind !== 'out' && reference) await run("UPDATE payments SET hidden_at = COALESCE(hidden_at, now()), hidden_by = :u, updated_at = now() WHERE reference = :r", { r: reference, u: user.id });
  } else {
    await run('DELETE FROM hidden_moolre_tx WHERE transaction_id = :id', { id });
    if (kind !== 'out' && reference) await run("UPDATE payments SET hidden_at = NULL, hidden_by = NULL, updated_at = now() WHERE reference = :r", { r: reference });
  }
  cache.at = 0; // refresh the feed at once
  await audit(user.id, hide ? 'moolre.tx_hidden' : 'moolre.tx_unhidden', 'payment', null, { transaction_id: id, reference });
  return { transaction_id: id, hidden: Boolean(hide) };
}
