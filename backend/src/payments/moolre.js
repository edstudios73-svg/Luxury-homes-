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

async function call(path, body, { privateKey = false } = {}) {
  const headers = { 'X-API-USER': cfg().apiUser, 'Content-Type': 'application/json', Accept: 'application/json' };
  if (privateKey) headers['X-API-KEY'] = cfg().privateKey;
  else headers['X-API-PUBKEY'] = cfg().publicKey;
  const res = await fetch(BASE + path, { method: 'POST', headers, body: JSON.stringify(body), signal: AbortSignal.timeout(20_000) });
  const json = await res.json().catch(() => ({}));
  return json;
}

/** Wallet balance and status (needs the private key). */
export async function moolreAccount() {
  if (!cfg().privateKey) return null;
  const j = await call('/open/account/status', { type: 1, accountnumber: cfg().accountNumber }, { privateKey: true });
  if (j.status !== 1) throw new Error(j.message || 'Moolre did not return the wallet.');
  return j.data;
}

export const moolre = {
  name: 'moolre',
  isConfigured: () => Boolean(cfg().apiUser && cfg().publicKey && cfg().accountNumber),

  async initialize({ reference, amount, callbackUrl, metadata, expiresAt }) {
    const minutes = expiresAt ? Math.max(5, Math.floor((new Date(expiresAt) - Date.now()) / 60_000)) : 60;
    const j = await call('/embed/link', {
      type: 1,
      amount: cedis(amount),
      email: cfg().businessEmail || (await getSetting('contact_email', '')),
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
      const err = new Error(j.message || 'Moolre did not create the payment link.');
      err.gateway = { code: j.code, requestid: j.meta?.requestid };
      throw err;
    }
    return { authorizationUrl: j.data.authorization_url, providerData: { moolre_reference: j.data.reference } };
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
