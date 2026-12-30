import { DatabaseSync } from 'node:sqlite';
import { mkdirSync } from 'node:fs';
import path from 'node:path';
import * as seed from './seed.js';

export const ROOT = path.resolve(import.meta.dirname, '..');
export const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
export const UPLOAD_DIR = path.join(DATA_DIR, 'uploads');
/** True on hosts without a lasting disk, such as Vercel. The database below is then a copy in memory; see store.js. */
export const REMOTE = Boolean(process.env.TURSO_DATABASE_URL);
if (!REMOTE) mkdirSync(UPLOAD_DIR, { recursive: true });

export const db = new DatabaseSync(REMOTE ? ':memory:' : path.join(DATA_DIR, 'salon.db'));
db.exec('PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 4000;');
export const TABLES = ['settings', 'hours', 'closures', 'categories', 'services', 'customers', 'bookings', 'requests', 'messages', 'gallery', 'reviews', 'faqs', 'sessions'];
export const SCHEMA = `
CREATE TABLE IF NOT EXISTS settings (key TEXT PRIMARY KEY, value TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS hours (
  weekday INTEGER PRIMARY KEY, is_open INTEGER NOT NULL, open_min INTEGER NOT NULL,
  close_min INTEGER NOT NULL, breaks TEXT NOT NULL DEFAULT '[]');
CREATE TABLE IF NOT EXISTS closures (
  id INTEGER PRIMARY KEY, start_date TEXT NOT NULL, end_date TEXT NOT NULL,
  start_min INTEGER, end_min INTEGER, reason TEXT NOT NULL DEFAULT '');
CREATE TABLE IF NOT EXISTS categories (id INTEGER PRIMARY KEY, name TEXT NOT NULL UNIQUE, position INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS services (
  id INTEGER PRIMARY KEY, category_id INTEGER NOT NULL REFERENCES categories(id), name TEXT NOT NULL,
  description TEXT NOT NULL, duration INTEGER NOT NULL, price INTEGER NOT NULL, photo TEXT NOT NULL DEFAULT '',
  popular INTEGER NOT NULL DEFAULT 0, available INTEGER NOT NULL DEFAULT 1, archived INTEGER NOT NULL DEFAULT 0);
CREATE TABLE IF NOT EXISTS customers (
  id INTEGER PRIMARY KEY, name TEXT NOT NULL, phone TEXT UNIQUE, email TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS bookings (
  id INTEGER PRIMARY KEY, reference TEXT NOT NULL UNIQUE, token TEXT NOT NULL UNIQUE,
  customer_id INTEGER NOT NULL REFERENCES customers(id), service_id INTEGER NOT NULL REFERENCES services(id),
  service_name TEXT NOT NULL, price INTEGER NOT NULL, duration INTEGER NOT NULL,
  name TEXT NOT NULL, date TEXT NOT NULL, start_min INTEGER NOT NULL, end_min INTEGER NOT NULL,
  status TEXT NOT NULL CHECK (status IN ('pending','confirmed','completed','cancelled')),
  source TEXT NOT NULL CHECK (source IN ('online','walk-in')), notes TEXT NOT NULL DEFAULT '',
  created_at INTEGER NOT NULL, scheduled_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS bookings_date ON bookings(date, status);
CREATE TABLE IF NOT EXISTS requests (
  id INTEGER PRIMARY KEY, booking_id INTEGER NOT NULL REFERENCES bookings(id),
  type TEXT NOT NULL CHECK (type IN ('cancel','reschedule')), date TEXT, start_min INTEGER,
  note TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'open', created_at INTEGER NOT NULL);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_request ON requests(booking_id) WHERE status = 'open';
CREATE TABLE IF NOT EXISTS messages (
  id INTEGER PRIMARY KEY, booking_id INTEGER REFERENCES bookings(id), kind TEXT NOT NULL,
  audience TEXT NOT NULL, phone TEXT NOT NULL, body TEXT NOT NULL, vars TEXT NOT NULL,
  status TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0, next_at INTEGER NOT NULL DEFAULT 0,
  error TEXT NOT NULL DEFAULT '', dedupe TEXT UNIQUE, created_at INTEGER NOT NULL, sent_at INTEGER);
CREATE TABLE IF NOT EXISTS gallery (
  id INTEGER PRIMARY KEY, photo TEXT NOT NULL, category TEXT NOT NULL, caption TEXT NOT NULL, position INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS reviews (
  id INTEGER PRIMARY KEY, booking_id INTEGER UNIQUE REFERENCES bookings(id), name TEXT NOT NULL,
  rating INTEGER NOT NULL, body TEXT NOT NULL, service TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL CHECK (status IN ('sample','waiting','published','hidden')), created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS faqs (id INTEGER PRIMARY KEY, question TEXT NOT NULL, answer TEXT NOT NULL, position INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS sessions (token_hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL);
`;
db.exec(SCHEMA);

const stmts = new Map();
const prep = (sql) => {
  if (!stmts.has(sql)) stmts.set(sql, db.prepare(sql));
  return stmts.get(sql);
};
export const all = (sql, ...a) => prep(sql).all(...a);
export const get = (sql, ...a) => prep(sql).get(...a);
let journal = null;
export const run = (sql, ...a) => { const r = prep(sql).run(...a); journal?.push([sql, a]); return r; };

let depth = 0;
/** One unit of work whose writes are also listed, so store.js can repeat them on the online database before they count. */
export function record() { db.exec('BEGIN'); depth = 1; journal = []; }
export const recorded = () => journal;
export function finish(keep) { try { db.exec(keep ? 'COMMIT' : 'ROLLBACK'); } finally { depth = 0; journal = null; } }
export function tx(fn) {
  if (depth) return fn();
  db.exec('BEGIN IMMEDIATE');
  depth = 1;
  try {
    const out = fn();
    db.exec('COMMIT');
    return out;
  } catch (e) {
    db.exec('ROLLBACK');
    throw e;
  } finally { depth = 0; }
}

export function getSettings() {
  const out = { ...seed.settings };
  for (const r of all('SELECT key, value FROM settings')) if (r.key in seed.settings) out[r.key] = JSON.parse(r.value);
  return out;
}
export const getPrivate = (key) => {
  const r = get('SELECT value FROM settings WHERE key = ?', `_${key}`);
  return r && JSON.parse(r.value);
};
export const putSetting = (key, value) =>
  run('INSERT INTO settings VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', key, JSON.stringify(value));

export function seedAll() {
  if (getPrivate('seeded')) return;
  tx(() => {
    const now = Date.now();
    seed.hours.forEach(([o, a, b], i) => run('INSERT INTO hours (weekday, is_open, open_min, close_min) VALUES (?,?,?,?)', i, o, a, b));
    seed.categories.forEach((c, i) => run('INSERT INTO categories VALUES (?,?,?)', i + 1, c, i));
    for (const [c, n, d, m, p, ph, pop] of seed.services) {
      run('INSERT INTO services (category_id, name, description, duration, price, photo, popular) VALUES (?,?,?,?,?,?,?)', c + 1, n, d, m, p, seed.photo(ph), pop);
    }
    seed.gallery.forEach(([p, c, t], i) => run('INSERT INTO gallery (photo, category, caption, position) VALUES (?,?,?,?)', seed.photo(p), c, t, i));
    for (const [n, r, b, s] of seed.sampleReviews) run("INSERT INTO reviews (name, rating, body, service, status, created_at) VALUES (?,?,?,?,'sample',?)", n, r, b, s, now);
    seed.faqs.forEach(([q, a], i) => run('INSERT INTO faqs (question, answer, position) VALUES (?,?,?)', q, a, i));
    putSetting('_seeded', true);
  });
}
if (!REMOTE) seedAll();
