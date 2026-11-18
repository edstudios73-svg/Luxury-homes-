// Background maintenance: release unpaid holds, complete finished stays, prune sessions/tokens.
import { run } from '../db/index.js';
import { completeFinishedStays, expireUnpaidHolds } from './bookings.js';
import { reconcileProcessingPayments } from './payments.js';

let running = false;

export async function runMaintenance() {
  if (running) return;
  running = true;
  try {
    await reconcileProcessingPayments();
    const expired = expireUnpaidHolds();
    const completed = completeFinishedStays();
    run("DELETE FROM sessions WHERE expires_at <= datetime('now')");
    run("DELETE FROM auth_tokens WHERE expires_at <= datetime('now', '-7 days')");
    if (expired.length || completed.length) {
      console.log(`[jobs] expired ${expired.length} unpaid reservation(s), completed ${completed.length} stay(s)`);
    }
  } catch (err) {
    console.error('[jobs] maintenance failed', err);
  } finally {
    running = false;
  }
}

export function startJobs(intervalMs = 60_000) {
  runMaintenance();
  return setInterval(runMaintenance, intervalMs).unref();
}
