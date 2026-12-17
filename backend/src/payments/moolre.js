// Moolre adapter — https://docs.moolre.com
// Guests pay on a Moolre payment link (hosted page: MTN MoMo, Telecel Cash, AT Money). Moolre amounts
// are decimal cedis; ours are pesewas. A booking is confirmed only after the Payment Status API says
// the transaction succeeded: callbacks just tell us when to check.
import { config } from '../config.js';
import { getSetting } from '../services/settings.js';

const BASE = 'https://api.moolre.com';
const cfg = () => config.payments.moolre;
const cedis = (pesewas) => (Number(pesewas) / 100).toFixed(2);
const pesewas = (amount) => Math.round(Number.parseFloat(amount || '0') * 100);
// Codes that mean "not known yet": keep the payment pending and check again.
const UNKNOWN = new Set(['PY01', 'PY02', 'TR01', 'TR02', 'TP11', 'TP18', 'APY10', 'APY16', 'ASL06', 'IS30', 'SYS500']);

async function call(path, body, { privateKey = false, publicAsKey = false } = {}) {
  const headers = { 'X-API-USER': cfg().apiUser, 'Content-Type': 'application/json', Accept: 'application/json' };
  if (privateKey) headers['X-API-KEY'] = cfg().privateKey;
  else if (publicAsKey) headers['X-API-KEY'] = cfg().publicKey; // endpoints that take either key in X-API-KEY
  else headers['X-API-PUBKEY'] = cfg().publicKey;
  const res = await fetch(BASE + path, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  const text = await res.text();
  try {
    const json = JSON.parse(text);
    if (!json || typeof json !== 'object' || json.status === undefined) {
      console.error(`[moolre] ${path} unexpected answer HTTP ${res.status}: ${text.replace(/\s+/g, ' ').slice(0, 300)}`);
      return { status: 0, code: `HTTP${res.status}`, message: 'Unexpected answer from Moolre' };
    }
    return json;
  } catch {
    // Not Moolre's usual answer (a firewall page or an outage): keep enough to see what happened.
    console.error(`[moolre] ${path} answered HTTP ${res.status}: ${text.replace(/\s+/g, ' ').slice(0, 200)}`);
    return { status: 0, code: `HTTP${res.status}`, message: `Moolre answered HTTP ${res.status}` };
  }
}

/** Wallet balance and status (needs the private key). */
export async function moolreAccount() {
  if (!cfg().privateKey) return null;
  const j = await call('/open/account/status', { type: 1, accountnumber: cfg().accountNumber }, { privateKey: true });
  if (j.status !== 1) {
    const notice = (j.meta?.notices || [])[0];
    const err = new Error(notice?.message || j.message || 'Moolre did not return the wallet.');
    err.code = notice?.code || j.code;
    throw err;
  }
  return j.data;
}

/** Moolre's own codes for a finished payout. */
const PAID_CODES = new Set(['TR08', 'OBGH01', 'OTGH01', 'OBNG01', 'GHQ03', 'OM03']);
export const moolreCanWithdraw = () => Boolean(cfg().apiUser && cfg().privateKey && cfg().accountNumber);

/** Wallet statement: payments in (txtype 1) and payouts (txtype 2), newest first. Needs the private key. */
export async function moolreTransactions({ days = 30, limit = 200 } = {}) {
  if (!cfg().privateKey) return null;
  const from = new Date(Date.now() - days * 864e5).toISOString().slice(0, 10);
  const j = await call('/open/account/status', { type: 2, accountnumber: cfg().accountNumber, from, limit: String(limit) }, { privateKey: true });
  if (j.status !== 1) {
    if (/not found|no transaction/i.test(j.message || '')) return [];
    throw new Error(j.message || 'Moolre did not return the transactions.');
  }
  return (j.data?.transactions || []).map((t) => ({
    id: String(t.transactionid || ''), type: Number(t.txtype) === 2 ? 'out' : 'in', status: ['pending', 'success', 'failed'][Number(t.txstatus)] || 'pending',
    amount: pesewas(t.amount), value: pesewas(t.value), payer: t.payer || '', payee: t.payee || '', reference: t.externalref && t.externalref !== '0' ? t.externalref : '',
    at: t.ts ? `${String(t.ts).replace(' ', 'T')}Z` : null,
  })).sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

/** The registered name on a Mobile Money number, before sending money to it. */
export async function moolreValidate(receiver, channel) {
  // Name checks accept the public key, which works for this wallet.
  const j = await call('/open/transact/validate', { type: 1, receiver, channel, currency: 'GHS', accountnumber: cfg().accountNumber }, { publicAsKey: true });
  if (Number(j.status) !== 1 || typeof j.data !== 'string') {
    console.error(`[moolre] validate refused: ${j.code} ${[].concat(j.message || '').join(' ')}`);
    return { ok: false, auth: /^AIN/.test(String(j.code || '')), message: j.message || 'That number could not be found on this network.' };
  }
  return { ok: true, name: j.data };
}

/** Sends money out of the wallet. The reference makes retries safe: Moolre never pays it twice. */
export async function moolreTransfer({ reference, amount, receiver, channel, note }) {
  const j = await call('/open/transact/transfer', {
    type: 1, channel, currency: 'GHS', amount: cedis(amount), receiver, externalref: reference,
    reference: String(note || 'Aurelia Residence withdrawal').slice(0, 60), sendername: 'Aurelia Residence', accountnumber: cfg().accountNumber,
  }, { privateKey: true });
  const d = j.data && typeof j.data === 'object' ? j.data : {};
  const tx = Number(d.txstatus);
  const status = tx === 2 || (Number(j.status) === 0 && !UNKNOWN.has(j.code)) ? 'failed'
    : tx === 1 || (Number(j.status) === 1 && PAID_CODES.has(j.code)) ? 'success' : 'pending';
  return {
    status, transactionId: d.transactionid ? String(d.transactionid) : null, receiverName: d.receivername || '',
    fee: d.fee ? pesewas(d.fee) : 0, message: [].concat(j.message || []).join(' ').slice(0, 300),
  };
}

/** Final state of an earlier withdrawal. */
export async function moolreTransferStatus(reference) {
  const j = await call('/open/transact/status', { type: 1, idtype: 1, id: reference, accountnumber: cfg().accountNumber }, { privateKey: true });
  const d = j.data && typeof j.data === 'object' ? j.data : {};
  return { status: ['pending', 'success', 'failed'][Number(d.txstatus)] || 'pending', transactionId: d.transactionid ? String(d.transactionid) : null, message: j.message || '' };
}

export const moolre = {
  name: 'moolre',
  isConfigured: () => Boolean(cfg().apiUser && cfg().publicKey && cfg().accountNumber),

  async initialize({ reference, amount, email, callbackUrl, metadata, expiresAt }) {
    const minutes = expiresAt ? Math.max(5, Math.floor((new Date(expiresAt) - Date.now()) / 60_000)) : 60;
    const j = await call('/embed/link', {
      type: 1,
      amount: cedis(amount),
      // Moolre needs a valid email on every link: the guest's (checked when they booked), else the business's.
      email: [email, cfg().businessEmail, await getSetting('contact_email', '')].find((e) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(String(e || '').trim())) || '',
      externalref: reference,
      callback: `${config.appUrl}/api/payments/webhook/moolre`,
      redirect: callbackUrl,
      reusable: '0',
      expiration_time: minutes,
      currency: 'GHS',
      accountnumber: cfg().accountNumber,
      metadata,
    });
    if (j.status !== 1 || !j.data?.authorization_url) {
      const err = new Error(`Moolre did not create the payment link (${j.code || 'no code'}: ${[].concat(j.message || '').join(' ') || 'no message'})`);
      err.gateway = { code: j.code, requestid: j.meta?.requestid };
      throw err;
    }
    return { authorizationUrl: j.data.authorization_url, providerData: { moolre_reference: j.data.reference } };
  },

  /**
   * Send the Mobile Money USSD prompt straight to the payer's phone (no hosted page). Moolre may first
   * require a one-time SMS code: then it answers TP14 and we ask the guest for the code and call again
   * with otpcode (reusing the same externalref). Returns one of: 'prompt_sent' (approve on the phone),
   * 'otp_required' (enter the SMS code), 'failed'.
   */
  async charge({ reference, amount, payer, channel, otpcode }) {
    const body = {
      type: 1, channel: String(channel || '').toUpperCase(), currency: 'GHS',
      payer, amount: cedis(amount), externalref: reference, accountnumber: cfg().accountNumber,
    };
    if (otpcode) body.otpcode = String(otpcode).trim();
    const j = await call('/open/transact/payment', body);
    const d = j.data && typeof j.data === 'object' ? j.data : {};
    const msg = [].concat(j.message || []).join(' ').slice(0, 300);
    if (j.code === 'TP14') return { outcome: 'otp_required', message: msg || 'Enter the one-time code just sent to your phone by SMS.' };
    if (Number(d.txstatus) === 2) return { outcome: 'failed', message: msg || 'The payment was declined.', code: j.code };
    if (Number(j.status) === 1) {
      return { outcome: 'prompt_sent', transactionId: d.transactionid ? String(d.transactionid) : (typeof j.data === 'string' ? j.data : null) };
    }
    return { outcome: 'failed', message: msg || `The payment could not be started (${j.code || 'no code'}).`, code: j.code };
  },

  async verify(reference) {
    const j = await call('/open/transact/status', { type: 1, idtype: 1, id: reference, accountnumber: cfg().accountNumber });
    const d = j.data && typeof j.data === 'object' ? j.data : {};
    let status = 'pending';
    if (j.status === 1 && Number(d.txstatus) === 1) status = 'success';
    else if (Number(d.txstatus) === 2) status = 'failed';
    else if (UNKNOWN.has(j.code)) status = 'pending';
    return {
      status,
      amount: pesewas(d.amount),
      currency: 'GHS',
      channel: 'mobile_money',
      transactionId: d.transactionid ? String(d.transactionid) : null,
      gatewayResponse: [j.message, d.reason].filter(Boolean).join(' · ').slice(0, 300) || null,
      payer: d.payer || null,
    };
  },

  async refund() {
    // Moolre has no refund call for collections: staff send the money back and mark the refund paid.
    const err = new Error('Moolre refunds are sent manually. Send the money back, then mark the refund as paid.');
    err.manual = true;
    throw err;
  },

  /**
   * Moolre callbacks are only a prompt to check: the payment is always re-verified with the Payment
   * Status API before anything changes, so a forged callback cannot confirm a booking.
   */
  parseWebhook(_headers, rawBody) {
    let payload = {};
    try { payload = JSON.parse(rawBody.toString('utf8')); } catch { /* invalid */ }
    const reference = typeof payload.data?.externalref === 'string' ? payload.data.externalref : null;
    return { valid: Boolean(reference), event: payload.event || (payload.code === 'P01' ? 'payment.succeeded' : 'payment.failed'), reference, verify: true, payload };
  },
};
