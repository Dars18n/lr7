import { randomBytes, randomInt } from 'node:crypto';
import { all, get, run, tx, getSettings } from './db.js';
import { localNow, toUtc, isDate, addDays, weekday } from './time.js';
import { notify } from './notify.js';

export class AppError extends Error {
  constructor(status, message, code) { super(message); this.status = status; this.code = code; }
}
const bad = (m) => new AppError(400, m);

export const text = (v, max, label, required = false) => {
  const s = typeof v === 'string' ? v.replace(/\r\n/g, '\n').trim() : '';
  if (required && !s) throw bad(`${label} is needed.`);
  if (s.length > max) throw bad(`${label} is too long (${max} characters at most).`);
  return s;
};
export const int = (v, min, max, label) => {
  const n = typeof v === 'string' && v.trim() !== '' ? Number(v) : v;
  if (!Number.isInteger(n) || n < min || n > max) throw bad(`${label} is not valid.`);
  return n;
};
export function phone(v, required = true) {
  const raw = typeof v === 'string' ? v.trim() : '';
  if (!raw && !required) return null;
  if (!/^[+\d\s().-]+$/.test(raw)) throw bad('Please enter a valid mobile number.');
  let d = raw.replace(/\D/g, '');
  if (!raw.startsWith('+')) {
    const cc = getSettings().country_code;
    if (d.startsWith('00')) d = d.slice(2);
    else if (!(d.startsWith(cc) && d.length === cc.length + 10)) d = cc + d.replace(/^0+/, '');
  }
  if (d.length < 8 || d.length > 15) throw bad('Please enter a valid mobile number.');
  return `+${d}`;
}
export function email(v) {
  const s = text(v, 200, 'Email address');
  if (s && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s)) throw bad('Please check the email address.');
  return s;
}

const overlaps = (a, b, c, d) => a < d && c < b;

/** Opening hours and everything that takes time out of one day. */
export function dayPlan(date) {
  const h = get('SELECT * FROM hours WHERE weekday = ?', weekday(date));
  const closures = all('SELECT * FROM closures WHERE start_date <= ? AND end_date >= ?', date, date);
  const whole = closures.find((c) => c.start_min === null);
  return {
    open: Boolean(h.is_open) && !whole,
    reason: whole ? whole.reason || 'Closed' : h.is_open ? '' : 'Closed',
    from: h.open_min, to: h.close_min,
    breaks: JSON.parse(h.breaks),
    blocks: closures.filter((c) => c.start_min !== null).map((c) => ({ from: c.start_min, to: c.end_min, reason: c.reason })),
  };
}
const dayBookings = (date, exceptId = 0) =>
  all("SELECT start_min, end_min FROM bookings WHERE date = ? AND status <> 'cancelled' AND id <> ?", date, exceptId);

function full(bookings, start, end, chairs) {
  const hit = bookings.filter((b) => overlaps(start, end, b.start_min, b.end_min));
  // Occupancy can only rise where an appointment starts.
  return [start, ...hit.map((b) => b.start_min).filter((m) => m > start)]
    .some((m) => hit.filter((b) => b.start_min <= m && m < b.end_min).length >= chairs);
}

/** Why a time cannot be used, or null when it is free. */
export function problem(date, start, duration, { exceptId = 0, online = true, ctx } = {}) {
  const s = ctx?.s ?? getSettings();
  const plan = ctx?.plan ?? dayPlan(date);
  const end = start + duration;
  if (online) {
    const now = ctx?.now ?? Date.now();
    if (toUtc(date, start, s.timezone) < now + s.min_notice * 60000) return 'past';
    if (date > addDays(localNow(s.timezone, now).date, s.horizon_days)) return 'horizon';
  }
  if (!plan.open) return 'closed';
  if (start < plan.from || end > plan.to) return 'hours';
  if (plan.breaks.some((b) => overlaps(start, end, b.from, b.to))) return 'break';
  if (plan.blocks.some((b) => overlaps(start, end, b.from, b.to))) return 'blocked';
  if (full(ctx?.bookings ?? dayBookings(date, exceptId), start, end, s.chairs)) return 'booked';
  return null;
}
const WHY = {
  past: 'That time is too soon or has passed.', horizon: 'That date is too far ahead to book yet.',
  closed: 'The salon is closed that day.', hours: 'That appointment would fall outside opening hours.',
  break: 'That appointment would run into a break.', blocked: 'That time has been blocked out.',
  booked: 'That time has just been taken.',
};

export function slots(date, duration, { exceptId = 0, online = true, now = Date.now() } = {}) {
  if (!isDate(date)) throw bad('That date is not valid.');
  const s = getSettings();
  const plan = dayPlan(date);
  if (!plan.open) return [];
  const ctx = { s, plan, now, bookings: dayBookings(date, exceptId) };
  const out = [];
  for (let m = plan.from; m + duration <= plan.to; m += s.slot_step) {
    const p = problem(date, m, duration, { online, ctx });
    if (!p) out.push({ start: m, free: true });
    else if (p === 'booked') out.push({ start: m, free: false });
  }
  return out;
}

export function monthAvailability(month, duration, exceptId = 0) {
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) throw bad('That month is not valid.');
  const s = getSettings();
  const today = localNow(s.timezone).date;
  const last = addDays(today, s.horizon_days);
  const days = {};
  for (let d = `${month}-01`; d.startsWith(month); d = addDays(d, 1)) {
    if (d < today || d > last) continue;
    const plan = dayPlan(d);
    days[d] = plan.open ? (slots(d, duration, { exceptId }).some((x) => x.free) ? 'open' : 'full') : 'closed';
  }
  return { days, today, last };
}

export function nextOpening(duration) {
  const s = getSettings();
  let d = localNow(s.timezone).date;
  for (let i = 0; i <= Math.min(s.horizon_days, 30); i++, d = addDays(d, 1)) {
    const f = slots(d, duration).find((x) => x.free);
    if (f) return { date: d, start: f.start };
  }
  return null;
}

const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';
function newReference() {
  for (;;) {
    let r = 'LR7-';
    for (let i = 0; i < 6; i++) r += ALPHABET[randomInt(ALPHABET.length)];
    if (!get('SELECT 1 FROM bookings WHERE reference = ?', r)) return r;
  }
}

export const bookingById = (id) => get(
  'SELECT b.*, c.phone, c.email FROM bookings b JOIN customers c ON c.id = b.customer_id WHERE b.id = ?', id);
const must = (id) => {
  const b = bookingById(id);
  if (!b) throw new AppError(404, 'That appointment could not be found.');
  return b;
};

/** Checks and writes inside one write transaction, so two people can never take the same slot. */
export function createBooking(input, { online = true, force = false } = {}) {
  const name = text(input.name, 100, 'Full name', true);
  const tel = phone(input.phone, online);
  const mail = email(input.email);
  const notes = text(input.notes, 600, 'Additional instructions');
  if (!isDate(input.date)) throw bad('Please choose a date.');
  const start = int(input.start, 0, 1439, 'The time');
  return tx(() => {
    const s = getSettings();
    const service = get('SELECT * FROM services WHERE id = ? AND archived = 0', int(input.service_id, 1, 1e9, 'The service'));
    if (!service || (online && !service.available)) throw new AppError(409, 'That service is not available at the moment.', 'service');
    if (start + service.duration > 1440) throw bad('That appointment would run past midnight.');
    if (online) {
      const plan = dayPlan(input.date);
      if ((start - plan.from) % s.slot_step) throw bad('Please choose one of the times shown.');
    }
    const p = problem(input.date, start, service.duration, { online });
    if (p && !(force && !online)) throw new AppError(409, WHY[p], 'slot');

    const now = Date.now();
    let customer = tel && get('SELECT * FROM customers WHERE phone = ?', tel);
    if (!customer) {
      const { lastInsertRowid } = run('INSERT INTO customers (name, phone, email, created_at) VALUES (?,?,?,?)', name, tel, mail, now);
      customer = { id: Number(lastInsertRowid) };
    } else if (mail && !customer.email) run('UPDATE customers SET email = ? WHERE id = ?', mail, customer.id);

    const status = !online || s.auto_confirm ? 'confirmed' : 'pending';
    const { lastInsertRowid } = run(
      `INSERT INTO bookings (reference, token, customer_id, service_id, service_name, price, duration, name, date,
        start_min, end_min, status, source, notes, created_at, scheduled_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      newReference(), randomBytes(24).toString('base64url'), customer.id, service.id, service.name, service.price,
      service.duration, name, input.date, start, start + service.duration, status, online ? 'online' : 'walk-in', notes, now, now);
    const b = bookingById(Number(lastInsertRowid));
    if (online) notify('owner_new', b);
    if (b.phone && (online || input.notify)) notify(status === 'confirmed' ? 'confirmed' : 'received', b);
    return b;
  });
}

const ALLOWED = {
  pending: ['confirmed', 'cancelled'], confirmed: ['completed', 'cancelled'],
  completed: ['confirmed'], cancelled: ['confirmed'],
};
export function setStatus(id, status, { force = false } = {}) {
  return tx(() => {
    const b = must(id);
    if (b.status === status) return b;
    if (!ALLOWED[b.status].includes(status)) throw new AppError(409, `A ${b.status} appointment cannot be marked ${status}.`);
    if (b.status === 'cancelled' && !force) {
      const p = problem(b.date, b.start_min, b.duration, { exceptId: id, online: false });
      if (p) throw new AppError(409, WHY[p], 'slot');
    }
    run('UPDATE bookings SET status = ? WHERE id = ?', status, id);
    if (status === 'cancelled' || status === 'completed') run("UPDATE requests SET status = 'closed' WHERE booking_id = ? AND status = 'open'", id);
    const after = must(id);
    if (status === 'cancelled') notify('cancelled', after);
    if (status === 'confirmed' && b.status !== 'completed') notify('confirmed', after);
    return after;
  });
}

export function reschedule(id, date, startIn, { force = false } = {}) {
  if (!isDate(date)) throw bad('Please choose a date.');
  const start = int(startIn, 0, 1439, 'The time');
  return tx(() => {
    const b = must(id);
    if (!['pending', 'confirmed'].includes(b.status)) throw new AppError(409, `A ${b.status} appointment cannot be moved.`);
    if (start + b.duration > 1440) throw bad('That appointment would run past midnight.');
    if (b.date === date && b.start_min === start) throw bad('That is the time it already has.');
    const p = problem(date, start, b.duration, { exceptId: id, online: false });
    if (p && !force) throw new AppError(409, WHY[p], 'slot');
    run('UPDATE bookings SET date = ?, start_min = ?, end_min = ?, scheduled_at = ? WHERE id = ?', date, start, start + b.duration, Date.now(), id);
    run("UPDATE requests SET status = 'closed' WHERE booking_id = ? AND status = 'open' AND type = 'reschedule'", id);
    const after = must(id);
    notify('rescheduled', after);
    return after;
  });
}

const upcoming = (b) => toUtc(b.date, b.start_min, getSettings().timezone) > Date.now();

export function requestChange(id, input) {
  const note = text(input.note, 400, 'Your note');
  if (!['cancel', 'reschedule'].includes(input.type)) throw bad('Please choose what you would like to change.');
  return tx(() => {
    const b = must(id);
    if (!['pending', 'confirmed'].includes(b.status) || !upcoming(b)) throw new AppError(409, 'This appointment can no longer be changed online.');
    if (get("SELECT 1 FROM requests WHERE booking_id = ? AND status = 'open'", id)) throw new AppError(409, 'You already have a request waiting for our reply.');
    let date = null; let start = null;
    if (input.type === 'reschedule') {
      if (!isDate(input.date)) throw bad('Please choose a date.');
      date = input.date; start = int(input.start, 0, 1439, 'The time');
      if (date === b.date && start === b.start_min) throw bad('That is the time you already have.');
      const p = problem(date, start, b.duration, { exceptId: id });
      if (p) throw new AppError(409, WHY[p], 'slot');
    }
    run('INSERT INTO requests (booking_id, type, date, start_min, note, created_at) VALUES (?,?,?,?,?,?)', id, input.type, date, start, note, Date.now());
    notify('owner_request', b, { type: input.type, date, start });
  });
}

export function answerRequest(id, approve) {
  return tx(() => {
    const r = get("SELECT * FROM requests WHERE id = ? AND status = 'open'", id);
    if (!r) throw new AppError(404, 'That request has already been answered.');
    if (approve) {
      if (r.type === 'cancel') setStatus(r.booking_id, 'cancelled');
      else reschedule(r.booking_id, r.date, r.start_min);
    } else notify('declined', must(r.booking_id));
    run('UPDATE requests SET status = ? WHERE id = ?', approve ? 'approved' : 'declined', id);
  });
}

export const canReview = (b) => b.status === 'completed' && !get('SELECT 1 FROM reviews WHERE booking_id = ?', b.id);
export function addReview(id, input) {
  const b = must(id);
  if (!canReview(b)) throw new AppError(409, 'A review cannot be left for this appointment.');
  run("INSERT INTO reviews (booking_id, name, rating, body, service, status, created_at) VALUES (?,?,?,?,?,'waiting',?)",
    id, text(input.name, 60, 'Name', true), int(input.rating, 1, 5, 'Rating'), text(input.body, 800, 'Review', true), b.service_name, Date.now());
}
export { upcoming };
