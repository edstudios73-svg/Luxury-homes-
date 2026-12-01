// Payment provider registry. Hubtel or others can be added by implementing the same interface:
// { name, isConfigured(), initialize(), verify(reference), refund({payment, amount}), parseWebhook(headers, rawBody) }
import { config } from '../config.js';
import { devSandbox } from './dev-sandbox.js';
import { flutterwave } from './flutterwave.js';
import { moolre } from './moolre.js';
import { paystack } from './paystack.js';

const providers = { paystack, flutterwave, moolre, 'dev-sandbox': devSandbox };

export function getProvider(name = config.payments.provider) {
  const p = providers[name];
  if (!p) throw new Error(`Unknown payment provider "${name}"`);
  if (name === 'dev-sandbox' && config.isProduction) throw new Error('The development sandbox is disabled in production.');
  return p;
}

export function activeProvider() {
  return getProvider(config.payments.provider);
}
