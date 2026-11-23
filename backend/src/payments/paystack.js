// Paystack adapter — https://paystack.com/docs/api/
// Supports Ghana Mobile Money and cards. Amounts are in pesewas (subunits), currency GHS.
import crypto from 'node:crypto';
import { config } from '../config.js';
import { safeEqual } from '../lib/security.js';

const BASE = 'https://api.paystack.co';

async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { Authorization: `Bearer ${config.payments.paystackSecretKey}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.status === false) {
    const err = new Error(json.message || `Paystack responded ${res.status}`);
    err.gateway = json;
    throw err;
  }
  return json.data;
}

/** Read-only Paystack API call (used by the admin's Paystack tab and the payout watcher). */
export async function paystackApi(pathAndQuery) {
  const res = await fetch(BASE + pathAndQuery, {
    headers: { Authorization: `Bearer ${config.payments.paystackSecretKey}` },
    signal: AbortSignal.timeout(15_000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.status === false) throw new Error(json.message || `Paystack responded ${res.status}`);
  return json;
}

export const paystack = {
  name: 'paystack',
  isConfigured: () => Boolean(config.payments.paystackSecretKey),

  async initialize({ reference, amount, email, callbackUrl, metadata }) {
    const data = await call('POST', '/transaction/initialize', {
      reference,
      amount,
      currency: 'GHS',
      email,
      callback_url: callbackUrl,
      metadata,
    });
    return { authorizationUrl: data.authorization_url, providerData: { access_code: data.access_code } };
  },

  async verify(reference) {
    const data = await call('GET', `/transaction/verify/${encodeURIComponent(reference)}`);
    const map = { success: 'success', failed: 'failed', abandoned: 'abandoned', reversed: 'failed' };
    return {
      status: map[data.status] || 'pending',
      amount: data.amount,
      currency: data.currency,
      channel: data.channel,
      transactionId: String(data.id),
      gatewayResponse: data.gateway_response,
    };
  },

  async refund({ payment, amount }) {
    const data = await call('POST', '/refund', { transaction: payment.provider_transaction_id || payment.reference, amount });
    return { status: data.status === 'processed' ? 'completed' : 'processing', providerRefundId: String(data.id ?? '') };
  },

  /** Paystack signs the raw body with HMAC-SHA512 using the secret key. */
  parseWebhook(headers, rawBody) {
    const signature = headers['x-paystack-signature'];
    const secret = config.payments.paystackWebhookSecret;
    const expected = crypto.createHmac('sha512', secret || 'unset').update(rawBody).digest('hex');
    const valid = Boolean(signature && secret && safeEqual(signature, expected));
    let payload = {};
    try { payload = JSON.parse(rawBody.toString('utf8')); } catch { /* invalid */ }
    return { valid, event: payload.event || 'unknown', reference: payload.data?.reference || payload.data?.transaction_reference || null, payload };
  },
};
