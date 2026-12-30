// A small stand-in for the online database. It speaks Turso's HTTP protocol to the real client, on top of local SQLite.
import http from 'node:http';
import { DatabaseSync } from 'node:sqlite';

const decode = (v) => ({ null: () => null, integer: () => BigInt(v.value), float: () => v.value, text: () => v.value, blob: () => Buffer.from(v.base64, 'base64') })[v.type]();
const encode = (v) => (v === null ? { type: 'null' } : typeof v === 'bigint' ? { type: 'integer', value: String(v) } : typeof v === 'number' ? { type: 'float', value: v }
  : typeof v === 'string' ? { type: 'text', value: v } : { type: 'blob', base64: Buffer.from(v).toString('base64') });

export async function fakeTurso() {
  const db = new DatabaseSync(':memory:'); db.exec('PRAGMA foreign_keys = ON');
  const state = { db, loseNextWrite: false, down: false, writes: 0, refused: 0 };
  const texts = new Map();
  const exec = (stmt) => {
    const q = db.prepare(stmt.sql ?? texts.get(stmt.sql_id)); q.setReadBigInts(true); q.setReturnArrays(true);
    const cols = q.columns(); const before = db.prepare('SELECT total_changes() AS n').get().n;
    const args = (stmt.args || []).map(decode); let rows = [];
    if (cols.length) rows = q.all(...args); else q.run(...args);
    return { cols: cols.map((c) => ({ name: c.name, decltype: c.type })), rows: rows.map((r) => r.map(encode)), affected_row_count: db.prepare('SELECT total_changes() AS n').get().n - before, last_insert_rowid: null };
  };
  const batch = ({ steps }) => {
    const out = steps.map(() => null); const err = steps.map(() => null);
    const met = (c) => !c || { ok: () => out[c.step] !== null, error: () => err[c.step] !== null, not: () => !met(c.cond), and: () => c.conds.every(met), or: () => c.conds.some(met), is_autocommit: () => !db.isTransaction }[c.type]();
    steps.forEach((s, i) => { if (!met(s.condition)) return; try { out[i] = exec(s.stmt); } catch (e) { err[i] = { message: e.message, code: 'SQLITE_ERROR' }; } });
    if (db.isTransaction) db.exec('ROLLBACK');
    return { step_results: out, step_errors: err };
  };
  const server = http.createServer(async (req, res) => {
    let body = ''; for await (const c of req) body += c;
    if (state.down) { res.destroy(); return; }
    if (req.headers.authorization !== 'Bearer test-token') { res.writeHead(401).end(); return; }
    if (req.method === 'GET') { res.writeHead(req.url === '/v2' ? 200 : 404).end(); return; }
    let write = false; texts.clear();
    const results = JSON.parse(body).requests.map((r) => {
      try {
        if (r.type === 'execute') return { type: 'ok', response: { type: 'execute', result: exec(r.stmt) } };
        if (r.type === 'batch') {
          const result = batch(r.batch);
          if (/UPDATE store_version/.test(body)) { write = true; if (result.step_errors.some(Boolean)) state.refused++; else state.writes++; }
          return { type: 'ok', response: { type: 'batch', result } };
        }
        if (r.type === 'store_sql') { texts.set(r.sql_id, r.sql); return { type: 'ok', response: { type: 'store_sql' } }; }
        if (r.type === 'close_sql') return { type: 'ok', response: { type: 'close_sql' } };
        if (r.type === 'close') return { type: 'ok', response: { type: 'close' } };
        throw new Error(`Not supported by the stand-in: ${r.type}`);
      } catch (e) { return { type: 'error', error: { message: e.message, code: 'SQLITE_ERROR' } }; }
    });
    // Saved, but the answer never arrives.
    if (write && state.loseNextWrite) { state.loseNextWrite = false; res.destroy(); return; }
    res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ baton: null, base_url: null, results }));
  });
  await new Promise((r) => { server.listen(0, '127.0.0.1', r); });
  return Object.assign(state, { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } });
}
