// Resets the owner password: npm run set-password
import { createInterface } from 'node:readline/promises';
import { setPassword } from '../server/auth.js';
const rl = createInterface({ input: process.stdin, output: process.stdout });
const pw = await rl.question('New owner password (at least 10 characters): ');
rl.close();
try { setPassword(pw); console.log('Password saved. Anyone signed in has been signed out.'); } catch (e) { console.error(e.message); process.exitCode = 1; }
