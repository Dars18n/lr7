// Resets the owner password: npm run set-password
import { createInterface } from 'node:readline/promises';
import { existsSync } from 'node:fs';
if (existsSync('.env')) process.loadEnvFile('.env');
const { setPassword } = await import('../server/auth.js');
const { unit } = await import('../server/store.js');
const rl = createInterface({ input: process.stdin, output: process.stdout });
const pw = await rl.question('New owner password (at least 10 characters): ');
rl.close();
try { await unit(() => setPassword(pw)); console.log('Password saved. Anyone signed in has been signed out.'); } catch (e) { console.error(e.message); process.exitCode = 1; }
