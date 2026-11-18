// Seeds (or with --remove, removes) the clearly labelled demonstration residences.
//   npm run seed:demo          npm run seed:demo:remove
import { closeDb, initDb } from '../src/db/index.js';
import { removeDemo, seedDemo } from '../src/db/demo.js';

await initDb();
if (process.argv.includes('--remove')) {
  const n = await removeDemo();
  console.log(`Removed ${n} demo properties (any with booking history were archived instead).`);
} else {
  const n = await seedDemo();
  console.log(`Created ${n} demo properties (flagged is_demo). Remove with: npm run seed:demo:remove`);
}
await closeDb();
