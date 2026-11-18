// Flutterwave adapter — https://developer.flutterwave.com/docs
// Uses Flutterwave Standard (hosted checkout). Amounts are sent in cedis (major units).
import { config } from '../config.js';
import { safeEqual } from '../lib/security.js';

const BASE = 'https://api.flutterwave.com/v3';

async function call(method, path, body) {
  const res = await fetch(BASE + path, {
    method,
    headers: { Authorization: `Bearer ${config.payments.flutterwaveSecretKey}`, 'Content-Type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined,
    signal: AbortSignal.timeout(20_000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok || json.status !== 'success') {
    const err = new Error(json.message || `Flutterwave responded ${res.status}`);
    err.gateway = json;
    throw err;
  }
  return json.data;
}

export const flutterwave = {
  name: 'flutterwave',
  isConfigured: () => Boolean(config.payments.flutterwaveSecretKey),

  async initialize({ reference, amount, email, name, phone, callbackUrl, metadata }) {
    const data = await call('POST', '/payments', {
      tx_ref: reference,
      amount: (amount / 100).toFixed(2),
      currency: 'GHS',
      redirect_url: callbackUrl,
      payment_options: 'card,mobilemoneyghana',
      customer: { email, name, phonenumber: phone },
      customizations: { title: 'Aurelia Residence' },
      meta: metadata,
    });
    return { authorizationUrl: data.link, providerData: {} };
  },

  async verify(reference) {
    const data = await call('GET', `/transactions/verify_by_reference?tx_ref=${encodeURIComponent(reference)}`);
    const map = { successful: 'success', failed: 'failed', cancelled: 'abandoned' };
    return {
      status: map[data.status] || 'pending',
      amount: Math.round(Number(data.amount) * 100),
      currency: data.currency,
      channel: data.payment_type,
      transactionId: String(data.id),
      gatewayResponse: data.processor_response,
    };
  },

  async refund({ payment, amount }) {
    if (!payment.provider_transaction_id) throw new Error('Missing Flutterwave transaction id for refund.');
    const data = await call('POST', `/transactions/${encodeURIComponent(payment.provider_transaction_id)}/refund`, { amount: (amount / 100).toFixed(2) });
    return { status: data.status === 'completed' ? 'completed' : 'processing', providerRefundId: String(data.id ?? '') };
  },

  /** Flutterwave sends the dashboard "secret hash" in the verif-hash header. */
  parseWebhook(headers, rawBody) {
    const hash = headers['verif-hash'];
    const valid = Boolean(hash && config.payments.flutterwaveWebhookHash && safeEqual(hash, config.payments.flutterwaveWebhookHash));
    let payload = {};
    try { payload = JSON.parse(rawBody.toString('utf8')); } catch { /* invalid */ }
    return { valid, event: payload.event || payload['event.type'] || 'unknown', reference: payload.data?.tx_ref || null, payload };
  },
};
