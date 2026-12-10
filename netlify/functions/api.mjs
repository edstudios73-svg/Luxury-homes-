// Netlify Functions entry point for the API and the server-rendered pages.
//
// Netlify gives us a Web `Request` and expects a `Response`, but the whole app is written against
// Node's `(req, res)` HTTP objects (see api/index.js and backend/src/server.js). Rather than rewrite
// the app, this adapter builds a minimal Node-style `req`/`res` pair, hands it to the exact same
// handler Vercel used, and turns what the handler writes back into a `Response`.
//
// Routing is declared in `config.path` below; everything else is served statically from `public/`.
import { Readable } from 'node:stream';
import handler from '../../api/index.js';

/** A minimal stand-in for Node's IncomingMessage, backed by the request body buffer. */
function toNodeReq(request, context, bodyBuffer) {
  const url = new URL(request.url);
  const headers = {};
  for (const [key, value] of request.headers) headers[key.toLowerCase()] = value;
  if (bodyBuffer.length) headers['content-length'] = String(bodyBuffer.length);

  // Real client IP: Netlify sets x-nf-client-connection-ip; config.trustProxy also reads x-forwarded-for.
  const ip = (context && context.ip)
    || headers['x-nf-client-connection-ip']
    || (headers['x-forwarded-for'] || '').split(',')[0].trim()
    || 'unknown';

  const req = Readable.from(bodyBuffer.length ? [bodyBuffer] : []);
  req.method = request.method;
  req.url = url.pathname + url.search;
  req.headers = headers;
  req.socket = { remoteAddress: ip };
  return req;
}

/** A minimal stand-in for Node's ServerResponse that resolves a Web `Response` when `end()` is called. */
function makeNodeRes(resolve) {
  const chunks = [];
  const names = {};   // lower-cased header name -> original casing
  const values = {};  // lower-cased header name -> value (string or array for Set-Cookie)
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

  const res = {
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
  return res;
}

export default async function netlifyApi(request, context) {
  const bodyBuffer = ['GET', 'HEAD'].includes(request.method)
    ? Buffer.alloc(0)
    : Buffer.from(await request.arrayBuffer());

  return await new Promise((resolve) => {
    const res = makeNodeRes(resolve);
    const req = toNodeReq(request, context, bodyBuffer);
    Promise.resolve()
      .then(() => handler(req, res))
      .catch((err) => {
        console.error('[netlify api]', err && err.stack ? err.stack : err);
        if (!res.writableEnded) {
          resolve(new Response(
            JSON.stringify({ error: { code: 'SERVER_ERROR', message: 'Something went wrong on our side. Please try again.' } }),
            { status: 500, headers: { 'content-type': 'application/json; charset=utf-8' } },
          ));
        }
      });
  });
}

// Only these paths hit the function; all other paths are served from the static `public/` folder.
export const config = {
  path: ['/api/*', '/residences', '/residences/', '/properties/*'],
};
