import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.DATA_DIR = mkdtempSync(path.join(os.tmpdir(), 'lr7-test-'));
process.env.NOTIFY_PROVIDER = 'none';
const { db, all, get, run, putSetting } = await import('../server/db.js');
const B = await import('../server/booking.js');
const N = await import('../server/notify.js');
const T = await import('../server/time.js');
after(() => db.close());

const today = T.localNow('America/New_York').date;
// First open Wednesday at least a week away, so notice rules never interfere.
let wed = T.addDays(today, 7); while (T.weekday(wed) !== 3) wed = T.addDays(wed, 1);
const mon = T.addDays(wed, 5);
let n = 0;
const book = (o = {}, opt) => B.createBooking({ service_id: 1, date: wed, start: 600, name: 'Test Guest', phone: `212555${String(1000 + n++)}`, ...o }, opt);
const refuses = (fn, re) => assert.throws(fn, (e) => e instanceof B.AppError && re.test(e.message));
const reset = () => { for (const t of ['messages', 'requests', 'reviews', 'bookings', 'customers', 'closures']) run(`DELETE FROM ${t}`); };

test('an occupied time cannot be booked, and neighbours that touch it can', () => {
  reset(); book(); // 10:00 to 10:45
  refuses(() => book(), /just been taken/);
  refuses(() => book({ start: 630 }), /just been taken/);
  refuses(() => book({ start: 570 }), /just been taken/); // 9:30 to 10:15
  book({ start: 660 });
  assert.equal(B.slots(wed, 45).find((s) => s.start === 600).free, false);
});
test('longer services need a longer gap', () => {
  reset(); book({ start: 720 });
  const free = (d) => B.slots(wed, d).filter((s) => s.free).map((s) => s.start);
  assert.ok(free(30).includes(690)); assert.ok(!free(120).includes(630)); assert.ok(free(120).includes(600));
});
test('bookings stay inside opening hours and off closed days', () => {
  reset(); refuses(() => book({ start: 1170 }), /opening hours/); refuses(() => book({ start: 510 }), /opening hours/);
  refuses(() => book({ date: mon }), /closed/); assert.equal(B.slots(wed, 45).at(-1).start, 1140);
});
test('breaks, blocked times and holidays remove slots', () => {
  reset(); run("UPDATE hours SET breaks = '[{\"from\":780,\"to\":810}]' WHERE weekday = 3");
  refuses(() => book({ start: 750 }), /break/); refuses(() => book({ start: 780 }), /break/); book({ start: 810 });
  run("UPDATE hours SET breaks = '[]' WHERE weekday = 3");
  run("INSERT INTO closures (start_date, end_date, start_min, end_min) VALUES (?,?,900,960)", wed, wed);
  refuses(() => book({ start: 930 }), /blocked/);
  run('INSERT INTO closures (start_date, end_date) VALUES (?,?)', wed, wed);
  assert.deepEqual(B.slots(wed, 45), []); assert.equal(B.monthAvailability(wed.slice(0, 7), 45).days[wed], 'closed');
});
test('past, too-far and off-grid times are refused', () => {
  reset(); refuses(() => book({ date: T.addDays(wed, -28) }), /passed/); refuses(() => book({ date: T.addDays(wed, 77) }), /too far/); refuses(() => book({ start: 607 }), /times shown/);
});
test('two chairs take two overlapping appointments but not three', () => {
  reset(); putSetting('chairs', 2); book(); book({ start: 630 }); refuses(() => book(), /taken/); book({ start: 660 }); putSetting('chairs', 1);
});
test('cancelling frees the time, and restoring checks it again', () => {
  reset(); const a = book(); B.setStatus(a.id, 'cancelled'); book(); refuses(() => B.setStatus(a.id, 'confirmed'), /taken/);
});
test('manual approval leaves bookings pending but holds the time', () => {
  reset(); putSetting('auto_confirm', false); const a = book(); assert.equal(a.status, 'pending'); refuses(() => book(), /taken/);
  assert.equal(B.setStatus(a.id, 'confirmed').status, 'confirmed'); putSetting('auto_confirm', true);
});
test('owner can add a walk-in without a phone and override a clash', () => {
  reset(); book(); const w = { phone: '', name: 'Walk In', start: 607 };
  refuses(() => book(w, { online: false }), /taken/); assert.equal(book(w, { online: false, force: true }).source, 'walk-in');
  refuses(() => book({ start: 600 }, { online: true, force: true }), /taken/);
});
test('customer requests wait for the owner', () => {
  reset(); const a = book(); B.requestChange(a.id, { type: 'reschedule', date: wed, start: 840 });
  assert.equal(B.bookingById(a.id).start_min, 600); refuses(() => B.requestChange(a.id, { type: 'cancel' }), /already/);
  B.answerRequest(get('SELECT id FROM requests').id, true); assert.equal(B.bookingById(a.id).start_min, 840);
  B.requestChange(a.id, { type: 'cancel' }); B.answerRequest(get("SELECT id FROM requests WHERE status = 'open'").id, false); assert.equal(B.bookingById(a.id).status, 'confirmed');
});
test('repeat customers share one record', () => {
  reset(); book({ phone: '(212) 555-0199' }); book({ phone: '+1 212 555 0199', start: 660 }); assert.equal(all('SELECT * FROM customers').length, 1);
  refuses(() => book({ phone: 'abc', start: 900 }), /valid mobile/); refuses(() => book({ name: ' ', start: 900 }), /Full name/);
});
test('confirmation and owner messages carry every detail', () => {
  reset(); putSetting('owner_phone', '+12125550000'); const b = book();
  const [o, c] = all('SELECT * FROM messages ORDER BY id'); assert.equal(o.phone, '+12125550000');
  for (const x of [b.name, 'LR7 Unisex Salon', b.service_name, T.dateLabel(wed), '10:00 AM', '248 Mercer', b.reference]) assert.ok(c.body.includes(x), x);
  for (const x of [b.name, b.phone, b.service_name, T.dateLabel(wed), '10:00 AM', b.reference]) assert.ok(o.body.includes(x), x);
  assert.equal(c.status, 'not_connected');
});
test('reminders go once per window and follow a moved appointment', () => {
  reset(); const b = book(); const start = T.toUtc(wed, 600, 'America/New_York'); const count = () => get("SELECT COUNT(*) AS n FROM messages WHERE kind = 'reminder'").n;
  N.queueReminders(start - 25 * 36e5); assert.equal(count(), 0);
  N.queueReminders(start - 23 * 36e5); N.queueReminders(start - 22 * 36e5); assert.equal(count(), 1);
  N.queueReminders(start - 1 * 36e5); assert.equal(count(), 2); N.queueReminders(start + 1000); assert.equal(count(), 2);
  B.reschedule(b.id, T.addDays(wed, 1), 600); N.queueReminders(start + 864e5 - 23 * 36e5); assert.equal(count(), 3);
  B.setStatus(b.id, 'cancelled'); N.queueReminders(start + 864e5 - 36e5); assert.equal(count(), 3);
});
test('local times convert across daylight saving', () => {
  assert.equal(new Date(T.toUtc('2027-01-15', 600, 'America/New_York')).toISOString(), '2027-01-15T15:00:00.000Z');
  assert.equal(new Date(T.toUtc('2027-07-15', 600, 'America/New_York')).toISOString(), '2027-07-15T14:00:00.000Z');
  assert.equal(new Date(T.toUtc('2027-07-15', 600, 'Asia/Kolkata')).toISOString(), '2027-07-15T04:30:00.000Z');
});
