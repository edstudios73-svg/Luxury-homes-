// Vercel serverless entry point. Every /api/* request is routed here (see vercel.json) and handled by
// the same API code the standalone server uses. Migrations run once per cold start; maintenance
// (releasing expired holds, completing finished stays) runs from the daily cron and opportunistically
// at most once a minute per instance.
import { config } from '../backend/src/config.js';
import { initDb } from '../backend/src/db/index.js';
import { sendJson } from '../backend/src/lib/http.js';
import { safeEqual } from '../backend/src/lib/security.js';
import { handleApi } from '../backend/src/server.js';
import { runMaintenance } from '../backend/src/services/jobs.js';

let ready;
let lastMaintenance = 0;

function ensureReady() {
  if (!config.databaseUrl) return Promise.resolve();
  ready ??= initDb().catch((err) => {
    ready = undefined; // retry on the next request
    throw err;
  });
  return ready;
}

export default async function handler(req, res) {
  const url = new URL(req.url, 'http://localhost');
  try {
    await ensureReady();
  } catch (err) {
    console.error('[api] database initialisation failed:', err.message);
    return sendJson(res, 503, { error: { code: 'DATABASE_UNAVAILABLE', message: 'The booking service is temporarily unavailable. Please try again shortly.' } });
  }

  // Vercel Cron: GET /api/cron/maintenance with Authorization: Bearer $CRON_SECRET
  if (url.pathname === '/api/cron/maintenance') {
    const auth = req.headers.authorization || '';
    if (!process.env.CRON_SECRET || !safeEqual(auth, `Bearer ${process.env.CRON_SECRET}`)) {
      return sendJson(res, 401, { error: { code: 'UNAUTHORIZED', message: 'Unauthorized.' } });
    }
    await runMaintenance();
    return sendJson(res, 200, { ok: true });
  }

  if (config.databaseUrl && Date.now() - lastMaintenance > 60_000) {
    lastMaintenance = Date.now();
    runMaintenance().catch((err) => console.error('[jobs]', err.message));
  }
  return handleApi(req, res, url);
}
