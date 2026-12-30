// Answers every request. index.js runs it as an ordinary server; api/index.js runs it on Vercel.
import { timingSafeEqual } from 'node:crypto';
import { createReadStream, statSync } from 'node:fs';
import path from 'node:path';
import { ROOT, UPLOAD_DIR, REMOTE, get, getSettings } from './db.js';
import { unit, loadPhoto, countTry } from './store.js';
import * as booking from './booking.js';
import * as auth from './auth.js';
import * as pages from './pages.js';
import { adminRoutes, upload } from './admin.js';
import { publicUrl, providerState, deliver, tick, daily } from './notify.js';

const { AppError } = booking;
const PUBLIC = path.join(ROOT, 'public');
const TYPES = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const SECURITY = {
  'content-security-policy': "default-src 'self'; img-src 'self' https: data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; frame-src https://www.google.com https://maps.google.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin',
};


const hits = new Map();
async function limit(req, name, max, minutes) {
  // Vercel replaces x-forwarded-for with the visitor's real address, so it cannot be faked there.
  const fwd = (process.env.VERCEL || process.env.TRUST_PROXY === '1') && req.headers['x-forwarded-for'];
  const ip = fwd ? fwd.split(',').at(-1).trim() : req.socket.remoteAddress;
  const key = `${name}|${ip}`; const most = max * Number(process.env.RATE_LIMIT_FACTOR || 1);
  let n;
  if (REMOTE) n = await countTry(key, minutes * 60000);
  else {
    const now = Date.now(); const list = (hits.get(key) || []).filter((t) => t > now - minutes * 60000);
    n = list.length + 1;
    if (n <= most) { list.push(now); hits.set(key, list); }
  }
  if (n > most) throw new AppError(429, 'Too many tries. Please wait a few minutes and try again.');
}
if (!REMOTE) setInterval(() => { const old = Date.now() - 36e5; for (const [k, v] of hits) if (v.at(-1) < old) hits.delete(k); }, 6e5).unref();

// Work that carries on after the answer has gone out. Vercel needs to be told to wait for it.
let background = (p) => p;
export const setBackground = (fn) => { background = fn; };
const later = (work) => background(work.catch((e) => console.error('Background work failed:', e)));
let lastTick = 0;

async function read(req, max) {
  const chunks = []; let size = 0;
  for await (const c of req) { size += c.length; if (size > max) throw new AppError(413, 'That file is too large.'); chunks.push(c); }
  return Buffer.concat(chunks);
}
async function json(req) {
  if (!String(req.headers['content-type']).startsWith('application/json')) throw new AppError(415, 'Unexpected format.');
  try {
    const v = JSON.parse((await read(req, 200000)).toString('utf8'));
    if (v && typeof v === 'object' && !Array.isArray(v)) return v;
  } catch (e) { if (e instanceof AppError) throw e; }
  throw new AppError(400, 'Unexpected format.');
}
const cookie = (req) => /(?:^|;\s*)lr7_session=([\w-]+)/.exec(req.headers.cookie || '')?.[1];
const setCookie = (res, v, age) => res.setHeader('set-cookie', `lr7_session=${v}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${age}${publicUrl().startsWith('https:') ? '; Secure' : ''}`);

function file(req, res, base, name) {
  const full = path.normalize(path.join(base, name));
  if (!full.startsWith(base + path.sep) || !TYPES[path.extname(full)]) return false;
  const st = statSync(full, { throwIfNoEntry: false });
  if (!st?.isFile()) return false;
  const etag = `"${st.size}-${Math.floor(st.mtimeMs)}"`;
  res.setHeader('etag', etag);
  res.setHeader('cache-control', base === UPLOAD_DIR ? 'public, max-age=31536000, immutable' : 'no-cache');
  if (req.headers['if-none-match'] === etag) { res.writeHead(304).end(); return true; }
  res.writeHead(200, { 'content-type': TYPES[path.extname(full)], 'content-length': st.size });
  if (req.method === 'HEAD') res.end(); else createReadStream(full).pipe(res);
  return true;
}

const byToken = (t) => {
  const row = get('SELECT id FROM bookings WHERE token = ?', t);
  if (!row) throw new AppError(404, 'We could not find that booking.');
  return booking.bookingById(row.id);
};
function publicBooking(b) {
  const request = get("SELECT type, date, start_min FROM requests WHERE booking_id = ? AND status = 'open'", b.id);
  return {
    token: b.token, reference: b.reference, name: b.name, service_id: b.service_id, service: b.service_name, price: b.price, duration: b.duration,
    date: b.date, start: b.start_min, status: b.status, request: request ?? null,
    can_change: ['pending', 'confirmed'].includes(b.status) && booking.upcoming(b), can_review: booking.canReview(b),
  };
}

const LIMITS = [
  ['POST', /^bookings$/, 'book', 8, 60], ['POST', /^lookup$/, 'lookup', 10, 15],
  ['POST', /^manage\//, 'change', 20, 60], ['POST', /^admin\/(session|password)$/, 'login', 8, 15],
];
const signedInOnly = (req) => { if (!auth.validSession(cookie(req))) throw new AppError(401, 'Please sign in again.'); };

async function api(req, res, route, q) {
  const m = req.method;
  const send = (v, code = 200) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(v ?? { ok: true })); };
  if (route === 'cron' && m === 'GET') {
    const given = Buffer.from(String(req.headers.authorization)); const want = Buffer.from(`Bearer ${process.env.CRON_SECRET}`);
    if (!process.env.CRON_SECRET || given.length !== want.length || !timingSafeEqual(given, want)) throw new AppError(401, 'Not allowed.');
    await daily();
    return send();
  }
  // A custom header cannot be added by another site without permission, which blocks forged requests.
  if (m !== 'GET' && req.headers['x-lr7'] !== '1') throw new AppError(403, 'Request refused.');
  for (const [method, re, ...rule] of LIMITS) if (m === method && re.test(route)) await limit(req, ...rule);

  if (m === 'POST' && route === 'admin/upload') {
    await unit(() => signedInOnly(req));
    return send(await upload(await read(req, REMOTE ? 4e6 : 8e6)));
  }
  let input; let wrong;
  if (m === 'POST' || m === 'PUT') { try { input = await json(req); } catch (e) { wrong = e; } }
  const body = () => { if (wrong) throw wrong; return input; };
  // The answer is sent only once the work is safely stored.
  const [value, code] = await unit(() => answer(req, res, route, q, body));
  send(value, code);
  if (REMOTE && providerState().ready) {
    if (Date.now() - lastTick > 60000) { lastTick = Date.now(); later(tick()); } else if (m !== 'GET') later(deliver());
  }
}

/** Finds the answer. Runs inside unit(), possibly more than once, so it must not send anything itself. */
function answer(req, res, route, q, body) {
  const m = req.method; let x;
  if (m === 'GET' && (route === 'availability' || route === 'slots')) {
    let duration; let exceptId = 0;
    if (q.get('token')) { const b = byToken(q.get('token')); duration = b.duration; exceptId = b.id; }
    else {
      const s = get('SELECT duration FROM services WHERE id = ? AND archived = 0 AND available = 1', Number(q.get('service')) || 0);
      if (!s) throw new AppError(404, 'That service is not available at the moment.');
      duration = s.duration;
    }
    return [route === 'slots' ? { slots: booking.slots(q.get('date'), duration, { exceptId }) } : booking.monthAvailability(q.get('month') || '', duration, exceptId)];
  }
  if (m === 'POST' && route === 'bookings') {
    return [publicBooking(booking.createBooking(body())), 201];
  }
  if (m === 'POST' && route === 'lookup') {
    const b = body();
    const row = get('SELECT b.token FROM bookings b JOIN customers c ON c.id = b.customer_id WHERE b.reference = ? AND c.phone = ?',
      String(b.reference || '').trim().toUpperCase(), booking.phone(b.phone));
    if (!row) throw new AppError(404, 'We could not find a booking with that reference and number.');
    return [row];
  }
  if ((x = /^manage\/([\w-]{32})(\/request|\/review)?$/.exec(route))) {
    const b = byToken(x[1]);
    if (m === 'POST' && x[2]) {
      if (x[2] === '/request') booking.requestChange(b.id, body()); else booking.addReview(b.id, body());
    } else if (m !== 'GET' || x[2]) throw new AppError(405, 'Not allowed.');
    return [publicBooking(byToken(x[1]))];
  }

  if (route === 'admin/session') {
    const signedIn = auth.validSession(cookie(req));
    if (m === 'GET') { auth.setupCode(); return [{ signedIn, setup: !auth.hasPassword(), hosted: REMOTE }]; }
    if (m === 'DELETE') { auth.endSession(cookie(req)); setCookie(res, '', 0); return []; }
    if (m === 'POST') {
      const b = body();
      if (!auth.hasPassword()) {
        if (!auth.setupCode()) throw new AppError(503, 'Add SETUP_CODE to the settings of your host first, then deploy again.');
        if (!auth.checkSetupCode(b.code)) throw new AppError(403, 'That setup code is not right.');
        try { auth.setPassword(b.password); } catch (e) { throw new AppError(400, e.message); }
      } else if (!auth.checkPassword(b.password)) throw new AppError(403, 'That password is not right.');
      setCookie(res, auth.startSession(), auth.SESSION_SECONDS);
      return [];
    }
  }
  if (route.startsWith('admin/')) {
    signedInOnly(req);
    const r = route.slice(6);
    if (m === 'POST' && r === 'password') {
      const b = body();
      if (!auth.checkPassword(b.current)) throw new AppError(403, 'Your current password is not right.');
      try { auth.setPassword(b.password); } catch (e) { throw new AppError(400, e.message); }
      setCookie(res, auth.startSession(), auth.SESSION_SECONDS);
      return [];
    }
    for (const [method, re, fn] of adminRoutes) {
      if (method === m && (x = re.exec(r))) return [fn(x.slice(1).map(Number), m === 'POST' || m === 'PUT' ? body() : null, q)];
    }
  }
  throw new AppError(404, 'Not found.');
}


export async function handle(req, res) {
  for (const [k, v] of Object.entries(SECURITY)) res.setHeader(k, v);
  let isApi = false;
  try {
    const url = new URL(req.url, 'http://x');
    let p;
    try { p = decodeURIComponent(url.pathname); } catch { throw new AppError(400, 'That address is not valid.'); }
    isApi = p.startsWith('/api/');
    if (isApi) return await api(req, res, p.slice(5), url.searchParams);
    if (!['GET', 'HEAD'].includes(req.method)) throw new AppError(405, 'Not allowed.');
    if (p.startsWith('/uploads/')) {
      const name = p.slice(9);
      if (!REMOTE) { if (file(req, res, UPLOAD_DIR, name)) return; } else if (/^[\w-]+\.(jpg|png|webp)$/.test(name)) {
        const photo = await loadPhoto(name);
        if (photo) { res.writeHead(200, { 'content-type': TYPES[path.extname(name)], 'content-length': photo.length, 'cache-control': 'public, max-age=31536000, s-maxage=31536000, immutable' }).end(photo); return; }
      }
    }
    if (/^\/(css|js|img)\//.test(p) && file(req, res, PUBLIC, p.slice(1))) return;
    const html = (body, code = 200) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body); };
    if (p.length > 1 && p.endsWith('/')) { res.writeHead(301, { location: `/${p.replace(/^\/+|\/+$/g, '')}` }).end(); return; }
    if (p.startsWith('/manage')) res.setHeader('referrer-policy', 'no-referrer');
    const render = { '/': pages.home, '/services': pages.services, '/gallery': pages.gallery, '/contact': pages.contact, '/book': pages.book, '/manage': pages.manage, '/admin': pages.admin }[p]
      || (/^\/manage\/[\w-]{32}$/.test(p) && pages.manage);
    if (render) return html(await unit(render));
    if (p === '/robots.txt') { res.writeHead(200, { 'content-type': 'text/plain' }).end((await unit(getSettings)).preview_mode ? 'User-agent: *\nDisallow: /\n' : 'User-agent: *\nDisallow: /admin\nDisallow: /manage\n'); return; }
    html(await unit(pages.notFound), 404);
  } catch (e) {
    const known = e instanceof AppError;
    if (!known) console.error(e);
    if (res.headersSent) { res.destroy(); return; }
    const code = known ? e.status : 500; const message = known ? e.message : 'Something went wrong on our side. Please try again.';
    if (isApi) res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: message, code: e.code }));
    else res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8' }).end(message);
  }
}
