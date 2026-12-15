// Background maintenance: release unpaid holds, complete finished stays, prune sessions/tokens.
import { run } from '../db/index.js';
import { completeFinishedStays, expireUnpaidHolds } from './bookings.js';
import { reconcileProcessingPayments } from './payments.js';
import { checkPayouts } from './payouts.js';

let running = false;

export async function runMaintenance() {
  if (running) return;
  running = true;
  try {
    await reconcileProcessingPayments();
    await checkPayouts();
    const expired = await expireUnpaidHolds();
    const completed = await completeFinishedStays();
    await run("DELETE FROM sessions WHERE expires_at <= now()");
    await run("DELETE FROM auth_tokens WHERE expires_at <= (now() - interval '7 days')");
    if (expired.length || completed.length) {
      console.log(`[jobs] expired ${expired.length} unpaid reservation(s), completed ${completed.length} stay(s)`);
    }
  } catch (err) {
    console.error('[jobs] maintenance failed', err);
  } finally {
    running = false;
  }
}

export async function startJobs(intervalMs = 60_000) {
  await runMaintenance();
  const t = setInterval(runMaintenance, intervalMs);
  if (t && typeof t.unref === 'function') t.unref();
  return t;
}
