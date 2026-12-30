import { randomBytes, scryptSync, timingSafeEqual, createHash } from 'node:crypto';
import { writeFileSync, rmSync, existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { DATA_DIR, REMOTE, get, run, getPrivate, putSetting } from './db.js';

const CODE_FILE = path.join(DATA_DIR, 'setup-code.txt');
const LIFE = 14 * 864e5;
const sha = (s) => createHash('sha256').update(s).digest('hex');

export const hasPassword = () => Boolean(getPrivate('password'));
export function setPassword(pw) {
  if (typeof pw !== 'string' || pw.length < 10 || pw.length > 200) throw new Error('Use a password of at least 10 characters.');
  const salt = randomBytes(16).toString('hex');
  putSetting('_password', { salt, hash: scryptSync(pw, salt, 64).toString('hex') });
  run('DELETE FROM sessions');
  if (!REMOTE) rmSync(CODE_FILE, { force: true });
}
export function checkPassword(pw) {
  const p = getPrivate('password');
  if (!p || typeof pw !== 'string' || pw.length > 200) return false;
  return timingSafeEqual(scryptSync(pw, p.salt, 64), Buffer.from(p.hash, 'hex'));
}
/** Whoever sets the first password must be able to read this file on the salon's own computer, or the host's SETUP_CODE setting. */
export function setupCode() {
  if (hasPassword()) return null;
  if (REMOTE) return process.env.SETUP_CODE?.trim() || null;
  if (!existsSync(CODE_FILE)) writeFileSync(CODE_FILE, `${randomBytes(5).toString('hex')}\n`);
  return readFileSync(CODE_FILE, 'utf8').trim();
}
// Spaces, line breaks and capitals picked up while copying do not matter.
const tidyCode = (c) => c.replace(/\s+/g, '').toLowerCase();
export function checkSetupCode(code) {
  const real = setupCode();
  return Boolean(real) && typeof code === 'string' && timingSafeEqual(Buffer.from(sha(tidyCode(code))), Buffer.from(sha(tidyCode(real))));
}
export function startSession() {
  const token = randomBytes(32).toString('base64url');
  run('DELETE FROM sessions WHERE expires_at < ?', Date.now());
  run('INSERT INTO sessions VALUES (?, ?)', sha(token), Date.now() + LIFE);
  return token;
}
export const endSession = (t) => t && run('DELETE FROM sessions WHERE token_hash = ?', sha(t));
export const validSession = (t) => Boolean(t && get('SELECT 1 FROM sessions WHERE token_hash = ? AND expires_at > ?', sha(t), Date.now()));
export const SESSION_SECONDS = LIFE / 1000;
