// Aurelia Residence web server: serves the frontend and the JSON API from one origin.
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { config } from './config.js';
import { closeDb, initDb } from './db/index.js';
import { clientIp, HttpError, sendJson, sendText } from './lib/http.js';
import { Router } from './lib/router.js';
import { pageHtml, propertyPageHtml, residencesPageHtml, webManifest } from './lib/page-meta.js';
import { rateLimit } from './lib/security.js';
import { adminRoutes } from './routes/admin.js';
import { authRoutes, loadUser } from './routes/auth.js';
import { bookingRoutes } from './routes/bookings.js';
import { publicRoutes } from './routes/public.js';
import { startJobs } from './services/jobs.js';

const api = new Router()
  .use('/api/auth', authRoutes)
  .use('/api/admin', adminRoutes)
  .use('/api', bookingRoutes)
  .use('/api', publicRoutes);

api.get('/api/health', () => ({ ok: true, time: new Date().toISOString() }));

const PAGES_DIR = path.join(config.frontendRoot, 'pages');
const PAGES = {
  '/': 'index.html',
  '/residences': 'residences.html',
  '/login': 'login.html',
  '/forgot-password': 'forgot-password.html',
  '/reset-password': 'reset-password.html',
  '/verify-email': 'verify-email.html',
  '/booking': 'booking.html',
  '/confirmation': 'confirmation.html',
  '/payment-callback': 'payment-callback.html',
  '/bookings': 'bookings.html',
  '/admin': 'admin-dashboard.html',
  '/privacy': 'privacy.html',
  '/terms': 'terms.html',
  '/cancellation-policy': 'cancellation-policy.html',
};
if (!config.isProduction) PAGES['/payment-sandbox'] = 'payment-sandbox.html';

const MIME = {
  '.html': 'text/html; charset=utf-8', '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
  '.webp': 'image/webp', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.txt': 'text/plain; charset=utf-8', '.webmanifest': 'application/manifest+json',
};

const SECURITY_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'X-Frame-Options': 'DENY',
  'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'X-Permitted-Cross-Domain-Policies': 'none',
  'Origin-Agent-Cluster': '?1',
  ...(config.isProduction ? { 'Strict-Transport-Security': 'max-age=31536000; includeSubDomains' } : {}),
};

const CSP = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  // Photos come from this site or the project's Supabase Storage only.
  `img-src 'self' data: blob:${config.supabase?.url ? ` ${new URL(config.supabase.url).origin}` : ''}`,
  "font-src 'self'",
  "connect-src 'self'",
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
  "manifest-src 'self'",
  "worker-src 'self'", // the admin's notification service worker
  ...(config.isProduction ? ['upgrade-insecure-requests'] : []),
].join('; ');

function serveFile(res, file, { cache = 'no-cache', status = 200 } = {}) {
  fs.stat(file, (err, stat) => {
    if (err || !stat.isFile()) return notFoundPage(res);
    const ext = path.extname(file).toLowerCase();
    const headers = { ...SECURITY_HEADERS, 'Content-Type': MIME[ext] || 'application/octet-stream', 'Content-Length': stat.size, 'Cache-Control': cache };
    if (ext === '.html') headers['Content-Security-Policy'] = CSP;
    res.writeHead(status, headers);
    fs.createReadStream(file).pipe(res);
  });
}

function sendHtml(res, status, html) {
  res.writeHead(status, { ...SECURITY_HEADERS, 'Content-Type': MIME['.html'], 'Content-Security-Policy': CSP, 'Cache-Control': 'no-cache' });
  res.end(html);
}

function notFoundPage(res) {
  if (res.headersSent) return;
  // pageHtml() serves the primed template on Workers and reads from disk on Node; empty means absent.
  let html = '';
  try { html = pageHtml('404.html'); } catch { html = ''; }
  if (html) return sendHtml(res, 404, html);
  sendText(res, 404, 'Not found');
}

function safeJoin(root, urlPath) {
  const resolved = path.resolve(root, '.' + path.posix.normalize('/' + urlPath));
  return resolved.startsWith(path.resolve(root) + path.sep) ? resolved : null;
}

function redirect(res, location) {
  res.writeHead(302, { Location: location, 'Cache-Control': 'no-store' });
  res.end();
}

function checkCsrf(req, pathname) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return;
  if (pathname.startsWith('/api/payments/webhook/')) return; // authenticated by gateway signatures
  if (req.headers['x-requested-with'] !== 'fetch') throw new HttpError(403, 'Missing request header.', 'CSRF');
  const origin = req.headers.origin;
  if (origin) {
    const host = req.headers['x-forwarded-host'] && config.trustProxy ? req.headers['x-forwarded-host'] : req.headers.host;
    let ok = false;
    try { ok = new URL(origin).host === host || origin === new URL(config.appUrl).origin; } catch { ok = false; }
    if (!ok) throw new HttpError(403, 'Cross-site request blocked.', 'CSRF');
  }
}

export async function handleApi(req, res, url) {
  const ctx = { req, res, url, query: url.searchParams, params: {}, ip: clientIp(req), status: 200, user: null };
  try {
    rateLimit(`api:${ctx.ip}`, 3000, 60_000);
    checkCsrf(req, url.pathname);
    if (!config.databaseUrl) throw new HttpError(503, 'The booking service is being set up. Please try again shortly.', 'DATABASE_NOT_CONFIGURED');
    const match = api.match(req.method, url.pathname);
    if (!match) throw new HttpError(404, 'Endpoint not found.', 'NOT_FOUND');
    if (match.methodNotAllowed) throw new HttpError(405, 'Method not allowed.', 'METHOD_NOT_ALLOWED');
    ctx.params = match.params;
    ctx.user = await loadUser(req);
    for (const handler of match.handlers) {
      const result = await handler(ctx);
      if (res.headersSent || res.writableEnded) return;
      if (result !== undefined) {
        // Public, user-independent GET responses may opt in to CDN caching via ctx.cache.
        const cache = ctx.cache && req.method === 'GET' && ctx.status === 200 ? { 'Cache-Control': `public, max-age=0, ${ctx.cache}` } : {};
        return sendJson(res, ctx.status, result, { ...SECURITY_HEADERS, ...cache });
      }
    }
    sendJson(res, 204 === ctx.status ? 200 : ctx.status, { ok: true }, SECURITY_HEADERS);
  } catch (err) {
    if (res.headersSent) return res.end();
    if (err instanceof HttpError) {
      const headers = { ...SECURITY_HEADERS, ...(err.retryAfter ? { 'Retry-After': String(err.retryAfter) } : {}) };
      return sendJson(res, err.status, { error: { code: err.code, message: err.message, details: err.details } }, headers);
    }
    console.error(`[api] ${req.method} ${url.pathname}`, err);
    sendJson(res, 500, { error: { code: 'SERVER_ERROR', message: 'Something went wrong on our side. Please try again.' } }, SECURITY_HEADERS);
  }
}

export async function handleStatic(req, res, url) {
  if (!['GET', 'HEAD'].includes(req.method)) return sendText(res, 405, 'Method not allowed');
  let pathname;
  try { pathname = decodeURIComponent(url.pathname); } catch { return notFoundPage(res); }

  // Protected pages: resolve the session server-side before serving.
  // Old account links now live under Bookings.
  if (pathname === '/properties') return redirect(res, '/residences');
  if (pathname === '/dashboard') return redirect(res, `/bookings${url.search}`);
  // The admin page is resolved server-side before it is served.
  if (pathname === '/admin') {
    const user = await loadUser(req);
    if (!user) return redirect(res, `/login?next=${encodeURIComponent(pathname + url.search)}`);
    if (user.role === 'customer') return redirect(res, '/bookings');
  }

  const clean = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (clean === '/residences') return sendHtml(res, 200, await residencesPageHtml());
  if (/^\/checkout\/[A-Za-z0-9]{10,40}$/.test(clean)) return sendHtml(res, 200, pageHtml('checkout.html'));
  if (PAGES[clean]) return sendHtml(res, 200, pageHtml(PAGES[clean]));
  const residence = /^\/properties\/([a-z0-9-]{1,100})$/.exec(clean);
  if (residence) return sendHtml(res, 200, await propertyPageHtml(residence[1]));
  if (pathname === '/site.webmanifest') return sendText(res, 200, webManifest(), MIME['.webmanifest'], { 'Cache-Control': 'public, max-age=86400' });

  for (const [prefix, root, cache] of [
    ['/assets/', path.join(config.frontendRoot, 'assets'), 'public, max-age=604800'],
    ['/css/', path.join(config.frontendRoot, 'css'), 'no-cache'],
    ['/js/', path.join(config.frontendRoot, 'js'), 'no-cache'],
    ['/uploads/', config.uploadDir, 'public, max-age=604800, immutable'],
  ]) {
    if (pathname.startsWith(prefix)) {
      const file = safeJoin(root, pathname.slice(prefix.length));
      return file ? serveFile(res, file, { cache }) : notFoundPage(res);
    }
  }
  if (pathname === '/favicon.ico') return serveFile(res, path.join(config.frontendRoot, 'assets', 'icons', 'favicon.ico'), { cache: 'public, max-age=86400' });
  if (pathname === '/robots.txt') return sendText(res, 200, 'User-agent: *\nDisallow: /admin\nDisallow: /bookings\nDisallow: /api/\n');
  return notFoundPage(res);
}

export function createServer() {
  return http.createServer(async (req, res) => {
    let url;
    try { url = new URL(req.url, 'http://localhost'); } catch { return sendText(res, 400, 'Bad request'); }
    if (url.pathname.startsWith('/api/')) return await handleApi(req, res, url);
    try {
      await handleStatic(req, res, url);
    } catch (err) {
      console.error('[static]', err);
      if (!res.headersSent) sendText(res, 500, 'Server error');
    }
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(new URL(import.meta.url).pathname);
if (isMain) {
  await initDb();
  await startJobs();
  const server = createServer();
  server.headersTimeout = 30_000;
  server.requestTimeout = 60_000;
  server.listen(config.port, () => {
    console.log(`Aurelia Residence running at ${config.appUrl} (env: ${config.env}, payments: ${config.payments.provider}, email: ${config.email.provider})`);
  });
  const shutdown = () => server.close(() => closeDb().finally(() => process.exit(0)));
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}
