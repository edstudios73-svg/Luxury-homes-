// Writes a compressed logical backup of the database with pg_dump and keeps the newest 30.
// Supabase also takes automatic daily backups (Project Settings → Database → Backups);
// this script gives you an additional copy you control. Requires the PostgreSQL client tools.
//   cron: 0 2 * * * cd /srv/aurelia/backend && npm run backup
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { config } from '../src/config.js';

fs.mkdirSync(config.backupDir, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-');
const target = path.join(config.backupDir, `aurelia-residence-${stamp}.dump`);
execFileSync('pg_dump', ['--format=custom', '--no-owner', '--schema=public', `--file=${target}`, config.databaseUrl], { stdio: 'inherit' });
console.log(`Backup written to ${target}`);

const files = fs.readdirSync(config.backupDir).filter((f) => f.startsWith('aurelia-residence-') && f.endsWith('.dump')).sort();
for (const old of files.slice(0, Math.max(0, files.length - 30))) fs.rmSync(path.join(config.backupDir, old));
