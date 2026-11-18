// Creates a consistent online backup of the SQLite database and prunes old copies.
// Schedule it (e.g. cron: 0 2 * * * cd /srv/luxury-homes/backend && npm run backup) and copy
// BACKUP_DIR off the server. Keeps the newest 30 backups.
import fs from 'node:fs';
import path from 'node:path';
import { backup } from 'node:sqlite';
import { config } from '../src/config.js';
import { getDb } from '../src/db/index.js';

fs.mkdirSync(config.backupDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const target = path.join(config.backupDir, `aurelia-residence-${stamp}.db`);
await backup(getDb(), target);
console.log(`Backup written to ${target}`);

const files = fs.readdirSync(config.backupDir).filter((f) => f.startsWith('aurelia-residence-') && f.endsWith('.db')).sort();
for (const old of files.slice(0, Math.max(0, files.length - 30))) fs.rmSync(path.join(config.backupDir, old));
