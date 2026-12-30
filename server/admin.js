import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import path from 'node:path';
import { all, get, run, tx, getSettings, putSetting, UPLOAD_DIR } from './db.js';
import { AppError, text, int, phone, email, createBooking, setStatus, reschedule, answerRequest, slots, bookingById } from './booking.js';
import { providerState, resend, compose } from './notify.js';
import { isDate, isTimezone, localNow } from './time.js';

const bad = (m) => new AppError(400, m);
const bool = (v) => (v ? 1 : 0);
const BOOKING = `SELECT b.id, b.reference, b.customer_id, b.service_id, b.service_name, b.price, b.duration, b.name, b.date,
  b.start_min, b.end_min, b.status, b.source, b.notes, b.created_at, c.phone, c.email,
  r.id AS request_id, r.type AS request_type, r.date AS request_date, r.start_min AS request_start, r.note AS request_note
  FROM bookings b JOIN customers c ON c.id = b.customer_id LEFT JOIN requests r ON r.booking_id = b.id AND r.status = 'open'`;

const photoUrl = (v, required) => {
  const s = text(v, 500, 'Photo', required);
  if (s && !/^\/uploads\/[\w-]+\.(jpg|png|webp)$/.test(s) && !/^https:\/\/[^\s"'<>]+$/.test(s)) throw bad('That photo address is not valid.');
  return s;
};
const range = (a, b, label) => {
  const from = int(a, 0, 1440, label); const to = int(b, 0, 1440, label);
  if (from >= to) throw bad(`${label}: the end must be after the start.`);
  return [from, to];
};
const need = (row) => { if (!row) throw new AppError(404, 'That no longer exists.'); return row; };

function overview() {
  const s = getSettings();
  const now = localNow(s.timezone);
  const count = (w, ...a) => get(`SELECT COUNT(*) AS n FROM bookings WHERE ${w}`, ...a).n;
  const live = "status IN ('pending','confirmed')";
  return {
    now,
    today: all(`${BOOKING} WHERE b.date = ? AND b.status <> 'cancelled' ORDER BY b.start_min`, now.date),
    next: all(`${BOOKING} WHERE b.date > ? AND b.${live} ORDER BY b.date, b.start_min LIMIT 8`, now.date),
    attention: all(`${BOOKING} WHERE (b.status = 'pending' AND b.date >= ?) OR r.id IS NOT NULL ORDER BY b.date, b.start_min`, now.date),
    latest: all(`${BOOKING} WHERE b.source = 'online' ORDER BY b.id DESC LIMIT 5`),
    counts: {
      today: count("date = ? AND status <> 'cancelled'", now.date),
      upcoming: count(`${live} AND (date > ? OR (date = ? AND start_min >= ?))`, now.date, now.date, now.min),
      pending: count("status = 'pending'"), completed: count("status = 'completed'"),
      cancelled: count("status = 'cancelled'"), total: count('1 = 1'),
    },
    unclosed: count("status = 'confirmed' AND date < ?", now.date),
  };
}

function listBookings(q) {
  const where = []; const args = [];
  if (q.get('from')) { if (!isDate(q.get('from'))) throw bad('That date is not valid.'); where.push('b.date >= ?'); args.push(q.get('from')); }
  if (q.get('to')) { if (!isDate(q.get('to'))) throw bad('That date is not valid.'); where.push('b.date <= ?'); args.push(q.get('to')); }
  if (q.get('status')) { where.push('b.status = ?'); args.push(q.get('status')); }
  const s = (q.get('q') || '').trim();
  if (s) {
    const like = `%${s.replace(/[\\%_]/g, '\\$&')}%`;
    const digits = s.replace(/\D/g, '');
    where.push(`(b.name LIKE ? ESCAPE '\\' OR c.name LIKE ? ESCAPE '\\' OR b.reference LIKE ? ESCAPE '\\'${digits.length >= 3 ? ' OR c.phone LIKE ?' : ''})`);
    args.push(like, like, like); if (digits.length >= 3) args.push(`%${digits}%`);
  }
  const w = where.length ? `WHERE ${where.join(' AND ')}` : '';
  const order = q.get('order') === 'desc' ? 'DESC' : 'ASC';
  const rows = all(`${BOOKING} ${w} ORDER BY b.date ${order}, b.start_min ${order} LIMIT 501`, ...args);
  return { bookings: rows.slice(0, 500), more: rows.length > 500 };
}

function saveService(id, b) {
  const category = int(b.category_id, 1, 1e9, 'Category');
  need(get('SELECT 1 FROM categories WHERE id = ?', category));
  const v = [category, text(b.name, 100, 'Service name', true), text(b.description, 500, 'Description', true),
    int(b.duration, 5, 720, 'Duration'), int(b.price, 0, 1e9, 'Price'), photoUrl(b.photo), bool(b.popular), bool(b.available)];
  if (id) {
    need(get('SELECT 1 FROM services WHERE id = ? AND archived = 0', id));
    run('UPDATE services SET category_id=?, name=?, description=?, duration=?, price=?, photo=?, popular=?, available=? WHERE id = ?', ...v, id);
  } else run('INSERT INTO services (category_id, name, description, duration, price, photo, popular, available) VALUES (?,?,?,?,?,?,?,?)', ...v);
}

const SETTINGS = {
  preview_mode: Boolean, auto_confirm: Boolean,
  salon_name: (v) => text(v, 80, 'Salon name', true), tagline: (v) => text(v, 80, 'Tagline'),
  address_lines: (v) => text(v, 300, 'Address', true),
  phone: (v) => phone(v), whatsapp: (v) => phone(v), owner_phone: (v) => phone(v, false) || '',
  email, maps_query: (v) => text(v, 200, 'Map location', true),
  instagram: (v) => {
    const s = text(v, 200, 'Instagram link');
    if (s && !/^https:\/\/(www\.)?instagram\.com\/[\w.]+\/?$/.test(s)) throw bad('Use the full Instagram link, such as https://instagram.com/yoursalon');
    return s;
  },
  timezone: (v) => { if (typeof v !== 'string' || !isTimezone(v)) throw bad('That time zone is not recognised.'); return v; },
  currency: (v) => {
    try { new Intl.NumberFormat('en', { style: 'currency', currency: v }); return v.toUpperCase(); } catch { throw bad('Use a three-letter currency code, such as USD or INR.'); }
  },
  country_code: (v) => { if (!/^[1-9]\d{0,3}$/.test(String(v))) throw bad('The country code is digits only, such as 1 or 91.'); return String(v); },
  hero_photo: (v) => photoUrl(v, true), about_photo: (v) => photoUrl(v, true), closing_photo: (v) => photoUrl(v, true),
  about_heading: (v) => text(v, 120, 'About heading', true), about_text: (v) => text(v, 3000, 'About text', true),
  facts: (v) => {
    if (!Array.isArray(v) || v.length > 4) throw bad('Up to four facts can be shown.');
    return v.map((f) => ({ value: text(f.value, 12, 'Fact', true), label: text(f.label, 40, 'Fact label', true) }));
  },
  chairs: (v) => int(v, 1, 50, 'Appointments at the same time'),
  slot_step: (v) => { if (![10, 15, 20, 30, 45, 60].includes(Number(v))) throw bad('Choose one of the listed slot intervals.'); return Number(v); },
  min_notice: (v) => int(v, 0, 20160, 'Shortest notice'), horizon_days: (v) => int(v, 1, 365, 'How far ahead'),
  reminder_hours: (v) => {
    if (!Array.isArray(v) || v.length > 4) throw bad('Up to four reminders can be set.');
    return [...new Set(v.map((x) => int(x, 1, 168, 'Reminder hours')))].sort((a, b) => b - a);
  },
};

const MAGIC = { jpg: (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff, png: (b) => b.subarray(0, 8).toString('hex') === '89504e470d0a1a0a', webp: (b) => b.toString('latin1', 0, 4) === 'RIFF' && b.toString('latin1', 8, 12) === 'WEBP' };

export function upload(buf) {
  const ext = Object.keys(MAGIC).find((k) => buf.length > 16 && MAGIC[k](buf));
  if (!ext) throw bad('Please choose a JPG, PNG or WebP photo.');
  const name = `${randomBytes(12).toString('hex')}.${ext}`;
  writeFileSync(path.join(UPLOAD_DIR, name), buf);
  return { url: `/uploads/${name}` };
}

const nextPos = (t) => get(`SELECT COALESCE(MAX(position), -1) + 1 AS p FROM ${t}`).p;

/** [method, pattern, handler(ids, body, query)] */
export const adminRoutes = [
  ['GET', /^overview$/, () => overview()],
  ['GET', /^pulse$/, () => ({
    last: get("SELECT COALESCE(MAX(id), 0) AS n FROM bookings WHERE source = 'online'").n,
    lastRequest: get('SELECT COALESCE(MAX(id), 0) AS n FROM requests').n,
    waiting: overview().attention.length,
    latest: get("SELECT id, name, service_name, date, start_min FROM bookings WHERE source = 'online' ORDER BY id DESC LIMIT 1") ?? null,
  })],
  ['GET', /^bookings$/, (_, __, q) => listBookings(q)],
  ['POST', /^bookings$/, (_, b) => ({ id: createBooking(b, { online: false, force: b.force === true }).id })],
  ['GET', /^bookings\/(\d+)$/, ([id]) => ({
    booking: need(get(`${BOOKING} WHERE b.id = ?`, id)),
    messages: all('SELECT id, kind, audience, phone, status, error, created_at, sent_at FROM messages WHERE booking_id = ? ORDER BY id DESC', id),
    text: (() => { const b = bookingById(id); return compose({ pending: 'received', confirmed: 'confirmed', cancelled: 'cancelled', completed: 'confirmed' }[b.status], b).body; })(),
  })],
  ['POST', /^bookings\/(\d+)\/status$/, ([id], b) => { setStatus(id, b.status, { force: b.force === true }); }],
  ['POST', /^bookings\/(\d+)\/reschedule$/, ([id], b) => { reschedule(id, b.date, b.start, { force: b.force === true }); }],
  ['POST', /^requests\/(\d+)$/, ([id], b) => { answerRequest(id, b.approve === true); }],
  ['GET', /^slots$/, (_, __, q) => ({ slots: slots(q.get('date'), int(q.get('duration'), 5, 720, 'Duration'), { online: false, exceptId: Number(q.get('except')) || 0 }) })],
  ['GET', /^customers$/, (_, __, q) => {
    const s = (q.get('q') || '').trim(); const like = `%${s.replace(/[\\%_]/g, '\\$&')}%`; const digits = s.replace(/\D/g, '');
    return { customers: all(`SELECT c.*, COUNT(b.id) AS visits, SUM(b.status = 'completed') AS completed, MAX(b.date) AS last_date
      FROM customers c LEFT JOIN bookings b ON b.customer_id = c.id
      WHERE c.name LIKE ? ESCAPE '\\' OR c.email LIKE ? ESCAPE '\\' OR (? <> '' AND c.phone LIKE ?)
      GROUP BY c.id ORDER BY c.name COLLATE NOCASE LIMIT 500`, like, like, digits, `%${digits}%`) };
  }],
  ['GET', /^customers\/(\d+)$/, ([id]) => ({
    customer: need(get('SELECT * FROM customers WHERE id = ?', id)),
    bookings: all(`${BOOKING} WHERE b.customer_id = ? ORDER BY b.date DESC, b.start_min DESC`, id),
  })],
  ['PUT', /^customers\/(\d+)$/, ([id], b) => {
    need(get('SELECT 1 FROM customers WHERE id = ?', id));
    const tel = phone(b.phone, false);
    if (tel && get('SELECT 1 FROM customers WHERE phone = ? AND id <> ?', tel, id)) throw new AppError(409, 'Another customer already has that number.');
    run('UPDATE customers SET name = ?, phone = ?, email = ? WHERE id = ?', text(b.name, 100, 'Name', true), tel, email(b.email), id);
  }],
  ['GET', /^services$/, () => ({
    categories: all('SELECT * FROM categories ORDER BY position'),
    services: all('SELECT * FROM services WHERE archived = 0 ORDER BY category_id, id'),
  })],
  ['POST', /^services$/, (_, b) => saveService(0, b)],
  ['PUT', /^services\/(\d+)$/, ([id], b) => saveService(id, b)],
  ['DELETE', /^services\/(\d+)$/, ([id]) => { run('UPDATE services SET archived = 1 WHERE id = ?', id); }],
  ['POST', /^categories$/, (_, b) => {
    const name = text(b.name, 60, 'Category name', true);
    if (get('SELECT 1 FROM categories WHERE name = ?', name)) throw new AppError(409, 'That category already exists.');
    return { id: Number(run('INSERT INTO categories (name, position) VALUES (?, ?)', name, nextPos('categories')).lastInsertRowid) };
  }],
  ['GET', /^hours$/, () => ({
    hours: all('SELECT * FROM hours ORDER BY weekday').map((h) => ({ ...h, breaks: JSON.parse(h.breaks) })),
    closures: all('SELECT * FROM closures WHERE end_date >= ? ORDER BY start_date, start_min', localNow(getSettings().timezone).date),
  })],
  ['PUT', /^hours$/, (_, b) => tx(() => {
    if (!Array.isArray(b.hours) || b.hours.length !== 7) throw bad('Opening hours are incomplete.');
    b.hours.forEach((h, i) => {
      const [from, to] = range(h.open_min, h.close_min, 'Opening hours');
      if (!Array.isArray(h.breaks) || h.breaks.length > 6) throw bad('Up to six breaks can be set per day.');
      const breaks = h.breaks.map((x) => { const [f, t] = range(x.from, x.to, 'Break'); return { from: f, to: t }; });
      run('UPDATE hours SET is_open = ?, open_min = ?, close_min = ?, breaks = ? WHERE weekday = ?', bool(h.is_open), from, to, JSON.stringify(breaks), i);
    });
  })],
  ['POST', /^closures$/, (_, b) => {
    const end = b.end_date || b.start_date;
    if (!isDate(b.start_date) || !isDate(end) || end < b.start_date) throw bad('Please check the dates.');
    let from = null; let to = null;
    if (!b.all_day) [from, to] = range(b.start_min, b.end_min, 'Blocked time');
    run('INSERT INTO closures (start_date, end_date, start_min, end_min, reason) VALUES (?,?,?,?,?)', b.start_date, end, from, to, text(b.reason, 100, 'Reason'));
    return { affected: get("SELECT COUNT(*) AS n FROM bookings WHERE date BETWEEN ? AND ? AND status IN ('pending','confirmed') AND start_min < ? AND end_min > ?", b.start_date, end, to ?? 1441, from ?? -1).n };
  }],
  ['DELETE', /^closures\/(\d+)$/, ([id]) => { run('DELETE FROM closures WHERE id = ?', id); }],
  ['GET', /^settings$/, () => ({ settings: getSettings(), provider: providerState() })],
  ['PUT', /^settings$/, (_, b) => tx(() => {
    for (const [k, v] of Object.entries(b)) if (Object.hasOwn(SETTINGS, k)) putSetting(k, SETTINGS[k](v));
  })],
  ['GET', /^messages$/, () => ({
    provider: providerState(),
    messages: all('SELECT m.*, b.reference, b.name FROM messages m LEFT JOIN bookings b ON b.id = m.booking_id ORDER BY m.id DESC LIMIT 100'),
  })],
  ['POST', /^messages\/(\d+)\/resend$/, ([id]) => { const why = resend(id); if (why) throw new AppError(409, why); }],
  ['GET', /^website$/, () => ({
    gallery: all('SELECT * FROM gallery ORDER BY position, id'), faqs: all('SELECT * FROM faqs ORDER BY position, id'),
    reviews: all('SELECT * FROM reviews ORDER BY id DESC'),
  })],
  ['POST', /^gallery$/, (_, b) => { run('INSERT INTO gallery (photo, category, caption, position) VALUES (?,?,?,?)', photoUrl(b.photo, true), text(b.category, 40, 'Category', true), text(b.caption, 160, 'Caption', true), nextPos('gallery')); }],
  ['DELETE', /^gallery\/(\d+)$/, ([id]) => { run('DELETE FROM gallery WHERE id = ?', id); }],
  ['PUT', /^reviews\/(\d+)$/, ([id], b) => {
    const r = need(get('SELECT * FROM reviews WHERE id = ?', id));
    if (r.status === 'sample' || !['published', 'hidden'].includes(b.status)) throw bad('Sample reviews cannot be published.');
    run('UPDATE reviews SET status = ? WHERE id = ?', b.status, id);
  }],
  ['POST', /^faqs$/, (_, b) => { run('INSERT INTO faqs (question, answer, position) VALUES (?,?,?)', text(b.question, 200, 'Question', true), text(b.answer, 1000, 'Answer', true), nextPos('faqs')); }],
  ['PUT', /^faqs\/(\d+)$/, ([id], b) => { run('UPDATE faqs SET question = ?, answer = ? WHERE id = ?', text(b.question, 200, 'Question', true), text(b.answer, 1000, 'Answer', true), id); }],
  ['DELETE', /^faqs\/(\d+)$/, ([id]) => { run('DELETE FROM faqs WHERE id = ?', id); }],
];
