// Loads configuration from environment variables (and an optional backend/.env file).
// Secrets live only here, on the server — never in frontend code.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// On Node (local, Vercel, Netlify) this resolves to the backend directory. In the bundled
// Cloudflare Worker there is no module URL or filesystem, so fall back to a placeholder — the
// filesystem-derived paths below are never used at runtime there (page templates are primed
// from the bundle, migrations are not run on request).
let backendRoot;
try {
  backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
} catch {
  backendRoot = '/';
}

function loadDotEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const eq = line.indexOf('=');
    if (eq === -1) continue;
    const key = line.slice(0, eq).trim();
    let value = line.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    if (process.env[key] === undefined) process.env[key] = value;
  }
}

try { loadDotEnv(path.join(backendRoot, '.env')); } catch { /* no filesystem (e.g. Cloudflare Workers) */ }

const env = process.env;
const resolveFromBackend = (p) => (path.isAbsolute(p) ? p : path.resolve(backendRoot, p));

export const config = {
  env: env.NODE_ENV || 'development',
  isProduction: env.NODE_ENV === 'production',
  port: Number(env.PORT || 8080),
  appUrl: (env.APP_URL || `http://localhost:${env.PORT || 8080}`).replace(/\/$/, ''),
  // On Vercel every request arrives through Vercel's edge, which passes the visitor's real address.
  trustProxy: env.TRUST_PROXY === '1' || env.VERCEL === '1',
  backendRoot,
  frontendRoot: path.resolve(backendRoot, '..', 'frontend'),
  // PostgreSQL connection string. For Supabase use the pooler URI from
  // Project Settings → Database → Connection string (server-side only, never in frontend code).
  databaseUrl: env.DATABASE_URL || (env.NODE_ENV === 'production' ? '' : 'postgres://postgres:postgres@localhost:5432/aurelia'),
  databaseSsl: env.DATABASE_SSL ? env.DATABASE_SSL === '1' : /supabase\.(co|com)/.test(env.DATABASE_URL || ''),
  migrationsDir: path.resolve(backendRoot, '..', 'supabase', 'migrations'),
  supabase: {
    url: (env.SUPABASE_URL || '').replace(/\/$/, ''),
    secretKey: env.SUPABASE_SECRET_KEY || '',   // server-only; used for Storage uploads
    bucket: env.SUPABASE_STORAGE_BUCKET || 'property-images',
  },
  uploadDir: resolveFromBackend(env.UPLOAD_DIR || './data/uploads'),
  backupDir: resolveFromBackend(env.BACKUP_DIR || './data/backups'),
  sessionTtlHours: Number(env.SESSION_TTL_HOURS || 168),
  // Signs guest booking access keys. Must be a long random value in production.
  bookingTokenSecret: env.BOOKING_TOKEN_SECRET || (env.NODE_ENV === 'production' ? '' : 'development-only-booking-secret'),
  payments: {
    provider: env.PAYMENT_PROVIDER || 'paystack',
    // Paystack is on hold: it takes no new payments (payments started before the hold still finish, and
    // the admin keeps tracking its balance and payouts). PAYSTACK_ON_HOLD=false brings it back.
    paystackOnHold: env.PAYSTACK_ON_HOLD !== 'false',
    // No online gateway at all: only direct MoMo / bank transfers (Paystack chosen but on hold).
    onHold: (env.PAYMENT_PROVIDER || 'paystack') === 'paystack' && env.PAYSTACK_ON_HOLD !== 'false',
    // Moolre (online Mobile Money): username, public key and wallet account number; the private key
    // is optional and only reads the wallet balance for the admin.
    moolre: {
      apiUser: env.MOOLRE_API_USER || '',
      publicKey: env.MOOLRE_PUBLIC_KEY || '',
      privateKey: env.MOOLRE_PRIVATE_KEY || '',
      accountNumber: env.MOOLRE_ACCOUNT_NUMBER || '',
      businessEmail: env.MOOLRE_BUSINESS_EMAIL || '',
      // Withdrawals can only ever go to this one Mobile Money account. It is set here, outside the admin,
      // so nobody signed in to the admin can send money anywhere else. The registered name on the number
      // must contain MOOLRE_PAYOUT_NAME or the withdrawal is refused.
      // Hash of the separate withdrawal password (made with hashPassword); never the password itself.
      withdrawPasswordHash: env.MOOLRE_WITHDRAW_PASSWORD_HASH || '',
      payout: {
        receiver: (env.MOOLRE_PAYOUT_NUMBER || '').replace(/\D/g, ''),
        channel: (env.MOOLRE_PAYOUT_CHANNEL || '').toUpperCase(),
        name: (env.MOOLRE_PAYOUT_NAME || '').toUpperCase(),
      },
    },
    paystackSecretKey: env.PAYSTACK_SECRET_KEY || '',
    // Paystack signs webhooks with the account's main secret key (sk_...). Needed when PAYSTACK_SECRET_KEY is a restricted key (rk_...).
    paystackWebhookSecret: env.PAYSTACK_WEBHOOK_SECRET || env.PAYSTACK_SECRET_KEY || '',
    flutterwaveSecretKey: env.FLUTTERWAVE_SECRET_KEY || '',
    flutterwaveWebhookHash: env.FLUTTERWAVE_WEBHOOK_HASH || '',
  },
  // Web Push for staff notifications (keys generated once; public key is shared with browsers).
  push: {
    publicKey: env.VAPID_PUBLIC_KEY || '',
    privateKey: env.VAPID_PRIVATE_KEY || '',
    subject: env.VAPID_SUBJECT || env.APP_URL || 'https://aurelia-residence-zeta.vercel.app',
  },
  email: {
    provider: env.EMAIL_PROVIDER || 'log',
    resendApiKey: env.RESEND_API_KEY || '',
    from: env.EMAIL_FROM || 'Aurelia Residence <no-reply@example.com>',
  },
  // Guests must verify their email before reserving only when emails can actually be delivered.
  // Override with REQUIRE_EMAIL_VERIFICATION=1 (always) or 0 (never).
  requireEmailVerification: env.REQUIRE_EMAIL_VERIFICATION
    ? env.REQUIRE_EMAIL_VERIFICATION === '1'
    : env.EMAIL_PROVIDER === 'resend' && Boolean(env.RESEND_API_KEY),
  // Business rules that are fixed by company policy (not editable in the dashboard).
  rules: {
    minNights: 1,
    maxNights: 30,
    // Check-in can be any date from today onwards, at any time of day (Ghana is on GMT).
    minAdvanceDays: 0,
    // Extra time a booking stays held while a gateway is still processing a payment.
    processingGraceMinutes: 15,
  },
};

if (config.isProduction && config.payments.provider === 'dev-sandbox') {
  throw new Error('PAYMENT_PROVIDER=dev-sandbox cannot be used in production.');
}
