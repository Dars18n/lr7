// Where the data lives.
//
// On a computer or an ordinary server, that is the SQLite file opened by db.js, and unit() simply runs its work.
//
// Vercel keeps no files between requests, so there the data lives in an online SQLite database (Turso) and db.js holds a
// copy in memory. Each unit of work checks that the copy is current, runs on it, then sends its writes online in one
// transaction that only succeeds if nobody else has written since. If somebody has, the copy is refreshed and the work
// runs again. Two people can therefore never take the same slot, even when different servers answer them.
import { createHash, randomUUID } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { REMOTE, SCHEMA, TABLES, UPLOAD_DIR, db, record, recorded, finish, seedAll } from './db.js';

const EXTRA = `
CREATE TABLE IF NOT EXISTS store_version (id INTEGER PRIMARY KEY, n INTEGER NOT NULL, op TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS store_photos (name TEXT PRIMARY KEY, data BLOB NOT NULL);
CREATE TABLE IF NOT EXISTS store_limits (key TEXT PRIMARY KEY, n INTEGER NOT NULL, until INTEGER NOT NULL);
INSERT OR IGNORE INTO store_version VALUES (1, 0, '')`;
const statements = (sql) => sql.split(/;\s*(?:\n|$)/).map((s) => s.trim()).filter(Boolean);
// The client sends plain numbers as decimals; whole numbers stay whole as BigInt.
const args = (list) => list.map((v) => (Number.isInteger(v) ? BigInt(v) : v));

let opening; let version = -1; let queue = Promise.resolve();

async function connect() {
  const { createClient } = await import('@libsql/client/web');
  const client = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });
  const { rows } = await client.execute("SELECT COUNT(*) AS n FROM sqlite_master WHERE name = 'store_version'");
  if (!rows[0].n) await client.batch(statements(SCHEMA + EXTRA), 'write');
  return client;
}
const remote = () => (opening ??= connect().catch((e) => { opening = undefined; throw e; }));
const stamp = async (client) => (await client.execute('SELECT n, op FROM store_version WHERE id = 1')).rows[0];

async function refresh(client) {
  if ((await stamp(client)).n === version) return;
  const [now, ...tables] = await client.batch(['SELECT n FROM store_version WHERE id = 1', ...TABLES.map((t) => `SELECT * FROM ${t}`)], 'read');
  version = -1;
  db.exec('PRAGMA foreign_keys = OFF; BEGIN');
  try {
    TABLES.forEach((t, i) => {
      db.exec(`DELETE FROM ${t}`);
      const cols = tables[i].columns;
      const add = db.prepare(`INSERT INTO ${t} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`);
      for (const r of tables[i].rows) add.run(...cols.map((c) => r[c]));
    });
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; } finally { db.exec('PRAGMA foreign_keys = ON'); }
  version = now.rows[0].n;
}

async function attempt(work) {
  const client = await remote();
  for (let tries = 1; ; tries++) {
    await refresh(client);
    record();
    let out; let writes;
    try { out = work(); writes = recorded(); } catch (e) { finish(false); throw e; }
    if (!writes.length) { finish(true); return out; }
    const op = randomUUID();
    let saved = false; let failure;
    try {
      // n may not be empty, so a version that has moved on makes the whole transaction fail.
      await client.batch([
        { sql: 'UPDATE store_version SET n = CASE WHEN n = ? THEN n + 1 END, op = ? WHERE id = 1', args: args([version, op]) },
        ...writes.map(([sql, a]) => ({ sql, args: args(a) })),
      ], 'write');
      saved = true;
    } catch (e) {
      failure = e;
      // The answer can be lost after the write went through, so look before trying again.
      try { saved = (await stamp(client)).op === op; } catch (e2) { finish(false); version = -1; throw e2; }
    }
    finish(saved);
    if (saved) { version += 1; return out; }
    const moved = (await stamp(client)).n !== version;
    version = -1;
    if (!moved || tries >= 12) throw failure;
    await new Promise((r) => { setTimeout(r, Math.random() * 40 * tries); });
  }
}

/** Runs work (which must not be async) against current data. When this resolves, its writes are safely stored. */
export function unit(work) {
  if (!REMOTE) return new Promise((r) => { r(work()); });
  const run = queue.then(async () => {
    await ready();
    return attempt(work);
  });
  queue = run.catch(() => {});
  return run;
}
let seeded;
const ready = () => (seeded ??= attempt(seedAll).catch((e) => { seeded = undefined; throw e; }));

export async function savePhoto(name, data) {
  if (!REMOTE) { writeFileSync(path.join(UPLOAD_DIR, name), data); return; }
  await (await remote()).execute({ sql: 'INSERT INTO store_photos VALUES (?, ?)', args: [name, data] });
}
/** Only for the online database; files on disk are served directly. */
export async function loadPhoto(name) {
  const { rows } = await (await remote()).execute({ sql: 'SELECT data FROM store_photos WHERE name = ?', args: [name] });
  return rows[0] ? Buffer.from(rows[0].data) : null;
}

/** Counts tries across every server, so opening more connections does not get round a limit. Addresses are stored hashed. */
export async function countTry(key, ms) {
  const now = Date.now();
  const { rows } = await (await remote()).execute({
    sql: `INSERT INTO store_limits VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET
      n = CASE WHEN until < ? THEN 1 ELSE n + 1 END, until = CASE WHEN until < ? THEN excluded.until ELSE until END RETURNING n`,
    args: [createHash('sha256').update(key).digest('hex'), ...args([now + ms, now, now])],
  });
  return rows[0].n;
}
export async function tidy() {
  if (REMOTE) await (await remote()).execute({ sql: 'DELETE FROM store_limits WHERE until < ?', args: args([Date.now()]) });
}
