// Scheduled function: the Netlify equivalent of the Vercel cron that ran /api/cron/maintenance.
// Releases expired holds and completes finished stays once a day. Runs on Netlify's schedule, so no
// CRON_SECRET round-trip is needed.
import { config as appConfig } from '../../backend/src/config.js';
import { initDb } from '../../backend/src/db/index.js';
import { runMaintenance } from '../../backend/src/services/jobs.js';

export default async function scheduledMaintenance() {
  if (!appConfig.databaseUrl) {
    console.warn('[maintenance] DATABASE_URL not set; skipping.');
    return;
  }
  await initDb();
  await runMaintenance();
  console.log('[maintenance] done.');
}

export const config = { schedule: '17 3 * * *' };
