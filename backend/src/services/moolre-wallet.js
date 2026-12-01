// The Moolre wallet in the admin: balance, money in and out, and withdrawals to the owner's Mobile Money.
// Withdrawals are for administrators only and need their password each time.
import { all, audit, one, run } from '../db/index.js';
import { badRequest, forbidden, HttpError } from '../lib/http.js';
import { randomToken, rateLimit, verifyPassword } from '../lib/security.js';
import { moolre, moolreAccount, moolreCanWithdraw, moolreTransactions, moolreTransfer, moolreTransferStatus, moolreValidate } from '../payments/moolre.js';
import { normaliseGhanaPhone } from './checkout.js';
import { notifyStaff } from './push.js';

const CHANNELS = { MTN: 'MTN MoMo', TELECEL: 'Telecel Cash', AT: 'AT Money' };
const ghs = (p) => `GHS ${(p / 100).toLocaleString('en-GH', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const local = (phone) => String(phone).replace(/^\+233/, '0');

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
    can_withdraw: moolreCanWithdraw() && user.role === 'admin',
    totals: {
      in_month: sum(ok.filter((t) => t.type === 'in' && String(t.at).startsWith(month))),
      in_count: ok.filter((t) => t.type === 'in' && String(t.at).startsWith(month)).length,
      out_month: sum(ok.filter((t) => t.type === 'out' && String(t.at).startsWith(month))),
    },
    transactions: (transactions || []).slice(0, 60).map((t) => ({ ...t, booking: byRef[t.reference] || null })),
    withdrawals: withdrawals.map((w) => ({
      reference: w.reference, amount: w.amount, fee: w.fee, channel: w.channel, network: CHANNELS[w.channel] || w.channel, receiver: w.receiver,
      receiver_name: w.receiver_name, note: w.note, status: w.status, message: w.gateway_message, by: w.by_name, at: w.created_at,
    })),
  };
}

function requireAdmin(user) {
  if (user.role !== 'admin') throw forbidden('Only the administrator can withdraw money.');
  if (!moolreCanWithdraw()) throw new HttpError(503, 'Withdrawals need the Moolre private key. Add it in the website settings first.', 'MOOLRE_NO_KEY');
}

function readDestination(input) {
  const channel = String(input.channel || '').toUpperCase();
  if (!CHANNELS[channel]) throw badRequest('Choose MTN MoMo, Telecel Cash or AT Money.');
  const phone = normaliseGhanaPhone(input.receiver);
  if (!phone) throw badRequest('Enter a valid Ghana mobile number, for example 024 123 4567.');
  return { channel, receiver: local(phone) };
}

/** Shows whose wallet the money will go to before anything is sent. */
export async function checkDestination(user, input) {
  requireAdmin(user);
  rateLimit(`moolre-validate:${user.id}`, 30, 3600_000);
  const d = readDestination(input);
  const r = await moolreValidate(d.receiver, d.channel);
  if (!r.ok) throw badRequest(r.message);
  return { ...d, network: CHANNELS[d.channel], name: r.name };
}

/** Sends money from the Moolre wallet to a Mobile Money number. */
export async function withdraw(user, input) {
  requireAdmin(user);
  rateLimit(`moolre-withdraw:${user.id}`, 10, 3600_000);
  const me = await one('SELECT password_hash FROM users WHERE id = :id', { id: user.id });
  if (!(await verifyPassword(String(input.password || ''), me?.password_hash || ''))) throw badRequest('That password is not correct.');
  const d = readDestination(input);
  const amount = Math.round(Number(input.amount) * 100);
  if (!Number.isFinite(amount) || amount < 100) throw badRequest('Enter an amount of at least GHS 1.00.');
  const account = await moolreAccount().catch(() => null);
  if (account && amount > Math.round(Number(account.balance || 0) * 100)) throw badRequest(`Your Moolre balance is ${ghs(Math.round(Number(account.balance) * 100))}.`);
  const check = await moolreValidate(d.receiver, d.channel);
  if (!check.ok) throw badRequest(check.message);

  const reference = `AUR-WD-${Date.now().toString(36).toUpperCase()}-${randomToken(4).replace(/[^A-Za-z0-9]/g, 'x').toUpperCase()}`;
  const note = String(input.note || '').trim().slice(0, 60);
  await run(
    `INSERT INTO moolre_withdrawals (reference, amount, channel, receiver, receiver_name, note, created_by)
     VALUES (:reference, :amount, :channel, :receiver, :name, :note, :by)`,
    { reference, amount, channel: d.channel, receiver: d.receiver, name: check.name, note, by: user.id },
  );
  audit(user.id, 'moolre.withdraw', 'moolre_withdrawal', null, { reference, amount, channel: d.channel, receiver: d.receiver });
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
  return { reference: w.reference, amount: w.amount, channel: w.channel, network: CHANNELS[w.channel], receiver: w.receiver, receiver_name: w.receiver_name, status: w.status, message: w.gateway_message };
}

async function announce(reference) {
  const w = await one('SELECT * FROM moolre_withdrawals WHERE reference = :r', { r: reference });
  await notifyStaff('payouts', {
    title: `${ghs(w.amount)} sent to your ${CHANNELS[w.channel] || 'wallet'}`,
    body: `From your Moolre wallet to ${w.receiver_name || w.receiver} (${w.receiver}).`,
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
