// Password hashing, token generation and rate limiting.
import crypto from 'node:crypto';
import { promisify } from 'node:util';
import { config } from '../config.js';
import { HttpError } from './http.js';

const scrypt = promisify(crypto.scrypt);
const SCRYPT = { N: 16384, r: 8, p: 1, keylen: 64 };

export async function hashPassword(password) {
  const salt = crypto.randomBytes(16);
  const hash = await scrypt(password.normalize('NFKC'), salt, SCRYPT.keylen, { N: SCRYPT.N, r: SCRYPT.r, p: SCRYPT.p });
  return ['scrypt', SCRYPT.N, SCRYPT.r, SCRYPT.p, salt.toString('base64'), hash.toString('base64')].join('$');
}

export async function verifyPassword(password, stored) {
  const parts = String(stored || '').split('$');
  if (parts.length !== 6 || parts[0] !== 'scrypt') return false;
  const [, N, r, p, saltB64, hashB64] = parts;
  const expected = Buffer.from(hashB64, 'base64');
  const actual = await scrypt(password.normalize('NFKC'), Buffer.from(saltB64, 'base64'), expected.length, {
    N: Number(N), r: Number(r), p: Number(p),
  });
  return crypto.timingSafeEqual(expected, actual);
}

// A real hash of a random password, used to keep login timing uniform for unknown emails.
let dummyHash;
export async function burnPasswordCheck(password) {
  dummyHash ??= await hashPassword(crypto.randomBytes(16).toString('hex'));
  await verifyPassword(password, dummyHash);
}

export const randomToken = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const sha256 = (value) => crypto.createHash('sha256').update(value).digest('hex');

const REF_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
export function bookingReference() {
  const bytes = crypto.randomBytes(8);
  let out = '';
  for (const b of bytes) out += REF_ALPHABET[b % REF_ALPHABET.length];
  return `AR-${out.slice(0, 4)}-${out.slice(4)}`;
}

/**
 * Private access key for a guest booking: an HMAC of the reference, so it never needs storing and
 * can be re-issued after a reference + email lookup. Anyone with the key can view and pay for the
 * booking, so it is only shown to the guest (confirmation page, email, their device).
 */
export function bookingAccessToken(reference) {
  const secret = config.bookingTokenSecret;
  if (!secret) throw new Error('BOOKING_TOKEN_SECRET is not configured');
  return crypto.createHmac('sha256', secret).update(`booking:${reference}`).digest('base64url').slice(0, 32);
}

export function checkBookingAccessToken(reference, token) {
  if (typeof token !== 'string' || token.length !== 32) return false;
  return safeEqual(bookingAccessToken(reference), token);
}

export function safeEqual(a, b) {
  const ab = Buffer.from(String(a));
  const bb = Buffer.from(String(b));
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

/**
 * Fixed-window in-memory rate limiter. Suitable for a single server process;
 * swap for a shared store (e.g. Redis) when running several instances.
 */
const buckets = new Map();
export function rateLimit(key, limit, windowMs) {
  const now = Date.now();
  let b = buckets.get(key);
  if (!b || b.resetAt <= now) {
    b = { count: 0, resetAt: now + windowMs };
    buckets.set(key, b);
  }
  b.count++;
  if (b.count > limit) {
    const retry = Math.ceil((b.resetAt - now) / 1000);
    const err = new HttpError(429, retry > 120 ? 'We are receiving a lot of requests right now. Please try again in a few minutes.' : 'Please wait a moment and try again.', 'RATE_LIMITED');
    err.retryAfter = retry;
    throw err;
  }
}

export function resetRateLimits() {
  buckets.clear();
}

// Periodically evict expired rate-limit buckets. On Node, unref() so the timer never keeps the
// process alive; on Cloudflare Workers the timer handle is a plain number with no unref().
const _sweep = setInterval(() => {
  const now = Date.now();
  for (const [k, b] of buckets) if (b.resetAt <= now) buckets.delete(k);
}, 60_000);
if (_sweep && typeof _sweep.unref === 'function') _sweep.unref();
