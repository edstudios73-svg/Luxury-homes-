// Creates (or promotes) an administrator account.
// Usage: npm run create-admin -- --email you@company.com --name "Full Name"
// The password is read from the ADMIN_PASSWORD environment variable or prompted for.
import readline from 'node:readline';
import { closeDb, initDb, one, run } from '../src/db/index.js';
import { hashPassword } from '../src/lib/security.js';

const args = Object.fromEntries(process.argv.slice(2).reduce((acc, a, i, arr) => (a.startsWith('--') ? [...acc, [a.slice(2), arr[i + 1]]] : acc), []));
if (!args.email || !args.name) {
  console.error('Usage: npm run create-admin -- --email you@company.com --name "Full Name"');
  process.exit(1);
}

async function askPassword() {
  if (process.env.ADMIN_PASSWORD) return process.env.ADMIN_PASSWORD;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  return new Promise((resolve) => rl.question('Password (min 10 chars, letters and numbers): ', (a) => { rl.close(); resolve(a); }));
}

await initDb();
const password = await askPassword();
if (password.length < 10 || !/[A-Za-z]/.test(password) || !/\d/.test(password)) {
  console.error('Password must be at least 10 characters and include letters and numbers.');
  process.exit(1);
}
const email = args.email.toLowerCase();
const hash = await hashPassword(password);
if (await one('SELECT id FROM users WHERE email = :email', { email })) {
  await run("UPDATE users SET role = 'admin', status = 'active', password_hash = :hash, full_name = :name, email_verified_at = COALESCE(email_verified_at, now()) WHERE email = :email", { email, hash, name: args.name });
  console.log(`Updated ${email} to administrator.`);
} else {
  await run("INSERT INTO users (email, password_hash, full_name, role, email_verified_at) VALUES (:email, :hash, :name, 'admin', now())", { email, hash, name: args.name });
  console.log(`Created administrator ${email}.`);
}
await closeDb();
