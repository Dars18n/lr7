// The site as it runs on Vercel: several servers with no disk of their own, sharing one online database.
import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { fakeTurso } from './fake-turso.js';

const A = 3981; const B = 3982; let turso; let twilio; const kids = {}; const sent = []; let cookie = '';
const env = { ...process.env, LR7_NO_ENV_FILE: '1', VERCEL: '1', SETUP_CODE: 'Test Setup 42', CRON_SECRET: 'cron-test-secret', RATE_LIMIT_FACTOR: '5', VERCEL_PROJECT_PRODUCTION_URL: 'lr7.example' };
const api = async (port, p, method = 'GET', body, headers = {}) => {
  const r = await fetch(`http://127.0.0.1:${port}/api/${p}`, { method, headers: { 'x-lr7': '1', 'x-forwarded-for': '203.0.113.7', cookie, ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json(), headers: r.headers };
};
const until = async (fn) => { for (let i = 0; i < 100; i++) { try { const v = await fn(); if (v) return v; } catch { /* not ready */ } await new Promise((r) => { setTimeout(r, 100); }); } throw new Error('timed out'); };
const start = async (port, extra = {}) => {
  kids[port] = spawn(process.execPath, ['test/vercel-host.js'], { stdio: 'inherit', env: { ...env, TURSO_DATABASE_URL: turso.url, TURSO_AUTH_TOKEN: 'test-token', PORT: String(port), ...extra } });
  await until(async () => (await fetch(`http://127.0.0.1:${port}/`)).status);
};
const day = (n) => new Date(Date.now() + n * 864e5).toISOString().slice(0, 10);
const free = async (port) => {
  for (let n = 6; ; n++) { const { body } = await api(port, `slots?service=1&date=${day(n)}`); const s = body.slots.find((x) => x.free); if (s) return { date: day(n), start: s.start }; }
};
const guest = (slot, phone, name = 'Guest') => ({ service_id: 1, ...slot, name, phone });
const count = (sql, ...a) => turso.db.prepare(sql).get(...a).n;

before(async () => {
  turso = await fakeTurso();
  twilio = http.createServer(async (q, r) => { let b = ''; for await (const c of q) b += c; sent.push(new URLSearchParams(b)); r.writeHead(201).end('{}'); });
  await new Promise((r) => { twilio.listen(0, '127.0.0.1', r); });
  const p = { NOTIFY_PROVIDER: 'twilio-sms', TWILIO_ACCOUNT_SID: 'ACtest', TWILIO_AUTH_TOKEN: 'secret', TWILIO_FROM: '+12125550100', TWILIO_API_BASE: `http://127.0.0.1:${twilio.address().port}` };
  Object.assign(env, p);
  await Promise.all([start(A), start(B)]); // both meet an empty database at the same moment
});
after(() => { Object.values(kids).forEach((k) => k.kill()); turso.close(); twilio.close(); });

test('two servers starting together set the database up once', async () => {
  assert.equal(count('SELECT COUNT(*) AS n FROM hours'), 7);
  assert.equal(count('SELECT COUNT(DISTINCT name) AS n FROM services'), count('SELECT COUNT(*) AS n FROM services'));
  for (const p of ['', 'services', 'gallery', 'contact', 'book', 'manage', 'admin', 'robots.txt']) assert.equal((await fetch(`http://127.0.0.1:${A}/${p}`)).status, 200, p);
});
test('thirty people on two servers racing for one slot get exactly one booking', async () => {
  const slot = await free(A);
  const r = await Promise.all(Array.from({ length: 30 }, (_, i) => api(i % 2 ? A : B, 'bookings', 'POST', guest(slot, `21255502${10 + i}`), { 'x-forwarded-for': `203.0.113.${i + 10}` })));
  assert.deepEqual([201, 409].map((s) => r.filter((x) => x.status === s).length), [1, 29]);
  assert.equal(count("SELECT COUNT(*) AS n FROM bookings WHERE date = ? AND start_min = ? AND status <> 'cancelled'", slot.date, slot.start), 1);
  assert.ok(turso.refused > 0, 'the servers should have collided at least once, or this proves nothing');
});
test('people booking different slots at once all succeed, whichever server answers', async () => {
  const { body } = await api(A, `slots?service=1&date=${(await free(A)).date}`); const starts = body.slots.filter((x) => x.free).map((x) => x.start);
  const date = (await free(A)).date; const apart = starts.filter((s, i) => i % 2 === 0 && starts.every((t) => t === s || Math.abs(t - s) >= 30)).slice(0, 5); const refused = turso.refused;
  const r = await Promise.all(apart.map((s, i) => api(i % 2 ? A : B, 'bookings', 'POST', guest({ date, start: s }, `212555030${i}`), { 'x-forwarded-for': `198.51.100.${i}` })));
  assert.ok(apart.length >= 3); assert.deepEqual(r.map((x) => x.status), apart.map(() => 201)); assert.ok(turso.refused >= refused);
  assert.equal(new Set(r.map((x) => x.body.reference)).size, apart.length);
});
test('a booking made on one server is there on the other, and survives both restarting', async () => {
  const r = await api(A, 'bookings', 'POST', guest(await free(A), '2125550400', 'Mina')); assert.equal(r.status, 201);
  assert.equal((await api(B, `manage/${r.body.token}`)).body.reference, r.body.reference);
  kids[A].kill(); kids[B].kill(); await new Promise((d) => { setTimeout(d, 300); }); await Promise.all([start(A), start(B)]);
  assert.equal((await api(A, `manage/${r.body.token}`)).body.name, 'Mina');
});
test('a booking whose answer got lost is kept once and still confirmed', async () => {
  const n = count('SELECT COUNT(*) AS n FROM bookings'); turso.loseNextWrite = true;
  const r = await api(A, 'bookings', 'POST', guest(await free(A), '2125550401')); assert.equal(r.status, 201);
  assert.equal(count('SELECT COUNT(*) AS n FROM bookings'), n + 1); assert.equal((await api(B, `manage/${r.body.token}`)).status, 200);
});
test('if the database cannot be reached, no booking is promised, and it recovers by itself', async () => {
  const slot = await free(A); const n = count('SELECT COUNT(*) AS n FROM bookings'); turso.down = true;
  assert.equal((await api(A, 'bookings', 'POST', guest(slot, '2125550402'))).status, 500); turso.down = false;
  assert.equal(count('SELECT COUNT(*) AS n FROM bookings'), n); assert.equal((await api(A, 'bookings', 'POST', guest(slot, '2125550402'))).status, 201);
});
test('messages go out once each, with links to the real address', async () => {
  const r = await api(B, 'bookings', 'POST', guest(await free(B), '2125550403'));
  const m = await until(() => sent.find((x) => x.get('To') === '+12125550403')); assert.ok(m.get('Body').includes(`https://lr7.example/manage/${r.body.token}`));
  await Promise.all([A, B].map((p) => api(p, 'cron', 'GET', undefined, { authorization: 'Bearer cron-test-secret' })));
  assert.equal(sent.filter((x) => x.get('To') === '+12125550403').length, 1);
  await until(() => count("SELECT COUNT(*) AS n FROM messages WHERE phone = '+12125550403' AND status = 'sent'") === 1);
});
test('the scheduled job needs its secret', async () => {
  assert.equal((await api(A, 'cron')).status, 401); assert.equal((await api(A, 'cron', 'GET', undefined, { authorization: 'Bearer wrong' })).status, 401);
});
test('the owner signs in with the setup code, on every server, over https only', async () => {
  assert.equal((await api(A, 'admin/overview')).status, 401); assert.equal((await api(A, 'admin/session')).body.hosted, true);
  assert.equal((await api(A, 'admin/session', 'POST', { code: 'wrong', password: 'test-only-password' })).status, 403);
  const r = await api(A, 'admin/session', 'POST', { code: 'test setup 42\n', password: 'test-only-password' }); assert.equal(r.status, 200);
  assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Strict.*; Secure/); cookie = r.headers.get('set-cookie').split(';')[0];
  assert.equal((await api(B, 'admin/overview')).status, 200);
  assert.equal((await api(B, 'admin/session', 'POST', { code: 'Test Setup 42', password: 'someone-elses-pw' })).status, 403);
});
test('photos are kept online and shown by every server', async () => {
  const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.from([...Array(256).keys()])]);
  const up = await fetch(`http://127.0.0.1:${A}/api/admin/upload`, { method: 'POST', headers: { 'x-lr7': '1', cookie }, body: png }); assert.equal(up.status, 200);
  const got = await fetch(`http://127.0.0.1:${B}${(await up.json()).url}`); assert.equal(got.headers.get('content-type'), 'image/png'); assert.deepEqual(Buffer.from(await got.arrayBuffer()), png);
  assert.equal((await fetch(`http://127.0.0.1:${B}/uploads/nothing.png`)).status, 404);
});
test('password guessing is limited across servers together', async () => {
  const seen = []; for (let i = 0; i < 44; i++) seen.push((await api(i % 2 ? A : B, 'admin/session', 'POST', { password: 'guess' }, { 'x-forwarded-for': '192.0.2.9' })).status);
  assert.equal(seen.filter((s) => s === 403).length, 40); assert.equal(seen.at(-1), 429);
});
test('without a database it says so instead of losing bookings', async () => {
  await start(3983, { TURSO_DATABASE_URL: '' }); const r = await fetch('http://127.0.0.1:3983/book'); assert.equal(r.status, 503); assert.match(await r.text(), /Turso/);
});
