// Cloudflare Workers entry point for the API and the server-rendered pages.
//
// The whole app is written against Node's (req, res) HTTP objects (see api/index.js and
// backend/src/server.js). Rather than rewrite it, this Worker:
//   1. copies its vars/secrets onto process.env and points DATABASE_URL at the Hyperdrive binding,
//   2. dynamically imports the existing app (so config.js reads a populated process.env),
//   3. seeds the bundled page templates so nothing reads the filesystem at runtime,
//   4. bridges the Web Request/Response to the same (req, res) handler Vercel and Netlify use.
// Static files (/, /css, /js, /assets, …) are served by the Workers Assets binding; only /api/*,
// /residences and /properties/* fall through to this Worker.
import { Readable } from 'node:stream';

let appReady;

/** First request: populate process.env from bindings, import the app, seed page templates. */
function boot(env) {
  appReady ??= (async () => {
    for (const [k, v] of Object.entries(env)) if (typeof v === 'string') process.env[k] = v;
    if (env.HYPERDRIVE && env.HYPERDRIVE.connectionString) {
      // Hyperdrive gives a local pooled connection string; it handles the TLS to the origin, so the
      // pg client itself must not use SSL.
      process.env.DATABASE_URL = env.HYPERDRIVE.connectionString;
      process.env.DATABASE_SSL = '0';
    }
    // Otherwise DATABASE_URL comes straight from the secret; config.js auto-enables SSL for Supabase.
    if (!process.env.DATABASE_POOL_SIZE) process.env.DATABASE_POOL_SIZE = '5';

    const [{ default: handler }, { primePages }, { default: pageBundle }, db] = await Promise.all([
      import('../api/index.js'),
      import('../backend/src/lib/page-meta.js'),
      import('../backend/src/generated/page-bundle.mjs'),
      import('../backend/src/db/index.js'),
    ]);
    primePages(pageBundle);
    return { handler, withRequestPool: db.withRequestPool };
  })();
  return appReady;
}

/** A minimal stand-in for Node's IncomingMessage, backed by the request body buffer. */
function toNodeReq(request, bodyBuffer) {
  const url = new URL(request.url);
  const headers = {};
  for (const [key, value] of request.headers) headers[key.toLowerCase()] = value;
  if (bodyBuffer.length) headers['content-length'] = String(bodyBuffer.length);
  const ip = headers['cf-connecting-ip']
    || (headers['x-forwarded-for'] || '').split(',')[0].trim()
    || 'unknown';

  const req = Readable.from(bodyBuffer.length ? [bodyBuffer] : []);
  req.method = request.method;
  req.url = url.pathname + url.search;
  req.headers = headers;
  req.socket = { remoteAddress: ip };
  return req;
}

/** A minimal stand-in for Node's ServerResponse that resolves a Web Response when end() is called. */
function makeNodeRes(resolve) {
  const chunks = [];
  const names = {};
  const values = {};
  let finished = false;

  const finish = (status) => {
    if (finished) return;
    finished = true;
    const headers = new Headers();
    for (const lower of Object.keys(values)) {
      const name = names[lower];
      const value = values[lower];
      if (Array.isArray(value)) for (const v of value) headers.append(name, String(v));
      else headers.set(name, String(value));
    }
    resolve(new Response(chunks.length ? Buffer.concat(chunks) : null, { status, headers }));
  };

  return {
    statusCode: 200,
    headersSent: false,
    writableEnded: false,
    setHeader(name, value) { const l = name.toLowerCase(); names[l] = name; values[l] = value; },
    getHeader(name) { return values[name.toLowerCase()]; },
    removeHeader(name) { const l = name.toLowerCase(); delete names[l]; delete values[l]; },
    writeHead(status, headers) {
      this.statusCode = status;
      if (headers) for (const [k, v] of Object.entries(headers)) this.setHeader(k, v);
      this.headersSent = true;
      return this;
    },
    write(chunk) { if (chunk) chunks.push(Buffer.from(chunk)); return true; },
    end(chunk) {
      if (chunk) chunks.push(Buffer.from(chunk));
      this.writableEnded = true;
      this.headersSent = true;
      finish(this.statusCode);
    },
  };
}

export default {
  async fetch(request, env, ctx) {
    let handler, withRequestPool;
    try {
      ({ handler, withRequestPool } = await boot(env));
    } catch (err) {
      console.error('[worker boot]', err && err.stack ? err.stack : err);
      return new Response(JSON.stringify({ error: { code: 'SERVER_ERROR', message: 'The service is starting up. Please try again shortly.' } }), { status: 503, headers: { 'content-type': 'application/json; charset=utf-8' } });
    }

    // Collect keepAlive() background promises so the request-scoped DB pool stays open until they finish
    // (e.g. Paystack/Moolre polling that writes to the database after the response is sent).
    const background = [];
    globalThis[Symbol.for('@vercel/request-context')] = {
      get: () => ({ waitUntil: (p) => { background.push(p); ctx.waitUntil(p); } }),
    };

    const bodyBuffer = ['GET', 'HEAD'].includes(request.method) ? Buffer.alloc(0) : Buffer.from(await request.arrayBuffer());
    // Each request gets its own pool (Workers sockets cannot be reused across requests).
    const { requestPool, result } = withRequestPool(() => new Promise((resolve) => {
      const res = makeNodeRes(resolve);
      const req = toNodeReq(request, bodyBuffer);
      Promise.resolve().then(() => handler(req, res)).catch((err) => {
        console.error('[worker api]', err && err.stack ? err.stack : err);
        if (!res.writableEnded) {
          resolve(new Response(JSON.stringify({ error: { code: 'SERVER_ERROR', message: 'Something went wrong on our side. Please try again.' } }), { status: 500, headers: { 'content-type': 'application/json; charset=utf-8' } }));
        }
      });
    }));
    const response = await result;
    // Close the pool once the response and any background jobs have settled.
    ctx.waitUntil(Promise.allSettled(background).then(() => requestPool.end()).catch(() => {}));
    return response;
  },

  // Daily maintenance: releases expired holds and completes finished stays (replaces the Vercel cron).
  async scheduled(event, env, ctx) {
    const run = (async () => {
      const { withRequestPool } = await boot(env);
      const { initDb } = await import('../backend/src/db/index.js');
      const { runMaintenance } = await import('../backend/src/services/jobs.js');
      // Run inside a request-scoped pool (Workers sockets are per-invocation) and close it after.
      const { requestPool, result } = withRequestPool(async () => {
        await initDb();
        await runMaintenance();
      });
      try { await result; } finally { await requestPool.end().catch(() => {}); }
      console.log('[worker maintenance] done');
    })();
    ctx.waitUntil(run);
    await run;
  },
};
