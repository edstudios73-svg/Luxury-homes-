// DEVELOPMENT ONLY payment sandbox. No money moves.
// It mimics a hosted checkout so the whole booking flow can be exercised locally:
// the "gateway" page lets a developer choose success or failure, and verification is still
// performed server-side against the sandbox_transactions table — never trusted from the browser.
// config.js refuses to start with this provider when NODE_ENV=production.
import { config } from '../config.js';
import { one, run } from '../db/index.js';

export const devSandbox = {
  name: 'dev-sandbox',
  isConfigured: () => !config.isProduction,

  async initialize({ reference, amount }) {
    await run('INSERT INTO sandbox_transactions (reference, amount) VALUES (:reference, :amount) ON CONFLICT DO NOTHING', { reference, amount });
    return { authorizationUrl: `${config.appUrl}/payment-sandbox?reference=${encodeURIComponent(reference)}`, providerData: {} };
  },

  async verify(reference) {
    const tx = await one('SELECT * FROM sandbox_transactions WHERE reference = :reference', { reference });
    if (!tx) return { status: 'failed', amount: 0, currency: 'GHS', channel: null, transactionId: null };
    return {
      status: tx.outcome === 'pending' ? 'pending' : tx.outcome,
      amount: tx.amount,
      currency: 'GHS',
      channel: 'sandbox',
      transactionId: `sandbox_${reference}`,
      gatewayResponse: 'Development sandbox',
    };
  },

  async refund() {
    return { status: 'completed', providerRefundId: `sandbox_refund_${Date.now()}` };
  },

  parseWebhook() {
    return { valid: false, event: 'unsupported', reference: null, payload: {} };
  },

  /** Called by the sandbox checkout page. */
  async complete(reference, outcome) {
    const r = await run("UPDATE sandbox_transactions SET outcome = :outcome WHERE reference = :reference AND outcome = 'pending'", { reference, outcome });
    return r.changes > 0;
  },
};
