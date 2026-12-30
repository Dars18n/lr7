import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import http from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = mkdtempSync(path.join(os.tmpdir(), 'lr7-http-')); const PORT = 3977; const base = `http://127.0.0.1:${PORT}`;
let child; let fake; let cookie = ''; const sent = []; let failNext = false;
const api = async (p, method = 'GET', body, headers = {}) => {
  const r = await fetch(`${base}/api/${p}`, { method, headers: { 'x-lr7': '1', cookie, ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body && JSON.stringify(body) });
  return { status: r.status, body: await r.json(), headers: r.headers };
};
const until = async (fn) => { for (let i = 0; i < 100; i++) { try { const v = await fn(); if (v) return v; } catch { /* not ready */ } await new Promise((r) => { setTimeout(r, 100); }); } throw new Error('timed out'); };

before(async () => {
  fake = http.createServer(async (q, r) => { let b = ''; for await (const c of q) b += c; if (failNext) { failNext = false; r.writeHead(400, { 'content-type': 'application/json' }).end('{"message":"Bad number"}'); return; } sent.push({ url: q.url, auth: q.headers.authorization, form: new URLSearchParams(b) }); r.writeHead(201).end('{}'); });
  await new Promise((r) => { fake.listen(0, '127.0.0.1', r); });
  child = spawn(process.execPath, ['server/index.js'], { stdio: 'inherit', env: { ...process.env, DATA_DIR: dir, PORT: String(PORT), LR7_NO_ENV_FILE: '1', RATE_LIMIT_FACTOR: '20', NOTIFY_PROVIDER: 'twilio-whatsapp', TWILIO_ACCOUNT_SID: 'ACtest', TWILIO_AUTH_TOKEN: 'secret', TWILIO_FROM: '+12125550100', TWILIO_API_BASE: `http://127.0.0.1:${fake.address().port}`, TEMPLATE_CONFIRMED: 'HX1' } });
  await until(async () => (await fetch(base)).ok);
});
after(() => { child.kill(); fake.close(); });

const firstFree = async (service = 1) => {
  const m = new Date(Date.now() + 5 * 864e5).toISOString().slice(0, 7); const { body } = await api(`availability?service=${service}&month=${m}`);
  const date = Object.keys(body.days).filter((d) => body.days[d] === 'open').at(-1); const { body: s } = await api(`slots?service=${service}&date=${date}`); return { date, start: s.slots.find((x) => x.free).start };
};

test('every page renders and unknown ones say so', async () => {
  for (const p of ['/', '/services', '/gallery', '/contact', '/book', '/manage', '/admin', '/css/site.css', '/js/book.js']) assert.equal((await fetch(base + p)).status, 200, p);
  assert.equal((await fetch(`${base}/nope`)).status, 404);
  for (const p of ['/css/..%2f..%2fdata%2fsalon.db', '/js/..%2f..%2fserver%2fauth.js', '/uploads/..%2fsetup-code.txt']) assert.equal((await fetch(base + p)).status, 404, p);
});
test('the dashboard is closed until the owner signs in', async () => {
  assert.equal((await api('admin/overview')).status, 401); assert.equal((await api('admin/bookings', 'POST', {})).status, 401);
  assert.equal((await api('admin/session', 'POST', { code: 'wrong', password: 'long-enough-pw' })).status, 403);
  const code = readFileSync(path.join(dir, 'setup-code.txt'), 'utf8').trim(); const r = await api('admin/session', 'POST', { code, password: 'test-only-password' }); assert.equal(r.status, 200);
  assert.match(r.headers.get('set-cookie'), /HttpOnly; SameSite=Strict/); cookie = r.headers.get('set-cookie').split(';')[0]; assert.equal((await api('admin/overview')).status, 200);
  assert.equal((await fetch(`${base}/api/admin/session`, { method: 'DELETE', headers: { cookie } })).status, 403);
});
test('ten people racing for one slot get exactly one booking', async () => {
  const slot = await firstFree(); const r = await Promise.all(Array.from({ length: 10 }, (_, i) => api('bookings', 'POST', { service_id: 1, ...slot, name: `Racer ${i}`, phone: `212555020${i}` })));
  assert.equal(r.filter((x) => x.status === 201).length, 1); assert.equal(r.filter((x) => x.status === 409).length, 9);
});
test('booking sends a templated WhatsApp message, and lookup needs both details', async () => {
  const slot = await firstFree(); const r = await api('bookings', 'POST', { service_id: 1, ...slot, name: 'Mina <b>', phone: '2125550300' });
  const m = await until(() => sent.find((x) => x.form.get('To') === 'whatsapp:+12125550300')); assert.equal(m.form.get('ContentSid'), 'HX1'); assert.equal(JSON.parse(m.form.get('ContentVariables'))[7], r.body.reference); assert.equal(m.form.get('From'), 'whatsapp:+12125550100');
  assert.equal((await api('lookup', 'POST', { reference: r.body.reference, phone: '2125550999' })).status, 404); const ok = await api('lookup', 'POST', { reference: r.body.reference.toLowerCase(), phone: '212-555-0300' }); assert.equal(ok.body.token, r.body.token);
  assert.equal((await api(`manage/${r.body.token}/review`, 'POST', { rating: 5, body: 'x', name: 'x' })).status, 409);
  const { body } = await api('admin/bookings?q=Mina'); await api(`admin/bookings/${body.bookings[0].id}/status`, 'POST', { status: 'completed' });
  assert.equal((await api(`manage/${r.body.token}/review`, 'POST', { rating: 5, body: 'Lovely <script>alert(1)</script>', name: 'Mina' })).status, 200);
  const w = await api('admin/website'); assert.ok(!(await (await fetch(base)).text()).includes('Lovely')); await api(`admin/reviews/${w.body.reviews[0].id}`, 'PUT', { status: 'published' });
  const home = await (await fetch(base)).text(); assert.ok(home.includes('Lovely &lt;script&gt;')); assert.ok(!home.includes('Sample review'));
});
test('a refused message is recorded and can be sent again', async () => {
  failNext = true; await api('bookings', 'POST', { service_id: 1, ...(await firstFree()), name: 'Retry', phone: '2125550301' });
  const m = await until(async () => (await api('admin/messages')).body.messages.find((x) => x.phone === '+12125550301' && x.status === 'failed')); assert.equal(m.error, 'Bad number');
  await api(`admin/messages/${m.id}/resend`, 'POST', {}); await until(async () => (await api('admin/messages')).body.messages.find((x) => x.id === m.id && x.status === 'sent'));
});
test('owner edits reach the website; bad input does not', async () => {
  const { body } = await api('admin/services'); const s = body.services[0]; assert.equal((await api(`admin/services/${s.id}`, 'PUT', { ...s, price: 7700, available: false })).status, 200);
  const page = await (await fetch(`${base}/services`)).text(); assert.ok(page.includes('$77') && page.includes('Not available right now')); assert.equal((await api(`slots?service=${s.id}&date=2027-01-06`)).status, 404);
  assert.equal((await api(`admin/services/${s.id}`, 'PUT', { ...s, duration: -5 })).status, 400); assert.equal((await api('admin/settings', 'PUT', { instagram: 'javascript:alert(1)' })).status, 400); assert.equal((await api('admin/settings', 'PUT', { currency: 'INR', timezone: 'Asia/Kolkata' })).status, 200); assert.ok((await (await fetch(`${base}/services`)).text()).includes('₹'));
});
test('uploads accept photos only', async () => {
  const up = (b) => fetch(`${base}/api/admin/upload`, { method: 'POST', headers: { 'x-lr7': '1', cookie }, body: b });
  assert.equal((await up(Buffer.from('<svg onload=alert(1)>                '))).status, 400); const png = Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), Buffer.alloc(30)]); const r = await up(png); assert.equal(r.status, 200); assert.equal((await fetch(base + (await r.json()).url)).headers.get('content-type'), 'image/png');
});
