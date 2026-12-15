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

    const [{ default: handler }, { primePages }, { default: pageBundle }] = await Promise.all([
      import('../api/index.js'),
      import('../backend/src/lib/page-meta.js'),
      import('../backend/src/generated/page-bundle.mjs'),
    ]);
    primePages(pageBundle);
    return handler;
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
    // TEMP DB diagnostic: brute-force host/port/ssl combinations and report which connects.
    if (new URL(request.url).pathname === '/__dbdiag') {
      for (const [k, v] of Object.entries(env)) if (typeof v === 'string') process.env[k] = v;
      const probe = new URL(request.url).searchParams.get('probe');
      if (probe === 'net') {
        // Raw TCP + manual Postgres SSLRequest to see if TCP works and the server offers SSL.
        const { connect } = await import('cloudflare:sockets');
        const report = [];
        for (const [host, port] of [['aws-1-eu-west-1.pooler.supabase.com', 6543], ['aws-1-eu-west-1.pooler.supabase.com', 5432]]) {
          const t0 = Date.now();
          try {
            const sock = connect({ hostname: host, port }, { secureTransport: 'starttls', allowHalfOpen: false });
            await Promise.race([sock.opened, new Promise((_, r) => setTimeout(() => r(new Error('open-timeout')), 5000))]);
            const w = sock.writable.getWriter();
            await w.write(new Uint8Array([0, 0, 0, 8, 0x04, 0xd2, 0x16, 0x2f]));   // SSLRequest
            const rd = sock.readable.getReader();
            const { value } = await Promise.race([rd.read(), new Promise((_, r) => setTimeout(() => r(new Error('read-timeout')), 5000))]);
            report.push({ host, port, ok: true, ms: Date.now() - t0, sslByte: value ? String.fromCharCode(value[0]) : null });
            try { await sock.close(); } catch {}
          } catch (err) {
            report.push({ host, port, ok: false, ms: Date.now() - t0, err: String(err?.message || err) });
          }
        }
        // Also confirm plain HTTPS outbound works from the worker.
        void 0;
        // (fallthrough to https check below)
      }
      if (probe === 'tls') {
        const { connect } = await import('cloudflare:sockets');
        const user = (process.env.DATABASE_URL.match(/\/\/([^:]+):/) || [])[1] || '';
        const startup = () => {
          const payload = `user\0${user}\0database\0postgres\0\0`;
          const buf = new Uint8Array(8 + payload.length);
          const dv = new DataView(buf.buffer);
          dv.setInt32(0, buf.length); dv.setInt32(4, 196608);
          for (let i = 0; i < payload.length; i++) buf[8 + i] = payload.charCodeAt(i);
          return buf;
        };
        const tryEndpoint = async (host, port) => {
          const t0 = Date.now();
          try {
            const sock = connect({ hostname: host, port }, { secureTransport: 'starttls', allowHalfOpen: false });
            await sock.opened;
            let w = sock.writable.getWriter();
            await w.write(new Uint8Array([0, 0, 0, 8, 0x04, 0xd2, 0x16, 0x2f]));
            let rd = sock.readable.getReader();
            await rd.read();                 // 'S'
            w.releaseLock(); rd.releaseLock();
            const tls = sock.startTls({ expectedServerHostname: host });
            await Promise.race([tls.opened, new Promise((_, r) => setTimeout(() => r(new Error('tls-open-timeout')), 6000))]);
            const w2 = tls.writable.getWriter();
            await w2.write(startup());
            const rd2 = tls.readable.getReader();
            const reads = [];
            for (let k = 0; k < 2; k++) {
              const res = await Promise.race([rd2.read(), new Promise((rr) => setTimeout(() => rr({ timeout: true }), 4000))]);
              if (res.timeout) { reads.push('TIMEOUT'); break; }
              if (res.done) { reads.push('CLOSED'); break; }
              const v = res.value || new Uint8Array();
              reads.push(`type=${v.length ? String.fromCharCode(v[0]) : '?'} len=${v.length}`);
            }
            try { await tls.close(); } catch {}
            return { host, port, ok: true, ms: Date.now() - t0, reads };
          } catch (err) {
            return { host, port, ok: false, ms: Date.now() - t0, err: String(err?.message || err) };
          }
        };
        const results = [];
        for (const host of ['aws-1-eu-west-1.pooler.supabase.com', 'aws-0-eu-west-1.pooler.supabase.com'])
          for (const port of [6543, 5432]) results.push(await tryEndpoint(host, port));
        return new Response(JSON.stringify({ probe: 'tls', user, results }, null, 2), { headers: { 'content-type': 'application/json' } });
      }
      if (probe === 'regions') {
        const { connect } = await import('cloudflare:sockets');
        const user = (process.env.DATABASE_URL.match(/\/\/([^:]+):/) || [])[1] || '';
        const startup = () => {
          const payload = `user\0${user}\0database\0postgres\0\0`;
          const buf = new Uint8Array(8 + payload.length);
          const dv = new DataView(buf.buffer);
          dv.setInt32(0, buf.length); dv.setInt32(4, 196608);
          for (let i = 0; i < payload.length; i++) buf[8 + i] = payload.charCodeAt(i);
          return buf;
        };
        const test = async (host) => {
          try {
            const sock = connect({ hostname: host, port: 5432 }, { secureTransport: 'starttls', allowHalfOpen: false });
            await Promise.race([sock.opened, new Promise((_, r) => setTimeout(() => r(new Error('to')), 4000))]);
            const w = sock.writable.getWriter(); await w.write(new Uint8Array([0,0,0,8,0x04,0xd2,0x16,0x2f]));
            const rd = sock.readable.getReader(); await rd.read(); w.releaseLock(); rd.releaseLock();
            const tls = sock.startTls({ expectedServerHostname: host });
            await Promise.race([tls.opened, new Promise((_, r) => setTimeout(() => r(new Error('to')), 4000))]);
            const w2 = tls.writable.getWriter(); await w2.write(startup());
            const rd2 = tls.readable.getReader();
            const res = await Promise.race([rd2.read(), new Promise((rr) => setTimeout(() => rr({ timeout: true }), 4000))]);
            try { await tls.close(); } catch {}
            if (res.timeout) return 'TIMEOUT';
            if (res.done) return 'CLOSED';
            const v = res.value || new Uint8Array();
            return `GOT type=${v.length ? String.fromCharCode(v[0]) : '?'}`;
          } catch (e) { return 'ERR ' + String(e?.message || e).slice(0, 40); }
        };
        const regions = ['us-east-1','us-east-2','us-west-1','us-west-2','eu-west-1','eu-west-2','eu-west-3','eu-central-1','eu-central-2','eu-north-1','ap-southeast-1','ap-southeast-2','ap-south-1','ap-northeast-1','ap-northeast-2','sa-east-1','ca-central-1'];
        const only = new URL(request.url).searchParams.get('prefix') || '';   // e.g. aws-0 or aws-1 to halve the scan
        const all = {};
        for (const r of regions) {
          for (const p of ['aws-0', 'aws-1']) {
            if (only && p !== only) continue;
            const host = `${p}-${r}.pooler.supabase.com`;
            all[host] = await test(host);      // sequential: Workers caps concurrent TCP connections
          }
        }
        const found = Object.fromEntries(Object.entries(all).filter(([, v]) => !/CLOSED|ERR|TIMEOUT/.test(v)));
        return new Response(JSON.stringify({ probe: 'regions', user, found, all }, null, 2), { headers: { 'content-type': 'application/json' } });
      }
      if (probe === 'net') {
        let https = 'n/a';
        try { const r = await fetch(process.env.SUPABASE_URL + '/rest/v1/', { headers: { apikey: process.env.SUPABASE_SECRET_KEY || '' } }); https = 'HTTP ' + r.status; } catch (e) { https = 'ERR ' + String(e?.message || e); }
        return new Response(JSON.stringify({ probe: 'net', report, httpsOutbound: https }, null, 2), { headers: { 'content-type': 'application/json' } });
      }
      const pg = (await import('pg')).default;
      const base = process.env.DATABASE_URL;                 // postgresql://user:pass@HOST:PORT/db
      const m = /^(\w+):\/\/([^:]+):([^@]+)@([^:/]+):(\d+)\/(.+)$/.exec(base) || [];
      const [, , user, pass, origHost, , dbname] = m;
      const hosts = ['aws-1-eu-west-1.pooler.supabase.com', 'aws-0-eu-west-1.pooler.supabase.com'];
      const ports = ['6543', '5432'];
      const out = [];
      for (const host of hosts) for (const port of ports) {
        const cfg = { host, port: Number(port), user, password: pass, database: dbname, ssl: { rejectUnauthorized: false }, connectionTimeoutMillis: 6000, query_timeout: 6000 };
        const client = new pg.Client(cfg);
        const t0 = Date.now();
        try {
          await Promise.race([client.connect(), new Promise((_, rej) => setTimeout(() => rej(new Error('timeout 7s')), 7000))]);
          const r = await client.query('select 1 as ok');
          out.push({ host, port, ok: true, ms: Date.now() - t0, rows: r.rows });
          try { await client.end(); } catch {}
          break;
        } catch (err) {
          out.push({ host, port, ok: false, ms: Date.now() - t0, name: err?.name, message: String(err?.message).slice(0, 160), code: err?.code });
          try { await client.end(); } catch {}
        }
      }
      return new Response(JSON.stringify({ user: user || null, db: dbname || null, origHost: origHost || null, results: out }, null, 2), { headers: { 'content-type': 'application/json' } });
    }
    let handler;
    try {
      handler = await boot(env);
    } catch (err) {
      console.error('[worker boot]', err && err.stack ? err.stack : err);
      return new Response(JSON.stringify({ error: { code: 'SERVER_ERROR', message: 'The service is starting up. Please try again shortly.', debug: String(err && err.stack ? err.stack : err).slice(0,1400) } }), { status: 503, headers: { 'content-type': 'application/json; charset=utf-8' } });
    }

    // Let the app's keepAlive() hook extend the request for background work (e.g. Paystack/Moolre polling).
    globalThis[Symbol.for('@vercel/request-context')] = { get: () => ({ waitUntil: (p) => ctx.waitUntil(p) }) };

    const bodyBuffer = ['GET', 'HEAD'].includes(request.method) ? Buffer.alloc(0) : Buffer.from(await request.arrayBuffer());
    return await new Promise((resolve) => {
      const res = makeNodeRes(resolve);
      const req = toNodeReq(request, bodyBuffer);
      Promise.resolve().then(() => handler(req, res)).catch((err) => {
        console.error('[worker api]', err && err.stack ? err.stack : err);
        if (!res.writableEnded) {
          resolve(new Response(JSON.stringify({ error: { code: 'SERVER_ERROR', message: 'Something went wrong on our side. Please try again.' } }), { status: 500, headers: { 'content-type': 'application/json; charset=utf-8' } }));
        }
      });
    });
  },

  // Daily maintenance: releases expired holds and completes finished stays (replaces the Vercel cron).
  async scheduled(event, env, ctx) {
    const run = (async () => {
      await boot(env);
      const { initDb } = await import('../backend/src/db/index.js');
      const { runMaintenance } = await import('../backend/src/services/jobs.js');
      await initDb();
      await runMaintenance();
      console.log('[worker maintenance] done');
    })();
    ctx.waitUntil(run);
    await run;
  },
};
