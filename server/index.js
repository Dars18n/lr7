import http from 'node:http';
import { createReadStream, existsSync, statSync } from 'node:fs';
import path from 'node:path';

if (process.env.LR7_NO_ENV_FILE !== '1' && existsSync('.env')) process.loadEnvFile('.env');
const { ROOT, UPLOAD_DIR, get, getSettings } = await import('./db.js');
const booking = await import('./booking.js');
const auth = await import('./auth.js');
const pages = await import('./pages.js');
const { adminRoutes, upload } = await import('./admin.js');
const { startWorker, publicUrl } = await import('./notify.js');
const { AppError } = booking;

const PUBLIC = path.join(ROOT, 'public');
const TYPES = { '.css': 'text/css; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.svg': 'image/svg+xml', '.jpg': 'image/jpeg', '.png': 'image/png', '.webp': 'image/webp' };
const SECURITY = {
  'content-security-policy': "default-src 'self'; img-src 'self' https: data: blob:; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; frame-src https://www.google.com https://maps.google.com; frame-ancestors 'none'; base-uri 'none'; form-action 'self'",
  'x-content-type-options': 'nosniff', 'referrer-policy': 'strict-origin-when-cross-origin',
};

const hits = new Map();
function limit(req, name, max, minutes) {
  const fwd = process.env.TRUST_PROXY === '1' && req.headers['x-forwarded-for'];
  const ip = fwd ? fwd.split(',').at(-1).trim() : req.socket.remoteAddress;
  const key = `${name}|${ip}`; const now = Date.now();
  const list = (hits.get(key) || []).filter((t) => t > now - minutes * 60000);
  if (list.length >= max * Number(process.env.RATE_LIMIT_FACTOR || 1)) throw new AppError(429, 'Too many tries. Please wait a few minutes and try again.');
  list.push(now); hits.set(key, list);
}
setInterval(() => { const old = Date.now() - 36e5; for (const [k, v] of hits) if (v.at(-1) < old) hits.delete(k); }, 6e5).unref();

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

async function api(req, res, route, q) {
  const send = (v, code = 200) => { res.writeHead(code, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' }).end(JSON.stringify(v ?? { ok: true })); };
  const m = req.method; let x;
  // A custom header cannot be added by another site without permission, which blocks forged requests.
  if (m !== 'GET' && req.headers['x-lr7'] !== '1') throw new AppError(403, 'Request refused.');

  if (m === 'GET' && (route === 'availability' || route === 'slots')) {
    let duration; let exceptId = 0;
    if (q.get('token')) { const b = byToken(q.get('token')); duration = b.duration; exceptId = b.id; }
    else {
      const s = get('SELECT duration FROM services WHERE id = ? AND archived = 0 AND available = 1', Number(q.get('service')) || 0);
      if (!s) throw new AppError(404, 'That service is not available at the moment.');
      duration = s.duration;
    }
    return send(route === 'slots' ? { slots: booking.slots(q.get('date'), duration, { exceptId }) } : booking.monthAvailability(q.get('month') || '', duration, exceptId));
  }
  if (m === 'POST' && route === 'bookings') {
    limit(req, 'book', 8, 60);
    return send(publicBooking(booking.createBooking(await json(req))), 201);
  }
  if (m === 'POST' && route === 'lookup') {
    limit(req, 'lookup', 10, 15);
    const b = await json(req);
    const row = get('SELECT b.token FROM bookings b JOIN customers c ON c.id = b.customer_id WHERE b.reference = ? AND c.phone = ?',
      String(b.reference || '').trim().toUpperCase(), booking.phone(b.phone));
    if (!row) throw new AppError(404, 'We could not find a booking with that reference and number.');
    return send(row);
  }
  if ((x = /^manage\/([\w-]{32})(\/request|\/review)?$/.exec(route))) {
    const b = byToken(x[1]);
    if (m === 'POST' && x[2]) {
      limit(req, 'change', 20, 60);
      const body = await json(req);
      if (x[2] === '/request') booking.requestChange(b.id, body); else booking.addReview(b.id, body);
    } else if (m !== 'GET' || x[2]) throw new AppError(405, 'Not allowed.');
    return send(publicBooking(byToken(x[1])));
  }

  if (route === 'admin/session') {
    const signedIn = auth.validSession(cookie(req));
    if (m === 'GET') { auth.setupCode(); return send({ signedIn, setup: !auth.hasPassword() }); }
    if (m === 'DELETE') { auth.endSession(cookie(req)); setCookie(res, '', 0); return send(); }
    if (m === 'POST') {
      limit(req, 'login', 8, 15);
      const b = await json(req);
      if (!auth.hasPassword()) {
        if (!auth.checkSetupCode(b.code)) throw new AppError(403, 'That setup code is not right.');
        try { auth.setPassword(b.password); } catch (e) { throw new AppError(400, e.message); }
      } else if (!auth.checkPassword(b.password)) throw new AppError(403, 'That password is not right.');
      setCookie(res, auth.startSession(), auth.SESSION_SECONDS);
      return send();
    }
  }
  if (route.startsWith('admin/')) {
    if (!auth.validSession(cookie(req))) throw new AppError(401, 'Please sign in again.');
    const r = route.slice(6);
    if (m === 'POST' && r === 'password') {
      limit(req, 'login', 8, 15);
      const b = await json(req);
      if (!auth.checkPassword(b.current)) throw new AppError(403, 'Your current password is not right.');
      try { auth.setPassword(b.password); } catch (e) { throw new AppError(400, e.message); }
      setCookie(res, auth.startSession(), auth.SESSION_SECONDS);
      return send();
    }
    if (m === 'POST' && r === 'upload') return send(upload(await read(req, 8e6)));
    for (const [method, re, fn] of adminRoutes) {
      if (method === m && (x = re.exec(r))) return send(fn(x.slice(1).map(Number), m === 'POST' || m === 'PUT' ? await json(req) : null, q));
    }
  }
  throw new AppError(404, 'Not found.');
}

const server = http.createServer(async (req, res) => {
  for (const [k, v] of Object.entries(SECURITY)) res.setHeader(k, v);
  let isApi = false;
  try {
    const url = new URL(req.url, 'http://x');
    let p;
    try { p = decodeURIComponent(url.pathname); } catch { throw new AppError(400, 'That address is not valid.'); }
    isApi = p.startsWith('/api/');
    if (isApi) return await api(req, res, p.slice(5), url.searchParams);
    if (!['GET', 'HEAD'].includes(req.method)) throw new AppError(405, 'Not allowed.');
    if (p.startsWith('/uploads/') && file(req, res, UPLOAD_DIR, p.slice(9))) return;
    if (/^\/(css|js|img)\//.test(p) && file(req, res, PUBLIC, p.slice(1))) return;
    const html = (body, code = 200) => { res.writeHead(code, { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' }).end(body); };
    if (p.length > 1 && p.endsWith('/')) { res.writeHead(301, { location: `/${p.replace(/^\/+|\/+$/g, '')}` }).end(); return; }
    if (p.startsWith('/manage')) res.setHeader('referrer-policy', 'no-referrer');
    const render = { '/': pages.home, '/services': pages.services, '/gallery': pages.gallery, '/contact': pages.contact, '/book': pages.book, '/manage': pages.manage, '/admin': pages.admin }[p]
      || (/^\/manage\/[\w-]{32}$/.test(p) && pages.manage);
    if (render) return html(render());
    if (p === '/robots.txt') { res.writeHead(200, { 'content-type': 'text/plain' }).end(getSettings().preview_mode ? 'User-agent: *\nDisallow: /\n' : 'User-agent: *\nDisallow: /admin\nDisallow: /manage\n'); return; }
    html(pages.notFound(), 404);
  } catch (e) {
    const known = e instanceof AppError;
    if (!known) console.error(e);
    if (res.headersSent) { res.destroy(); return; }
    const code = known ? e.status : 500; const message = known ? e.message : 'Something went wrong on our side. Please try again.';
    if (isApi) res.writeHead(code, { 'content-type': 'application/json; charset=utf-8' }).end(JSON.stringify({ error: message, code: e.code }));
    else res.writeHead(code, { 'content-type': 'text/plain; charset=utf-8' }).end(message);
  }
});

const PORT = Number(process.env.PORT || 3000);
server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is already in use. Set another PORT in .env.` : e); process.exit(1); });
server.listen(PORT, process.env.HOST || '127.0.0.1', () => {
  startWorker();
  console.log(`Website:   http://localhost:${PORT}\nDashboard: http://localhost:${PORT}/admin`);
  if (auth.setupCode()) console.log('First sign-in: the setup code is in the data folder, in setup-code.txt');
});
